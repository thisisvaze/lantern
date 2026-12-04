"""Scotiabank credit card PDF statements.

Each statement is reconciled: the parsed purchases must add up to the statement's
"Purchases/charges" total.
"""

from __future__ import annotations

import re
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any

from engine.core import MONTH_MAP
from engine.pdf import extract

NAME = "scotia_visa_pdf"
DESCRIPTION = "Scotiabank Visa / credit card PDF statements (reconciled to the statement's purchases total)"

TX_RE = re.compile(
    r"^(\d{3})\s+([A-Z][a-z]{2})\s+(\d{1,2})\s+([A-Z][a-z]{2})\s+(\d{1,2})\s+(.*?)\s+(\d[\d,]*\.\d{2})(\s*-)?$"
)
AMT_FX_RE = re.compile(r"AMT\s+([\d,]+\.\d{2})\s+([A-Z]{3})")
PERIOD_RE = re.compile(
    r"(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2},\s+(20\d{2})\s*-\s*(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2},\s+(20\d{2})"
)


def parse(files: list[Path], source: dict, ctx) -> dict:
    account = source.get("account") or "Scotia Visa"
    paths = [str(p) for p in sorted(files, key=str)]
    extracted = extract(paths)
    txns: list[dict[str, Any]] = []
    recs: list[dict[str, Any]] = []
    errors: list[str] = []

    for path in paths:
        body = extracted.get(path, "")
        if not body.strip():
            errors.append(f"{Path(path).name}: no text could be read from this PDF")
            continue
        fname = Path(path).name
        m_stmt = PERIOD_RE.search(body)
        if m_stmt:
            start_m = MONTH_MAP[m_stmt.group(1).lower()]
            start_y = int(m_stmt.group(2))
            end_y = int(m_stmt.group(4))
        else:
            m_yr = re.search(r"(20\d{2})", fname)
            end_y = int(m_yr.group(1)) if m_yr else datetime.now().year
            start_y = end_y
            start_m = 1

        m_pur = re.search(r"Purchases/charges \+\s*\$([\d,]+\.\d{2})", body)
        stmt_purchases = float(m_pur.group(1).replace(",", "")) if m_pur else 0.0
        parsed_pos = 0.0

        lines = body.splitlines()
        seq_map: dict[tuple[str, float, str], int] = defaultdict(int)
        for i, ln in enumerate(lines):
            flat = re.sub(r"\t+", " ", ln).strip()
            m = TX_RE.match(flat)
            if not m:
                continue
            ref, t_mon_s, t_day_s, _, _, desc, amt_s, minus = m.groups()
            if "PAYMENT FROM" in desc.upper():
                continue
            t_mon = MONTH_MAP[t_mon_s.lower()]
            # December purchases on a January statement belong to the earlier year
            tx_year = start_y if (start_y < end_y and t_mon >= start_m) else end_y
            date = f"{tx_year:04d}-{t_mon:02d}-{int(t_day_s):02d}"
            val = float(amt_s.replace(",", ""))
            spend_amt = round(-val if minus else val, 2)
            if not minus:
                parsed_pos += val

            # The original currency amount, if any, sits on the next line or two
            foreign = None
            for offset in (1, 2):
                if i + offset < len(lines):
                    nxt = re.sub(r"\t+", " ", lines[i + offset]).strip()
                    if (
                        TX_RE.match(nxt)
                        or nxt.startswith("SUB-TOTAL")
                        or nxt.startswith("Continued")
                    ):
                        break
                    m_fx = AMT_FX_RE.search(nxt)
                    if m_fx:
                        foreign = f"{m_fx.group(1)} {m_fx.group(2)}"
                        break

            merchant = ctx.normalize(desc)
            k = (date, spend_amt, merchant.lower())
            seq_map[k] += 1
            txns.append(
                ctx.row(
                    date=date,
                    account=account,
                    raw=desc,
                    amount=spend_amt,
                    source=path,
                    seq=seq_map[k],
                    id_raw=f"{ref}:{desc}",
                    merchant=merchant,
                    foreign=foreign,
                )
            )

        if not m_pur:
            errors.append(f"{fname}: no purchases total found, so it can't be reconciled")
            continue
        recs.append(
            {
                "file": fname,
                "statementTotal": round(stmt_purchases, 2),
                "parsedTotal": round(parsed_pos, 2),
                "diff": round(parsed_pos - stmt_purchases, 2),
            }
        )

    return {"transactions": txns, "reconciliations": recs, "errors": errors}
