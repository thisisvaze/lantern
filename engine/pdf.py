"""PDF text with the page layout kept as tab-separated rows.

On macOS a small Swift helper (PDFKit) groups text by line and column, which is what the
statement importers' regexes expect. Elsewhere it falls back to pdfplumber or pypdf if
installed (plain text; layout-sensitive importers may need adjusting).
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

from .config import ENGINE_DIR

SWIFT_SRC = ENGINE_DIR / "pdf_extract.swift"
SWIFT_BIN = ENGINE_DIR / "bin" / "pdf_extract"


def _swift_binary() -> Path | None:
    if sys.platform != "darwin":
        return None
    if SWIFT_BIN.exists() and SWIFT_BIN.stat().st_mtime >= SWIFT_SRC.stat().st_mtime:
        return SWIFT_BIN
    if not shutil.which("swiftc"):
        return None
    SWIFT_BIN.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["swiftc", "-O", str(SWIFT_SRC), "-o", str(SWIFT_BIN)], check=True)
    return SWIFT_BIN


def _fallback(path: str) -> str:
    try:
        import pdfplumber  # type: ignore

        with pdfplumber.open(path) as pdf:
            return "\n".join((p.extract_text(layout=False) or "") for p in pdf.pages)
    except ImportError:
        pass
    try:
        from pypdf import PdfReader  # type: ignore

        return "\n".join((p.extract_text() or "") for p in PdfReader(path).pages)
    except ImportError:
        raise RuntimeError(
            "Reading PDFs needs macOS (swiftc) or `pip install pdfplumber` (or pypdf)."
        )


def extract(paths: list[str]) -> dict[str, str]:
    """path -> text for each PDF."""
    if not paths:
        return {}
    binary = _swift_binary()
    if binary is None:
        return {p: _fallback(p) for p in paths}
    proc = subprocess.run([str(binary), *paths], capture_output=True, text=True)
    out: dict[str, str] = {}
    for sec in proc.stdout.split("===FILE: ")[1:]:
        if "===\n" not in sec:
            continue
        header, body = sec.split("===\n", 1)
        out[header.strip()] = body
    return out
