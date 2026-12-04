"""Capital One (Canada) credit card CSV export: Transaction Date, Description, Debit, Credit."""

from __future__ import annotations

import csv
from collections import defaultdict
from pathlib import Path
from typing import Any

NAME = "capital_one_csv"
DESCRIPTION = (
    "Capital One credit card CSV (Transaction Date, Description, Debit, Credit columns)"
)


def parse(files: list[Path], source: dict, ctx) -> dict:
    account = source.get("account") or "Capital One"
    txns: list[dict[str, Any]] = []
    errors: list[str] = []
    # Overlapping exports repeat rows: keep each (date, amount, description) as many times as
    # the busiest single file has it, so two identical coffees on one day both stay
    seen_counts: dict[tuple[str, float, str], int] = defaultdict(int)
    for path in sorted(set(files), key=str):
        try:
            with open(path, newline="", encoding="utf-8-sig") as f:
                reader = csv.DictReader(f)
                reader.fieldnames = [c.strip() for c in (reader.fieldnames or [])]
                fields = reader.fieldnames
                if "Transaction Date" not in fields or "Description" not in fields:
                    errors.append(f"{path.name}: not a Capital One export (columns: {fields})")
                    continue
                seq = 0
                day_seq: dict[tuple[str, float, str], int] = defaultdict(int)
                for r in reader:
                    date = (r.get("Transaction Date") or "").strip()[:10]
                    raw_desc = (r.get("Description") or "").strip()
                    if not date:
                        continue
                    debit = float(r["Debit"]) if (r.get("Debit") or "").strip() else 0.0
                    credit = float(r["Credit"]) if (r.get("Credit") or "").strip() else 0.0
                    # Payments to the card are credits; a merchant with PAYMENT in its name is not
                    if credit > 0 and debit == 0 and "PAYMENT" in raw_desc.upper():
                        continue
                    spend_amt = round(debit - credit, 2)
                    if spend_amt == 0:
                        continue
                    seq += 1
                    k = (date, spend_amt, raw_desc.lower())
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
                            seq=seq,
                        )
                    )
        except (OSError, ValueError, KeyError) as e:
            errors.append(f"{path.name}: {e}")
    return {"transactions": txns, "errors": errors}
