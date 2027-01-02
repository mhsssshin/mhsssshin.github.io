# DD 게임즈 — 90년대 오락실 층별 복도 (C안 · v0.3.0)

> AI로 만든 HTML5 게임이 **1F 로비 + 2F~7F 장르 층의 정면 2D 횡스크롤 복도**에 인기순으로 진열되는 한국어 웹게임 플랫폼.
> 라이브: https://mhsssshin.github.io/dd-games/

기준 컨셉: `work/dd-games-concepts/concept-c-2d-sidescroll-v2.png` (2027-01-02 MH가 최종 공간 구조로 확정)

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
data/seed.json              시드 8종 (v2 배치 필드 포함 그대로 유지)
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
src/submit.ts               투고 폼
src/main.ts                 부트·배치·딥링크·window.__DD 훅(ui·hall·submit·personal·placed·floors)
scripts/build.mjs           esbuild 번들
scripts/process_hall_art.py images CLI 원본 → 알파 WebP 스프라이트·타일·실측 메타(work/dd-games-hall/art-meta.json)
scripts/process_char_art.py characters 원본(work/dd-games-hall/chars_raw) → 알파 WebP 캐릭터 27장(work/dd-games-hall/chars-meta.json)
scripts/process_crt_posters.py 가로 커버(assets/covers) → CRT 비율 무잘림 포스터 <slug>-crt.webp 8장
scripts/process_logo.py     로고 B안(뱅갈 네이비) → 마크·파비콘·앱아이콘·OG
supabase/                   v1 스키마·시드 SQL (J3 실연동 예정)
```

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

- **J3 Supabase 실연동**: `supabase/001_dd_games_schema.sql` RPC 로 게임·평점·한줄평·투고를 라이브 데이터로(현재 프로토타입은 시드 + localStorage).
- **J4 QA mp4 클립**: 자동 QA 의 15~30초 실플레이 클립을 `preview_clip_url` 로 연결 → `PreviewVideoManager` 가 캐비닛 프리뷰 카드에서 재생.
- 남은 폴리시: 마퀴/아치 폰트 다양화, 층별 벽 장식(포스터·시계) 소품, 캐비닛 탭 시 자동 스크롤 애니메이션 미세 조정.
