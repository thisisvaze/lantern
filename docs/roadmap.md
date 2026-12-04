# Roadmap

## v2: households

Right now Lantern is one person's view. Couples and roommates share rent, groceries and trips, pay each other back, and sometimes use each other's cards, so a single view either counts things twice or misses them.

### Plan

- **People**: `"people": [{"id": "me", "name": "Sam"}, {"id": "alex", "name": "Alex"}]` in `lantern.config.json`.
- **Owners**: every source gets an `owner`, a person id or `"joint"`. Cards on a shared membership get one too (`"cards": {"4494": "alex"}`), which replaces the Costco add-on's `excludeCards`.
- **Shared or personal**: each transaction is personal (one owner) or shared, split by a rule: even by default, or per category or merchant (`rent 50/50`, `groceries 60/40`). You can change any single transaction in Transactions, saved by transaction id like categories are.
- **No double counting**: money moving between people (an e-transfer for your half of rent, paying someone back for a trip) is a settlement, not spending. Settlements are matched by person name patterns, amount and date, then netted against shared spending, so the household total counts each dollar once.
- **Views**: a switch in the header for each person and the whole household. A person's view is their personal spending plus their share of shared spending; the household view is everything once.
- **Balance**: Plan shows who owes whom: shared spending each person paid minus their share, less settlements.
- **Setup**: the agent asks who's in the household and whose each account is, and `check` flags transfers to a household member that aren't matched as settlements.

### Not planned

- Bank logins or live syncing. Lantern reads statements you download, and that stays the point.
