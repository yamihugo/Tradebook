#!/usr/bin/env python3
"""Reduce the captured PNGs to the size the bundle can carry.

Chrome paints the pictures at 2x with a full RGB palette. A flat interface has
very few distinct colours, so an indexed palette is visually lossless here and
roughly halves the bytes; the bundle ships these inside `main.js`, so the six
files have to stay small.

Each picture is reduced with an adaptive 256-colour palette (the first rung that
fits under the budget). The palette is re-computed per image, so the product's
own tones — the accent, the green and red, the theme surfaces — are kept.

    python3 tests/support/optimise-png.py <dir> [<dir> ...]

Only files named `1.1.4-notes-*.png` are touched, and only on a fresh capture:
run it once after `capture-notes-pictures.mjs`, not twice over its own output.
The reduction is deterministic, so the same capture always produces the same
bytes and the committed files can be regenerated and hashed.
"""
import pathlib
import sys

from PIL import Image

BUDGET = 120 * 1024
LADDER = (256, 192, 128, 96, 64)


def reduce_to_budget(path: pathlib.Path) -> tuple[int, int, int]:
    before = path.stat().st_size
    source = Image.open(path).convert("RGB")
    chosen = None
    for colours in LADDER:
        reduced = source.quantize(colors=colours, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG)
        reduced.save(path, optimize=True)
        size = path.stat().st_size
        chosen = colours
        if size <= BUDGET:
            break
    return before, path.stat().st_size, chosen or 0


def main(dirs: list[str]) -> int:
    failures = []
    for directory in dirs:
        base = pathlib.Path(directory)
        for path in sorted(base.glob("1.1.4-notes-*.png")):
            before, after, colours = reduce_to_budget(path)
            print(f"{path.name}: {before}B -> {after}B ({colours} colours)")
            if after > BUDGET:
                failures.append(f"{path} is still {after}B, over the {BUDGET}B budget")
    for failure in failures:
        print(failure, file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__, file=sys.stderr)
        raise SystemExit(2)
    raise SystemExit(main(sys.argv[1:]))
