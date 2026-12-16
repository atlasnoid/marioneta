#!/usr/bin/env python3
"""Draws docs/sample/arm-illustration.jpg: a flat illustration of a 4-DOF arm used by the mock server's
--demo mode (so the 'photo with numbered points' feature can be shown without a real photo). Needs Pillow."""
import pathlib
from PIL import Image, ImageDraw

W, H = 720, 480
im = Image.new("RGB", (W, H), (236, 229, 214))
d = ImageDraw.Draw(im)
d.rectangle([0, 392, W, H], fill=(214, 204, 186))                     # table
ink, teal, wood = (52, 40, 30), (29, 111, 114), (196, 154, 98)
def link(p, q, w, c):
    d.line([p, q], fill=c, width=w)
    for x in (p, q): d.ellipse([x[0]-w//2, x[1]-w//2, x[0]+w//2, x[1]+w//2], fill=c)
base = (216, 392)
d.rounded_rectangle([118, 352, 318, 400], 14, fill=ink)                 # base plate
d.rounded_rectangle([170, 318, 266, 362], 12, fill=teal)                # base servo
sh = (274, 288); el = (396, 158); wr = (546, 168)
link((218, 330), sh, 44, wood)                                          # column
link(sh, el, 34, wood)                                                  # upper arm
link(el, wr, 30, wood)                                                  # forearm
for pt, r in ((sh, 24), (el, 22)): d.ellipse([pt[0]-r, pt[1]-r, pt[0]+r, pt[1]+r], fill=teal)
d.polygon([(wr[0]-8, wr[1]-26), (wr[0]+66, wr[1]-42), (wr[0]+70, wr[1]-26), (wr[0]+6, wr[1]-6)], fill=ink)   # gripper jaws
d.polygon([(wr[0]-8, wr[1]+26), (wr[0]+66, wr[1]+42), (wr[0]+70, wr[1]+26), (wr[0]+6, wr[1]+6)], fill=ink)
d.rounded_rectangle([wr[0]-30, wr[1]-24, wr[0]+8, wr[1]+24], 8, fill=teal)
out = pathlib.Path(__file__).resolve().parent.parent / "docs" / "sample" / "arm-illustration.jpg"
im.save(out, quality=82)
print("wrote", out, out.stat().st_size, "bytes")
