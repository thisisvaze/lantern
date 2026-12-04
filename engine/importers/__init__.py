"""Importer registry.

An importer is one Python file with:

    NAME = "my_bank_csv"            # what "importer" in a source refers to (defaults to file name)
    DESCRIPTION = "My Bank chequing CSV export"
    def parse(files: list[Path], source: dict, ctx: Context) -> dict:
        return {
            "transactions": [ctx.row(date=..., account=..., raw=..., amount=..., source=path)],
            "reconciliations": [...],   # optional: {file, statementTotal, parsedTotal, diff}
            "fxConversions": [...],     # optional: {date, year, account, amount, estimatedFee, description}
        }

Built-in importers live here. Importers written for one person's banks go in
<data>/importers/*.py and load the same way (a custom importer with the same NAME wins).
"""

from __future__ import annotations

import importlib
import importlib.util
import pkgutil
from pathlib import Path
from types import ModuleType


def _load_file(path: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(f"money_importer_{path.stem}", path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load importer {path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def registry(custom_dir: Path | None = None) -> dict[str, ModuleType]:
    found: dict[str, ModuleType] = {}
    for info in pkgutil.iter_modules([str(Path(__file__).parent)]):
        if info.name.startswith("_"):
            continue
        mod = importlib.import_module(f"{__name__}.{info.name}")
        found[getattr(mod, "NAME", info.name)] = mod
    if custom_dir and custom_dir.is_dir():
        for path in sorted(custom_dir.glob("*.py")):
            if path.name.startswith("_"):
                continue
            mod = _load_file(path)
            found[getattr(mod, "NAME", path.stem)] = mod
    return found
