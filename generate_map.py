#!/usr/bin/env python3
"""Verify the static map assets in docs/ and print local preview instructions."""

from pathlib import Path
import sys

DOCS_DIR = Path(__file__).resolve().parent / "docs"
REQUIRED_FILES = ("index.html", "styles.css", "app.js", "geography_railways.html")

missing = [name for name in REQUIRED_FILES if not (DOCS_DIR / name).is_file()]
if missing:
    print(f"Missing required files in {DOCS_DIR}: {', '.join(missing)}", file=sys.stderr)
    sys.exit(1)

print(f"Static site ready in {DOCS_DIR} ({', '.join(REQUIRED_FILES)})")
print("Preview locally (with live train proxy): python server.py")
