#!/usr/bin/env python3
"""DD 게임즈 v2.0 방사형 도시 아트 자산 후처리 (2027-01-02 J1)
입력: work/dd-games-city/art_raw/*.png  (images CLI 생성, 흰 배경 1024²)
출력: work/dd-games/assets/city/*.webp  (알파 WebP 스프라이트 + 포스터 썸네일 + 사인포스트 메타)

- key_white_bg: 가장자리에서 연결된 흰 배경만 제거(내부 흰색 보존). process_art.py 승계.
- signpost_tall.png: 회색 게시판 영역을 투명 구멍으로 뚫어(포스터를 뒤에 그린다) 저장하고,
  트림 후 정규화 좌표(게시판 사각형·깃발 영역)를 signpost-meta.json 으로 기록.
- 포스터: 댕동 허브 games/media/<slug>.webp (480²) 가운데를 2:3 세로 크롭 → 128×192(s)·256×384(l).
"""
import json
from collections import deque
from pathlib import Path
from PIL import Image, ImageFilter

ROOT = Path('/workspace')
RAW = ROOT / 'work/dd-games-city/art_raw'
OUT = ROOT / 'work/dd-games/assets/city'
POSTERS = OUT / 'posters'
HUB_MEDIA = ROOT / 'work/mhsssshin.github.io/games/media'
OUT.mkdir(parents=True, exist_ok=True)
POSTERS.mkdir(parents=True, exist_ok=True)

# 이름: (원본 파일, 목표 높이 px, webp 품질)
SPEC = {
    'relay_pavilion':      ('relay_pavilion.png', 520, 80),
    'tree_cherry':         ('tree_cherry.png', 300, 76),
    'tree_pine':           ('tree_pine.png', 300, 76),
    'gate_castle':         ('gate_castle.png', 320, 78),
    'landmark_action':     ('landmark_action.png', 320, 78),
    'landmark_arcade':     ('landmark_arcade.png', 380, 78),
    'landmark_puzzle':     ('landmark_puzzle.png', 320, 78),
    'landmark_strategy':   ('landmark_strategy.png', 320, 78),
    'landmark_casual':     ('landmark_casual.png', 320, 78),
    'landmark_simulation': ('landmark_simulation.png', 340, 78),
    'hanok_house_a':       ('hanok_house_a.png', 240, 76),
    'hanok_house_b':       ('hanok_house_b.png', 240, 76),
    'hanok_house_c':       ('hanok_house_c.png', 240, 76),
}

SLUGS = ['hotel-midnight', 'haulerang', 'ball-forge', 'ufo-feast',
         'marbleworks', 'chroma-frontier', 'inkwarden', 'aegis-core']


def key_white_bg(img: Image.Image, thresh=232, sat=18) -> Image.Image:
    rgb = img.convert('RGB')
    w, h = rgb.size
    px = rgb.load()
    white = bytearray(w * h)
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            mn = min(r, g, b)
            mx = max(r, g, b)
            if mn >= thresh and (mx - mn) <= sat:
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
    bgp = bg
    for y in range(h):
        row = y * w
        for x in range(w):
            if bgp[row + x]:
                ap[x, y] = 0
    alpha = alpha.filter(ImageFilter.GaussianBlur(0.8))
    out = rgb.convert('RGBA')
    out.putalpha(alpha)
    return out


def trim(img: Image.Image, pad=2):
    a = img.getchannel('A')
    bbox = a.point(lambda v: 255 if v > 12 else 0).getbbox()
    if not bbox:
        return img, (0, 0, img.width, img.height)
    l, t, r, b = bbox
    l = max(0, l - pad); t = max(0, t - pad); r = min(img.width, r + pad); b = min(img.height, b + pad)
    return img.crop((l, t, r, b)), (l, t, r, b)


def resize_h(img: Image.Image, h: int) -> Image.Image:
    if img.height == h:
        return img
    nw = max(1, round(img.width * h / img.height))
    return img.resize((nw, h), Image.LANCZOS)


def process_sprites():
    total = 0
    for name, (fn, h, q) in SPEC.items():
        src = RAW / fn
        if not src.exists():
            print('MISSING', fn); continue
        img = Image.open(src)
        out = key_white_bg(img)
        out, _ = trim(out)
        out = resize_h(out, h)
        dst = OUT / f'{name}.webp'
        out.save(dst, 'WEBP', quality=q, method=6)
        sz = dst.stat().st_size; total += sz
        print(f'{name:22s} {out.width}x{out.height}  {sz/1024:6.1f}KB')
    print(f'sprites total {total/1024:.1f}KB')


def process_signpost():
    """signpost_tall.png → 게시판 창 투명 + 메타(정규화 사각형). 런타임에 포스터를 뒤에 깔고 프레임을 덮는다."""
    src = RAW / 'signpost_tall.png'
    img = Image.open(src).convert('RGB')
    w, h = img.size
    px = img.load()
    # 1) 회색 게시판 영역 찾기 (가장 큰 저채도 회색 덩어리)
    gray = bytearray(w * h)
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            mn = min(r, g, b); mx = max(r, g, b)
            if (mx - mn) < 10 and 145 < mn and mx < 185:
                gray[y * w + x] = 1
    seen = bytearray(w * h)
    best = (0, 0, 0, 0, 0)
    for y0 in range(300, h - 200, 6):
        for x0 in range(200, w - 200, 6):
            if gray[y0 * w + x0] and not seen[y0 * w + x0]:
                dq = deque([(x0, y0)]); seen[y0 * w + x0] = 1
                n = 0; x1 = x2 = x0; y1 = y2 = y0
                while dq:
                    x, y = dq.popleft(); n += 1
                    if x < x1: x1 = x
                    if x > x2: x2 = x
                    if y < y1: y1 = y
                    if y > y2: y2 = y
                    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        ny, nx = y + dy, x + dx
                        if 0 <= ny < h and 0 <= nx < w:
                            i = ny * w + nx
                            if gray[i] and not seen[i]:
                                seen[i] = 1; dq.append((nx, ny))
                if n > best[0]:
                    best = (n, x1, y1, x2, y2)
    n, bx1, by1, bx2, by2 = best
    print('gray board', bx1, by1, bx2, by2, 'n', n)

    def mat(x, y):
        r, g, b = px[x, y]
        mn = min(r, g, b); mx = max(r, g, b)
        return mn > 112 and (mx - mn) < 30

    # 2) 게시판 창(회색판 + 회색 여백 테두리)을 바깥으로 확장해 정밀 사각형 찾기 — 목재 테두리에서 멈춘다
    cx = (bx1 + bx2) // 2; cy = (by1 + by2) // 2
    ex1, ex2, ey1, ey2 = bx1, bx2, by1, by2
    while mat(ex1 - 1, cy): ex1 -= 1
    while mat(ex2 + 1, cy): ex2 += 1
    while mat(cx, ey1 - 1): ey1 -= 1
    while mat(cx, ey2 + 1): ey2 += 1
    # 회색판 바깥의 흰 여백 테두리도 창에 포함(목재 테두리에서 멈춤)
    def whiteness(x, y):
        r, g, b = px[x, y]
        mn = min(r, g, b); mx = max(r, g, b)
        return mn > 228 and (mx - mn) < 20
    while whiteness(ex1 - 1, cy): ex1 -= 1
    while whiteness(ex2 + 1, cy): ex2 += 1
    while whiteness(cx, ey1 - 1): ey1 -= 1
    while whiteness(cx, ey2 + 1): ey2 += 1
    print('window', ex1, ey1, ex2, ey2)

    # 3) 흰 배경 제거(사인포스트는 그림자까지 지우도록 조금 더 공격적으로)
    out = key_white_bg(img, thresh=224, sat=22)
    apx = out.load()
    # 4) 게시판 창 완전 투명(창 안쪽 1px 은 남겨 목재 테두리에 닿지 않게)
    for y in range(ey1 + 1, ey2):
        for x in range(ex1 + 1, ex2):
            r, g, b, a = apx[x, y]
            apx[x, y] = (r, g, b, 0)
    # 5) 트림
    out, (tx1, ty1, tx2, ty2) = trim(out)
    tw, th = out.size
    dst = OUT / 'signpost_frame.webp'
    out = resize_h(out, 384)
    out.save(dst, 'WEBP', quality=82, method=6)
    print(f'signpost_frame {out.width}x{out.height} {dst.stat().st_size/1024:6.1f}KB  trimmed={tw}x{th} ({tx1},{ty1})-({tx2},{ty2})')
    meta = {
        'trimW': tw, 'trimH': th,
        'fileW': out.width, 'fileH': out.height,
        'board': {
            'x': round((ex1 - tx1) / tw, 5), 'y': round((ey1 - ty1) / th, 5),
            'w': round((ex2 - ex1) / tw, 5), 'h': round((ey2 - ey1) / th, 5),
        },
        # 깃발(런타임에 섹터 색 페넌트를 덧그릴 영역) — 원본 상단 비백색 실측
        'flag': {'x': round((427 - tx1) / tw, 5), 'y': round((70 - ty1) / th, 5),
                 'w': round((505 - 427) / tw, 5), 'h': round((135 - 70) / th, 5)},
    }
    (ROOT / 'work/dd-games-city/signpost-meta.json').write_text(json.dumps(meta, indent=1))
    print('meta', json.dumps(meta))


def process_posters():
    total = 0
    for slug in SLUGS:
        src = HUB_MEDIA / f'{slug}.webp'
        if not src.exists():
            alt = ROOT / f'work/dd-games/assets/covers/{slug}-wide.webp'
            if alt.exists():
                src = alt
            else:
                print('MISSING poster', slug); continue
        img = Image.open(src).convert('RGB')
        w, h = img.size
        # 2:3 세로 중앙 크롭
        cw = round(min(w, h * 2 / 3)); ch = round(cw * 3 / 2)
        l = (w - cw) // 2; t = (h - ch) // 2
        crop = img.crop((l, t, l + cw, t + ch))
        for suffix, size, q in (('s', (128, 192), 72), ('l', (256, 384), 74)):
            im2 = crop.resize(size, Image.LANCZOS)
            dst = POSTERS / f'{slug}-{suffix}.webp'
            im2.save(dst, 'WEBP', quality=q, method=6)
            sz = dst.stat().st_size; total += sz
            print(f'poster {slug:16s}-{suffix} {im2.width}x{im2.height} {sz/1024:5.1f}KB')
    print(f'posters total {total/1024:.1f}KB')


if __name__ == '__main__':
    process_sprites()
    process_signpost()
    process_posters()
