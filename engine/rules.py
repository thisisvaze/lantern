"""Merchant clean-up and categories.

Built-in rules live in engine/rules_default.json. A user's <data>/rules.json adds to them:
its patterns are tried first, its keywords join the matching category, and its maps win on
conflicts. Set "useDefaults": false in rules.json to ignore the built-in rules entirely.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from .config import ENGINE_DIR, read_json

DEFAULT_RULES_PATH = ENGINE_DIR / "rules_default.json"


def _merge(defaults: dict[str, Any], user: dict[str, Any]) -> dict[str, Any]:
    if user.get("useDefaults") is False:
        merged = {k: v for k, v in user.items() if k != "useDefaults"}
        merged.setdefault("categoryOrder", defaults["categoryOrder"])
        return merged

    out: dict[str, Any] = {}
    out["normalize"] = list(user.get("normalize", [])) + list(
        defaults.get("normalize", [])
    )
    out["stripPrefixes"] = list(defaults.get("stripPrefixes", [])) + [
        p
        for p in user.get("stripPrefixes", [])
        if p not in defaults.get("stripPrefixes", [])
    ]
    out["stripLocations"] = list(defaults.get("stripLocations", [])) + [
        c
        for c in user.get("stripLocations", [])
        if c not in defaults.get("stripLocations", [])
    ]

    order = list(defaults.get("categoryOrder", []))
    for c in user.get("categoryOrder", []) or []:
        if c not in order:
            order.insert(max(len(order) - 1, 0), c)
    out["categoryOrder"] = order

    cats: dict[str, list[str]] = {
        k: list(v) for k, v in defaults.get("categories", {}).items()
    }
    for cat, kws in (user.get("categories") or {}).items():
        cats.setdefault(cat, [])
        cats[cat].extend(k for k in kws if k not in cats[cat])
        if cat not in out["categoryOrder"]:
            out["categoryOrder"].insert(max(len(out["categoryOrder"]) - 1, 0), cat)
    out["categories"] = cats

    item_cats: dict[str, list[str]] = {
        k: list(v) for k, v in defaults.get("itemCategories", {}).items()
    }
    for cat, kws in (user.get("itemCategories") or {}).items():
        item_cats.setdefault(cat, [])
        item_cats[cat].extend(k for k in kws if k not in item_cats[cat])
        if cat not in out["categoryOrder"]:
            out["categoryOrder"].insert(max(len(out["categoryOrder"]) - 1, 0), cat)
    out["itemCategories"] = item_cats

    for key in ("subscriptions", "monthlyBilled", "notMonthly"):
        out[key] = list(defaults.get(key, [])) + [
            m for m in user.get(key, []) if m not in defaults.get(key, [])
        ]

    bookings: dict[str, list[str]] = {
        k: list(v) for k, v in defaults.get("tripBookings", {}).items()
    }
    for kind, kws in (user.get("tripBookings") or {}).items():
        bookings.setdefault(kind, [])
        bookings[kind].extend(k for k in kws if k not in bookings[kind])
    out["tripBookings"] = bookings

    item_subs: dict[str, Any] = json.loads(
        json.dumps(defaults.get("itemSubscriptions", {}))
    )
    for merchant, spec in (user.get("itemSubscriptions") or {}).items():
        base = item_subs.setdefault(merchant, {"items": [], "other": None})
        base["items"] = list(spec.get("items", [])) + list(base.get("items", []))
        if spec.get("other"):
            base["other"] = spec["other"]
    out["itemSubscriptions"] = item_subs

    by_merchant: dict[str, dict[str, Any]] = {}
    for spec in list(defaults.get("itemFromRaw", [])) + list(
        user.get("itemFromRaw", [])
    ):
        cur = by_merchant.get(spec["merchant"])
        if cur:
            cur["names"] = {**cur.get("names", {}), **spec.get("names", {})}
            cur["pattern"] = spec.get("pattern", cur["pattern"])
        else:
            by_merchant[spec["merchant"]] = {
                **spec,
                "names": dict(spec.get("names", {})),
            }
    out["itemFromRaw"] = list(by_merchant.values())

    out["transactionNotes"] = list(defaults.get("transactionNotes", [])) + list(
        user.get("transactionNotes", [])
    )
    out["merchantDomains"] = {
        **defaults.get("merchantDomains", {}),
        **(user.get("merchantDomains") or {}),
    }
    return out


class Rules:
    def __init__(self, user_rules_path: Path | None):
        defaults = read_json(DEFAULT_RULES_PATH, {})
        user = read_json(user_rules_path, {}) if user_rules_path else {}
        self.data = _merge(defaults, user)
        d = self.data
        self.normalize_rules = [
            (re.compile(p, re.I), name) for p, name in d.get("normalize", [])
        ]
        self.prefixes = [re.compile(p, re.I) for p in d.get("stripPrefixes", [])]
        locs = d.get("stripLocations", [])
        self.location_re = (
            re.compile(
                r"\s+(?:" + "|".join(re.escape(c) for c in locs) + r")\s+[A-Z]{2}$",
                re.I,
            )
            if locs
            else None
        )
        self.category_order: list[str] = d.get("categoryOrder", [])
        if "Other" not in self.category_order:
            self.category_order.append("Other")
        cats = d.get("categories", {})
        self.category_keywords = [
            (c, [k.lower() for k in cats[c]]) for c in cats if c != "Other"
        ]
        item_cats = d.get("itemCategories", {})
        self.item_category_patterns = [
            (
                c,
                [
                    re.compile(r"\b" + re.escape(k.strip()) + r"\b", re.I)
                    for k in item_cats[c]
                    if k.strip()
                ],
            )
            for c in item_cats
            if c != "Other"
        ]
        self.subscriptions = set(d.get("subscriptions", []))
        self.monthly_billed = set(d.get("monthlyBilled", []))
        self.not_monthly = set(d.get("notMonthly", []))
        self.item_subscriptions: dict[str, Any] = d.get("itemSubscriptions", {})
        self.item_from_raw = [
            {**s, "re": re.compile(s["pattern"], re.I)}
            for s in d.get("itemFromRaw", [])
        ]
        self.transaction_notes: list[dict[str, Any]] = d.get("transactionNotes", [])
        self.merchant_domains: dict[str, str] = d.get("merchantDomains", {})
        trip_bookings = d.get("tripBookings", {})
        # A hotel named after an airline is still a stay, so stays are tried first
        self.trip_bookings = [
            (kind, [k.lower() for k in trip_bookings.get(kind, [])])
            for kind in ("stay", "transport")
        ]

    @property
    def categories(self) -> list[str]:
        return list(self.category_order)

    def normalize(self, raw: str) -> str:
        s = re.sub(r"\s+", " ", (raw or "").strip())
        if not s:
            return "Unknown"
        sl = s.lower()
        for pat, clean in self.normalize_rules:
            if pat.search(sl):
                return clean
        cleaned = self.location_re.sub("", s) if self.location_re else s
        for p in self.prefixes:
            cleaned = p.sub("", cleaned)
        cleaned = re.sub(r"\s+\d{3,}$", "", cleaned).strip()
        if cleaned.isupper() and len(cleaned) > 4:
            cleaned = cleaned.title()
        return cleaned or s

    def classify(self, merchant: str, raw: str) -> str:
        both = f"{merchant.lower()} {(raw or '').lower()}"
        for cat, kws in self.category_keywords:
            if any(k in both for k in kws):
                return cat
        return "Other"

    def booking_kind(self, merchant: str, raw: str) -> str | None:
        """Return "stay" or "transport" when a travel charge is something booked for a trip."""
        both = f"{merchant.lower()} {(raw or '').lower()}"
        for kind, kws in self.trip_bookings:
            if any(k in both for k in kws):
                return kind
        return None

    def classify_item(self, item_detail: str | None) -> str | None:
        if not item_detail:
            return None
        for cat, patterns in self.item_category_patterns:
            if any(p.search(item_detail) for p in patterns):
                return cat
        return None


def load_learned(path: Path, categories: list[str]) -> dict[str, str]:
    """Merchant -> category looked up once (merchant-categories.json). Only fills "Other"."""
    saved = read_json(path, {})
    out: dict[str, str] = {}
    for merchant, entry in saved.items():
        cat = entry.get("category") if isinstance(entry, dict) else entry
        if cat in categories and cat != "Other":
            out[merchant] = cat
    return out
