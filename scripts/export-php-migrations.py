"""Mechanical checksums only; never connects to or modifies any database."""

import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "backend-php/migrations"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    value = [
        {"name": file.name, "sha256": hashlib.sha256(file.read_bytes()).hexdigest()}
        for file in sorted(ROOT.glob("[0-9][0-9][0-9][0-9]_*.sql"))
    ]
    target = ROOT / "manifest.json"
    if args.check:
        if json.loads(target.read_text(encoding="utf-8")) != value:
            raise SystemExit("PHP migration checksum manifest is stale")
    else:
        target.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")
    print(f"Verified {len(value)} locked PHP migrations; no database accessed.")


if __name__ == "__main__":
    main()
