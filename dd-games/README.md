# DD 게임즈 — 90년대 오락실 층별 복도 (C안 · v0.3.0)

> AI로 만든 HTML5 게임이 **1F 로비 + 2F~7F 장르 층의 정면 2D 횡스크롤 복도**에 인기순으로 진열되는 한국어 웹게임 플랫폼.
> 라이브(대표, 2027-01-02 저녁~): https://ddgames-kr.pages.dev/ — Cloudflare Pages `ddgames-kr` Direct Upload · 미러: https://mhsssshin.github.io/dd-games/ (둘 다 유지)
> 배포: `work/dd-games-pages-upload/`에 `index.html`·`assets/`만 복사(`data/` 없음) → `CLOUDFLARE_API_TOKEN="$CLOUDFLARE_API_TOKEN" CLOUDFLARE_ACCOUNT_ID=739f380eba4510bf661bffe07f465779 wrangler pages deploy . --project-name ddgames-kr --branch main`

기준 컨셉: `work/dd-games-concepts/concept-c-2d-sidescroll-v2.png` (2027-01-02 MH가 최종 공간 구조로 확정)

## 2027-01-03 새벽 패치 — `.zip` 빌드 업로드 · 커버 3규격 · 격리 호스팅 · 심사 생명주기 · AI 가이드

> MH 지시: "아직도 등록 페이지보면 URL이 있는데?" · "크레이지게임즈나 포키 시스템의 게임 등록 - 심사 - 승인 체계를 만들어줘".
> 설계서 전문: `work/rodangdong-ai-hub/playbooks/dd-games-zip-upload-spec.md`

- **#dev 는 100% 파일 업로드 UI** — `play_url`·포스터 URL 입력칸 삭제.
  - **게임 빌드 `.zip` 드래그앤드롭** (`src/zip.ts` — 의존성 0 중앙 디렉터리 파서): `.zip`·`PK` 시그니처 · **25MB 이하** · **`index.html` 루트** (폴더 한 겹이면 안내) · 정적 **화이트리스트**(`html js css png webp jpg svg json mp3 ogg wav woff2 …`) · 위험 확장자(`exe php sh bat …`) 차단 · `../` 경로 이탈·암호화·ZIP64 차단 · ≤600파일·해제 ≤150MB · SHA-256. 통과 시 `파일 수·용량·✓ index.html 루트` 요약 카드.
  - **커버 3규격 업로드** (`src/covers.ts`): 가로 `16:9`(1280×720) · 세로 CRT `2:3`(800×1200) · 정사각 `1:1`(800×800). 원본 PNG/JPG/WebP ≤3MB, 비율 ±2% 검사 → 규격 캔버스로 WebP 재인코딩 → 즉시 미리보기. 비율이 다르면 예: `16:9 비율이어야 해요 — 지금 이미지는 1000×1000`.
  - **임시 저장(draft) · 검수 요청(submitted) · 재제출 · 불러와서 이어서 작성**.
  - **신청 내역 4단계 타임라인**: `등록 → 1차 자동 QA → 2차 AI 심사 → 최종 승인` (완료✓·진행·실패✕·대기, 점수·FPS·에러·2차 점수/통과권고/레드플래그·반려 사유·재제출 버튼).
  - **「🤖 AI로 1분 만에 올리는 법」 가이드 카드**: 3단계 칩(① 프롬프트 복사 → ② AI에 붙여넣기 → ③ 파일 올리고 심사 요청) · 프롬프트 박스 · **📋 AI 프롬프트 복사**(복사 시 `복사됐어요! Claude Code · Cursor · Codex에 붙여넣어 보세요`) · `agent-guide.md ↗` `llms.txt ↗` 링크.
- **#admin**: `.zip` 카드에 빌드 버전·불변 스냅샷 · build.zip 용량·파일 수·해제 용량 · SHA-256 · **격리 URL** · **커버 3규격 미리보기**. 승인 라벨 `승인 — v{n} 라이브 스위칭` / `승인 — 라이브 입점 (v{n})`. 기존 승인 3건(레거시 URL) 무손상.
- **Supabase (`supabase/020_dd_builds_storage.sql` 적용)**: `dd_builds` 불변 스냅샷(UNIQUE(slug,version)) · `dd_submissions`/`dd_games` 빌드·커버 컬럼 · 상태 `draft·submitted·in_review` 확장 · 트리거 `dd_register_build()` · RPC `dd_next_build_version`·`dd_isolated_play_url`·`dd_mark_in_review`·`dd_attach_qa_run`·`dd_review_submission`(빌드면 `play_url=격리 URL`, 이전 live→archived, 새 빌드→live).
- **Storage (Supabase 1GB · 카드 ₩0)**: `dd-builds`(비공개 25MB zip) · `dd-covers`(공개 3MB 이미지). 경로 `{owner_id}/{slug}/v{n}/build.zip` · `…/cover-{wide,portrait,square}.webp`. 인증 사용자는 본인 폴더만 INSERT, 고아(미참조)만 DELETE — 참조된 빌드는 불변.
- **격리 호스팅 `https://ddgames-play.pages.dev/g/{slug}/v{n}/`** (Cloudflare Pages 프로젝트 `ddgames-play` · `scripts/publish_build.py`): 메인(`ddgames-kr.pages.dev`)과 다른 사이트 → 메인 localStorage(로그인 세션)·쿠키 차단. `src/ui.ts` iframe 은 이 호스트에만 `allow-same-origin` 허용. `_headers` nosniff·no-referrer·noindex.
- **스크립트**: `scripts/auto_qa.py --zip/--zip-url`(비공개 버킷에서 받아 안전 해제 → 로컬 HTTP 서버 → 실측) · `scripts/batch_review.py`(submitted 대기열·빌드 `--zip-url`·tier2 후 `in_review`) · `scripts/publish_build.py`(해제→`work/dd-games-play`→wrangler, `--remove`).
- **AI 에이전트 가이드(공개)**: 루트 `llms.txt` · `agent-guide.md` (규격·심사·셀프 체크리스트, 시크릿·내부 정보 0건) → 두 호스트 `/llms.txt`·`/agent-guide.md`.
- **검증**: `work/dd-games-hall/e2e/zip_e2e.py` **50/50 PASS** · 실계정 `.zip` 업로드 → auto_qa 100점 → 격리 배포 200 → 승인 `DD-2027-0004` → v2 스위칭(v1 archived) → 정리 후 기준선 복구(dd_games 3 · dd_submissions 3 · dd_builds 0 · leaderboards 29 · seq 3). 스크린샷 `work/dd-games-hall/shots/dev-*.png`.

## 2027-01-02 밤 패치 — 실DB 전환 (개발자 센터 · 관리자 심사함 · 자동 QA 파이프라인)

> **MH 결정(A안, 20:28 KST): 기존 시드 8종은 전부 빼고 「빈 오락실」에서 시작** — 첫 게임부터 직접 신청 → 자동 QA → 승인 흐름으로 입점.
> `data/seed.json`·`src/submit.ts`(프로토타입 투고 폼)는 삭제. 오락실 본체는 **Supabase `dd_games`(status=live) + `v_dd_game_metrics` + `dd_reviews` 를 매 로드마다 실시간**으로 읽는다.

- **Supabase 실DB (`supabase/010_dd_pipeline.sql`, 2027-01-02 적용 완료 · `rodangdong-games`)** — 기존 `leaderboards`·`game_feedback` 무수정, 전부 `dd_` 접두사:
  - 테이블 6: `dd_games`(승인 라이브 메타) · `dd_submissions`(신청 큐: pending→qa_running→qa_passed|qa_failed→approved|rejected) · `dd_qa_runs`(자동 QA 실측) · `dd_play_events`(start/end/ping, 익명 허용) · `dd_reviews`(로그인 유저 별점·한줄평) · `dd_admins`(`junsia694@gmail.com`)
  - 뷰 `v_dd_game_metrics`: `plays_total` · `unique_players` · `avg_duration_sec` · `rating_avg` · `rating_count` · `plays_today` (+`plays_7d`, `last_played_at`) — 라이브 게임만 노출
  - RPC 2: `dd_review_submission(submission_id, decision, reason)`(관리자 승인/반려 · **승인은 dd_qa_runs.passed=true 기록 필수**, 승인 시 `dd_games` upsert + `DD-YYYY-NNNN` 인증번호) · `dd_attach_qa_run(submission_id, result)`(QA 결과 적재 + 신청 상태 갱신)
  - RLS: 공개는 라이브 게임·리뷰·지표 읽기 + `dd_play_events` INSERT(익명), 개발자는 본인 `dd_submissions`(INSERT/SELECT/UPDATE-pending)·본인 `dd_qa_runs` SELECT, 관리자(`dd_is_admin()`)는 전체 + RPC.
- **개발자 센터 (`#dev` · `src/dev.ts`)**: 내 메뉴 → 개발자 센터(또는 헤더 `+ 게임 올리기`, 빈 오락실 CTA). 미로그인 시 Google 로그인 게이트.
  - 내 게임 지표 카드: 총 플레이 / 오늘 플레이 / 고유 플레이어 / 평균 플레이타임(초·분) / 평균 별점 / 최신 자동 QA 점수 + FPS 평균·콘솔 에러·로드 ms·모바일 대응·방향
  - 신청 내역: 상태 배지(심사 대기·QA 통과·QA 실패·반려+사유·라이브)
  - 새 게임 신청 폼 → 실제 `dd_submissions` INSERT (제목·슬러그·한 줄 소개·장르·권장 방향·플레이 URL·포스터 URL·설명·조작법·태그·AI 도구·제작자·유튜브 리뷰 동의)
- **관리자 심사함 (`#admin` · `src/admin.ts`)**: `junsia694@gmail.com` + `dd_admins` 확인 시에만. 신청 목록 + 자동 QA 리포트(점수·FPS·콘솔 에러·로드·모바일·방향·JSON 상세) → **승인(라이브 입점) / 반려(사유 필수)** → `dd_review_submission` RPC.
- **오락실 본체 (`src/main.ts`·`src/db.ts`)**: `loadLiveSeed()` 가 `dd_games?status=eq.live` + `v_dd_game_metrics` + `dd_reviews` 를 읽어 `Game[]` 으로 변환(포스터·커버 없으면 제목 이니셜 SVG 플레이스홀더). `바로 플레이` 열기/닫기 시 `dd_play_events` 에 `start` / `end(duration_sec)` 실측 기록(페이지 이탈 시 keepalive). 별점·한줄평은 로그인 유저가 `dd_reviews` 에 INSERT.
- **빈 오락실 UI**: 1F 로비는 사장님 카운터·릴레이 PC·엘리베이터·캐릭터 그대로 살아 있고, TOP 3 자리에 `첫 번째 입점 게임을 기다리고 있어요 / + 개발자 센터에서 신청하기` 배너. 2F~7F 빈 층 배너 `+ 이 장르 첫 게임 신청하기`(장르 미리 선택). 목록·게시판 빈 상태 카드 + `+ 게임 신청하기`, HOT 티커 `아직 입점 게임이 없어요 · 첫 게임을 신청해 보세요!`.
- **자동 QA (`scripts/auto_qa.py`)**: Playwright 로 데스크톱 1280×720 + 모바일 390×844(DPR2·터치) 실측 → HTTP 200 · load_ms · 콘솔/페이지 에러 · FPS(rAF 2.5s) · 방향(가장 큰 canvas 비율) → 0~100 점수·통과 판정 JSON. `--sql-out`(SQL Editor 용 INSERT/UPDATE), `--post`(RPC `dd_attach_qa_run`).
- **검증**: `work/dd-games-hall/e2e/pipeline_e2e.py` **40/40 PASS** (실제 빈 DB 상태 16 + 목 세션 개발자/관리자/플레이 이벤트 24) · 콘솔 에러 0. 결과 `work/dd-games-hall/pipeline-e2e-result.json`.

## 2027-01-02 저녁 패치 — 광고 타이틀·메타 + 가로 전용 게임 방향 대응

- **광고/공유 타이틀·메타 교체(`index.html`)**:
  - `<title>`·`og:title` = `DD 게임즈 — AI 게임이 모이는 우리 동네 오락실`
  - `description`·`og:description` = `설치 없이 바로 플레이하는 무료 웹게임·AI 인디게임 오락실! 장르별 오락기를 둘러보고, 내가 만든 AI 게임도 올려 보세요.`
  - 헤더 좌상단은 기존 `DD 게임즈` 유지(모바일 폭 보호) + `>=1024px` 데스크톱에만 얇은 태그라인 `AI 게임이 모이는 우리 동네 오락실` 1줄, `.brand` aria-label에 광고 멘트 포함.
- **게임별 권장 방향 `orientation` (`data/seed.json`·`src/types.ts`) — 8종 실측(라이브 허브 `games/` 사본을 390×844·844×390에서 직접 렌더)**:

  | slug | orientation | 실측 근거 |
  |---|---|---|
  | hotel-midnight | any | 캔버스 390×844 꽉 참(세로 레이아웃 540×동적높이) |
  | haulerang | landscape | 1280×720 `#stage` 비율 유지 축소 → 세로 390×219(높이 25.9%) 레터박스 |
  | ball-forge | any | 세로 390×844 꽉 참(390 폭 세로 레이아웃) |
  | ufo-feast | any | `portrait=H>W*1.1` 세로 카메라·HUD, 390×844 꽉 참 |
  | marbleworks | any | 390×844 꽉 참(README: landscape first, portrait supported) |
  | chroma-frontier | any | 390×844 꽉 참(README: landscape + portrait) |
  | inkwarden | landscape | 1280×720 `#stage`를 `min(w/1280,h/720)`로 축소 → 세로 390×219 |
  | aegis-core | any | `body.portrait` 세로 모드(상단 16:9 아레나 390×219 + 하단 세로 HUD·터치 조이스틱) |

- **플레이 오버레이(`src/ui.ts`·`index.html`·`assets/style.css`)**:
  - `orientation=landscape` 게임을 모바일 세로(`innerHeight > innerWidth`)에서 열면 `#playOverlay.is-rotate-hint` → iframe을 16:9(`aspect-ratio:16/9`, 폭 100%)로 어두운 레터박스(`#14100D`) 중앙 정렬 + 상단 안내 바 `가로로 돌리면 크게 플레이할 수 있어요` + `전체화면(가로)` 버튼.
  - `전체화면(가로)` = `overlay.requestFullscreen()` → `screen.orientation.lock('landscape')`. 미지원/거부(iOS 등)는 조용히 무시(콘솔 에러 0). 닫을 때 fullscreen 해제 + `orientation.unlock()`.
  - `resize`·`orientationchange`·`matchMedia('(orientation: portrait)')` change·`fullscreenchange`에서 재계산: 가로로 돌리면 안내 바가 자동으로 숨고 iframe이 stage를 꽉 채움, 다시 세로면 16:9+안내 바 복귀.
  - `portrait`/`any` 게임은 기존과 동일하게 화면 꽉 채움. 배지: 프리뷰 카드 칩·상세 시트 pill에 `가로 권장`(landscape)·`세로 권장`(portrait) — any 게임은 없음. 플레이 바 `← 오락실로` 줄바꿈 방지(`#playBack` nowrap).
- **검증**: `work/dd-games-hall/e2e/orient_e2e.py` 42/42 + 기존 `hall_e2e.py` 100/100. 스크린샷 `work/dd-games-hall/shots/play-landscape-portrait-mobile.png`·`play-landscape-rotated-mobile.png`·`play-any-portrait-mobile.png`·`header-desktop-tagline.png`.

## 이번 버전 (2027-01-02 C안 — 정면 2D 횡스크롤 개편)

- **공간 엔진 교체(`src/hall/`)**: 방사형 도시(v2.0) → **완전 정면 2D 입면도 횡스크롤 복도**(원근·쿼터뷰·핀치 줌·원형 미니맵 없음).
  - 배경: 따뜻한 나무 패널 벽(`wall_tile.webp` 가로 미러 반복) · 천장 타일 + **형광등·선풍기(회전)·페넌트 가랜드** · 파스텔 몰딩 줄무늬 · 크림 걸레받이 · 민트/크림 다이아 타일 바닥 · **존 아치 간판**(`arch_sign.webp` + 영문 지명: ACTION·ARCADE·PUZZLE…).
  - 스프라이트(전부 `images` CLI 생성 → `scripts/process_hall_art.py` 로 흰 배경 키잉·트림·WebP 경량화, 합 178KB): `cabinet_shell.webp`(세로 2:3 화면을 실측해 포스터를 정면으로 얹음) · `lobby_counter.webp`(사장님·컵라면 진열·음료 냉장고·게시판) · `relay_pc.webp`(CRT 모니터에 픽셀 애니메이션) · `elevator_doors.webp`(층 표시창에 현재 층) · `arch_sign.webp` · 타일 3종.
  - **손그림 치비 캐릭터(2027-01-02)**: `assets/hall/chars/` **5세트 27장 · 합 447KB** (`scripts/process_char_art.py` — 흰 배경 키잉·프리멀티플라이드 리샘플·공통 캔버스 224×380(2×)·정면 높이 368px 기준·발 baseline 통일·알파 WebP q78).
  - **치비 비례 확대(2027-01-02 시안)**: 캐릭터 스케일을 화면 높이가 아니라 **캐비닛 높이(outerH)에 연동** — 복도(floorLine)에 선 캐릭터의 머리 끝이 오락기 상단에서 **0.635 지점(조이스틱 볼 0.625~0.638 · 버튼 0.66~0.69)**, 즉 캐릭터 키 = 오락기 높이의 **46.1~48.1%**(1280×720 47.1% · 390×844 47.4% · 390×667 46.1% · 1440×900 48.1%, 기존 16.8~19.9%의 약 2.4~2.7배). CRT 화면 하단(0.600)은 덮지 않는다. **캐비닛 앞 뒷모습**은 한 단 깊이 들어간 셈으로 살짝 작게(오락기 높이의 39.5~39.6%) 보이며 머리 끝을 **CRT 화면 하단 +4px**에 고정해 포스터를 가리지 않는다(발끝 wallBase+2 → 663, 390×844에서 머리 493 · 화면 하단 489 · lift 301 · 카드 374). 복도↔캐비닛 앞 이동 시 깊이(avatarY)에 따라 스케일을 연속 보간. 그림자·player 링·바운스·화살표도 비례 조정. 플레이어(민트 후드+노란 백팩): 정면 대기 · 옆면 걷기 4프레임(왼쪽은 좌우 반전) · **뒷모습** / NPC 4종: 세일러복 여학생 · 핑크 후드티+음료 여학생 · 파란 후드 남학생(뒷모습 포함) · 흰 티 남학생(각 정면+걷기 4). 기존 평면 원·사각형 `drawAvatar`(`src/avatar.ts`)는 삭제.
  - 층별 카비닛 색: 셸 스프라이트에 hue-rotate 를 미리 입혀(`buildShells`) 2F 빨강·3F 민트·4F 보라·5F 파랑·6F 분홍·7F 초록으로 구분.
- **층별 구조 (상단 층 칩 + 엘리베이터로 즉시 이동)**:
  - **1F 로비**: 왼쪽 `사장님 카운터`(탭 → 게시판/공지 모달) → `릴레이 PC`(탭 → 함께 만드는 게임 모달) → **`TOP 3` 명예의 전당** 대형 아케이드 캐비닛 3대(전체 인기 상위 3종 = 호텔 미드나잇·UFO 피스트·볼 포지, 1.05배 확대·왕관·TOP 배지·금빛 후광·아치 간판) → 오른쪽 끝 `엘리베이터`(탭 → 층 선택 모달). 월드 1,738px(모바일).
  - **2F 액션 / 3F 아케이드 / 4F 퍼즐 / 5F 전략 / 6F 캐주얼 / 7F 시뮬**: 장르별 게임을 인기순으로 나열. 게임이 없는 층(현재 7F 시뮬)은 빈 푯말 없이 **층 안내 배너 + `+ 이 장르 첫 게임 올리기` CTA**(탭 → 투고 폼에 해당 장르 미리 선택).
- **가독성(최우선)**:
  - 모바일 390×844에서 캐비닛 외폭 226px · **화면(포스터) 136×175px**, 한 화면에 **약 1.56대**. 데스크톱 1280×720은 외폭 198px · 화면 120px · 약 5.9대.
  - 마퀴 판(크림)에 **게임명(1줄) + ★평점(2줄 왼쪽) + `NEW`/`TOP n` 배지(2줄 오른쪽)** — 폭을 재서 넘치면 말줄임·배지 생략으로 **겹침 0**. 화면에는 유리 반사 + 베젤.
  - **CRT 포스터 타이틀 무잘림(2027-01-02)**: `posters/<slug>-crt.webp`(280×360 = CRT 화면 비율 0.779) — 원본 16:9 가로 커버를 **비율 유지(contain)로 가운데** 배치, 뒤는 강한 블러 + 어두운 레트로 필 + 스캔라인·비네트(`scripts/process_crt_posters.py`). 캔버스도 잘라내지 않는 contain 배치라 `텔 미드나잇`·`ALL FORG`·`EGIS COR` 같은 좌우 잘림이 없다(구 크롭 `-l.webp` 미사용).
- **조작·모션**:
  - 모바일 **한 손가락 좌우 스와이프 + 관성 스크롤**(`velX`, 지수 감쇠), PC **마우스 드래그·휠(가로)·방향키 ←/→**.
  - **손그림 치비 아바타**가 바닥 타일을 좌우로 걸어 이동(탭한 위치·캐비닛 앞 · 걷기 4프레임 + 바운스) + NPC 방문객 2~6명(4종이 걷다가 가끔 멈춰 정면 대기).
  - **캐비닛 1탭 → 카메라가 중앙 정렬하며 아바타가 캐비닛 앞 바닥선까지 대각선으로 다가감 → 오락기를 바라보는 뒷모습으로 전환 → 상세 프리뷰 카드 오픈**(포스터 미리보기 + `바로 플레이` / `자세히`). 모바일에서는 카드 상단을 기준으로 리프트를 계산해(`computeLift`, 390×844에서 ≈301px) CRT 화면·타이틀 밴드와 오락기 앞 뒷모습 아바타가 카드 위에 함께 보이게 한다(층 칩 아래로 타이틀이 내려가지 않도록 상한).
- **가상화 & 1D 스트리밍(`PosterStreamManager`, `src/hall/posterstream.ts`)**:
  - 화면 밖 캐비닛은 **아예 그리지 않는다**(뷰포트 ±60px 컬링). 포스터는 **뷰포트 안 + 바로 옆 ±3대만** 타깃으로 넘겨 뷰포트 중심 가까운 순 **최대 24대**만 `new Image()` 로드, 타깃에서 빠진 캐비닛은 즉시 `src` 해제 + Map 제거(LRU/오프스크린), 180ms 페이드인. 로딩 전/해제된 캐비닛은 장르 색+첫 글자 플레이스홀더.
  - `?stress=1000`: 1,000대를 **2F 한 층**에 이어 붙여 실측(`worldW 238,001px`) — 실측: 렌더 2~4대 · 로드 포스터 5~9대(≤24) · 누적 요청 18건 · **60fps · 평균 frameMs 0.6ms**.
- **기존 자산/기능 100% 유지**: 딥네이비 뱅갈 `DD 게임즈` 로고·`공간 / 목록` 토글·`내 메뉴`(Google 로그인 안내 모달 · 최근 플레이 `localStorage ddGames.recentPlays.v1` 최대 6개 · 장르 가중치 맞춤 추천 최대 4개+이유) · `+ 게임 올리기` 투고 폼(유튜브 리뷰 동의 포함) · 하단 `오늘 HOT` 티커 · 상세 시트·한줄평·게시판 · `바로 플레이` 샌드박스 iframe(`allow-scripts allow-pointer-lock allow-forms`, same-origin 없음) · `src/auth.ts` · `AUTH_SETUP.md` · `data/seed.json`.
- **입주 대기 빈 푯말 없음**: 실제 게임만 전시.
- **딥링크**: `?booth=<slug>`(해당 층 이동 + 프리뷰 카드) · `?floor=action|3F|3` · `?view=list` · `?genre=<장르>`(투고 폼) · `?stress=N`.

## 구조

```
index.html                  복도 캔버스 + 층 칩 HUD + 프리뷰 카드 + 시트/모달/플레이 오버레이
assets/style.css            공용 스타일 + 층 칩 HUD·엘리베이터 모달
assets/app.js               esbuild 번들 (src/main.ts → IIFE, es2019, minify ~100KB)
assets/hall/                cabinet_shell · lobby_counter · relay_pc · elevator_doors · arch_sign · wall/ceiling/floor 타일 + posters/<slug>-crt.webp + chars/<set>_<front|walkN|back>.webp
assets/covers/              640px 가로 커버 (목록·프리뷰 카드 폴백)
assets/logo/                뱅갈 네이비 마크·파비콘·OG
src/chars.ts                손그림 치비 캐릭터 스프라이트 정의(CHAR_SETS·NPC_KEYS) · 걷기 프레임 인덱스 · drawCharSprite
src/hall/constants.ts       FLOORS(1F 로비 + 2F~7F) · 스프라이트 실측 사각형 · 설정
src/hall/place.ts           rank_score · 층별 인기순 배치 · TOP 3 명예의 전당 (?stress=1000 → 2F 한 층)
src/hall/hall.ts            정면 2D 복도 캔버스 엔진(배경 타일/천장 설비/아치/캐비닛/아바타·NPC/입력/카메라/상태 훅)
src/hall/posterstream.ts    PosterStreamManager — 1D 뷰포트±3대 타깃 · 최대 24 로드 · 즉시 해제(LRU)
src/hall/proxcard.ts        상세 프리뷰 카드 (DOM) — 바로 플레이 / 자세히
src/hall/video.ts           PreviewVideoManager — 단일 <video> 재사용(클립 오면 재생, 없으면 커버 모션)
src/hall/stress.ts          ?stress=N 더미 게임 생성기
src/auth.ts                 Supabase Auth Google OAuth 경량 클라이언트(미설정 시 안내 모달)
src/personal.ts             내 메뉴(계정·최근 플레이·맞춤 추천)
src/ui.ts                   목록·게시판·상세 시트·한줄평·릴레이 모달·플레이 오버레이
src/db.ts                   Supabase REST 클라이언트(라이브 로드·플레이 이벤트·신청·심사·리뷰)
src/dev.ts                  개발자 센터(#dev) — 지표 대시보드·신청 내역·새 게임 신청 폼
src/admin.ts                관리자 심사함(#admin) — QA 리포트·승인/반려
src/dom.ts                  공통 DOM 헬퍼(el·상태 배지)
src/main.ts                 부트·배치·딥링크·window.__DD 훅(ui·hall·submit·personal·placed·floors)
scripts/build.mjs           esbuild 번들
scripts/process_hall_art.py images CLI 원본 → 알파 WebP 스프라이트·타일·실측 메타(work/dd-games-hall/art-meta.json)
scripts/process_char_art.py characters 원본(work/dd-games-hall/chars_raw) → 알파 WebP 캐릭터 27장(work/dd-games-hall/chars-meta.json)
scripts/process_crt_posters.py 가로 커버(assets/covers) → CRT 비율 무잘림 포스터 <slug>-crt.webp 8장
scripts/process_logo.py     로고 B안(뱅갈 네이비) → 마크·파비콘·앱아이콘·OG
supabase/                   실적용 스키마 010_dd_pipeline.sql (001/002 는 미적용 프로토타입안 기록)
scripts/auto_qa.py          자동 QA 러너 (Playwright 실측 → 점수·JSON·SQL·RPC)
scripts/review_rubric_v1.md 2차 ai_gw 심층 심사 기준 v1.0 (100점 6항목·레드플래그 3종·muse_memo·보안 격리)
scripts/batch_review.py     일일 배치 심사 러너 (pending → 1차 auto_qa → 통과 건만 2차 ai_gw → dd_qa_runs report_json stage=batch_v1·tier2)
```

## 일일 배치 심사 (매일 02:00 KST · 하루 최대 5건 · 확정 2027-01-02 21:22)

- 스케줄 정의: `scheduled-actions/⚖️-dd-게임즈-일일-배치-심사/action.md` (등록은 메인 에이전트).
- 흐름: `pending` → `auto_qa.py` 실측(실패는 AI 토큰 0으로 바로 `qa_failed`) → 통과 건만 `ai_gw` 잡 1건(게임 1건) 제출 → 결과 JSON을 `dd_qa_runs.report_json`(`stage:'batch_v1'`, `tier2:{ total, scores, red_flags, verdict, reason, muse_memo, similar_games }`)에 적재. **최종 승인/반려는 하지 않는다 — MH가 `#admin`에서 직접.**
- 환경: `SUPABASE_DD_SECRET_KEY`(vault) · `AI_GW_TOKEN`(vault) · `AI_GW_URL`(Gmail `[ai_gw] 새 접속 주소` 최신 메일의 터널 주소).
- 재개 가능: 잡 상태는 `.batch_review_state.json`(gitignore)에 저장 — `--max-wait 240` 호출을 반복하면 같은 잡을 다시 제출하지 않고 이어서 폴링한다.
- `python3 scripts/batch_review.py --dry-run --limit 5` (대기열·프롬프트만) / `--dry-run --mock-result <파일>`(모의 응답 파싱 테스트).
- `#admin` 카드: `report_json.tier2` 가 있으면 6항목 점수표 · 레드플래그 · 종합 의견 · 유사도·차별점 · `뮤즈용 보너스 메모`(한 줄 훅 + 추천 장면 타임스탬프)를 표시. AI 사용 감점 0(메이커 뱃지).

## 빌드 · 아트

```bash
node scripts/build.mjs                        # assets/app.js 번들
python3 scripts/process_hall_art.py           # 아트 재처리 (원본: work/dd-games-hall/art_raw)
python3 scripts/process_char_art.py           # 치비 캐릭터 재처리 (원본: work/dd-games-hall/chars_raw)
python3 scripts/process_crt_posters.py        # CRT 포스터 재합성 (원본: assets/covers/*-wide.webp)
```

## 테스트

`work/dd-games-hall/e2e/hall_e2e.py` — Playwright 모바일 390×844·데스크톱 1280×720 **82 checks**
(층 이동·스와이프/관성/휠/드래그/방향키·캐비닛 탭→아바타 이동→프리뷰 카드→바로 플레이·내 메뉴·목록·딥링크·reduced-motion·`?stress=1000` 가상화/스트리밍 실측·캐릭터 5세트 27장 로드·-crt.webp만 요청·뒷모습 전환·콘솔 에러 0·외부 요청 0).
스크린샷: `shots/scale-1f-desktop.png` · `shots/scale-2f-action-mobile.png` · `shots/scale-preview-backview-mobile.png` (치비 비례 확대 검수, `e2e/scale_shots.py`) · `shots/chars-1f-desktop.png` · `shots/chars-2f-action-mobile.png` · `shots/chars-preview-backview-mobile.png` (외 `hall-*.png`).
결과: `work/dd-games-hall/e2e-result.json` · 스크린샷: `work/dd-games-hall/shots/`

## 다음 단계

- **일일 배치 심사 스케줄 등록**: `scheduled-actions/⚖️-dd-게임즈-일일-배치-심사/` — 메인 에이전트가 `scheduled-action register` 로 등록(02:00 KST · 최대 5건 · 대기 0건이면 `[silent]`).
- **게임별 SEO 페이지 `/g/{slug}/`**: 라이브 게임 텍스트 페이지 자동 생성(애드센스·검색 유입 대비).
- **J4 QA mp4 클립**: 자동 QA 의 15~30초 실플레이 클립을 `preview_clip_url` 로 연결 → `PreviewVideoManager` 가 캐비닛 프리뷰 카드에서 재생.
- 남은 폴리시: 마퀴/아치 폰트 다양화, 층별 벽 장식(포스터·시계) 소품, 캐비닛 탭 시 자동 스크롤 애니메이션 미세 조정.
