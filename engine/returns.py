"""Pair returns with the purchase they undo, so a returned TV isn't spending in one month and a
negative in another.

A purchase is returned when later credits at the same merchant, within the window, add up to it
to the cent: one refund of the same amount, or (when receipt item names show they're the same
product) up to three credits such as price adjustments plus the refund. Both sides get
`returned` (the date it was settled) and a "Returned" tag; the dashboard leaves them out of
spending and shows them in Transactions.

Config: "returns": {"enabled": true, "windowDays": 120, "minAmount": 20}
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date
from itertools import combinations
from typing import Any


def _days(a: str, b: str) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def _cents(v: float) -> int:
    return round(abs(v) * 100)


def _items(t: dict[str, Any]) -> set[str]:
    """Product names from a receipt-matched item detail, without discount lines."""
    detail = (t.get("itemDetail") or "").split(":", 1)[-1]
    names = {n.strip().upper() for n in detail.replace(" + ", ",").split(",")}
    return {
        n
        for n in names
        if n and not n.startswith(("TPD/", "/", "REFUND")) and "(+" not in n
    }


def pair(txns: list[dict[str, Any]], config: dict[str, Any]) -> int:
    cfg = config.get("returns") or {}
    if cfg.get("enabled") is False:
        return 0
    window = int(cfg.get("windowDays", 120))
    min_amount = float(cfg.get("minAmount", 20))

    by_merchant: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for t in txns:
        by_merchant[t["merchant"]].append(t)

    paired = 0
    for items in by_merchant.values():
        credits = sorted((t for t in items if t["amount"] < 0), key=lambda t: t["date"])
        if not credits:
            continue
        used: set[str] = set()
        for p in sorted(
            (t for t in items if t["amount"] >= min_amount), key=lambda t: t["date"]
        ):
            cands = [
                c
                for c in credits
                if c["id"] not in used and 0 <= _days(p["date"], c["date"]) <= window
            ]
            if not cands:
                continue
            target = _cents(p["amount"])
            product = _items(p)
            # Same amount is enough, unless both receipts name items and they differ
            match = next(
                (
                    [c]
                    for c in cands
                    if _cents(c["amount"]) == target and not (product and _items(c) and not product & _items(c))
                ),
                None,
            )
            if match is None:
                # Several credits only when the receipts say they're the same product
                related = [c for c in cands if product and product & _items(c)][:10]
                for size in (2, 3):
                    match = next(
                        (
                            list(combo)
                            for combo in combinations(related, size)
                            if sum(_cents(c["amount"]) for c in combo) == target
                        ),
                        None,
                    )
                    if match:
                        break
            if not match:
                continue
            settled = max(c["date"] for c in match)
            for t in [p, *match]:
                used.add(t["id"])
                t["returned"] = settled
                t["tag"] = t.get("tag") or "Returned"
            paired += 1
    return paired
