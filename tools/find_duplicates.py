"""
Duplicate-file finder for the doctor contract folders.

SAFE BY DEFAULT:
  * Default mode is REPORT ONLY - nothing is moved or deleted.
  * With --move, duplicates are MOVED to a quarantine folder (_DUPLICATES_REVIEW),
    never deleted. You review the quarantine and delete it yourself later.
  * One copy of every file is always kept (the "keeper").

How a duplicate is decided:
  Files are grouped by size, then by SHA-256 of their content. Only files with
  identical bytes are duplicates - same name with different content is NOT a duplicate.

Which copy is kept (first rule that decides wins):
  1. The copy whose name does NOT look like a copy ("- Copy", "(1)", "copy of" ...)
  2. The shortest folder path (least nested)
  3. The oldest modified time
  4. Alphabetical path

Usage (PowerShell):
  python tools\\find_duplicates.py "E:\\...\\VISITING CONSULTANTS" "E:\\...\\FIXED COSULTANTS CONTRACT"
  python tools\\find_duplicates.py <folders...> --move        # after reviewing the report

Outputs (in the folder you run it from, under reports\\):
  duplicates_report_<timestamp>.csv   - every duplicate group, keeper and copies
  duplicates_moves_<timestamp>.csv    - with --move: original path -> quarantine path (undo log)
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import os
import re
import shutil
import sys
import time
from collections import defaultdict
from datetime import datetime
from pathlib import Path

QUARANTINE_NAME = "_DUPLICATES_REVIEW"
COPY_PATTERNS = re.compile(
    r"(\s-\s?copy(\s\(\d+\))?$)|(\s\(\d+\)$)|(^copy of\s)|(_copy$)|(\scopy$)|(-\d{1,2}$)",
    re.IGNORECASE,
)
# OneDrive placeholder / temp files to skip
SKIP_NAMES = {"desktop.ini", "thumbs.db", ".ds_store"}
SKIP_PREFIXES = ("~$", ".~lock")


def sha256(path: Path, chunk: int = 1024 * 1024) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while block := f.read(chunk):
            h.update(block)
    return h.hexdigest()


def looks_like_copy(path: Path) -> bool:
    return bool(COPY_PATTERNS.search(path.stem.strip()))


def keeper_sort_key(path: Path):
    st = path.stat()
    return (looks_like_copy(path), len(path.parts), st.st_mtime, str(path).lower())


def iter_files(roots: list[Path]):
    for root in roots:
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = [d for d in dirnames if d != QUARANTINE_NAME]
            for name in filenames:
                low = name.lower()
                if low in SKIP_NAMES or low.startswith(SKIP_PREFIXES):
                    continue
                yield Path(dirpath) / name


def find_duplicates(roots: list[Path]):
    by_size: dict[int, list[Path]] = defaultdict(list)
    skipped: list[tuple[Path, str]] = []
    for p in iter_files(roots):
        try:
            size = p.stat().st_size
        except OSError as e:
            skipped.append((p, f"stat failed: {e}"))
            continue
        if size == 0:
            continue  # empty files - still syncing or genuinely empty; leave alone
        by_size[size].append(p)

    groups: list[list[Path]] = []
    for size, paths in by_size.items():
        if len(paths) < 2:
            continue
        by_hash: dict[str, list[Path]] = defaultdict(list)
        for p in paths:
            try:
                by_hash[sha256(p)].append(p)
            except OSError as e:  # file locked / still being copied by OneDrive
                skipped.append((p, f"read failed: {e}"))
        for h, same in by_hash.items():
            if len(same) > 1:
                groups.append(sorted(same, key=keeper_sort_key))
    return groups, skipped


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folders", nargs="+", type=Path)
    ap.add_argument("--move", action="store_true", help="move duplicates to quarantine (never deletes)")
    ap.add_argument("--out", type=Path, default=Path("reports"))
    args = ap.parse_args()

    roots = [f.resolve() for f in args.folders]
    for r in roots:
        if not r.is_dir():
            print(f"ERROR: folder not found: {r}", file=sys.stderr)
            return 2

    t0 = time.time()
    groups, skipped = find_duplicates(roots)
    args.out.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")

    report = args.out / f"duplicates_report_{stamp}.csv"
    wasted = 0
    with open(report, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["group", "role", "path", "size_bytes", "modified", "sha256_prefix"])
        for i, g in enumerate(groups, 1):
            h = sha256(g[0])[:16]
            for j, p in enumerate(g):
                st = p.stat()
                if j:
                    wasted += st.st_size
                w.writerow([i, "KEEP" if j == 0 else "DUPLICATE", str(p), st.st_size,
                            datetime.fromtimestamp(st.st_mtime).isoformat(timespec="seconds"), h])
        for p, why in skipped:
            w.writerow(["-", "SKIPPED", str(p), "", "", why])

    dup_count = sum(len(g) - 1 for g in groups)
    print(f"Scanned in {time.time() - t0:.1f}s")
    print(f"Duplicate groups : {len(groups)}")
    print(f"Duplicate copies : {dup_count}  ({wasted / 1_048_576:.1f} MB reclaimable)")
    print(f"Skipped (locked) : {len(skipped)}")
    print(f"Report           : {report.resolve()}")

    if not args.move:
        print("\nREPORT ONLY - nothing moved. Review the CSV, then re-run with --move.")
        return 0

    moves = args.out / f"duplicates_moves_{stamp}.csv"
    moved = 0
    with open(moves, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["original_path", "quarantine_path", "kept_copy"])
        for g in groups:
            keeper = g[0]
            for p in g[1:]:
                root = next(r for r in roots if r in p.parents)
                dest = root / QUARANTINE_NAME / p.relative_to(root)
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(p), str(dest))
                w.writerow([str(p), str(dest), str(keeper)])
                moved += 1
    print(f"\nMoved {moved} duplicates into '{QUARANTINE_NAME}' folders. Undo log: {moves.resolve()}")
    print("Nothing was deleted. Review the quarantine folders, then delete them yourself.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
