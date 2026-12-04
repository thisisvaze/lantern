"""Costco warehouse receipts: split card charges by what was bought.

Raw exports live in <data>/receipts/costco/warehouse-receipts-raw-*.json (fetched from the
costco.ca account with fetch.js). Every receipt line carries Costco's department number, which
decides the type (Food, Household, Clothing, ...) without guessing from item names.

Config (addons.costco in lantern.config.json):
  enabled        true to use it
  excludeCards   last 4 digits of cards on the membership that aren't yours: receipts paid only
                 with them are left out of the dashboard (still kept for price checks)
  taxRates       receipt tax flag -> rate (default Ontario: Y = 13% HST, 2/3/B = 5%)
  itemRules      [{"dept": 20, "match": "PROTEIN", "type": "Food", "category": "Groceries"}]
                 to re-file specific items (match is a regex on the item name)
  foodCourtUnder in-warehouse charges below this with no receipt are filed as food court (15)
"""

from __future__ import annotations

import json
import re
from collections import defaultdict
from datetime import date
from pathlib import Path
from typing import Any

# Costco department -> (type shown in the dashboard, dashboard category)
DEPARTMENTS: dict[int, tuple[str, str]] = {
    12: ("Food", "Groceries"),  # snacks, nuts, candy
    13: ("Food", "Groceries"),  # pantry
    17: ("Food", "Groceries"),  # dairy, eggs
    18: ("Food", "Groceries"),  # frozen
    19: ("Food", "Groceries"),  # deli, cheese, tofu
    62: ("Food", "Groceries"),  # bakery
    63: ("Food", "Groceries"),  # meat, prepared
    65: ("Food", "Groceries"),  # produce
    16: ("Alcohol", "Dining"),  # wine
    14: ("Household", "Shopping"),  # paper, cleaning, water
    23: ("Household", "Shopping"),  # batteries, hardware
    32: ("Household", "Shopping"),  # kitchenware
    34: ("Household", "Shopping"),  # towels, bedding
    20: ("Toiletries", "Personal care"),  # soap, toothpaste, razors, skin care
    93: ("Pharmacy", "Pharmacy"),  # pharmacy counter
    24: ("Electronics", "Shopping"),
    26: ("Clothing", "Shopping"),  # shoes
    31: ("Clothing", "Shopping"),
    39: ("Clothing", "Shopping"),
    75: ("Gift cards", "Shopping"),
    95: ("Membership", "Bills & Subs"),
}
DEFAULT_TYPE = ("Other", "Shopping")
GAS_TYPE = ("Gas", "Transit & Rides")
ONTARIO_TAX = {"Y": 0.13, "2": 0.05, "3": 0.05, "B": 0.05}


class Settings:
    def __init__(self, ctx):
        cfg = ctx.addon("costco")
        self.raw_dir: Path = ctx.paths.receipts / "costco"
        self.checker_path: Path = ctx.paths.state / "costco_receipts.json"
        self.exclude_cards = {str(c) for c in cfg.get("excludeCards") or []}
        self.tax_rates = cfg.get("taxRates") or ONTARIO_TAX
        self.item_rules = [
            {**r, "re": re.compile(r.get("match") or ".", re.I)} for r in cfg.get("itemRules") or []
        ]
        self.food_court_under = float(cfg.get("foodCourtUnder", 15))


def latest_raw_path(cs: Settings) -> Path | None:
    files = sorted(cs.raw_dir.glob("warehouse-receipts-raw-*.json"))
    return files[-1] if files else None


def _f(v: Any) -> float:
    try:
        return float(v or 0)
    except (TypeError, ValueError):
        return 0.0


def line_type(item: dict[str, Any], cs: Settings) -> tuple[str, str] | None:
    """Type for one receipt line, or None for deposits/eco fees (they follow the receipt)."""
    name = f"{item.get('itemDescription01') or ''} {item.get('itemDescription02') or ''}".upper()
    dept = item.get("itemDepartmentNumber")
    if dept is None and "GAS" in name:
        return GAS_TYPE
    if dept == 0:
        ring = re.search(r"DEPT RING\s*\|\|\s*(\d+)", name)
        if ring:
            dept = int(ring.group(1))
        else:
            return None
    for rule in cs.item_rules:
        if rule.get("dept") not in (None, dept):
            continue
        if rule["re"].search(name):
            return (rule["type"], rule["category"])
    return DEPARTMENTS.get(dept, DEFAULT_TYPE)


def _not_mine(tenders: list[dict[str, Any]], cs: Settings) -> bool:
    cards = {str(t.get("displayAccountNumber") or "") for t in tenders} - {"", "None"}
    return bool(cards) and cards <= cs.exclude_cards


def load_receipts(cs: Settings) -> list[dict[str, Any]]:
    path = latest_raw_path(cs)
    if not path:
        return []
    raw = json.loads(path.read_text(encoding="utf-8"))
    out = []
    for r in raw.get("receipts", []):
        items = r.get("itemArray") or []
        lines = []
        for it in items:
            amt = _f(it.get("amount"))
            desc = (it.get("itemDescription01") or "").strip()
            lines.append(
                {
                    "itemNo": str(it.get("itemNumber") or "").strip(),
                    "name": desc,
                    "name2": (it.get("itemDescription02") or "").strip(),
                    "dept": it.get("itemDepartmentNumber"),
                    "amount": amt,
                    "units": it.get("unit"),
                    "unitPrice": _f(it.get("itemUnitPriceAmount")) or None,
                    "taxFlag": it.get("taxFlag"),
                    # Instant savings print as "TPD/1234567" or "/ 1234567" with a negative amount
                    "isDiscount": amt < 0 and desc.upper().startswith(("TPD/", "/")),
                    "type": line_type(it, cs),
                }
            )
        out.append(
            {
                "barcode": r.get("transactionBarcode"),
                "date": (
                    r.get("transactionDate") or r.get("transactionDateTime") or ""
                )[:10],
                "dateTime": r.get("transactionDateTime"),
                "warehouse": (r.get("warehouseName") or "").title(),
                "warehouseNumber": r.get("warehouseNumber"),
                "kind": r.get("receiptType"),
                "isReturn": r.get("transactionType") == "Refund",
                "total": _f(r.get("total")),
                "subTotal": _f(r.get("subTotal")),
                "taxes": _f(r.get("taxes")),
                "instantSavings": _f(r.get("instantSavings")),
                "tenders": [
                    {
                        "desc": t.get("tenderDescription") or t.get("tenderTypeName"),
                        "last4": t.get("displayAccountNumber"),
                        "amount": _f(t.get("amountTender")),
                    }
                    for t in (r.get("tenderArray") or [])
                ],
                "lines": lines,
                "notMine": _not_mine(r.get("tenderArray") or [], cs),
            }
        )
    out = [r for r in out if re.fullmatch(r"\d{4}-\d{2}-\d{2}", r["date"] or "")]
    out.sort(key=lambda x: x["dateTime"] or x["date"])
    return out


def type_weights(receipt: dict[str, Any], cs: Settings) -> dict[tuple[str, str], dict[str, Any]]:
    """Tax-inclusive amount per type, with the item names behind it."""
    groups: dict[tuple[str, str], dict[str, Any]] = defaultdict(
        lambda: {"w": 0.0, "items": []}
    )
    loose = 0.0
    for ln in receipt["lines"]:
        w = ln["amount"] * (1 + cs.tax_rates.get(str(ln["taxFlag"] or ""), 0.0))
        if ln["type"] is None:
            loose += w
            continue
        g = groups[ln["type"]]
        g["w"] += w
        if not ln["isDiscount"] and ln["name"]:
            g["items"].append((abs(ln["amount"]), ln["name"]))
    if loose and groups:
        biggest = max(groups, key=lambda k: abs(groups[k]["w"]))
        groups[biggest]["w"] += loose
    return dict(groups)


def _days(a: str, b: str) -> int:
    return (date.fromisoformat(a) - date.fromisoformat(b)).days


def _detail(type_name: str, items: list[tuple[float, str]]) -> str:
    names = [n for _, n in sorted(items, reverse=True)]
    seen: list[str] = []
    for n in names:
        if n not in seen:
            seen.append(n)
    shown = ", ".join(seen[:3])
    more = f" (+{len(seen) - 3})" if len(seen) > 3 else ""
    return f"Costco {type_name}: {shown}{more}" if shown else f"Costco {type_name}"


def apply_splits(all_txns: list[dict[str, Any]], ctx) -> dict[str, Any]:
    """Match Costco card charges to receipts and split them by type, in place.

    A charge whose receipt is all one type keeps its row and gets that category.
    A mixed receipt becomes one row per type; the largest keeps the original id.
    """
    cs = Settings(ctx)
    loaded = load_receipts(cs)
    receipts = [r for r in loaded if not r["notMine"]]
    stats: dict[str, Any] = {
        "receipts": len(receipts),
        "notMine": len(loaded) - len(receipts),
        "matched": 0,
        "split": 0,
        "unmatched": [],
    }
    if not receipts:
        return stats

    def is_online(t: dict[str, Any]) -> bool:
        return bool(re.search(r"www costco|costco\.ca", t["raw"], re.I))

    def charged(t: dict[str, Any]) -> list[float]:
        """Amounts a receipt tender could equal: the CAD amount, or the foreign amount on US trips."""
        out = [t["amount"]]
        m = re.match(r"\s*([\d.]+)\s*[A-Z]{3}", str(t.get("foreign") or ""))
        if m:
            out.append(float(m.group(1)) * (1 if t["amount"] >= 0 else -1))
        return out

    costco_idx = [
        i
        for i, t in enumerate(all_txns)
        if t["merchant"] == "Costco" or t["merchant"].startswith("Costco Gas")
    ]
    used: set[int] = set()
    matches: dict[int, dict[str, Any]] = {}
    for r in receipts:
        best = None
        for i in costco_idx:
            if i in used:
                continue
            t = all_txns[i]
            # Online orders have no warehouse receipt, except when returned at the warehouse
            if is_online(t) and not r["isReturn"]:
                continue
            tender_amts = [tn["amount"] for tn in r["tenders"]] or [r["total"]]
            if not any(abs(a - c) < 0.015 for a in tender_amts for c in charged(t)):
                continue
            lag = _days(t["date"], r["date"])
            if lag < -1 or lag > 6:
                continue
            if best is None or abs(lag) < best[0]:
                best = (abs(lag), i)
        if best:
            used.add(best[1])
            matches[best[1]] = r
        else:
            card = next(
                (tn for tn in r["tenders"] if tn["last4"] and tn["last4"] != "0000"),
                None,
            )
            stats["unmatched"].append(
                {
                    "date": r["date"],
                    "total": r["total"],
                    "card": f"{card['desc']} {card['last4']}" if card else None,
                    "warehouse": r["warehouse"],
                }
            )

    # An online order returned at the warehouse: the refund receipt also explains the original charge
    for i, r in list(matches.items()):
        t = all_txns[i]
        if not (is_online(t) and t["amount"] < 0):
            continue
        for j in costco_idx:
            o = all_txns[j]
            if j in used or not is_online(o) or abs(o["amount"] + t["amount"]) >= 0.015:
                continue
            if 0 <= _days(t["date"], o["date"]) <= 120:
                used.add(j)
                matches[j] = r
                break

    # Small in-warehouse charges with no member receipt are almost always the food court
    food_court = 0
    for i in costco_idx:
        t = all_txns[i]
        if (
            i in used
            or is_online(t)
            or t["merchant"] != "Costco"
            or not (0 < t["amount"] < cs.food_court_under)
        ):
            continue
        t["category"] = "Dining"
        t["costcoType"] = "Food court"
        t["itemDetail"] = t.get("itemDetail") or "Costco food court (no member receipt)"
        food_court += 1
    stats["foodCourt"] = food_court

    new_rows: list[dict[str, Any]] = []
    for i, r in matches.items():
        t = all_txns[i]
        stats["matched"] += 1
        t["costcoReceipt"] = r["barcode"]
        groups = type_weights(r, cs)
        total_w = sum(g["w"] for g in groups.values())
        if not groups or abs(total_w) < 0.01:
            continue
        ordered = sorted(groups.items(), key=lambda kv: -abs(kv[1]["w"]))
        (top_type, top_cat), top_g = ordered[0]
        if len(ordered) == 1:
            t["category"] = top_cat
            t["costcoType"] = top_type
            if not t.get("itemDetail"):
                t["itemDetail"] = _detail(top_type, top_g["items"])
            continue

        stats["split"] += 1
        pieces = [round(t["amount"] * g["w"] / total_w, 2) for _, g in ordered]
        pieces[0] = round(t["amount"] - sum(pieces[1:]), 2)
        orig = dict(t)
        for k, ((type_name, cat), g) in enumerate(ordered):
            row = t if k == 0 else dict(orig)
            if k > 0:
                slug = re.sub(r"[^a-z]+", "-", type_name.lower()).strip("-")
                row["id"] = f"{orig['id']}-{slug}"
            row["amount"] = pieces[k]
            row["category"] = cat
            row["costcoType"] = type_name
            row["splitOf"] = orig["id"]
            row["itemDetail"] = _detail(type_name, g["items"])
            if k > 0:
                new_rows.append(row)
    all_txns.extend(new_rows)
    return stats


def write_checker_file(cs: Settings) -> int:
    """Rewrite <data>/.lantern/costco_receipts.json (warehouse receipts only) for check_prices.py."""
    path = latest_raw_path(cs)
    raw = json.loads(path.read_text(encoding="utf-8")) if path else {}
    receipts = []
    member = None
    for r in load_receipts(cs):
        # Receipts on excluded cards stay in: price drops are worth catching on every card
        if r["kind"] != "In-Warehouse":
            continue
        disc: dict[str, float] = defaultdict(float)
        for ln in r["lines"]:
            if ln["isDiscount"]:
                key = re.sub(r"\D", "", ln["name"].split("/", 1)[-1])
                if key:
                    disc[key] += abs(ln["amount"])
        card = next(
            (tn for tn in r["tenders"] if tn["last4"] and tn["last4"] != "0000"), None
        )
        receipts.append(
            {
                "date": r["date"],
                "warehouse": f"{r['warehouse']} #{r['warehouseNumber']}",
                "total": r["total"],
                "cardLast4": card["last4"] if card else None,
                "notMine": r["notMine"],
                "isReturn": r["isReturn"],
                "items": [
                    {
                        "itemNo": ln["itemNo"],
                        "name": ln["name"],
                        "price": ln["amount"],
                        "units": ln["units"],
                        "unitPrice": ln["unitPrice"],
                        "discount": round(disc.get(ln["itemNo"], 0.0), 2),
                        "type": ln["type"][0] if ln["type"] else None,
                    }
                    for ln in r["lines"]
                    if not ln["isDiscount"] and ln["itemNo"]
                ],
            }
        )
    for r in raw.get("receipts", []):
        member = member or r.get("membershipNumber")
    receipts.sort(key=lambda x: x["date"], reverse=True)
    cs.checker_path.parent.mkdir(parents=True, exist_ok=True)
    cs.checker_path.write_text(
        json.dumps(
            {
                "fetchedAt": raw.get("fetchedAt"),
                "memberId": str(member or ""),
                "receipts": receipts,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    return len(receipts)


def merge_new(path: Path, cs: Settings) -> dict[str, Any]:
    """Merge freshly fetched receipt details (raw API objects) into a new dated raw file.

    Accepts a JSON list of receipts or {"receipts": [...]}. Dedupes by transactionBarcode;
    a newer copy of the same receipt replaces the old one.
    """
    new = json.loads(path.read_text(encoding="utf-8"))
    new = new.get("receipts", []) if isinstance(new, dict) else new
    latest = latest_raw_path(cs)
    raw = json.loads(latest.read_text(encoding="utf-8")) if latest else {"receipts": []}
    by_code = {r.get("transactionBarcode"): r for r in raw.get("receipts", [])}
    added = [
        r
        for r in new
        if r.get("transactionBarcode") and r["transactionBarcode"] not in by_code
    ]
    for r in new:
        if r.get("transactionBarcode"):
            by_code[r["transactionBarcode"]] = r
    raw["receipts"] = sorted(
        by_code.values(), key=lambda r: r.get("transactionDateTime") or ""
    )
    raw["fetchedAt"] = date.today().isoformat()
    cs.raw_dir.mkdir(parents=True, exist_ok=True)
    out = cs.raw_dir / f"warehouse-receipts-raw-{date.today().isoformat()}.json"
    out.write_text(json.dumps(raw, indent=1), encoding="utf-8")
    return {
        "added": len(added),
        "addedDates": sorted(r.get("transactionDate") for r in added),
        "total": len(raw["receipts"]),
        "path": str(out),
    }
