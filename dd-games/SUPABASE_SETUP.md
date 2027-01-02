# DD 게임즈 — Supabase 스키마 적용 안내 (T1a)

> **2027-01-02 밤 갱신 — 실DB 적용 완료.** 이 문서 아래의 `001_dd_games_schema.sql`·`002_seed_games.sql` 은 프로토타입안(미적용 기록)이며, **실제 운영 DB에는 `supabase/010_dd_pipeline.sql` 이 적용됐다**(테이블 `dd_games`·`dd_submissions`·`dd_qa_runs`·`dd_play_events`·`dd_reviews`·`dd_admins` · 뷰 `v_dd_game_metrics` · RPC `dd_review_submission`·`dd_attach_qa_run` · RLS 16정책). 기존 `leaderboards`·`game_feedback` 무변경. 시드 8종은 넣지 않았다 — 빈 오락실(0개)에서 시작.
>
> **상태: 준비 완료 · 운영 DB 미적용.** 이 문서와 SQL 2개는 *적용 전 마이그레이션 파일*이다.
> 2027-01-02 T1a 작업에서는 운영 Supabase(`rodangdong-games`)에 DDL을 실행하지 않았다.
> 광장 프로토타입(`/dd-games/`)은 DB 없이 로컬 JSON 시드(`data/seed.json`)로 100% 동작한다.

## 파일

| 파일 | 내용 |
|---|---|
| `supabase/001_dd_games_schema.sql` | 테이블 11종(`admin_users`·`game_submissions`·`submission_events`·`games`·`relay_votes`·`booth_positions`·`qa_reports`·`shorts_drafts`·`reviews`·`play_events`·`reports`) + 트리거 + 집계 뷰 `v_game_stats` + RLS 정책 + RPC 6종(`get_plaza`·`submit_review`·`log_play`·`submit_game`·`get_submission_status`·`report_target`) + 실행 권한 |
| `supabase/002_seed_games.sql` | 부스 슬롯 0~16 + 초기 입점 게임 **8종** 시드(자작 4 + 기존 허브 4, 실제 라이브 URL 매핑) |

두 파일 모두 **재실행 안전(idempotent)** 하게 작성했다(`if not exists` / `drop policy if exists` / `create or replace` / `on conflict do update`).

## 핵심 설계 메모

- **대상 프로젝트**: 기존 `rodangdong-games` 재사용. 기존 `leaderboards`·`game_feedback`은 건드리지 않는다.
- **상태 머신**: `draft → submitted → auto_qa → in_review → approved | rejected | changes_requested ↺ auto_qa`, `approved ↔ suspended`.
  모든 전이는 `submission_events`에 기록(actor: `creator|qa_runner|admin|system`).
- **동의 필드**: `game_submissions.allow_youtube_review`(선택·기본 false) → 승인 시 `games.allow_youtube_review`로 복사.
  `true`인 제출건만 QA-11 클립 녹화·쇼츠 리뷰 대상.
- **QA 리포트**: `qa_reports`에 `checks jsonb`, `score int(0~100)`, `score_card jsonb`, `screenshots jsonb`,
  `clip_url`(QA-11 WebM), `youtube_video_id`(업로드 후 운영자 기록), `verdict`, `runner`, `duration_ms`.
- **릴레이 정자 필드**: `games.is_relay` · `parent_game_id` · `relay_root_id` · `relay_step(≥1)` · `change_summary(≤200자)` ·
  `relay_change_tags` · `relay_main` + `games_relay_fields_chk`(릴레이 행은 체인지로그 5~200자·단계 필수, RR-1). `relay_votes` 테이블 포함.
- **부스 슬롯**: `booth_positions.slot 0~16` — **0 = 중앙 HOT 무대**, 1~8 = 링, 9~16 = 외곽. `theme` 7종(`arcade·rocket·candy·hotel·claw·blocks·jeongja`).
- **추측 불가 토큰**: `status_token`은 `replace(gen_random_uuid()::text,'-','')` = 32자 hex(코어 함수만 사용, pgcrypto 불필요).
- **해시**: `reviews.device_hash`·`reports.reporter_hash`는 `digest(device_uuid::text,'sha256')`(pgcrypto, `search_path = public, extensions`). 원문 기기 UUID는 저장하지 않는다.
- **뷰 보안**: `v_game_stats`는 `security_invoker = true`(PG15+) → anon은 뷰를 직접 못 읽고 `get_plaza()` RPC(definer)로만 공개 데이터를 받는다.

## 적용 순서 (MH가 Supabase SQL Editor에서 수동 실행)

### 1) 이름 충돌 확인 (0행이어야 정상)

```sql
select tablename
  from pg_tables
 where schemaname = 'public'
   and tablename in ('games','game_submissions','qa_reports','reviews','play_events',
                     'booth_positions','reports','relay_votes','shorts_drafts',
                     'admin_users','submission_events');
-- 기존에 보여야 하는 것: leaderboards, game_feedback (이 파일들이 건드리지 않음)
```

### 2) 실행

1. SQL Editor에 `supabase/001_dd_games_schema.sql` 전체를 붙여 실행한다. (오류 0이어야 한다)
2. 이어서 `supabase/002_seed_games.sql` 전체를 붙여 실행한다.

### 3) 관리자 계정 등록 (매직링크 로그인용 · T5에서 사용)

실제 이메일·UUID는 저장소에 적지 않는다. 관리자로 쓸 계정으로 Supabase Auth 매직링크 로그인을 1회 한 뒤:

```sql
-- Authentication → Users 에서 해당 계정의 User UID를 복사해 <AUTH_USER_UUID> 자리에 넣는다.
insert into public.admin_users (user_id, note)
values ('<AUTH_USER_UUID>'::uuid, 'operator')
on conflict (user_id) do nothing;
```

### 4) 키 관리

- 프론트엔드에는 **anon key만** 둔다(RLS로 보호). `service_role` 키는 GitHub Actions Secret 전용이며 SQL·저장소·문서·클라이언트에 넣지 않는다.
- 이 저장소(공개)에는 키를 커밋하지 않는다. T2에서 연결 시 anon key는 공개되어도 되는 값이지만, 설정 파일로 분리한다.

## 적용 후 검증 SQL

```sql
-- 1) 테이블 11종 + 뷰 확인
select count(*) as tables from pg_tables where schemaname='public'
 and tablename in ('games','game_submissions','qa_reports','reviews','play_events',
                   'booth_positions','reports','relay_votes','shorts_drafts','admin_users','submission_events');  -- 11

-- 2) 시드 8종 · 슬롯 0~7 배치
select b.slot, b.theme, g.slug, g.title, g.play_url
  from public.booth_positions b left join public.games g on g.id = b.game_id
 order by b.slot;                                          -- slot 0 hotel-midnight … 7 aegis-core, 8~16 game_id null

-- 3) 광장 RPC (한 번에 games 8 · bubbles 0)
select jsonb_array_length(public.get_plaza()->'games') as games;   -- 8

-- 4) RLS: anon은 비공개 테이블을 못 읽는다 (아래 4개 모두 0)
set role anon;
select count(*) from public.game_submissions;
select count(*) from public.qa_reports;
select count(*) from public.play_events;
select count(*) from public.reports;
select count(*) from public.games;        -- 8 (live 공개 읽기 OK)
select count(*) from public.booth_positions;  -- 17
reset role;
```

### REST(anon key) 확인 예시

```bash
# anon 키로 비공개 테이블 조회 → 200 + [] (RLS로 0행) 이어야 한다
curl -s "https://<PROJECT_REF>.supabase.co/rest/v1/game_submissions?select=id" \
  -H "apikey: <ANON_KEY>" -H "Authorization: Bearer <ANON_KEY>"
# 광장 RPC → games 8
curl -s -X POST "https://<PROJECT_REF>.supabase.co/rest/v1/rpc/get_plaza" \
  -H "apikey: <ANON_KEY>" -H "Authorization: Bearer <ANON_KEY>" -H "Content-Type: application/json" -d '{}'
```

## SQL 정적 검증 기록 (2027-01-02)

- 실제 PostgreSQL 파서(`pglast` v8.9 · libpg_query)로 구문 검증 완료:
  `001` 94 statements OK(그중 `create or replace function` 8개는 plpgsql 파서로 본문까지 OK), `002` 4 statements OK.
- 이 작업 환경에는 로컬 PostgreSQL 서버를 띄울 수 없어(시스템 계정 항목 없음) **실제 DB 실행·RLS 런타임 테스트는 하지 못했다.**
  적용 시 위 "적용 후 검증 SQL" 4번으로 확인한다.

## 롤백(참고 · 적용 후 문제 시)

```sql
-- 함수
drop function if exists public.report_target(text,text,text,text,uuid);
drop function if exists public.get_submission_status(text);
drop function if exists public.submit_game(jsonb);
drop function if exists public.log_play(text,text,int,text,text);
drop function if exists public.submit_review(text,uuid,smallint,text[],text);
drop function if exists public.get_plaza();
drop function if exists public.dd_is_admin();
drop function if exists public.dd_touch_updated_at();
drop view if exists public.v_game_stats;
-- 테이블(의존 순서)
drop table if exists public.reports, public.play_events, public.reviews, public.shorts_drafts,
  public.qa_reports, public.booth_positions, public.relay_votes, public.games,
  public.submission_events, public.game_submissions, public.admin_users;
drop type if exists public.submission_status;
```

## 다음 단계(T2 이후)와의 연결

- **T2**: `get_plaza()` 응답의 `games[]`가 프로토타입의 `data/seed.json`과 같은 필드 구조다(슬롯·테마·평점·플레이 수·한줄평).
  프로토타입은 `window.DD_DATA_SOURCE`가 없으면 로컬 JSON, 있으면 `get_plaza()`로 바꿔 끼우면 된다.
- **T3/T4**: Storage 버킷 `covers`(공개) · `uploads`(비공개) · `qa-shots`(비공개) · `qa-clips`(비공개) 생성은 업로드 흐름을 다루는 잡에서 함께 만든다.
- **T5**: `admin_users`에 등록한 계정만 `dd_is_admin()` 통과 → `/dd-games/admin/` 접근.
