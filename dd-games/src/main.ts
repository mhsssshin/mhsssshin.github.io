import { SeedData } from './types';
import { Hall, HallCallbacks } from './hall/hall';
import { placeHall, HallGame } from './hall/place';
import { FLOORS, FLOOR_BY_ID, FloorId, GENRE_FLOORS, resolveFloor } from './hall/constants';
import { makeStressGames } from './hall/stress';
import { UI, PlacementInfo } from './ui';
import { SubmitForm } from './submit';
import { GENRES } from './constants';
import { AuthClient } from './auth';
import { PersonalMenu } from './personal';

async function boot() {
  const loading = document.getElementById('plazaLoading');
  let seed: SeedData;
  try {
    const res = await fetch('data/seed.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('seed fetch failed: ' + res.status);
    seed = (await res.json()) as SeedData;
  } catch (err) {
    const sub = document.querySelector('#plazaLoading .loading-sub');
    if (sub) sub.textContent = '오락실 데이터를 불러오지 못했어요. 새로고침해 주세요.';
    console.error('[DD] seed load failed', err);
    return;
  }

  const params = new URLSearchParams(location.search);
  const stress = Math.max(0, Math.min(1000, parseInt(params.get('stress') || '0', 10) || 0));
  const nowMs = new Date(seed.generated_at).getTime() || Date.now();

  // 표시용 게임 목록(스트레스 모드면 더미로 교체)
  const games = stress > 0 ? makeStressGames(stress, nowMs) : seed.games.map((g) => ({ ...g }));
  const { placed, byFloor, top3 } = placeHall(games, nowMs, stress);

  const canvas = document.getElementById('plazaCanvas') as HTMLCanvasElement;
  const wrap = document.getElementById('canvasWrap') as HTMLElement;
  const proxEl = document.getElementById('proxCard') as HTMLElement;

  let hall: Hall;
  let ui: UI;
  let submit: SubmitForm;
  let personal: PersonalMenu | null = null;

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

  const openSubmit = (genre: string | undefined) => submit.open(genre && GENRES[genre] ? genre : undefined);

  const cb: HallCallbacks = {
    onProxPlay: (slug: string) => { hall.dismissProx(); ui.openPlay(slug, 'preview'); },
    onProxMore: (slug: string) => ui.openBooth(slug),
    onRelay: () => ui.openRelay(),
    onBoard: () => ui.openBoard(),
    onSubmitGenre: (genre: string) => openSubmit(genre),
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
    onViewChange: (v) => hall.setActive(v === 'plaza'),
    focusGame: (slug) => hall.focusGame(slug),
    logPlay: (slug, source) => { hall.addPlayLog(slug, source); personal?.recordPlay(slug); },
    placement: placementOf,
  });
  submit = new SubmitForm(ui);

  ui.init();
  ui.bindPlayButtons();
  submit.init();

  // 개인 메뉴(계정·최근 플레이·맞춤 추천) + Supabase Auth(Google OAuth) — 미설정이어도 콘솔 에러 없이 동작
  const auth = new AuthClient();
  await auth.init();
  personal = new PersonalMenu(seed, {
    auth,
    openPlay: (slug, source) => ui.openPlay(slug, source),
    focusGame: (slug) => ui.focusInSpace(slug),
    toast: (msg) => ui.toast(msg),
  });
  personal.init();

  // 딥링크: ?floor=action|3F|3 · ?booth=slug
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
    window.setTimeout(() => openSubmit(genre), 200);
  }
  if (view === 'list') ui.setView('list', false);

  // e2e/디버그 확인용 훅
  (window as unknown as { __DD: unknown }).__DD = {
    ui, hall, city: hall, submit, seed, placed: placed as HallGame[], stress, auth, personal,
    floors: FLOORS, genres: GENRE_FLOORS, FLOOR_BY_ID,
  };
}

boot();
