-- ============================================================================
-- DD 게임즈 (DD Games) — 실서비스 파이프라인 스키마 v1 (2027-01-02)
-- 파일: supabase/010_dd_pipeline.sql
-- 대상: Supabase 프로젝트 `rodangdong-games` (waevdbksckdgdnazmtkl)
--
-- 원칙
--   · 기존 `public.leaderboards`(게임별 리더보드)·`game_feedback` 은 절대 건드리지 않는다.
--   · 신규 객체는 전부 `dd_` 접두사 (테이블 6 · 뷰 1 · RPC 2 · 시퀀스 1).
--   · 재실행 안전(idempotent): if not exists / drop policy if exists / create or replace.
--   · 앞선 001_dd_games_schema.sql(미적용 프로토타입안)은 실행하지 않는다 — 이 파일이 실적용본.
--
-- 상태 머신(dd_submissions.status)
--   pending(신청) → qa_running(QA 중) → qa_passed | qa_failed → approved(라이브 입점) | rejected(반려)
--   · 승인(dd_review_submission 'approved')은 dd_qa_runs.passed=true 기록이 있어야만 가능.
--   · 승인 시 dd_games 에 라이브 게임 행을 upsert (status='live').
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 0. 공통 updated_at 트리거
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
-- 1. dd_admins — 관리자 화이트리스트 (이메일 기준 + 로그인 후 user_id 자동 연결)
--    junsia694@gmail.com 을 관리자로 등록한다.
-- ----------------------------------------------------------------------------
create table if not exists public.dd_admins (
  email      text primary key check (email = lower(email)),
  user_id    uuid unique references auth.users(id) on delete set null,
  note       text,
  created_at timestamptz not null default now()
);

insert into public.dd_admins (email, note)
values ('junsia694@gmail.com', 'owner · DD 게임즈 관리자')
on conflict (email) do nothing;

update public.dd_admins a
   set user_id = u.id
  from auth.users u
 where a.user_id is null
   and lower(u.email) = a.email;

create or replace function public.dd_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.dd_admins a
    where (a.user_id is not null and a.user_id = auth.uid())
       or (a.email = lower(coalesce(auth.jwt() ->> 'email', '')))
  );
$$;

-- ----------------------------------------------------------------------------
-- 2. dd_submissions — 신청·업데이트 큐
--    game_payload: {slug,title,short,tagline,description,genre,tags[],controls,play_url,
--                   poster_url,cover,orientation,ai_tools[],creator,allow_youtube_review}
-- ----------------------------------------------------------------------------
create table if not exists public.dd_submissions (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  game_payload  jsonb not null default '{}'::jsonb,
  status        text not null default 'pending'
                check (status in ('pending','qa_running','qa_passed','qa_failed','approved','rejected')),
  reject_reason text check (reject_reason is null or char_length(reject_reason) <= 300),
  submitted_at  timestamptz not null default now(),
  reviewed_at   timestamptz,
  reviewed_by   uuid references auth.users(id) on delete set null,
  admin_note    text check (admin_note is null or char_length(admin_note) <= 500),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists dd_submissions_owner_idx  on public.dd_submissions (owner_id, submitted_at desc);
create index if not exists dd_submissions_status_idx on public.dd_submissions (status, submitted_at);

-- ----------------------------------------------------------------------------
-- 3. dd_games — 승인된 라이브 게임 메타 (오락실 본체가 읽는 원천)
-- ----------------------------------------------------------------------------
create sequence if not exists public.dd_certificate_seq;

create table if not exists public.dd_games (
  id                   uuid primary key default gen_random_uuid(),
  slug                 text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,29}$'),
  owner_id             uuid references auth.users(id) on delete set null,
  title                text not null check (char_length(title) between 1 and 40),
  short                text not null default '' check (char_length(short) <= 24),
  tagline              text not null default '' check (char_length(tagline) <= 80),
  description          text not null default '' check (char_length(description) <= 2000),
  genre                text not null
                       check (genre in ('arcade','puzzle','casual','action','strategy','simulation','rhythm','other')),
  tags                 text[] not null default '{}',
  controls             text not null default '' check (char_length(controls) <= 200),
  play_url             text not null check (play_url ~ '^https://'),
  poster_url           text check (poster_url is null or poster_url ~ '^https://'),
  cover                text,
  orientation          text not null default 'any' check (orientation in ('portrait','landscape','any')),
  ai_tools             text[] not null default '{}',
  creator              text not null default '' check (char_length(creator) <= 24),
  allow_youtube_review boolean not null default false,
  certificate_no       text unique,
  status               text not null default 'live' check (status in ('live','suspended','removed')),
  weekly_pick          boolean not null default false,
  submission_id        uuid references public.dd_submissions(id) on delete set null,
  approved_at          timestamptz not null default now(),
  live_at              timestamptz not null default now(),
  admin_note           text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists dd_games_status_idx on public.dd_games (status, live_at desc);
create index if not exists dd_games_owner_idx  on public.dd_games (owner_id);

-- ----------------------------------------------------------------------------
-- 4. dd_qa_runs — 자동 QA 실측 결과 (scripts/auto_qa.py)
-- ----------------------------------------------------------------------------
create table if not exists public.dd_qa_runs (
  id                   uuid primary key default gen_random_uuid(),
  submission_id        uuid not null references public.dd_submissions(id) on delete cascade,
  score                int not null check (score between 0 and 100),
  passed               boolean not null default false,
  fps_avg              numeric(7,1),
  console_errors       int not null default 0 check (console_errors >= 0),
  load_ms              int check (load_ms is null or load_ms >= 0),
  mobile_ok            boolean not null default false,
  orientation_detected text check (orientation_detected is null or char_length(orientation_detected) <= 20),
  report_json          jsonb not null default '{}'::jsonb,
  runner               text not null default 'local',
  checked_at           timestamptz not null default now()
);
create index if not exists dd_qa_runs_sub_idx on public.dd_qa_runs (submission_id, checked_at desc);

-- ----------------------------------------------------------------------------
-- 5. dd_play_events — 플레이 지표 (익명 허용 · start/end/ping)
-- ----------------------------------------------------------------------------
create table if not exists public.dd_play_events (
  id           bigserial primary key,
  game_id      uuid not null references public.dd_games(id) on delete cascade,
  user_id      uuid references auth.users(id) on delete set null,
  session_key  text not null check (char_length(session_key) between 8 and 64),
  event        text not null check (event in ('start','end','ping')),
  duration_sec int check (duration_sec is null or duration_sec between 0 and 7200),
  source       text check (source is null or char_length(source) <= 24),
  created_at   timestamptz not null default now()
);
create index if not exists dd_play_events_game_time_idx on public.dd_play_events (game_id, created_at desc);
create unique index if not exists dd_play_events_session_event_idx
  on public.dd_play_events (session_key, event) where event in ('start','end');

-- ----------------------------------------------------------------------------
-- 6. dd_reviews — 별점·한줄평 (로그인 유저 작성 · 게임당 1인 1건)
-- ----------------------------------------------------------------------------
create table if not exists public.dd_reviews (
  id          uuid primary key default gen_random_uuid(),
  game_id     uuid not null references public.dd_games(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  author_name text not null default '' check (char_length(author_name) <= 40),
  rating      smallint not null check (rating between 1 and 5),
  comment     text check (comment is null or char_length(comment) between 1 and 200),
  status      text not null default 'visible' check (status in ('visible','hidden')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (game_id, user_id)
);
create index if not exists dd_reviews_game_idx on public.dd_reviews (game_id, created_at desc) where status = 'visible';

-- ----------------------------------------------------------------------------
-- 7. updated_at 트리거
-- ----------------------------------------------------------------------------
drop trigger if exists trg_dd_submissions_touch on public.dd_submissions;
create trigger trg_dd_submissions_touch before update on public.dd_submissions
  for each row execute function public.dd_touch_updated_at();

drop trigger if exists trg_dd_games_touch on public.dd_games;
create trigger trg_dd_games_touch before update on public.dd_games
  for each row execute function public.dd_touch_updated_at();

drop trigger if exists trg_dd_reviews_touch on public.dd_reviews;
create trigger trg_dd_reviews_touch before update on public.dd_reviews
  for each row execute function public.dd_touch_updated_at();

-- ----------------------------------------------------------------------------
-- 8. v_dd_game_metrics — 게임별 지표 뷰 (라이브 게임만 노출)
--    plays_total · unique_players · avg_duration_sec · rating_avg · rating_count · plays_today
--    뷰 소유자(postgres) 권한으로 집계하므로 anon/authenticated 는 집계값만 읽는다.
-- ----------------------------------------------------------------------------
create or replace view public.v_dd_game_metrics as
select
  g.id                                                                        as game_id,
  g.slug                                                                      as slug,
  coalesce(p.plays_total, 0)::int                                             as plays_total,
  coalesce(p.unique_players, 0)::int                                          as unique_players,
  round(coalesce(p.avg_duration_sec, 0)::numeric, 1)                          as avg_duration_sec,
  coalesce(r.rating_avg, 0)::numeric(3,2)                                     as rating_avg,
  coalesce(r.rating_count, 0)::int                                            as rating_count,
  coalesce(p.plays_today, 0)::int                                             as plays_today,
  coalesce(p.plays_7d, 0)::int                                                as plays_7d,
  p.last_played_at                                                            as last_played_at
from public.dd_games g
left join lateral (
  select
    count(*) filter (where e.event = 'start')                                                       as plays_total,
    count(distinct coalesce(e.user_id::text, 's:' || e.session_key)) filter (where e.event = 'start') as unique_players,
    avg(e.duration_sec) filter (where e.event = 'end' and e.duration_sec is not null)               as avg_duration_sec,
    count(*) filter (where e.event = 'start'
                       and e.created_at >= date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul') as plays_today,
    count(*) filter (where e.event = 'start' and e.created_at > now() - interval '7 days')          as plays_7d,
    max(e.created_at) filter (where e.event = 'start')                                              as last_played_at
  from public.dd_play_events e
  where e.game_id = g.id
) p on true
left join lateral (
  select round(avg(rv.rating)::numeric, 2) as rating_avg, count(*) as rating_count
  from public.dd_reviews rv
  where rv.game_id = g.id and rv.status = 'visible'
) r on true
where g.status = 'live';

-- ----------------------------------------------------------------------------
-- 9. RLS
-- ----------------------------------------------------------------------------
alter table public.dd_admins      enable row level security;
alter table public.dd_submissions enable row level security;
alter table public.dd_games       enable row level security;
alter table public.dd_qa_runs     enable row level security;
alter table public.dd_play_events enable row level security;
alter table public.dd_reviews     enable row level security;

-- dd_admins: 본인 행(또는 본인 이메일) 읽기 + 관리자 전체
drop policy if exists dd_admins_self_read on public.dd_admins;
create policy dd_admins_self_read on public.dd_admins
  for select to authenticated
  using (user_id = auth.uid() or email = lower(coalesce(auth.jwt() ->> 'email', '')));

drop policy if exists dd_admins_admin_all on public.dd_admins;
create policy dd_admins_admin_all on public.dd_admins
  for all to authenticated using (public.dd_is_admin()) with check (public.dd_is_admin());

-- dd_games: 공개는 live 만 · 관리자 전체
drop policy if exists dd_games_public_read on public.dd_games;
create policy dd_games_public_read on public.dd_games
  for select to anon, authenticated using (status = 'live');

drop policy if exists dd_games_admin_all on public.dd_games;
create policy dd_games_admin_all on public.dd_games
  for all to authenticated using (public.dd_is_admin()) with check (public.dd_is_admin());

-- dd_submissions: 로그인 개발자 본인 것만 (INSERT/SELECT/UPDATE-pending) · 관리자 전체
drop policy if exists dd_submissions_owner_select on public.dd_submissions;
create policy dd_submissions_owner_select on public.dd_submissions
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists dd_submissions_owner_insert on public.dd_submissions;
create policy dd_submissions_owner_insert on public.dd_submissions
  for insert to authenticated
  with check (owner_id = auth.uid() and status = 'pending'
              and reviewed_at is null and reviewed_by is null and reject_reason is null);

drop policy if exists dd_submissions_owner_update on public.dd_submissions;
create policy dd_submissions_owner_update on public.dd_submissions
  for update to authenticated
  using (owner_id = auth.uid() and status = 'pending')
  with check (owner_id = auth.uid() and status = 'pending'
              and reviewed_at is null and reviewed_by is null);

drop policy if exists dd_submissions_admin_all on public.dd_submissions;
create policy dd_submissions_admin_all on public.dd_submissions
  for all to authenticated using (public.dd_is_admin()) with check (public.dd_is_admin());

-- dd_qa_runs: 본인 신청 건의 QA 결과 SELECT · 관리자 전체
drop policy if exists dd_qa_runs_owner_select on public.dd_qa_runs;
create policy dd_qa_runs_owner_select on public.dd_qa_runs
  for select to authenticated
  using (exists (select 1 from public.dd_submissions s where s.id = dd_qa_runs.submission_id and s.owner_id = auth.uid()));

drop policy if exists dd_qa_runs_admin_all on public.dd_qa_runs;
create policy dd_qa_runs_admin_all on public.dd_qa_runs
  for all to authenticated using (public.dd_is_admin()) with check (public.dd_is_admin());

-- dd_play_events: 익명 INSERT 허용(라이브 게임만 · user_id 는 null 또는 본인) · 관리자 SELECT
drop policy if exists dd_play_events_public_insert on public.dd_play_events;
create policy dd_play_events_public_insert on public.dd_play_events
  for insert to anon, authenticated
  with check ((user_id is null or user_id = auth.uid())
              and exists (select 1 from public.dd_games g where g.id = game_id and g.status = 'live'));

drop policy if exists dd_play_events_admin_select on public.dd_play_events;
create policy dd_play_events_admin_select on public.dd_play_events
  for select to authenticated using (public.dd_is_admin());

-- dd_reviews: 공개 SELECT(visible) · 로그인 유저 본인 INSERT/UPDATE · 관리자 전체
drop policy if exists dd_reviews_public_read on public.dd_reviews;
create policy dd_reviews_public_read on public.dd_reviews
  for select to anon, authenticated using (status = 'visible');

drop policy if exists dd_reviews_owner_insert on public.dd_reviews;
create policy dd_reviews_owner_insert on public.dd_reviews
  for insert to authenticated
  with check (user_id = auth.uid() and status = 'visible'
              and exists (select 1 from public.dd_games g where g.id = game_id and g.status = 'live'));

drop policy if exists dd_reviews_owner_update on public.dd_reviews;
create policy dd_reviews_owner_update on public.dd_reviews
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and status = 'visible');

drop policy if exists dd_reviews_admin_all on public.dd_reviews;
create policy dd_reviews_admin_all on public.dd_reviews
  for all to authenticated using (public.dd_is_admin()) with check (public.dd_is_admin());

-- ----------------------------------------------------------------------------
-- 10. RPC
-- ----------------------------------------------------------------------------

-- (1) dd_review_submission(submission_id, decision, reason) — 관리자 승인/반려
--     · rejected: reason 필수
--     · approved: dd_qa_runs.passed=true 기록이 있어야 가능 → dd_games upsert(status='live')
create or replace function public.dd_review_submission(
  p_submission_id uuid,
  p_decision text,
  p_reason text default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub      public.dd_submissions;
  v_pl       jsonb;
  v_slug     text;
  v_existing public.dd_games;
  v_game_id  uuid;
  v_cert     text;
  v_reason   text := nullif(btrim(coalesce(p_reason, '')), '');
  v_note     text := nullif(btrim(coalesce(p_note, '')), '');
  v_tools    text[];
  v_tags     text[];
begin
  if not public.dd_is_admin() then raise exception 'ADMIN_ONLY'; end if;
  if p_decision is null or p_decision not in ('approved', 'rejected') then raise exception 'BAD_DECISION'; end if;

  select * into v_sub from public.dd_submissions where id = p_submission_id for update;
  if v_sub.id is null then raise exception 'SUBMISSION_NOT_FOUND'; end if;
  if v_sub.status in ('approved', 'rejected') then raise exception 'ALREADY_REVIEWED'; end if;

  if p_decision = 'rejected' then
    if v_reason is null then raise exception 'REASON_REQUIRED'; end if;
    update public.dd_submissions
       set status = 'rejected', reject_reason = v_reason, reviewed_at = now(), reviewed_by = auth.uid(),
           admin_note = coalesce(v_note, admin_note)
     where id = p_submission_id;
    return jsonb_build_object('ok', true, 'decision', 'rejected', 'submission_id', p_submission_id, 'reason', v_reason);
  end if;

  -- 승인: 자동 QA 통과 기록 필수
  if not exists (select 1 from public.dd_qa_runs q where q.submission_id = p_submission_id and q.passed) then
    raise exception 'QA_NOT_PASSED';
  end if;

  v_pl := coalesce(v_sub.game_payload, '{}'::jsonb);
  v_slug := lower(btrim(coalesce(v_pl ->> 'slug', '')));
  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,29}$' then raise exception 'INVALID_SLUG'; end if;

  select * into v_existing from public.dd_games where slug = v_slug;
  if v_existing.id is not null and v_existing.owner_id is distinct from v_sub.owner_id then
    raise exception 'SLUG_TAKEN';
  end if;

  select coalesce(array_agg(x), '{}') into v_tools
    from jsonb_array_elements_text(coalesce(v_pl -> 'ai_tools', '[]'::jsonb)) x;
  select coalesce(array_agg(x), '{}') into v_tags
    from jsonb_array_elements_text(coalesce(v_pl -> 'tags', '[]'::jsonb)) x;

  v_cert := coalesce(v_existing.certificate_no,
                     'DD-' || to_char(now() at time zone 'Asia/Seoul', 'YYYY') || '-'
                     || lpad(nextval('public.dd_certificate_seq')::text, 4, '0'));

  insert into public.dd_games as g (
    slug, owner_id, title, short, tagline, description, genre, tags, controls,
    play_url, poster_url, cover, orientation, ai_tools, creator, allow_youtube_review,
    certificate_no, status, submission_id, approved_at, live_at, admin_note
  ) values (
    v_slug,
    v_sub.owner_id,
    left(btrim(coalesce(v_pl ->> 'title', v_slug)), 40),
    left(btrim(coalesce(v_pl ->> 'short', '')), 24),
    left(btrim(coalesce(v_pl ->> 'tagline', '')), 80),
    left(coalesce(v_pl ->> 'description', ''), 2000),
    coalesce(nullif(v_pl ->> 'genre', ''), 'casual'),
    v_tags,
    left(coalesce(v_pl ->> 'controls', ''), 200),
    btrim(coalesce(v_pl ->> 'play_url', '')),
    nullif(btrim(coalesce(v_pl ->> 'poster_url', '')), ''),
    nullif(btrim(coalesce(v_pl ->> 'cover', '')), ''),
    coalesce(nullif(v_pl ->> 'orientation', ''), 'any'),
    v_tools,
    left(btrim(coalesce(v_pl ->> 'creator', '')), 24),
    coalesce((v_pl ->> 'allow_youtube_review')::boolean, false),
    v_cert,
    'live',
    p_submission_id,
    now(),
    now(),
    v_note
  )
  on conflict (slug) do update set
    title                = excluded.title,
    short                = excluded.short,
    tagline              = excluded.tagline,
    description          = excluded.description,
    genre                = excluded.genre,
    tags                 = excluded.tags,
    controls             = excluded.controls,
    play_url             = excluded.play_url,
    poster_url           = excluded.poster_url,
    cover                = excluded.cover,
    orientation          = excluded.orientation,
    ai_tools             = excluded.ai_tools,
    creator              = excluded.creator,
    allow_youtube_review = excluded.allow_youtube_review,
    status               = 'live',
    submission_id        = excluded.submission_id,
    approved_at          = now(),
    live_at              = now(),
    admin_note           = coalesce(excluded.admin_note, g.admin_note)
  returning id, certificate_no into v_game_id, v_cert;

  update public.dd_submissions
     set status = 'approved', reject_reason = null, reviewed_at = now(), reviewed_by = auth.uid(),
         admin_note = coalesce(v_note, admin_note)
   where id = p_submission_id;

  return jsonb_build_object('ok', true, 'decision', 'approved', 'submission_id', p_submission_id,
                            'game_id', v_game_id, 'slug', v_slug, 'certificate_no', v_cert);
end
$$;

-- (2) dd_attach_qa_run(submission_id, result) — 자동 QA 결과 1건 적재 + 신청 상태 갱신(관리자 전용)
--     result: {score, passed, fps_avg, console_errors, load_ms, mobile_ok, orientation_detected, report_json, runner}
create or replace function public.dd_attach_qa_run(
  p_submission_id uuid,
  p_result jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub    public.dd_submissions;
  v_id     uuid;
  v_passed boolean := coalesce((p_result ->> 'passed')::boolean, false);
  v_score  int := greatest(0, least(100, coalesce((p_result ->> 'score')::int, 0)));
  v_status text;
begin
  if not public.dd_is_admin() then raise exception 'ADMIN_ONLY'; end if;
  if p_result is null then raise exception 'EMPTY_RESULT'; end if;

  select * into v_sub from public.dd_submissions where id = p_submission_id for update;
  if v_sub.id is null then raise exception 'SUBMISSION_NOT_FOUND'; end if;

  insert into public.dd_qa_runs (
    submission_id, score, passed, fps_avg, console_errors, load_ms, mobile_ok,
    orientation_detected, report_json, runner
  ) values (
    p_submission_id,
    v_score,
    v_passed,
    nullif(p_result ->> 'fps_avg', '')::numeric,
    coalesce((p_result ->> 'console_errors')::int, 0),
    nullif(p_result ->> 'load_ms', '')::int,
    coalesce((p_result ->> 'mobile_ok')::boolean, false),
    nullif(p_result ->> 'orientation_detected', ''),
    coalesce(p_result -> 'report_json', p_result, '{}'::jsonb),
    coalesce(nullif(p_result ->> 'runner', ''), 'local')
  ) returning id into v_id;

  v_status := case when v_passed then 'qa_passed' else 'qa_failed' end;
  if v_sub.status not in ('approved', 'rejected') then
    update public.dd_submissions set status = v_status where id = p_submission_id;
  end if;

  return jsonb_build_object('ok', true, 'qa_run_id', v_id, 'passed', v_passed,
                            'score', v_score, 'submission_status', v_status);
end
$$;

-- ----------------------------------------------------------------------------
-- 11. 권한
-- ----------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;

grant select on public.dd_games to anon, authenticated;
grant select on public.dd_reviews to anon, authenticated;
grant insert on public.dd_play_events to anon, authenticated;
grant usage, select on sequence public.dd_play_events_id_seq to anon, authenticated;
grant select, insert, update on public.dd_submissions to authenticated;
grant select on public.dd_qa_runs to authenticated;
grant insert, update on public.dd_reviews to authenticated;
grant select on public.dd_admins to authenticated;
grant select on public.v_dd_game_metrics to anon, authenticated;

revoke all on function public.dd_review_submission(uuid, text, text, text) from public;
revoke all on function public.dd_attach_qa_run(uuid, jsonb) from public;
revoke all on function public.dd_is_admin() from public;
grant execute on function public.dd_review_submission(uuid, text, text, text) to authenticated;
grant execute on function public.dd_attach_qa_run(uuid, jsonb) to authenticated;
grant execute on function public.dd_is_admin() to anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on all tables in schema public to service_role;
    grant all on all sequences in schema public to service_role;
    grant execute on all functions in schema public to service_role;
  end if;
end
$$;

-- ============================================================================
-- 끝. 검증 SQL 예시
--   select tablename from pg_tables where schemaname='public' and tablename like 'dd\_%';        -- 6개
--   select proname  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--    where n.nspname='public' and proname like 'dd\_%';                                         -- 4개(+touch)
--   select * from public.dd_admins;                                                             -- junsia694@gmail.com
--   select * from public.v_dd_game_metrics;                                                     -- 0행(빈 오락실)
-- ============================================================================
