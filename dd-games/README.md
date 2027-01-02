# DD 게임즈 (DD Games) — 광장 프로토타입 · 스키마 (MVP Phase 1 / T1a·T1b)

> 한국적 정서(성수·익선동 현대 한옥 × 동네 문방구 오락실)의 2D 메타버스 오락실 광장.
> AI로 만든 HTML5 게임을 투고 → 자동 QA → 심사 → 광장 부스 입점 → 즉시 플레이·평가 → `로댕동` 쇼츠 리뷰로 이어지는 한국어 웹게임 플랫폼의 **1단계(스키마 + 광장 프로토타입)**.
> 설계 기준: `work/dd-games-prd/PRD.md` v1.1 · 목업 `dd-games-plaza-{mobile,desktop}.png`

- **라이브 프리뷰**: https://mhsssshin.github.io/dd-games/
- **기존 허브·게임 무수정**: `mhsssshin.github.io/games/*`와 운영 중인 게임 저장소들은 건드리지 않았다.
- **상태**: T1a = Supabase 마이그레이션 파일 준비 완료(운영 DB **미적용**) · T1b = 광장 프로토타입 로컬 JSON으로 100% 동작.

## 폴더 구조

```
index.html                 광장(Canvas 2D) + 목록 보기 + 부스 상세 시트 + 게시판 + 투고 폼 모달 + 플레이 오버레이
assets/
  app.js                   빌드 산출물 (src/*.ts → esbuild, ~63KB raw / ~20.5KB gz)
  style.css                UI 스타일 (한지·월넛·기와 팔레트)
  art/*.webp               images CLI 생성 스프라이트 18종 (부스 8 · 아치 · 정자 지붕 · 게시판 · 소품) + 돌바닥 타일
  covers/*.webp            댕동 허브 게임 커버 8종(640px WebP 재인코딩, 목록 보기에서 lazy 로드)
data/seed.json             프로토타입 로컬 시드 (게임 8종 + 데모 평점·플레이 수·한줄평)
src/
  main.ts                  부트스트랩 (seed fetch → UI/Plaza/SubmitForm)
  plaza.ts                 Canvas 광장: 등각 타일·깊이 정렬·카메라·A* 이동·NPC·말풍선·등불·벚꽃잎·배지
  avatar.ts                귀여운 2D 아바타 10종 × 4방향 걷기 (Canvas 벡터)
  ui.ts                    보기 전환·목록 카드·정렬/장르 필터·부스 상세 시트·한줄평·게시판·플레이 오버레이
  submit.ts                투고 폼 검증(§3.1)·자동 저장 Draft(localStorage)·제출 준비(로컬 토큰)
  ranking.ts               오늘 HOT 공식(0.6·plays7d + 0.25·reviews7d + 0.15·rating) · 베이즈 평점 · NEW 판정
  types.ts · constants.ts
scripts/
  build.mjs                esbuild 번들
  make_seed.py             data/seed.json 생성 (게임 메타는 supabase/002_seed_games.sql과 동일)
  process_art.py           images CLI 원본 PNG → 흰 배경 제거(가장자리 플러드필) → WebP · 돌바닥 미러 타일 · 커버 인코딩
supabase/
  001_dd_games_schema.sql  테이블 11종 + 뷰 + RLS + RPC 6종 (적용 전 마이그레이션 파일)
  002_seed_games.sql       부스 슬롯 0~16 + 시드 8종 (실제 라이브 URL 매핑)
SUPABASE_SETUP.md          적용 순서·검증 SQL·롤백·주의사항
```

## 실행

```bash
# 정적 서버 (fetch로 seed.json을 읽으므로 file:// 로는 동작하지 않는다)
python3 -m http.server 8787 --directory .

# 빌드 (esbuild)
npm run build        # 또는: node scripts/build.mjs

# 시드·아트 재생성 (선택)
python3 scripts/make_seed.py
python3 scripts/process_art.py   # 원본 PNG는 work/dd-games-mvp/art_raw/ 에 있음(저장소 미포함)
```

## T1b 프로토타입 기능

- **광장(Canvas 2D 등각 24×18 타일, 64×32)**: 기와 처마 아치 입구(`DD게임즈` 현판) · 청사초롱 등불(2.8초 깜박임) · 중앙 `HOT` 기와 정자 무대 · 정자 게시판 · 소나무/벚꽃 화분·벤치·분수·석등 · 한옥 상점 배경 · 벚꽃잎.
- **부스 8종**: 자작 4(`hotel-midnight`·`haulerang`·`ball-forge`·`ufo-feast`) + 허브 4(`chroma-frontier`·`marbleworks`·`inkwarden`·`aegis-core`). 슬롯 0 = HOT 무대, 슬롯 1~7 = 링 부스, 슬롯 8 = 게시판.
  부스마다 **별점·오늘 플레이 수 pill · 이름 현판 · NEW 배지 · HOT(왕관+불꽃) 배지**, 최신 한줄평 **말풍선**(사인파 부유, 최대 4개).
- **아바타**: 부스/바닥을 탭하면 A* 경로로 걸어가 도착 시 부스가 바운스하며 **상세 시트**가 열린다. **방향키·WASD** 이동 지원. NPC 8명이 광장을 배회.
- **광장 스와이프 팬(좌우·상하)**: 모바일 1손가락 터치·데스크톱 마우스 드래그로 카메라를 부드럽게 밀어 광장 전체(좌우 끝 부스까지 8개 부스)를 둘러본다. 짧은 관성(감쇠 3.8/s·최대 2600px/s) 후 광장 외곽 경계에서 클램프되고, 드래그로 판 동안에는 아바타 자동 추적을 멈춘다(`followCam=false`). 부스 탭·바닥 탭·방향키로 직접 아바타를 움직이면 추적이 부드럽게 재개된다. 이동량 9px 미만은 탭으로 판정하고, 9px 이상 스와이프는 부스 상세·아바타 이동을 트리거하지 않는다. `touch-action: none` + `pointercancel`/`lostpointercapture` + `setPointerCapture`로 페이지 스크롤·뒤로가기 제스처와 분리. 데스크톱(≥1024px)은 광장 전체뷰 고정(`camFixed=true`)이라 드래그해도 카메라가 움직이지 않고 탭 오판정만 막는다. 하단 힌트: 모바일 `드래그로 광장 구경 · 부스를 누르면 아바타가 달려가요`.
- **상세 시트(실행 카드)**: 커버·태그·별점(표수)·오늘/주간 플레이·설명·태그 반응 상위 3(막대)·조작법·제작자·입점일·인증번호·**바로 플레이**(샌드박스 iframe 오버레이) · 새 탭에서 열기 · **한줄평 작성**(별점 1~5 + 태그 반응 0~3 + 60자) · 신고.
- **목록 보기 토글**: `[광장 | 목록 보기]` 세그먼트(상태 localStorage) → 카드 그리드(커버 16:9 lazy · HOT/NEW/로댕동 픽 리본 · ★평균(표수) · 장르/AI 칩 · 오늘·주간 플레이) + 정렬(`HOT·신규·평점·전체`) + 장르 필터.
- **게시판 모달**: 오늘 HOT(공식·점수) / 주간 TOP 3 / 신규 입점 / 로댕동 픽 / 최근 한줄평.
- **게임 올리기(투고 폼)**: §3.1 필드 전부(제목·슬러그 자동·한 줄 소개·상세 설명·장르·태그·조작법·플레이 방식(URL/파일)·커버 3종·AI 도구 태그·제작자·연락 이메일·연령 등급·저작권 체크 5종·**리뷰 쇼츠 제작·게재 동의(allow_youtube_review)**) + **자동 QA 안내** + **Draft 자동 저장/복원**(localStorage) + 검증(14종) + 제출 준비 화면(32자 hex 토큰·상태 페이지 예정 URL — 서버 전송은 T2/T3 Supabase 연결 후).
- **플레이 오버레이**: 상단 바(← 광장으로 · 제목 · ★ · 새 탭 · 다음 게임 ▶) + iframe `sandbox="allow-scripts allow-pointer-lock allow-forms"`(같은 오리진에 `allow-same-origin` 금지 — PRD §5.4), 로딩 스피너·지연 안내.
- **딥링크**: `?booth={slug}` → 해당 부스로 이동 후 상세 시트 열기(쇼츠 고정 댓글 직링크용).
- **접근성**: 부스 미러 버튼(sr-only), 키보드 Tab/Enter/Esc, `prefers-reduced-motion` 정지.
- **품질**: 콘솔 에러 0 · 첫 로드 외부 요청 0(자체 자산만) · 첫 로드 gz 환산 **≈330KB**(예산 400KB) · 모바일 390×844 / 데스크톱 1280×720.

### 프로토타입 한계 (의도된 범위)
- 평점·플레이 수·한줄평은 `data/seed.json`의 **데모 수치**(실측 아님, `demo:true`). Supabase 연결(T2/T6) 시 `get_plaza()` 응답으로 교체.
- 투고 제출·한줄평·신고는 서버 전송 없이 **이 브라우저(localStorage)**에만 저장된다. 실제 접수는 `submit_game` RPC(T3).
- `supabase/*.sql`은 **운영 DB에 적용하지 않았다.** 적용은 `SUPABASE_SETUP.md` 절차로 MH가 수동 실행.
- T2~T6(목록·상세 고도화, 투고/상태 페이지, 자동 QA Playwright 워커·클립 녹화, 어드민 심사, 랭킹·리뷰 RPC 연동)는 다음 단계.

## 검증 (2027-01-02)

- e2e `work/dd-games-mvp/e2e/e2e.py` — 모바일 390×844(DPR2) + 데스크톱 1280×720, **48/48 PASS**, 콘솔 에러 0, 외부 요청 0(플레이 오버레이 테스트 전까지).
- 스와이프 팬 e2e `work/dd-games-mvp/e2e/swipe.py` — 모바일 390×844 CDP 터치 스와이프 + 데스크톱 마우스 드래그, **33/33 PASS**(결과 `work/dd-games-mvp/swipe-result.json`). 느린 좌 스와이프 `camX 96 → 367.07`(손 뗀 뒤 관성 `Δ+65.9px`), 빠른 좌 스와이프 `camX 560`(우측 경계, 볼 포지 `sx=168.5`), 우 스와이프 반복 `camX −360`(좌측 경계, 잉크워든 `sx=215.3`), 세로 스와이프 `camY 357.69` 고정 클램프, 스와이프 중 모달 0·아바타 이동 0, 팬 후 탭→상세·추적 재개, 6px 미세 이동은 팬 미처리. 스크린샷 `work/dd-games-mvp/shots/swipe-left-mobile.png` · `swipe-right-mobile.png`.
- 스크린샷 `work/dd-games-mvp/shots/`: `plaza-mobile.png` · `plaza-desktop.png` · `list-view-mobile.png` · `booth-modal-mobile.png` · `submit-modal-mobile.png` (+ `board-modal-*` · `submit-result-mobile.png` · `submit-modal-mobile-consent.png` · `play-overlay-mobile.png` · `booth-modal-desktop.png` · `list-view-desktop.png` · `board-modal-desktop.png` · `submit-modal-desktop.png`).
- 측정: 모바일 readyAt **361ms** · 데스크톱 **183ms**(로컬 headless, 스로틀 없음) · 목록 토글 **85ms** · 첫 로드 전송 raw 399KB(모바일)/429KB(데스크톱) → **gz 환산 330KB**(text gz 35.7KB + 이미지 294.3KB).
- SQL: 실제 PostgreSQL 파서(pglast v8.9 / libpg_query)로 001 94 statements·002 4 statements·plpgsql 함수 8개 본문까지 구문 검증 OK(로컬 PG 서버 부재로 실 DB 실행은 미실시).
