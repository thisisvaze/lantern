"""Recurring bills and subscriptions."""

from __future__ import annotations

import re
from collections import defaultdict
from typing import Any

# Merchants in these categories repeat because of habit, not a subscription
HABIT_CATEGORIES = {
    "Groceries",
    "Cafes & Treats",
    "Dining",
    "Convenience",
    "Pharmacy",
    "Personal care",
    "Transit & Rides",
}


def _entry(
    id_: str, name: str, items: list[dict[str, Any]], annualized: float, category: str
) -> dict[str, Any]:
    return {
        "id": id_,
        "merchant": name,
        "category": category,
        "account": items[-1]["account"],
        "monthsActive": len({t["month"] for t in items}),
        "count": len(items),
        "latestAmount": items[-1]["amount"],
        "earliestAmount": items[0]["amount"],
        "totalSpent": round(sum(t["amount"] for t in items), 2),
        "annualized": round(annualized, 2),
        "lastDate": items[-1]["date"],
        "priceIncrease": None,
        "foreign": None,
        "transactions": items[::-1],
    }


def _split_by_item(
    merchant: str,
    spec: dict[str, Any],
    items_sorted: list[dict[str, Any]],
    txns: list[dict[str, Any]],
    year: int | None,
) -> list[dict[str, Any]]:
    """One merchant that bills several subscriptions (e.g. Apple): one row per item."""
    refund_pool = [
        round(-t["amount"], 2)
        for t in txns
        if (year is None or t["year"] == year)
        and t["merchant"] == merchant
        and t["amount"] < 0
    ]
    net: list[dict[str, Any]] = []
    for t in items_sorted:
        amt = round(t["amount"], 2)
        if amt in refund_pool:
            refund_pool.remove(amt)
            continue
        if (t.get("tag") or "").startswith("Reimbursed"):
            continue
        net.append(t)

    out: list[dict[str, Any]] = []
    used: set[str] = set()
    for item in spec.get("items", []):
        group = [
            t
            for t in net
            if t["id"] not in used and item["match"] in (t.get("itemDetail") or "")
        ]
        if not group:
            continue
        used.update(t["id"] for t in group)
        monthly = item.get("billing", "monthly") == "monthly"
        annual = (
            group[-1]["amount"] * 12 if monthly else sum(t["amount"] for t in group)
        )
        out.append(_entry(item["id"], item["name"], group, annual, "Bills & Subs"))
    other = [t for t in net if t["id"] not in used]
    if other and spec.get("other"):
        o = spec["other"]
        out.append(
            _entry(
                o["id"],
                o["name"],
                other,
                sum(t["amount"] for t in other),
                "Bills & Subs",
            )
        )
    return out


def detect(txns: list[dict[str, Any]], year: int | None, rules) -> list[dict[str, Any]]:
    by_merchant: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for t in txns:
        if (year is None or t["year"] == year) and t["amount"] > 0:
            by_merchant[t["merchant"]].append(t)

    recurring: list[dict[str, Any]] = []
    for merchant, items in by_merchant.items():
        months = sorted({t["month"] for t in items})
        if merchant not in rules.subscriptions and merchant not in rules.monthly_billed:
            # Steady monthly charges: 3+ months, amounts within 25%, about one charge a month
            if len(months) < 3:
                continue
            amts = [t["amount"] for t in items]
            avg = sum(amts) / len(amts)
            if avg <= 0 or any(abs(a - avg) / avg > 0.25 for a in amts):
                continue
            if len(items) / len(months) > 1.4:
                continue
            if items[0]["category"] in HABIT_CATEGORIES:
                continue

        items_sorted = sorted(items, key=lambda x: x["date"])

        if merchant in rules.item_subscriptions:
            recurring.extend(
                _split_by_item(
                    merchant,
                    rules.item_subscriptions[merchant],
                    items_sorted,
                    txns,
                    year,
                )
            )
            continue

        total = round(sum(t["amount"] for t in items_sorted), 2)
        latest = items_sorted[-1]
        earliest = items_sorted[0]

        price_inc = None
        if len(months) >= 3 and latest["amount"] > earliest["amount"] + 1.0:
            diff_mo = round(latest["amount"] - earliest["amount"], 2)
            price_inc = {
                "from": earliest["amount"],
                "to": latest["amount"],
                "monthlyDiff": diff_mo,
                "yearlyDiff": round(diff_mo * 12, 2),
            }

        monthly_like = len(months) >= 2 or merchant in rules.monthly_billed
        annualized = (
            round(latest["amount"] * 12, 2)
            if (monthly_like and merchant not in rules.not_monthly)
            else total
        )

        recurring.append(
            {
                "id": "sub-" + re.sub(r"[^a-z0-9]+", "-", merchant.lower()).strip("-"),
                "merchant": merchant,
                "category": latest["category"],
                "account": latest["account"],
                "monthsActive": len(months),
                "count": len(items_sorted),
                "latestAmount": latest["amount"],
                "earliestAmount": earliest["amount"],
                "totalSpent": total,
                "annualized": annualized,
                "lastDate": latest["date"],
                "priceIncrease": price_inc,
                "foreign": next(
                    (t["foreign"] for t in reversed(items_sorted) if t.get("foreign")),
                    None,
                ),
                "transactions": items_sorted[::-1],
            }
        )

    return sorted(recurring, key=lambda x: -x["annualized"])
