#!/usr/bin/env python3
"""DD 게임즈 광장 프로토타입 로컬 시드 생성 (2027-01-02 T1b)
- `data/seed.json` : Supabase 미연결 상태에서 광장이 100% 로컬로 동작하기 위한 데모 시드.
- 게임 메타(제목·소개·장르·조작법·play_url·슬롯·테마)는 `supabase/002_seed_games.sql` 시드 8종과 동일.
- 평점·플레이 수·한줄평은 **프로토타입 UI 데모용 수치**(실측 아님 · demo=true).
"""
import json
from pathlib import Path

ROOT = Path('/workspace/work/dd-games')

GAMES = [
    dict(
        slug='hotel-midnight', title='호텔 미드나잇: 13층의 손님', short='호텔 미드나잇',
        tagline='규칙 카드를 외우고 괴물에겐 문을 닫는 심야 호텔 관찰 추리',
        description='밤 11시, 지도에 없던 호텔의 심야 룸서비스. 오늘의 규칙 카드를 외우고 사람 손님에게만 서빙하고, 괴물에겐 문을 닫고 철수하는 관찰 추리 캐주얼 게임. 문틈으로 보이는 단서를 읽어 손님의 정체를 가려내자.',
        genre='casual', tags=['추리', '관찰', '괴물', '캐주얼'],
        controls='손님을 탭해 확인 · 규칙 카드에 맞춰 서빙하거나 문 닫기',
        slot=0, theme='hotel', live_at='2027-01-02T09:00:00+09:00', weekly_pick=True,
        orientation='any', certificate_no='DD-2027-0001',
        stats=dict(rating=4.8, review_count=48, plays_1d=132, plays_7d=512, reviews_7d=31,
                   reactions=[dict(key='art', label='아트 좋음', count=35), dict(key='fun', label='재밌음', count=41),
                              dict(key='addictive', label='중독성', count=27), dict(key='hard', label='어려움', count=6),
                              dict(key='bug', label='버그', count=2)]),
        reviews=[dict(rating=5, text='규칙 카드 외우다가 문 닫는 순간이 제일 짜릿해요', when='2시간 전'),
                 dict(rating=5, text='그림체가 너무 예쁘고 한 판이 길지 않아 좋아요', when='5시간 전'),
                 dict(rating=4, text='13층 손님은 아직도 무서워요 ㅋㅋ', when='어제')],
        bubbles=['규칙 카드 외우다가 문 닫는 순간이 짜릿!', '그림체 너무 예뻐요'],
    ),
    dict(
        slug='haulerang', title='하울러랑', short='하울러랑',
        tagline='멀리 던지고, 돌아올 때 잡아야 내 것',
        description='도끼를 멀리 던지고 돌아오는 타이밍에 맞춰 잡아야 내 것이 되는 한 판 아케이드. 거리와 각도를 노려 최고 기록에 도전하고, 상승기류와 아이템을 타고 더 멀리 날려 보자.',
        genre='arcade', tags=['던지기', '타이밍', '한판승부'],
        controls='길게 눌러 힘 조절 후 놓아 던지기 · 돌아오는 도끼를 타이밍 맞춰 잡기',
        slot=1, theme='rocket', live_at='2026-12-28T12:00:00+09:00', weekly_pick=False,
        orientation='landscape', certificate_no='DD-2027-0002',
        stats=dict(rating=4.6, review_count=36, plays_1d=74, plays_7d=301, reviews_7d=22,
                   reactions=[dict(key='fun', label='재밌음', count=30), dict(key='addictive', label='중독성', count=25),
                              dict(key='hard', label='어려움', count=9), dict(key='art', label='아트 좋음', count=14),
                              dict(key='bug', label='버그', count=1)]),
        reviews=[dict(rating=5, text='도끼 잡는 타이밍이 중독돼요 ㅋㅋ', when='1시간 전'),
                 dict(rating=4, text='한 판만 하려다 열 판 했어요', when='4시간 전'),
                 dict(rating=5, text='상승기류 타면 진짜 멀리 날아가요', when='어제')],
        bubbles=['도끼 잡는 타이밍 중독돼요!', '한 판만 하려다 열 판!'],
    ),
    dict(
        slug='ball-forge', title='볼 포지', short='볼 포지',
        tagline='4슬롯·60파츠로 공을 조립해 고스트 PvP로 겨루는 물리 공 배틀',
        description='4개 슬롯에 60가지 파츠를 끼워 나만의 공을 조립하고 고스트 PvP로 겨루는 물리 공 배틀. 무게·탄성·회전을 바꿔 가며 아레나에서 상대 공을 밀어내자.',
        genre='action', tags=['물리', '조립', 'PvP', '배틀'],
        controls='드래그로 발사 · 파츠를 골라 공 조립',
        slot=2, theme='arcade', live_at='2026-12-31T12:00:00+09:00', weekly_pick=False,
        orientation='any', certificate_no='DD-2027-0003',
        stats=dict(rating=4.5, review_count=29, plays_1d=51, plays_7d=210, reviews_7d=14,
                   reactions=[dict(key='fun', label='재밌음', count=21), dict(key='addictive', label='중독성', count=17),
                              dict(key='art', label='아트 좋음', count=15), dict(key='hard', label='어려움', count=5),
                              dict(key='bug', label='버그', count=1)]),
        reviews=[dict(rating=5, text='공을 조립하는 재미가 의외로 깊어요', when='3시간 전'),
                 dict(rating=4, text='고스트 PvP가 은근 빡세요', when='어제'),
                 dict(rating=4, text='파츠 조합 찾는 게 즐거워요', when='2일 전')],
        bubbles=['공 조립하는 재미가 깊어요', '고스트 PvP 은근 빡세요'],
    ),
    dict(
        slug='ufo-feast', title='UFO 피스트', short='UFO 피스트',
        tagline='트랙터 빔으로 소도 자동차도 도시도 빨아들이는 무한 아케이드',
        description='트랙터 빔으로 소도 자동차도 도시도 빨아들이는 무한 아이소메트릭 아케이드. 빔을 키우고 조준해 더 큰 먹잇감을 삼키며 도시를 통째로 집어삼켜 보자.',
        genre='arcade', tags=['UFO', '흡입', '무한모드', '아케이드'],
        controls='이동과 빔 조준 · 키보드 방향키 또는 드래그',
        slot=3, theme='claw', live_at='2027-01-01T18:00:00+09:00', weekly_pick=False,
        orientation='any', certificate_no='DD-2027-0004',
        stats=dict(rating=4.7, review_count=22, plays_1d=63, plays_7d=178, reviews_7d=15,
                   reactions=[dict(key='fun', label='재밌음', count=18), dict(key='addictive', label='중독성', count=14),
                              dict(key='art', label='아트 좋음', count=12), dict(key='bug', label='버그', count=1),
                              dict(key='hard', label='어려움', count=3)]),
        reviews=[dict(rating=5, text='차를 통째로 빨아들이는 쾌감 ㅋㅋ', when='2시간 전'),
                 dict(rating=5, text='도시까지 먹어치우는 스케일이 좋아요', when='6시간 전'),
                 dict(rating=4, text='무한 모드라 계속 하게 돼요', when='어제')],
        bubbles=['차를 통째로 빨아들이는 쾌감!', '도시까지 먹어치워요'],
    ),
    dict(
        slug='marbleworks', title='마블웍스', short='마블웍스',
        tagline='구슬 200개를 색깔별로 나누는 중력 퍼즐 기계',
        description='구슬 200개를 색깔별로 나누는 중력 퍼즐 기계. 기울기와 레버를 조절해 구슬이 알맞은 통으로 굴러 들어가게 설계하자.',
        genre='puzzle', tags=['구슬', '분류', '퍼즐', '물리'],
        controls='레버·기울기를 드래그로 조절해 구슬 분류',
        slot=4, theme='candy', live_at='2026-12-31T12:00:00+09:00', weekly_pick=False,
        orientation='any', certificate_no='DD-2027-0006',
        stats=dict(rating=4.7, review_count=33, plays_1d=45, plays_7d=166, reviews_7d=16,
                   reactions=[dict(key='fun', label='재밌음', count=24), dict(key='addictive', label='중독성', count=19),
                              dict(key='art', label='아트 좋음', count=20), dict(key='hard', label='어려움', count=4),
                              dict(key='bug', label='버그', count=1)]),
        reviews=[dict(rating=5, text='구슬이 통에 떨어지는 소리가 좋아요', when='4시간 전'),
                 dict(rating=5, text='200개 다 나누고 싶어요', when='어제'),
                 dict(rating=4, text='후반은 꽤 머리 써야 해요', when='2일 전')],
        bubbles=['구슬 분류하는 맛이 있어요', '200개 다 나눌 수 있어요!'],
    ),
    dict(
        slug='chroma-frontier', title='크로마 프론티어 디펜스', short='크로마 프론티어',
        tagline='색을 섞어 합치는 머지 디펜스',
        description='빨강·파랑·노랑 타워를 색을 섞어 합치며 진화시키는 머지 디펜스. 밀려오는 웨이브를 막고 새로운 색을 만들어 프론티어를 지켜내자.',
        genre='strategy', tags=['머지', '디펜스', '색놀이', '전략'],
        controls='타워를 탭해 색 합치기 · 웨이브 사이에 배치',
        slot=5, theme='blocks', live_at='2026-12-23T12:00:00+09:00', weekly_pick=False,
        orientation='any', certificate_no='DD-2027-0005',
        stats=dict(rating=4.6, review_count=41, plays_1d=38, plays_7d=190, reviews_7d=19,
                   reactions=[dict(key='fun', label='재밌음', count=29), dict(key='addictive', label='중독성', count=22),
                              dict(key='art', label='아트 좋음', count=24), dict(key='hard', label='어려움', count=7),
                              dict(key='bug', label='버그', count=2)]),
        reviews=[dict(rating=5, text='색 섞는 조합 찾는 재미가 있어요', when='5시간 전'),
                 dict(rating=4, text='웨이브 후반이 꽤 어려워요', when='어제'),
                 dict(rating=5, text='타워 색 진화가 예뻐요', when='2일 전')],
        bubbles=['색 섞는 조합 찾는 재미!', '타워 진화가 예뻐요'],
    ),
    dict(
        slug='inkwarden', title='잉크워든', short='잉크워든',
        tagline='먹으로 그린 선이 곧 무기가 되는 드로잉 디펜스',
        description='먹으로 그린 선이 곧 무기가 되는 드로잉 디펜스. 화면에 선을 그어 적을 막고 나만의 성벽을 그려 살아남자.',
        genre='strategy', tags=['드로잉', '디펜스', '먹', '전략'],
        controls='손가락이나 마우스로 선을 그려 방어선 만들기',
        slot=6, theme='arcade', live_at='2026-12-23T12:00:00+09:00', weekly_pick=False,
        orientation='landscape', certificate_no='DD-2027-0007',
        stats=dict(rating=4.5, review_count=18, plays_1d=21, plays_7d=97, reviews_7d=8,
                   reactions=[dict(key='fun', label='재밌음', count=12), dict(key='art', label='아트 좋음', count=11),
                              dict(key='addictive', label='중독성', count=6), dict(key='unclear', label='설명 부족', count=2),
                              dict(key='bug', label='버그', count=1)]),
        reviews=[dict(rating=5, text='선 긋는 감각이 신선해요', when='7시간 전'),
                 dict(rating=4, text='먹 붓 감성 좋아요', when='어제'),
                 dict(rating=4, text='초반 설명이 조금 짧아요', when='2일 전')],
        bubbles=['선 긋는 감각이 신선해요', '먹 붓 감성 최고'],
    ),
    dict(
        slug='aegis-core', title='이지스 코어', short='이지스 코어',
        tagline='네온 아레나의 자동 사격 로그라이트',
        description='네온 아레나의 자동 사격 로그라이트. 강화를 골라 나만의 빌드를 만들고 끝없이 몰려오는 적을 쓸어내자.',
        genre='action', tags=['로그라이트', '자동사격', '네온', '액션'],
        controls='이동만 조작하면 자동 사격 · 레벨업 시 강화 선택',
        slot=7, theme='rocket', live_at='2026-12-31T12:00:00+09:00', weekly_pick=False,
        orientation='any', certificate_no='DD-2027-0008',
        stats=dict(rating=4.6, review_count=15, plays_1d=27, plays_7d=88, reviews_7d=6,
                   reactions=[dict(key='fun', label='재밌음', count=10), dict(key='addictive', label='중독성', count=9),
                              dict(key='art', label='아트 좋음', count=8), dict(key='hard', label='어려움', count=4),
                              dict(key='bug', label='버그', count=0)]),
        reviews=[dict(rating=5, text='자동 사격이라 손이 편해요', when='8시간 전'),
                 dict(rating=4, text='빌드 고르는 재미가 있어요', when='어제'),
                 dict(rating=4, text='후반 적이 너무 많아요 ㅋㅋ', when='2일 전')],
        bubbles=['자동 사격이라 손이 편해요', '빌드 고르는 재미!'],
    ),
]

out_games = []
bubbles = []
for g in GAMES:
    out_games.append(dict(
        slug=g['slug'], title=g['title'], short=g['short'], tagline=g['tagline'], description=g['description'],
        genre=g['genre'], tags=g['tags'], controls=g['controls'], ai_tools=['claude_code'], creator='댕동',
        cover=f'assets/covers/{g["slug"]}-wide.webp', play_url=f'https://mhsssshin.github.io/games/{g["slug"]}/',
        orientation=g['orientation'], slot=g['slot'], theme=g['theme'], live_at=g['live_at'], weekly_pick=g['weekly_pick'],
        allow_youtube_review=True, certificate_no=g['certificate_no'],
        stats=g['stats'], reviews=g['reviews'],
    ))
    for b in g['bubbles']:
        bubbles.append(dict(slug=g['slug'], text=b))

seed = dict(
    demo=True,
    note='프로토타입 로컬 시드 · 평점/플레이 수/한줄평은 UI 데모용 수치(실측 아님) · 게임 메타는 supabase/002_seed_games.sql과 동일',
    generated_at='2027-01-02T15:30:00+09:00',
    hot_weights=dict(plays7d=0.6, reviews7d=0.25, rating=0.15, min_plays=10),
    games=out_games,
    bubbles=bubbles,
)
dst = ROOT / 'data/seed.json'
dst.write_text(json.dumps(seed, ensure_ascii=False, indent=1), encoding='utf-8')
print('wrote', dst, dst.stat().st_size, 'bytes', len(out_games), 'games', len(bubbles), 'bubbles')
