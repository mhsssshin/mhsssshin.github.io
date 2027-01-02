# DD 게임즈 — Google 로그인(Supabase Auth) 설정 5단계 체크리스트

> 현재 상태(2027-01-02 저녁): **5단계 모두 완료 — 실연동 켜짐.** Google Cloud OAuth 클라이언트 `DD Games Web`(웹 애플리케이션, 리디렉션 URI `https://waevdbksckdgdnazmtkl.supabase.co/auth/v1/callback`) 생성 · Supabase `Authentication → Providers → Google` Enabled · Redirect URL `https://mhsssshin.github.io/dd-games/` + `https://ddgames-kr.pages.dev/`(2027-01-02 Cloudflare Pages 배포 시 추가) 등록 · `src/auth.ts` 두 상수 채움 · 빌드·배포 완료.
> `GET /auth/v1/authorize?provider=google&redirect_to=https://mhsssshin.github.io/dd-games/` → **302 → accounts.google.com**. Client Secret 은 Supabase 대시보드에만 저장(문서·파일·저장소에 없음).
> (아래 5단계는 기록용 체크리스트. `src/auth.ts` 두 값이 비어 있을 때만 「구글 로그인 연동 준비 중」 안내 모달이 뜬다.)
>
> - 재사용할 기존 프로젝트: **`rodangdong-games`** (`https://waevdbksckdgdnazmtkl.supabase.co`, `work/supabase-leaderboard-config.md`)
> - 2027-01-02 실측: 이 프로젝트의 Google provider 는 아직 꺼져 있음 — `GET /auth/v1/authorize?provider=google` → HTTP 400 `validation_failed: Unsupported provider: provider is not enabled`
> - **절대 넣지 말 것**: `service_role` 키·DB 비밀번호·Google client secret (클라이언트 번들에 들어감). 여기에는 **Project URL + publishable(anon) 키**만.

## 1) Google Cloud — OAuth 클라이언트 만들기
1. https://console.cloud.google.com → 프로젝트 선택(없으면 생성) → **API 및 서비스 → OAuth 동의 화면**
   - User Type: External · 앱 이름 `DD 게임즈` · 지원 이메일 `junsia694@gmail.com` · 범위 `email`, `profile` 만.
   - 게시 상태: 프로덕션(또는 테스트 중이면 테스트 사용자에 본인 계정 추가).
2. **API 및 서비스 → 사용자 인증 정보 → 사용자 인증 정보 만들기 → OAuth 클라이언트 ID**
   - 애플리케이션 유형: **웹 애플리케이션** · 이름 `DD 게임즈 Web`
   - **승인된 리디렉션 URI** (정확히 이 문자열 1개):
     ```
     https://waevdbksckdgdnazmtkl.supabase.co/auth/v1/callback
     ```
     (로컬 테스트까지 할 때만 `http://localhost:…` 는 Supabase 콜백이라 필요 없음 — Supabase Redirect URL 쪽만 추가)
3. 생성된 **Client ID / Client secret** 을 복사해 둔다(다음 단계에서 Supabase에 붙여 넣음).

## 2) Supabase — Google provider 켜기
1. https://supabase.com/dashboard → 프로젝트 **`rodangdong-games`** (`waevdbksckdgdnazmtkl`)
2. **Authentication → Providers → Google** → Enable 토글 ON
3. 1)에서 받은 **Client ID** · **Client Secret** 입력 → **Save**

## 3) Supabase — Redirect URL 허용
1. **Authentication → URL Configuration**
2. **Site URL**: `https://mhsssshin.github.io/dd-games/`
3. **Redirect URLs** 에 추가:
   ```
   https://mhsssshin.github.io/dd-games/
   ```
   (로컬 테스트용으로 필요하면 `http://localhost:8000/` 같은 주소도 함께 추가)
4. Save.

## 4) `src/auth.ts` 설정값 채우기
`work/dd-games/src/auth.ts` 맨 위 두 줄만 채운다(기존 `work/supabase-leaderboard-config.md` 값 그대로 재사용 가능):

```ts
export const DD_SUPABASE_URL = 'https://waevdbksckdgdnazmtkl.supabase.co';
export const DD_SUPABASE_ANON_KEY = 'sb_publishable_…'; // publishable(anon) 공개 키
```

> `DD_SUPABASE_ANON_KEY` 는 클라이언트 공개용(publishable) 키다. RLS 가 켜진 테이블에만 접근된다.
> (Supabase 대시보드 → Project Settings → API 에서 **publishable** 키를 복사. legacy anon JWT 도 동작.)

## 5) 빌드 · 배포 · 확인
```bash
cd work/dd-games
export PATH=/workspace/.tools/node-v24.24.0-linux-x64/bin:$PATH
node scripts/build.mjs            # src/main.ts → assets/app.js
# hub repo(mhsssshin/mhsssshin.github.io) dd-games/ 로 동기화 후 커밋·푸시
```
- 라이브 `https://mhsssshin.github.io/dd-games/` → 헤더 `내 메뉴` → **Google로 로그인** → Google 계정 선택
- 돌아온 주소가 `https://mhsssshin.github.io/dd-games/#access_token=…` 로 시작하면 성공
  (앱이 해시를 읽어 세션 저장 후 주소를 깨끗하게 정리하고, 버튼이 아바타·닉네임으로 바뀜 → 드로어에서 `로그아웃`)
- 문제가 생기면 Supabase **Authentication → Logs** 와 Google Cloud OAuth 오류 메시지(`redirect_uri_mismatch` 등)를 확인.

## 동작 메모 (구현)
- `src/auth.ts`: supabase-js 와 같은 모양의 경량 REST 클라이언트 —
  `signInWithOAuth({ provider:'google', options:{ redirectTo } })` → `GET {url}/auth/v1/authorize?provider=google&redirect_to=…` 로 이동(implicit flow, 서버 불필요),
  복귀 시 `#access_token`·`#refresh_token` 을 세션으로 저장하고 `GET /auth/v1/user` 로 프로필 갱신,
  만료 임박 시 `POST /auth/v1/token?grant_type=refresh_token`, `signOut()` → `POST /auth/v1/logout` + 로컬 삭제.
- 세션 저장소: `localStorage['ddGames.auth.session.v1']`.
- 최근 플레이 기록: `localStorage['ddGames.recentPlays.v1']` — `{ gameId, playedAt, count }` 최대 10개(로컬 전용, 로그인 후 Supabase `play_history` 동기화 훅 `PlayHistorySync` 는 J3에서 연결).
