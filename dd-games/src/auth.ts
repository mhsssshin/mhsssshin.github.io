/**
 * Supabase Auth — Google OAuth (의존성 0 경량 클라이언트, 2027-01-02)
 *
 * 사용할 API는 supabase-js 와 같은 모양:
 *   signInWithOAuth({ provider: 'google', options: { redirectTo } }) · getSession() · onAuthStateChange(cb) · signOut()
 *
 * - DD_SUPABASE_URL / DD_SUPABASE_ANON_KEY 가 비어 있으면 configured === false.
 *   이때 signInWithOAuth 는 NOT_CONFIGURED 오류를 던지고, UI(개인 메뉴)는 콘솔 에러 없이
 *   「구글 로그인 연동 준비 중」 안내 모달을 띄운다.
 * - 두 값을 채우면(설정 방법: work/dd-games/AUTH_SETUP.md) 바로 Supabase /auth/v1/authorize?provider=google 로
 *   이동하고, 돌아온 URL 해시(#access_token=…)의 토큰으로 세션을 복원한다(implicit flow — 별도 서버 불필요).
 * - anon(publishable) 키는 클라이언트 공개용 키다. service_role 키 등 비밀 키는 절대 여기 넣지 않는다.
 */

export const DD_SUPABASE_URL = 'https://waevdbksckdgdnazmtkl.supabase.co';
export const DD_SUPABASE_ANON_KEY = 'sb_publishable_B2SaieIHhmnwywknUGgorA_pkfm-Fwh';

const LS_SESSION = 'ddGames.auth.session.v1';

export interface AuthUser {
  id: string;
  email: string;
  nickname: string;
  avatarUrl: string;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch ms
  user: AuthUser;
}

type Listener = (session: AuthSession | null) => void;

function baseUrl(): string { return DD_SUPABASE_URL.replace(/\/+$/, ''); }

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const part = token.split('.')[1] || '';
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(pad);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch { return null; }
}

function userFromToken(token: string): AuthUser {
  const claims = decodeJwtPayload(token) || {};
  const meta = (claims.user_metadata as Record<string, unknown> | undefined) || {};
  const email = typeof claims.email === 'string' ? claims.email : '';
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    id: str(claims.sub),
    email,
    nickname: str(meta.full_name) || str(meta.name) || str(meta.user_name) || (email ? email.split('@')[0] : '사용자'),
    avatarUrl: str(meta.avatar_url) || str(meta.picture),
  };
}

function userFromApi(u: Record<string, unknown> | null | undefined): AuthUser | null {
  if (!u) return null;
  const meta = (u.user_metadata as Record<string, unknown> | undefined) || {};
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const email = str(u.email);
  return {
    id: str(u.id),
    email,
    nickname: str(meta.full_name) || str(meta.name) || str(meta.user_name) || (email ? email.split('@')[0] : '사용자'),
    avatarUrl: str(meta.avatar_url) || str(meta.picture),
  };
}

export class AuthClient {
  private session: AuthSession | null = null;
  private listeners: Listener[] = [];
  private lastError = '';

  get configured(): boolean { return !!(DD_SUPABASE_URL && DD_SUPABASE_ANON_KEY); }
  get error(): string { return this.lastError; }

  /** 부팅 시 1회: OAuth 리다이렉트 결과(해시 토큰/오류) 처리 + 저장 세션 복원(만료 임박 시 refresh) */
  async init(): Promise<AuthSession | null> {
    try {
      const hash = location.hash && location.hash.length > 1 ? new URLSearchParams(location.hash.slice(1)) : null;
      const qs = new URLSearchParams(location.search);
      const err = hash?.get('error_description') || hash?.get('error') || qs.get('error_description');
      if (err) {
        this.lastError = err;
        this.stripUrl();
      } else if (hash && hash.get('access_token')) {
        const token = hash.get('access_token') || '';
        const s: AuthSession = {
          accessToken: token,
          refreshToken: hash.get('refresh_token') || '',
          expiresAt: Date.now() + (parseInt(hash.get('expires_in') || '3600', 10) || 3600) * 1000,
          user: userFromToken(token),
        };
        this.session = s;
        this.save();
        this.stripUrl();
        if (this.configured) await this.fetchUser();
      }
    } catch { /* noop */ }

    if (!this.session) this.load();
    if (this.session && this.configured && this.session.expiresAt < Date.now() + 60000) {
      await this.refresh();
    }
    this.emit();
    return this.session;
  }

  private load() {
    try {
      const raw = localStorage.getItem(LS_SESSION);
      if (!raw) return;
      const s = JSON.parse(raw) as AuthSession;
      if (s && s.accessToken && s.user) this.session = s;
    } catch { /* noop */ }
  }
  private save() {
    try {
      if (this.session) localStorage.setItem(LS_SESSION, JSON.stringify(this.session));
      else localStorage.removeItem(LS_SESSION);
    } catch { /* noop */ }
  }
  private stripUrl() {
    try { history.replaceState(null, '', location.pathname + location.search); } catch { /* noop */ }
  }

  private async fetchUser() {
    if (!this.session || !this.configured) return;
    try {
      const res = await fetch(`${baseUrl()}/auth/v1/user`, {
        headers: { apikey: DD_SUPABASE_ANON_KEY, Authorization: `Bearer ${this.session.accessToken}` },
      });
      if (!res.ok) return;
      const u = userFromApi(await res.json());
      if (u && this.session) { this.session.user = u; this.save(); this.emit(); }
    } catch { /* noop */ }
  }

  private async refresh(): Promise<void> {
    if (!this.session || !this.configured) return;
    try {
      const res = await fetch(`${baseUrl()}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: { apikey: DD_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: this.session.refreshToken }),
      });
      if (!res.ok) throw new Error('refresh ' + res.status);
      const data = await res.json();
      const token = String(data.access_token || '');
      if (!token) throw new Error('no token');
      this.session = {
        accessToken: token,
        refreshToken: String(data.refresh_token || this.session.refreshToken),
        expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
        user: userFromApi(data.user) || userFromToken(token),
      };
      this.save();
      this.emit();
    } catch {
      // refresh 실패 → 세션 정리(로그아웃 상태로)
      this.session = null;
      this.save();
      this.emit();
    }
  }

  async signInWithOAuth(opts: { provider: 'google'; options?: { redirectTo?: string } }): Promise<void> {
    if (!this.configured) throw new Error('NOT_CONFIGURED');
    const redirectTo = opts.options?.redirectTo || (location.origin + location.pathname);
    const url = `${baseUrl()}/auth/v1/authorize?provider=${encodeURIComponent(opts.provider)}`
      + `&redirect_to=${encodeURIComponent(redirectTo)}`;
    location.assign(url);
  }

  async getSession(): Promise<AuthSession | null> {
    if (!this.session) this.load();
    return this.session;
  }

  onAuthStateChange(cb: Listener): { data: { subscription: { unsubscribe(): void } } } {
    this.listeners.push(cb);
    return {
      data: {
        subscription: {
          unsubscribe: () => { this.listeners = this.listeners.filter((l) => l !== cb); },
        },
      },
    };
  }

  private emit() {
    for (const l of this.listeners.slice()) {
      try { l(this.session); } catch { /* noop */ }
    }
  }

  async signOut(): Promise<void> {
    if (this.session && this.configured) {
      try {
        await fetch(`${baseUrl()}/auth/v1/logout`, {
          method: 'POST',
          headers: { apikey: DD_SUPABASE_ANON_KEY, Authorization: `Bearer ${this.session.accessToken}` },
        });
      } catch { /* noop */ }
    }
    this.session = null;
    this.save();
    this.emit();
  }
}
