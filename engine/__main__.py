"""python3 -m engine <command> [--data DIR]

build [--summary]        parse every source and write <data>/.lantern/cache.json
check                    build, then list problems (unparsed sources, statement mismatches,
                         gaps, flipped signs, uncategorized merchants). Exit 1 on problems.
trips                    list trips with what each cost, and travel bookings that fit no trip
inventory [--peek N]     list files in the data folder and which source reads each
importers                list built-in and custom importers
init [--currency CAD] [--locale en-CA] [--country CA]
                         create a data folder with a starter lantern.config.json
costco merge <file>      merge receipts saved by engine/addons/costco/fetch.js
costco prices [--human]  check the last 30 days of Costco receipts against live coupons
where                    print the data folder in use
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict

from .config import resolve_data_dir


def main(argv: list[str] | None = None) -> None:
    argv = list(sys.argv[1:] if argv is None else argv)
    data_arg = None
    if "--data" in argv:
        i = argv.index("--data")
        data_arg = argv[i + 1] if i + 1 < len(argv) else None
        del argv[i : i + 2]
    if not argv or argv[0] in ("-h", "--help", "help"):
        print(__doc__)
        return
    cmd, rest = argv[0], argv[1:]
    data_dir = resolve_data_dir(data_arg)

    if cmd == "where":
        print(data_dir)
        return

    if cmd == "init":
        p = argparse.ArgumentParser(prog="python3 -m engine init")
        p.add_argument("--currency", default="USD")
        p.add_argument("--locale", default="en-US")
        p.add_argument("--country", default=None)
        a = p.parse_args(rest)
        from .tools import init

        print(init(data_dir, a.currency, a.locale, a.country))
        return

    if not data_dir.exists():
        sys.exit(
            f"Data folder {data_dir} doesn't exist. Run: python3 -m engine init --data {data_dir}"
        )

    if cmd == "build":
        from .build import build_payload

        data = build_payload(data_dir)
        if "--summary" in rest:
            _summary(data)
        else:
            print(json.dumps({"ok": True, "count": len(data["transactions"])}))
        return

    if cmd == "check":
        from .tools import check

        report, ok = check(data_dir)
        print(report)
        sys.exit(0 if ok else 1)

    if cmd == "trips":
        from .tools import trips_report

        print(trips_report(data_dir))
        return

    if cmd == "inventory":
        from .tools import inventory

        peek = int(rest[rest.index("--peek") + 1]) if "--peek" in rest else 0
        print(inventory(data_dir, peek=peek, as_json="--json" in rest))
        return

    if cmd == "importers":
        from .tools import list_importers

        print(list_importers(data_dir))
        return

    if cmd == "costco":
        from pathlib import Path

        from .addons.costco import Settings, merge_new, write_checker_file
        from .build import make_context

        ctx = make_context(data_dir)
        cs = Settings(ctx)
        sub = rest[0] if rest else ""
        if sub == "merge" and len(rest) > 1:
            result = {
                "merge": merge_new(Path(rest[1]), cs),
                "checkerReceipts": write_checker_file(cs),
            }
            print(json.dumps(result))
            return
        if sub == "prices":
            from .addons.costco.check_prices import main as prices

            write_checker_file(cs)
            prices(cs.checker_path, rest[1:])
            return
        sys.exit("usage: python3 -m engine costco merge <file> | prices [--human]")

    sys.exit(f"Unknown command {cmd!r}. Run: python3 -m engine help")


def _summary(data: dict) -> None:
    txns = data["transactions"]
    cur = data["profile"]["currency"]
    for y in data["years"][:3]:
        ty = [t for t in txns if t["year"] == y]
        print(
            f"{y}: {len(ty)} txns, net spend {cur} {sum(t['amount'] for t in ty):,.2f}"
        )
    if data["years"]:
        y = data["years"][0]
        cats: dict[str, float] = defaultdict(float)
        for t in txns:
            if t["year"] == y:
                cats[t["category"]] += t["amount"]
        print(f"{y} by category:")
        for c, v in sorted(cats.items(), key=lambda x: -x[1]):
            print(f"  {c:16s}: {v:10,.2f}")
    recs = data["reconciliations"]
    if recs:
        bad = [r for r in recs if abs(r["diff"]) > 0.01]
        print(f"Statements reconciled: {len(recs) - len(bad)}/{len(recs)}")
    for s in data["sources"]:
        if s.get("error"):
            print(f"Source {s['id']}: {s['error']}")
    print(
        f"Checklist: {len(data['leaks'])} items, {cur} {sum(l['annualSavings'] for l in data['leaks']):,.0f}/yr"
    )


if __name__ == "__main__":
    main()
