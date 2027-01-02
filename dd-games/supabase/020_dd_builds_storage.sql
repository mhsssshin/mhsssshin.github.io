-- ============================================================================
-- DD 게임즈 (DD Games) — .zip 빌드 업로드 · 불변 스냅샷 · 격리 호스팅 · 생명주기 상태 머신
-- 파일: supabase/020_dd_builds_storage.sql
-- 대상: Supabase 프로젝트 `rodangdong-games` (waevdbksckdgdnazmtkl)
-- 적용: 2027-01-03 (010_dd_pipeline.sql 다음 · 재실행 안전 idempotent)
--
-- 원칙
--   · 기존 데이터 무손상: dd_submissions 3건(approved) · dd_games 3행 · dd_qa_runs · leaderboards · game_feedback 무변경.
--   · 신규 컬럼은 전부 nullable/default — 기존 레거시(URL 제출) 행은 submission_kind='url' 로 그대로 동작.
--   · 빌드는 불변(immutable): 업로드마다 (slug, version) 스냅샷 1행이 dd_builds 에 생기고 수정·덮어쓰기 정책은 없다.
--
-- 생명주기 (크레이지게임즈·Poki 표준)
--   dd_submissions.status
--     draft ──(zip·커버 업로드 + 제출)──▶ submitted ──1차 auto_qa──▶ qa_passed | qa_failed
--     qa_passed ──2차 ai_gw 심층 심사──▶ in_review ──관리자 최종──▶ approved(라이브) | rejected(사유 필수)
--     qa_failed / rejected ──▶ (새 버전 v{n+1} 으로) 재제출
--     (레거시 호환: pending ≒ submitted, qa_running)
--   dd_builds.status  submitted → qa_passed|qa_failed → in_review → live | rejected ,  이전 live → archived
--   업데이트(v2): 기존 live v1 은 그대로 서비스되다가, v2 가 approved 되는 순간
--                 dd_games.play_url 이 격리 URL /g/{slug}/v2/ 로 원자적 스위칭(v1 → archived).
--
-- 흐름
--   1) 개발자: dd_next_build_version(slug) → v{n}
--   2) 브라우저가 Storage `dd-builds` 에 {owner_id}/{slug}/v{n}/build.zip 업로드(인증 · 본인 폴더만)
--      커버 3규격을 `dd-covers` 에 {owner_id}/{slug}/v{n}/cover-{wide,portrait,square}.webp 업로드
--   3) dd_submissions INSERT/UPDATE (status='submitted' · build_version · build_zip_path · 커버 URL …)
--      → BEFORE 트리거 dd_register_build() 가 dd_builds 스냅샷 1행을 만들고 build_id 를 채운다
--   4) 1차 auto_qa.py 가 zip 을 받아 압축 해제 → 로컬 격리 폴더에서 실측 → dd_attach_qa_run → qa_passed|qa_failed
--   5) 2차 ai_gw 심사 결과 적재 후 dd_mark_in_review → in_review
--   6) 관리자 승인 dd_review_submission → dd_games.play_url = https://ddgames-play.pages.dev/g/{slug}/v{n}/
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. dd_builds — 불변 빌드 스냅샷(버전별 1행)
-- ----------------------------------------------------------------------------
create table if not exists public.dd_builds (
  id                  uuid primary key default gen_random_uuid(),
  submission_id       uuid references public.dd_submissions(id) on delete set null,
  owner_id            uuid not null references auth.users(id) on delete cascade,
  slug                text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,29}$'),
  version             int  not null check (version between 1 and 9999),
  build_zip_path      text not null unique check (char_length(build_zip_path) between 8 and 300),
  zip_bytes           bigint check (zip_bytes is null or zip_bytes between 1 and 26214400),
  zip_sha256          text check (zip_sha256 is null or zip_sha256 ~ '^[0-9a-f]{64}$'),
  file_count          int check (file_count is null or file_count between 1 and 2000),
  uncompressed_bytes  bigint check (uncompressed_bytes is null or uncompressed_bytes between 1 and 209715200),
  cover_wide_url      text check (cover_wide_url is null or cover_wide_url ~ '^https://'),
  cover_portrait_url  text check (cover_portrait_url is null or cover_portrait_url ~ '^https://'),
  cover_square_url    text check (cover_square_url is null or cover_square_url ~ '^https://'),
  hosted_url          text check (hosted_url is null or hosted_url ~ '^https://'),
  status              text not null default 'submitted'
                      check (status in ('submitted','qa_passed','qa_failed','in_review','live','rejected','archived')),
  created_at          timestamptz not null default now(),
  published_at        timestamptz,
  archived_at         timestamptz,
  unique (slug, version)
);
-- BEFORE INSERT 트리거가 dd_submissions 행보다 먼저 dd_builds 를 넣으므로 FK 는 트랜잭션 끝에 검사(지연 제약).
alter table public.dd_builds drop constraint if exists dd_builds_submission_id_fkey;
alter table public.dd_builds
  add constraint dd_builds_submission_id_fkey
  foreign key (submission_id) references public.dd_submissions(id)
  on delete set null deferrable initially deferred;
create index if not exists dd_builds_submission_idx on public.dd_builds (submission_id);
create index if not exists dd_builds_slug_status_idx on public.dd_builds (slug, status);
create index if not exists dd_builds_owner_idx on public.dd_builds (owner_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 2. dd_submissions — 생명주기 상태 확장 + 빌드 컬럼(레거시 URL 행은 null 유지)
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'dd_submissions_status_check') then
    alter table public.dd_submissions drop constraint dd_submissions_status_check;
  end if;
  alter table public.dd_submissions add constraint dd_submissions_status_check
    check (status in ('draft','submitted','pending','qa_running','qa_passed','qa_failed','in_review','approved','rejected'));
end
$$;

alter table public.dd_submissions
  add column if not exists submission_kind          text not null default 'url',
  add column if not exists build_id                 uuid references public.dd_builds(id) on delete set null,
  add column if not exists build_version            int,
  add column if not exists build_zip_path           text,
  add column if not exists build_zip_sha256         text,
  add column if not exists build_zip_bytes          bigint,
  add column if not exists build_file_count          int,
  add column if not exists build_uncompressed_bytes bigint,
  add column if not exists cover_wide_url           text,
  add column if not exists cover_portrait_url       text,
  add column if not exists cover_square_url         text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'dd_submissions_kind_chk') then
    alter table public.dd_submissions
      add constraint dd_submissions_kind_chk check (submission_kind in ('url','zip'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'dd_submissions_build_version_chk') then
    alter table public.dd_submissions
      add constraint dd_submissions_build_version_chk check (build_version is null or build_version between 1 and 9999);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'dd_submissions_build_zip_path_chk') then
    alter table public.dd_submissions
      add constraint dd_submissions_build_zip_path_chk check (build_zip_path is null or char_length(build_zip_path) between 8 and 300);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'dd_submissions_zip_requires_version') then
    alter table public.dd_submissions
      add constraint dd_submissions_zip_requires_version check (build_zip_path is null or build_version is not null);
  end if;
end
$$;

create index if not exists dd_submissions_build_id_idx on public.dd_submissions (build_id) where build_id is not null;

-- ----------------------------------------------------------------------------
-- 3. dd_games — 현재 라이브 빌드 포인터 · 커버 3규격
-- ----------------------------------------------------------------------------
alter table public.dd_games
  add column if not exists live_build_id        uuid references public.dd_builds(id) on delete set null,
  add column if not exists build_version        int,
  add column if not exists build_zip_path       text,
  add column if not exists cover_wide_url       text,
  add column if not exists cover_portrait_url   text,
  add column if not exists cover_square_url     text;

-- ----------------------------------------------------------------------------
-- 4. 격리 오리진(샌드박스 호스트) 주소 규칙
--    Cloudflare Pages `ddgames-play` = ddgames-kr.pages.dev 와 다른 사이트(pages.dev 는 PSL private suffix).
--    v{n} 경로가 박혀 있어 불변 — 새 버전 승인 전까지 기존 라이브 URL 은 바뀌지 않는다.
-- ----------------------------------------------------------------------------
create or replace function public.dd_isolated_play_url(p_slug text, p_version int)
returns text
language sql
immutable
as $$
  select 'https://ddgames-play.pages.dev/g/' || lower(btrim(p_slug)) || '/v' || p_version::text || '/';
$$;

-- ----------------------------------------------------------------------------
-- 5. dd_next_build_version(p_slug) — 다음 불변 버전 번호(slug 전역 기준 · 인증 사용자)
-- ----------------------------------------------------------------------------
create or replace function public.dd_next_build_version(p_slug text)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select greatest(
    coalesce((select max(version) from public.dd_builds where slug = lower(btrim(coalesce(p_slug, '')))), 0),
    coalesce((select max(build_version) from public.dd_submissions
              where lower(coalesce(game_payload ->> 'slug', '')) = lower(btrim(coalesce(p_slug, '')))
                and build_version is not null), 0)
  ) + 1;
$$;

-- ----------------------------------------------------------------------------
-- 6. dd_register_build() — dd_submissions 가 'submitted' 가 되는 순간 dd_builds 스냅샷 등록
--    · INSERT(submitted + build_zip_path) 또는 UPDATE(draft → submitted) 에서 동작.
--    · 경로는 반드시 본인 소유 폴더 {owner_id}/{slug}/v{version}/… 여야 한다(남의 폴더/다른 버전 도용 차단).
--    · 이미 build_id 가 있으면 아무것도 하지 않는다(불변 — 덮어쓰기 불가).
--    · (slug, version) 중복은 unique 위반으로 거부된다.
-- ----------------------------------------------------------------------------
create or replace function public.dd_register_build()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_slug text;
  v_id   uuid;
begin
  if new.status not in ('submitted', 'pending') then
    return new;                       -- draft 저장 단계에서는 빌드 스냅샷을 만들지 않는다
  end if;
  if new.build_id is not null then
    return new;                       -- 이미 등록된 불변 스냅샷
  end if;
  if new.build_zip_path is null or btrim(new.build_zip_path) = '' then
    return new;                       -- 레거시 URL 제출
  end if;

  new.build_zip_path := btrim(new.build_zip_path);
  if new.owner_id is null then raise exception 'OWNER_REQUIRED'; end if;

  v_slug := lower(btrim(coalesce(new.game_payload ->> 'slug', '')));
  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,29}$' then raise exception 'INVALID_SLUG'; end if;
  if new.build_version is null or new.build_version < 1 then raise exception 'BUILD_VERSION_REQUIRED'; end if;

  if new.build_zip_path not like (new.owner_id::text || '/' || v_slug || '/v' || new.build_version::text || '/%') then
    raise exception 'BAD_BUILD_PATH';
  end if;

  insert into public.dd_builds (
    submission_id, owner_id, slug, version, build_zip_path,
    zip_bytes, zip_sha256, file_count, uncompressed_bytes,
    cover_wide_url, cover_portrait_url, cover_square_url, status
  ) values (
    new.id, new.owner_id, v_slug, new.build_version, new.build_zip_path,
    new.build_zip_bytes, new.build_zip_sha256, new.build_file_count, new.build_uncompressed_bytes,
    new.cover_wide_url, new.cover_portrait_url, new.cover_square_url, 'submitted'
  ) returning id into v_id;

  new.build_id := v_id;
  new.submission_kind := 'zip';
  return new;
end
$$;

drop trigger if exists trg_dd_submissions_register_build on public.dd_submissions;
create trigger trg_dd_submissions_register_build
  before insert or update of status, build_zip_path, build_version, game_payload on public.dd_submissions
  for each row execute function public.dd_register_build();

-- ----------------------------------------------------------------------------
-- 7. dd_attach_qa_run(submission_id, result) — 1차 자동 QA 결과 적재 + 빌드 상태 동기화
--    관리자 또는 service_role(비밀 키) 만.
-- ----------------------------------------------------------------------------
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
  if not (public.dd_is_admin() or coalesce(auth.role(), '') = 'service_role') then raise exception 'ADMIN_ONLY'; end if;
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

  if v_sub.build_id is not null then
    update public.dd_builds
       set status = v_status
     where id = v_sub.build_id
       and status in ('submitted', 'qa_failed', 'qa_passed');
  end if;

  return jsonb_build_object('ok', true, 'qa_run_id', v_id, 'passed', v_passed,
                            'score', v_score, 'submission_status', v_status);
end
$$;

-- ----------------------------------------------------------------------------
-- 8. dd_mark_in_review(submission_id) — 2차 ai_gw 심사 단계 진입(qa_passed → in_review)
-- ----------------------------------------------------------------------------
create or replace function public.dd_mark_in_review(p_submission_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub public.dd_submissions;
begin
  if not (public.dd_is_admin() or coalesce(auth.role(), '') = 'service_role') then raise exception 'ADMIN_ONLY'; end if;
  select * into v_sub from public.dd_submissions where id = p_submission_id for update;
  if v_sub.id is null then raise exception 'SUBMISSION_NOT_FOUND'; end if;
  if v_sub.status in ('approved', 'rejected') then raise exception 'ALREADY_REVIEWED'; end if;

  update public.dd_submissions set status = 'in_review' where id = p_submission_id;
  if v_sub.build_id is not null then
    update public.dd_builds set status = 'in_review'
     where id = v_sub.build_id and status in ('qa_passed','qa_failed','submitted');
  end if;
  return jsonb_build_object('ok', true, 'submission_id', p_submission_id, 'status', 'in_review');
end
$$;

-- ----------------------------------------------------------------------------
-- 9. dd_review_submission(submission_id, decision, reason, note) — 관리자 최종 승인/반려
--    · 빌드 제출이면 승인 시 play_url = dd_isolated_play_url(slug, build_version),
--      cover/poster = cover_wide_url, dd_builds 원자적 스위칭(이전 live → archived, 새 빌드 → live).
--    · 레거시 URL 제출은 기존과 동일(payload.play_url).
-- ----------------------------------------------------------------------------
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
  v_play     text;
  v_cover    text;
  v_poster   text;
  v_hosted   text;
  v_build_id uuid;
  v_bver     int;
  v_zip_path text;
  v_prev_id  uuid;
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
    if v_sub.build_id is not null then
      update public.dd_builds set status = 'rejected'
       where id = v_sub.build_id and status not in ('live', 'archived');
    end if;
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

  -- ---- 빌드(zip) 제출 vs 레거시 URL 제출
  if v_sub.build_id is not null and v_sub.build_version is not null then
    v_build_id := v_sub.build_id;
    v_bver     := v_sub.build_version;
    v_zip_path := v_sub.build_zip_path;
    v_hosted   := public.dd_isolated_play_url(v_slug, v_bver);
    v_play     := v_hosted;
    v_cover    := coalesce(nullif(btrim(coalesce(v_sub.cover_wide_url, '')), ''),
                           nullif(btrim(coalesce(v_pl ->> 'cover', '')), ''));
    v_poster   := coalesce(v_cover, nullif(btrim(coalesce(v_pl ->> 'poster_url', '')), ''));
  else
    v_build_id := null;
    v_bver     := null;
    v_zip_path := null;
    v_hosted   := null;
    v_play     := btrim(coalesce(v_pl ->> 'play_url', ''));
    v_cover    := nullif(btrim(coalesce(v_pl ->> 'cover', '')), '');
    v_poster   := nullif(btrim(coalesce(v_pl ->> 'poster_url', '')), '');
  end if;

  if v_play !~ '^https://' then raise exception 'INVALID_PLAY_URL'; end if;

  v_prev_id := v_existing.live_build_id;

  insert into public.dd_games as g (
    slug, owner_id, title, short, tagline, description, genre, tags, controls,
    play_url, poster_url, cover, orientation, ai_tools, creator, allow_youtube_review,
    certificate_no, status, submission_id, approved_at, live_at, admin_note,
    live_build_id, build_version, build_zip_path,
    cover_wide_url, cover_portrait_url, cover_square_url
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
    v_play,
    v_poster,
    v_cover,
    coalesce(nullif(v_pl ->> 'orientation', ''), 'any'),
    v_tools,
    left(btrim(coalesce(v_pl ->> 'creator', '')), 24),
    coalesce((v_pl ->> 'allow_youtube_review')::boolean, false),
    v_cert,
    'live',
    p_submission_id,
    now(),
    now(),
    v_note,
    v_build_id,
    v_bver,
    v_zip_path,
    nullif(btrim(coalesce(v_sub.cover_wide_url, '')), ''),
    nullif(btrim(coalesce(v_sub.cover_portrait_url, '')), ''),
    nullif(btrim(coalesce(v_sub.cover_square_url, '')), '')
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
    admin_note           = coalesce(excluded.admin_note, g.admin_note),
    live_build_id        = excluded.live_build_id,
    build_version        = excluded.build_version,
    build_zip_path       = excluded.build_zip_path,
    cover_wide_url       = excluded.cover_wide_url,
    cover_portrait_url   = excluded.cover_portrait_url,
    cover_square_url     = excluded.cover_square_url
  returning id, certificate_no into v_game_id, v_cert;

  -- ---- 불변 스냅샷 원자적 스위칭: 새 빌드 live, 같은 slug 이전 live → archived
  if v_build_id is not null then
    update public.dd_builds
       set status = 'archived', archived_at = now()
     where slug = v_slug and status = 'live' and id <> v_build_id;
    update public.dd_builds
       set status = 'live', hosted_url = v_hosted, published_at = coalesce(published_at, now())
     where id = v_build_id;
  end if;

  update public.dd_submissions
     set status = 'approved', reject_reason = null, reviewed_at = now(), reviewed_by = auth.uid(),
         admin_note = coalesce(v_note, admin_note)
   where id = p_submission_id;

  return jsonb_build_object('ok', true, 'decision', 'approved', 'submission_id', p_submission_id,
                            'game_id', v_game_id, 'slug', v_slug, 'certificate_no', v_cert,
                            'build_version', v_bver, 'play_url', v_play, 'hosted_url', v_hosted,
                            'cover_wide_url', v_sub.cover_wide_url,
                            'previous_build_id', v_prev_id);
end
$$;

-- ----------------------------------------------------------------------------
-- 10. RLS · 권한 — dd_builds
-- ----------------------------------------------------------------------------
alter table public.dd_builds enable row level security;

drop policy if exists dd_builds_owner_select on public.dd_builds;
create policy dd_builds_owner_select on public.dd_builds
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists dd_builds_admin_all on public.dd_builds;
create policy dd_builds_admin_all on public.dd_builds
  for all to authenticated using (public.dd_is_admin()) with check (public.dd_is_admin());

revoke insert, update, delete on public.dd_builds from anon, authenticated;
grant select on public.dd_builds to authenticated;

-- dd_submissions RLS — draft·submitted 허용(draft → submitted 업데이트 포함)
drop policy if exists dd_submissions_owner_insert on public.dd_submissions;
create policy dd_submissions_owner_insert on public.dd_submissions
  for insert to authenticated
  with check (owner_id = auth.uid() and status in ('draft', 'submitted', 'pending')
              and reviewed_at is null and reviewed_by is null and reject_reason is null);

drop policy if exists dd_submissions_owner_update on public.dd_submissions;
create policy dd_submissions_owner_update on public.dd_submissions
  for update to authenticated
  using (owner_id = auth.uid() and status = 'draft')
  with check (owner_id = auth.uid() and status in ('draft', 'submitted')
              and reviewed_at is null and reviewed_by is null);

-- 함수 권한
revoke all on function public.dd_next_build_version(text) from public;
grant execute on function public.dd_next_build_version(text) to authenticated;
grant execute on function public.dd_isolated_play_url(text, int) to anon, authenticated;
revoke all on function public.dd_mark_in_review(uuid) from public;
grant execute on function public.dd_mark_in_review(uuid) to authenticated;
revoke all on function public.dd_register_build() from public;

-- ----------------------------------------------------------------------------
-- 11. Storage RLS — dd-builds(비공개 zip) · dd-covers(공개 커버)
--     경로 규칙: {owner_id}/{slug}/v{version}/build.zip · …/cover-wide.webp · cover-portrait.webp · cover-square.webp
--     · 인증 사용자는 "본인 uid 폴더"에만 INSERT(업로드). 수정·삭제 정책 없음(불변).
--     · dd-builds 는 비공개(읽기는 service_role / 로그인 본인 폴더만), dd-covers 는 공개 읽기.
-- ----------------------------------------------------------------------------
drop policy if exists "dd_builds_owner_insert" on storage.objects;
create policy "dd_builds_owner_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'dd-builds'
    and (storage.foldername(name))[1] = auth.uid()::text
    and lower(right(name, 4)) = '.zip'
  );

drop policy if exists "dd_builds_owner_select" on storage.objects;
create policy "dd_builds_owner_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'dd-builds' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "dd_builds_admin_all" on storage.objects;
create policy "dd_builds_admin_all" on storage.objects
  for all to authenticated
  using (bucket_id in ('dd-builds', 'dd-covers') and public.dd_is_admin())
  with check (bucket_id in ('dd-builds', 'dd-covers') and public.dd_is_admin());

drop policy if exists "dd_covers_owner_insert" on storage.objects;
create policy "dd_covers_owner_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'dd-covers'
    and (storage.foldername(name))[1] = auth.uid()::text
    and lower(name) ~ '\\.(webp|png|jpe?g)$'
  );

drop policy if exists "dd_covers_public_read" on storage.objects;
create policy "dd_covers_public_read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'dd-covers');

-- 고아(미참조) 객체 정리 — 업로드 중 실패한 뒤 재시도할 때 본인 폴더의 '아직 DB가 참조하지 않는' 파일만 지울 수 있다.
-- (승인·제출로 참조된 빌드/커버는 어떤 클라이언트도 삭제·수정 불가 = 불변)
create or replace function public.dd_cover_public_url(p_name text)
returns text
language sql
immutable
as $$
  select 'https://waevdbksckdgdnazmtkl.supabase.co/storage/v1/object/public/dd-covers/' || p_name;
$$;

drop policy if exists "dd_builds_owner_delete_orphan" on storage.objects;
create policy "dd_builds_owner_delete_orphan" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'dd-builds'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not exists (select 1 from public.dd_builds b where b.build_zip_path = name)
  );

drop policy if exists "dd_covers_owner_delete_orphan" on storage.objects;
create policy "dd_covers_owner_delete_orphan" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'dd-covers'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not exists (
      select 1 from public.dd_submissions s
       where s.cover_wide_url = public.dd_cover_public_url(name)
          or s.cover_portrait_url = public.dd_cover_public_url(name)
          or s.cover_square_url = public.dd_cover_public_url(name)
    )
  );

grant execute on function public.dd_cover_public_url(text) to anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all on public.dd_builds to service_role;
    grant execute on function public.dd_next_build_version(text) to service_role;
    grant execute on function public.dd_isolated_play_url(text, int) to service_role;
    grant execute on function public.dd_mark_in_review(uuid) to service_role;
    grant execute on function public.dd_attach_qa_run(uuid, jsonb) to service_role;
    grant execute on function public.dd_review_submission(uuid, text, text, text) to service_role;
  end if;
end
$$;

-- ============================================================================
-- 끝. 적용 후 검증 SQL
--   select count(*) from public.dd_builds;                                         -- 0 (기존 행 무영향)
--   select id, status, submission_kind, build_id from public.dd_submissions;       -- 3건 그대로 approved/url
--   select slug, play_url, live_build_id, build_version from public.dd_games;       -- 3행 그대로
--   select policyname from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'dd\_%';  -- 5
--   select count(*) from public.leaderboards;                                      -- 29 (무변경)
-- ============================================================================
