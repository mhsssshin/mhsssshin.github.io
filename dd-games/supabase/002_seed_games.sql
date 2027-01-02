-- ============================================================================
-- DD 게임즈 (DD Games) — Supabase 시드: 부스 슬롯 0~16 + 초기 입점 게임 8종
-- 파일: supabase/002_seed_games.sql
-- 작성: 2027-01-02 (T1a) · 001_dd_games_schema.sql 실행 후 1회 실행
-- 재실행 안전(idempotent): games는 slug 기준 upsert, booth_positions는 슬롯 고정.
--
-- 시드 8종 = 자작 4종 + 기존 댕동 허브 게임 4종
--   (실제 라이브 URL: https://mhsssshin.github.io/games/<slug>/ — 2027-01-02 HTTP 200 확인)
--   슬롯 배치: slot 0 = 중앙 HOT 무대(런치 시점 최신 승인작 hotel-midnight),
--              slot 1~7 = 링 부스(시계 방향). 인접 부스 테마는 서로 다르게 배치.
--   커버 경로: assets/covers/<slug>-wide.webp (= https://mhsssshin.github.io/dd-games/assets/covers/…)
--              ※ 3종 커버(가로·정사각·세로)는 T3 투고 폼·Storage covers/ 연결 시 분리 업로드.
--   ai_tools: 모두 'claude_code' (MH가 Claude Code/ai_gw로 직접 제작)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) 부스 슬롯 0~16 기본값 (0 = 중앙 HOT 무대, 1~8 = 링, 9~16 = 외곽)
-- ----------------------------------------------------------------------------
insert into public.booth_positions (slot, theme)
select g, (array['arcade','rocket','candy','hotel','claw','blocks'])[1 + (g % 6)]
from generate_series(0, 16) g
on conflict (slot) do nothing;

-- ----------------------------------------------------------------------------
-- 2) 게임 8종 upsert (id = md5('dd-games:' || slug)::uuid — 결정적 UUID)
-- ----------------------------------------------------------------------------
insert into public.games (
  id, slug, title, tagline, description, genre, tags, controls,
  host_mode, play_url, cover_landscape, cover_square, cover_portrait,
  ai_tools, creator_display, certificate_no, status, weekly_pick,
  allow_youtube_review, live_at
)
select
  md5('dd-games:' || v.slug)::uuid,
  v.slug, v.title, v.tagline, v.description, v.genre, v.tags, v.controls,
  'external',
  'https://mhsssshin.github.io/games/' || v.slug || '/',
  'assets/covers/' || v.slug || '-wide.webp',
  'assets/covers/' || v.slug || '-wide.webp',
  'assets/covers/' || v.slug || '-wide.webp',
  array['claude_code']::text[],
  '댕동',
  v.certificate_no,
  'live',
  v.weekly_pick,
  true,
  v.live_at
from (values
  (
    'hotel-midnight',
    '호텔 미드나잇: 13층의 손님',
    '규칙 카드를 외우고 괴물에겐 문을 닫는 심야 호텔 관찰 추리',
    '밤 11시, 지도에 없던 호텔의 심야 룸서비스. 오늘의 규칙 카드를 외우고 사람 손님에게만 서빙하고, 괴물에겐 문을 닫고 철수하는 관찰 추리 캐주얼 게임. 문틈으로 보이는 단서를 읽어 손님의 정체를 가려내자.',
    'casual',
    array['추리','관찰','괴물','캐주얼']::text[],
    '손님을 탭해 확인 · 규칙 카드에 맞춰 서빙하거나 문 닫기',
    'DD-2027-0001', true,  timestamptz '2027-01-02 09:00:00+09'
  ),
  (
    'haulerang',
    '하울러랑',
    '멀리 던지고, 돌아올 때 잡아야 내 것',
    '도끼를 멀리 던지고 돌아오는 타이밍에 맞춰 잡아야 내 것이 되는 한 판 아케이드. 거리와 각도를 노려 최고 기록에 도전하고, 상승기류와 아이템을 타고 더 멀리 날려 보자.',
    'arcade',
    array['던지기','타이밍','한판승부']::text[],
    '길게 눌러 힘 조절 후 놓아 던지기 · 돌아오는 도끼를 타이밍 맞춰 잡기',
    'DD-2027-0002', false, timestamptz '2026-12-28 12:00:00+09'
  ),
  (
    'ball-forge',
    '볼 포지',
    '4슬롯·60파츠로 공을 조립해 고스트 PvP로 겨루는 물리 공 배틀',
    '4개 슬롯에 60가지 파츠를 끼워 나만의 공을 조립하고 고스트 PvP로 겨루는 물리 공 배틀. 무게·탄성·회전을 바꿔 가며 아레나에서 상대 공을 밀어내자.',
    'action',
    array['물리','조립','PvP','배틀']::text[],
    '드래그로 발사 · 파츠를 골라 공 조립',
    'DD-2027-0003', false, timestamptz '2026-12-31 12:00:00+09'
  ),
  (
    'ufo-feast',
    'UFO 피스트',
    '트랙터 빔으로 소도 자동차도 도시도 빨아들이는 무한 아케이드',
    '트랙터 빔으로 소도 자동차도 도시도 빨아들이는 무한 아이소메트릭 아케이드. 빔을 키우고 조준해 더 큰 먹잇감을 삼키며 도시를 통째로 집어삼켜 보자.',
    'arcade',
    array['UFO','흡입','무한모드','아케이드']::text[],
    '이동과 빔 조준 · 키보드 방향키 또는 드래그',
    'DD-2027-0004', false, timestamptz '2027-01-01 18:00:00+09'
  ),
  (
    'chroma-frontier',
    '크로마 프론티어 디펜스',
    '색을 섞어 합치는 머지 디펜스',
    '빨강·파랑·노랑 타워를 색을 섞어 합치며 진화시키는 머지 디펜스. 밀려오는 웨이브를 막고 새로운 색을 만들어 프론티어를 지켜내자.',
    'strategy',
    array['머지','디펜스','색놀이','전략']::text[],
    '타워를 탭해 색 합치기 · 웨이브 사이에 배치',
    'DD-2027-0005', false, timestamptz '2026-12-23 12:00:00+09'
  ),
  (
    'marbleworks',
    '마블웍스',
    '구슬 200개를 색깔별로 나누는 중력 퍼즐 기계',
    '구슬 200개를 색깔별로 나누는 중력 퍼즐 기계. 기울기와 레버를 조절해 구슬이 알맞은 통으로 굴러 들어가게 설계하자.',
    'puzzle',
    array['구슬','분류','퍼즐','물리']::text[],
    '레버·기울기를 드래그로 조절해 구슬 분류',
    'DD-2027-0006', false, timestamptz '2026-12-31 12:00:00+09'
  ),
  (
    'inkwarden',
    '잉크워든',
    '먹으로 그린 선이 곧 무기가 되는 드로잉 디펜스',
    '먹으로 그린 선이 곧 무기가 되는 드로잉 디펜스. 화면에 선을 그어 적을 막고 나만의 성벽을 그려 살아남자.',
    'strategy',
    array['드로잉','디펜스','먹','전략']::text[],
    '손가락이나 마우스로 선을 그려 방어선 만들기',
    'DD-2027-0007', false, timestamptz '2026-12-23 12:00:00+09'
  ),
  (
    'aegis-core',
    '이지스 코어',
    '네온 아레나의 자동 사격 로그라이트',
    '네온 아레나의 자동 사격 로그라이트. 강화를 골라 나만의 빌드를 만들고 끝없이 몰려오는 적을 쓸어내자.',
    'action',
    array['로그라이트','자동사격','네온','액션']::text[],
    '이동만 조작하면 자동 사격 · 레벨업 시 강화 선택',
    'DD-2027-0008', false, timestamptz '2026-12-31 12:00:00+09'
  )
) as v(slug, title, tagline, description, genre, tags, controls, certificate_no, weekly_pick, live_at)
on conflict (slug) do update
   set title        = excluded.title,
       tagline      = excluded.tagline,
       description  = excluded.description,
       genre        = excluded.genre,
       tags         = excluded.tags,
       controls     = excluded.controls,
       host_mode    = excluded.host_mode,
       play_url     = excluded.play_url,
       cover_landscape = excluded.cover_landscape,
       cover_square = excluded.cover_square,
       cover_portrait = excluded.cover_portrait,
       ai_tools     = excluded.ai_tools,
       creator_display = excluded.creator_display,
       certificate_no = excluded.certificate_no,
       status       = excluded.status,
       weekly_pick  = excluded.weekly_pick,
       allow_youtube_review = excluded.allow_youtube_review,
       live_at      = excluded.live_at;

-- ----------------------------------------------------------------------------
-- 3) 부스 배치 — slot 0 = HOT 무대, slot 1~7 = 링 부스
--    인접 테마 회피: 0 hotel / 1 rocket / 2 arcade / 3 claw / 4 candy / 5 blocks / 6 arcade / 7 rocket
-- ----------------------------------------------------------------------------
update public.booth_positions
   set game_id = null
 where game_id in (
   select id from public.games where slug in (
     'hotel-midnight','haulerang','ball-forge','ufo-feast',
     'chroma-frontier','marbleworks','inkwarden','aegis-core'
   )
 );

update public.booth_positions b
   set game_id     = g.id,
       theme       = v.theme,
       assigned_at = g.live_at
  from (values
    ('hotel-midnight',  0, 'hotel'),
    ('haulerang',       1, 'rocket'),
    ('ball-forge',      2, 'arcade'),
    ('ufo-feast',       3, 'claw'),
    ('marbleworks',     4, 'candy'),
    ('chroma-frontier', 5, 'blocks'),
    ('inkwarden',       6, 'arcade'),
    ('aegis-core',      7, 'rocket')
  ) as v(slug, slot, theme)
  join public.games g on g.slug = v.slug
 where b.slot = v.slot;

-- ----------------------------------------------------------------------------
-- 4) 확인용 조회 (실행 후 결과 확인)
-- ----------------------------------------------------------------------------
-- select b.slot, b.theme, g.slug, g.title, g.play_url
--   from public.booth_positions b
--   left join public.games g on g.id = b.game_id
--  order by b.slot;
-- select count(*) as live_games from public.games where status = 'live';   -- 8
-- select public.get_plaza();
-- ============================================================================
