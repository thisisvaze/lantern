"""The Save tab checklist: money that could be saved, from the data and from the user's own items.

config.checklist:
  window  "12m" (default: the last 12 months) or "year" (the newest calendar year in the data)
  auto    true: also add generic items found in the data (conversion fees, bank fees, price jumps)
  skip    ids of auto items to leave out
  items   the user's own items, in any of these types:
    {"type": "static", "id", "title", "detail", "annualSavings", "kind", "merchant", "logo", "defaultStatus"}
    {"type": "fx_fees"}                                   vars: amount, fee, count, rate, year
    {"type": "bank_fees", "account": "My Bank"}           vars: sum, count, account, year
    {"type": "price_jump", "merchant": "Netflix"}         vars: from, to, diff, month, merchant
    {"type": "subscription", "merchant": "Spotify",       vars: latest, first, sum, count, merchant, target
     "target": 5.99, "basis": "latest" | "sum"}
    {"type": "spend", "merchants": ["Uber", "DoorDash"],  vars: spend, count, savings, ratePct, targetPct,
     "rate": 0.20} (or currentRate + targetRate)          currentPct, merchants, year
  Computed items accept the same fields as static ones; "title" and "detail" may use the vars
  with Python format syntax, e.g. "Jumped from ${from:.2f} to ${to:.2f}/mo in {month}".
  A computed item is left out when the data doesn't show it (no charges, no jump, tiny fees).
"""

from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Any

KINDS = {"structural", "subscription", "bill", "banking", "spend"}
CADENCES = {"once", "habit"}
SYMBOLS = {
    "USD": "$",
    "CAD": "$",
    "AUD": "$",
    "NZD": "$",
    "EUR": "€",
    "GBP": "£",
    "INR": "₹",
    "JPY": "¥",
}
MONTHS = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
]


def _money(v: float, currency: str, decimals: int = 0) -> str:
    sym = SYMBOLS.get(currency)
    num = f"{abs(v):,.{decimals}f}"
    sign = "-" if v < 0 else ""
    return f"{sign}{sym}{num}" if sym else f"{sign}{num} {currency}"


def _month(ym: str) -> str:
    try:
        return f"{MONTHS[int(ym[5:7]) - 1]} {ym[:4]}"
    except (ValueError, IndexError):
        return ym


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def _as_set(val: Any) -> set[str]:
    if not val:
        return set()
    if isinstance(val, str):
        return {val}
    return {str(x) for x in val if x}


def _fmt(template: str | None, vars_: dict[str, Any], fallback: str) -> str:
    if not template:
        return fallback
    try:
        return template.format(**vars_)
    except (KeyError, IndexError, ValueError):
        return template


def _item(
    spec: dict[str, Any], base: dict[str, Any], vars_: dict[str, Any]
) -> dict[str, Any]:
    out = {
        "id": spec.get("id") or base["id"],
        "title": _fmt(spec.get("title"), vars_, base["title"]),
        "kind": spec.get("kind") or base.get("kind", "structural"),
        "annualSavings": base["annualSavings"],
        "monthlySavings": base["monthlySavings"],
        "detail": _fmt(spec.get("detail"), vars_, base.get("detail", "")),
        "merchant": spec.get("merchant", base.get("merchant")),
        "logo": spec.get("logo", base.get("logo")),
        "defaultStatus": spec.get("defaultStatus") or base.get("defaultStatus", "open"),
    }
    summary = _fmt(spec.get("summary"), vars_, base.get("summary", ""))
    if summary:
        out["summary"] = summary
    category = spec.get("category", base.get("category"))
    if category:
        out["category"] = category
    if out["kind"] not in KINDS:
        out["kind"] = "structural"
    default_cadence = "habit" if out["kind"] == "spend" else "once"
    cadence = spec.get("cadence") or base.get("cadence") or default_cadence
    out["cadence"] = cadence if cadence in CADENCES else default_cadence
    return out


class Window:
    def __init__(self, mode: str, txns: list[dict[str, Any]], today: date):
        if mode == "year":
            year = max((t["year"] for t in txns), default=today.year)
            self.label = str(year)
            self.start, self.end = f"{year}-01-01", f"{year}-12-31"
        else:
            self.label = "the last 12 months"
            self.start, self.end = (
                (today - timedelta(days=365)).isoformat(),
                "9999-12-31",
            )

    def has(self, d: str) -> bool:
        return self.start <= d <= self.end


def build(
    txns: list[dict[str, Any]],
    fx: list[dict[str, Any]],
    recurring: list[dict[str, Any]],
    config: dict[str, Any],
    currency: str,
    today: date,
) -> list[dict[str, Any]]:
    cfg = config.get("checklist") or {}
    win = Window(cfg.get("window", "12m"), txns, today)
    # What went on the card, with returned pairs and refunds folded into their purchases. A charge
    # split with someone still earns its rewards and a bill still costs what it costs, so the
    # checklist counts the whole charge, not your share of it.
    def charged(t: dict[str, Any]) -> float:
        return t.get("baseSpend", t.get("spend", t["amount"]))

    tx = [
        {**t, "amount": charged(t)}
        for t in txns
        if win.has(t["date"]) and charged(t) != 0
    ]
    fx_w = [x for x in fx if win.has(x["date"])]

    def charges(merchant: str) -> list[dict[str, Any]]:
        return sorted(
            [t for t in tx if t["merchant"] == merchant and t["amount"] > 0],
            key=lambda x: x["date"],
        )

    def fx_fees(spec: dict[str, Any]) -> dict[str, Any] | None:
        fee = round(sum(x["estimatedFee"] for x in fx_w), 2)
        if fee <= float(spec.get("minFee", 20)):
            return None
        amount = round(sum(x["amount"] for x in fx_w), 2)
        vars_ = {
            "amount": amount,
            "fee": fee,
            "count": len(fx_w),
            "rate": round(fee / amount * 100, 2),
            "year": win.label,
        }
        base = {
            "id": "auto-fx-fees",
            "title": "Currency conversion fees",
            "kind": "structural",
            "annualSavings": round(fee),
            "monthlySavings": round(fee / 12, 1),
            "summary": f"{_money(amount, currency)} converted · {len(fx_w)} trades",
            "detail": f"About {_money(fee, currency)} in fees on {_money(amount, currency)} converted ({len(fx_w)} conversions, {win.label}). Convert in bigger lumps or at a cheaper rate.",
            "merchant": None,
        }
        return _item(spec, base, vars_)

    def bank_fees(spec: dict[str, Any]) -> dict[str, Any] | None:
        account = spec["account"]
        fees = [
            t
            for t in tx
            if t["account"] == account and t["category"] == "Fees & Banking"
        ]
        total = round(sum(t["amount"] for t in fees), 2)
        if total <= float(spec.get("minSum", 10)):
            return None
        vars_ = {
            "sum": total,
            "count": len(fees),
            "account": account,
            "year": win.label,
        }
        base = {
            "id": f"auto-bank-fees-{_slug(account)}",
            "title": f"Bank fees on {account}",
            "kind": "banking",
            "annualSavings": round(total),
            "monthlySavings": round(total / 12, 1),
            "summary": f"{_money(total, currency)} in fees · {len(fees)} charges",
            "detail": f"{_money(total, currency, 2)} in fees ({len(fees)} charges, {win.label}). A no-fee account would save it.",
            "merchant": fees[-1]["merchant"] if fees else None,
            "logo": account,
        }
        return _item(spec, base, vars_)

    def price_jump(spec: dict[str, Any]) -> dict[str, Any] | None:
        merchant = spec["merchant"]
        items = charges(merchant)
        if len(items) < 3 or items[-1]["amount"] <= items[0]["amount"] + float(
            spec.get("minDiff", 2)
        ):
            return None
        diff = round(items[-1]["amount"] - items[0]["amount"], 2)
        vars_ = {
            "from": items[0]["amount"],
            "to": items[-1]["amount"],
            "diff": diff,
            "month": items[-1]["month"],
            "merchant": merchant,
        }
        base = {
            "id": f"auto-price-jump-{_slug(merchant)}",
            "title": f"{merchant} price jump",
            "kind": "bill",
            "annualSavings": round(diff * 12),
            "monthlySavings": diff,
            "summary": f"{_money(items[0]['amount'], currency, 2)} → {_money(items[-1]['amount'], currency, 2)}/mo",
            "detail": f"Went from {_money(items[0]['amount'], currency, 2)} to {_money(items[-1]['amount'], currency, 2)} a month by {_month(items[-1]['month'])}. Ask for the old rate or a promo.",
            "merchant": merchant,
        }
        return _item(spec, base, vars_)

    def subscription(spec: dict[str, Any]) -> dict[str, Any] | None:
        merchant = spec["merchant"]
        items = charges(merchant)
        if not items:
            return None
        latest = items[-1]["amount"]
        total = round(sum(t["amount"] for t in items), 2)
        target = spec.get("target")
        if target is not None and latest <= float(target) + float(
            spec.get("margin", 5)
        ):
            return None
        if spec.get("basis") == "sum":
            annual, monthly = round(total), round(total / 12, 1)
        else:
            per_month = latest - float(target or 0)
            annual, monthly = round(per_month * 12), round(per_month, 2)
        vars_ = {
            "latest": latest,
            "first": items[0]["amount"],
            "sum": total,
            "count": len(items),
            "merchant": merchant,
            "target": target,
            "year": win.label,
        }
        if target is not None:
            default_summary = f"Now {_money(latest, currency, 2)}/mo · target {_money(float(target), currency)}/mo"
        elif spec.get("basis") == "sum":
            default_summary = f"{_money(total, currency)} in {win.label}"
        else:
            default_summary = f"{_money(latest, currency, 2)}/mo · {len(items)} charges"
        base = {
            "id": f"sub-{_slug(merchant)}",
            "title": merchant,
            "kind": "subscription",
            "annualSavings": annual,
            "monthlySavings": monthly,
            "summary": default_summary,
            "detail": f"{len(items)} charges, latest {_money(latest, currency, 2)}.",
            "merchant": merchant,
        }
        return _item(spec, base, vars_)

    def spend(spec: dict[str, Any]) -> dict[str, Any] | None:
        merchants = _as_set(spec.get("merchants")) | _as_set(spec.get("merchant"))
        categories = _as_set(spec.get("categories")) | _as_set(spec.get("category"))
        accounts = _as_set(spec.get("accounts")) | _as_set(spec.get("account"))
        exclude = _as_set(spec.get("excludeMerchants"))
        foreign_only = bool(spec.get("foreignOnly"))
        include_biz = bool(spec.get("includeBusiness"))

        if not (merchants or categories or accounts or foreign_only):
            return None

        matched: list[dict[str, Any]] = []
        for t in tx:
            if t["amount"] <= 0:
                continue
            if not include_biz and t.get("biz"):
                continue
            if merchants and t["merchant"] not in merchants:
                continue
            if categories and t["category"] not in categories:
                continue
            if accounts and t["account"] not in accounts:
                continue
            if exclude and t["merchant"] in exclude:
                continue
            if foreign_only and not t.get("foreign"):
                continue
            matched.append(t)

        total = round(sum(t["amount"] for t in matched), 2)
        if total < float(spec.get("minSpend", 50)):
            return None

        if "targetRate" in spec:
            target_r = float(spec["targetRate"])
            current_r = float(spec.get("currentRate", 0))
            rate = max(0.0, target_r - current_r)
        else:
            rate = max(0.0, float(spec.get("rate", 0)))
            target_r = rate
            current_r = 0.0

        raw_save = total * rate
        annual = round(raw_save)
        if annual < float(spec.get("minSavings", 15)):
            return None

        by_m: dict[str, float] = {}
        for t in matched:
            by_m[t["merchant"]] = by_m.get(t["merchant"], 0.0) + t["amount"]
        top_merchants = [m for m, _ in sorted(by_m.items(), key=lambda x: -x[1])]
        top_label = ", ".join(top_merchants[:4])
        jump_merchant = (
            spec["jumpMerchant"]
            if "jumpMerchant" in spec
            else (
                spec.get("merchant") if isinstance(spec.get("merchant"), str) else None
            )
        )
        jump_category = (
            spec["jumpCategory"]
            if "jumpCategory" in spec
            else (
                spec.get("category") if isinstance(spec.get("category"), str) else None
            )
        )

        vars_ = {
            "spend": total,
            "count": len(matched),
            "savings": raw_save,
            "ratePct": round(rate * 100, 1),
            "targetPct": round(target_r * 100, 1),
            "currentPct": round(current_r * 100, 1),
            "merchants": top_label,
            "year": win.label,
        }
        rate_label = f"{round(rate * 100, 1):g}%"
        base = {
            "id": f"spend-{_slug(spec.get('title') or top_label or 'tip')}",
            "title": spec.get("title") or f"Save on {top_label}",
            "kind": "spend",
            "annualSavings": annual,
            "monthlySavings": round(raw_save / 12, 1),
            "summary": f"{_money(total, currency)} spent · {rate_label} back",
            "detail": f"{_money(total, currency)} across {len(matched)} charges ({top_label}).",
            "merchant": jump_merchant,
            "category": jump_category,
            "logo": spec.get("logo") or (top_merchants[0] if top_merchants else None),
        }
        clean_spec = {
            k: v
            for k, v in spec.items()
            if k not in ("merchant", "category", "jumpMerchant", "jumpCategory")
        }
        return _item(clean_spec, base, vars_)

    def static(spec: dict[str, Any]) -> dict[str, Any]:
        annual = float(spec.get("annualSavings") or 0)
        base = {
            "id": spec.get("id") or f"item-{_slug(spec.get('title', 'item'))}",
            "title": spec.get("title", ""),
            "kind": spec.get("kind", "structural"),
            "annualSavings": spec.get("annualSavings", 0),
            "monthlySavings": spec.get("monthlySavings", round(annual / 12, 1)),
            "summary": spec.get("summary", ""),
            "detail": spec.get("detail", ""),
            "merchant": spec.get("merchant"),
        }
        return _item(
            {k: v for k, v in spec.items() if k not in ("title", "summary", "detail")},
            base,
            {},
        )

    handlers = {
        "static": static,
        "fx_fees": fx_fees,
        "bank_fees": bank_fees,
        "price_jump": price_jump,
        "subscription": subscription,
        "spend": spend,
    }

    out: list[dict[str, Any]] = []
    explicit = cfg.get("items") or []
    for spec in explicit:
        fn = handlers.get(spec.get("type", "static"))
        if fn is None:
            continue
        item = fn(spec)
        if item:
            out.append(item)

    if cfg.get("auto", True):
        covered_types = {s.get("type") for s in explicit}
        covered_accounts = {
            s.get("account")
            for s in explicit
            if s.get("account") and s.get("type") != "spend"
        }
        covered_merchants = {
            s.get("merchant")
            for s in explicit
            if s.get("merchant") and s.get("type") != "spend"
        }
        skip = set(cfg.get("skip") or [])
        auto: list[dict[str, Any] | None] = []
        if "fx_fees" not in covered_types:
            auto.append(fx_fees({}))
        for account in sorted(
            {t["account"] for t in tx if t["category"] == "Fees & Banking"}
        ):
            if account not in covered_accounts:
                auto.append(bank_fees({"account": account}))
        for r in recurring:
            if r["merchant"] not in covered_merchants and r.get("priceIncrease"):
                auto.append(price_jump({"merchant": r["merchant"]}))
        ids = {i["id"] for i in out}
        for item in auto:
            if item and item["id"] not in skip and item["id"] not in ids:
                out.append(item)
                ids.add(item["id"])

    return sorted(out, key=lambda x: -x["annualSavings"])
