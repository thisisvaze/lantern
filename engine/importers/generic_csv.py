"""Any CSV, described by options in the source. Covers most bank and card exports without code.

Options (all optional unless noted):
  date            column name (default: first of Date, Transaction Date, Posted Date, Posting Date)
  dateFormat      strptime format, or a list to try in order (default: ISO 8601 only).
                  Set it for anything else; 03/04/2026 is ambiguous and is never guessed.
  description     column name, or a list of columns joined with a space
                  (default: first of Description, Merchant, Payee, Name, Details, Memo)
  amount          one signed amount column (default: Amount), or
  debit / credit  two unsigned columns (money out / money in)
  sign            "outflow-positive" (default; purchases are positive, like card exports and the
                  app itself) or "outflow-negative" (purchases are negative, like most bank exports)
  decimal         "." or ","; by default 1,234.56 and 1.234,56 are both read right, and a lone
                  comma is a decimal only when two digits follow it (12,50)
  account         column holding the account name (default: the source's "account")
  category        column holding a category; mapped through categoryMap, unknown ones are ignored
  categoryMap     {"Their category": "Our category"}
  foreign         column with the original-currency amount as text, e.g. "12.00 EUR"
  include         {"Column": ["value", ...]}: keep only rows whose column is one of these
  exclude         regexes (case-insensitive) on the description: rows that match are dropped.
                  Use it for card payments, transfers between your own accounts, and income.
  credits         "refunds" (default: money in counts as a refund) or "ignore"
  delimiter       default ","
  encoding        default "utf-8-sig"
  skipRows        lines to skip before the header row (default 0)

Columns named account, category or foreign are picked up without options.
The canonical format agents can convert anything into is: date,description,amount
(ISO dates, positive = money out), optionally with account,category,foreign columns.
"""

from __future__ import annotations

import csv
import math
import re
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any

NAME = "csv"
DESCRIPTION = "Any CSV export, mapped with options (columns, date format, sign, filters). Also the canonical format: date,description,amount"

DATE_COLS = ["Date", "Transaction Date", "Posted Date", "Posting Date"]
DESC_COLS = ["Description", "Merchant", "Payee", "Name", "Details", "Memo"]
MAX_ROW_ERRORS = 5


def _find(fields: list[str], name: str) -> str | None:
    if name in fields:
        return name
    lower = {f.lower().strip(): f for f in fields}
    return lower.get(name.lower().strip())


def _pick(fields: list[str], fallbacks: list[str]) -> str | None:
    for c in fallbacks:
        hit = _find(fields, c)
        if hit:
            return hit
    return None


def _num(s: Any, decimal: str | None) -> float:
    t = str(s or "").strip()
    if not t:
        return 0.0
    trailing_minus = t.endswith("-")
    neg = (t.startswith("(") and t.endswith(")")) or trailing_minus
    t = re.sub(r"[^\d.,\-]", "", t)
    if trailing_minus:
        t = t.rstrip("-")
    if decimal is None:
        # Both separators: the last one is the decimal point. Only a comma: decimal if 2 digits follow.
        if "," in t and "." in t:
            decimal = "," if t.rfind(",") > t.rfind(".") else "."
        elif t.count(",") == 1 and re.search(r",\d{2}$", t):
            decimal = ","
        else:
            decimal = "."
    group = "." if decimal == "," else ","
    t = t.replace(group, "").replace(decimal, ".")
    if t.count(".") > 1 or t in ("", "-", "."):
        raise ValueError(
            f"amount {s!r} isn't a number (decimal separator is {decimal!r})"
        )
    v = float(t)
    if not math.isfinite(v):
        raise ValueError(f"amount {s!r} isn't a number")
    return -v if neg else v


def _date(s: str, fmts: list[str] | None) -> str:
    s = (s or "").strip()
    if not fmts:
        m = re.match(r"\d{4}-\d{2}-\d{2}", s)
        if not m:
            raise ValueError(
                f"date {s!r} is not ISO (YYYY-MM-DD); set the dateFormat option"
            )
        return datetime.strptime(m.group(0), "%Y-%m-%d").strftime("%Y-%m-%d")
    for f in fmts:
        try:
            return datetime.strptime(s, f).strftime("%Y-%m-%d")
        except ValueError:
            continue
    raise ValueError(f"date {s!r} matches none of {fmts}")


def parse(files: list[Path], source: dict, ctx) -> dict:
    o = source.get("options") or {}
    fmts = o.get("dateFormat")
    if isinstance(fmts, str):
        fmts = [fmts]
    decimal = o.get("decimal")
    outflow_negative = o.get("sign", "outflow-positive") == "outflow-negative"
    excludes = [re.compile(p, re.I) for p in o.get("exclude", [])]
    include: dict[str, list[str]] = o.get("include") or {}
    cat_map: dict[str, str] = o.get("categoryMap") or {}
    known_cats = set(ctx.rules.categories)
    ignore_credits = o.get("credits") == "ignore"

    txns: list[dict[str, Any]] = []
    errors: list[str] = []
    seen_counts: dict[tuple, int] = defaultdict(int)

    for path in sorted(files, key=str):
        try:
            f = open(path, newline="", encoding=o.get("encoding", "utf-8-sig"))
        except OSError as e:
            errors.append(f"{path.name}: {e}")
            continue
        with f:
            for _ in range(int(o.get("skipRows", 0))):
                next(f, None)
            reader = csv.DictReader(f, delimiter=o.get("delimiter", ","))
            fields = [c for c in (reader.fieldnames or []) if c]

            # Columns the options name must exist; a typo would silently zero or drop everything
            missing: list[str] = []

            def col(opt: str, fallbacks: list[str] | None = None) -> str | None:
                if o.get(opt):
                    hit = _find(fields, o[opt])
                    if not hit:
                        missing.append(f"{opt}={o[opt]!r}")
                    return hit
                return _pick(fields, fallbacks) if fallbacks else None

            date_col = col("date", DATE_COLS)
            if isinstance(o.get("description"), list):
                desc_cols = [_find(fields, c) for c in o["description"]]
                missing += [
                    f"description={c!r}"
                    for c, hit in zip(o["description"], desc_cols)
                    if not hit
                ]
                desc_cols = [c for c in desc_cols if c]
            else:
                one = col("description", DESC_COLS)
                desc_cols = [one] if one else []
            debit_col = col("debit")
            credit_col = col("credit")
            amt_col = col("amount", None if o.get("debit") else ["Amount"])
            acct_col = col("account", ["account"])
            cat_col = col("category", ["category"])
            fx_col = col("foreign", ["foreign"])
            for c in include:
                if not _find(fields, c):
                    missing.append(f"include column {c!r}")

            if missing:
                errors.append(
                    f"{path.name}: no such column(s) {', '.join(missing)}; columns are {fields}"
                )
                continue
            if not date_col or not desc_cols or not (amt_col or debit_col):
                errors.append(
                    f"{path.name}: can't find date/description/amount columns in {fields}; set them in options"
                )
                continue

            day_seq: dict[tuple, int] = defaultdict(int)
            row_errors = 0
            for line_no, r in enumerate(reader, start=2 + int(o.get("skipRows", 0))):
                if not any((v or "").strip() for v in r.values() if isinstance(v, str)):
                    continue
                try:
                    if any(
                        (r.get(_find(fields, c) or "") or "").strip() not in vals
                        for c, vals in include.items()
                    ):
                        continue
                    raw = " ".join((r.get(c) or "").strip() for c in desc_cols).strip()
                    if not raw or any(p.search(raw) for p in excludes):
                        continue
                    if amt_col:
                        amount = _num(r.get(amt_col), decimal)
                        if outflow_negative:
                            amount = -amount
                    else:
                        amount = _num(r.get(debit_col), decimal) - (
                            _num(r.get(credit_col), decimal) if credit_col else 0.0
                        )
                    amount = round(amount, 2)
                    if amount == 0 or (amount < 0 and ignore_credits):
                        continue
                    date = _date(r.get(date_col) or "", fmts)
                except ValueError as e:
                    row_errors += 1
                    if row_errors <= MAX_ROW_ERRORS:
                        errors.append(f"{path.name} line {line_no}: {e}")
                    continue
                account = (
                    ((r.get(acct_col) or "").strip() if acct_col else "")
                    or source.get("account")
                    or source.get("id")
                    or "Account"
                )
                # Overlapping exports repeat rows: keep each (date, amount, description) as many
                # times as the busiest single file has it
                k = (date, amount, raw.lower(), account)
                day_seq[k] += 1
                if day_seq[k] <= seen_counts[k]:
                    continue
                seen_counts[k] = day_seq[k]
                their_cat = (r.get(cat_col) or "").strip() if cat_col else ""
                cat = cat_map.get(
                    their_cat, their_cat if their_cat in known_cats else None
                )
                txns.append(
                    ctx.row(
                        date=date,
                        account=account,
                        raw=raw,
                        amount=amount,
                        source=path,
                        seq=day_seq[k],
                        category=cat or None,
                        foreign=((r.get(fx_col) or "").strip() or None)
                        if fx_col
                        else None,
                    )
                )
            if row_errors > MAX_ROW_ERRORS:
                errors.append(
                    f"{path.name}: {row_errors - MAX_ROW_ERRORS} more bad rows"
                )
    return {"transactions": txns, "errors": errors}
