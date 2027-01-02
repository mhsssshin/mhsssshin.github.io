#!/usr/bin/env python3
"""DD 게임즈 C안 — 손그림 치비 캐릭터 스프라이트 후처리 (2027-01-02)

입력: work/dd-games-hall/chars_raw/*.png  (images CLI 생성, 흰 배경 864×1152)
출력: work/dd-games/assets/hall/chars/*.webp (알파 WebP, 공통 캔버스 224×380 = 2× 해상도)
      work/dd-games-hall/chars-meta.json
- 2× 해상도(2027-01-02 비례 확대): 로컬 표시 높이는 최대 ~210 CSS px(모바일 DPR2 = 420 device px)라
  기존 190px 캔버스는 2배 업스케일로 뭉갰다 → 원본 864×1152에서 2배 크기(380px)로 다시 굽는다
- 흰 배경: 가장자리 연결 플러드필 키잉 + 알파 페더/커브(흰 테두리 제거)
- 정규화: 세트의 '정면' 스프라이트 bbox 높이를 184px로 맞추고 같은 배율을 세트 전체 프레임에 적용
- 정렬: 가로 bbox 중심 → 캔버스 중앙, 세로 bbox 하단(발) → 캔버스 하단 3px 위 (baseline 통일)
- 세트: player(정면·걷기4·뒷모습) / NPC sailor·pink·blue·tee(흰 티 남학생)
"""
import json
import math
from collections import deque
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path('/workspace')
RAW = ROOT / 'work/dd-games-hall/chars_raw'
OUT = ROOT / 'work/dd-games/assets/hall/chars'
OUT.mkdir(parents=True, exist_ok=True)

CW, CH = 224, 380          # 공통 캔버스 (구 112×190의 2×)
TARGET_H = 368             # 정면 스프라이트 bbox 높이(px) (구 184의 2×)
BOTTOM_PAD = 6
Q = 78

# 세트: (정면, [걷기...], 뒷모습 or None)
SETS = {
    'player': ('player_front', ['player_walk1', 'player_walk2', 'player_walk3', 'player_walk4'], 'player_back'),
    'sailor': ('sailor_front', ['sailor_walk1', 'sailor_walk2', 'sailor_walk3', 'sailor_walk4'], None),
    'pink':   ('pink_front', ['pink_walk1', 'pink_walk2', 'pink_walk3', 'pink_walk4'], None),
    'blue':   ('blue_front', ['blue_walk1', 'blue_walk2', 'blue_walk3', 'blue_walk4'], 'blue_back'),
    'tee':    ('tee_front', ['tee_walk1', 'tee_walk2', 'tee_walk3', 'tee_walk4'], None),
}
# 색 변환 파생 세트(미사용 — 크레딧 복구 후 tee 실생성으로 대체)
DERIVED = {}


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
    # 알파 페더 + 커브: 흰 배경 쪽으로 번진 반투명 흰 테두리 제거
    blur = alpha.filter(ImageFilter.GaussianBlur(0.9))
    bp = blur.load()
    for y in range(h):
        for x in range(w):
            a = bp[x, y]
            # 0..255 → 70 미만은 0, 190 이상은 255로 스트레치
            v = int(max(0, min(255, (a - 70) * 255 / (190 - 70))))
            bp[x, y] = v
    out = rgb.convert('RGBA')
    out.putalpha(blur)
    return out


def bbox_alpha(img: Image.Image, thr=14):
    a = img.getchannel('A')
    b = a.point(lambda v: 255 if v > thr else 0).getbbox()
    return b


def trim(img: Image.Image):
    b = bbox_alpha(img)
    if not b:
        return img, (0, 0, 1, 1)
    return img.crop(b), b


def resize_premul(img: Image.Image, k: float) -> Image.Image:
    """RGBA 프리멀티플라이드 리사이즈(검은/흰 테두리 방지)."""
    w, h = img.size
    nw, nh = max(1, round(w * k)), max(1, round(h * k))
    r, g, b, a = img.split()
    a_f = a.point(lambda v: v / 255.0)
    # multiply channels by alpha (float via point on 0..255 ints using 16-bit is messy) → use PIL band ops
    from PIL import ImageChops
    pr = ImageChops.multiply(r, a)
    pg = ImageChops.multiply(g, a)
    pb = ImageChops.multiply(b, a)
    pr = pr.resize((nw, nh), Image.LANCZOS)
    pg = pg.resize((nw, nh), Image.LANCZOS)
    pb = pb.resize((nw, nh), Image.LANCZOS)
    na = a.resize((nw, nh), Image.LANCZOS)
    # unpremultiply
    out = Image.merge('RGBA', (pr, pg, pb, na))
    op = out.load()
    nap = na.load()
    for y in range(nh):
        for x in range(nw):
            al = nap[x, y]
            if al == 0:
                op[x, y] = (0, 0, 0, 0)
            elif al < 255:
                rr, gg, bb, _ = op[x, y]
                f = 255.0 / al
                op[x, y] = (min(255, int(rr * f)), min(255, int(gg * f)), min(255, int(bb * f)), al)
    return out


def place(cut: Image.Image, k: float) -> Image.Image:
    """bbox 크롭본을 공통 캔버스에 중심 정렬 + 바닥(발) 기준으로 배치."""
    rs = resize_premul(cut, k)
    canvas = Image.new('RGBA', (CW, CH), (0, 0, 0, 0))
    x = round((CW - rs.width) / 2)
    y = CH - BOTTOM_PAD - rs.height
    canvas.alpha_composite(rs, (max(0, x), max(0, y)))
    return canvas


def recolor_hue(img: Image.Image, target_h_deg: float, sat_boost=2.3, sat_floor=0.58, sat_max=0.72,
                hue_lo=170, hue_hi=235, sat_min=0.14) -> Image.Image:
    """하늘색 계열(후드) 픽셀만 지정 색조로 회전 + 채도 보정(회색빛 방지). 명도는 유지."""
    import colorsys
    rgb = img.convert('RGB')
    px = rgb.load()
    w, h = rgb.size
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            hh, ss, vv = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)
            deg = hh * 360.0
            if hue_lo <= deg <= hue_hi and ss >= sat_min and vv >= 0.12:
                # 부드러운 경계: 채도가 경계에 가까우면 블렌드
                wgt = min(1.0, (ss - sat_min) / 0.10)
                nh = (target_h_deg + (deg - hue_lo) * 0.08) / 360.0 % 1.0
                ns = min(sat_max, max(sat_floor, ss * sat_boost))
                nr, ng, nb = colorsys.hsv_to_rgb(nh, ns, min(1.0, vv * 1.02))
                px[x, y] = (
                    round((r * (1 - wgt) + nr * 255 * wgt)),
                    round((g * (1 - wgt) + ng * 255 * wgt)),
                    round((b * (1 - wgt) + nb * 255 * wgt)),
                )
    return rgb


def process_raw(name: str, recolor=None) -> Image.Image:
    img = Image.open(RAW / f'{name}.png')
    if recolor is not None:
        img = recolor_hue(img, recolor)
    keyed = key_white_bg(img)
    cut, bb = trim(keyed)
    return cut


def main():
    for stale in list(OUT.glob('orange_*.webp')):
        stale.unlink()
    meta = {'canvas': {'w': CW, 'h': CH}, 'targetH': TARGET_H, 'bottomPad': BOTTOM_PAD, 'sets': {}}
    total = 0
    all_out = {}

    def build_set(key: str, front: str, walks, back, recolor=None):
        nonlocal total
        front_cut = process_raw(front, recolor)
        k = TARGET_H / front_cut.height
        frames = {'front': place(front_cut, k)}
        for i, wn in enumerate(walks, 1):
            frames[f'walk{i}'] = place(process_raw(wn, recolor), k)
        if back:
            frames['back'] = place(process_raw(back, recolor), k)
        for fn, im in frames.items():
            dst = OUT / f'{key}_{fn}.webp'
            im.save(dst, 'WEBP', quality=Q, method=6)
            sz = dst.stat().st_size
            total += sz
            print(f'{key}_{fn:5s} {im.width}x{im.height} {sz/1024:5.1f}KB')
        meta['sets'][key] = {'front': f'{key}_front.webp',
                             'walk': [f'{key}_walk{i}.webp' for i in range(1, len(walks) + 1)],
                             'back': f'{key}_back.webp' if back else None,
                             'recolor': recolor}
        all_out[key] = frames

    for key, (front, walks, back) in SETS.items():
        build_set(key, front, walks, back)
        for dkey, (src, target_h) in DERIVED.items():
            if src == key:
                build_set(dkey, front, walks, back, recolor=target_h)

    print(f'total {total/1024:.1f}KB, files {len(list(OUT.glob("*.webp")))}')
    (ROOT / 'work/dd-games-hall/chars-meta.json').write_text(json.dumps(meta, indent=1, ensure_ascii=False))

    # ---- 검수용 시트: 벽/바닥 색 위에 합성해 흰 테두리 확인
    bgc = (200, 148, 96)
    bgc2 = (168, 202, 190)
    keys = list(all_out.keys())
    cols = 12
    sheet = Image.new('RGB', (cols * (CW + 6) + 6, len(keys) * (CH + 6) + 6), bgc)
    for r, key in enumerate(keys):
        frames = all_out[key]
        order = ['front'] + [f'walk{i}' for i in range(1, 9) if f'walk{i}' in frames] + (['back'] if 'back' in frames else [])
        for c, fn in enumerate(order):
            if c >= cols:
                break
            tile = Image.new('RGB', (CW, CH), bgc if (r + c) % 2 == 0 else bgc2)
            tile.paste(frames[fn], (0, 0), frames[fn])
            sheet.paste(tile, (6 + c * (CW + 6), 6 + r * (CH + 6)))
    sheet.save(ROOT / 'work/dd-games-hall/shots/_chars_sheet_check.png')


if __name__ == '__main__':
    main()
