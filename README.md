# 댕동 허브 (Dangdong Hub)

직접 만들고 운영하는 웹 프로젝트를 한 페이지에 모은 허브입니다.
GitHub Pages 루트 저장소(`mhsssshin.github.io`)의 `main` 브랜치에서 서비스합니다.

**운영 URL**: https://mhsssshin.github.io/

## 구성

| 항목 | 주소 | 설명 |
| --- | --- | --- |
| 댕동 계산기 | `/webtool/` | 2026 연봉 실수령액·미국주식 양도세·카드 소득공제 계산기 3종 (별도 저장소 `mhsssshin/webtool`) |
| 크로마 프론티어 | `/ChromaFrontier/` | 원소 조합 턴제 픽셀 영토전 퍼즐 (Unity WebGL, `mhsssshin/ChromaFrontier`) |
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
| `.nojekyll` | Jekyll 처리 비활성화 |

계산기 본체(HTML·CSS·JS)는 이 저장소에 없습니다. `mhsssshin/webtool`이 단일 원본이며,
루트에 있던 복제본은 검색 중복을 없애기 위해 리다이렉트 페이지만 남겼습니다.

## 배포

```bash
git add -A && git commit -m "..." && git push origin main
```
