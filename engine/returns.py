"""Pair returns with the purchase they undo, so a returned TV isn't spending in one month and a
negative in another.

A purchase is returned when later credits at the same merchant (first two words of the name, since
card descriptors vary) add up to it to the cent within the window: one refund of the same amount,
or, when receipt item names show they're the same product, up to three credits such as price
adjustments plus the refund. A refund for the same named product also counts up to a year later
and within 2% of the price (fees and tax rounding). Both sides get
`returned` (the date it was settled) and a "Returned" tag; the dashboard leaves them out of
spending and shows them in Transactions.

Config: "returns": {"enabled": true, "windowDays": 120, "itemWindowDays": 365, "minAmount": 20}
"""

from __future__ import annotations

import re
from collections import defaultdict
from datetime import date
from itertools import combinations
from typing import Any


def _days(a: str, b: str) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def _cents(v: float) -> int:
    return round(abs(v) * 100)


def _merchant_key(name: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", name.lower())[:2])


def _items(t: dict[str, Any]) -> set[str]:
    """Product names from a receipt-matched item detail, without discount lines."""
    detail = (t.get("itemDetail") or "").split(":", 1)[-1]
    names = {n.strip().upper() for n in detail.replace(" + ", ",").split(",")}
    return {n for n in names if n and not n.startswith(("TPD/", "/", "REFUND")) and "(+" not in n}


def _find(p: dict[str, Any], credits: list[dict[str, Any]], window: int, item_window: int) -> list[dict[str, Any]] | None:
    target = _cents(p["amount"])
    product = _items(p)
    near = [c for c in credits if 0 <= _days(p["date"], c["date"]) <= window]

    def same_item(c: dict[str, Any]) -> bool:
        return bool(product and product & _items(c))

    def different_item(c: dict[str, Any]) -> bool:
        return bool(product and _items(c) and not product & _items(c))

    # One refund of the same amount, unless both receipts name items and they differ
    for c in near:
        if _cents(c["amount"]) == target and not different_item(c):
            return [c]
    # Price adjustments plus the refund, only when the receipts say it's the same product
    related = [c for c in near if same_item(c)][:10]
    for size in (2, 3):
        for combo in combinations(related, size):
            if sum(_cents(c["amount"]) for c in combo) == target:
                return list(combo)
    # The same named product returned later, give or take fees
    for c in credits:
        if same_item(c) and 0 <= _days(p["date"], c["date"]) <= item_window and abs(_cents(c["amount"]) - target) <= target * 0.02:
            return [c]
    return None


def pair(txns: list[dict[str, Any]], config: dict[str, Any]) -> int:
    cfg = config.get("returns") or {}
    if cfg.get("enabled") is False:
        return 0
    window = int(cfg.get("windowDays", 120))
    item_window = int(cfg.get("itemWindowDays", 365))
    min_amount = float(cfg.get("minAmount", 20))

    by_merchant: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for t in txns:
        by_merchant[_merchant_key(t["merchant"])].append(t)

    paired = 0
    for items in by_merchant.values():
        credits = sorted((t for t in items if t["amount"] < 0), key=lambda t: t["date"])
        if not credits:
            continue
        used: set[str] = set()
        for p in sorted((t for t in items if t["amount"] >= min_amount), key=lambda t: t["date"]):
            match = _find(p, [c for c in credits if c["id"] not in used], window, item_window)
            if not match:
                continue
            settled = max(c["date"] for c in match)
            for t in [p, *match]:
                used.add(t["id"])
                t["returned"] = settled
                t["tag"] = t.get("tag") or "Returned"
            paired += 1
    return paired
