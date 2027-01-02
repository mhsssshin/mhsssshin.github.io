#!/usr/bin/env python3
"""DD 게임즈 v2.0 시드 갱신 (2027-01-02 J1)
data/seed.json 의 8개 시드 게임에 방사형 도시 배치 필드를 채운다.
- sector: 장르 → 섹터 매핑(PRD v2 §2.3: rhythm→arcade, other→casual)
- rank_score: 100 × (0.40·plays_n + 0.25·0.35 + 0.20·rating_n + 0.15·fresh_n)  (PRD §3.1, engage 는 공통 사전값)
- ring / radial_angle / slot_index / rank_in_sector: 인기순 동심원 배치(중심 슬롯 우선) — 클라 src/city/polar.ts 와 동일 규칙
- 링이 꽉 차지 않으면 그 링에 들어온 게임 수만큼 사용 가능한 호를 균등 분배(2개면 섹터 중심 ±12.75°) — 클라 polar.ts 와 동일
- 입주 대기(빈 터) 푯말은 2027-01-02 제거
사용법: python3 scripts/make_city_seed.py [--check]
"""
import json
import math
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path('/workspace/work/dd-games')
SEED = ROOT / 'data/seed.json'

SECTORS = [
    ('action', 30), ('arcade', 90), ('puzzle', 150), ('strategy', 210), ('casual', 270), ('simulation', 330),
]
GENRE_TO_SECTOR = {'action': 'action', 'arcade': 'arcade', 'rhythm': 'arcade', 'puzzle': 'puzzle',
                   'strategy': 'strategy', 'casual': 'casual', 'other': 'casual', 'simulation': 'simulation'}
R_CORE, RING_W, MAX_RING, SLOT_PITCH, AVENUE_MARGIN = 64.0, 52.0, 12, 26.0, 7.0


def ring_radius(k):
    return R_CORE + (k - 0.5) * RING_W


def ring_capacity(k):
    return int(math.floor(((math.pi / 3) * ring_radius(k) - 2 * AVENUE_MARGIN) / SLOT_PITCH))


def usable_deg(r):
    return 60.0 - 2.0 * math.degrees(AVENUE_MARGIN / r)


def slot_angle(center, r, cap, i):
    return round((center - usable_deg(r) / 2 + (i + 0.5) * (usable_deg(r) / cap)) % 360.0, 3)


def center_first(cap):
    return sorted(range(cap), key=lambda i: (abs((i + 0.5) / cap - 0.5), i))


def place(games, now):
    max_log = math.log1p(max(1, max(g['stats']['plays_7d'] for g in games)))
    scores = {}
    for g in games:
        s = g['stats']
        plays_n = min(1.0, math.log1p(max(0, s['plays_7d'])) / max_log)
        engage_n = 0.35
        n = s['review_count']
        bayes = (s['rating'] * n + 3.5 * 5) / (n + 5)
        rating_n = max(0.0, min(1.0, bayes / 5))
        days = max(0.0, (now - datetime.fromisoformat(g['live_at'])).total_seconds() / 86400)
        fresh_n = max(0.0, min(1.0, 1 - days / 14))
        scores[g['slug']] = round(100 * (0.40 * plays_n + 0.25 * engage_n + 0.20 * rating_n + 0.15 * fresh_n) * 100) / 100
    by_sector = {sid: [] for sid, _ in SECTORS}
    for g in games:
        g['sector'] = GENRE_TO_SECTOR.get(g.get('genre', 'other'), 'casual')
        by_sector[g['sector']].append(g)
    out = []
    for sid, center in SECTORS:
        lst = by_sector[sid]
        lst.sort(key=lambda g: (-scores[g['slug']], -g['stats']['rating'], datetime.fromisoformat(g['live_at']), g['slug']))
        idx = 0
        # 링별 배정: 꽉 찬 링은 정원 그대로, 마지막 부분 링은 남은 인원 m 으로 균등 배분
        idx = 0
        k = 1
        while idx < len(lst) and k <= MAX_RING:
            cap = ring_capacity(k)
            m = min(cap, len(lst) - idx)
            r = ring_radius(k)
            usable = usable_deg(r)
            for i in center_first(m):
                if idx >= len(lst):
                    break
                g = lst[idx]
                spread = 1.55 if m == 2 else 1.0
                th = round(((center + ((i + 0.5) / m - 0.5) * usable * spread) % 360.0 + 360.0) % 360.0, 3)
                g['ring'] = k
                g['radial_angle'] = th
                g['slot_index'] = i
                g['rank_in_sector'] = idx + 1
                g['rank_score'] = scores[g['slug']]
                g['preview_clip_url'] = g.get('preview_clip_url')
                g['preview_poster_url'] = g.get('preview_poster_url')
                out.append({'slug': g['slug'], 'title': g['title'], 'sector': sid, 'ring': k, 'slot': i, 'angle': th,
                            'rank_in_sector': idx + 1, 'rank_score': scores[g['slug']], 'r': r})
                idx += 1
            k += 1
        while idx < len(lst):  # 12링 초과분(현재 시드 미발생)
            g = lst[idx]
            k = MAX_RING
            cap = ring_capacity(k)
            th = slot_angle(center, ring_radius(k), cap, cap - 1)
            g['ring'] = k; g['radial_angle'] = th; g['slot_index'] = cap - 1; g['rank_in_sector'] = idx + 1
            g['rank_score'] = scores[g['slug']]
            out.append({'slug': g['slug'], 'title': g['title'], 'sector': sid, 'ring': k, 'slot': cap - 1, 'angle': th,
                        'rank_in_sector': idx + 1, 'rank_score': scores[g['slug']], 'r': ring_radius(k)})
            idx += 1
    return out, scores


def main():
    seed = json.loads(SEED.read_text())
    now = datetime.fromisoformat(seed['generated_at'])
    out, scores = place(seed['games'], now)
    for o in sorted(out, key=lambda x: (x['ring'], x['sector'])):
        print(f"Ring {o['ring']:>2} {o['sector']:<10} slot{o['slot']} θ{o['angle']:7.2f}  #{o['rank_in_sector']}  {o['rank_score']:5.1f}  {o['slug']}")
    seed['city'] = {
        'version': 'v2.0-j1',
        'r_core': R_CORE, 'ring_width': RING_W, 'max_ring': MAX_RING, 'r_city': 700,
        'ring_capacity': [ring_capacity(k) for k in range(1, MAX_RING + 1)],
    }
    if '--check' in sys.argv:
        print('check only (seed unchanged)')
        return
    SEED.write_text(json.dumps(seed, ensure_ascii=False, indent=1) + '\n')
    print('wrote', SEED)


if __name__ == '__main__':
    main()
