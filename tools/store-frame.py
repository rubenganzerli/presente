# Frames the raw store screenshots (tools/store-shots.cjs) with one caption each, in the brand's type.
# Usage: python3 tools/store-frame.py <raw dir> <fonts dir with c300i.ttf>   -> app/store/{ios,android}
import os, sys
from PIL import Image, ImageDraw, ImageFont
RAW, FONTS = sys.argv[1], sys.argv[2]
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app', 'store')
CAPS = {1: 'Un task, un timer.', 2: 'Dai un nome a ciò che fai.', 3: 'Lavora un blocco alla volta.',
        4: 'A ogni blocco, un check-in.', 5: 'Ritrova tutto in archivio.'}
BG, TEXT, GOLD, EDGE = (5, 5, 7), (245, 242, 235), (255, 184, 0), (40, 39, 46)
OUT = {'iphone': ('ios/screenshots/it', 'iphone-{}.png'), 'ipad': ('ios/screenshots/it', 'ipad-{}.png'),
       'play': ('android/it-IT/images/phoneScreenshots', '{}.png')}
for dev, (folder, name) in OUT.items():
    for k, cap in CAPS.items():
        src = Image.open(os.path.join(RAW, f'{dev}-{k}.png')).convert('RGB')
        W, H = src.size
        band, s = int(H * 0.17), 0.80
        sw, sh = int(W * s), int(H * s)
        small = src.resize((sw, sh), Image.LANCZOS)
        mask = Image.new('L', (sw, sh), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, sw - 1, sh - 1], radius=int(W * 0.05), fill=255)
        c = Image.new('RGB', (W, H), BG)
        d = ImageDraw.Draw(c)
        x, y = (W - sw) // 2, band
        d.rounded_rectangle([x - 3, y - 3, x + sw + 2, y + sh + 2], radius=int(W * 0.05) + 3, outline=EDGE, width=3)
        c.paste(small, (x, y), mask)
        f = ImageFont.truetype(os.path.join(FONTS, 'c300i.ttf'), int(W * (0.055 if dev == 'ipad' else 0.075)))
        d.text((W // 2, int(band * 0.58)), cap, font=f, fill=TEXT, anchor='mm')
        d.rounded_rectangle([W // 2 - int(W * 0.03), int(band * 0.80), W // 2 + int(W * 0.03), int(band * 0.80) + max(4, W // 300)], radius=3, fill=GOLD)
        os.makedirs(os.path.join(ROOT, folder), exist_ok=True)
        c.save(os.path.join(ROOT, folder, name.format(k)))
