import { SeedData } from './types';
import { City, CityCallbacks } from './city/city';
import { placeCity, PlacedGame } from './city/polar';
import { SECTOR_BY_ID, SectorId, sectorForGenre } from './city/constants';
import { makeStressGames } from './city/stress';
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
    if (sub) sub.textContent = '도시 데이터를 불러오지 못했어요. 새로고침해 주세요.';
    console.error('[DD] seed load failed', err);
    return;
  }

  const params = new URLSearchParams(location.search);
  const stress = Math.max(0, Math.min(1000, parseInt(params.get('stress') || '0', 10) || 0));
  const nowMs = new Date(seed.generated_at).getTime() || Date.now();

  // 표시용 게임 목록(스트레스 모드면 더미로 교체)
  const games = stress > 0 ? makeStressGames(stress, nowMs) : seed.games.map((g) => ({ ...g, sector: g.sector ?? sectorForGenre(g.genre).id }));
  const { placed } = placeCity(games, nowMs);

  const canvas = document.getElementById('plazaCanvas') as HTMLCanvasElement;
  const wrap = document.getElementById('canvasWrap') as HTMLElement;
  const minimap = document.getElementById('minimapCanvas') as HTMLCanvasElement;
  const proxEl = document.getElementById('proxCard') as HTMLElement;

  let city: City;
  let ui: UI;
  let submit: SubmitForm;
  let personal: PersonalMenu | null = null;
  const placementOf = (slug: string): PlacementInfo | null => {
    const p = placed.find((x) => x.game.slug === slug);
    if (!p) return null;
    return {
      ring: p.ring, rankInSector: p.rankInSector, sectorId: p.sector.id,
      sectorName: p.sector.name, sectorColor: p.sector.color, sectorSoft: p.sector.soft, sectorDark: p.sector.dark,
      rankScore: p.rankScore,
    };
  };

  const openSubmitForSector = (sectorId: string) => {
    const def = SECTOR_BY_ID[sectorId as SectorId];
    const genre = def ? def.defaultGenre : sectorId;
    submit.open(GENRES[genre] ? genre : undefined);
  };

  const cb: CityCallbacks = {
    onProxPlay: (slug: string) => ui.openPlay(slug, 'preview'),
    onProxMore: (slug: string) => ui.openBooth(slug),
    onRelay: () => ui.openRelay(),
    onLodChange: () => { /* HUD handled inside City */ },
    onReady: () => {
      (window as unknown as { __ddReadyAt: number }).__ddReadyAt = Math.round(performance.now());
      if (loading) {
        loading.classList.add('is-done');
        window.setTimeout(() => loading.remove(), 500);
      }
    },
  };

  city = new City(canvas, wrap, minimap, proxEl, cb);
  ui = new UI(seed, {
    refreshPlazaSize: () => city.refreshSize(),
    onViewChange: (v) => city.setActive(v === 'plaza'),
    focusGame: (slug) => city.focusGame(slug),
    logPlay: (slug, source) => { city.addPlayLog(slug, source); personal?.recordPlay(slug); },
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
    focusGame: (slug) => ui.focusInCity(slug),
    toast: (msg) => ui.toast(msg),
  });
  personal.init();

  await city.init({ placed, nowMs, demo: seed.demo, stress });

  // ---- 딥링크
  const booth = params.get('booth');
  const sector = params.get('sector');
  const view = params.get('view');
  const genre = params.get('genre');
  if (booth && placed.some((p) => p.game.slug === booth)) {
    window.setTimeout(() => city.focusGame(booth), 120);
    if (view !== 'list') city.addPlayLog(booth, 'review');
  } else if (sector && SECTOR_BY_ID[sector as SectorId]) {
    window.setTimeout(() => city.warpSector(sector), 80);
  } else if (view === 'city' || view === 'fit') {
    city.fitAll(0);
  }
  if (genre && GENRES[genre]) {
    window.setTimeout(() => openSubmitForSector(genre), 200);
  }
  if (view === 'list') ui.setView('list', false);

  // e2e/디버그 확인용 훅
  (window as unknown as { __DD: unknown }).__DD = {
    ui, city, submit, seed, placed: placed as PlacedGame[], stress, auth, personal,
  };
}

boot();
