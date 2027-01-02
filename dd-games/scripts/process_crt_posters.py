#!/usr/bin/env python3
"""DD 게임즈 C안 — 오락기 CRT 화면용 게임 포스터 합성 (2027-01-02)

기존 `posters/<slug>-l.webp`(2:3 세로 크롭)는 가로 16:9 원본 커버를 가운데 크롭해
게임 타이틀 좌우가 잘렸다(`ALL FORG`, `EGIS COR`, `텔 미드나잇`).
여기서는 캐비닛 CRT 화면 비율(0.7787)에 맞춘 `<slug>-crt.webp`(280×360)를 만든다:
  - 배경: 원본 커버를 화면 가득 cover 배치 → 강한 가우시안 블러 + 어둡게(레트로 화면 필)
  - 전경: 원본 가로 커버(16:9)를 비율 유지(contain)로 가운데 배치 → 타이틀 1px도 안 잘림
  - 전체에 옅은 스캔라인 + 비네트
입력: work/dd-games/assets/covers/<slug>-wide.webp (640×360)
출력: work/dd-games/assets/hall/posters/<slug>-crt.webp
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance

ROOT = Path('/workspace')
COVERS = ROOT / 'work/dd-games/assets/covers'
POSTERS = ROOT / 'work/dd-games/assets/hall/posters'
SLUGS = ['hotel-midnight', 'haulerang', 'ball-forge', 'ufo-feast',
         'chroma-frontier', 'marbleworks', 'inkwarden', 'aegis-core']

# CRT 화면 실측 비율: CAB.aspect(0.5258) * screen.w(0.6038) / screen.h(0.4077) = 0.7787
W, H = 280, 360
Q = 82


def contain(img: Image.Image, w: int, h: int) -> Image.Image:
    sw, sh = img.size
    k = min(w / sw, h / sh)
    return img.resize((max(1, round(sw * k)), max(1, round(sh * k))), Image.LANCZOS)


def cover(img: Image.Image, w: int, h: int) -> Image.Image:
    sw, sh = img.size
    k = max(w / sw, h / sh)
    out = img.resize((max(1, round(sw * k)), max(1, round(sh * k))), Image.LANCZOS)
    l = (out.width - w) // 2
    t = (out.height - h) // 2
    return out.crop((l, t, l + w, t + h))


def compose(slug: str) -> Image.Image:
    src = Image.open(COVERS / f'{slug}-wide.webp').convert('RGB')
    # 1) 배경 블러 필: cover → blur → 어둡게
    bg = cover(src, W, H).filter(ImageFilter.GaussianBlur(16))
    bg = ImageEnhance.Brightness(bg).enhance(0.40)
    bg = ImageEnhance.Color(bg).enhance(0.80)
    # 어두운 남색 레트로 톤 살짝
    tint = Image.new('RGB', (W, H), (22, 16, 34))
    bg = Image.blend(bg, tint, 0.30)

    canvas = bg.copy()
    # 2) 전경: 16:9 원본 커버를 비율 유지(contain)로 가운데 (좌우 0크롭)
    fg = contain(src, W, 0)  # placeholder
    fg_w = W
    fg = src.resize((fg_w, round(src.height * fg_w / src.width)), Image.LANCZOS)
    fy = (H - fg.height) // 2

    # 부드러운 그림자 → 선명한 포스터
    sh = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(sh)
    d.rectangle((0, fy - 5, W - 1, fy + fg.height + 5), fill=(0, 0, 0, 170))
    sh = sh.filter(ImageFilter.GaussianBlur(7))
    canvas = Image.alpha_composite(canvas.convert('RGBA'), sh).convert('RGB')
    canvas.paste(fg, (0, fy))

    # 얇은 어두운 베젤 라인 (화면 테두리와 포스터 경계)
    d = ImageDraw.Draw(canvas)
    d.rectangle((0, fy - 1, W - 1, fy + fg.height), outline=(18, 14, 26), width=2)

    # 3) 스캔라인(3px 주기 옅게) + 비네트
    sl = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    ds = ImageDraw.Draw(sl)
    for y in range(0, H, 3):
        ds.line((0, y, W, y), fill=(8, 6, 14, 26), width=1)
    canvas = Image.alpha_composite(canvas.convert('RGBA'), sl)

    # 비네트(모서리 어둡게)
    vg = Image.new('L', (W, H), 0)
    dv = ImageDraw.Draw(vg)
    # 원형 그라디언트 대용: 큰 타원 밖을 어둡게
    import math
    px = vg.load()
    cx, cy = (W - 1) / 2, (H - 1) / 2
    maxr = math.hypot(cx, cy)
    for yy in range(H):
        for xx in range(W):
            r = math.hypot(xx - cx, yy - cy) / maxr
            a = max(0.0, (r - 0.62) / 0.38)
            px[xx, yy] = int(min(1.0, a) * 95)
    dark = Image.new('RGBA', (W, H), (10, 8, 18, 255))
    dark.putalpha(vg)
    canvas = Image.alpha_composite(canvas, dark).convert('RGB')
    return canvas


def main():
    total_in = 0
    total_out = 0
    outs = []
    for slug in SLUGS:
        out = compose(slug)
        dst = POSTERS / f'{slug}-crt.webp'
        out.save(dst, 'WEBP', quality=Q, method=6)
        old = POSTERS / f'{slug}-l.webp'
        total_out += dst.stat().st_size
        total_in += old.stat().st_size if old.exists() else 0
        outs.append(out)
        print(f'{slug:16s} {out.width}x{out.height} {dst.stat().st_size/1024:5.1f}KB (l was {old.stat().st_size/1024:5.1f}KB)')
    print(f'total crt {total_out/1024:.1f}KB (old l {total_in/1024:.1f}KB)')
    # 미리보기 시트(검수용)
    sheet = Image.new('RGB', (W * 4 + 50, H * 2 + 30), (30, 30, 30))
    for i, im in enumerate(outs):
        sheet.paste(im, (10 + (i % 4) * (W + 10), 10 + (i // 4) * (H + 10)))
    sheet.save(ROOT / 'work/dd-games-hall/shots/_crt_posters_sheet.png')


if __name__ == '__main__':
    main()
