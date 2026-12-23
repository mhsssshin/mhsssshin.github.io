# 댕동 허브 (Dangdong Hub)

직접 만들고 운영하는 웹 프로젝트를 한 페이지에 모은 허브입니다.
GitHub Pages 루트 저장소(`mhsssshin.github.io`)의 `main` 브랜치에서 서비스합니다.

**운영 URL**: https://mhsssshin.github.io/

## 구성

| 항목 | 주소 | 설명 |
| --- | --- | --- |
| 댕동 계산기 | `/webtool/` | 2026 연봉 실수령액·미국주식 양도세·카드 소득공제 계산기 3종 (별도 저장소 `mhsssshin/webtool`) |
| 게임 | `/games/` | 직접 만든 웹 게임 9종을 아이콘 그리드로 모은 포털. 게임마다 플레이 페이지 `/games/<slug>.html` |
| 크로마 프론티어 | `/ChromaFrontier/` | 원소 조합 턴제 픽셀 영토전 퍼즐 (Unity WebGL, `mhsssshin/ChromaFrontier`). `/games/`에도 타일로 들어 있음 |
| 책 | `/books/` | 웹에서 읽는 책. `books/<slug>/`는 ebook 저장소의 `scripts/build_web.py`로 만든 **생성물이니 직접 고치지 말 것** (책 목록·`books/sitemap.xml`도 같이 생성) |
| 로롱에듀 | `/RR_Math/` · `/RR_Hangul/` · `/RR_books/` | 아이 맞춤 학습 앱 — 로롱수학·로롱한글·로롱북스 |

## 파일

| 파일 | 설명 |
| --- | --- |
| `index.html` | 허브(사이트맵). 프로젝트 카드 + 전체 주소 목록 |
| `about.html` / `privacy.html` / `contact.html` | 소개 · 개인정보처리방침 · 문의 |
| `salary.html` / `us-stock.html` / `card.html` | `/webtool/` 해당 페이지로 보내는 안내 리다이렉트(noindex) |
| `ads.txt` | AdSense 승인용 (`pub-5359505259767029`) |
| `robots.txt`, `sitemap.xml` | 검색엔진·애드센스 크롤러용 |
| `css/hub.css` | 허브 공통 스타일 |
| `css/games.css` | 게임 포털·플레이 페이지 스타일 (어두운 아케이드 톤) |
| `games/` | 게임 포털(`index.html`), 플레이 페이지, 게임 빌드(`<slug>/`), 타일·포스터·호버 영상(`media/`). **생성물이니 직접 고치지 말 것** |
| `tools/build_games.mjs` | `games/`를 만드는 스크립트. 게임 목록·소개 문구·조작법이 여기 있음 |
| `.nojekyll` | Jekyll 처리 비활성화 |

계산기 본체(HTML·CSS·JS)는 이 저장소에 없습니다. `mhsssshin/webtool`이 단일 원본이며,
루트에 있던 복제본은 검색 중복을 없애기 위해 리다이렉트 페이지만 남겼습니다.

## 게임 갱신

게임 저장소들은 이 저장소 옆 `../CrazyGames_projects/` 에 있다고 가정합니다 (`GAMES_SRC`로 바꿀 수 있음).
각 게임의 **커밋된** 소스를 빌드하므로, 게임 쪽 작업을 먼저 커밋하세요 (커밋 안 된 변경이 있으면 멈춥니다).

```bash
node tools/build_games.mjs           # 9종 빌드 + 타일/포스터/호버 영상(ffmpeg) + 페이지 + sitemap  (~1분)
node tools/build_games.mjs --pages   # 문구만 바꿨을 때: 페이지와 sitemap만 다시 생성
```

- CrazyGames SDK 태그는 빌드에서 빠집니다. 게임은 로컬 저장으로 돌고, 광고 보상은 쓸 수 없습니다.
- 게임 추가: `GAMES` 배열에 한 줄 추가 (`dir`=저장소 폴더, `store_assets/`의 커버·프리뷰를 사용).
  다른 곳에 올라가 있는 게임은 `external` 경로와 세로 스크린샷(`tools/media-src/`)으로 넣습니다.
- `games/builds.json`에 게임별 빌드 커밋과 용량이 남습니다.

## 배포

```bash
git add -A && git commit -m "..." && git push origin main
```
