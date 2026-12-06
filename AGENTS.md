# Lantern - notes for AI agents

Lantern is a local spending dashboard. The code is in this repo; each person's statements and settings live in their own **data folder** outside it. Your usual job is one of:

- **Set it up** for someone: get their statements into a data folder, point sources at them, and get `python3 -m engine check` clean.
- **Add a bank or card** to an existing setup.
- **Refresh**: download the newest statements into the same folders, then rebuild.
- **Answer an ask**. The dashboard shows people lines to paste to you where a feature is still empty, and lists them all behind the gear (`src/prompts.ts`): a better credit card, what to cut, the merchants in "Other", receipts, Costco, dates for the Plan tab. Each has a section or a setup step below.
- **Change the code** (see "Working on the code" at the end).

## Ground rules

- Never put anyone's data in this repo: no statements, no data folder, no screenshots of real numbers, no real merchant lists in tests or docs. `examples/demo` is made up; keep it that way.
- The data folder is private. Read what you need; don't paste whole statements into chat or send them to any web service. Never web-search a merchant that is a person's name (e-transfers, Zelle, PayPal or SumUp to a person).
- Never ask for or type bank passwords, 2FA codes or card numbers. If a site needs a login, hand the browser to the person and wait.
- Spending only. Leave out income, transfers between the person's own accounts, credit card payments and investment contributions, or they inflate or cancel the numbers.
- When a number matters (statement totals, fees), check it against the statement itself, not your estimate.

## The data folder

Default `~/Lantern`. Resolved from `--data DIR`, then `LANTERN_DATA_DIR`, then `dataDir` in `lantern.local.json` at the repo root (gitignored), then `~/Lantern`. `python3 -m engine where` prints it.

```
<data>/
  lantern.config.json         profile, sources, add-ons, plan, checklist   (you write this)
  rules.json                extra merchant clean-up and category keywords (optional)
  merchant-categories.json  one-off merchant -> category lookups          (optional)
  importers/*.py            importers written for this person's banks     (optional)
  statements/               suggested home for statement files; any layout works
  receipts/                 Amazon orders, Apple receipts, Costco receipts for add-ons
  .lantern/                   app-managed: cache.json, settings.json (edits made in the UI)
```

Full reference: [docs/config.md](docs/config.md).

## Setting someone up

1. **Ask** in one go: which banks and cards they use, which months they want (12+ is good), their home currency and country, whether they want an expense tag (e.g. **Business**, **Sole Prop**, **Work**, **Reimbursable** — off by default for personal-only setups), and where the data folder should go. Don't ask what you can see in the files.

2. **Create the folder**: `python3 -m engine init --data ~/Lantern --currency CAD --locale en-CA --country CA`. If it isn't `~/Lantern`, write `{"dataDir": "<path>"}` to `lantern.local.json` in the repo root.

3. **Get the statements** into `<data>/statements/<account>/`, one folder per account. Prefer CSV exports to PDFs, and transaction-level files over summaries. Either:
   - the person drops files in (or points you at a folder; copy them, don't move their originals), or
   - you download them with browser automation in their logged-in browser, or computer use for desktop apps. See [docs/statements.md](docs/statements.md) for how, and for recipes per bank. Name files so a glob can find them and they sort by date (`chequing-2026-03.csv`).

4. **Look**: `python3 -m engine inventory --peek 3` lists every file, which source reads it, and the first rows of unclaimed CSVs.

5. **Add one source per account** to `lantern.config.json`, picking the importer in this order:
   1. A built-in one: `python3 -m engine importers` (Wealthsimple, Scotiabank PDFs, Capital One, ...).
   2. The `csv` importer with options: column names, `dateFormat`, `sign`, and `exclude` patterns for payments, transfers and income. This covers most banks without code. Options are documented at the top of `engine/importers/generic_csv.py`.
   3. A custom importer in `<data>/importers/<bank>.py` for PDFs or odd formats. Copy the shape of `engine/importers/capital_one_csv.py` (CSV) or `scotia_visa_pdf.py` (PDF with reconciliation). Return reconciliations whenever the statement prints a total, so mistakes show up as a diff instead of a wrong chart. See [docs/importers.md](docs/importers.md).
   4. Last resort for a handful of messy PDFs: transcribe them into the canonical CSV (`date,description,amount`, ISO dates, positive = money out) under `statements/normalized/`, check each month's sum against the statement total, and read them with the `csv` importer.

   If the same card shows up twice (its own export, and as payments on a bank account), keep the card's own rows and exclude the payments on the bank side.

6. **Check**: `python3 -m engine check`. Repeat until there are no PROBLEMS. Then go through "Worth a look": month gaps usually mean a missing statement; large credits are often income or transfers that need an `exclude`; the same charge on two accounts means double counting.

7. **Categories**: `check` lists the biggest uncategorized merchants. Add keywords for chains to `rules.json` (`categories`, and `normalize` to merge spellings), and one-offs to `merchant-categories.json` as `{"Merchant": {"category": "Dining", "what": "ramen bar", "source": "web", "confidence": "high"}}`. Categories must be one of the names in `engine/rules_default.json` `categoryOrder` (or ones the person adds in `rules.json`). Look up only businesses, never people, and say which ones you guessed.

8. **Profile and plan**: fill `profile`, `spending` (rent paid outside the cards, a monthly target), `plan` (income lines with currency, `fxRates`, rent, card budget, tax set-aside) and `business` if self-employed. Leave `keyDates`, `notes` and checklist `items` empty unless the person gives you real ones; don't invent advice. When the person asks for savings, cashback, or credit card suggestions, see [Credit card & rewards suggestions](#credit-card--rewards-suggestions) below.

9. **Run it**: `./start.sh` (or `npm run dev`) and open http://127.0.0.1:5190. Tell the person what's loaded (accounts, months, statements reconciled) and anything you couldn't do.

## Refreshing

Download the new months into the same folders, then `python3 -m engine check` (the dashboard's Refresh button runs the same build). New files are picked up by the existing globs; only add a source for a new account.

## Credit card & rewards suggestions

Only run this when the person asks (never pitch cards unprompted):

1. Check their top spend categories, top merchants, and foreign-currency spend in `<data>/.lantern/cache.json` (last 12 months or latest full year, personal spend by default), alongside `profile.country` and the cards already in `sources`. For a charge split with someone, count the whole charge (`baseSpend`), not their share (`spend`): the card earns on everything put on it. Checklist items do this on their own.
2. Search current credit cards available in `profile.country` and compare earn rates, foreign-transaction fees, and annual fees against what their current cards earn.
3. Calculate **net annual savings** (extra rewards or FX savings minus any annual fee). Keep one-time signup bonuses separate from ongoing yearly value so numbers stay honest.
4. Add data-driven items to `checklist.items` in `lantern.config.json` (see [docs/config.md](docs/config.md)):
   - Use `type: "spend"` with `currentRate` and `targetRate` for category/merchant card routing, discounted gift cards, cashback portals, or loyalty programs (these default to `cadence: "habit"` under **Ongoing habits** on the Save tab; set `"cadence": "once"` for one-time account links).
   - Use `type: "static"` when a new card's net savings combine multiple categories or subtract an annual fee (defaults to `cadence: "once"` under **One-time fixes**; set `"cadence": "habit"` for recurring workflows like Norbert's Gambit). State the annual fee and rate assumptions plainly in `detail`.
5. Rebuild with `python3 -m engine check` so the Save tab updates.

## Subscriptions and fees

Only when the person asks what they can cut:

1. Read `recurringByYear` (the newest year) and `leaks` in `<data>/.lantern/cache.json`: every recurring bill with what it costs a year, plus the price jumps and bank fees the checklist already found.
2. Show them the list, biggest first, and ask which they would cancel, move to a cheaper plan, or keep. Point out overlaps the data shows, such as two cloud storage plans. Don't tell them to cancel something because of its name.
3. For each one they pick, add a `subscription` item to `checklist.items`, with `target` set to the cheaper monthly price if they named one ([docs/config.md](docs/config.md)). Bank fees and price jumps appear on their own while `checklist.auto` is on.
4. Rebuild with `python3 -m engine check` so the Save tab updates.

## Add-ons

- **receipts** (on by default): matches Amazon orders (`receipts/amazon-orders.json`) and Apple receipts (`receipts/apple-receipts.json`) to charges and shows item names. Formats in [docs/config.md](docs/config.md).
- **costco** (Costco Canada members): splits each Costco charge by receipt department and checks price drops. Fetch receipts with `engine/addons/costco/fetch.js` in a logged-in costco.ca tab, then `python3 -m engine costco merge <file>`; `python3 -m engine costco prices --human` lists refunds owed.

## Working on the code

- `engine/` (Python 3.10+, standard library only): `build.py` runs sources -> `enrich.py` -> add-ons -> learned categories -> UI overrides -> `recurring.py` -> `checklist.py`, and writes `<data>/.lantern/cache.json`. `rules.py` cleans merchant names and picks categories.
- `src/` (React + Vite + Tailwind): reads `GET /api/finance` (contract in `src/types.ts`). `server/apiPlugin.ts` serves it and runs the engine.
- Transaction ids (`engine/core.py` `make_id`) key every category and business override people make. Don't change how an existing importer builds ids.
- `src/prompts.ts` holds the lines people can paste to their agent; the README lists the same ones. When you add a workflow here, add its line there, and show it where the feature is empty (`AskAgent`).
- Before a PR: `npx tsc -b`, `python3 -m unittest discover tests` (made-up data only), and regenerate the demo with `python3 examples/make_demo.py` if you changed its shape. Don't commit `engine/bin/`, `.lantern/` or `lantern.local.json`.
