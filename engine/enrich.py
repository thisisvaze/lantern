"""Item names and notes on transactions.

- transactionNotes (rules.json): pin an item name / category / business flag on specific charges
- itemFromRaw (rules.json): pull an item name out of the card descriptor (e.g. DoorDash store codes)
- receipts add-on: match Amazon orders and Apple receipts in <data>/receipts/ to charges
- business.autoTagMerchants / autoTagItems: mark matching charges as business expenses
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime
from typing import Any

from .config import read_json


def _day_diff(d1: str, d2: str) -> int:
    try:
        return abs(
            (datetime.strptime(d1, "%Y-%m-%d") - datetime.strptime(d2, "%Y-%m-%d")).days
        )
    except (TypeError, ValueError):
        return 999


def _note_matches(note: dict[str, Any], t: dict[str, Any]) -> bool:
    if note.get("merchant") and note["merchant"] != t["merchant"]:
        return False
    if note.get("id") and note["id"] != t["id"]:
        return False
    dates = note.get("dates") or ([note["date"]] if note.get("date") else [])
    if dates and t["date"] not in dates:
        return False
    if "amount" in note and abs(float(note["amount"]) - t["amount"]) >= 0.05:
        return False
    return True


def _load_list(
    path, key: str | None, nested: str | None = None
) -> list[dict[str, Any]]:
    data = read_json(path, None)
    if data is None:
        return []
    if isinstance(data, list):
        return data
    if nested and isinstance(data.get(nested), dict):
        data = data[nested]
    return data.get(key) or [] if key else []


def enrich(all_txns: list[dict[str, Any]], ctx) -> dict[str, int]:
    rules = ctx.rules
    biz_cfg = ctx.config.get("business") or {}
    biz_merchants = set(biz_cfg.get("autoTagMerchants") or [])
    biz_items = [s.lower() for s in biz_cfg.get("autoTagItems") or []]
    receipts_cfg = ctx.addon("receipts")
    use_receipts = receipts_cfg.get("enabled", True)
    fixed_items = receipts_cfg.get("fixedItems") or []

    rdir = ctx.paths.receipts
    amazon_orders = (
        _load_list(rdir / "amazon-orders.json", "orders", nested="amazon")
        if use_receipts
        else []
    )
    apple_receipts = (
        _load_list(rdir / "apple-receipts.json", "apple_charges")
        if use_receipts
        else []
    )
    from_raw = {s["merchant"]: s for s in rules.item_from_raw}

    stats = {"amazonMatched": 0, "appleMatched": 0, "notes": 0}

    note_categorized: set[str] = set()

    for t in all_txns:
        t.setdefault("itemDetail", None)
        t.setdefault("tag", None)
        t.setdefault("biz", False)

        for note in rules.transaction_notes:
            if _note_matches(note, t):
                if note.get("itemDetail"):
                    t["itemDetail"] = note["itemDetail"]
                if note.get("category"):
                    t["category"] = note["category"]
                    note_categorized.add(t["id"])
                if "biz" in note:
                    t["biz"] = bool(note["biz"])
                stats["notes"] += 1
                break

        spec = from_raw.get(t["merchant"])
        if spec and not t["itemDetail"]:
            m = spec["re"].search(t["raw"])
            if m:
                code = m.group(1).upper()
                t["itemDetail"] = spec.get("names", {}).get(code, code.title())

        if t["merchant"] in biz_merchants:
            t["biz"] = True

        if t["merchant"] == "Amazon" and amazon_orders:
            abs_amt = round(abs(t["amount"]), 2)
            best = None
            best_days = 999
            for o in amazon_orders:
                ot = round(float(o.get("total") or 0), 2)
                if ot <= 0:
                    continue
                dd = _day_diff(t["date"], o["date"])
                if dd > (45 if t["amount"] < 0 else 14):
                    continue
                if abs(ot - abs_amt) <= 0.05 and dd < best_days:
                    best = o
                    best_days = dd
                # Split shipment: the order total is twice this charge
                elif abs(ot - abs_amt * 2) <= 0.05 and dd <= 4 and best is None:
                    best = o
                    best_days = dd + 10
            if best and best.get("items"):
                prefix = "Refund: " if t["amount"] < 0 else ""
                items_str = " + ".join(best["items"][:2])
                if len(best["items"]) > 2:
                    items_str += f" (+{len(best['items']) - 2})"
                t["itemDetail"] = f"{prefix}{items_str}"
                stats["amazonMatched"] += 1
                all_items_text = " ".join(best["items"])
                if any(k in all_items_text.lower() for k in biz_items):
                    t["biz"] = True
                if t["id"] not in note_categorized:
                    item_cat = rules.classify_item(all_items_text)
                    if item_cat:
                        t["category"] = item_cat
            continue

        fixed = next(
            (
                f
                for f in fixed_items
                if f.get("merchant") == t["merchant"]
                and abs(float(f["amount"]) - t["amount"]) < 0.05
            ),
            None,
        )
        if fixed:
            t["itemDetail"] = fixed["item"]
            if t["merchant"].startswith("Apple"):
                stats["appleMatched"] += 1
            continue

        if t["merchant"] == "Apple.com/Bill":
            for r in apple_receipts:
                if (
                    abs(float(r.get("amount") or 0) - t["amount"]) <= 0.05
                    and _day_diff(t["date"], r["date"]) <= 3
                ):
                    t["itemDetail"] = r["item"]
                    if r.get("reimbursedBy"):
                        t["tag"] = f"Reimbursed · {r['reimbursedBy']}"
                    elif r.get("businessDeductible"):
                        t["biz"] = True
                    stats["appleMatched"] += 1
                    break

    # Same-day partial Amazon charges or refunds that sum to one order total
    if amazon_orders:
        for is_refund in (False, True):
            max_days = 45 if is_refund else 14
            by_date: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for t in all_txns:
                if (
                    t["merchant"] == "Amazon"
                    and ((t["amount"] < 0) if is_refund else (t["amount"] > 0))
                    and not t.get("itemDetail")
                ):
                    by_date[t["date"]].append(t)
            for gdate, group in by_date.items():
                if len(group) < 2:
                    continue
                grp_sum = round(sum(abs(t["amount"]) for t in group), 2)
                best = None
                best_days = 999
                for o in amazon_orders:
                    ot = round(float(o.get("total") or 0), 2)
                    dd = _day_diff(gdate, o["date"])
                    if (
                        ot > 0
                        and abs(ot - grp_sum) <= 0.05
                        and dd <= max_days
                        and dd < best_days
                        and o.get("items")
                    ):
                        best = o
                        best_days = dd
                if best:
                    items_str = " + ".join(best["items"][:2])
                    if len(best["items"]) > 2:
                        items_str += f" (+{len(best['items']) - 2})"
                    all_items_text = " ".join(best["items"])
                    item_cat = rules.classify_item(all_items_text)
                    is_biz = any(k in all_items_text.lower() for k in biz_items)
                    for t in group:
                        t["itemDetail"] = (
                            f"Refund (split): {items_str}"
                            if is_refund
                            else f"{items_str} (split)"
                        )
                        if is_biz:
                            t["biz"] = True
                        if item_cat and t["id"] not in note_categorized:
                            t["category"] = item_cat
                        stats["amazonMatched"] += 1

    return stats
