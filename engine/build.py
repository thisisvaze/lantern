"""Read every source, clean and categorize, and write <data>/.lantern/cache.json for the dashboard."""

from __future__ import annotations

import glob
import json
import traceback
from datetime import date, datetime
from pathlib import Path
from typing import Any

from . import checklist, enrich, recurring, returns
from .config import Paths, deep_merge, load_config, read_json
from .core import Context
from .importers import registry
from .rules import Rules, load_learned


def resolve_files(data_dir: Path, patterns: list[str] | str) -> list[Path]:
    if isinstance(patterns, str):
        patterns = [patterns]
    found: set[Path] = set()
    for pat in patterns:
        full = pat if Path(pat).is_absolute() else str(data_dir / pat)
        for p in glob.glob(full, recursive=True):
            path = Path(p)
            if path.is_file():
                found.add(path)
    return sorted(found, key=str)


def make_context(data_dir: Path) -> Context:
    paths = Paths(data_dir)
    config = load_config(paths)
    rules = Rules(paths.rules)
    return Context(paths, config, rules)


def run_sources(ctx: Context) -> dict[str, Any]:
    importers = registry(ctx.paths.importers)
    txns: list[dict[str, Any]] = []
    recs: list[dict[str, Any]] = []
    fx: list[dict[str, Any]] = []
    summaries: list[dict[str, Any]] = []
    for i, source in enumerate(ctx.config.get("sources") or []):
        sid = source.get("id") or f"source-{i + 1}"
        name = source.get("importer", "")
        summary: dict[str, Any] = {
            "id": sid,
            "importer": name,
            "account": source.get("account"),
            "files": 0,
            "transactions": 0,
            "error": None,
        }
        summaries.append(summary)
        if source.get("enabled") is False:
            summary["error"] = "disabled"
            continue
        mod = importers.get(name)
        if mod is None:
            summary["error"] = (
                f"unknown importer '{name}' (see: python3 -m engine importers)"
            )
            continue
        files = resolve_files(ctx.paths.data, source.get("paths") or [])
        summary["files"] = len(files)
        if not files:
            continue
        try:
            result = mod.parse(files, {**source, "id": sid}, ctx)
        except Exception as e:  # one broken source shouldn't take down the dashboard
            summary["error"] = f"{type(e).__name__}: {e}"
            summary["trace"] = traceback.format_exc(limit=3)
            continue
        rows = result.get("transactions") or []
        txns.extend(rows)
        summary["transactions"] = len(rows)
        for r in result.get("reconciliations") or []:
            recs.append({"source": sid, **r})
        fx.extend(result.get("fxConversions") or [])
        if result.get("errors"):
            summary["error"] = "; ".join(result["errors"])[:500]
    return {
        "transactions": txns,
        "reconciliations": recs,
        "fxConversions": fx,
        "sources": summaries,
    }


def settings_payload(config: dict[str, Any], saved: dict[str, Any]) -> dict[str, Any]:
    spending = config.get("spending") or {}
    base = {
        "monthlyRent": spending.get("monthlyRent", 0),
        "monthlySpendTarget": spending.get("monthlySpendTarget", 0),
        "merchantCategories": {},
        "txCategories": {},
        "bizOverrides": {},
        "txShares": {},
        "merchantShares": {},
        "categoryShares": {},
        "leakStatus": {},
        "lifestyleTrim": spending.get("lifestyleTrim") or {},
        "plan": config.get("plan") or {},
    }
    return deep_merge(base, saved)


def build_payload(data_dir: Path, today: date | None = None) -> dict[str, Any]:
    today = today or date.today()
    ctx = make_context(data_dir)
    config, paths, rules = ctx.config, ctx.paths, ctx.rules
    saved = read_json(paths.settings, {})
    settings = settings_payload(config, saved)

    imported = run_sources(ctx)
    all_txns = imported["transactions"]

    enrich_stats = enrich.enrich(all_txns, ctx)

    costco_stats: dict[str, Any] = {}
    if ctx.addon("costco").get("enabled"):
        from .addons.costco import apply_splits

        costco_stats = apply_splits(all_txns, ctx)

    categories = list(rules.categories)
    learned = load_learned(paths.learned, categories)
    for t in all_txns:
        if t["category"] == "Other" and t["merchant"] in learned:
            t["category"] = learned[t["merchant"]]

    m_ov = settings.get("merchantCategories") or {}
    t_ov = settings.get("txCategories") or {}
    b_ov = settings.get("bizOverrides") or {}
    for t in all_txns:
        if t["id"] in t_ov:
            t["category"] = t_ov[t["id"]]
        elif t["merchant"] in m_ov:
            t["category"] = m_ov[t["merchant"]]
        if t["id"] in b_ov:
            t["biz"] = bool(b_ov[t["id"]])

    returns_paired = returns.pair(all_txns, config)
    refund_stats = returns.apply_refunds(all_txns, config)

    # Your share of a charge split with someone: set on the charge itself, else for its merchant,
    # else for its category. A share of 1 on a charge keeps it whole against either rule.
    s_ov = settings.get("txShares") or {}
    m_sh = settings.get("merchantShares") or {}
    c_sh = settings.get("categoryShares") or {}
    for t in all_txns:
        raw_share = s_ov.get(t["id"])
        if raw_share is None:
            raw_share = m_sh.get(t["merchant"])
        if raw_share is None:
            raw_share = c_sh.get(t["category"])
        if raw_share is None or t.get("returned") or t["spend"] <= 0:
            continue
        try:
            share = float(raw_share)
        except (TypeError, ValueError):
            continue
        share = max(0.0, min(1.0, share))
        if share < 0.9999:
            t["baseSpend"] = t["spend"]
            t["share"] = share
            t["spend"] = round(t["spend"] * share, 2)

    # Categories from a typo or an old override still show up in the UI, and `check` flags them
    unknown = sorted({t["category"] for t in all_txns} - set(categories))
    if unknown:
        categories = categories[:-1] + unknown + categories[-1:]

    all_txns.sort(key=lambda x: (x["date"], x["id"]), reverse=True)
    fx = sorted(imported["fxConversions"], key=lambda x: x["date"], reverse=True)

    years = sorted({t["year"] for t in all_txns}, reverse=True)
    recurring_by_year: dict[str, Any] = {"all": recurring.detect(all_txns, None, rules)}
    for y in years:
        recurring_by_year[str(y)] = recurring.detect(all_txns, y, rules)

    profile = config.get("profile") or {}
    leaks = checklist.build(
        all_txns,
        fx,
        recurring_by_year["all"],
        config,
        profile.get("currency") or "USD",
        today,
    )

    biz_ov = settings.get("business")
    business = dict(config.get("business") or {})
    if isinstance(biz_ov, dict):
        business.update(biz_ov)
    raw_label = business.get("label")
    biz_label = (
        raw_label.strip()
        if isinstance(raw_label, str) and raw_label.strip()
        else "Business"
    )
    raw_tax_label = business.get("salesTaxLabel")
    tax_label = (
        raw_tax_label.strip()
        if isinstance(raw_tax_label, str) and raw_tax_label.strip()
        else None
    )
    try:
        tax_rate = max(0.0, float(business.get("salesTaxRate") or 0))
    except (TypeError, ValueError):
        tax_rate = 0.0
    payload = {
        "generatedAt": datetime.now().isoformat(timespec="seconds"),
        "today": today.isoformat(),
        "dataDir": str(paths.data),
        "profile": {
            "name": profile.get("name"),
            "currency": profile.get("currency") or "USD",
            "locale": profile.get("locale") or "en-US",
            "country": profile.get("country"),
            "region": profile.get("region"),
        },
        "business": {
            "enabled": bool(business.get("enabled")),
            "label": biz_label,
            "title": business.get("title"),
            "salesTaxLabel": tax_label,
            "salesTaxRate": tax_rate,
        },
        "years": years,
        "categories": categories,
        "unknownCategories": unknown,
        "transactions": all_txns,
        "recurringByYear": recurring_by_year,
        "leaks": leaks,
        "fxConversions": fx,
        "reconciliations": imported["reconciliations"],
        "sources": imported["sources"],
        # Logos load from Google's favicon service; "logos": false keeps the dashboard offline
        "merchantDomains": rules.merchant_domains if config.get("logos", True) else {},
        "keyDates": config.get("keyDates"),
        "notes": config.get("notes"),
        "enrichmentStats": enrich_stats,
        "costco": costco_stats,
        "returnsPaired": returns_paired,
        "refunds": refund_stats,
        "settings": settings,
    }
    paths.state.mkdir(parents=True, exist_ok=True)
    paths.cache.write_text(json.dumps(payload), encoding="utf-8")
    return payload
