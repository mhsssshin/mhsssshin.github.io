# DD 게임즈 — 방사형 한옥 게임 도시 (v2.0 · J1)

> AI로 만든 HTML5 게임이 **6개 장르 지구의 방사형 동심원 한옥 게임 도시**에 인기순으로 입점하는 한국어 웹게임 플랫폼.
> 라이브: https://mhsssshin.github.io/dd-games/

설계서: `work/dd-games-prd/PRD-v2.md` (커밋 `759244d`) · 컨셉 목업 `work/dd-games-prd/dd-games-v2-*.png`

## 이번 버전 (2027-01-02 J1 — 방사형 도시 v1.0)

- **도시 구조 (PRD v2 §2)**: 정중앙 `Ring 0` 「함께 만드는 게임」 릴레이 정자(팔각) + 6개 장르 섹터(60°씩: 액션·아케이드·퍼즐·전략·캐주얼·시뮬레이션) + 12겹 동심원 링(`R_CORE 64 · RING_W 52 · R_CITY 700wu`, 수용 1,020석).
  - 배경: `assets/city/city-backdrop.webp` (2048², `scripts/bake_city.py`가 절차적 지형 + `images` CLI 스프라이트로 베이크 — 섹터 색 바닥·대로·링 산책로/도로·로터리·성벽·6성문·개울·다리·연못·한옥 마을·정원수·섹터 랜드마크).
  - 섹터 랜드마크: 액션(무예 망루)·아케이드(오락기 탑)·퍼즐(조각 정자)·전략(장기판 망루)·캐주얼(사탕 가회전목마)·시뮬레이션(물레방아 농장).
- **인기순 동심원 배치 (PRD v2 §3)**: `rank_score = 100·(0.40·plays_n + 0.25·0.35 + 0.20·rating_n + 0.15·fresh_n)` → 섹터별 점수순으로 Ring 1부터, 링 안에서는 **가운데 슬롯 우선**(1위가 섹터 중심). `src/city/polar.ts` · 시드 계산 `scripts/make_city_seed.py`.
  - 현재 시드 8종: ball-forge·aegis-core(액션) / ufo-feast·haulerang(아케이드) / marbleworks(퍼즐) / chroma-frontier·inkwarden(전략) / hotel-midnight(캐주얼) — 모두 Ring 1 명당. 시뮬레이션은 신작 모집.
- **입주 대기 제거(2027-01-02)**: 빈 푯말 23석을 전부 걷어 내고 실제 게임 8종만 노출한다. 섹터에 2개만 있으면 호 양쪽으로 넓게(±19.8°) 균등 배치해 커진 푯말이 겹치지 않는다.
- **푯말·포스터 확대(2027-01-02)**: `signpost_frame.webp`(258×384)에서 지붕+게시판 패널만 125×236으로 재합성(나무 테두리 얇게 → 포스터가 푯말의 73%×62%, 기존 36%×39%). `SIGNPOST.worldW 33` → 모바일 LOD1(z=1.0) 푯말 33px·포스터 24×39px, LOD2(z=1.6) 푯말 53px·포스터 39×62px, 포커스 1.3배.
- **근접 포스터 스트리밍(`PosterStreamManager`, 2027-01-02)**: 포스터를 한꺼번에 로드하지 않고 카메라 중심에서 가까운 순 **최대 24개**만 `new Image()` 로드, 반경(로드 260wu·해제 400wu) 밖/LRU 초과는 `src` 비우고 Map 제거. 로딩 중·해제된 푯말은 장르 색+첫 글자 플레이스홀더, 로드 시 180ms 페이드인. LOD0(전체보기)에서는 전부 해제.
- **개인 메뉴(`내 메뉴`, 2027-01-02)**: 헤더 우측 버튼 → ① 계정(`Google로 로그인` — Supabase Auth Google OAuth, 미설정 시 안내 모달, `AUTH_SETUP.md`) ② 최근 플레이 게임(`localStorage ddGames.recentPlays.v1`, `{gameId,playedAt,count}` 최대 10개·UI 6개, 바로 플레이·도시에서 보기) ③ 맞춤 추천 게임(최근 플레이 장르 가중치+미플레이/오래된 게임 우선+rank_score, 최대 4개·추천 이유 1줄, 기록 없으면 인기순 4개).
- **자유 줌 + 3단계 시맨틱 LOD (PRD v2 §5)**:
  - 입력: 모바일 두 손가락 핀치(초점 고정)·한 손가락 스와이프+관성·더블탭, 데스크톱 휠(커서 초점)·드래그, 우측 `+ − ⛶` 버튼, 키보드 `+/−/0`, 방향키·WASD 아바타 이동.
  - `z_min` = 뷰포트에 맞춘 가변값(모바일 390×844 → **0.27**, 데스크톱 1280×720 → **0.463**), 최대 2.0.
  - **LOD 0 (z<0.52~0.58)**: 섹터 색·현판(화면 고정 크기)·링·게임 밀도 히트맵·아바타 점. 개별 푯말/텍스트 없음.
  - **LOD 1 (0.52~1.19)**: 기와 푯말 + 실제 커버 포스터 + 이름 알약(왕관·이름·★평점·NEW/이사 배지 한 줄, 겹침 회피 배치)·인기 링 강조.
  - **LOD 2 (z≥1.19)**: 근접(R_IN 34 / R_OUT 44wu, 120ms 체류) 시 푯말 글로우 + **상세 카드**(포스터 폴백 미리보기 프레임 + 1탭 `바로 플레이` + `자세히`) · 단일 `PreviewVideoManager`(muted·loop·playsinline·preload=none, `preview_clip_url`이 오면 영상 재생, 없으면 정지 커버 모션 폴백).
  - 히스테리시스(0.52/0.58, 1.11/1.19) + 전환 디바운스 80ms · 화면 내 푯말 >200이면 LOD0 강등 · >60이면 라벨은 HOT/NEW/근접만.
- **기존 기능 유지**: 상단 `도시 / 목록 보기` 토글, `+ 게임 올리기` 투고 폼(유튜브 리뷰 동의 포함), 상세 시트·한줄평·게시판 모달·플레이 오버레이(sandbox iframe)·HOT 티커.
- **신규 HUD**: LOD 칩(전체·거리·근접), 장르 지구 칩(원탭 워프), **원형 미니맵**(6섹터 색·링·게임 점·아바타·뷰포트 사각형, 섹터 원탭 워프·드래그 팬·중앙 탭=로터리), 릴레이 정자 모달(안내·씨앗 게임 V1), `?stress=N` 더미 부하 테스트, `?booth=slug`·`?sector=id`·`?view=city`·`?genre=id` 딥링크.
- **로고**: `assets/logo/dd-logo-mark.webp`(딥네이비 라운드 배지 + 뱅갈고양이 2마리) · `favicon-16/32.png` · `apple-touch-icon.png` · `icon-512.png` · `og-logo.png` — 헤더 마크·파비콘·OG 연결 (`scripts/process_logo.py`).

## 구조

```
index.html                도시 캔버스 + HUD + 근접 카드 + 시트/모달/플레이 오버레이
assets/style.css          v1 스타일 + v2 도시 HUD·근접 카드·릴레이 모달
assets/app.js             esbuild 번들 (src/main.ts → IIFE, es2019, minify)
assets/city/              city-backdrop.webp · relay_pavilion.webp · signpost_frame.webp · landmarks/houses/trees (베이크 원본) · posters/<slug>-s|l.webp
assets/covers/            640px 가로 커버 (목록·근접 카드 폴백)
assets/logo/              로고 B안(뱅갈 네이비) 마크·파비콘·OG
data/seed.json            시드 8종 + v2 배치 필드(sector·ring·radial_angle·rank_score·rank_in_sector)
src/city/constants.ts     월드 상수·6섹터·장르 매핑·사인포스트 메타
src/city/polar.ts         극좌표·링 용량·rank_score·인기순 배치(부분 링 균등 분배)
src/city/lod.ts           LOD 밴드·히스테리시스
src/city/camera.ts 없음   카메라·줌·입력·렌더는 city.ts에 통합
src/city/city.ts          방사형 도시 캔버스 엔진(줌/팬/핀치·LOD 렌더·근접·미니맵·NPC·벚꽃잎)
src/city/frames.ts        섹터별 푯말 프레임 캔버스(지붕+패널 재합성, 깃발 색 틴트)
src/city/posterstream.ts  PosterStreamManager — 근처 최대 24개 포스터 로드·LRU/반경 밖 해제
src/auth.ts               Supabase Auth Google OAuth 경량 클라이언트(미설정 시 안내 모달)
src/personal.ts           내 메뉴(계정·최근 플레이 localStorage·맞춤 추천)
src/city/proxcard.ts      LOD2 근접 상세 카드 (DOM)
src/city/video.ts         PreviewVideoManager — 단일 <video> 재사용(영상 동시 1개)
src/city/stress.ts        ?stress=N 더미 게임 생성기
src/ui.ts                 목록·게시판·상세 시트·한줄평·릴레이 모달·플레이 오버레이
src/submit.ts             투고 폼 (open(sectorGenre) 장르 미리 선택)
src/main.ts               부트·배치·딥링크·window.__DD 훅
scripts/build.mjs         esbuild 번들
scripts/bake_city.py      배경 베이크 (절차적 지형 + 스프라이트 합성 → 2048² WebP)
scripts/process_city_art.py  images CLI 원본 → 알파 WebP 스프라이트·사인포스트 프레임·포스터 크롭
scripts/process_logo.py   로고 B안(logo-b-bengal-navy.png) → 마크·파비콘·앱아이콘·OG
scripts/make_city_seed.py 시드에 배치 필드 기록 (클라 polar.ts와 동일 규칙)
supabase/                 v1 스키마(002 시드) — v2 RPC/재배치 SQL은 J3
```

## 빌드

```bash
export PATH=/workspace/.tools/node-v24.24.0-linux-x64/bin:$PATH
node scripts/build.mjs          # src/main.ts → assets/app.js
python3 scripts/make_city_seed.py   # 시드 배치 필드 갱신 (선택)
python3 scripts/process_city_art.py # 아트 재처리 (원본: work/dd-games-city/art_raw)
python3 scripts/bake_city.py        # 배경 재베이크
python3 scripts/process_logo.py     # 로고 재추출
```

## e2e

`work/dd-games-city/e2e/city_e2e.py` (Playwright, 모바일 390×844 + 데스크톱 1280×720 + `?stress=100`/`?stress=1000` + 딥링크 + reduced-motion).
최근 결과: **62/62 통과**, 콘솔 에러 0, 플레이 전 외부 요청 0. 스크린샷 `work/dd-games-city/shots/radial-*.png`, 결과 `work/dd-games-city/e2e-result.json`.

## 다음 단계 (PRD v2 §7)

- J3: Supabase `get_city_state()`·`v_game_rank_score`·`recompute_city_ranking()`(매일 00:00 KST)·`ranking_snapshots`·이사 배지 실데이터.
- J4: 자동 QA 클립 후처리 → `preview_clip_url`(480×270 mp4 ≤400KB) 을 `PreviewVideoManager`에 연결, 푯말 2배율 스프라이트.
- v1.5: 미니맵 고도화·검색·시간별 랭킹 이사·admin 배치 맵. v2.0: 계보도·Fork·가지 투표·쇼츠 자동화.
