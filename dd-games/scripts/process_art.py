#!/usr/bin/env python3
"""DD 게임즈 광장 아트 자산 후처리 (2027-01-02 T1b)
- art_raw/*.png (images CLI 생성, 흰 배경) → 배경 제거(가장자리 플러드필) → 트림 → 리사이즈 → WebP(알파)
- ground_tile.png → 좌우/상하 미러 2x2 로 이음매 없는 타일 → WebP
- assets/covers/<slug>-wide.webp : 댕동 허브 게임 커버(가로)를 640px WebP로 재인코딩
"""
import sys
from collections import deque
from pathlib import Path
from PIL import Image, ImageFilter

ROOT = Path('/workspace')
RAW = ROOT / 'work/dd-games-mvp/art_raw'
OUT = ROOT / 'work/dd-games/assets/art'
HUB_MEDIA = ROOT / 'work/mhsssshin.github.io/games/media'
COVERS = ROOT / 'work/dd-games/assets/covers'
OUT.mkdir(parents=True, exist_ok=True)
COVERS.mkdir(parents=True, exist_ok=True)

# name: (target_height or None, target_width or None, webp quality)
SPEC = {
    'booth_hotel':   dict(h=262, q=78),
    'booth_rocket':  dict(h=262, q=78),
    'booth_arcade':  dict(h=250, q=78),
    'booth_claw':    dict(h=262, q=78),
    'booth_candy':   dict(h=240, q=78),
    'booth_blocks':  dict(h=262, q=78),
    'booth_ink':     dict(h=256, q=78),
    'booth_aegis':   dict(h=256, q=78),
    'arch_gate':     dict(h=300, q=78),
    'roof_canopy':   dict(w=520, q=78),
    'notice_board':  dict(h=240, q=78),
    'pot_pine':      dict(h=150, q=76),
    'pot_cherry':    dict(h=170, q=76),
    'bench':         dict(h=120, q=76),
    'fountain':      dict(h=160, q=76),
    'stone_lantern': dict(h=140, q=76),
    'hanok_shop':    dict(h=230, q=76),
}

COVER_SLUGS = ['hotel-midnight', 'haulerang', 'ball-forge', 'ufo-feast',
               'chroma-frontier', 'marbleworks', 'inkwarden', 'aegis-core']


def key_white_bg(img: Image.Image) -> Image.Image:
    """가장자리에서 연결된 흰 배경만 제거(내부 흰색은 보존). 경계는 부드럽게 페더링."""
    rgb = img.convert('RGB')
    w, h = rgb.size
    px = rgb.load()
    white = bytearray(w * h)
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            mn = r if r < g else g
            if b < mn:
                mn = b
            mx = r if r > g else g
            if b > mx:
                mx = b
            # 밝고 채도 낮은 픽셀 = 배경 후보
            if mn >= 232 and (mx - mn) <= 16:
                white[y * w + x] = 1
    bg = bytearray(w * h)
    dq = deque()
    for x in range(w):
        for y in (0, h - 1):
            i = y * w + x
            if white[i] and not bg[i]:
                bg[i] = 1
                dq.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            i = y * w + x
            if white[i] and not bg[i]:
                bg[i] = 1
                dq.append((x, y))
    while dq:
        x, y = dq.popleft()
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= nx < w and 0 <= ny < h:
                i = ny * w + nx
                if white[i] and not bg[i]:
                    bg[i] = 1
                    dq.append((nx, ny))
    alpha = Image.new('L', (w, h), 255)
    ap = alpha.load()
    for y in range(h):
        for x in range(w):
            if bg[y * w + x]:
                ap[x, y] = 0
    # 경계 페더: 알파를 살짝 블러하고, 원래 불투명 영역의 밝은 흰 테두리(헤일로)를 깎는다
    alpha = alpha.filter(ImageFilter.GaussianBlur(0.8))
    out = rgb.convert('RGBA')
    out.putalpha(alpha)
    return out


def trim(img: Image.Image, pad=2) -> Image.Image:
    a = img.getchannel('A')
    bbox = a.point(lambda v: 255 if v > 12 else 0).getbbox()
    if not bbox:
        return img
    l, t, r, b = bbox
    l = max(0, l - pad); t = max(0, t - pad); r = min(img.width, r + pad); b = min(img.height, b + pad)
    return img.crop((l, t, r, b))


def resize_to(img: Image.Image, h=None, w=None) -> Image.Image:
    if h and img.height != h:
        nw = max(1, round(img.width * h / img.height))
        img = img.resize((nw, h), Image.LANCZOS)
    elif w and img.width != w:
        nh = max(1, round(img.height * w / img.width))
        img = img.resize((w, nh), Image.LANCZOS)
    return img


def process_sprites():
    total = 0
    for name, spec in SPEC.items():
        src = RAW / f'{name}.png'
        if not src.exists():
            print('MISSING', name); continue
        img = Image.open(src)
        out = key_white_bg(img)
        out = trim(out)
        out = resize_to(out, h=spec.get('h'), w=spec.get('w'))
        dst = OUT / f'{name}.webp'
        out.save(dst, 'WEBP', quality=spec['q'], method=6)
        sz = dst.stat().st_size; total += sz
        print(f'{name:14s} {out.width}x{out.height}  {sz/1024:6.1f}KB')
    print(f'sprites total {total/1024:.1f}KB')


def process_ground():
    img = Image.open(RAW / 'ground_tile.png').convert('RGB')
    img = img.resize((448, 448), Image.LANCZOS)
    w, h = img.size
    tile = Image.new('RGB', (w * 2, h * 2))
    tile.paste(img, (0, 0))
    tile.paste(img.transpose(Image.FLIP_LEFT_RIGHT), (w, 0))
    tile.paste(img.transpose(Image.FLIP_TOP_BOTTOM), (0, h))
    tile.paste(img.transpose(Image.FLIP_LEFT_RIGHT).transpose(Image.FLIP_TOP_BOTTOM), (w, h))
    dst = OUT / 'ground_tile.webp'
    tile.save(dst, 'WEBP', quality=72, method=6)
    print(f'ground_tile    896x896 {dst.stat().st_size/1024:6.1f}KB')


def process_covers():
    total = 0
    for slug in COVER_SLUGS:
        src = HUB_MEDIA / f'{slug}-wide.webp'
        if not src.exists():
            print('MISSING cover', slug); continue
        img = Image.open(src).convert('RGB')
        w, h = img.size
        nw = 640
        img = img.resize((nw, round(h * nw / w)), Image.LANCZOS)
        dst = COVERS / f'{slug}-wide.webp'
        img.save(dst, 'WEBP', quality=68, method=6)
        sz = dst.stat().st_size; total += sz
        print(f'cover {slug:16s} {img.width}x{img.height} {sz/1024:6.1f}KB')
    print(f'covers total {total/1024:.1f}KB')


def process_ufo_cover():
    """ufo-feast는 가로 커버가 SVG(내부 base64 webp)라서 추출해 재인코딩한다."""
    import re, base64, io
    src = HUB_MEDIA / 'ufo-feast-wide.svg'
    if not src.exists():
        print('MISSING ufo svg'); return
    s = src.read_text()
    m = re.search(r'data:image/(\w+);base64,([A-Za-z0-9+/=]+)', s)
    data = base64.b64decode(m.group(2))
    img = Image.open(io.BytesIO(data)).convert('RGB')
    w, h = img.size
    img = img.resize((640, round(h * 640 / w)), Image.LANCZOS)
    dst = COVERS / 'ufo-feast-wide.webp'
    img.save(dst, 'WEBP', quality=68, method=6)
    print(f'cover ufo-feast(extract) {img.width}x{img.height} {dst.stat().st_size/1024:6.1f}KB')


if __name__ == '__main__':
    process_sprites()
    process_ground()
    process_covers()
    process_ufo_cover()
