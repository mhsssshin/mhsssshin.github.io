#!/usr/bin/env python3
"""DD 게임즈 v2.0 방사형 한옥 게임 도시 — 정적 배경 베이크 (2027-01-02 J1)
월드 [-700,700]wu → 2048×2048 WebP (2× 슈퍼샘플 → LANCZOS 다운스케일).
구성: 6색 섹터 바닥·대로·12링 산책로/도로·중앙 로터리·성벽·성문·개울·다리·연못·정원수·섹터 랜드마크.
입력 스프라이트: work/dd-games/assets/city/*.webp (process_city_art.py 산출)
"""
import math
import random
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path('/workspace')
CITY = ROOT / 'work/dd-games/assets/city'
OUT = CITY / 'city-backdrop.webp'

SS = 2               # 슈퍼샘플 배율
SIZE = 2048          # 최종 px
W = SIZE * SS        # 작업 캔버스 px (4096)
R_CITY = 700.0
EXT = 980.0           # 베이크 월드 반폭(wu) — 성벽(700)·개울(786)·바깥 정원수(915)까지 담는다
S = W / (2 * EXT)     # px per wu
CX = CY = W / 2

R_CORE = 64.0
RING_W = 52.0
MAX_RING = 12
R_IN = 26.0  # 링 반폭

SECTORS = [
    # id, center°, tint(섹터 바닥), tint2(안쪽 strip), accent
    ('action', 30, (247, 217, 207), (240, 197, 185), (228, 87, 77)),
    ('arcade', 90, (207, 236, 226), (186, 224, 211), (47, 174, 147)),
    ('puzzle', 150, (226, 219, 245), (211, 201, 238), (141, 123, 209)),
    ('strategy', 210, (213, 229, 246), (196, 218, 241), (76, 143, 217)),
    ('casual', 270, (250, 221, 229), (245, 205, 216), (242, 139, 164)),
    ('simulation', 330, (213, 234, 216), (196, 225, 201), (79, 158, 107)),
]


def pt(r, theta_deg, deg_offset=0.0):
    """극좌표(월드 wu) → 캔버스 px"""
    t = math.radians(theta_deg)
    x = r * math.sin(t)
    y = -r * math.cos(t)
    return (CX + x * S, CY + y * S)


def ring_pts(r, a0=0.0, a1=360.0, step=1.0):
    n = max(8, int(abs(a1 - a0) / step))
    out = []
    for i in range(n + 1):
        a = a0 + (a1 - a0) * i / n
        out.append(pt(r, a))
    return out


def annulus(draw, r_in, r_out, fill, a0=0.0, a1=360.0, step=1.0):
    outer = ring_pts(r_out, a0, a1, step)
    inner = ring_pts(r_in, a1, a0, step)
    draw.polygon(outer + inner, fill=fill)


def stroke_arc(draw, r, a0, a1, color, width_wu=0.6, step=1.0):
    pts = ring_pts(r, a0, a1, step)
    wpx = max(1, int(round(width_wu * S)))
    draw.line(pts, fill=color, width=wpx)


def wedge_pts(a0, a1, r0, r1, step=1.0):
    pts = [pt(r0, a0), pt(r1, a0)]
    pts += ring_pts(r1, a0, a1, step)[1:-1]
    pts += [pt(r1, a1), pt(r0, a1)]
    if r0 > 0:
        pts += ring_pts(r0, a1, a0, step)[1:-1]
    return pts


def rk(k):
    return R_CORE + (k - 0.5) * RING_W


def mix(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def load_sprite(name):
    return Image.open(CITY / f'{name}.webp').convert('RGBA')


def paste_sprite(base, spr, r, theta, width_wu, shadow=0.55, shadow_alpha=60, width_scale=1.0):
    """스프라이트를 polar(r,theta) 바닥 앵커(하단 중앙)에 붙인다."""
    tw = int(round(width_wu * S * width_scale))
    th = int(round(tw * spr.height / spr.width))
    im = spr.resize((tw, th), Image.LANCZOS)
    x, y = pt(r, theta)
    left = int(round(x - tw / 2)); top = int(round(y - th))
    if shadow > 0:
        sw = int(tw * shadow); sh = max(4, int(sw * 0.34))
        pad = int(sw * 0.5)
        sh_img = Image.new('RGBA', (sw + pad * 2, sh + pad * 2), (0, 0, 0, 0))
        sd = ImageDraw.Draw(sh_img)
        sd.ellipse((pad, pad, pad + sw, pad + sh), fill=(40, 35, 30, shadow_alpha))
        sh_img = sh_img.filter(ImageFilter.GaussianBlur(max(1.2, sw * 0.055)))
        base.alpha_composite(sh_img, (int(x - sh_img.width / 2), int(y - sh_img.height / 2 - sh * 0.1)))
    base.alpha_composite(im, (left, top))
    return (left, top, tw, th)


def draw_pond(base, cx_wu, cy_wu, rx_wu, ry_wu, rot_deg, seed):
    """연못: 유기적 외곽 + 물 그라데이션 + 하이라이트 + 연잎."""
    rnd = random.Random(seed)
    n = 46
    pts = []
    for i in range(n):
        a = 2 * math.pi * i / n
        wob = 1 + 0.10 * math.sin(3 * a + rnd.random()) + 0.06 * math.sin(5 * a + 1.3) + 0.04 * rnd.uniform(-1, 1)
        ex = rx_wu * wob * math.cos(a)
        ey = ry_wu * wob * math.sin(a)
        c, s = math.cos(math.radians(rot_deg)), math.sin(math.radians(rot_deg))
        x = cx_wu + ex * c - ey * s
        y = cy_wu + ex * s + ey * c
        pts.append((CX + x * S, CY + y * S))
    layer = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    # 바깥 흙 테두리
    d.polygon(pts, fill=(222, 206, 174, 255))
    pts2 = [((CX + (px - CX) * 0.945), (CY + (py - CY) * 0.945)) for px, py in pts]
    # 하늘빛 물
    d.polygon(pts2, fill=(150, 210, 232, 255))
    inner = [((CX + (px - CX) * 0.72), (CY + (py - CY) * 0.72)) for px, py in pts]
    d.polygon(inner, fill=(176, 226, 242, 255))
    d2 = ImageDraw.Draw(layer)
    # 물결 하이라이트
    for k in range(4):
        rx = rx_wu * S * (0.45 - k * 0.09); ry = ry_wu * S * (0.34 - k * 0.06)
        cx2 = CX + cx_wu * S - rx * 0.25 + k * 2
        cy2 = CY + cy_wu * S - ry * 0.2 + k * 3
        d2.arc((cx2 - rx, cy2 - ry, cx2 + rx, cy2 + ry), 200, 320, fill=(232, 248, 253, 220), width=int(max(1.5, 0.7 * S)))
    layer = layer.filter(ImageFilter.GaussianBlur(0.8))
    base.alpha_composite(layer)
    d3 = ImageDraw.Draw(base)
    # 연잎
    for _ in range(int(3 + rx_wu / 9)):
        a = rnd.uniform(0, 2 * math.pi); rr = rnd.uniform(0.1, 0.72)
        lx = cx_wu + rx_wu * rr * math.cos(a); ly = cy_wu + ry_wu * rr * math.sin(a)
        lr = rnd.uniform(1.6, 2.8) * S
        px, py = CX + lx * S, CY + ly * S
        d3.ellipse((px - lr, py - lr * 0.72, px + lr, py + lr * 0.72), fill=(106, 170, 118, 255), outline=(76, 136, 92, 255), width=max(1, int(0.3 * S)))
        if rnd.random() < 0.45:
            d3.ellipse((px - lr * 0.4, py - lr * 0.46, px + lr * 0.15, py + lr * 0.05), fill=(246, 190, 205, 255))


def main():
    rnd = random.Random(20270102)
    # ---------------------------------------------------------------- base
    base = Image.new('RGBA', (W, W), (228, 240, 208, 255))
    d = ImageDraw.Draw(base)

    # 바깥 들판 그라데이션 (위 밝은 연두 → 아래 살짝 짙은 연두)
    top = (233, 242, 213); bot = (212, 230, 193)
    for y in range(0, W, 8):
        t = y / W
        col = tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3)) + (255,)
        d.rectangle((0, y, W, y + 8), fill=col)
    # 들판 얼룩(부드러운 풀밭 패치)
    patch = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    pd = ImageDraw.Draw(patch)
    for _ in range(120):
        x = rnd.uniform(0, W); y = rnd.uniform(0, W); rr = rnd.uniform(60, 260)
        col = rnd.choice([(206, 228, 186), (222, 238, 200), (196, 222, 178)])
        pd.ellipse((x - rr, y - rr * 0.6, x + rr, y + rr * 0.6), fill=col + (110,))
    patch = patch.filter(ImageFilter.GaussianBlur(38))
    base.alpha_composite(patch)

    # ---------------------------------------------------------------- moat (개울)
    moat_layer = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    md = ImageDraw.Draw(moat_layer)
    for phase, (r_in, r_out, col) in enumerate(((714, 786, (156, 205, 222)), (718, 782, (191, 227, 240)), (726, 774, (210, 238, 247)))):
        outer = []
        inner = []
        for i in range(0, 361, 1):
            a = math.radians(i)
            wob = 7.5 * math.sin(3 * a + 0.6) + 4.0 * math.sin(7 * a + 1.9)
            outer.append(pt(r_out + wob, i))
            inner.append(pt(r_in + wob * 0.9, i))
        md.polygon(outer + inner[::-1], fill=col + (255,))
    # 물결 하이라이트
    for i in range(0, 360, 14):
        a0 = i + 2; a1 = i + 8
        rr = 748 + 6 * math.sin(3 * math.radians(a0))
        pts = ring_pts(rr, a0, a1, 1.0)
        md.line(pts, fill=(236, 250, 255, 230), width=int(1.6 * S))
    base.alpha_composite(moat_layer)

    # ---------------------------------------------------------------- sector ground
    for sid, center, tint, tint2, accent in SECTORS:
        a0 = center - 30; a1 = center + 30
        d.polygon(wedge_pts(a0, a1, 0, 688), fill=tint + (255,))
    # 중앙 쪽 밝게(방사형 화이트 글로우)
    glow = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((CX - 690 * S, CY - 690 * S, CX + 690 * S, CY + 690 * S), fill=(255, 250, 236, 70))
    glow = glow.filter(ImageFilter.GaussianBlur(120))
    # 도시 원 밖으로 새지 않게 마스크
    mask = Image.new('L', (W, W), 0)
    ImageDraw.Draw(mask).ellipse((CX - 688 * S, CY - 688 * S, CX + 688 * S, CY + 688 * S), fill=255)
    base.paste(glow, (0, 0), Image.composite(glow.getchannel('A'), Image.new('L', (W, W), 0), mask))

    # 섹터 바닥 얼룩 + 문양
    tex = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    td = ImageDraw.Draw(tex)
    for sid, center, tint, tint2, accent in SECTORS:
        for _ in range(90):
            r = rnd.uniform(110, 675); a = center + rnd.uniform(-25, 25)
            x, y = pt(r, a); rr = rnd.uniform(6, 22) * S
            c = (255, 255, 255) if rnd.random() < 0.5 else accent
            td.ellipse((x - rr, y - rr * 0.62, x + rr, y + rr * 0.62), fill=c + (26 if c == (255, 255, 255) else 16,))
    tex = tex.filter(ImageFilter.GaussianBlur(6))
    cmask = Image.new('L', (W, W), 0)
    ImageDraw.Draw(cmask).ellipse((CX - 685 * S, CY - 685 * S, CX + 685 * S, CY + 685 * S), fill=255)
    base.paste(tex, (0, 0), Image.composite(tex.getchannel('A'), Image.new('L', (W, W), 0), cmask))

    d = ImageDraw.Draw(base)
    # 섹터별 바닥 모티프(은은한 패턴)
    for sid, center, tint, tint2, accent in SECTORS:
        acc = accent
        for k in range(3, 12):
            for j in range(-2, 3):
                th = center + j * 9.5
                rr = rk(k) - 21
                x, y = pt(rr, th)
                if sid == 'casual':  # 벚꽃잎 점
                    d.ellipse((x - 1.6 * S, y - 1.1 * S, x + 1.6 * S, y + 1.1 * S), fill=(244, 170, 190, 90))
                elif sid == 'arcade':  # 색색 점
                    col = rnd.choice([(47, 174, 147), (244, 208, 111), (108, 166, 217), (232, 106, 90)])
                    d.ellipse((x - 1.1 * S, y - 1.1 * S, x + 1.1 * S, y + 1.1 * S), fill=col + (80,))
                elif sid == 'simulation':  # 풀숲 점
                    d.ellipse((x - 2.2 * S, y - 1.2 * S, x + 2.2 * S, y + 1.2 * S), fill=(120, 175, 120, 90))
                elif sid == 'action':  # 단풍 점
                    d.ellipse((x - 1.7 * S, y - 1.2 * S, x + 1.7 * S, y + 1.2 * S), fill=(226, 110, 80, 70))
                elif sid == 'puzzle':  # 조각 점
                    d.rectangle((x - 1.4 * S, y - 1.4 * S, x + 1.4 * S, y + 1.4 * S), outline=(141, 123, 209, 80), width=max(1, int(0.35 * S)))
                elif sid == 'strategy':  # 격자 점
                    d.ellipse((x - 1.0 * S, y - 1.0 * S, x + 1.0 * S, y + 1.0 * S), fill=(76, 143, 217, 90))

    # ---------------------------------------------------------------- ring bands
    # 섹터별 strip 색 (섹터 색을 진하게)
    for sid, center, tint, tint2, accent in SECTORS:
        for k in range(1, MAX_RING + 1):
            r = rk(k)
            annulus(d, r - R_IN + 0.4, r - 13.6, tint2 + (255,), center - 30, center + 30, 0.5)
    # 산책로(푯말 띠) [r-14, r+10] · 도로 [r+10, r+26] — 섹터 색을 은은하게 섞는다
    for sid, center, tint, tint2, accent in SECTORS:
        prom = mix((246, 236, 218), accent, 0.17) + (255,)
        road = mix((233, 223, 204), accent, 0.07) + (255,)
        a0, a1 = center - 30, center + 30
        for k in range(1, MAX_RING + 1):
            r = rk(k)
            annulus(d, r - 14, r + 10, prom, a0, a1, 0.5)
            annulus(d, r + 10, r + 26, road, a0, a1, 0.5)
    # 산책로 타일 결 + 경계
    for k in range(1, MAX_RING + 1):
        r = rk(k)
        for j in range(0, 360, 5):
            d.line([pt(r - 13.4, j), pt(r + 9.4, j)], fill=(232, 218, 194, 130), width=max(1, int(0.28 * S)))
        stroke_arc(d, r - 2, 0, 360, (232, 218, 194, 140), 0.32, 0.5)
        stroke_arc(d, r - 14, 0, 360, (203, 183, 152), 0.55, 0.5)
        stroke_arc(d, r + 10, 0, 360, (180, 158, 124), 0.65, 0.5)
        stroke_arc(d, r + 26, 0, 360, (172, 150, 116), 0.65, 0.5)
        # 도로 가운데 점선
        for j in range(0, 360, 3):
            stroke_arc(d, r + 18, j, j + 1.25, (255, 250, 238), 1.05, 0.4)

    # ---------------------------------------------------------------- rotary + avenues
    # 대로(6개): 폭 10wu, r 48 → 706
    for av in range(6):
        th = av * 60.0
        def edge(r, side):
            da = math.degrees(math.atan2(5.0, r))
            return pt(r, th + side * da)
        rs = [48, 58, 70, 86, 100, 120, 150, 200, 260, 330, 420, 520, 620, 700]
        left = [edge(r, -1) for r in rs]
        right = [edge(r, +1) for r in rs][::-1]
        d.polygon(left + right, fill=(240, 230, 212, 255))
        d.line(left, fill=(184, 162, 128), width=max(1, int(0.5 * S)))
        d.line(right[::-1], fill=(184, 162, 128), width=max(1, int(0.5 * S)))
        # 가운데 점선(대로)
        for rr in range(70, 700, 14):
            d.line([pt(rr, th), pt(rr + 7, th)], fill=(255, 249, 236), width=int(1.1 * S))
        # 횡단보도(로터리 진입부 r 50..63): 대로 폭을 가로지르는 흰 줄
        for ri in range(52, 64, 3):
            da = math.degrees(math.atan2(4.4, ri))
            d.line([pt(ri, th - da), pt(ri, th + da)], fill=(255, 252, 245), width=int(1.35 * S))

    # 로터리 도로 [48,64] + 중앙 광장
    annulus(d, 48, 64, (233, 223, 204, 255))
    stroke_arc(d, 64, 0, 360, (184, 162, 128), 0.6, 0.5)
    stroke_arc(d, 48, 0, 360, (184, 162, 128), 0.6, 0.5)
    # 로터리 도로 점선
    for j in range(0, 360, 4):
        if min(abs(((j - av * 60 + 180) % 360) - 180) for av in range(6)) > 5:
            stroke_arc(d, 56, j, j + 1.6, (255, 249, 236), 1.0, 0.4)
    # 중앙 광장 r<48
    d.ellipse((CX - 48 * S, CY - 48 * S, CX + 48 * S, CY + 48 * S), fill=(247, 238, 220, 255))
    stroke_arc(d, 47.5, 0, 360, (184, 162, 128), 0.7, 0.5)
    for rr, col, wd in ((41, (214, 190, 152), 0.45), (33, (222, 200, 164), 0.35), (25, (206, 178, 136), 0.5)):
        stroke_arc(d, rr, 0, 360, col, wd, 0.5)
    for j in range(0, 360, 45):
        d.line([pt(25, j + 0.0), pt(47, j + 0.0)], fill=(214, 190, 152), width=max(1, int(0.4 * S)))
    # 광장 바닥 살짝 진한 중심 원(정자 자리)
    d.ellipse((CX - 25 * S, CY - 25 * S, CX + 25 * S, CY + 25 * S), fill=(240, 226, 200, 255))
    stroke_arc(d, 25, 0, 360, (188, 156, 110), 0.6, 0.5)

    # ---------------------------------------------------------------- city wall (r 686..706)
    annulus(d, 686, 706, (86, 99, 110, 255))
    annulus(d, 687.5, 704.5, (74, 88, 99, 255))
    stroke_arc(d, 686, 0, 360, (52, 63, 72), 0.7, 0.5)
    stroke_arc(d, 706, 0, 360, (52, 63, 72), 0.7, 0.5)
    for j in range(0, 360, 2):
        d.line([pt(689, j), pt(703, j)], fill=(104, 119, 131, 235), width=max(1, int(0.55 * S)))
    stroke_arc(d, 696, 0, 360, (120, 136, 148, 200), 0.5, 0.5)

    # 성문(게이트) 스프라이트: 남문(180°) 크게, 나머지 5곳 작게
    gate = load_sprite('gate_castle')
    for av in range(6):
        th = av * 60.0
        if av == 3:
            paste_sprite(base, gate, 709, th, 118, shadow=0.7, shadow_alpha=70)
        else:
            paste_sprite(base, gate, 707, th, 78, shadow=0.66, shadow_alpha=58)
    # 다리(개울 건너는 돌다리): 6개 대로 각도
    for av in range(6):
        th = av * 60.0
        rs = [712, 730, 760, 792]
        left = [pt(r, th - math.degrees(math.atan2(7.2, r))) for r in rs]
        right = [pt(r, th + math.degrees(math.atan2(7.2, r))) for r in rs]
        d.polygon(left + right[::-1], fill=(238, 228, 208, 255))
        d.line(left, fill=(160, 138, 104), width=max(1, int(0.8 * S)))
        d.line(right, fill=(160, 138, 104), width=max(1, int(0.8 * S)))
        for rr in (722, 740, 758, 776):
            a1 = pt(rr, th - math.degrees(math.atan2(6.2, rr)))
            a2 = pt(rr, th + math.degrees(math.atan2(6.2, rr)))
            d.line([a1, a2], fill=(206, 190, 160), width=max(1, int(0.4 * S)))

    # ---------------------------------------------------------------- gardens / ponds / lantern glow
    # 연못
    draw_pond(base, 0, 0, 0.01, 0.01, 0, 0) if False else None
    for (r, th, rx, ry, rot, seed) in [
        (246, 322, 34, 20, -30, 11), (350, 338, 26, 15, 20, 12), (454, 325, 20, 12, 0, 13),
        (402, 258, 22, 13, -15, 14), (298, 205, 18, 11, 30, 15),
    ]:
        x, y = pt(r, th)
        xw = (x - CX) / S; yw = (y - CY) / S
        draw_pond(base, xw, yw, rx, ry, rot, seed)
    d = ImageDraw.Draw(base)

    # 석등 불빛(링 도로 바깥 가장자리, 은은한 호박색 글로우) — 점묘
    glow_layer = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow_layer)
    for k in range(1, MAX_RING + 1):
        for sid, center, *_ in SECTORS:
            for off in (-24.5, 24.5):
                x, y = pt(rk(k) + 22, center + off)
                rr = 3.4 * S
                gd.ellipse((x - rr, y - rr, x - rr + 2 * rr, y + rr * 0.9), fill=(255, 214, 120, 120))
                gd.ellipse((x - rr * 0.4, y - rr * 0.4, x + rr * 0.4, y + rr * 0.4), fill=(255, 240, 190, 220))
    glow_layer = glow_layer.filter(ImageFilter.GaussianBlur(2.6 * S * 0.5))
    base.alpha_composite(glow_layer)
    # 석등 기둥(작은 돌기둥)
    d = ImageDraw.Draw(base)
    for k in (2, 4, 6, 8, 10):
        for sid, center, *_ in SECTORS:
            for off in (-24.5, 24.5):
                x, y = pt(rk(k) + 22, center + off)
                w = 1.1 * S; h = 3.4 * S
                d.rounded_rectangle((x - w, y - h, x + w, y), radius=w * 0.5, fill=(150, 158, 164, 255), outline=(96, 104, 112, 255), width=max(1, int(0.25 * S)))
                d.ellipse((x - w * 1.25, y - h - w * 1.1, x + w * 1.25, y - h + w * 0.9), fill=(255, 226, 150, 255), outline=(150, 120, 70, 255), width=max(1, int(0.22 * S)))

    # 섹터 랜드마크 (섹터 중심, Ring 5 부근)
    lm = {
        'action': ('landmark_action', 304, 116),
        'arcade': ('landmark_arcade', 304, 82),
        'puzzle': ('landmark_puzzle', 304, 122),
        'strategy': ('landmark_strategy', 304, 116),
        'casual': ('landmark_casual', 304, 118),
        'simulation': ('landmark_simulation', 304, 126),
    }
    houses = [load_sprite('hanok_house_a'), load_sprite('hanok_house_b'), load_sprite('hanok_house_c')]
    cherry = load_sprite('tree_cherry'); pine = load_sprite('tree_pine')

    # 빌보드(랜드마크·한옥·정원수)를 모두 모아 앵커 y(위→아래) 정렬 후 붙인다
    bills = []  # (anchor_y_px, kind, payload)
    for sid, center, *_ in SECTORS:
        spr_name, r, width = lm[sid]
        ax, ay = pt(r + 16, center)
        bills.append((ay, 'sprite', (load_sprite(spr_name), r + 16, center, width, 0.74, 66)))
        # 섹터 한옥 마을 (링 4~9, 중심에서 좌우로 비껴)
        house_plan = [
            (4, -17.5), (4, 17.5),
            (5, -19.0), (5, 19.5),
            (6, -21.0), (6, 21.0),
            (7, -16.0), (7, 16.5),
            (8, -20.0), (8, 20.0),
            (9, -15.5), (9, 16.0),
        ]
        for i, (k, off) in enumerate(house_plan):
            rr = rk(k) - 9 + rnd.uniform(-1.5, 1.5)
            th = center + off + rnd.uniform(-1.2, 1.2)
            spr = houses[(i + int(center / 60)) % 3]
            wv = rnd.uniform(42, 52)
            ax, ay = pt(rr, th)
            bills.append((ay, 'sprite', (spr, rr, th, wv, 0.62, 54)))
        # 정원수(벚꽃·소나무) — 링 3~11 정원 strip
        pattern = [
            (3, -21, 'c'), (3, 21, 'p'),
            (4, -23.5, 'p'), (4, 23.5, 'c'),
            (5, -24, 'c'), (5, 24, 'p'),
            (6, -24, 'p'), (6, 24, 'c'),
            (7, -22, 'c'), (7, 22, 'c'),
            (8, -23.5, 'p'), (8, 23.5, 'p'),
            (9, -22, 'c'), (9, 22, 'c'),
            (10, -20.5, 'p'), (10, 20.5, 'p'),
            (11, -23, 'c'), (11, 23, 'c'),
        ]
        for k, off, kind in pattern:
            rr = rk(k) - 20.5
            wv = rnd.uniform(30, 37) if kind == 'c' else rnd.uniform(26, 32)
            th = center + off + rnd.uniform(-1.4, 1.4)
            ax, ay = pt(rr, th)
            bills.append((ay, 'sprite', (cherry if kind == 'c' else pine, rr, th, wv, 0.6, 50)))
    # 성벽 바깥 정원수
    for i in range(52):
        th = rnd.uniform(0, 360)
        if min(abs(((th - av * 60 + 180) % 360) - 180) for av in range(6)) < 7.5:
            continue
        rr = rnd.uniform(800, 915)
        kind = rnd.choice(['c', 'p', 'p'])
        wv = rnd.uniform(38, 50) if kind == 'c' else rnd.uniform(34, 44)
        ax, ay = pt(rr, th)
        bills.append((ay, 'sprite', (cherry if kind == 'c' else pine, rr, th, wv, 0.55, 46)))
    bills.sort(key=lambda x: x[0])
    for _, _, (spr, rr, th, wv, sh, sa) in bills:
        paste_sprite(base, spr, rr, th, wv, shadow=sh, shadow_alpha=sa)

    # 꽃밭·화단 점묘(안쪽 strip 위, 작은 색 점) — 링 2~12
    for sid, center, tint, tint2, accent in SECTORS:
        for k in range(2, 13):
            for j in range(-3, 4):
                if rnd.random() < 0.55: continue
                th = center + j * 7.6 + rnd.uniform(-1.6, 1.6)
                rr = rk(k) - 20.5 + rnd.uniform(-2, 2)
                x, y = pt(rr, th)
                col = rnd.choice([accent, (255, 255, 255), (244, 208, 111)])
                r = rnd.uniform(0.9, 1.6) * S
                d.ellipse((x - r, y - r, x + r, y + r), fill=col + (150,))

    # ---------------------------------------------------------------- finalize
    base = base.convert('RGB')
    out = base.resize((SIZE, SIZE), Image.LANCZOS)
    out.save(OUT, 'WEBP', quality=62, method=6)
    print('backdrop', out.size, round(OUT.stat().st_size / 1024, 1), 'KB')
    out.resize((800, 800), Image.LANCZOS).save(ROOT / 'work/dd-games-city/shots/backdrop-preview.png')


if __name__ == '__main__':
    main()
