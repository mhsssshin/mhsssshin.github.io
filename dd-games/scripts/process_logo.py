#!/usr/bin/env python3
"""DD 게임즈 공식 로고 B안 최종 — 딥네이비 라운드 배지 + 뱅갈고양이 2마리 자산 추출 (2027-01-02 J1)
입력: work/dd-games-logo/logo-b-bengal-navy.png (1024², 크림 배경 #FFF8EE)
배지(고양이 포함 최대 연결 성분)만 떼어 투명 배지 마크·파비콘·앱아이콘·OG를 만든다.
출력: work/dd-games/assets/logo/
  dd-logo-mark.webp   배지(고양이 2마리)만 투명 배경 — 헤더 브랜드 마크
  favicon-16.png / favicon-32.png  투명 배지
  apple-touch-icon.png (180×180, 크림 배경)  icon-512.png (512×512, 크림 배경)
  og-logo.png (1200×630, 크림 배경 위 중앙 배치)
"""
from collections import deque
from pathlib import Path
from PIL import Image, ImageFilter

ROOT = Path('/workspace')
SRC = ROOT / 'work/dd-games-logo/logo-b-bengal-navy.png'
OUT = ROOT / 'work/dd-games/assets/logo'
OUT.mkdir(parents=True, exist_ok=True)

CREAM = (255, 248, 238)


def main():
    im = Image.open(SRC).convert('RGB')
    w, h = im.size
    px = im.load()
    # 1) 크림 배경 판별 + 배지(최대 연결 성분) 분리 — 아래 워드마크("DD GAMES")는 제외
    def is_bg(r, g, b):
        return r > 205 and g > 190 and b > 170 and (r - g) < 34 and (r - b) < 52

    nonbg = bytearray(w * h)
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            if not is_bg(r, g, b):
                nonbg[y * w + x] = 1
    seen = bytearray(w * h)
    sd = w // 2; sy = int(h * 0.40)  # 배지 한가운데(네이비)에서 시작
    while not nonbg[sy * w + sd]:
        sy += 1
    dq = deque([(sd, sy)]); seen[sy * w + sd] = 1
    x1 = x2 = sd; y1 = y2 = sy; cnt = 0
    while dq:
        x, y = dq.popleft(); cnt += 1
        if x < x1: x1 = x
        if x > x2: x2 = x
        if y < y1: y1 = y
        if y > y2: y2 = y
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= nx < w and 0 <= ny < h:
                i = ny * w + nx
                if nonbg[i] and not seen[i]:
                    seen[i] = 1; dq.append((nx, ny))
    print('badge component', x1, y1, x2, y2, 'px', cnt)
    pad = 3
    x1 = max(0, x1 - pad); y1 = max(0, y1 - pad); x2 = min(w - 1, x2 + pad); y2 = min(h - 1, y2 + pad)
    bw = x2 - x1 + 1; bh = y2 - y1 + 1
    # 2) 배지 성분만 알파 255, 나머지 투명(+경계 페더)
    alpha = Image.new('L', (w, h), 0)
    ap = alpha.load()
    for y in range(y1, y2 + 1):
        row = y * w
        for x in range(x1, x2 + 1):
            if seen[row + x]:
                ap[x, y] = 255
    # 배지 안쪽(성분 내부)의 밝은 크림(고양이 턱·배)은 이미 nonbg 로 포함됨
    alpha = alpha.crop((x1, y1, x1 + bw, y1 + bh)).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(0.7))
    badge = im.crop((x1, y1, x1 + bw, y1 + bh)).convert('RGBA')
    badge.putalpha(alpha)
    side = max(bw, bh)
    sq = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    sq.paste(badge, ((side - bw) // 2, (side - bh) // 2))

    # 3) dd-logo-mark.webp (256)
    mark = sq.resize((256, 256), Image.LANCZOS)
    mark.save(OUT / 'dd-logo-mark.webp', 'WEBP', quality=90, method=6)
    # 4) 파비콘(투명)
    for sz in (16, 32):
        sq.resize((sz, sz), Image.LANCZOS).save(OUT / f'favicon-{sz}.png', 'PNG', optimize=True)

    # 5) 크림 배경 아이콘
    def on_cream(size, fill=0.80):
        canvas = Image.new('RGB', (size, size), CREAM)
        b = sq.resize((int(size * fill), int(size * fill)), Image.LANCZOS)
        canvas.paste(b, ((size - b.width) // 2, (size - b.height) // 2), b)
        return canvas
    on_cream(180).save(OUT / 'apple-touch-icon.png', 'PNG', optimize=True)
    on_cream(512, 0.78).save(OUT / 'icon-512.png', 'PNG', optimize=True)

    # 6) og-logo.png 1200×630 — 원본 로고(1024²)를 높이 590으로 중앙 배치(배경은 원본 크림과 동일)
    og = Image.new('RGB', (1200, 630), CREAM)
    full = im.resize((590, 590), Image.LANCZOS)
    og.paste(full, ((1200 - 590) // 2, (630 - 590) // 2))
    og.save(OUT / 'og-logo.png', 'PNG', optimize=True)

    for f in sorted(OUT.iterdir()):
        print(f.name, Image.open(f).size, round(f.stat().st_size / 1024, 1), 'KB')


if __name__ == '__main__':
    main()
