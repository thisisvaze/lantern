# Config reference

Everything below lives in the data folder. Only `lantern.config.json` is required, and only `profile` and `sources` matter on day one.

## lantern.config.json

```jsonc
{
  "profile": {
    "name": null,
    "currency": "CAD",        // ISO 4217; every amount in the dashboard is in this currency
    "locale": "en-CA",        // number and currency formatting
    "country": "CA",
    "region": "ON"
  },

  "sources": [
    {
      "id": "everyday-chequing",          // any short name
      "importer": "csv",                  // python3 -m engine importers
      "account": "My Bank Chequing",      // shown in the dashboard
      "paths": ["statements/my-bank/*.csv"],  // globs, relative to the data folder; ** works
      "options": { "sign": "outflow-negative", "exclude": ["PAYROLL", "TRANSFER"] },
      "enabled": true
    }
  ],

  "ignore": ["id-docs/*"],                // globs `inventory` should not list
  "logos": true,                          // false: no merchant logos, no requests to Google's favicon service

  "business": {
    "enabled": false,                     // off by default; turns on expense tagging, filter tab and CSV export
    "label": "Business",                  // customizable per profile: "Business", "Sole Prop", "Work", "Reimbursable", etc.
    "title": null,                        // longer name (optional); defaults to label
    "salesTaxLabel": null,                // e.g. "HST ITC", "GST", "VAT"; null hides sales tax
    "salesTaxRate": 0,                    // e.g. 0.13; tax you can claim back = amount * r / (1 + r)
    "autoTagMerchants": [],               // merchants that are always tagged
    "autoTagItems": []                    // words in matched receipt items (e.g. "MacBook")
  },

  "addons": {
    "receipts": {
      "enabled": true,
      // fixed item names for charges that are always the same thing
      "fixedItems": [{ "merchant": "Apple.com/Bill", "amount": 1.46, "item": "iCloud+ 50 GB" }]
    },
    "costco": {
      "enabled": false,
      "excludeCards": [],                 // last 4 digits of cards on the membership that aren't yours
      "taxRates": {},                     // receipt tax flag -> rate; default Ontario
      "itemRules": [],                    // [{"dept": 20, "match": "PROTEIN", "type": "Food", "category": "Groceries"}]
      "foodCourtUnder": 15
    }
  },

  "returns": {
    "enabled": true,                      // pair returns with purchases, fold refunds into what they refund
    "windowDays": 120,                    // a same-amount refund counts within this many days
    "itemWindowDays": 365,                // a refund for the same receipt item counts this long after
    "refundWindowDays": 180,              // a partial refund is applied to a purchase this recent
    "minAmount": 20
  },

  "trips": {
    "auto": true,                         // find trips in the statements (see Trips below)
    "gapDays": 3,                         // quiet days allowed inside one trip
    "minDays": 2,                         // shortest trip worth listing
    "bookAheadDays": 0,                   // above 0: guess that a booking is for the next trip starting this soon
    "skip": [],                           // start dates of found trips to hide, e.g. "2026-06-02"
    "items": []                           // trips you name yourself
  },

  "spending": {
    "monthlyRent": 0,                     // rent paid outside the cards, shown next to spending
    "monthlySpendTarget": 0,              // compared with your monthly spending without travel, under the Spending total
    "lifestyleTrim": { "Food Delivery": 50, "Convenience": 50, "Cafes & Treats": 30 }
  },

  "plan": {
    "income": [{ "label": "Salary", "amount": 6000, "currency": "USD" }],   // monthly
    "fxRates": { "USD": 1.39 },           // home currency per unit, for income in other currencies
    "monthlyRent": 0,
    "monthlyCardBudget": 0,
    "monthlyTaxSetAside": 0
  },

  "checklist": {
    "window": "12m",                      // or "year": the newest calendar year in the data
    "auto": true,                         // add conversion fees, bank fees and price jumps found in the data
    "skip": [],                           // ids of auto items to hide
    "items": []                           // see below
  },

  "keyDates": { "title": "Key dates", "subtitle": null, "items": [{ "date": "Apr 30", "text": "Taxes due", "value": "~$4,000" }] },
  "notes":    { "title": "Notes",     "subtitle": null, "items": [{ "label": "TFSA room", "value": "$7,000" }] }
}
```

Edits made in the dashboard (categories, checklist status, plan numbers, which trip a charge belongs to) are saved to `.lantern/settings.json` and win over the config.

### Trips

The Trips tab adds up each trip: what was booked for it and everything spent while away. A trip is a date range.

- **Found in the statements.** A run of days with charges that only happen away from home becomes a trip: a foreign currency (not on bills, shopping or anything that looks like an online order), or travel spending that isn't a booking, such as transit taps and park fees. It takes at least `minDays` days and three such charges. Cards that don't report the original currency give less to go on, so trips in the home currency often need an entry in `items`.
- **Named in the config.** An entry in `items` sets the dates and the name, and replaces any found trip it overlaps. A trip that starts after today shows as upcoming.
- **What counts.** Every purchase dated inside the trip, except `Bills & Subs` and `Fees & Banking`. Statements show the day a charge posted, so a purchase from the day before leaving can land inside.
- **Bookings.** Flights, trains, car rental, visas, hotels and rentals (Travel charges matching `tripBookings` in the rules) are usually charged weeks or months ahead, and a statement doesn't say which trip a flight was for. So a booking charged outside every trip is listed under "Bookings not on a trip" until someone places it: in the dashboard, with the luggage menu on the row, or in the trip's `bookings` list. Set `bookAheadDays` to have them go to the next trip starting within that many days instead; that is a guess when trips are close together.

```json
{
  "name": "Lisbon",
  "start": "2026-05-02",
  "end": "2026-05-09",
  "bookings": [
    { "merchant": "TAP Air Portugal", "from": "2026-02-01", "to": "2026-02-10" },
    { "merchant": "Airbnb", "date": "2026-03-14", "amount": 612.40 }
  ]
}
```

A booking matches on any of `merchant` (the cleaned-up name shown in the dashboard), `date` or `dates`, `from` and `to`, `amount`, or `id`; a plain string is a transaction id. `python3 -m engine trips` prints every trip with its total and the bookings still to place, with their ids.

### Checklist items

Each item is one of these types. Computed types fill in the amounts from the data and disappear when the data doesn't show anything (no charges, no jump, fees under the minimum). `title` and `detail` can use the listed variables with Python format syntax.

| type | needs | variables |
|---|---|---|
| `static` | `title`, `annualSavings`, `detail` | - |
| `fx_fees` | - (`minFee`, default 20) | `amount`, `fee`, `count`, `rate`, `year` |
| `bank_fees` | `account` (`minSum`, default 10) | `sum`, `count`, `account`, `year` |
| `price_jump` | `merchant` (`minDiff`, default 2) | `from`, `to`, `diff`, `month`, `merchant` |
| `subscription` | `merchant`; optional `target` (a cheaper monthly price) and `basis: "sum"` | `latest`, `first`, `sum`, `count`, `merchant`, `target`, `year` |
| `spend` | any of `merchant`/`merchants`, `category`/`categories`, `account`/`accounts`, `foreignOnly` (plus optional `excludeMerchants`, `includeBusiness`, `minSpend`, `minSavings`, `jumpMerchant`, `jumpCategory`), and `rate` or `currentRate` + `targetRate` | `spend`, `count`, `savings`, `ratePct`, `targetPct`, `currentPct`, `merchants`, `year` |

All types also take `id`, `kind` (`structural`, `subscription`, `bill`, `banking`, `spend`), `cadence` (`once` or `habit`), `summary` (short 1-line subtitle shown before expanding), `merchant`, `logo` (a merchant or account name whose logo to show) and `defaultStatus` (`open`, `keep`, `done`). On the Save tab, `cadence: "once"` items appear under **One-time fixes** (`To do` / `Done` / `Kept`), while `cadence: "habit"` items (the default for `kind: "spend"`) appear under **Ongoing habits** (`To try` / `Doing` / `Skipped`).

```json
{
  "type": "spend",
  "id": "delivery-gift-cards",
  "title": "Discounted gift cards for Uber & DoorDash",
  "merchants": ["Uber", "Uber Eats", "DoorDash"],
  "rate": 0.20,
  "jumpCategory": "Food Delivery",
  "detail": "${spend:,.0f} across {count} orders ({merchants}). Buying $100 e-gift cards at 20% off saves {ratePct:.0f}%."
}
```

```json
{
  "type": "subscription",
  "merchant": "Rogers",
  "target": 35,
  "title": "Rogers → a $35 plan",
  "detail": "Paying ${latest:.2f}/mo, up from ${first:.2f}."
}
```

## rules.json

Adds to `engine/rules_default.json`. Your patterns are tried first, your keywords join the built-in ones, and your maps win on conflicts. `"useDefaults": false` drops the built-in rules.

```jsonc
{
  "normalize": [["corner bakery", "Corner Bakery"]],     // regex on the descriptor -> clean merchant name
  "stripLocations": ["SPRINGFIELD"],                     // trailing "CITY XX" to drop from descriptors
  "categories": { "Cafes & Treats": ["corner bakery"] }, // substring keywords per category
  "categoryOrder": ["Kids"],                             // new categories, added before "Other"
  "subscriptions": ["Corner Bakery Club"],               // always treat as recurring
  "monthlyBilled": [],                                   // annualize x12 even after one charge
  "notMonthly": [],                                      // never annualize x12 (yearly bills)
  "tripBookings": {                                      // Travel charges that are bookings for a trip
    "transport": ["tap air"],                            //   flights, trains, buses, car rental, visas
    "stay": ["pousada"]                                  //   hotels, rentals, campsites
  },
  "itemSubscriptions": {                                 // one merchant billing several subscriptions
    "Apple.com/Bill": { "items": [{ "match": "Notion", "name": "Notion", "id": "sub-notion", "billing": "yearly" }] }
  },
  "itemFromRaw": [{ "merchant": "DoorDash", "pattern": "DOORDASH\\s*([A-Z0-9]+)", "names": { "TACOBELL": "Taco Bell" } }],
  "transactionNotes": [                                  // pin details on specific charges
    { "merchant": "Costco", "date": "2026-02-02", "amount": 449.99, "itemDetail": "Airline gift card", "category": "Travel" }
  ],
  "merchantDomains": { "Corner Bakery": "cornerbakery.com" }   // logos
}
```

Category order matters: the first category whose keyword appears in the merchant or descriptor wins.

## merchant-categories.json

One-off lookups for merchants the rules leave in "Other". Only fills "Other"; rules and your own edits win.

```json
{ "Ramen Isshin": { "category": "Dining", "what": "ramen restaurant", "source": "web", "confidence": "high" } }
```

## receipts/

- `amazon-orders.json`: `[{"date": "2026-03-02", "total": 26.82, "items": ["Shampoo", "Conditioner"]}]` (or `{"amazon": {"orders": [...]}}`)
- `apple-receipts.json`: `[{"date": "2026-09-02", "amount": 45.19, "item": "Concepts (yearly)", "businessDeductible": true, "reimbursedBy": null}]` (or `{"apple_charges": [...]}`)
- `costco/warehouse-receipts-raw-*.json`: written by `python3 -m engine costco merge`

## lantern.local.json (repo root, gitignored)

```json
{ "dataDir": "~/Documents/finance", "host": "127.0.0.1", "port": 5190 }
```

The server listens on localhost only unless you set `host` (or `HOST`) to something else.
