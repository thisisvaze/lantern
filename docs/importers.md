# Writing an importer

Try the `csv` importer with options first (see the top of `engine/importers/generic_csv.py`). Write an importer when a bank only gives PDFs, or its export needs logic that options can't express.

Importers for one person's banks go in `<data>/importers/<name>.py`. Importers that would help anyone with that bank can go in `engine/importers/` as a pull request, with no real data in it.

## Shape

```python
"""My Bank credit card PDF statements."""

from __future__ import annotations

import re
from pathlib import Path

from engine.pdf import extract   # macOS: layout-aware text, rows joined by tabs

NAME = "mybank_card_pdf"
DESCRIPTION = "My Bank credit card PDF statements"


def parse(files: list[Path], source: dict, ctx) -> dict:
    account = source.get("account") or "My Bank Card"
    texts = extract([str(p) for p in files])
    txns, recs = [], []
    for path, text in texts.items():
        parsed = 0.0
        for line in text.splitlines():
            m = re.match(r"(\d{4}-\d{2}-\d{2})\t(.+?)\t(-?[\d,]+\.\d{2})$", line)
            if not m:
                continue
            amount = float(m.group(3).replace(",", ""))
            parsed += max(amount, 0)
            txns.append(ctx.row(date=m.group(1), account=account, raw=m.group(2), amount=amount, source=path))
        total = re.search(r"Purchases\s+\$([\d,]+\.\d{2})", text)
        if total:
            stated = float(total.group(1).replace(",", ""))
            recs.append({"file": Path(path).name, "statementTotal": stated,
                         "parsedTotal": round(parsed, 2), "diff": round(parsed - stated, 2)})
    return {"transactions": txns, "reconciliations": recs}
```

Then point a source at it: `{"id": "mybank-card", "importer": "mybank_card_pdf", "account": "My Bank Card", "paths": ["statements/mybank/*.pdf"]}`.

## Rules

- **Amounts**: positive = money out, negative = refund or credit. Skip payments to the card and transfers.
- **`ctx.row(...)`** builds a transaction: it cleans the merchant name, picks a category and makes a stable id. Pass `seq` (1, 2, ...) when the same date, amount and description repeats, so both rows survive with different ids. Pass `category=` only when you know better than the rules (a fee line, say).
- **Ids** are what category and business edits are keyed by. Once people use an importer, don't change how its ids are built (`date`, `account`, `amount`, `id_raw or raw`, `seq`).
- **Reconcile** whenever the statement prints a total. A diff in `check` is how a parsing mistake gets caught.
- **Foreign currency**: put the original amount in `foreign` as text (`"12.00 EUR"`); `amount` stays in the home currency.
- **FX conversions** (optional): return `fxConversions: [{date, year, account, amount, estimatedFee, description}]` to feed the conversion-fee figures.
- **Errors**: return `errors: ["file.csv: why"]` for files you skip; raise for anything unexpected. One failing source doesn't stop the others.
- Standard library only, so it runs anywhere Python does.

## Testing

```
python3 -m engine importers          # is it listed?
python3 -m engine check              # files, transactions, reconciliation, gaps
```

Compare a month or two by hand against the PDF: count of transactions, the biggest charge, any refund.
