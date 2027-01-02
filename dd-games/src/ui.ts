import { Game, GameOrientation, LocalReview, SeedData } from './types';
import { GENRES, aiLabel, formatDate, genreLabel } from './constants';
import { FLOORS, GENRE_FLOORS, floorForGenre } from './hall/constants';
import { HotEntry, bayesRating, computeHot, hotGameSlug, isNew } from './ranking';

export interface PlacementInfo {
  floorId: string;
  floorCode: string;
  floorName: string;
  floorIndex: number;
  floorColor: string;
  floorSoft: string;
  floorDark: string;
  rankInFloor: number;
  floorCount: number;
  rankScore: number;
  topRank: number;
  isTop3: boolean;
}

export type ViewName = 'plaza' | 'list' | 'dev' | 'admin';

export interface UIHost {
  refreshPlazaSize(): void;
  onViewChange?(view: ViewName): void;
  focusGame?(slug: string): void;
  logPlay?(slug: string, source: string): void;
  placement?(slug: string): PlacementInfo | null;
  /** 바로 플레이 열기/닫기 → dd_play_events start/end 실측 */
  onPlayStart?(slug: string, source: string): void;
  onPlayEnd?(slug: string): void;
  /** 빈 오락실 CTA · 헤더 '게임 올리기' → 개발자 센터 */
  openDev?(genre?: string): void;
  /** 별점·한줄평 저장 (로그인 유저 → dd_reviews) */
  submitReview?(slug: string, rating: number, tags: string[], comment: string): Promise<{ ok: boolean; error?: string }>;
  /** 리뷰 저장 후 라이브 데이터 재로드 */
  onReviewSaved?(slug: string): void;
}

const LS_VIEW = 'dd_view_v1';

/** 격리 호스팅(샌드박스 오리진) — DD 게임즈가 직접 서빙하는 업로드 빌드의 전용 도메인 */
export const ISOLATED_PLAY_HOST = 'ddgames-play.pages.dev';
export const ISOLATED_SANDBOX = new RegExp(`^https://([a-z0-9-]+\\.)?${ISOLATED_PLAY_HOST.replace(/\./g, '\\.')}/`, 'i');
const SANDBOX_LEGACY = 'allow-scripts allow-pointer-lock allow-forms';
const SANDBOX_ISOLATED = 'allow-scripts allow-same-origin allow-pointer-lock allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads';
const LS_REVIEWS = 'dd_reviews_local_v1';

function q<T extends HTMLElement = HTMLElement>(sel: string): T {
  const el = document.querySelector(sel);
  if (!el) throw new Error('missing element ' + sel);
  return el as T;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function stars(rating: number): string {
  const full = Math.round(rating);
  return '★★★★★'.slice(0, full) + '☆☆☆☆☆'.slice(0, 5 - full);
}

function normalizeText(s: string): string {
  return s.replace(/[<>]/g, '');
}

export class UI {
  seed: SeedData;
  games: Game[];
  hot: HotEntry[];
  hotSlug = '';
  nowMs: number;
  view: ViewName = 'plaza';
  sort: 'hot' | 'new' | 'rating' | 'all' = 'hot';
  genre = 'all';
  currentSlug = '';
  host: UIHost;
  localReviews: LocalReview[] = [];
  listBuilt = false;
  private toastTimer = 0;

  constructor(seed: SeedData, host: UIHost) {
    this.seed = seed;
    this.games = [...seed.games];
    this.hot = computeHot(this.games, seed.hot_weights);
    this.hotSlug = hotGameSlug(this.games, seed.hot_weights);
    this.nowMs = new Date(seed.generated_at).getTime() || Date.now();
    this.host = host;
    try {
      this.localReviews = JSON.parse(localStorage.getItem(LS_REVIEWS) || '[]');
    } catch { this.localReviews = []; }
  }

  game(slug: string): Game | undefined {
    return this.games.find((g) => g.slug === slug);
  }

  /** 리뷰 저장 등으로 라이브 데이터 재로드 후 화면 갱신 */
  reloadData(seed: SeedData) {
    this.seed = seed;
    this.games = [...seed.games];
    this.hot = computeHot(this.games, seed.hot_weights);
    this.hotSlug = hotGameSlug(this.games, seed.hot_weights);
    this.nowMs = new Date(seed.generated_at).getTime() || Date.now();
    this.localReviews = [];
    this.buildMirrors();
    this.renderStatic();
    if (this.view === 'list') this.renderList();
    if (this.currentSlug && this.game(this.currentSlug)) this.openBooth(this.currentSlug);
  }

  init() {
    document.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((b) => {
      b.addEventListener('click', () => this.setView(b.dataset.view as 'plaza' | 'list'));
    });
    q('#boardChip').addEventListener('click', () => this.openBoard());
    q('#hotTicker').addEventListener('click', () => {
      if (!this.games.length) { this.host.openDev?.(); return; }
      this.focusOrOpen(this.hotSlug);
    });

    document.querySelectorAll<HTMLElement>('[data-close]').forEach((b) => {
      b.addEventListener('click', () => {
        const target = b.dataset.close;
        if (target === 'sheet') this.closeBooth();
        else if (target === 'board') this.closeModal('#boardModal');
        else if (target === 'relay') this.closeModal('#relayModal');
        else if (target === 'personal') this.closeModal('#personalModal');
        else if (target === 'auth') this.closeModal('#authModal');
        else if (target === 'elevator') this.closeModal('#elevatorModal');
        else if (target === 'play') this.closePlay();
      });
    });
    const sheet = q('#boothSheet');
    sheet.addEventListener('pointerdown', (e) => { if (e.target === sheet) this.closeBooth(); });
    document.querySelectorAll<HTMLElement>('.modal').forEach((m) => {
      m.addEventListener('pointerdown', (e) => { if (e.target === m) this.closeModal('#' + m.id); });
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!q('#playOverlay').hidden) { this.closePlay(); return; }
        if (!q('#boothSheet').hidden) { this.closeBooth(); return; }
        if (!q('#authModal').hidden) { this.closeModal('#authModal'); return; }
        if (!q('#personalModal').hidden) { this.closeModal('#personalModal'); return; }
        if (!q('#relayModal').hidden) { this.closeModal('#relayModal'); return; }
        if (!q('#elevatorModal').hidden) { this.closeModal('#elevatorModal'); return; }
        if (!q('#boardModal').hidden) { this.closeModal('#boardModal'); }
      }
    });

    this.buildMirrors();
    this.renderStatic();
    this.bindSheetActions();

    const saved = localStorage.getItem(LS_VIEW);
    this.setView(saved === 'list' ? 'list' : 'plaza', false);
  }

  /** 오락기로 이동(공간) 또는 상세 시트 열기 */
  focusOrOpen(slug: string) {
    if (!slug) return;
    if (this.host.focusGame && document.body.dataset.view === 'plaza') this.host.focusGame(slug);
    else { this.setView('plaza', false); window.setTimeout(() => this.host.focusGame?.(slug), 30); }
  }

  /** 엘리베이터 층 선택 모달 닫기 (층 이동 직후) */
  closeElevator() {
    const m = document.getElementById('elevatorModal');
    if (m && !m.hidden) this.closeModal('#elevatorModal');
  }

  // ------------------------------------------------------------ static bits
  private renderStatic() {
    const tickerName = q('#tickerName');
    const chipText = document.getElementById('boardChipText');
    if (!this.games.length) {
      tickerName.textContent = '아직 입점 게임이 없어요 · 첫 게임을 신청해 보세요!';
      if (chipText) chipText.textContent = '게시판 · 아직 입점 게임이 없어요';
      return;
    }
    const top = this.hot[0] ? this.hot[0].game : this.game(this.hotSlug);
    if (top) {
      const tg = this.game(top.slug) ?? top;
      tickerName.textContent = `${tg.title} ★${tg.stats.rating.toFixed(1)} · 오늘 ${tg.stats.plays_1d}판`;
    }
    if (chipText) chipText.textContent = `게시판 · 오늘 HOT ${top ? top.short : ''}`;
  }

  private buildMirrors() {
    const box = q('#boothMirrors');
    box.textContent = '';
    for (const g of this.games) {
      const b = el('button', '', `${g.title} — ★${g.stats.rating.toFixed(1)} — 오락기로 이동`);
      b.type = 'button';
      b.addEventListener('click', () => this.focusOrOpen(g.slug));
      box.append(b);
    }
    const relay = el('button', '', '함께 만드는 게임 — 릴레이 PC 안내');
    relay.type = 'button';
    relay.addEventListener('click', () => this.openRelay());
    box.append(relay);
    const board = el('button', '', '게시판 — 오늘 HOT · 주간 TOP 3 보기');
    board.type = 'button';
    board.addEventListener('click', () => this.openBoard());
    box.append(board);
  }

  // ------------------------------------------------------------ view toggle
  setView(v: ViewName, save = true) {
    this.view = v;
    if (save && (v === 'plaza' || v === 'list')) localStorage.setItem(LS_VIEW, v);
    const plazaLike = v === 'plaza' || v === 'list';
    document.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((b) => {
      const on = plazaLike && b.dataset.view === v;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    q('#viewPlaza').hidden = v !== 'plaza';
    q('#viewList').hidden = v !== 'list';
    const dv = document.getElementById('viewDev');
    if (dv) dv.hidden = v !== 'dev';
    const av = document.getElementById('viewAdmin');
    if (av) av.hidden = v !== 'admin';
    document.body.dataset.view = v;
    if (v === 'list') this.renderList();
    this.host.onViewChange?.(v);
    if (v === 'plaza') this.host.refreshPlazaSize();
  }

  // ------------------------------------------------------------ list view
  private renderList() {
    const grid = q('#cardGrid');
    if (!this.listBuilt) {
      document.querySelectorAll<HTMLButtonElement>('#sortChips .chip').forEach((c) => {
        c.addEventListener('click', () => {
          this.sort = c.dataset.sort as typeof this.sort;
          document.querySelectorAll('#sortChips .chip').forEach((x) => x.classList.toggle('is-on', x === c));
          this.renderList();
        });
      });
      const gc = q('#genreChips');
      gc.textContent = '';
      const mk = (key: string, label: string, color?: string) => {
        const b = el('button', 'chip chip-sm', label);
        b.type = 'button';
        b.dataset.genre = key;
        if (color) {
          const dot = el('i', 'chip-dot');
          dot.style.background = color;
          b.prepend(dot);
        }
        b.addEventListener('click', () => {
          this.genre = key;
          gc.querySelectorAll('.chip').forEach((x) => x.classList.toggle('is-on', (x as HTMLElement).dataset.genre === key));
          this.renderList();
        });
        return b;
      };
      const allBtn = mk('all', '전체 층');
      allBtn.classList.add('is-on');
      gc.append(allBtn);
      for (const f of GENRE_FLOORS) gc.append(mk(f.id, `${f.code} ${f.name}`, f.color));
      this.listBuilt = true;
    }

    const hotScore = new Map<string, number>();
    this.hot.forEach((h) => hotScore.set(h.game.slug, h.score));
    const secOf = (g: Game) => floorForGenre(g.genre).id;

    let list = this.games.filter((g) => this.genre === 'all' || secOf(g) === this.genre);
    if (this.sort === 'hot') list = [...list].sort((a, b) => (hotScore.get(b.slug) ?? -1) - (hotScore.get(a.slug) ?? -1));
    else if (this.sort === 'new') list = [...list].sort((a, b) => +new Date(b.live_at) - +new Date(a.live_at));
    else if (this.sort === 'rating') list = [...list].sort((a, b) => (bayesRating(b) ?? b.stats.rating) - (bayesRating(a) ?? a.stats.rating));
    else list = [...list].sort((a, b) => {
      const pa = this.host.placement?.(a.slug), pb = this.host.placement?.(b.slug);
      return (pa?.floorIndex ?? 99) - (pb?.floorIndex ?? 99) || (pa?.rankInFloor ?? 99) - (pb?.rankInFloor ?? 99);
    });

    grid.textContent = '';
    const count = q('#listCount');
    if (!this.games.length) {
      count.textContent = '0개 게임 · 첫 번째 입점 게임을 기다리고 있어요';
      const card = el('article', 'empty-card');
      card.append(el('div', 'empty-emoji', '🕹️'));
      card.append(el('h3', '', '아직 입점한 게임이 없어요'));
      card.append(el('p', '', '개발자 센터에서 게임을 신청하면 자동 QA → 관리자 승인을 거쳐 장르 층 오락기로 입점해요. 첫 번째 오락기의 주인공이 되어 보세요!'));
      const btn = el('button', 'btn btn-primary', '+ 게임 신청하기');
      btn.type = 'button';
      btn.addEventListener('click', () => this.host.openDev?.());
      card.append(btn);
      grid.append(card);
      return;
    }
    count.textContent = `${list.length}개 게임 · 인기순으로 2F~7F 장르 층 복도에 전시`;

    for (const g of list) {
      const pl = this.host.placement?.(g.slug) ?? null;
      const card = el('article', 'card');
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', `${g.title} 상세 보기`);
      const open = () => this.openBooth(g.slug);
      card.addEventListener('click', open);
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });

      const cover = el('div', 'card-cover');
      const img = el('img');
      img.src = g.cover; img.alt = `${g.title} 커버`; img.loading = 'lazy'; img.decoding = 'async';
      cover.append(img);
      if (g.slug === this.hotSlug) cover.append(el('span', 'ribbon ribbon-hot', 'HOT'));
      if (isNew(g.live_at, this.nowMs)) cover.append(el('span', 'ribbon ribbon-new', 'NEW'));
      if (g.weekly_pick) cover.append(el('span', 'ribbon ribbon-pick', '로댕동 픽'));

      const body = el('div', 'card-body');
      const h3 = el('h3', 'card-title', g.title);
      const p = el('p', 'card-line', g.tagline);
      const meta = el('div', 'card-meta');
      meta.append(el('span', 'card-rating', `★ ${g.stats.rating.toFixed(1)}`));
      meta.append(el('span', 'card-count', `(${g.stats.review_count})`));
      if (pl) {
        const chip = el('span', 'chip chip-ring', `${pl.floorCode} ${pl.floorName} · ${pl.rankInFloor}위`);
        chip.style.background = pl.floorSoft;
        chip.style.color = pl.floorDark;
        meta.append(chip);
      } else {
        meta.append(el('span', 'chip chip-genre', genreLabel(g.genre)));
      }
      meta.append(el('span', 'chip chip-ai', `AI: ${g.ai_tools.map(aiLabel).join(', ')}`));
      const foot = el('div', 'card-foot');
      foot.append(el('span', '', `오늘 ${g.stats.plays_1d}판 · 이번 주 ${g.stats.plays_7d}판`), el('span', 'card-more', '자세히 보기 ▶'));
      body.append(h3, p, meta, foot);
      card.append(cover, body);
      grid.append(card);
    }
  }

  // ------------------------------------------------------------ board modal
  openBoard() {
    const modal = q('#boardModal');
    const body = q('#boardBody');
    body.textContent = '';

    if (!this.games.length) {
      const empty = el('div', 'empty-card');
      empty.append(el('div', 'empty-emoji', '🕹️'));
      empty.append(el('h3', '', '아직 오락실에 게임이 없어요'));
      empty.append(el('p', '', '첫 번째 게임이 입점하면 오늘 HOT · 주간 TOP 3 · 신규 입점 · 최근 한마디가 여기에 쌓여요.'));
      const btn = el('button', 'btn btn-primary', '+ 게임 신청하기');
      btn.type = 'button';
      btn.addEventListener('click', () => { this.closeModal('#boardModal'); this.host.openDev?.(); });
      empty.append(btn);
      body.append(empty);
      this.openModal('#boardModal');
      return;
    }

    const section = (title: string, sub?: string) => {
      const sec = el('section', 'board-sec');
      sec.append(el('h3', 'board-sec-title', title));
      if (sub) sec.append(el('p', 'board-sec-sub', sub));
      body.append(sec);
      return sec;
    };
    const row = (rank: string, g: Game, right: string, note?: string) => {
      const btn = el('button', 'board-row');
      btn.type = 'button';
      btn.addEventListener('click', () => { this.closeModal('#boardModal'); this.focusOrOpen(g.slug); });
      btn.append(el('span', 'board-rank', rank));
      const mid = el('span', 'board-mid');
      mid.append(el('b', '', g.short), el('em', '', note ?? g.tagline));
      btn.append(mid, el('span', 'board-right', right));
      return btn;
    };

    const s1 = section('오늘 HOT', '지난 7일 플레이 60% · 리뷰 25% · 평점 15% (매일 00:00 KST 갱신)');
    this.hot.slice(0, 3).forEach((h, i) => {
      s1.append(row(`${i + 1}위`, h.game, `★ ${h.game.stats.rating.toFixed(1)}`, `점수 ${h.score.toFixed(2)} · 7일 ${h.game.stats.plays_7d}판 · 리뷰 ${h.game.stats.reviews_7d}개`));
    });
    const s2 = section('주간 TOP 3', '지난 7일 플레이 수 기준');
    [...this.games].sort((a, b) => b.stats.plays_7d - a.stats.plays_7d).slice(0, 3).forEach((g, i) => {
      s2.append(row(`${i + 1}위`, g, `${g.stats.plays_7d}판`, `오늘 ${g.stats.plays_1d}판 · ★ ${g.stats.rating.toFixed(1)}`));
    });
    const s3 = section('신규 입점', '최근 7일 안에 문을 연 게임');
    [...this.games].sort((a, b) => +new Date(b.live_at) - +new Date(a.live_at)).filter((g) => isNew(g.live_at, this.nowMs)).slice(0, 4).forEach((g) => {
      s3.append(row('NEW', g, formatDate(g.live_at), g.tagline));
    });
    const picks = this.games.filter((g) => g.weekly_pick);
    if (picks.length) {
      const s4 = section('로댕동 픽', '로댕동이 골라 리뷰로 소개하는 게임');
      picks.forEach((g) => s4.append(row('픽', g, `★ ${g.stats.rating.toFixed(1)}`, g.tagline)));
    }
    const s5 = section('최근 한마디', '오락실 복도에 울린 한줄평');
    const ul = el('ul', 'board-feed');
    for (const b of this.seed.bubbles.slice(0, 6)) {
      const g = this.game(b.slug);
      const li = el('li');
      const btn = el('button', 'feed-btn');
      btn.type = 'button';
      btn.addEventListener('click', () => { this.closeModal('#boardModal'); this.focusOrOpen(b.slug); });
      btn.append(el('span', 'feed-text', `“${normalizeText(b.text)}”`), el('span', 'feed-game', g ? g.short : b.slug));
      li.append(btn);
      ul.append(li);
    }
    s5.append(ul);

    this.openModal('#boardModal');
  }

  openModal(sel: string) {
    const m = q(sel);
    m.hidden = false;
    document.body.classList.add('modal-open');
    requestAnimationFrame(() => m.classList.add('is-open'));
  }

  closeModal(sel: string) {
    const m = q(sel);
    m.classList.remove('is-open');
    m.hidden = true;
    if (!document.querySelector('.modal:not([hidden]), .sheet:not([hidden])')) document.body.classList.remove('modal-open');
  }
  /** e2e/외부 훅: 개인 메뉴에서 오락실의 오락기로 이동 */
  focusInSpace(slug: string) {
    this.setView('plaza', false);
    window.setTimeout(() => this.host.focusGame?.(slug), 50);
  }
  focusInCity(slug: string) { this.focusInSpace(slug); }

  // ------------------------------------------------------------ relay pavilion modal
  openRelay() {
    const body = q('#relayBody');
    body.textContent = '';
    const seedGame = this.hot[0]?.game ?? this.game(this.hotSlug) ?? this.games[0];
    const pl = seedGame ? this.host.placement?.(seedGame.slug) ?? null : null;

    const intro = el('div', 'relay-intro');
    intro.append(
      el('p', 'relay-lead', '1F 로비 한켠의 릴레이 PC에는 주민들이 함께 키우는 「함께 만드는 게임」이 살아 있어요.'),
      el('p', 'relay-desc', '누군가 만든 씨앗 게임(V1)에 다른 사람이 아이디어와 버전을 얹어 V2, V3…로 이어 가는 릴레이 계보의 무대예요. 명예의 전당 1위를 달리는 게임도 결국 이 씨앗에서 출발했어요.'),
    );
    body.append(intro);

    // 계보도(현재 V1까지)
    const tree = el('div', 'relay-line');
    const steps = ['V1 씨앗', 'V2 바통', 'V3 바통', '…'];
    steps.forEach((t, i) => {
      const node = el('span', `relay-node${i === 0 ? ' is-on' : ''}`, t);
      tree.append(node);
      if (i < steps.length - 1) tree.append(el('span', 'relay-arrow', '→'));
    });
    body.append(tree);

    if (seedGame) {
      const card = el('div', 'relay-seed');
      const img = el('img', 'relay-seed-cover');
      img.src = seedGame.cover; img.alt = `${seedGame.title} 커버`;
      const info = el('div', 'relay-seed-info');
      const badge = el('span', 'relay-badge', '오늘의 씨앗 게임 V1');
      const h3 = el('h3', '', seedGame.title);
      const tag = el('p', '', seedGame.tagline);
      const meta = el('p', 'relay-seed-meta', `★ ${seedGame.stats.rating.toFixed(1)} (${seedGame.stats.review_count}) · 이번 주 ${seedGame.stats.plays_7d}판${pl ? ` · ${pl.floorCode} ${pl.floorName} ${pl.rankInFloor}위` : ''}`);
      const btns = el('div', 'relay-seed-btns');
      const play = el('button', 'btn btn-play btn-sm', '▶ 바로 플레이');
      play.addEventListener('click', () => { this.closeModal('#relayModal'); this.host.focusGame ? this.focusOrOpen(seedGame.slug) : this.openBooth(seedGame.slug); });
      const detail = el('button', 'btn btn-ghost btn-sm', '자세히 보기');
      detail.addEventListener('click', () => { this.closeModal('#relayModal'); this.openBooth(seedGame.slug); });
      btns.append(play, detail);
      info.append(badge, h3, tag, meta, btns);
      card.append(img, info);
      body.append(card);
    } else {
      const empty = el('div', 'relay-next');
      empty.append(el('strong', '', '아직 릴레이 씨앗 게임이 없어요'), el('span', '', '개발자 센터에서 첫 번째 씨앗 게임을 신청하면 이곳에 계보가 시작돼요.'));
      body.append(empty);
    }

    const note = el('div', 'relay-next');
    note.append(
      el('strong', '', '바통 잇기(Fork) · 버전 비교 · 가지 투표는 다음 업데이트(v2.0)에서 열려요'),
      el('span', '', '지금은 각 게임 오락기에서 바로 플레이하고, 「+ 게임 올리기」로 새 씨앗을 심을 수 있어요.'),
    );
    body.append(note);
    const actions = el('div', 'relay-actions');
    const goSubmit = el('button', 'btn btn-primary btn-sm', '+ 내 게임으로 새 씨앗 심기');
    goSubmit.addEventListener('click', () => {
      this.closeModal('#relayModal');
      this.host.openDev?.();
    });
    actions.append(goSubmit);
    body.append(actions);

    this.openModal('#relayModal');
  }

  // ------------------------------------------------------------ booth sheet
  openBooth(slug: string) {
    const g = this.game(slug);
    if (!g) return;
    this.currentSlug = slug;
    q('#boardModal').hidden = true;

    const sheet = q('#boothSheet');
    q('#sheetCoverImg').src = g.cover;
    q('#sheetCoverImg').alt = `${g.title} 커버`;
    q('#sheetTitle').textContent = g.title;
    const pills = q('#sheetPills');
    pills.textContent = '';
    const pl = this.host.placement?.(slug) ?? null;
    if (pl) {
      const sp = el('span', 'pill', `${pl.floorCode} ${pl.floorName}${pl.rankInFloor === 1 ? ' 1위 오락기' : ''}`);
      sp.style.background = pl.floorSoft; sp.style.color = pl.floorDark;
      pills.append(sp);
      if (pl.isTop3) pills.append(el('span', 'pill pill-rank', `명예의 전당 TOP ${pl.topRank}`));
      pills.append(el('span', 'pill pill-rank', `${pl.floorName} ${pl.rankInFloor}위 · 점수 ${pl.rankScore.toFixed(1)}`));
    } else {
      pills.append(el('span', 'pill pill-genre', genreLabel(g.genre)));
    }
    pills.append(el('span', 'pill pill-ai', `AI: ${g.ai_tools.map(aiLabel).join(', ')}`));
    if (g.orientation === 'landscape') pills.append(el('span', 'pill pill-orient', '가로 권장'));
    else if (g.orientation === 'portrait') pills.append(el('span', 'pill pill-orient', '세로 권장'));
    if (g.slug === this.hotSlug) pills.append(el('span', 'pill pill-hot', '오늘 HOT'));
    if (g.weekly_pick) pills.append(el('span', 'pill pill-pick', '로댕동 픽'));
    q('#sheetTagline').textContent = g.tagline;
    q('#sheetDesc').textContent = g.description;
    q('#sheetStars').textContent = stars(g.stats.rating);
    q('#sheetRating').textContent = g.stats.rating.toFixed(1);
    q('#sheetCount').textContent = `(${g.stats.review_count}표)`;
    q('#sheetPlays').textContent = `오늘 ${g.stats.plays_1d}판 · 이번 주 ${g.stats.plays_7d}판`;

    const rx = q('#sheetReactions');
    rx.textContent = '';
    const totalRe = g.stats.reactions.reduce((s, r) => s + r.count, 0) || 1;
    [...g.stats.reactions].filter((r) => r.count > 0).sort((a, b) => b.count - a.count).slice(0, 3).forEach((r) => {
      const rowEl = el('div', 'reaction');
      rowEl.append(el('span', 'reaction-label', r.label));
      const bar = el('span', 'reaction-bar');
      const fill = el('i');
      fill.style.width = Math.max(6, Math.round((r.count / totalRe) * 100)) + '%';
      bar.append(fill);
      rowEl.append(bar, el('span', 'reaction-count', `${Math.round((r.count / totalRe) * 100)}%`));
      rx.append(rowEl);
    });

    const meta = q('#sheetMeta');
    meta.textContent = '';
    const addMeta = (k: string, v: string) => { meta.append(el('dt', '', k), el('dd', '', v)); };
    addMeta('조작법', g.controls);
    addMeta('제작자', g.creator);
    addMeta('입점', g.certificate_no ? `${formatDate(g.live_at)} · ${g.certificate_no}` : formatDate(g.live_at));
    addMeta('태그', g.tags.map((t) => '#' + t).join(' '));

    this.renderSheetReviews(g);
    (q<HTMLAnchorElement>('#sheetNewTab')).href = g.play_url;

    sheet.hidden = false;
    document.body.classList.add('modal-open');
    requestAnimationFrame(() => sheet.classList.add('is-open'));
    q('#sheetScroll').scrollTop = 0;
    this.resetReviewForm();
  }

  private renderSheetReviews(g: Game) {
    const box = q('#sheetReviews');
    box.textContent = '';
    const locals = this.localReviews.filter((r) => r.slug === g.slug).map((r) => ({ rating: r.rating, text: r.comment, when: r.when }));
    const all = [...locals, ...g.reviews];
    if (!all.length) {
      box.append(el('p', 'muted', '아직 한줄평이 없어요. 첫 한마디를 남겨 보세요!'));
      return;
    }
    for (const r of all.slice(0, 5)) {
      const item = el('div', 'review-item');
      item.append(el('span', 'review-stars', stars(r.rating)));
      item.append(el('span', 'review-text', normalizeText(r.text)));
      item.append(el('span', 'review-when', r.when));
      box.append(item);
    }
  }

  closeBooth() {
    const sheet = q('#boothSheet');
    sheet.classList.remove('is-open');
    sheet.hidden = true;
    if (!document.querySelector('.modal:not([hidden])')) document.body.classList.remove('modal-open');
  }

  private reviewSelection = { rating: 0, tags: new Set<string>() };

  private resetReviewForm() {
    this.reviewSelection.rating = 0;
    this.reviewSelection.tags.clear();
    document.querySelectorAll<HTMLButtonElement>('#reviewStars .rs').forEach((b) => b.classList.remove('is-on'));
    document.querySelectorAll<HTMLButtonElement>('#reviewTags .rtag').forEach((b) => b.classList.remove('is-on'));
    const input = q<HTMLInputElement>('#reviewComment');
    input.value = '';
    q('#reviewCount').textContent = '0/60';
  }

  private bindSheetActions() {
    q('#sheetPlay').addEventListener('click', () => this.openPlay(this.currentSlug, 'sheet'));
    q('#sheetReport').addEventListener('click', () => {
      this.toast('신고가 접수됐어요 — 운영자가 확인할게요 (프로토타입 · 로컬)');
    });
    const starBox = q('#reviewStars');
    starBox.textContent = '';
    for (let i = 1; i <= 5; i++) {
      const b = el('button', 'rs', '★');
      b.type = 'button';
      b.dataset.v = String(i);
      b.setAttribute('aria-label', `별점 ${i}점`);
      b.addEventListener('click', () => {
        this.reviewSelection.rating = i;
        starBox.querySelectorAll<HTMLButtonElement>('.rs').forEach((x) => x.classList.toggle('is-on', Number(x.dataset.v) <= i));
      });
      starBox.append(b);
    }
    const tagBox = q('#reviewTags');
    tagBox.textContent = '';
    const tags = [['fun', '재밌음'], ['addictive', '중독성'], ['art', '아트 좋음'], ['mobile_awkward', '모바일 불편'], ['bug', '버그'], ['hard', '어려움'], ['unclear', '설명 부족']];
    for (const [k, label] of tags) {
      const b = el('button', 'rtag', label);
      b.type = 'button';
      b.dataset.k = k;
      b.addEventListener('click', () => {
        if (this.reviewSelection.tags.has(k)) this.reviewSelection.tags.delete(k);
        else {
          if (this.reviewSelection.tags.size >= 3) { this.toast('태그 반응은 최대 3개까지 고를 수 있어요'); return; }
          this.reviewSelection.tags.add(k);
        }
        b.classList.toggle('is-on');
      });
      tagBox.append(b);
    }
    const input = q<HTMLInputElement>('#reviewComment');
    input.addEventListener('input', () => { q('#reviewCount').textContent = `${input.value.length}/60`; });

    q('#reviewForm').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!this.reviewSelection.rating) { this.toast('별점을 먼저 골라 주세요'); return; }
      const comment = input.value.trim();
      if (comment.length > 60) { this.toast('한줄평은 60자까지 쓸 수 있어요'); return; }
      if (/https?:\/\/|www\./i.test(comment)) { this.toast('한줄평에는 주소(URL)를 넣을 수 없어요'); return; }
      const slug = this.currentSlug;
      const g = this.game(slug);
      if (!g) return;
      const rating = this.reviewSelection.rating;
      const tags = [...this.reviewSelection.tags];
      if (this.host.submitReview) {
        const btn = (e.target as HTMLFormElement).querySelector<HTMLButtonElement>('button[type="submit"]');
        if (btn) btn.disabled = true;
        this.host.submitReview(slug, rating, tags, comment).then((res) => {
          if (btn) btn.disabled = false;
          if (!res.ok) { this.toast(res.error || '한줄평을 저장하지 못했어요'); return; }
          this.resetReviewForm();
          this.toast('한줄평을 남겼어요 — 고마워요!');
          this.host.onReviewSaved?.(slug);
        }).catch(() => {
          if (btn) btn.disabled = false;
          this.toast('한줄평을 저장하지 못했어요 — 잠시 후 다시 시도해 주세요');
        });
        return;
      }
      const rec: LocalReview = { slug, rating, tags, comment, when: '방금' };
      this.localReviews = this.localReviews.filter((r) => r.slug !== slug);
      this.localReviews.push(rec);
      try { localStorage.setItem(LS_REVIEWS, JSON.stringify(this.localReviews)); } catch { /* ignore */ }
      const n = g.stats.review_count;
      const avg = g.stats.rating;
      g.stats.rating = Math.round(((avg * n + rec.rating) / (n + 1)) * 10) / 10;
      g.stats.review_count = n + 1;
      if (comment) g.reviews.unshift({ rating: rec.rating, text: comment, when: '방금' });
      this.resetReviewForm();
      this.openBooth(slug);
      this.toast('한줄평을 남겼어요 — 고마워요!');
    });
  }

  // ------------------------------------------------------------ play overlay
  private playSlug = '';
  private playOrientation: GameOrientation = 'any';

  openPlay(slug: string, source = 'plaza') {
    const g = this.game(slug);
    if (!g) return;
    const overlay0 = q('#playOverlay');
    if (!overlay0.hidden && this.playSlug) this.host.onPlayEnd?.(this.playSlug);
    this.playSlug = slug;
    this.playOrientation = g.orientation ?? 'any';
    this.host.logPlay?.(slug, source);
    this.host.onPlayStart?.(slug, source);
    this.closeBooth();
    const overlay = q('#playOverlay');
    q('#playTitle').textContent = g.title;
    q('#playRating').textContent = `★ ${g.stats.rating.toFixed(1)}`;
    const loading = q('#playLoading');
    loading.hidden = false;
    loading.classList.remove('is-slow');
    const frame = q<HTMLIFrameElement>('#playFrame');
    // 격리 호스팅(dddgames-play.pages.dev)은 ddgames-kr.pages.dev 와 다른 사이트(pages.dev = PSL private suffix).
    // 이 오리진에서만 allow-same-origin 을 허용해 게임이 자기만의 localStorage·Worker 를 쓸 수 있게 하되
    // 메인 사이트의 Supabase 세션·쿠키에는 닿지 못한다. 레거시 외부 URL 은 기존의 불투명(opaque) 샌드박스 유지.
    frame.setAttribute('sandbox', ISOLATED_SANDBOX.test(g.play_url) ? SANDBOX_ISOLATED : SANDBOX_LEGACY);
    frame.src = g.play_url;
    frame.onload = () => { loading.hidden = true; };
    (q<HTMLAnchorElement>('#playNewTab')).href = g.play_url;
    window.setTimeout(() => { if (!q('#playOverlay').hidden) loading.classList.add('is-slow'); }, 1800);
    overlay.dataset.orientation = this.playOrientation;
    overlay.hidden = false;
    document.body.classList.add('modal-open');
    this.syncPlayOrientation();
  }

  closePlay() {
    const overlay = q('#playOverlay');
    if (overlay.hidden) return;
    overlay.hidden = true;
    overlay.classList.remove('is-rotate-hint');
    q('#playRotateBar').hidden = true;
    q<HTMLIFrameElement>('#playFrame').src = 'about:blank';
    document.body.classList.remove('modal-open');
    this.exitPlayFullscreen();
    if (this.playSlug) this.host.onPlayEnd?.(this.playSlug);
    this.playSlug = '';
    this.host.refreshPlazaSize();
  }

  /** 가로 전용(landscape) 게임을 세로 화면에서 열었을 때만 16:9 레터박스 + 회전 안내 바를 켠다. 기기를 가로로 돌리면 자동으로 풀리고 꽉 찬다. */
  private syncPlayOrientation() {
    const overlay = q('#playOverlay');
    const isPortrait = window.innerHeight > window.innerWidth;
    const need = !overlay.hidden && this.playOrientation === 'landscape' && isPortrait;
    overlay.classList.toggle('is-rotate-hint', need);
    q('#playRotateBar').hidden = !need;
  }

  /** 전체화면(가로): Fullscreen API → Screen Orientation lock('landscape'). iOS Safari 등 미지원은 조용히 무시. */
  private async enterLandscapeFullscreen() {
    const overlay = q('#playOverlay') as HTMLElement & { webkitRequestFullscreen?: () => void };
    try {
      if (!document.fullscreenElement) {
        if (typeof overlay.requestFullscreen === 'function') await overlay.requestFullscreen();
        else if (typeof overlay.webkitRequestFullscreen === 'function') overlay.webkitRequestFullscreen();
      }
    } catch { /* fullscreen 미지원 — 무시 */ }
    try {
      if (screen.orientation && typeof screen.orientation.lock === 'function') await screen.orientation.lock('landscape');
    } catch { /* orientation lock 미지원(데스크톱·iOS) — 무시 */ }
    this.syncPlayOrientation();
  }

  private exitPlayFullscreen() {
    try {
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') void document.exitFullscreen().catch(() => {});
    } catch { /* ignore */ }
    try {
      if (screen.orientation && typeof screen.orientation.unlock === 'function') screen.orientation.unlock();
    } catch { /* ignore */ }
  }

  nextGame() {
    const order = this.hot.map((h) => h.game.slug);
    for (const g of this.games) if (!order.includes(g.slug)) order.push(g.slug);
    const idx = order.indexOf(this.playSlug);
    const next = order[(idx + 1) % order.length];
    if (next) this.openPlay(next, 'next');
  }

  bindPlayButtons() {
    q('#playBack').addEventListener('click', () => this.closePlay());
    q('#playNext').addEventListener('click', () => this.nextGame());
    q('#playCancel').addEventListener('click', () => this.closePlay());
    q('#playRotateFs').addEventListener('click', () => { void this.enterLandscapeFullscreen(); });
    const onOrient = () => this.syncPlayOrientation();
    window.addEventListener('resize', onOrient);
    window.addEventListener('orientationchange', onOrient);
    document.addEventListener('fullscreenchange', onOrient);
    if (typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(orientation: portrait)');
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onOrient);
      else if (typeof (mq as MediaQueryList & { addListener?: (cb: () => void) => void }).addListener === 'function') {
        (mq as MediaQueryList & { addListener: (cb: () => void) => void }).addListener(onOrient);
      }
    }
  }

  toast(msg: string) {
    const t = q('#toast');
    t.textContent = msg;
    t.classList.add('is-on');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('is-on'), 2600);
  }
}
