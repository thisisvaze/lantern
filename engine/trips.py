"""Trips: what each one cost, from the flights and stays booked for it to what was spent while away.

A trip is a date range. Ranges come from "trips.items" in the config and, unless "auto" is off,
from the statements: a run of days with charges that only happen away from home (a foreign
currency, or travel spending that isn't a booking), at least `minDays` days and three charges.
Cards that don't report the original currency give less to go on, so trips at home in the home
currency usually need a config entry.

Every purchase dated inside a trip belongs to it, except bills and bank fees. Travel bookings
(airlines, trains, car rental, hotels, rentals: rules "tripBookings") are usually charged weeks
or months before, and nothing on a statement says which trip a flight was for. So a booking
charged outside every trip is left for the person to place: a trip's "bookings" list, or a choice
saved in the dashboard (settings "txTrips"), pins a charge to a trip or to none. Until then it
keeps `tripPart` without `trip`, and the dashboard lists it. `bookAheadDays` above 0 instead
sends such a booking to the next trip starting within that many days, which is a guess.

Each transaction on a trip gets `trip` (the trip id) and `tripPart`: "transport", "stay" or "away".

Config: "trips": {"auto": true, "gapDays": 3, "minDays": 2, "bookAheadDays": 0,
                  "skip": ["2026-06-02"],
                  "items": [{"name": "Lisbon", "start": "2026-05-02", "end": "2026-05-09",
                             "bookings": [{"merchant": "TAP", "from": "2026-02-01", "to": "2026-02-10"}]}]}
"""

from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Any

from .rules import Rules

# Charged the same whether you're home or away
NOT_TRIP_SPENDING = {"Bills & Subs", "Fees & Banking"}
# A foreign currency here is as likely an online order as a trip
NOT_EVIDENCE = NOT_TRIP_SPENDING | {"Shopping", "Other"}
ONLINE = re.compile(r"www\.|\.(?:com|org|net|gov|io|co|ca|uk|eu)\b", re.I)
MIN_CHARGES = 3


def _iso(value: Any) -> str | None:
    try:
        return date.fromisoformat(str(value)).isoformat()
    except ValueError:
        return None


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def _pin_matches(pin: Any, t: dict[str, Any]) -> bool:
    if isinstance(pin, str):
        return pin == t["id"]
    if not isinstance(pin, dict) or not pin:
        return False
    if pin.get("id") and pin["id"] != t["id"]:
        return False
    if pin.get("merchant") and pin["merchant"].lower() != t["merchant"].lower():
        return False
    dates = pin.get("dates") or ([pin["date"]] if pin.get("date") else [])
    if dates and t["date"] not in dates:
        return False
    if pin.get("from") and t["date"] < str(pin["from"]):
        return False
    if pin.get("to") and t["date"] > str(pin["to"]):
        return False
    if "amount" in pin and abs(float(pin["amount"]) - t["amount"]) >= 0.05:
        return False
    return True


def _is_evidence(t: dict[str, Any], kind: str | None) -> bool:
    """A charge that says the card was away from home that day."""
    if t["amount"] <= 0 or t.get("returned") or ONLINE.search(t["raw"]):
        return False
    if t.get("foreign"):
        return t["category"] not in NOT_EVIDENCE
    return t["category"] == "Travel" and kind is None


def _windows(days: dict[str, int], gap: int, min_days: int) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    run: list[str] = []

    def close() -> None:
        if len(run) >= min_days and sum(days[d] for d in run) >= MIN_CHARGES:
            out.append((run[0], run[-1]))

    for d in sorted(days):
        if run and (date.fromisoformat(d) - date.fromisoformat(run[-1])).days > gap:
            close()
            run = []
        run.append(d)
    close()
    return out


def build(
    txns: list[dict[str, Any]],
    config: dict[str, Any],
    rules: Rules,
    saved: dict[str, Any],
    today: date,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Tag transactions with their trip and return (trips, stats). Run after refunds are applied."""
    cfg = config.get("trips") or {}
    gap = int(cfg.get("gapDays", 3))
    min_days = int(cfg.get("minDays", 2))
    ahead = int(cfg.get("bookAheadDays", 0))
    errors: list[str] = []

    trips: list[dict[str, Any]] = []
    pins: list[tuple[Any, str]] = []
    for i, item in enumerate(cfg.get("items") or []):
        start, end = _iso(item.get("start")), _iso(item.get("end"))
        label = item.get("name") or f"item {i + 1}"
        if not start or not end or end < start:
            errors.append(
                f"trip {label!r}: start and end must be dates (YYYY-MM-DD), start first"
            )
            continue
        trip_id = str(item.get("id") or f"{_slug(item.get('name') or 'trip')}-{start}")
        trips.append(
            {
                "id": trip_id,
                "name": item.get("name"),
                "start": start,
                "end": end,
                "auto": False,
            }
        )
        pins += [(pin, trip_id) for pin in item.get("bookings") or []]

    kinds = {
        t["id"]: rules.booking_kind(t["merchant"], t["raw"])
        if t["category"] == "Travel"
        else None
        for t in txns
    }

    if cfg.get("auto", True):
        days: dict[str, int] = {}
        for t in txns:
            if _is_evidence(t, kinds[t["id"]]):
                days[t["date"]] = days.get(t["date"], 0) + 1
        skip = {str(s).removeprefix("auto-") for s in cfg.get("skip") or []}
        for start, end in _windows(days, gap, min_days):
            if start in skip or any(
                start <= x["end"] and end >= x["start"] for x in trips
            ):
                continue
            trips.append(
                {
                    "id": f"auto-{start}",
                    "name": None,
                    "start": start,
                    "end": end,
                    "auto": True,
                }
            )

    trips.sort(key=lambda x: x["start"])
    by_id = {x["id"]: x for x in trips}
    for x in trips:
        x["upcoming"] = x["start"] > today.isoformat()

    chosen = saved.get("txTrips") or {}
    unmatched = 0
    for t in txns:
        t.pop("trip", None)
        t.pop("tripPart", None)
        if t["amount"] <= 0 or t.get("returned"):
            continue
        kind = kinds[t["id"]]
        target: str | None = chosen.get(t["id"])
        if target is None:
            target = next((tid for pin, tid in pins if _pin_matches(pin, t)), None)
        if target == "none":
            continue
        if target not in by_id:
            target = None
            inside = next(
                (x for x in trips if x["start"] <= t["date"] <= x["end"]), None
            )
            if inside:
                if t["category"] in NOT_TRIP_SPENDING:
                    continue
                target = inside["id"]
            elif kind and ahead > 0:
                limit = (
                    date.fromisoformat(t["date"]) + timedelta(days=ahead)
                ).isoformat()
                nxt = next((x for x in trips if t["date"] < x["start"] <= limit), None)
                target = nxt["id"] if nxt else None
        if target:
            t["trip"] = target
            t["tripPart"] = kind or "away"
        elif kind:
            t["tripPart"] = kind
            unmatched += 1

    return trips, {"unmatched": unmatched, "errors": errors}
