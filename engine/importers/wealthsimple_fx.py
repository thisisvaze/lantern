"""Currency conversions from the Wealthsimple activities export (activities-export-*.csv).

Adds no spending rows; feeds the FX-fee figures and the "conversion fees" checklist item.
Option: feeRate (default 0.015, Wealthsimple's rate under $10k per conversion).
"""

from __future__ import annotations

import csv
from pathlib import Path
from typing import Any

NAME = "wealthsimple_fx"
DESCRIPTION = "Wealthsimple activities export (activities-export-*.csv): currency conversions only, for FX fees"


def parse(files: list[Path], source: dict, ctx) -> dict:
    fee_rate = float((source.get("options") or {}).get("feeRate", 0.015))
    home = (ctx.config.get("profile") or {}).get("currency") or "CAD"
    out: list[dict[str, Any]] = []
    seen: set[tuple[str, str, float]] = set()
    errors: list[str] = []
    for path in sorted(files, key=str):
        with open(path, newline="", encoding="utf-8-sig") as f:
            reader = csv.DictReader(f)
            needed = {"activity_type", "currency", "effective_date", "net_cash_amount"}
            if not needed <= set(reader.fieldnames or []):
                errors.append(f"{path.name}: not a Wealthsimple activities export (missing {sorted(needed - set(reader.fieldnames or []))})")
                continue
            for r in reader:
                if (r.get("activity_type") or "").strip() != "FxExchange":
                    continue
                if (r.get("currency") or "").strip() != home:
                    continue
                date = (r.get("effective_date") or "").strip()[:10]
                acct = (r.get("account_name") or "").strip()
                amt = round(abs(float(r.get("net_cash_amount") or 0)), 2)
                key = (date, acct, amt)
                if key in seen or amt == 0:
                    continue
                seen.add(key)
                out.append(
                    {
                        "date": date,
                        "year": int(date[:4]),
                        "account": acct,
                        "amount": amt,
                        "estimatedFee": round(amt * fee_rate, 2),
                        "description": (r.get("description") or "").strip(),
                    }
                )
    return {"transactions": [], "fxConversions": out, "errors": errors}
