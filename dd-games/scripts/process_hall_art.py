#!/usr/bin/env python3
"""DD 게임즈 C안 — 정면 2D 횡스크롤 복도 아트 후처리 (2027-01-02)

입력: work/dd-games-hall/art_raw/*.png  (images CLI 생성, 흰 배경)
출력: work/dd-games/assets/hall/*.webp   (알파 WebP 스프라이트 + 타일 텍스처)
      work/dd-games/assets/hall/posters/ (기존 포스터 128×192·256×384 이관)
      work/dd-games-hall/art-meta.json   (정규화 사각형: 스크린·마퀴 등)
"""
import json
import shutil
from collections import deque
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path('/workspace')
RAW = ROOT / 'work/dd-games-hall/art_raw'
OUT = ROOT / 'work/dd-games/assets/hall'
POSTERS = OUT / 'posters'
OLD_POSTERS = ROOT / 'work/dd-games/assets/hall/posters'  # 기존 포스터(128×192·256×384)는 이미 이관됨
OUT.mkdir(parents=True, exist_ok=True)
POSTERS.mkdir(parents=True, exist_ok=True)


def key_white_bg(img: Image.Image, thresh=236, sat=18) -> Image.Image:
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
    for y in range(h):
        row = y * w
        for x in range(w):
            if bg[row + x]:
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


# name: (원본 파일, 목표 높이 px, webp 품질, is_sprite)
SPEC = {
    'cabinet_shell':  ('cabinet_shell.png', 640, 80, True),
    'lobby_counter':  ('lobby_counter.png', 440, 80, True),
    'relay_pc':       ('relay_pc.png', 480, 80, True),
    'elevator_doors': ('elevator_doors.png', 580, 80, True),
    'arch_sign':      ('arch_sign.png', 260, 80, True),
    'wall_tile':      ('wall_tile.png', 648, 66, False),
    'ceiling_tile':   ('ceiling_tile.png', 384, 68, False),
    'floor_tile':     ('floor_tile.png', 384, 70, False),
}


def process_sprites():
    meta = {}
    total = 0
    for name, (fn, h, q, sprite) in SPEC.items():
        src = RAW / fn
        if not src.exists():
            print('MISSING', fn)
            continue
        img = Image.open(src)
        if sprite:
            out = key_white_bg(img)
            out, _ = trim(out)
        else:
            out = img.convert('RGB')
        out = resize_h(out, h)
        dst = OUT / f'{name}.webp'
        out.save(dst, 'WEBP', quality=q, method=6)
        sz = dst.stat().st_size
        total += sz
        meta[name] = {'w': out.width, 'h': out.height, 'aspect': round(out.width / out.height, 4)}
        print(f'{name:16s} {out.width}x{out.height}  {sz/1024:6.1f}KB')
    print(f'sprites total {total/1024:.1f}KB')
    return meta


def measure():
    """원본 PNG(트림 전)에서 정규화 사각형을 실측해 art-meta.json 에 기록."""
    import numpy as np
    m = {}

    # cabinet: 화면(짙은 남색)·마퀴(크림)
    a = np.array(Image.open(RAW / 'cabinet_shell.png').convert('RGB')).astype(int)
    nw = a.min(axis=2) < 238
    ys, xs = np.where(nw)
    x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())
    w, h = x1 - x0 + 1, y1 - y0 + 1
    r, g, b = a[:, :, 0], a[:, :, 1], a[:, :, 2]
    navy = (b > r + 8) & (b < 110) & (r < 60)
    sy = np.where(navy.sum(axis=1) > 50)[0]
    sx = np.where(navy.sum(axis=0) > 50)[0]
    cream = (r > 238) & (g > 218) & (b > 170) & (b < 235) & (r - b > 18)
    cy = np.where(cream[:260].sum(axis=1) > 80)[0]
    cb = cream[cy.min():cy.max() + 1]
    cx = np.where(cb.sum(axis=0) > 30)[0]
    cx = cx[(cx > x0) & (cx < x1)]

    def n(ax0, ay0, ax1, ay1):
        return {'x': round((ax0 - x0) / w, 4), 'y': round((ay0 - y0) / h, 4),
                'w': round((ax1 - ax0 + 1) / w, 4), 'h': round((ay1 - ay0 + 1) / h, 4)}
    m['cabinet'] = {
        'trimW': w, 'trimH': h, 'aspect': round(w / h, 4),
        'screen': n(int(sx.min()), int(sy.min()), int(sx.max()), int(sy.max())),
        'marquee': n(int(cx.min()), int(cy.min()), int(cx.max()), int(cy.max())),
    }

    # relay pc: CRT 화면
    a = np.array(Image.open(RAW / 'relay_pc.png').convert('RGB')).astype(int)
    nw = a.min(axis=2) < 238
    ys, xs = np.where(nw)
    x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())
    w, h = x1 - x0 + 1, y1 - y0 + 1
    r, g, b = a[:, :, 0], a[:, :, 1], a[:, :, 2]
    navy = (b > r + 8) & (b < 140) & (r < 80) & (a.mean(axis=2) < 120)
    sy = np.where(navy.sum(axis=1) > 40)[0]
    sx = np.where(navy.sum(axis=0) > 40)[0]
    m['relay_pc'] = {'trimW': w, 'trimH': h, 'aspect': round(w / h, 4),
                     'screen': n(int(sx.min()), int(sy.min()), int(sx.max()), int(sy.max()))}

    # elevator: 표시창(상단 크림)
    a = np.array(Image.open(RAW / 'elevator_doors.png').convert('RGB')).astype(int)
    nw = a.min(axis=2) < 238
    ys, xs = np.where(nw)
    x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())
    w, h = x1 - x0 + 1, y1 - y0 + 1
    r, g, b = a[:, :, 0], a[:, :, 1], a[:, :, 2]
    cream = (r > 230) & (g > 215) & (b > 175) & (b < 240) & (r - b > 8)
    top = cream[:320]
    sy = np.where(top.sum(axis=1) > 30)[0]
    band = top[sy.min():sy.max() + 1]
    sx = np.where(band.sum(axis=0) > 10)[0]
    m['elevator'] = {'trimW': w, 'trimH': h, 'aspect': round(w / h, 4),
                     'display': n(int(sx.min()), int(sy.min()), int(sx.max()), int(sy.max()))}

    # arch: 가운데 크림 텍스트 영역
    a = np.array(Image.open(RAW / 'arch_sign.png').convert('RGB')).astype(int)
    nw = a.min(axis=2) < 238
    ys, xs = np.where(nw)
    x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())
    w, h = x1 - x0 + 1, y1 - y0 + 1
    r, g, b = a[:, :, 0], a[:, :, 1], a[:, :, 2]
    cream = (r > 238) & (g > 225) & (b > 185) & (b < 240)
    yy, xx = np.mgrid[0:a.shape[0], 0:a.shape[1]]
    mm = cream & (xx > x0 + w * 0.22) & (xx < x1 - w * 0.22) & (yy > y0 + h * 0.12) & (yy < y1 - h * 0.12)
    sy, sx = np.where(mm)
    m['arch'] = {'trimW': w, 'trimH': h, 'aspect': round(w / h, 4),
                 'text': n(int(sx.min()), int(sy.min()), int(sx.max()), int(sy.max()))}

    # counter
    a = np.array(Image.open(RAW / 'lobby_counter.png').convert('RGB')).astype(int)
    nw = a.min(axis=2) < 238
    ys, xs = np.where(nw)
    w, h = int(xs.max()) - int(xs.min()) + 1, int(ys.max()) - int(ys.min()) + 1
    m['counter'] = {'trimW': w, 'trimH': h, 'aspect': round(w / h, 4)}

    (ROOT / 'work/dd-games-hall/art-meta.json').write_text(json.dumps(m, indent=1))
    print(json.dumps(m, indent=1))


def copy_posters():
    # 포스터가 assets/city/posters 에서 이관돼 있으면 유지(같은 경로면 건너뜀)
    src_dir = ROOT / 'work/dd-games/assets/city/posters'
    if not src_dir.exists():
        print('posters already in assets/hall/posters:', len(list(POSTERS.glob('*.webp'))))
        return
    n = 0
    for p in sorted(src_dir.glob('*.webp')):
        shutil.copy2(p, POSTERS / p.name)
        n += 1
    print('posters copied', n)


if __name__ == '__main__':
    process_sprites()
    measure()
    copy_posters()
