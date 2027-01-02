-- ============================================================================
-- DD 게임즈 (DD Games) — Supabase 스키마 v1
-- 파일: supabase/001_dd_games_schema.sql
-- 작성: 2027-01-02 (T1a) · 기준: work/dd-games-prd/PRD.md v1.1 §4.7·§5.2·§5.3·§5.4
-- 대상: 기존 Supabase 프로젝트 `rodangdong-games` 재사용 (leaderboards·game_feedback 무변경)
--
-- ⚠️ 적용 전 확인
--   1) 이 파일은 "적용 전 마이그레이션 파일"이다. 운영 DB에 자동 실행되지 않았다.
--   2) Supabase SQL Editor에서 001 → 002 순서로 1회 실행한다.
--   3) 먼저 이름 충돌 확인:
--        select tablename from pg_tables
--         where schemaname = 'public'
--           and tablename in ('games','game_submissions','qa_reports','reviews',
--                             'play_events','booth_positions','reports',
--                             'relay_votes','shorts_drafts','admin_users','submission_events');
--      → 0행이어야 한다(기존 프로젝트에는 leaderboards·game_feedback만 있음).
--   4) service_role key는 이 파일·저장소·문서 어디에도 넣지 않는다.
--   5) 재실행해도 안전(idempotent)하도록 작성했다: if not exists / drop policy if exists /
--      create or replace. 단, 정책·함수 정의를 바꿀 때는 이 파일을 고쳐 재실행한다.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 0. 공통: updated_at 자동 갱신 트리거 함수
-- ----------------------------------------------------------------------------
create or replace function public.dd_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end
$$;

-- ----------------------------------------------------------------------------
-- 1. 관리자 화이트리스트 — Supabase Auth 사용자 UUID (매직링크 로그인 계정)
--    ※ 실제 계정 UUID는 저장소에 넣지 않는다. SUPABASE_SETUP.md 3단계 참고.
-- ----------------------------------------------------------------------------
create table if not exists public.admin_users (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  note       text,
  created_at timestamptz not null default now()
);

create or replace function public.dd_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admin_users where user_id = auth.uid());
$$;

-- ----------------------------------------------------------------------------
-- 2. 상태 머신 enum
--    draft → submitted → auto_qa → in_review → approved(광장 입점)
--                              ↘ changes_requested ↺ auto_qa
--                              ↘ rejected(종결)
--    approved ↔ suspended
-- ----------------------------------------------------------------------------
do $$
begin
  create type public.submission_status as enum
    ('draft','submitted','auto_qa','in_review','changes_requested','rejected','approved','suspended');
exception
  when duplicate_object then null;
end
$$;

-- ----------------------------------------------------------------------------
-- 3. game_submissions — 게임 제출(상태 머신 원장)
--    `allow_youtube_review` = 승인 시 자동 QA 실플레이 클립을 로댕동 쇼츠 리뷰로
--    제작·게재하는 것에 대한 명시적 동의(선택·동의한 게임만 클립 녹화 QA-11).
-- ----------------------------------------------------------------------------
create table if not exists public.game_submissions (
  id                       uuid primary key default gen_random_uuid(),
  status                   public.submission_status not null default 'submitted',
  status_token             text not null unique default replace(gen_random_uuid()::text, '-', ''),  -- 32자 hex(추측 불가)
  title                    text not null check (char_length(title) between 1 and 40),
  slug                     text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,29}$'),
  tagline                  text not null check (char_length(tagline) between 2 and 80),
  description              text not null default '' check (char_length(description) <= 2000),
  genre                    text not null check (genre in ('arcade','puzzle','casual','action','strategy','simulation','rhythm','other')),
  tags                     text[] not null default '{}' check (array_length(tags, 1) is null or array_length(tags, 1) <= 5),
  controls                 text not null default '' check (char_length(controls) <= 200),
  host_mode                text not null check (host_mode in ('external','snapshot')),
  play_url                 text check (play_url is null or play_url ~ '^https://'),
  upload_path              text,                                   -- Storage uploads/ 오브젝트 경로(zip/단일 html)
  cover_landscape          text not null,                           -- Storage covers/ 경로 (1280×720)
  cover_square             text not null,                           -- 1024×1024
  cover_portrait           text not null,                           -- 1080×1620
  ai_tools                 text[] not null default '{}'
                            check (ai_tools <@ array['claude_code','chatgpt','gemini','cursor','copilot','other_ai','handmade']),
  creator_display          text not null check (char_length(creator_display) between 1 and 24),
  contact_email            text check (contact_email is null or contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  age_rating               text not null default 'all' check (age_rating in ('all','12')),
  allow_youtube_review     boolean not null default false,          -- 리뷰 쇼츠 제작·게재 동의(필수 아님 · 동의자만 클립 녹화)
  rights_confirmed         boolean not null default false check (rights_confirmed),
  contact_consent_expires_at timestamptz,                           -- 연락 이메일 파기 예정(생성 + 90일)
  moderation_note          text,                                    -- 관리자 내부 메모(비공개)
  resubmit_count           int not null default 0 check (resubmit_count <= 3),
  reviewed_at              timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);
create index if not exists game_submissions_status_idx on public.game_submissions (status, created_at);
create index if not exists game_submissions_slug_idx   on public.game_submissions (slug);

-- ----------------------------------------------------------------------------
-- 4. submission_events — 상태 변화 감사 로그 (관리자·제작자·시스템)
-- ----------------------------------------------------------------------------
create table if not exists public.submission_events (
  id            bigserial primary key,
  submission_id uuid not null references public.game_submissions(id) on delete cascade,
  from_status   public.submission_status,
  to_status     public.submission_status not null,
  actor         text not null check (actor in ('creator','qa_runner','admin','system')),
  note          text,
  created_at    timestamptz not null default now()
);
create index if not exists submission_events_sub_idx on public.submission_events (submission_id, created_at);

-- ----------------------------------------------------------------------------
-- 5. games — 공개 게임(광장 입점). 릴레이 정자 필드 포함 (PRD §4.7)
-- ----------------------------------------------------------------------------
create table if not exists public.games (
  id                   uuid primary key default gen_random_uuid(),
  slug                 text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,29}$'),
  title                text not null,
  tagline              text not null,
  description          text not null default '',
  genre                text not null check (genre in ('arcade','puzzle','casual','action','strategy','simulation','rhythm','other')),
  tags                 text[] not null default '{}',
  controls             text not null default '',
  host_mode            text not null check (host_mode in ('external','snapshot')),
  play_url             text not null check (play_url ~ '^https://'),
  cover_landscape      text not null,
  cover_square         text not null,
  cover_portrait       text not null,
  ai_tools             text[] not null default '{}'
                        check (ai_tools <@ array['claude_code','chatgpt','gemini','cursor','copilot','other_ai','handmade']),
  creator_display      text not null check (char_length(creator_display) between 1 and 24),
  certificate_no       text not null unique,                        -- DD-YYYY-NNNN 입점 인증 번호
  submission_id        uuid references public.game_submissions(id) on delete set null,
  status               text not null default 'live' check (status in ('live','suspended','dormant')),
  weekly_pick          boolean not null default false,
  rodang_review_url    text,
  youtube_video_id     text,
  allow_youtube_review boolean not null default false,
  -- 릴레이 정자(릴레이 게임 코너) — 2027-01-02 15:00 추가
  is_relay             boolean not null default false,
  parent_game_id       uuid references public.games(id) on delete set null,   -- 바통을 이어받은 부모 버전(Fork 기준)
  relay_root_id        uuid references public.games(id) on delete set null,   -- 계보 뿌리(V1)의 game id
  relay_step           int check (relay_step is null or relay_step >= 1),      -- V1 = 1
  change_summary       text check (change_summary is null or char_length(change_summary) <= 200),  -- 1바통 체인지로그
  relay_change_tags    text[] not null default '{}'
                        check (relay_change_tags <@ array['feature','rule','stage','art','balance','bugfix']),
  relay_main           boolean not null default false,             -- 현재 메인 줄기 여부
  live_at              timestamptz not null default now(),
  suspended_at         timestamptz,
  suspended_reason     text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  -- 릴레이 행은 체인지로그·단계가 있어야 한다(RR-1)
  constraint games_relay_fields_chk check (
    not is_relay or (change_summary is not null and char_length(change_summary) between 5 and 200 and relay_step is not null)
  )
);
create index if not exists games_status_idx     on public.games (status, live_at desc);
create index if not exists games_relay_root_idx on public.games (relay_root_id) where is_relay;

-- ----------------------------------------------------------------------------
-- 6. relay_votes — 릴레이 정자: 가지 버전 투표 (Phase 2 T10, 테이블만 선반영)
-- ----------------------------------------------------------------------------
create table if not exists public.relay_votes (
  id          bigserial primary key,
  game_id     uuid not null references public.games(id) on delete cascade,
  device_hash text not null,
  created_at  timestamptz not null default now(),
  unique (game_id, device_hash)
);

-- ----------------------------------------------------------------------------
-- 7. booth_positions — 광장 부스 배치 (중앙 HOT 무대 = slot 0, 링 1~8, 외곽 9~16)
--    theme 7종: arcade·rocket·candy·hotel·claw·blocks·jeongja(릴레이 정자)
-- ----------------------------------------------------------------------------
create table if not exists public.booth_positions (
  slot        int primary key check (slot between 0 and 16),
  game_id     uuid unique references public.games(id) on delete set null,
  theme       text not null default 'arcade'
              check (theme in ('arcade','rocket','candy','hotel','claw','blocks','jeongja')),
  assigned_at timestamptz not null default now(),
  pinned      boolean not null default false               -- 관리자 수동 고정
);

-- ----------------------------------------------------------------------------
-- 8. qa_reports — 자동 QA 리포트 (QA-01~12 · 점수 카드 · 클립 · 스크린샷)
-- ----------------------------------------------------------------------------
create table if not exists public.qa_reports (
  id               uuid primary key default gen_random_uuid(),
  submission_id    uuid not null references public.game_submissions(id) on delete cascade,
  verdict          text not null check (verdict in ('pass','warn','fail','error')),
  checks           jsonb not null default '[]'::jsonb,    -- [{id:'QA-01', level:'pass|warn|fail', detail:'…', ms:123}]
  score            int check (score is null or score between 0 and 100),
  score_card       jsonb,                                 -- {score:92, grade:'A', summary:'모바일 부팅 통과 · 콘솔 에러 0 · 2.1MB'}
  screenshots      jsonb not null default '{}'::jsonb,    -- {mobile:'qa-shots/…png', desktop:'…', cuts:[…]}
  clip_url         text,                                  -- QA-11 실플레이 클립(Storage qa-clips/…), allow_youtube_review=true 건만
  youtube_video_id text,                                  -- 해당 클립으로 만든 쇼츠 ID(업로드 후 운영자 기록)
  runner           text not null default 'gha',           -- gha | ai_gw | local
  duration_ms      int,
  created_at       timestamptz not null default now()
);
create index if not exists qa_reports_submission_idx on public.qa_reports (submission_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 9. shorts_drafts — 쇼츠 리뷰 초안 (T7, Phase 1.5 · 테이블만 선반영)
-- ----------------------------------------------------------------------------
create table if not exists public.shorts_drafts (
  id               uuid primary key default gen_random_uuid(),
  submission_id    uuid references public.game_submissions(id) on delete set null,
  game_id          uuid references public.games(id) on delete cascade,
  status           text not null default 'draft'
                   check (status in ('draft','previewed','approved','published','discarded')),
  clip_url         text,
  timeline         jsonb not null default '{}'::jsonb,    -- 30~38s 9:16 컷·자막·보이스 대본 타임라인 JSON
  caption          text,
  description      text,
  pinned_comment   text,
  youtube_video_id text,
  created_at       timestamptz not null default now(),
  published_at     timestamptz
);
create index if not exists shorts_drafts_status_idx on public.shorts_drafts (status, created_at desc);

-- ----------------------------------------------------------------------------
-- 10. reviews — 별점(1~5) + 태그 반응 + 한줄평(≤60자)
--     device_hash = 익명 기기 UUID의 SHA-256 해시(원문 미저장). 기기당 게임당 1건(수정=덮어쓰기)
-- ----------------------------------------------------------------------------
create table if not exists public.reviews (
  id            uuid primary key default gen_random_uuid(),
  game_id       uuid not null references public.games(id) on delete cascade,
  device_hash   text not null,
  rating        smallint not null check (rating between 1 and 5),
  reaction_tags text[] not null default '{}'
                check (reaction_tags <@ array['fun','addictive','art','mobile_awkward','bug','hard','unclear']),
  comment       text check (comment is null or char_length(comment) between 1 and 60),
  status        text not null default 'visible' check (status in ('visible','hidden','deleted')),
  report_count  int not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (game_id, device_hash)
);
create index if not exists reviews_game_idx on public.reviews (game_id, created_at desc) where status = 'visible';

-- ----------------------------------------------------------------------------
-- 11. play_events — 플레이 이벤트(익명·집계용 · 세션/기기 식별자 저장 안 함)
--     source: plaza(광장) · list(목록) · direct(직접 링크) · review(쇼츠·블로그 유입) · unknown
-- ----------------------------------------------------------------------------
create table if not exists public.play_events (
  id           bigserial primary key,
  game_id      uuid not null references public.games(id) on delete cascade,
  event        text not null check (event in ('booth_enter','play_start','play_end')),
  duration_ms  int check (duration_ms is null or duration_ms between 0 and 7200000),
  device_class text check (device_class in ('mobile','desktop','tablet','unknown')),
  source       text check (source in ('plaza','list','direct','review','unknown')),
  created_at   timestamptz not null default now()
);
create index if not exists play_events_game_time_idx on public.play_events (game_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 12. reports — 신고 (한줄평·게임·부스)
-- ----------------------------------------------------------------------------
create table if not exists public.reports (
  id            bigserial primary key,
  target_type   text not null check (target_type in ('review','game','booth')),
  target_id     text not null,                          -- review uuid / game·booth slug
  reason        text not null check (reason in ('spam_abuse','bug_malfunction','copyright','harmful_gambling','other')),
  detail        text check (detail is null or char_length(detail) <= 300),
  reporter_hash text,                                   -- 익명 기기 UUID 해시
  status        text not null default 'open' check (status in ('open','resolved','dismissed')),
  created_at    timestamptz not null default now(),
  resolved_at   timestamptz
);
create index if not exists reports_status_idx on public.reports (status, created_at desc);
create index if not exists reports_target_idx on public.reports (target_type, target_id);

-- ----------------------------------------------------------------------------
-- 13. updated_at 트리거
-- ----------------------------------------------------------------------------
drop trigger if exists trg_sub_touch on public.game_submissions;
create trigger trg_sub_touch before update on public.game_submissions
  for each row execute function public.dd_touch_updated_at();

drop trigger if exists trg_games_touch on public.games;
create trigger trg_games_touch before update on public.games
  for each row execute function public.dd_touch_updated_at();

drop trigger if exists trg_reviews_touch on public.reviews;
create trigger trg_reviews_touch before update on public.reviews
  for each row execute function public.dd_touch_updated_at();

-- ----------------------------------------------------------------------------
-- 14. 집계 뷰 v_game_stats — 게임별 오늘/7일 플레이 수 · 평균 별점 · 리뷰 수
--     security_invoker = true(PG15+): anon 직접 SELECT는 RLS(정책 없음)로 막고,
--     공개 데이터는 get_plaza() RPC(security definer)로만 내보낸다.
--     lateral 두 개로 각각 집계해 교차곱 부풀림을 피한다.
-- ----------------------------------------------------------------------------
create or replace view public.v_game_stats
with (security_invoker = true) as
select
  g.id as game_id,
  g.slug,
  coalesce(p.plays_1d, 0)            as plays_1d,
  coalesce(p.plays_7d, 0)            as plays_7d,
  coalesce(r.avg_rating, 0)          as avg_rating,
  coalesce(r.review_count, 0)        as review_count
from public.games g
left join lateral (
  select
    count(*) filter (where e.created_at > now() - interval '1 day')  as plays_1d,
    count(*) filter (where e.created_at > now() - interval '7 days') as plays_7d
  from public.play_events e
  where e.game_id = g.id and e.event = 'play_start'
) p on true
left join lateral (
  select round(avg(rv.rating)::numeric, 2) as avg_rating, count(*) as review_count
  from public.reviews rv
  where rv.game_id = g.id and rv.status = 'visible'
) r on true;

-- ----------------------------------------------------------------------------
-- 15. RLS (Row Level Security) 기본 원칙 — PRD §5.3
--   · anon: 공개 읽기(games live / booth_positions / reviews visible / relay_votes)만.
--           INSERT·UPDATE·DELETE 정책 없음 → 쓰기는 전부 security definer RPC로만.
--   · authenticated + admin_users 등록자: 전체 관리 권한(dd_is_admin()).
--   · service_role: RLS 우회(GitHub Actions QA 러너 전용 · 키는 secret에만).
--   · 비공개 테이블(game_submissions·submission_events·qa_reports·play_events·
--     reports·shorts_drafts·admin_users)은 anon SELECT 정책 없음 → 0행/거부.
-- ----------------------------------------------------------------------------
alter table public.admin_users      enable row level security;
alter table public.game_submissions enable row level security;
alter table public.submission_events enable row level security;
alter table public.games            enable row level security;
alter table public.relay_votes      enable row level security;
alter table public.booth_positions  enable row level security;
alter table public.qa_reports       enable row level security;
alter table public.shorts_drafts    enable row level security;
alter table public.reviews          enable row level security;
alter table public.play_events      enable row level security;
alter table public.reports          enable row level security;

-- 공개 읽기
drop policy if exists games_public_read   on public.games;
create policy games_public_read on public.games
  for select using (status = 'live');

drop policy if exists booths_public_read  on public.booth_positions;
create policy booths_public_read on public.booth_positions
  for select using (true);

drop policy if exists reviews_public_read on public.reviews;
create policy reviews_public_read on public.reviews
  for select using (status = 'visible');

drop policy if exists relay_votes_public_read on public.relay_votes;
create policy relay_votes_public_read on public.relay_votes
  for select using (true);

-- 관리자 전체 권한 (authenticated + admin_users)
drop policy if exists games_admin_all     on public.games;
create policy games_admin_all on public.games
  for all to authenticated using (public.dd_is_admin()) with check (public.dd_is_admin());

drop policy if exists subs_admin_all      on public.game_submissions;
create policy subs_admin_all on public.game_submissions
  for all to authenticated using (public.dd_is_admin()) with check (public.dd_is_admin());

drop policy if exists events_admin_read   on public.submission_events;
create policy events_admin_read on public.submission_events
  for select to authenticated using (public.dd_is_admin());

drop policy if exists qa_admin_all        on public.qa_reports;
create policy qa_admin_all on public.qa_reports
  for all to authenticated using (public.dd_is_admin()) with check (public.dd_is_admin());

drop policy if exists shorts_admin_all    on public.shorts_drafts;
create policy shorts_admin_all on public.shorts_drafts
  for all to authenticated using (public.dd_is_admin()) with check (public.dd_is_admin());

drop policy if exists reviews_admin_update on public.reviews;
drop policy if exists reviews_admin_all    on public.reviews;
create policy reviews_admin_all on public.reviews
  for all to authenticated using (public.dd_is_admin()) with check (public.dd_is_admin());

drop policy if exists booths_admin_write  on public.booth_positions;
create policy booths_admin_write on public.booth_positions
  for all to authenticated using (public.dd_is_admin()) with check (public.dd_is_admin());

drop policy if exists reports_admin_all   on public.reports;
create policy reports_admin_all on public.reports
  for all to authenticated using (public.dd_is_admin()) with check (public.dd_is_admin());

drop policy if exists plays_admin_update  on public.play_events;
create policy plays_admin_update on public.play_events
  for select to authenticated using (public.dd_is_admin());

drop policy if exists relay_votes_admin   on public.relay_votes;
create policy relay_votes_admin on public.relay_votes
  for all to authenticated using (public.dd_is_admin()) with check (public.dd_is_admin());

drop policy if exists admins_self         on public.admin_users;
create policy admins_self on public.admin_users
  for select to authenticated using (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 16. RPC — anon은 security definer 함수로만 읽기/쓰기 (검증·레이트리밋 내장)
-- ----------------------------------------------------------------------------

-- (1) get_plaza() — 광장 첫 화면 데이터 1회 호출(부스·오늘 지표·최신 한줄평)
create or replace function public.get_plaza()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'games', coalesce((
      select jsonb_agg(jsonb_build_object(
        'slug', g.slug,
        'title', g.title,
        'tagline', g.tagline,
        'genre', g.genre,
        'ai_tools', g.ai_tools,
        'creator', g.creator_display,
        'cover_landscape', g.cover_landscape,
        'cover_square', g.cover_square,
        'controls', g.controls,
        'review_url', g.rodang_review_url,
        'youtube_video_id', g.youtube_video_id,
        'slot', b.slot,
        'theme', b.theme,
        'live_at', g.live_at,
        'weekly_pick', g.weekly_pick,
        'is_relay', g.is_relay,
        'relay_step', g.relay_step,
        'relay_main', g.relay_main,
        'change_summary', g.change_summary,
        'relay_change_tags', g.relay_change_tags,
        'parent_slug', (select p.slug from public.games p where p.id = g.parent_game_id),
        'root_slug',   (select r.slug from public.games r where r.id = g.relay_root_id),
        'avg_rating', s.avg_rating,
        'review_count', s.review_count,
        'plays_1d', s.plays_1d,
        'plays_7d', s.plays_7d
      ) order by b.slot)
      from public.games g
      join public.booth_positions b on b.game_id = g.id
      join public.v_game_stats s on s.game_id = g.id
      where g.status = 'live'
    ), '[]'::jsonb),
    'bubbles', coalesce((
      select jsonb_agg(x) from (
        select jsonb_build_object(
          'slug', g.slug,
          'text', r.comment,
          'rating', r.rating,
          'created_at', r.created_at
        ) as x
        from public.reviews r
        join public.games g on g.id = r.game_id
        where r.status = 'visible' and r.comment is not null and g.status = 'live'
        order by r.created_at desc
        limit 12
      ) t
    ), '[]'::jsonb),
    'generated_at', now()
  );
$$;

-- (2) submit_review() — 별점·태그·한줄평 제출 (기기당 게임당 1건, 24h 덮어쓰기 규칙, 분당 5회 제한)
create or replace function public.submit_review(
  p_slug text,
  p_device uuid,
  p_rating smallint,
  p_tags text[],
  p_comment text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_game   uuid;
  v_hash   text;
  v_recent int;
  v_id     uuid;
  v_comment text;
begin
  if p_device is null then raise exception 'DEVICE_REQUIRED'; end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'INVALID_RATING'; end if;
  if p_tags is not null and not (p_tags <@ array['fun','addictive','art','mobile_awkward','bug','hard','unclear']) then
    raise exception 'INVALID_TAG';
  end if;
  v_comment := nullif(btrim(coalesce(p_comment, '')), '');
  if v_comment is not null and char_length(v_comment) > 60 then raise exception 'COMMENT_TOO_LONG'; end if;
  if v_comment ~* 'https?://|www\.|([0-9]{2,3}-?[0-9]{3,4}-?[0-9]{4})' then raise exception 'URL_OR_PHONE_NOT_ALLOWED'; end if;

  select id into v_game from public.games where slug = p_slug and status = 'live';
  if v_game is null then raise exception 'GAME_NOT_FOUND'; end if;

  v_hash := encode(digest(p_device::text, 'sha256'), 'hex');

  select count(*) into v_recent
    from public.reviews
   where device_hash = v_hash and updated_at > now() - interval '1 minute';
  if v_recent >= 5 then raise exception 'RATE_LIMITED'; end if;

  insert into public.reviews as rv (game_id, device_hash, rating, reaction_tags, comment)
  values (v_game, v_hash, p_rating, coalesce(p_tags, '{}'), v_comment)
  on conflict (game_id, device_hash) do update
     set rating        = excluded.rating,
         reaction_tags = excluded.reaction_tags,
         comment       = excluded.comment,
         status        = 'visible',
         report_count  = 0
   where rv.updated_at < now() - interval '24 hours'
      or rv.status = 'hidden'
  returning id into v_id;

  if v_id is null then
    raise exception 'ALREADY_REVIEWED_WITHIN_24H';
  end if;

  return jsonb_build_object('ok', true, 'review_id', v_id);
end
$$;

-- (3) log_play() — 플레이 이벤트(익명, 기기·세션 식별자 저장 안 함)
create or replace function public.log_play(
  p_slug text,
  p_event text,
  p_duration_ms int default null,
  p_device_class text default 'unknown',
  p_source text default 'unknown'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game uuid;
begin
  if p_event is null or p_event not in ('booth_enter','play_start','play_end') then
    raise exception 'BAD_EVENT';
  end if;
  select id into v_game from public.games where slug = p_slug and status = 'live';
  if v_game is null then raise exception 'GAME_NOT_FOUND'; end if;

  insert into public.play_events (game_id, event, duration_ms, device_class, source)
  values (
    v_game,
    p_event,
    case when p_duration_ms is not null then greatest(0, least(p_duration_ms, 7200000)) end,
    case when p_device_class in ('mobile','desktop','tablet','unknown') then p_device_class else 'unknown' end,
    case when p_source in ('plaza','list','direct','review','unknown') then p_source else 'unknown' end
  );
end
$$;

-- (4) submit_game() — 투고 접수(트랜잭션: 슬러그 중복·상태 초기값·이벤트 로그)
--     Phase 1 단순안: 커버·업로드 파일은 p_payload의 Storage 경로(또는 base64→서버 저장)로 받는다.
create or replace function public.submit_game(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id     uuid;
  v_token  text;
  v_slug   text;
  v_title  text;
  v_tags   text[];
  v_tools  text[];
begin
  if p_payload is null then raise exception 'EMPTY_PAYLOAD'; end if;
  if coalesce((p_payload->>'rights_confirmed')::boolean, false) is not true then
    raise exception 'RIGHTS_NOT_CONFIRMED';
  end if;

  v_title := btrim(coalesce(p_payload->>'title', ''));
  v_slug  := lower(btrim(coalesce(p_payload->>'slug', '')));
  if v_slug = '' and v_title <> '' then
    -- 제목에서 슬러그 자동 생성(한글 제목은 클라이언트가 영문 슬러그를 함께 보낸다)
    v_slug := regexp_replace(lower(v_title), '[^a-z0-9]+', '-', 'g');
    v_slug := trim(both '-' from v_slug);
  end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,29}$' then raise exception 'INVALID_SLUG'; end if;

  if exists (select 1 from public.games where slug = v_slug)
     or exists (select 1 from public.game_submissions where slug = v_slug and status <> 'rejected') then
    raise exception 'SLUG_TAKEN';
  end if;

  select coalesce(array_agg(value), '{}') into v_tags
    from jsonb_array_elements_text(coalesce(p_payload->'tags', '[]'::jsonb));
  select coalesce(array_agg(value), '{}') into v_tools
    from jsonb_array_elements_text(coalesce(p_payload->'ai_tools', '[]'::jsonb));

  insert into public.game_submissions (
    title, slug, tagline, description, genre, tags, controls,
    host_mode, play_url, upload_path,
    cover_landscape, cover_square, cover_portrait,
    ai_tools, creator_display, contact_email, age_rating,
    allow_youtube_review, rights_confirmed, contact_consent_expires_at
  ) values (
    v_title,
    v_slug,
    btrim(coalesce(p_payload->>'tagline', '')),
    coalesce(p_payload->>'description', ''),
    coalesce(p_payload->>'genre', ''),
    v_tags,
    coalesce(p_payload->>'controls', ''),
    coalesce(p_payload->>'host_mode', ''),
    nullif(p_payload->>'play_url', ''),
    nullif(p_payload->>'upload_path', ''),
    coalesce(p_payload->>'cover_landscape', ''),
    coalesce(p_payload->>'cover_square', ''),
    coalesce(p_payload->>'cover_portrait', ''),
    v_tools,
    btrim(coalesce(p_payload->>'creator_display', '')),
    nullif(btrim(coalesce(p_payload->>'contact_email', '')), ''),
    coalesce(p_payload->>'age_rating', 'all'),
    coalesce((p_payload->>'allow_youtube_review')::boolean, false),
    true,
    case when nullif(btrim(coalesce(p_payload->>'contact_email', '')), '') is not null
         then now() + interval '90 days' end
  )
  returning id, status_token into v_id, v_token;

  insert into public.submission_events (submission_id, from_status, to_status, actor)
  values (v_id, null, 'submitted', 'creator');

  return jsonb_build_object('token', v_token, 'status_url', '/dd-games/status/?t=' || v_token);
end
$$;

-- (5) get_submission_status() — 제출 상태 페이지용(허용 컬럼만 · 연락 이메일·내부 메모 제외)
create or replace function public.get_submission_status(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_sub  public.game_submissions;
  v_json jsonb;
begin
  if p_token is null or char_length(p_token) < 16 then raise exception 'INVALID_TOKEN'; end if;
  select * into v_sub from public.game_submissions where status_token = p_token;
  if v_sub.id is null then raise exception 'NOT_FOUND'; end if;

  v_json := jsonb_build_object(
    'slug', v_sub.slug,
    'title', v_sub.title,
    'status', v_sub.status,
    'genre', v_sub.genre,
    'allow_youtube_review', v_sub.allow_youtube_review,
    'resubmit_count', v_sub.resubmit_count,
    'created_at', v_sub.created_at,
    'updated_at', v_sub.updated_at,
    'reviewed_at', v_sub.reviewed_at,
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'from_status', e.from_status, 'to_status', e.to_status,
        'actor', e.actor, 'note', e.note, 'created_at', e.created_at
      ) order by e.created_at)
      from public.submission_events e where e.submission_id = v_sub.id
    ), '[]'::jsonb),
    'qa_reports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'verdict', q.verdict, 'score', q.score, 'score_card', q.score_card,
        'checks', q.checks, 'screenshots', q.screenshots, 'clip_url', q.clip_url,
        'created_at', q.created_at
      ) order by q.created_at desc)
      from public.qa_reports q where q.submission_id = v_sub.id
    ), '[]'::jsonb)
  );
  return v_json;
end
$$;

-- (6) report_target() — 신고 접수 (한줄평 2건 이상이면 자동 숨김)
create or replace function public.report_target(
  p_target_type text,
  p_target_id text,
  p_reason text,
  p_detail text default null,
  p_device uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash   text;
  v_id     bigint;
  v_review uuid;
begin
  if p_target_type is null or p_target_type not in ('review','game','booth') then raise exception 'BAD_TARGET_TYPE'; end if;
  if p_reason is null or p_reason not in ('spam_abuse','bug_malfunction','copyright','harmful_gambling','other') then
    raise exception 'BAD_REASON';
  end if;
  if p_target_id is null or char_length(p_target_id) = 0 then raise exception 'TARGET_REQUIRED'; end if;
  if p_detail is not null and char_length(p_detail) > 300 then raise exception 'DETAIL_TOO_LONG'; end if;

  v_hash := case when p_device is not null then encode(digest(p_device::text, 'sha256'), 'hex') end;

  insert into public.reports (target_type, target_id, reason, detail, reporter_hash)
  values (p_target_type, p_target_id, p_reason, nullif(btrim(coalesce(p_detail, '')), ''), v_hash)
  returning id into v_id;

  if p_target_type = 'review' then
    begin
      v_review := p_target_id::uuid;
    exception when invalid_text_representation then
      v_review := null;
    end;
    if v_review is not null then
      update public.reviews
         set report_count = report_count + 1,
             status = case when report_count + 1 >= 2 and status = 'visible' then 'hidden' else status end
       where id = v_review;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'report_id', v_id);
end
$$;

-- ----------------------------------------------------------------------------
-- 17. 실행 권한 — security definer 함수는 public 실행을 회수하고 anon·authenticated에만 허용
--     (내부 헬퍼 dd_is_admin은 RLS 정책 평가용이라 authenticated에 유지)
-- ----------------------------------------------------------------------------
revoke all on function public.get_plaza() from public;
revoke all on function public.submit_review(text, uuid, smallint, text[], text) from public;
revoke all on function public.log_play(text, text, int, text, text) from public;
revoke all on function public.submit_game(jsonb) from public;
revoke all on function public.get_submission_status(text) from public;
revoke all on function public.report_target(text, text, text, text, uuid) from public;

grant execute on function public.get_plaza() to anon, authenticated;
grant execute on function public.submit_review(text, uuid, smallint, text[], text) to anon, authenticated;
grant execute on function public.log_play(text, text, int, text, text) to anon, authenticated;
grant execute on function public.submit_game(jsonb) to anon, authenticated;
grant execute on function public.get_submission_status(text) to anon, authenticated;
grant execute on function public.report_target(text, text, text, text, uuid) to anon, authenticated;

-- service_role(서버·QA 러너): 모든 테이블·함수 전체 권한 (Supabase 기본 role)
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema public to service_role;
    grant all on all tables in schema public to service_role;
    grant all on all sequences in schema public to service_role;
    grant execute on all functions in schema public to service_role;
  end if;
end
$$;

-- ============================================================================
-- 끝. 다음 파일: supabase/002_seed_games.sql (부스 슬롯 0~16 + 시드 8종)
-- ============================================================================
