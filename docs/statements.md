# Getting statements

What works best, in order: a CSV export of transactions, then monthly CSV statements, then PDF statements. OFX/QFX files work too through a custom importer. Get 12 months or more, one folder per account under `<data>/statements/`.

## Downloading them with an agent

Agents with browser automation (OpenCode Browse, Claude in Chrome, Playwright with the person's browser profile) or computer use can do the clicking:

1. Use the person's own logged-in browser. If the bank shows a login, 2FA, captcha or passkey prompt, hand it over and wait. Never type credentials.
2. Go to the bank's statements or documents page, or the transactions page with an export button. Pick the widest date range it allows.
3. Download into the browser's download folder, then move the files into `statements/<account>/` with names that sort by date (`visa-2026-03.pdf`).
4. Check you have every month: `python3 -m engine check` reports gaps per account.
5. Don't click anything that moves money, changes settings or opens new products. Read-only pages only.

Banks change their sites often. If a recipe below is out of date, find the new path, then update this file.

## Every month

Last month's statement is usually out within the first few days of the next one. If your agent can run on a schedule, a job on the 3rd works well:

1. `python3 -m engine check` shows the last month each account has.
2. Bank logins expire within minutes, so check each bank that is behind and, if it shows a login, ask the person once to log in and wait for their reply. Don't hold a browser open waiting.
3. Download the missing months into the same folders, then run `check` again. `python3 -m engine trips` shows any new trip or booking to name.

## Recipes

### Wealthsimple (Canada)

- Monthly statement CSVs, per account: `https://my.wealthsimple.com/app/docs?types=performance&startDate=2026-01-01&endDate=2026-12-31`, then the "CSV" button on each statement. Chequing files are named `Chequing-...monthly-statement....csv` and work with the `wealthsimple_chequing` importer.
- The chequing activity export (`chequing-activities-*.csv`) has exact transaction dates and covers longer ranges; the same importer prefers it over monthly files when both exist.
- The full activities export (`activities-export-*.csv`) holds currency conversions; point a `wealthsimple_fx` source at it to see FX fees.

### Scotiabank (Canada)

- Credit card: PDF e-statements, `scotia_visa_pdf` importer. Each statement is reconciled against its purchases total.
- Chequing: PDF e-statements, `scotia_chequing_pdf` importer (account fees only; card spending comes from the card's statements).

### Capital One (Canada)

- Transactions page, download as CSV. `capital_one_csv` importer.

### Costco (Canada)

Warehouse receipts with every item and its department, for the `costco` add-on:

1. Open `https://www.costco.ca/myaccount/` in the person's logged-in browser and go to Orders & Purchases, so the login token is fresh.
2. Evaluate `engine/addons/costco/fetch.js` in the page's main world. It returns the last 35 days of warehouse receipts as JSON (gas station receipts are skipped; change `DAYS` in the file to go further back). If it fails with HTTP 401 the login token went stale: reload the orders page and run it again.
3. Save the `receipts` array to a file and run `python3 -m engine costco merge <file>`.

### Amazon and Apple

Order and receipt emails or order-history pages can be turned into `receipts/amazon-orders.json` and `receipts/apple-receipts.json` (formats in [config.md](config.md)) so charges show what was bought.

## Any other bank

Most banks have a CSV export somewhere near the transactions list. Look at the first rows (`python3 -m engine inventory --peek 3`), then describe it with the `csv` importer's options: date column and format, description column, amount column (or debit/credit), whether money out is negative, and patterns for payments, transfers and income to exclude.
