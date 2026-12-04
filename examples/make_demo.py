#!/usr/bin/env python3
"""Write a made-up data folder to examples/demo so anyone can try the dashboard.

Every name and number here is invented. Run: python3 examples/make_demo.py
Then: ./start.sh examples/demo
"""

from __future__ import annotations

import csv
import random
from datetime import date, timedelta
from pathlib import Path

OUT = Path(__file__).resolve().parent / "demo" / "statements"
MONTHS = 24

# (description, low, high, visits per month, where)
EVERYDAY = [
    ("TRADER JOE'S #552", 28, 95, 4.0, "card"),
    ("WHOLE FOODS MKT 10234", 18, 70, 1.5, "card"),
    ("SAFEWAY #1882", 12, 60, 1.2, "card"),
    ("STARBUCKS STORE 08812", 4.5, 9.5, 5.0, "card"),
    ("BLUE BOTTLE COFFEE", 5, 12, 2.0, "card"),
    ("CHIPOTLE 2291", 11, 19, 2.0, "card"),
    ("SWEETGREEN MISSION", 13, 18, 1.5, "card"),
    ("DOORDASH*THAI BASIL", 24, 48, 1.5, "card"),
    ("UBER *TRIP", 9, 34, 3.0, "card"),
    ("LYFT *RIDE", 8, 27, 1.0, "card"),
    ("AMAZON.COM*2K4XL19", 12, 140, 2.0, "card"),
    ("TARGET 00012345", 15, 110, 1.0, "card"),
    ("CVS/PHARMACY #4410", 8, 40, 0.7, "card"),
    ("CORNER MARKET", 3, 14, 2.0, "checking"),
]

BILLS = [
    # description, amount (or (before, after, change_month_index)), day, where
    ("NETFLIX.COM", (15.49, 22.99, 18), 6, "card"),
    ("SPOTIFY USA", 11.99, 12, "card"),
    ("XFINITY INTERNET", 70.0, 18, "checking"),
    ("VERIZON WIRELESS", 65.0, 22, "checking"),
    ("EQUINOX FITNESS", 40.0, 2, "card"),
    ("ICLOUD STORAGE APPLE.COM/BILL", 2.99, 14, "card"),
    ("ADOBE *CREATIVE CLOUD", 29.99, 9, "card"),
    ("SERVICE CHARGE MONTHLY FEE", 12.0, 28, "checking"),
]

TRIPS = [
    (5, [("UNITED AIRLINES", 310, 430), ("MARRIOTT HOTELS", 420, 640)]),
    (
        13,
        [
            ("DELTA AIR LINES", 380, 520),
            ("AIRBNB * HMXQ2", 600, 900),
            ("UBER *TRIP", 20, 45),
        ],
    ),
    (20, [("UNITED AIRLINES", 290, 410), ("MARRIOTT HOTELS", 450, 700)]),
]


def month_starts(n: int) -> list[date]:
    today = date.today().replace(day=1)
    out = []
    y, m = today.year, today.month
    for _ in range(n):
        m -= 1
        if m == 0:
            y, m = y - 1, 12
        out.append(date(y, m, 1))
    return out[::-1]


def days_in(d: date) -> int:
    nxt = (d.replace(day=28) + timedelta(days=4)).replace(day=1)
    return (nxt - d).days


def main() -> None:
    rnd = random.Random(42)
    card_dir = OUT / "card"
    chk_dir = OUT / "checking"
    for d in (card_dir, chk_dir):
        d.mkdir(parents=True, exist_ok=True)
        for old in d.glob("*.csv"):
            old.unlink()

    for i, start in enumerate(month_starts(MONTHS)):
        card: list[tuple[date, str, float]] = []
        chk: list[tuple[date, str, float]] = []
        dim = days_in(start)

        def add(where: str, day: int, desc: str, amt: float) -> None:
            row = (start.replace(day=min(max(day, 1), dim)), desc, round(amt, 2))
            (card if where == "card" else chk).append(row)

        for desc, lo, hi, per_month, where in EVERYDAY:
            for _ in range(int(per_month) + (1 if rnd.random() < per_month % 1 else 0)):
                add(where, rnd.randint(1, dim), desc, rnd.uniform(lo, hi))
        for desc, amt, day, where in BILLS:
            if isinstance(amt, tuple):
                before, after, change = amt
                amt = after if i >= change else before
            add(where, day, desc, amt)
        for month_idx, items in TRIPS:
            if i == month_idx:
                for desc, lo, hi in items:
                    add("card", rnd.randint(8, 20), desc, rnd.uniform(lo, hi))
        if i % 5 == 2:
            add("card", rnd.randint(1, dim), "AMAZON.COM*REFUND", -rnd.uniform(15, 60))

        card_total = sum(a for _, _, a in card)
        # Things the source options leave out: pay, rent and card payments are not spending
        add("checking", 1, "ACME STUDIO PAYROLL", -5200.0)
        add("checking", 15, "ACME STUDIO PAYROLL", -5200.0)
        add("checking", 1, "ZELLE TO RIVERSIDE PROPERTIES RENT", 2100.0)
        add("checking", 25, "PAYMENT TO REWARDS CARD", round(card_total, 2))
        add("card", 26, "PAYMENT - THANK YOU", -round(card_total, 2))

        # The card exports in the canonical format: date,description,amount (positive = money out)
        with open(card_dir / f"card-{start:%Y-%m}.csv", "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["date", "description", "amount"])
            for d, desc, amt in sorted(card):
                w.writerow([d.isoformat(), desc, f"{amt:.2f}"])

        # The bank exports like most banks: US dates, money out is negative
        with open(chk_dir / f"checking-{start:%Y-%m}.csv", "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["Posting Date", "Description", "Amount", "Type"])
            for d, desc, amt in sorted(chk):
                w.writerow(
                    [
                        d.strftime("%m/%d/%Y"),
                        desc,
                        f"{-amt:.2f}",
                        "DEBIT" if amt > 0 else "CREDIT",
                    ]
                )

    print(f"Wrote {MONTHS} months of made-up statements to {OUT}")


if __name__ == "__main__":
    main()
