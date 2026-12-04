"""Wealthsimple Chequing (cash account) CSVs.

Two kinds of file, both optional:
  - the activity export (chequing-activities-*.csv: transaction_date, transaction_type, payee, amount, status)
  - monthly statements (Chequing-*monthly-statement*.csv: date, transaction, description, amount)
The activity export wins for the dates it covers; monthly statements fill the rest.
"""

from __future__ import annotations

import csv
import fnmatch
from collections import defaultdict
from pathlib import Path
from typing import Any

NAME = "wealthsimple_chequing"
DESCRIPTION = "Wealthsimple Chequing: activity export (chequing-activities-*.csv) and/or monthly statement CSVs"


def parse(files: list[Path], source: dict, ctx) -> dict:
    account = source.get("account") or "Wealthsimple"
    activity = sorted(
        (
            p
            for p in files
            if fnmatch.fnmatch(p.name.lower(), "chequing-activities-*.csv")
        ),
        key=str,
    )
    monthly = sorted(
        {
            p
            for p in files
            if fnmatch.fnmatch(p.name.lower(), "chequing-*monthly-statement*.csv")
        },
        key=str,
    )
    txns: list[dict[str, Any]] = []
    # (date, amount, merchant) -> how many already taken, so overlapping exports don't double count
    seen_counts: dict[tuple[str, float, str], int] = defaultdict(int)

    spans: list[tuple[str, str]] = []
    for path in activity:
        file_dates: list[str] = []
        day_seq: dict[tuple[str, float, str], int] = defaultdict(int)
        with open(path, newline="", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                ttype = (r.get("transaction_type") or "").strip()
                if ttype not in ("Spend", "Prepaid Card", "Refund"):
                    continue
                if (r.get("status") or "").strip().lower() not in (
                    "completed",
                    "posted",
                    "",
                ):
                    continue
                date = (r.get("transaction_date") or "").strip()[:10]
                if not date:
                    continue
                file_dates.append(date)
                spend_amt = round(-float(r["amount"]), 2)
                raw_desc = (r.get("payee") or r.get("notes") or "Unknown").strip()
                merchant = ctx.normalize(raw_desc)
                k = (date, spend_amt, merchant.lower())
                day_seq[k] += 1
                if day_seq[k] <= seen_counts[k]:
                    continue
                seen_counts[k] = day_seq[k]
                txns.append(
                    ctx.row(
                        date=date,
                        account=account,
                        raw=raw_desc,
                        amount=spend_amt,
                        source=path,
                        seq=day_seq[k],
                        merchant=merchant,
                    )
                )
        if file_dates:
            spans.append((min(file_dates), max(file_dates)))

    # Monthly statements post on settlement dates, which can drift a day from the activity
    # export, so skip each export's whole date span rather than matching rows.

    def covered(d: str) -> bool:
        return any(lo <= d <= hi for lo, hi in spans)

    for path in monthly:
        day_seq = defaultdict(int)
        with open(path, newline="", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                tx_code = (r.get("transaction") or "").strip().upper()
                if tx_code not in ("SPEND", "SPEND_REFUND", "REFUND"):
                    continue
                date = (r.get("date") or "").strip()[:10]
                if not date or covered(date):
                    continue
                spend_amt = round(-float(r["amount"]), 2)
                raw_desc = (r.get("description") or "Unknown").strip()
                merchant = ctx.normalize(raw_desc)
                k = (date, spend_amt, merchant.lower())
                day_seq[k] += 1
                if day_seq[k] <= seen_counts[k]:
                    continue
                seen_counts[k] = day_seq[k]
                txns.append(
                    ctx.row(
                        date=date,
                        account=account,
                        raw=raw_desc,
                        amount=spend_amt,
                        source=path,
                        seq=day_seq[k],
                        merchant=merchant,
                    )
                )

    return {"transactions": txns}
