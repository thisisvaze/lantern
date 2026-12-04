"""Scotiabank chequing PDF e-statements: account fees only (monthly fee and wire fees).

Card spending on this account usually shows up on the card's own statement, so only the
"Service charge" lines are taken.
"""

from __future__ import annotations

import re
from datetime import datetime
from pathlib import Path
from typing import Any

from engine.core import MONTH_MAP
from engine.pdf import extract

NAME = "scotia_chequing_pdf"
DESCRIPTION = "Scotiabank chequing PDF e-statements: monthly and wire fees only"

SVC_RE = re.compile(
    r"\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\s+Service charge\s+([\d,]+\.\d{2})\b"
)
MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December"
OPEN_RE = re.compile(rf"Opening Balance on\s+({MONTHS})\s+\d{{1,2}},\s+(20\d{{2}})")
CLOSE_RE = re.compile(rf"Closing Balance on\s+({MONTHS})\s+\d{{1,2}},\s+(20\d{{2}})")


def parse(files: list[Path], source: dict, ctx) -> dict:
    account = source.get("account") or "Scotia Chequing"
    paths = [str(p) for p in sorted(files, key=str)]
    extracted = extract(paths)
    txns: list[dict[str, Any]] = []
    errors: list[str] = []

    for path in paths:
        body = extracted.get(path, "")
        if not body.strip():
            errors.append(f"{Path(path).name}: no text could be read from this PDF")
            continue
        m_open = OPEN_RE.search(body)
        m_close = CLOSE_RE.search(body)
        start_y = int(m_open.group(2)) if m_open else datetime.now().year
        end_y = int(m_close.group(2)) if m_close else start_y
        start_m = MONTH_MAP[m_open.group(1)[:3].lower()] if m_open else 1

        lines = body.splitlines()
        seq = 0
        for i, ln in enumerate(lines):
            flat = re.sub(r"\t+", " ", ln).strip()
            m = SVC_RE.search(flat)
            if not m:
                continue
            mon_s, day_s, amt_s = m.groups()
            mon = MONTH_MAP[mon_s.lower()]
            tx_year = start_y if (start_y < end_y and mon >= start_m) else end_y
            date = f"{tx_year:04d}-{mon:02d}-{int(day_s):02d}"
            val = float(amt_s.replace(",", ""))
            next_ln = lines[i + 1].lower() if i + 1 < len(lines) else ""
            is_wire = (val == 15.0) or ("wire" in next_ln)
            merchant = "Scotia Wire Fee" if is_wire else "Scotia Monthly Fee"
            seq += 1
            txns.append(
                ctx.row(
                    date=date,
                    account=account,
                    raw=f"Service charge ({merchant})",
                    amount=val,
                    source=path,
                    seq=seq,
                    id_raw=f"{merchant}:{seq}",
                    merchant=merchant,
                    category="Fees & Banking",
                )
            )

    return {"transactions": txns, "errors": errors}
