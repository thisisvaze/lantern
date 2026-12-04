#!/usr/bin/env python3
"""Check Costco Canada warehouse receipts (last 30 days) against live costco.ca coupons.

Run with: python3 -m engine costco prices [--human]
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.request
from datetime import date, datetime
from pathlib import Path
from typing import Any

COUPONS_URL = "https://www.costco.ca/coupons.html?langId=-24"


def fetch_coupons() -> list[dict[str, Any]]:
    req = urllib.request.Request(
        COUPONS_URL,
        headers={
            "User-Agent": (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/131.0.0.0 Safari/537.36"
            ),
            "Accept-Language": "en-CA,en;q=0.9",
        },
    )
    html = urllib.request.urlopen(req, timeout=25).read().decode("utf-8", "ignore")

    # Costco Canada embeds full coupon JSON objects inside Next.js RSC script pushes
    # Unescape \" -> " to parse coupon blocks cleanly
    unescaped = html.replace('\\"', '"')

    coupons: list[dict[str, Any]] = []
    seen_keys: set[tuple[str, str]] = set()

    for m in re.finditer(r'"itemNumber":"([^"]+)"', unescaped):
        raw_items = m.group(1).strip()
        item_nos = re.findall(r"\d{4,8}", raw_items)
        if not item_nos:
            continue

        start = max(0, m.start() - 600)
        end = min(len(unescaped), m.end() + 1400)
        chunk = unescaped[start:end]

        desc_m = re.search(r'"cardDescription":"([^"]*)"', chunk)
        alt_m = re.search(r'"productImageAltText":"([^"]*)"', chunk)
        valid_m = re.search(r'"validDatesOverride":"([^"]*)"', chunk)
        app_m = re.search(r'"applicability":"([^"]*)"', chunk)

        # Extract dollar discount from pricesOffCSObject
        save_amt = 0.0
        save_label = ""
        po_m = re.search(r'"pricesOffCSObject":\[(\{.*?\})\]', chunk)
        if po_m:
            po_block = po_m.group(1)
            val_m = re.search(r'"value":\["([^"]+)"', po_block)
            prep_m = re.search(r'"prepend_text":"([^"]*)"', po_block)
            app_txt_m = re.search(r'"append_text":"([^"]*)"', po_block)
            if val_m:
                raw_val = val_m.group(1).replace(",", "").strip()
                num_m = re.search(r"\d+(?:\.\d+)?", raw_val)
                if num_m:
                    save_amt = float(num_m.group(0))
                save_label = " ".join(
                    p
                    for p in [
                        prep_m.group(1) if prep_m else "",
                        f"${raw_val}",
                        app_txt_m.group(1) if app_txt_m else "",
                    ]
                    if p
                ).strip()

        title = (desc_m.group(1) if desc_m else "") or (alt_m.group(1) if alt_m else "")
        title = title.replace("\\u0026", "&").strip()
        valid_dates = valid_m.group(1).strip() if valid_m else ""
        applicability = app_m.group(1).strip() if app_m else ""

        for item_no in item_nos:
            key = (item_no.lstrip("0") or item_no, valid_dates)
            if key in seen_keys:
                continue
            seen_keys.add(key)
            coupons.append(
                {
                    "itemNo": item_no.lstrip("0") or item_no,
                    "title": title,
                    "saveAmount": round(save_amt, 2),
                    "saveLabel": save_label
                    or (f"SAVE ${save_amt:.2f}" if save_amt else ""),
                    "validDates": valid_dates,
                    "applicability": applicability,
                }
            )

    return coupons


def check_receipts(receipts_path: Path, today: date | None = None) -> dict[str, Any]:
    today = today or date.today()
    if not receipts_path.exists():
        return {"error": f"Receipts file not found: {receipts_path}"}

    data = json.loads(receipts_path.read_text(encoding="utf-8"))
    receipts = data.get("receipts", [])
    coupons = fetch_coupons()

    by_item: dict[str, dict[str, Any]] = {}
    for c in coupons:
        # Keep highest discount if duplicate itemNo appears
        cur = by_item.get(c["itemNo"])
        if cur is None or c["saveAmount"] > cur["saveAmount"]:
            by_item[c["itemNo"]] = c

    active_receipts = []
    owed: list[dict[str, Any]] = []
    already_discounted: list[dict[str, Any]] = []

    for r in receipts:
        if r.get("isReturn"):
            continue
        rdate = datetime.strptime(r["date"], "%Y-%m-%d").date()
        age_days = (today - rdate).days
        if age_days < 0 or age_days > 30:
            continue
        days_left = 30 - age_days
        active_receipts.append(
            {
                "date": r["date"],
                "warehouse": r.get("warehouse", ""),
                "total": r.get("total", 0.0),
                "daysLeft": days_left,
                "itemCount": len(r.get("items", [])),
            }
        )

        for it in r.get("items", []):
            ino = str(it.get("itemNo", "")).strip().lstrip("0")
            if not ino or ino not in by_item:
                continue
            c = by_item[ino]
            # Only warehouse or warehouse_online promos qualify for warehouse price adjustment
            if c.get("applicability") == "online_only":
                continue
            paid_disc = float(it.get("discount") or 0.0)
            promo_disc = float(c.get("saveAmount") or 0.0)
            diff = round(promo_disc - paid_disc, 2)
            entry = {
                "date": r["date"],
                "warehouse": r.get("warehouse", ""),
                "card": r.get("cardLast4"),
                "daysLeft": days_left,
                "itemNo": ino,
                "receiptName": it.get("name", ""),
                "couponTitle": c["title"],
                "price": float(it.get("price") or 0.0),
                "alreadyGotDiscount": paid_disc,
                "promoDiscount": promo_disc,
                "refundOwed": max(0.0, diff),
                "validDates": c["validDates"],
                "applicability": c["applicability"],
            }
            if diff >= 0.50:
                owed.append(entry)
            else:
                already_discounted.append(entry)

    valid_waves = sorted({c["validDates"] for c in coupons if c.get("validDates")})
    return {
        "checkedAt": datetime.now().isoformat(timespec="seconds"),
        "receiptsFetchedAt": data.get("fetchedAt"),
        "couponsScanned": len(coupons),
        "activeWaves": valid_waves,
        "eligibleReceipts": active_receipts,
        "totalRefundOwed": round(sum(x["refundOwed"] for x in owed), 2),
        "owed": owed,
        "alreadyDiscounted": already_discounted,
    }


def main(receipts_path: Path, argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="python3 -m engine costco prices")
    parser.add_argument(
        "--human", action="store_true", help="Print compact plain-English summary"
    )
    args = parser.parse_args(argv)

    res = check_receipts(receipts_path)
    if "error" in res:
        print(res["error"])
        sys.exit(1)
    if args.human:
        print(
            f"Costco 30-day check ({res['checkedAt'][:10]}): "
            f"{len(res['eligibleReceipts'])} receipts in window, "
            f"{res['couponsScanned']} live promos ({', '.join(res['activeWaves']) or 'n/a'})"
        )
        if res["owed"]:
            print(
                f"REFUND OWED: ${res['totalRefundOwed']:.2f} across {len(res['owed'])} item(s)"
            )
            for x in res["owed"]:
                print(
                    f"  - ${x['refundOwed']:.2f} owed · Item #{x['itemNo']} {x['couponTitle'] or x['receiptName']} "
                    f"(bought {x['date']} @ {x['warehouse']}, card ••{x.get('card') or '?'}, "
                    f"{x['daysLeft']}d left, {x['validDates']})"
                )
        else:
            print("REFUND OWED: $0.00")
        if res["alreadyDiscounted"]:
            print(
                f"Already got promo discount on receipt ({len(res['alreadyDiscounted'])}):"
            )
            for x in res["alreadyDiscounted"]:
                print(
                    f"  - Item #{x['itemNo']} {x['couponTitle'] or x['receiptName']}: "
                    f"got ${x['alreadyGotDiscount']:.2f} off (current promo ${x['promoDiscount']:.2f})"
                )
    else:
        print(json.dumps(res, indent=2))

