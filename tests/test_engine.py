"""Engine tests on made-up data. Run: python3 -m unittest discover tests"""

from __future__ import annotations

import json
import tempfile
import unittest
from datetime import date
from pathlib import Path

from engine.build import build_payload
from engine.importers.generic_csv import _date, _num
from engine.tools import check

REPO = Path(__file__).resolve().parent.parent


def make_data(config: dict, files: dict[str, str]) -> Path:
    d = Path(tempfile.mkdtemp(prefix="lantern-test-"))
    (d / "lantern.config.json").write_text(json.dumps(config), encoding="utf-8")
    for rel, text in files.items():
        p = d / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
    return d


def csv_source(**options) -> dict:
    return {
        "profile": {"currency": "CAD", "locale": "en-CA"},
        "sources": [
            {
                "id": "bank",
                "importer": "csv",
                "account": "Bank",
                "paths": ["s/*.csv"],
                "options": options,
            }
        ],
    }


class Amounts(unittest.TestCase):
    def test_formats(self):
        self.assertEqual(_num("12.34", None), 12.34)
        self.assertEqual(_num("(12.34)", None), -12.34)
        self.assertEqual(_num("12.34-", None), -12.34)
        self.assertEqual(_num("$1,234.56", None), 1234.56)
        self.assertEqual(_num("1.234,56", None), 1234.56)
        self.assertEqual(_num("12,50", None), 12.5)
        self.assertEqual(_num("1,234", None), 1234.0)
        self.assertEqual(_num("1.234,56", ","), 1234.56)
        with self.assertRaises(ValueError):
            _num("1.2.3", ".")

    def test_dates(self):
        self.assertEqual(_date("2026-03-04", None), "2026-03-04")
        self.assertEqual(_date("03/04/2026", ["%m/%d/%Y"]), "2026-03-04")
        with self.assertRaises(ValueError):
            _date("03/04/2026", None)
        with self.assertRaises(ValueError):
            _date("2026-13-45", None)


class GenericCsv(unittest.TestCase):
    def test_bank_export(self):
        d = make_data(
            csv_source(
                date="Posting Date",
                dateFormat="%m/%d/%Y",
                sign="outflow-negative",
                exclude=["PAYROLL"],
            ),
            {
                "s/a.csv": "Posting Date,Description,Amount\n"
                "03/01/2026,COFFEE,-4.50\n03/01/2026,COFFEE,-4.50\n"
                ",,\n"
                "03/02/2026,ACME PAYROLL,2000.00\n"
                "13/45/2026,BROKEN DATE,-1.00\n"
                "03/03/2026,REFUND SHOP,10.00\n"
            },
        )
        p = build_payload(d)
        amounts = sorted(t["amount"] for t in p["transactions"])
        self.assertEqual(
            amounts, [-10.0, 4.5, 4.5]
        )  # both coffees kept, payroll excluded
        self.assertIn(
            "line 6", p["sources"][0]["error"]
        )  # the bad row is reported, the rest still read

    def test_overlapping_files_dedupe(self):
        row = (
            "date,description,amount\n2026-03-01,COFFEE,4.50\n2026-03-01,COFFEE,4.50\n"
        )
        d = make_data(
            csv_source(), {"s/a.csv": row, "s/b.csv": row + "2026-03-02,TEA,3.00\n"}
        )
        self.assertEqual(len(build_payload(d)["transactions"]), 3)

    def test_missing_column_is_an_error(self):
        d = make_data(
            csv_source(amount="Amt"),
            {"s/a.csv": "date,description,amount\n2026-03-01,X,1\n"},
        )
        p = build_payload(d)
        self.assertEqual(p["transactions"], [])
        self.assertIn("Amt", p["sources"][0]["error"])


class Check(unittest.TestCase):
    def test_no_sources_is_not_ok(self):
        _, ok = check(make_data({"sources": []}, {}))
        self.assertFalse(ok)

    def test_disabled_source_is_skipped(self):
        cfg = csv_source()
        cfg["sources"].append(
            {"id": "old", "importer": "csv", "paths": ["nope/*.csv"], "enabled": False}
        )
        d = make_data(
            cfg, {"s/a.csv": "date,description,amount\n2026-03-01,STARBUCKS,5\n"}
        )
        report, ok = check(d)
        self.assertTrue(ok, report)

    def test_unknown_category_is_flagged(self):
        cfg = csv_source(categoryMap={"Food": "Groseries"})
        d = make_data(
            cfg, {"s/a.csv": "date,description,amount,category\n2026-03-01,X,5,Food\n"}
        )
        report, ok = check(d)
        self.assertFalse(ok)
        self.assertIn("Groseries", report)


class CapitalOne(unittest.TestCase):
    def test_identical_purchases_and_payments(self):
        cfg = {
            "sources": [
                {"id": "c1", "importer": "capital_one_csv", "paths": ["s/*.csv"]}
            ]
        }
        text = (
            "Transaction Date,Posted Date,Description,Debit,Credit\n"
            "2026-03-01,2026-03-02,COFFEE,4.50,\n2026-03-01,2026-03-02,COFFEE,4.50,\n"
            "2026-03-05,2026-03-05,PAYMENT - THANK YOU,,100.00\n"
            "2026-03-06,2026-03-06,PAYMENTUS UTILITY,80.00,\n"
        )
        p = build_payload(make_data(cfg, {"s/a.csv": text}))
        self.assertEqual(
            sorted(t["amount"] for t in p["transactions"]), [4.5, 4.5, 80.0]
        )


class Returns(unittest.TestCase):
    def test_purchase_adjustments_and_refund_pair_up(self):
        rows = (
            "date,description,amount\n"
            "2026-04-26,BIG BOX STORE,2200.10\n"
            "2026-05-18,BIG BOX STORE,-56.50\n"
            "2026-07-27,BIG BOX STORE,-2143.60\n"
            "2026-05-01,SHOE SHOP,80.00\n"
            "2026-05-05,SHOE SHOP,-80.00\n"
            "2026-05-02,CAFE,4.50\n"
            "2026-01-02,OLD SHOP,-30.00\n"
            "2026-06-01,CAFE,-1.50\n"
        )
        p = build_payload(make_data(csv_source(), {"s/a.csv": rows}))
        returned = {
            (t["merchant"], t["amount"]) for t in p["transactions"] if t.get("returned")
        }
        # Exact refund pairs; the three-part one needs receipt item names, which plain CSVs lack
        self.assertEqual(returned, {("Shoe Shop", 80.0), ("Shoe Shop", -80.0)})
        self.assertEqual(p["returnsPaired"], 1)
        spend = {}
        for t in p["transactions"]:
            spend[t["merchant"]] = round(spend.get(t["merchant"], 0) + t["spend"], 2)
        # Leftover refunds fold into their purchase; one with no purchase isn't spending at all
        self.assertEqual(
            spend,
            {"Big Box Store": 0.0, "Shoe Shop": 0.0, "CAFE": 3.0, "Old Shop": 0.0},
        )
        self.assertFalse([t for t in p["transactions"] if t["spend"] < 0])


class Shares(unittest.TestCase):
    def test_manual_shares_reduce_spend_after_refunds(self):
        rows = (
            "date,description,amount\n"
            "2026-05-01,GROUP DINNER,200.00\n"
            "2026-05-02,FRIEND TICKET,120.00\n"
            "2026-05-03,SHARED HOTEL,300.00\n"
            "2026-05-06,SHARED HOTEL,-60.00\n"
        )
        d = make_data(csv_source(), {"s/a.csv": rows})
        first = build_payload(d)
        by_m = {
            t["merchant"]: t["id"] for t in first["transactions"] if t["amount"] > 0
        }

        state = d / ".lantern"
        state.mkdir(parents=True, exist_ok=True)
        (state / "settings.json").write_text(
            json.dumps(
                {
                    "txShares": {
                        by_m["Group Dinner"]: 0.25,
                        by_m["Friend Ticket"]: 0,
                        by_m["Shared Hotel"]: 0.5,
                    }
                }
            ),
            encoding="utf-8",
        )
        p = build_payload(d)
        tx = {t["merchant"]: t for t in p["transactions"] if t["amount"] > 0}
        self.assertEqual(tx["Group Dinner"]["amount"], 200.0)
        self.assertEqual(tx["Group Dinner"]["baseSpend"], 200.0)
        self.assertEqual(tx["Group Dinner"]["spend"], 50.0)
        self.assertEqual(tx["Group Dinner"]["share"], 0.25)

        self.assertEqual(tx["Friend Ticket"]["spend"], 0.0)
        self.assertEqual(tx["Friend Ticket"]["share"], 0.0)

        # Refund ($60) reduces $300 -> $240 first, then 50% share yields $120
        self.assertEqual(tx["Shared Hotel"]["baseSpend"], 240.0)
        self.assertEqual(tx["Shared Hotel"]["spend"], 120.0)


class ChecklistCadence(unittest.TestCase):
    def test_cadence_defaults_and_overrides(self):
        cfg = csv_source()
        cfg["checklist"] = {
            "auto": False,
            "items": [
                {
                    "type": "static",
                    "id": "cancel-sub",
                    "title": "Cancel sub",
                    "annualSavings": 120,
                },
                {
                    "type": "static",
                    "id": "fx-habit",
                    "title": "FX habit",
                    "cadence": "habit",
                    "annualSavings": 500,
                },
                {
                    "type": "spend",
                    "id": "gc-habit",
                    "title": "Gift cards",
                    "merchants": ["Uber"],
                    "rate": 0.2,
                },
                {
                    "type": "spend",
                    "id": "link-once",
                    "title": "Link loyalty",
                    "cadence": "once",
                    "merchants": ["Uber"],
                    "rate": 0.02,
                },
            ],
        }
        d = make_data(
            cfg, {"s/a.csv": "date,description,amount\n2026-05-01,UBER *TRIP,1000.00\n"}
        )
        p = build_payload(d, today=date(2026, 6, 1))
        by_id = {l["id"]: l["cadence"] for l in p["leaks"]}
        self.assertEqual(
            by_id,
            {
                "cancel-sub": "once",
                "fx-habit": "habit",
                "gc-habit": "habit",
                "link-once": "once",
            },
        )


class BusinessSettings(unittest.TestCase):
    def test_off_by_default_and_overridable_in_settings(self):
        d = make_data(
            csv_source(),
            {"s/a.csv": "date,description,amount\n2026-05-01,ADOBE,50.00\n"},
        )
        p = build_payload(d, today=date(2026, 6, 1))
        self.assertFalse(p["business"]["enabled"])
        self.assertEqual(p["business"]["label"], "Business")

        (d / ".lantern").mkdir(exist_ok=True)
        (d / ".lantern" / "settings.json").write_text(
            json.dumps(
                {
                    "business": {
                        "enabled": True,
                        "label": "Sole Prop",
                        "salesTaxLabel": "HST ITC",
                        "salesTaxRate": 0.13,
                    }
                }
            )
        )
        p2 = build_payload(d, today=date(2026, 6, 1))
        self.assertTrue(p2["business"]["enabled"])
        self.assertEqual(p2["business"]["label"], "Sole Prop")
        self.assertEqual(p2["business"]["salesTaxLabel"], "HST ITC")
        self.assertEqual(p2["business"]["salesTaxRate"], 0.13)


class AmazonEnrichment(unittest.TestCase):
    def test_prime_item_categories_and_split_shipments(self):
        d = make_data(
            csv_source(),
            {
                "s/a.csv": (
                    "date,description,amount\n"
                    "2026-05-01,Amazon.ca Prime Member,11.29\n"
                    "2026-05-05,AMAZON.CA*AAA,13.41\n"
                    "2026-05-06,AMZN MKTP CA*BBB,19.99\n"
                    "2026-05-07,AMZN MKTP CA*CCC,14.68\n"
                    "2026-05-08,AMZN MKTP CA*DDD,45.00\n"
                    "2026-05-10,Amzn Mktp Ca,23.71\n"
                    "2026-05-10,Amzn Mktp Ca,13.50\n"
                ),
                "receipts/amazon-orders.json": json.dumps(
                    {
                        "amazon": {
                            "orders": [
                                {
                                    "date": "2026-05-05",
                                    "total": 13.41,
                                    "items": ["Hydrating Shampoo"],
                                },
                                {
                                    "date": "2026-05-06",
                                    "total": 19.99,
                                    "items": ["Organic Cacao Powder"],
                                },
                                {
                                    "date": "2026-05-07",
                                    "total": 14.68,
                                    "items": ["70% Rubbing Alcohol"],
                                },
                                {
                                    "date": "2026-05-08",
                                    "total": 45.00,
                                    "items": ["Stainless Steel Kettle"],
                                },
                                {
                                    "date": "2026-05-10",
                                    "total": 37.21,
                                    "items": ["Wood Cleaner", "Dried Flowers"],
                                },
                            ]
                        }
                    }
                ),
            },
        )
        p = build_payload(d, today=date(2026, 6, 1))
        by_amt = {t["amount"]: t for t in p["transactions"]}
        self.assertEqual(by_amt[11.29]["merchant"], "Amazon Prime")
        self.assertEqual(by_amt[11.29]["category"], "Bills & Subs")
        self.assertEqual(by_amt[13.41]["category"], "Personal care")
        self.assertEqual(by_amt[19.99]["category"], "Groceries")
        self.assertEqual(by_amt[14.68]["category"], "Pharmacy")
        self.assertEqual(by_amt[45.00]["category"], "Shopping")
        self.assertEqual(
            by_amt[23.71]["itemDetail"], "Wood Cleaner + Dried Flowers (split)"
        )
        self.assertEqual(
            by_amt[13.50]["itemDetail"], "Wood Cleaner + Dried Flowers (split)"
        )
        self.assertEqual(by_amt[23.71]["category"], "Shopping")


class LargeCredits(unittest.TestCase):
    def test_only_credits_with_no_purchase_are_flagged(self):
        rows = (
            "date,description,amount\n"
            "2026-03-01,TV STORE,900.00\n"
            "2026-03-10,TV STORE,-900.00\n"
            "2026-04-01,MYSTERY CO,-700.00\n"
        )
        report, ok = check(make_data(csv_source(), {"s/a.csv": rows}))
        self.assertTrue(ok, report)
        flagged = [line for line in report.splitlines() if "large credit" in line]
        self.assertEqual(len(flagged), 1, report)
        self.assertIn("Mystery Co", flagged[0])


TRIP_ROWS = (
    "date,description,amount,category,foreign\n"
    "2026-04-10,SKY AIRWAYS 123,600.00,Travel,\n"
    "2026-05-02,CAFE LISBOA,8.00,Cafes & Treats,5.00 EUR\n"
    "2026-05-02,TASCA DO MAR,40.00,Dining,25.00 EUR\n"
    "2026-05-03,TRAM LISBOA,6.00,Travel,4.00 EUR\n"
    "2026-05-03,GROCER AT HOME,20.00,Groceries,\n"
    "2026-05-04,HOTEL AVENIDA,300.00,Travel,200.00 EUR\n"
    "2026-05-04,STREAMING CO,15.00,Bills & Subs,\n"
    "2026-06-20,CORNER CAFE,5.00,Cafes & Treats,\n"
    "2026-07-01,GADGET SHOP,50.00,Shopping,30.00 EUR\n"
)


class Trips(unittest.TestCase):
    def build(
        self,
        trips: dict | None = None,
        settings: dict | None = None,
        today=date(2026, 8, 1),
    ):
        cfg = csv_source()
        if trips is not None:
            cfg["trips"] = trips
        d = make_data(cfg, {"s/a.csv": TRIP_ROWS})
        if settings:
            (d / ".lantern").mkdir(exist_ok=True)
            (d / ".lantern" / "settings.json").write_text(
                json.dumps(settings), encoding="utf-8"
            )
        p = build_payload(d, today=today)
        return p, {t["merchant"]: t for t in p["transactions"]}

    def test_found_in_the_statements(self):
        p, tx = self.build()
        self.assertEqual(
            [
                (t["id"], t["start"], t["end"], t["auto"], t["upcoming"])
                for t in p["trips"]
            ],
            [("auto-2026-05-02", "2026-05-02", "2026-05-04", True, False)],
        )
        on_trip = {
            m: t["tripPart"]
            for m, t in tx.items()
            if t.get("trip") == "auto-2026-05-02"
        }
        # Everything bought on those days counts, at home prices or not; the bill doesn't
        self.assertEqual(
            on_trip,
            {
                "Cafe Lisboa": "away",
                "Tasca Do Mar": "away",
                "Tram Lisboa": "away",
                "Grocer At Home": "away",
                "Hotel Avenida": "stay",
            },
        )
        # The flight was charged weeks before, so it waits to be placed rather than guessed
        self.assertEqual(tx["Sky Airways"]["tripPart"], "transport")
        self.assertNotIn("trip", tx["Sky Airways"])
        self.assertEqual(p["tripStats"]["unmatched"], 1)
        self.assertNotIn("tripPart", tx["Corner Cafe"])
        # One foreign online order is not a trip
        self.assertNotIn("trip", tx["Gadget Shop"])

    def test_named_in_the_config_with_a_pinned_booking(self):
        trips = {
            "items": [
                {
                    "name": "Lisbon",
                    "start": "2026-05-02",
                    "end": "2026-05-05",
                    "bookings": [{"merchant": "Sky Airways", "date": "2026-04-10"}],
                },
                {"name": "Later", "start": "2026-09-01", "end": "2026-09-03"},
            ]
        }
        p, tx = self.build(trips)
        self.assertEqual(
            [(t["id"], t["name"], t["auto"], t["upcoming"]) for t in p["trips"]],
            [
                ("lisbon-2026-05-02", "Lisbon", False, False),
                ("later-2026-09-01", "Later", False, True),
            ],
        )
        self.assertEqual(tx["Sky Airways"]["trip"], "lisbon-2026-05-02")
        total = sum(
            t["spend"]
            for t in p["transactions"]
            if t.get("trip") == "lisbon-2026-05-02"
        )
        self.assertEqual(round(total, 2), 974.0)
        self.assertEqual(p["tripStats"]["unmatched"], 0)

    def test_choices_saved_in_the_dashboard_win(self):
        first, tx = self.build()
        saved = {
            "txTrips": {
                tx["Sky Airways"]["id"]: "auto-2026-05-02",
                tx["Grocer At Home"]["id"]: "none",
                tx["Corner Cafe"]["id"]: "a-trip-that-is-gone",
            }
        }
        _, tx = self.build(settings=saved)
        self.assertEqual(tx["Sky Airways"]["trip"], "auto-2026-05-02")
        self.assertNotIn("trip", tx["Grocer At Home"])
        self.assertNotIn("trip", tx["Corner Cafe"])

    def test_book_ahead_days_is_opt_in(self):
        _, tx = self.build({"bookAheadDays": 30})
        self.assertEqual(tx["Sky Airways"]["trip"], "auto-2026-05-02")

    def test_auto_off_and_skip(self):
        self.assertEqual(self.build({"auto": False})[0]["trips"], [])
        self.assertEqual(self.build({"skip": ["2026-05-02"]})[0]["trips"], [])

    def test_bad_dates_are_a_problem(self):
        cfg = csv_source()
        cfg["trips"] = {
            "items": [{"name": "Oops", "start": "2026-13-01", "end": "soon"}]
        }
        report, ok = check(make_data(cfg, {"s/a.csv": TRIP_ROWS}))
        self.assertFalse(ok)
        self.assertIn("Oops", report)


class Demo(unittest.TestCase):
    def test_demo_is_clean(self):
        report, ok = check(REPO / "examples" / "demo")
        self.assertTrue(ok, report)


if __name__ == "__main__":
    unittest.main()
