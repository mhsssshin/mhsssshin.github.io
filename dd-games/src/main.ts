import { SeedData } from './types';
import { Hall, HallCallbacks } from './hall/hall';
import { placeHall, HallGame } from './hall/place';
import { FLOORS, FLOOR_BY_ID, FloorId, GENRE_FLOORS, resolveFloor } from './hall/constants';
import { makeStressGames } from './hall/stress';
import { UI, PlacementInfo, ViewName } from './ui';
import { GENRES } from './constants';
import { AuthClient, AuthSession } from './auth';
import { PersonalMenu } from './personal';
import { DevCenter } from './dev';
import { AdminPanel } from './admin';
import {
  HOT_WEIGHTS, loadLiveSeed, newSessionKey, postPlayEvent, submitReview as dbSubmitReview,
  friendlyError, isAdmin,
} from './db';

function navHash(view: ViewName) {
  try {
    const base = location.pathname + location.search;
    history.replaceState(null, '', view === 'dev' || view === 'admin' ? `#${view}` : base);
  } catch { /* noop */ }
}

async function boot() {
  const loading = document.getElementById('plazaLoading');
  const params = new URLSearchParams(location.search);
  const stress = Math.max(0, Math.min(1000, parseInt(params.get('stress') || '0', 10) || 0));

  // ---------------- 라이브 데이터: seed.json 하드코딩 제거 · Supabase dd_games / v_dd_game_metrics 실시간 로드
  let seed: SeedData;
  if (stress > 0) {
    seed = { demo: true, generated_at: new Date().toISOString(), hot_weights: HOT_WEIGHTS, games: [], bubbles: [] };
  } else {
    try {
      seed = await loadLiveSeed();
    } catch (err) {
      const sub = document.querySelector('#plazaLoading .loading-sub');
      if (sub) sub.textContent = '오락실 데이터를 불러오지 못했어요. 새로고침해 주세요.';
      console.warn('[DD] live load failed', err);
      return;
    }
  }

  const nowMs = new Date(seed.generated_at).getTime() || Date.now();
  // 표시용 게임 목록(스트레스 모드면 더미로 교체) — DB 가 비면 0개(빈 오락실 안내 UI)
  const games = stress > 0 ? makeStressGames(stress, nowMs) : seed.games.map((g) => ({ ...g }));
  const { placed, byFloor, top3 } = placeHall(games, nowMs, stress);

  const canvas = document.getElementById('plazaCanvas') as HTMLCanvasElement;
  const wrap = document.getElementById('canvasWrap') as HTMLElement;
  const proxEl = document.getElementById('proxCard') as HTMLElement;

  let hall: Hall;
  let ui: UI;
  let personal: PersonalMenu | null = null;
  let dev: DevCenter;
  let admin: AdminPanel;

  // ---------------- 인증(Google OAuth · Supabase Auth)
  const auth = new AuthClient();
  let session: AuthSession | null = await auth.init();
  auth.onAuthStateChange((s) => { session = s; });

  // ---------------- 플레이 이벤트 실측 (바로 플레이 열기/닫기 → dd_play_events start/end)
  let playSession: { gameId: string; slug: string; sessionKey: string; startedAt: number; source: string } | null = null;
  const playStart = (slug: string, source: string) => {
    const g = ui.game(slug);
    if (!g || !g.id) return;
    if (playSession) playEnd();
    const sk = newSessionKey();
    playSession = { gameId: g.id, slug, sessionKey: sk, startedAt: performance.now(), source };
    void postPlayEvent({
      gameId: g.id, sessionKey: sk, event: 'start', source,
      userId: session?.user.id ?? null, token: session?.accessToken ?? null,
    }).catch(() => { /* 지표 기록 실패는 앱 동작에 영향 없음 */ });
  };
  const playEnd = () => {
    if (!playSession) return;
    const p = playSession;
    playSession = null;
    const dur = (performance.now() - p.startedAt) / 1000;
    void postPlayEvent({
      gameId: p.gameId, sessionKey: p.sessionKey, event: 'end', durationSec: dur, source: p.source,
      userId: session?.user.id ?? null, token: session?.accessToken ?? null,
    }).catch(() => { /* noop */ });
  };
  window.addEventListener('pagehide', () => playEnd());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') playEnd(); });

  const placementOf = (slug: string): PlacementInfo | null => {
    const p = placed.find((x) => x.game.slug === slug);
    if (!p) return null;
    return {
      floorId: p.floor.id, floorCode: p.floor.code, floorName: p.floor.name,
      floorIndex: FLOORS.findIndex((f) => f.id === p.floor.id),
      floorColor: p.floor.color, floorSoft: p.floor.soft, floorDark: p.floor.dark,
      rankInFloor: p.rankInFloor, floorCount: p.floorCount, rankScore: p.rankScore,
      topRank: p.topRank, isTop3: p.isTop3,
    };
  };

  let liveDirty = false;
  const reloadToPlaza = () => {
    try { history.replaceState(null, '', location.pathname + location.search); } catch { /* noop */ }
    location.reload();
  };
  const openPlaza = () => {
    if (liveDirty) { reloadToPlaza(); return; }
    navHash('plaza');
    ui.setView('plaza');
  };
  const openDev = (genre?: string) => {
    if (genre && GENRES[genre]) dev.presetGenre(genre);
    navHash('dev');
    ui.setView('dev');
  };
  const login = (next: 'dev' | 'admin') => {
    try { sessionStorage.setItem('dd.auth.next', next); } catch { /* noop */ }
    void auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } })
      .catch(() => ui.toast('Google 로그인을 시작하지 못했어요'));
  };

  const cb: HallCallbacks = {
    onProxPlay: (slug: string) => { hall.dismissProx(); ui.openPlay(slug, 'preview'); },
    onProxMore: (slug: string) => ui.openBooth(slug),
    onRelay: () => ui.openRelay(),
    onBoard: () => ui.openBoard(),
    onSubmitGenre: (genre: string) => openDev(genre),
    onOpenDev: () => openDev(),
    onFloorChange: () => ui.closeElevator(),
    onReady: () => {
      (window as unknown as { __ddReadyAt: number }).__ddReadyAt = Math.round(performance.now());
      if (loading) {
        loading.classList.add('is-done');
        window.setTimeout(() => loading.remove(), 500);
      }
    },
  };

  hall = new Hall(canvas, wrap, proxEl, cb);
  ui = new UI(seed, {
    refreshPlazaSize: () => hall.refreshSize(),
    onViewChange: (v) => {
      hall.setActive(v === 'plaza');
      if (v === 'dev') dev.open();
      if (v === 'admin') admin.open();
    },
    focusGame: (slug) => hall.focusGame(slug),
    logPlay: (slug, source) => { hall.addPlayLog(slug, source); personal?.recordPlay(slug); },
    placement: placementOf,
    onPlayStart: playStart,
    onPlayEnd: playEnd,
    openDev: (genre?: string) => openDev(genre),
    submitReview: async (slug, rating, tags, comment) => {
      const cur = await auth.getSession();
      if (!cur) { ui.toast('Google 로그인 후 별점·한줄평을 남길 수 있어요'); return { ok: false, error: '로그인이 필요해요' }; }
      const g = ui.game(slug);
      if (!g || !g.id) return { ok: false, error: '게임을 찾을 수 없어요' };
      try {
        await dbSubmitReview(cur.accessToken, g.id, cur.user.id, cur.user.nickname || '사용자', rating, comment);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: friendlyError(e) };
      }
    },
    onReviewSaved: async () => {
      try {
        const fresh = await loadLiveSeed();
        ui.reloadData(fresh);
      } catch { /* noop */ }
    },
  });

  dev = new DevCenter({ auth, toast: (m) => ui.toast(m), openPlaza, login });
  admin = new AdminPanel({
    auth, toast: (m) => ui.toast(m), openPlaza, login,
    onDataChanged: () => { liveDirty = true; },
  });

  ui.init();
  ui.bindPlayButtons();

  // 헤더 「게임 올리기」 → 개발자 센터 신청 폼
  document.getElementById('btnOpenSubmit')?.addEventListener('click', () => openDev());

  // 개인 메뉴(계정·최근 플레이·맞춤 추천 + 개발자 센터/관리자 심사함 진입)
  personal = new PersonalMenu(seed, {
    auth,
    openPlay: (slug, source) => ui.openPlay(slug, source),
    focusGame: (slug) => ui.focusInSpace(slug),
    toast: (msg) => ui.toast(msg),
    openView: (v) => { navHash(v); ui.setView(v); },
    checkAdmin: async () => {
      const cur = await auth.getSession();
      return cur ? isAdmin(cur.accessToken) : false;
    },
  });
  personal.init();

  // 딥링크: ?floor=action|3F|3 · ?booth=slug · #dev · #admin
  const floorParam = resolveFloor(params.get('floor'));
  const startFloor: FloorId = floorParam ? floorParam.id : (stress > 0 ? (byFloor.get('action')?.length ? 'action' : 'lobby') : 'lobby');

  await hall.init({
    placed, byFloor, top3, nowMs, demo: seed.demo, stress,
    hotTodaySlug: ui.hotSlug, startFloor,
  });

  const booth = params.get('booth');
  const view = params.get('view');
  const genre = params.get('genre');
  if (booth && placed.some((p) => p.game.slug === booth)) {
    window.setTimeout(() => hall.focusGame(booth), 120);
    if (view !== 'list') hall.addPlayLog(booth, 'review');
  }
  if (genre && GENRES[genre]) {
    window.setTimeout(() => openDev(genre), 200);
  }
  if (view === 'list') ui.setView('list', false);

  // OAuth 복귀 후 원래 가려던 화면(dev/admin) 복원 → 없으면 #dev / #admin 해시 라우팅
  let next: string | null = null;
  try {
    next = sessionStorage.getItem('dd.auth.next');
    if (next) sessionStorage.removeItem('dd.auth.next');
  } catch { /* noop */ }
  if (next === 'dev' || next === 'admin') {
    navHash(next);
    ui.setView(next);
  } else {
    const h = (location.hash || '').replace(/^#\/?/, '').toLowerCase();
    if (h === 'dev' || h === 'admin') ui.setView(h);
  }
  window.addEventListener('hashchange', () => {
    const h = (location.hash || '').replace(/^#\/?/, '').toLowerCase();
    if (h === 'dev' || h === 'admin') { ui.setView(h); return; }
    if (!h || h === 'plaza') { ui.setView('plaza'); return; }
  });

  // e2e/디버그 확인용 훅
  (window as unknown as { __DD: unknown }).__DD = {
    ui, hall, city: hall, seed, placed: placed as HallGame[], stress, auth, personal, dev, admin,
    floors: FLOORS, genres: GENRE_FLOORS, FLOOR_BY_ID,
  };
}

boot();
