# Presente store-app icons, from the same geometry as icon.svg (the one gene of the mark):
# dark field #050507, track r=170/512 stroke 64, gold quarter arc from 12 to 3 o'clock.
# Writes app/assets (read by `npx @capacitor/assets generate`), the Android notification glyph
# and the store's own icon + Play feature graphic.
# Also writes the web app's own icons (manifest, apple-touch), so site, home screen and stores show one mark.
# Usage: python3 tools/app-icons.py [fonts dir with c300i.ttf (Cormorant Garamond 300 italic) and f2.ttf (Inter 400)]
# Without the fonts dir every file is written except the Play feature graphic.
import os
import sys
from PIL import Image, ImageDraw, ImageFont

FONTS = sys.argv[1] if len(sys.argv) > 1 else None
TEXT = (245, 242, 235, 255)
DIM = (138, 133, 120, 255)

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
BG = (5, 5, 7, 255)
TRACK = (34, 33, 40, 255)
GOLD = (255, 184, 0, 255)
WHITE = (255, 255, 255, 255)
SS = 4  # supersample


def ring(size, scale=1.0, bg=BG, track=TRACK, arc=GOLD):
    """The mark on a square of `size` px; scale 1 = the same proportions as icon.svg."""
    S = size * SS
    img = Image.new('RGBA', (S, S), bg or (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    c = S / 2
    r = 170 / 512 * S * scale
    w = round(64 / 512 * S * scale)
    R = r + w / 2  # PIL strokes grow inward: push the box out so the stroke is centred on r
    box = [c - R, c - R, c + R, c + R]
    if track:
        d.ellipse(box, outline=track, width=w)
    d.arc(box, start=-90, end=0, fill=arc, width=w)
    for (x, y) in [(c, c - r), (c + r, c)]:
        d.ellipse([x - w / 2, y - w / 2, x + w / 2, y + w / 2], fill=arc)
    return img.resize((size, size), Image.LANCZOS)


def save(img, *parts):
    path = os.path.join(ROOT, *parts)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)
    print(os.path.relpath(path, ROOT))


# Capacitor assets: full-bleed icon (the stores round the corners), adaptive layers, splash.
save(ring(1024), 'app', 'assets', 'icon-only.png')
save(ring(1024, scale=0.72, bg=None), 'app', 'assets', 'icon-foreground.png')
save(Image.new('RGBA', (1024, 1024), BG), 'app', 'assets', 'icon-background.png')
splash = Image.new('RGBA', (2732, 2732), BG)
mark = ring(560)
splash.alpha_composite(mark, ((2732 - 560) // 2, (2732 - 560) // 2))
save(splash, 'app', 'assets', 'splash.png')
save(splash, 'app', 'assets', 'splash-dark.png')

# Android status-bar glyph: white on transparent, the arc alone (Android tints it).
for name, px in {'mdpi': 24, 'hdpi': 36, 'xhdpi': 48, 'xxhdpi': 72, 'xxxhdpi': 96}.items():
    save(ring(px, scale=1.0, bg=None, track=None, arc=WHITE),
         'app', 'android', 'app', 'src', 'main', 'res', f'drawable-{name}', 'ic_stat_presente.png')

# Web app icons: 'any' icons keep icon.svg's rounded square (rx 112/512); apple-touch is full bleed
# (iOS rounds it); maskable keeps the whole ring inside the 80% safe zone.
def rounded(img, rx=112 / 512):
    S = img.size[0] * SS
    m = Image.new('L', (S, S), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, S - 1, S - 1], radius=rx * S, fill=255)
    out = img.copy()
    out.putalpha(m.resize(img.size, Image.LANCZOS))
    return out


save(rounded(ring(192)), 'icon-192.png')
save(rounded(ring(512)), 'icon-512.png')
save(ring(512, scale=0.8), 'icon-maskable-512.png')
save(ring(180).convert('RGB'), 'apple-touch-icon.png')

# Store graphics: Play icon 512 and feature graphic 1024x500.
save(ring(512).convert('RGB'), 'app', 'store', 'android', 'it-IT', 'images', 'icon.png')
if not FONTS:
    sys.exit(0)
feat = Image.new('RGBA', (1024, 500), BG)
feat.alpha_composite(ring(300), (172, 100))
fd = ImageDraw.Draw(feat)
fd.text((512, 250), 'presente', font=ImageFont.truetype(os.path.join(FONTS, 'c300i.ttf'), 120), fill=TEXT, anchor='ls')
fd.text((518, 318), 'Un blocco alla volta.', font=ImageFont.truetype(os.path.join(FONTS, 'f2.ttf'), 34), fill=DIM, anchor='ls')
save(feat.convert('RGB'), 'app', 'store', 'android', 'it-IT', 'images', 'featureGraphic.png')
