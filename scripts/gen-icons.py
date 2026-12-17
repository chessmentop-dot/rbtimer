#!/usr/bin/env python3
"""Generate RBTimer PWA icons (PNG) with PIL — matching favicon.svg design."""
from PIL import Image, ImageDraw
import os

OUT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'icons')

ACCENT1 = (124, 139, 255)
ACCENT2 = (63, 214, 240)
BG = (10, 14, 26)
RING = (35, 45, 77)


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def draw_icon(size: int, maskable: bool = False) -> Image.Image:
    s = size
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # background rounded rect (or full-bleed for maskable)
    if maskable:
        d.rectangle([0, 0, s, s], fill=BG + (255,))
        cx, cy, r = s // 2, int(s * 0.54), int(s * 0.26)
    else:
        rad = int(s * 0.26)
        d.rounded_rectangle([0, 0, s, s], radius=rad, fill=BG + (255,))
        cx, cy, r = s // 2, int(s * 0.54), int(s * 0.27)

    lw = max(4, int(s * 0.095))

    # ring
    d.arc([cx - r, cy - r, cx + r, cy + r], start=0, end=360, fill=RING + (255,), width=lw)

    # hand (gradient approximated with segments)
    import math
    angle = 38
    hand_len = r * 0.78
    hand_w = max(3, int(s * 0.055))
    for i in range(24):
        t = i / 23
        a = math.radians(angle * t)
        x1 = cx + hand_len * t * math.sin(a)
        y1 = cy - hand_len * t * math.cos(a)
        x2 = cx + hand_len * min(1, t + 0.06) * math.sin(math.radians(angle * min(1, t + 0.06)))
        y2 = cy - hand_len * min(1, t + 0.06) * math.cos(math.radians(angle * min(1, t + 0.06)))
        col = lerp(ACCENT1, ACCENT2, t) + (255,)
        d.line([x1, y1, x2, y2], fill=col, width=hand_w)

    # center dot
    dot_r = max(3, int(s * 0.055))
    d.ellipse([cx - dot_r, cy - dot_r, cx + dot_r, cy + dot_r], fill=ACCENT2 + (255,))

    # top button
    bw, bh = int(s * 0.22), max(3, int(s * 0.07))
    top_y = int(cy - r - s * 0.035)
    d.rounded_rectangle([cx - bw // 2, top_y - bh // 2, cx + bw // 2, top_y + bh // 2],
                        radius=bh // 2, fill=ACCENT1 + (255,))

    return img


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for size in (192, 512):
        draw_icon(size).save(os.path.join(OUT, f'icon-{size}.png'))
        draw_icon(size, maskable=True).save(os.path.join(OUT, f'icon-maskable-{size}.png'))
        print(f'icon-{size}.png, icon-maskable-{size}.png written ({size}px)')
    print('done')
