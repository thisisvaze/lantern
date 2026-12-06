"""Setup helpers for people and agents: init, inventory, check."""

from __future__ import annotations

import csv
import fnmatch
import json
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

from .build import build_payload, make_context, resolve_files
from .config import CONFIG_NAME, STATE_NAME
from .importers import registry

SKIP_DIRS = {STATE_NAME, "importers", "node_modules", ".git", "__pycache__"}


def init(data_dir: Path, currency: str, locale: str, country: str | None) -> str:
    data_dir.mkdir(parents=True, exist_ok=True)
    for sub in ("statements", "receipts", "importers"):
        (data_dir / sub).mkdir(exist_ok=True)
    cfg_path = data_dir / CONFIG_NAME
    if cfg_path.exists():
        return f"{cfg_path} already exists; left it alone."
    cfg = {
        "profile": {
            "name": None,
            "currency": currency,
            "locale": locale,
            "country": country,
            "region": None,
        },
        "sources": [],
        "ignore": [],
        "business": {
            "enabled": False,
            "label": "Business",
            "salesTaxLabel": None,
            "salesTaxRate": 0,
        },
        "spending": {"monthlyRent": 0, "monthlySpendTarget": 0},
        "plan": {
            "income": [],
            "fxRates": {},
            "monthlyRent": 0,
            "monthlyCardBudget": 0,
            "monthlyTaxSetAside": 0,
        },
        "checklist": {"window": "12m", "auto": True, "skip": [], "items": []},
    }
    cfg_path.write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8")
    return f"Created {cfg_path} and statements/, receipts/, importers/ in {data_dir}"


def _all_files(data_dir: Path, ignore: list[str]) -> list[Path]:
    out: list[Path] = []
    for p in sorted(data_dir.rglob("*"), key=str):
        rel = p.relative_to(data_dir)
        if any(part in SKIP_DIRS or part.startswith(".") for part in rel.parts):
            continue
        if not p.is_file() or any(fnmatch.fnmatch(str(rel), g) for g in ignore):
            continue
        out.append(p)
    return out


def _peek_csv(path: Path, rows: int) -> list[str]:
    try:
        with open(path, newline="", encoding="utf-8-sig", errors="replace") as f:
            reader = csv.reader(f)
            return [", ".join(r)[:200] for _, r in zip(range(rows + 1), reader)]
    except OSError as e:
        return [f"(unreadable: {e})"]


def inventory(data_dir: Path, peek: int = 0, as_json: bool = False) -> str:
    ctx = make_context(data_dir)
    files = [f.resolve() for f in _all_files(data_dir, ctx.config.get("ignore") or [])]
    data_dir = data_dir.resolve()

    def rel(f: Path) -> str:
        try:
            return str(f.relative_to(data_dir))
        except ValueError:
            return str(f)

    claimed: dict[Path, list[str]] = defaultdict(list)
    sources_out = []
    for i, s in enumerate(ctx.config.get("sources") or []):
        sid = s.get("id") or f"source-{i + 1}"
        if s.get("enabled") is False:
            sources_out.append({"id": sid, "importer": s.get("importer"), "account": s.get("account"), "files": 0})
            continue
        fs = [f.resolve() for f in resolve_files(data_dir, s.get("paths") or [])]
        for f in fs:
            claimed[f].append(sid)
        sources_out.append(
            {
                "id": sid,
                "importer": s.get("importer"),
                "account": s.get("account"),
                "files": len(fs),
            }
        )

    receipts_dir = ctx.paths.receipts.resolve()
    unclaimed = [
        f
        for f in files
        if f not in claimed and receipts_dir not in f.parents and f.name != CONFIG_NAME
    ]
    unclaimed = [
        f
        for f in unclaimed
        if f.name not in ("rules.json", "merchant-categories.json", ".DS_Store")
    ]
    doubles = {
        rel(f): ids for f, ids in claimed.items() if len(ids) > 1
    }

    if as_json:
        return json.dumps(
            {
                "dataDir": str(data_dir),
                "sources": sources_out,
                "unclaimed": [rel(f) for f in unclaimed],
                "claimedTwice": doubles,
            },
            indent=2,
        )

    lines = [f"Data folder: {data_dir}", ""]
    lines.append(
        "Sources:"
        if sources_out
        else "Sources: none yet (add them to lantern.config.json)"
    )
    for s in sources_out:
        lines.append(
            f"  {s['id']:<22} {s['importer'] or '?':<22} {s['account'] or '':<20} {s['files']} files"
        )
    if doubles:
        lines += [
            "",
            "Claimed by more than one source (transactions would count twice):",
        ]
        lines += [f"  {f}: {', '.join(ids)}" for f, ids in doubles.items()]
    lines += ["", f"Not claimed by any source: {len(unclaimed)} files"]
    by_dir: dict[str, list[Path]] = defaultdict(list)
    for f in unclaimed:
        by_dir[rel(f.parent) if f.parent != data_dir else "."].append(f)
    for d, fs in sorted(by_dir.items()):
        exts = Counter(f.suffix.lower() or "(none)" for f in fs)
        lines.append(
            f"  {d}/  ({', '.join(f'{n} {e}' for e, n in exts.most_common())})"
        )
        for f in fs[: 3 if not peek else len(fs)]:
            lines.append(f"    {f.name}")
            if peek and f.suffix.lower() in (".csv", ".tsv", ".txt"):
                lines += [f"      | {row}" for row in _peek_csv(f, peek)]
        if not peek and len(fs) > 3:
            lines.append(f"    … {len(fs) - 3} more")
    if receipts_dir.exists():
        rec = [f for f in receipts_dir.rglob("*") if f.is_file() and not f.name.startswith(".")]
        lines += [
            "",
            f"Receipts folder: {len(rec)} files (used by add-ons, not sources)",
        ]
    return "\n".join(lines)


def list_importers(data_dir: Path) -> str:
    ctx = make_context(data_dir)
    mods = registry(ctx.paths.importers)
    lines = []
    for name, mod in sorted(mods.items()):
        where = (
            "custom"
            if str(ctx.paths.importers) in (getattr(mod, "__file__", "") or "")
            else "built-in"
        )
        lines.append(f"{name:<22} {where:<9} {getattr(mod, 'DESCRIPTION', '')}")
    return "\n".join(lines)


def check(data_dir: Path) -> tuple[str, bool]:
    """Build, then list anything that needs a human or agent to look at it. Returns (report, ok)."""
    payload = build_payload(data_dir)
    txns: list[dict[str, Any]] = payload["transactions"]
    cur = payload["profile"]["currency"]
    problems: list[str] = []
    notes: list[str] = []

    lines = [
        f"Data folder: {payload['dataDir']}",
        f"Transactions: {len(txns)}",
        "",
        "Sources:",
    ]
    if not payload["sources"]:
        problems.append("no sources yet: add one per account to lantern.config.json (see AGENTS.md)")
    for s in payload["sources"]:
        if s.get("error") == "disabled":
            lines.append(f"  {s['id']:<22} disabled")
            continue
        lines.append(
            f"  {s['id']:<22} {s['files']:>4} files {s['transactions']:>6} txns"
            + (f"  ERROR: {s['error']}" if s.get("error") else "")
        )
        if s.get("error"):
            problems.append(f"source {s['id']}: {s['error']}")
        elif s["files"] == 0:
            notes.append(f"source {s['id']}: no files match its paths yet")
        elif s["transactions"] == 0 and s["importer"] != "wealthsimple_fx":
            problems.append(f"source {s['id']}: {s['files']} files but 0 transactions")

    bad = [r for r in payload["reconciliations"] if abs(r["diff"]) > 0.01]
    if payload["reconciliations"]:
        lines.append(
            f"\nStatements reconciled: {len(payload['reconciliations']) - len(bad)}/{len(payload['reconciliations'])}"
        )
        for r in bad:
            problems.append(
                f"{r['source']} {r['file']}: parsed {r['parsedTotal']:.2f} vs statement {r['statementTotal']:.2f}"
            )

    lines.append("\nCoverage by account:")
    by_acct: dict[str, list[str]] = defaultdict(list)
    for t in txns:
        by_acct[t["account"]].append(t["month"])
    for acct, months in sorted(by_acct.items()):
        ms = sorted(set(months))
        gaps = _missing_months(ms[0], ms[-1], set(ms))
        lines.append(
            f"  {acct:<24} {ms[0]} → {ms[-1]}"
            + (f"  no transactions in: {', '.join(gaps)}" if gaps else "")
        )
        if gaps:
            notes.append(
                f"{acct}: no transactions in {', '.join(gaps)} (missing statement?)"
            )

    by_src_sign: dict[str, list[float]] = defaultdict(list)
    for t in txns:
        by_src_sign[t["account"]].append(t["amount"])
    for acct, amts in by_src_sign.items():
        if len(amts) >= 10 and sum(1 for a in amts if a < 0) / len(amts) > 0.5:
            problems.append(
                f"{acct}: most amounts are negative; the sign option is probably flipped"
            )

    # A credit already matched to the purchase it refunds needs no second look
    orphans = set((payload.get("refunds") or {}).get("orphanIds") or [])
    credits = [
        t
        for t in txns
        if t["amount"] <= -500
        and not t.get("returned")
        and (t["id"] in orphans or t.get("spend", t["amount"]) < 0)
    ]
    for t in credits[:10]:
        notes.append(
            f"large credit {t['date']} {t['account']} {t['merchant']} {t['amount']:.2f} matches no purchase: "
            "a refund for something bought earlier or on another card, or income/transfer that should be excluded?"
        )

    seen: dict[tuple, set[str]] = defaultdict(set)
    for t in txns:
        seen[(t["date"], t["amount"], t["merchant"])].add(t["account"])
    dupes = [k for k, accts in seen.items() if len(accts) > 1 and abs(k[1]) >= 20]
    for d, amt, m in dupes[:10]:
        notes.append(
            f"same charge on two accounts? {d} {m} {amt:.2f}: {', '.join(sorted(seen[(d, amt, m)]))}"
        )

    problems += (payload.get("tripStats") or {}).get("errors") or []

    for cat in payload.get("unknownCategories") or []:
        n = sum(1 for t in txns if t["category"] == cat)
        problems.append(
            f"category {cat!r} ({n} txns) isn't in the category list: fix the typo (rules.json, a categoryMap, "
            "transactionNotes, merchant-categories.json or a saved edit) or add it to categoryOrder in rules.json"
        )

    other = [t for t in txns if t["category"] == "Other" and t["amount"] > 0]
    if other:
        spend: Counter[str] = Counter()
        for t in other:
            spend[t["merchant"]] += t["amount"]
        lines.append(
            f"\nUncategorized (Other): {len(other)} txns, {cur} {sum(spend.values()):,.2f}"
        )
        for m, v in spend.most_common(25):
            lines.append(f"  {m:<40} {v:>10,.2f}")

    lines.append("")
    if problems:
        lines.append("PROBLEMS:")
        lines += [f"  - {p}" for p in problems]
    if notes:
        lines.append("Worth a look:")
        lines += [f"  - {n}" for n in notes]
    if not problems:
        lines.append(
            "OK: every source parsed"
            + (
                " and every statement reconciled."
                if payload["reconciliations"]
                else "."
            )
        )
    return "\n".join(lines), not problems


def trips_report(data_dir: Path) -> str:
    """Trips as the dashboard will show them, plus travel bookings that fit none, for naming and pinning."""
    payload = build_payload(data_dir)
    txns: list[dict[str, Any]] = payload["transactions"]
    lines: list[str] = []
    for trip in payload["trips"]:
        rows = [t for t in txns if t.get("trip") == trip["id"]]
        parts: dict[str, float] = defaultdict(float)
        for t in rows:
            parts[t["tripPart"]] += t["spend"]
        away: Counter[str] = Counter()
        for t in rows:
            if t["tripPart"] == "away":
                away[t["merchant"]] += t["spend"]
        name = trip["name"] or "(no name)"
        flags = ", ".join(
            f
            for f in (
                "auto" if trip["auto"] else "",
                "upcoming" if trip["upcoming"] else "",
            )
            if f
        )
        lines.append(
            f"{trip['start']} → {trip['end']}  {name}  {sum(parts.values()):,.2f}"
            + (f"  [{flags}]" if flags else "")
            + f"  id={trip['id']}"
        )
        lines.append(
            f"    transport {parts['transport']:,.2f} · stays {parts['stay']:,.2f} · while away {parts['away']:,.2f}"
            f" · {len(rows)} charges"
        )
        for t in rows:
            if (
                t["tripPart"] != "away"
                and not trip["start"] <= t["date"] <= trip["end"]
            ):
                lines.append(
                    f"    booked {t['date']}  {t['merchant']}  {t['spend']:,.2f}"
                )
        if away:
            lines.append(
                "    while away: " + ", ".join(m for m, _ in away.most_common(6))
            )
    if not payload["trips"]:
        lines.append(
            "No trips found. Add them to trips.items in lantern.config.json (docs/config.md)."
        )

    loose = sorted(
        (t for t in txns if t.get("tripPart") and not t.get("trip")),
        key=lambda t: t["date"],
    )
    if loose:
        lines += ["", f"Travel bookings on no trip: {len(loose)}"]
        lines += [
            f"  {t['date']}  {t['merchant']:<28} {t['spend']:>10,.2f}  {t['tripPart']}  id={t['id']}"
            for t in loose
        ]
    for e in payload["tripStats"]["errors"]:
        lines.append(f"PROBLEM: {e}")
    return "\n".join(lines)


def _missing_months(first: str, last: str, have: set[str]) -> list[str]:
    y, m = int(first[:4]), int(first[5:7])
    out = []
    while f"{y:04d}-{m:02d}" <= last:
        key = f"{y:04d}-{m:02d}"
        if key not in have:
            out.append(key)
        m += 1
        if m > 12:
            y, m = y + 1, 1
    return out
