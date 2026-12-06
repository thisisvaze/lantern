<p align="center"><img src="docs/favicon.svg" width="64" alt="Lantern logo"></p>

# Lantern

A local spending dashboard you set up by handing your bank statements to an AI agent. It reads the CSVs and PDFs your bank already gives you, so there's no bank login to share and no cloud account. Your statements and numbers stay on your machine.

<p align="center">
  <a href="https://thisisvaze.github.io/lantern/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-spending-dark.webp">
      <img src="docs/images/demo-spending-light.webp" width="960" alt="Lantern Spending tab showing yearly total, monthly spend bar chart, category breakdown, and top merchants">
    </picture>
  </a>
  <br>
  <a href="https://thisisvaze.github.io/lantern/"><strong>Try the live interactive demo →</strong></a>
</p>

## What it shows

- **Spending** - what you spent this year against last, monthly bars, categories as a list or month-by-month grid, and top merchants, with a search for any other; click any category, month, or merchant to expand and edit its transactions inline
- **Save** - split into **One-time fixes** (bank fees, price jumps, cancelled subscriptions) and **Ongoing habits** (cashback cards, FX workflows, gift cards), plus optional spend-less sliders and recurring bills
- **Transactions** - search everything, fix a category once and it sticks (per-item for receipt-matched orders), set your share (`%` or `$`) of anything split with someone, for one charge or for every charge from a merchant or in a category, and tag business or work expenses for CSV export
- **Plan** - income against rent, spending and tax set-aside, with your own key dates and notes
- **Settings** (the gear) - your data folder, what each account loaded, statement reconciliation, and customizable expense tagging (`Business`, `Sole Prop`, `Work`, `Reimbursable`, or off by default)

## Set it up with an agent

Works with any coding agent that reads `AGENTS.md` - Claude Code, Codex, OpenCode, Cursor etc.

```sh
git clone https://github.com/thisisvaze/lantern.git
cd lantern
npm install
```

Then open the folder in your agent and ask something like:

> set up Lantern for me - my statements are in ~/Downloads/statements

or, if your agent can use a browser:

> set up Lantern for me - I bank with Wealthsimple and have a Capital One card, download the last 12 months

The agent follows [AGENTS.md](AGENTS.md):

1. Creates a data folder (`~/Lantern` by default) outside the repo
2. Gets your statements into it, from a folder you give it or by downloading them in your logged-in browser (you do any login or 2FA yourself)
3. Matches each account to an importer, or writes a new one for your bank
4. Runs `python3 -m engine check` until every statement parses and every PDF total reconciles
5. Sorts the merchants it can't place into categories
6. Starts the dashboard at http://127.0.0.1:5190

Next month, ask it to refresh and it drops the new statements into the same folders.

## Ask your agent

Once it's running, there's more it can do. The dashboard shows each of these lines where the feature is still empty, and lists them all behind the gear. Click one to copy it.

| Say | What happens |
|---|---|
| find me a credit card that earns more on how i actually spend | Compares cards in your country with your real spending and puts the yearly gain on Save |
| go through my subscriptions and fees - what can i cut | Walks through your recurring bills and bank fees and puts what you pick on Save |
| sort out the merchants sitting in Other | Looks up each business and files it under a category |
| match my Amazon orders and Apple receipts to their charges - i wanna see what i bought | Puts item names on those charges |
| split my Costco trips by what was in the cart and check for price drops | Splits each Costco charge by department and finds refunds you can still claim (Costco Canada) |
| put my tax deadlines and account limits on the Plan tab | Adds the dates and numbers you give it under the cash flow model |
| add another bank or card to Lantern | Gets its statements with you and writes an importer if the bank is new |
| refresh Lantern - download last month's statements | Gets the new month from each bank and rebuilds |

## Try it with made-up data

```sh
./start.sh examples/demo
```

`examples/demo` is two years of invented card and bank statements. `python3 examples/make_demo.py` regenerates it up to last month.

## Set it up yourself

```sh
python3 -m engine init --data ~/Lantern --currency CAD --locale en-CA --country CA
```

Put your statements in `~/Lantern/statements/<account>/`, add a source for each account to `~/Lantern/lantern.config.json`, then:

```sh
python3 -m engine inventory --peek 3   # what's in the folder, which source reads each file
python3 -m engine check                # parse everything, list anything that looks off
./start.sh
```

[docs/config.md](docs/config.md) has every option.

## Banks

| | |
|---|---|
| Any CSV export | `csv` importer, mapped with options (columns, date format, sign, what to leave out) |
| Wealthsimple | chequing activity export, monthly statement CSVs, currency conversions |
| Scotiabank | credit card PDF statements (reconciled to the statement total), chequing fees |
| Capital One (Canada) | CSV export |
| Anything else | your agent writes an importer for it - see [docs/importers.md](docs/importers.md) |

Add-ons: Amazon and Apple receipts turn charges into item names, and Costco Canada receipts split each Costco trip into food, household, clothing etc. and catch price drops you can claim back.

## Privacy

- Your data folder lives outside the repo, and `.gitignore` keeps the usual names out too
- The server only listens on localhost unless you change it
- Statements are parsed on your machine with Python's standard library (PDFs via macOS PDFKit, or pdfplumber elsewhere)
- Merchant logos load from Google's favicon service, which sees which shops' domains you look at. Set `"logos": false` in your config to turn them off
- Your agent reads your statements to set things up, so use one you trust with them

## How it works

```
<data>/
  lantern.config.json         profile, sources, add-ons, plan, checklist
  rules.json                your merchant clean-up and category keywords
  merchant-categories.json  one-off merchant lookups
  importers/                importers written for your banks
  statements/               your statement files, any layout
  receipts/                 Amazon, Apple and Costco receipts
  .lantern/                   cache and the edits you make in the dashboard
```

`engine/` (Python, no dependencies) reads each source with its importer, cleans merchant names, picks categories, finds recurring bills and builds the checklist, then writes one JSON file. The dashboard (React + Vite) reads that file. Every category or business tag you set in the dashboard is keyed to a stable transaction id, so it survives every rebuild.

## Roadmap

Households are next: people with their own and joint accounts, shared or personal spending, and settle-ups that don't count twice. See [docs/roadmap.md](docs/roadmap.md).

## Requirements

Python 3.10+, Node 20+. macOS reads PDF statements out of the box; elsewhere `pip install pdfplumber`.

## License

MIT
