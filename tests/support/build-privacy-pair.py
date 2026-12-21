#!/usr/bin/env python3
"""Build the privacy before/after pair for the 1.1.4 update notes.

Two frames of the same trade, rendered by the product's own harness: privacy
off on the left, privacy on on the right, cropped to where money lives. Below
them, the foot of the sidebar from the privacy-on frame, enlarged, because the
eye that turns it on rests almost invisible at 100%.

    NOTES_PICTURES_RAW=<dir of the captured frames> \
    NOTES_PICTURES_OUT=<dir to write the pair into> \
    python3 build-privacy-pair.py light dark

Both directories must be passed: nothing here names a folder on a machine.
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

RAW = os.environ.get("NOTES_PICTURES_RAW")
OUT = os.environ.get("NOTES_PICTURES_OUT")
FONT = os.environ.get("NOTES_PICTURES_FONT", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")

if not RAW or not OUT:
    raise SystemExit("set NOTES_PICTURES_RAW and NOTES_PICTURES_OUT to the captured frames and the output folder")

# Both frames are 1800x866 (2x of a 900x433 pane). The note pane starts at
# x=520 and the money runs from the hero to the foot of Execution & Risk.
PANEL = (520, 142, 1800, 860)
RAIL_FOOT = (400, 795, 510, 866)

THEME = {
    "light": {"bg": (255, 255, 255), "ink": (40, 40, 40), "soft": (110, 110, 110), "rule": (222, 222, 222)},
    "dark": {"bg": (30, 30, 30), "ink": (235, 235, 235), "soft": (170, 170, 170), "rule": (70, 70, 70)},
}

LABEL_H = 76
GAP = 36
PAD = 44
STRIP_SCALE = 4


def font(size):
    return ImageFont.truetype(FONT, size)


def build(theme):
    t = THEME[theme]
    off = Image.open(f"{RAW}/1.1.4-notes-trade-detail-plain-{theme}.png").convert("RGB").crop(PANEL)
    on = Image.open(f"{RAW}/1.1.4-notes-trade-detail-privacy-{theme}.png").convert("RGB").crop(PANEL)
    strip = Image.open(f"{RAW}/1.1.4-notes-trade-detail-privacy-{theme}.png").convert("RGB").crop(RAIL_FOOT)
    strip = strip.resize((strip.width * STRIP_SCALE // 2 * 1, strip.height * STRIP_SCALE // 2 * 1), Image.LANCZOS)

    pw, ph = off.size
    body_w = pw * 2 + GAP
    strip_box_w = strip.width + 40
    caption_lines = ["The eye at the foot of the sidebar", "turns privacy on in one click."]
    caption_h = 46 * len(caption_lines)

    height = PAD + LABEL_H + ph + GAP + max(strip.height, caption_h) + 168 + PAD
    width = PAD * 2 + max(body_w, strip_box_w + 30 + 620)

    canvas = Image.new("RGB", (width, height), t["bg"])
    draw = ImageDraw.Draw(canvas)
    f_label = font(46)
    f_caption = font(44)

    # labels
    for text, x in (("Privacy off", PAD), ("Privacy on", PAD + pw + GAP)):
        draw.text((x + 4, PAD), text, font=f_label, fill=t["ink"])
    y = PAD + LABEL_H

    # panels with a hairline frame so the two reads are separate objects
    for img, x in ((off, PAD), (on, PAD + pw + GAP)):
        canvas.paste(img, (x, y))
        draw.rectangle([x - 1, y - 1, x + pw, y + ph], outline=t["rule"], width=2)

    # the sidebar foot, enlarged, from the privacy-on frame
    sy = y + ph + GAP
    canvas.paste(strip, (PAD, sy))
    draw.rectangle([PAD - 1, sy - 1, PAD + strip.width, sy + strip.height], outline=t["rule"], width=2)
    ty = sy + (strip.height - caption_h) // 2
    for line in caption_lines:
        draw.text((PAD + strip.width + 34, ty), line, font=f_caption, fill=t["soft"])
        ty += 46

    draw.text((PAD + 4, height - PAD - 52), "Points, R, prices and counts stay readable either way.", font=f_caption, fill=t["soft"])

    target_w = 1800
    canvas = canvas.resize((target_w, round(canvas.height * target_w / canvas.width)), Image.LANCZOS)
    if canvas.width % 2 or canvas.height % 2:
        canvas = canvas.crop((0, 0, canvas.width - canvas.width % 2, canvas.height - canvas.height % 2))
    path = f"{OUT}/1.1.4-notes-privacy-pair-{theme}.png"
    canvas.save(path, optimize=True)
    print(path, canvas.size)


if __name__ == "__main__":
    import os

    os.makedirs(OUT, exist_ok=True)
    for theme in sys.argv[1:] or ["light", "dark"]:
        build(theme)
