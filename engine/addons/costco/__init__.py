"""Costco (Canada) add-on: split Costco charges by receipt department, and check price drops.

python3 -m engine costco merge <file>   merge receipts saved from fetch.js, rewrite the checker file
python3 -m engine costco prices         compare the last 30 days of receipts with live coupons
"""

from __future__ import annotations

from .receipts import Settings, apply_splits, merge_new, write_checker_file

__all__ = ["Settings", "apply_splits", "merge_new", "write_checker_file"]
