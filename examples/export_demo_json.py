"""Build a static, path-sanitized demo.json from examples/demo for the GitHub Pages interactive demo."""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO))

from engine.build import build_payload  # noqa: E402


def main() -> None:
    out = (
        Path(sys.argv[1]) if len(sys.argv) > 1 else REPO / "docs" / "demo" / "demo.json"
    )
    with tempfile.TemporaryDirectory() as tmp:
        copy = Path(tmp) / "demo"
        shutil.copytree(REPO / "examples" / "demo", copy)
        shutil.rmtree(copy / ".lantern", ignore_errors=True)
        payload = build_payload(copy)
    payload["dataDir"] = "~/Lantern (demo)"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(
        f"Wrote {out} ({out.stat().st_size // 1024} KB, {len(payload['transactions'])} txns)"
    )


if __name__ == "__main__":
    main()
