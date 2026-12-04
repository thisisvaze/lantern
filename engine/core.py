"""Shared helpers for importers and add-ons."""

from __future__ import annotations

import hashlib
import os
from pathlib import Path
from typing import Any

from .config import Paths
from .rules import Rules

MONTH_MAP = {
    "jan": 1,
    "feb": 2,
    "mar": 3,
    "apr": 4,
    "may": 5,
    "jun": 6,
    "jul": 7,
    "aug": 8,
    "sep": 9,
    "oct": 10,
    "nov": 11,
    "dec": 12,
}


def make_id(date: str, account: str, amount: float, raw: str, seq: int) -> str:
    """Stable transaction id. Category and business overrides are keyed by it, so never change it."""
    key = f"{date}|{account}|{amount:.2f}|{raw.strip().lower()}|{seq}"
    return hashlib.sha1(key.encode("utf-8")).hexdigest()[:12]


class Context:
    """What an importer or add-on gets: the config, the rules and the data folder paths."""

    def __init__(self, paths: Paths, config: dict[str, Any], rules: Rules):
        self.paths = paths
        self.config = config
        self.rules = rules

    @property
    def data_dir(self) -> Path:
        return self.paths.data

    def normalize(self, raw: str) -> str:
        return self.rules.normalize(raw)

    def classify(self, merchant: str, raw: str) -> str:
        return self.rules.classify(merchant, raw)

    def addon(self, name: str) -> dict[str, Any]:
        return self.config.get("addons", {}).get(name, {}) or {}

    def row(
        self,
        *,
        date: str,
        account: str,
        raw: str,
        amount: float,
        source: str | Path,
        seq: int = 1,
        id_raw: str | None = None,
        merchant: str | None = None,
        category: str | None = None,
        foreign: str | None = None,
    ) -> dict[str, Any]:
        """Build one transaction. amount: positive = money out, negative = refund/credit.

        id_raw defaults to raw; pass something else only to keep ids stable with an older parser.
        """
        raw = (raw or "").strip()
        merchant = merchant or self.normalize(raw)
        amount = round(float(amount), 2)
        return {
            "id": make_id(
                date, account, amount, id_raw if id_raw is not None else raw, seq
            ),
            "date": date,
            "month": date[:7],
            "year": int(date[:4]),
            "account": account,
            "merchant": merchant,
            "raw": raw,
            "amount": amount,
            "category": category or self.classify(merchant, raw),
            "foreign": foreign,
            "source": os.path.basename(str(source)),
        }
