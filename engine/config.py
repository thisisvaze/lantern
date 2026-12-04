"""Where the data lives and what the user's config says.

Data folder resolution (first match wins):
  1. --data <dir> on the command line
  2. LANTERN_DATA_DIR environment variable
  3. "dataDir" in lantern.local.json at the repo root (gitignored)
  4. ~/Lantern
"""

from __future__ import annotations

import copy
import json
import os
from pathlib import Path
from typing import Any

REPO_DIR = Path(__file__).resolve().parent.parent
ENGINE_DIR = REPO_DIR / "engine"
LOCAL_CONFIG = REPO_DIR / "lantern.local.json"

CONFIG_NAME = "lantern.config.json"
RULES_NAME = "rules.json"
LEARNED_NAME = "merchant-categories.json"
STATE_NAME = ".lantern"

DEFAULT_CONFIG: dict[str, Any] = {
    "profile": {
        "name": None,
        "currency": "USD",
        "locale": "en-US",
        "country": None,
        "region": None,
    },
    "sources": [],
    "ignore": [],
    "business": {
        "enabled": False,
        "label": "Business",
        "salesTaxLabel": None,
        "salesTaxRate": 0,
        "autoTagMerchants": [],
        "autoTagItems": [],
    },
    "addons": {
        "receipts": {"enabled": True, "fixedItems": []},
        "costco": {"enabled": False, "excludeCards": [], "taxRates": {}},
    },
    "spending": {
        "monthlyRent": 0,
        "monthlySpendTarget": 0,
        "lifestyleTrim": {
            "Food Delivery": 50,
            "Convenience": 50,
            "Cafes & Treats": 30,
        },
    },
    "plan": {
        "income": [],
        "fxRates": {},
        "monthlyRent": 0,
        "monthlyCardBudget": 0,
        "monthlyTaxSetAside": 0,
    },
    "checklist": {
        "window": "12m",
        "auto": True,
        "skip": [],
        "items": [],
    },
    "keyDates": {"title": "Key dates", "subtitle": None, "items": []},
    "notes": {"title": "Notes", "subtitle": None, "items": []},
}


def _expand(p: str | Path) -> Path:
    return Path(os.path.expandvars(os.path.expanduser(str(p)))).resolve()


def resolve_data_dir(cli_value: str | None = None) -> Path:
    if cli_value:
        return _expand(cli_value)
    env = os.environ.get("LANTERN_DATA_DIR")
    if env:
        return _expand(env)
    if LOCAL_CONFIG.exists():
        try:
            local = json.loads(LOCAL_CONFIG.read_text(encoding="utf-8"))
            if local.get("dataDir"):
                p = Path(os.path.expanduser(local["dataDir"]))
                return (p if p.is_absolute() else REPO_DIR / p).resolve()
        except (OSError, json.JSONDecodeError):
            pass
    return _expand("~/Lantern")


def deep_merge(base: dict[str, Any], over: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(base)
    for k, v in (over or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


class Paths:
    def __init__(self, data_dir: Path):
        self.data = data_dir
        self.config = data_dir / CONFIG_NAME
        self.rules = data_dir / RULES_NAME
        self.learned = data_dir / LEARNED_NAME
        self.importers = data_dir / "importers"
        self.receipts = data_dir / "receipts"
        self.state = data_dir / STATE_NAME
        self.cache = self.state / "cache.json"
        self.settings = self.state / "settings.json"


def read_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as e:
        raise SystemExit(f"Could not read {path}: {e}")


def load_config(paths: Paths) -> dict[str, Any]:
    user = read_json(paths.config, {})
    return deep_merge(DEFAULT_CONFIG, user)
