import { Game, LocalReview, SeedData } from './types';
import { GENRES, PALETTE, aiLabel, formatDate, genreLabel } from './constants';
import { HotEntry, bayesRating, computeHot, hotGameSlug, isNew } from './ranking';

export interface UIHost {
  refreshPlazaSize(): void;
}

const LS_VIEW = 'dd_view_v1';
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
  view: 'plaza' | 'list' = 'plaza';
  sort: 'hot' | 'new' | 'rating' | 'all' = 'hot';
  genre = 'all';
  currentSlug = '';
  host: UIHost;
  localReviews: LocalReview[] = [];
  listBuilt = false;
  private toastTimer = 0;

  constructor(seed: SeedData, host: UIHost) {
    this.seed = seed;
    this.games = [...seed.games].sort((a, b) => a.slot - b.slot);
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

  init() {
    // 보기 전환 세그먼트
    document.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((b) => {
      b.addEventListener('click', () => this.setView(b.dataset.view as 'plaza' | 'list'));
    });

    // 게시판 칩 · HOT 티커
    q('#boardChip').addEventListener('click', () => this.openBoard());
    q('#hotTicker').addEventListener('click', () => this.openBooth(this.hotSlug));

    // 시트/모달 닫기
    document.querySelectorAll<HTMLElement>('[data-close]').forEach((b) => {
      b.addEventListener('click', () => {
        const target = b.dataset.close;
        if (target === 'sheet') this.closeBooth();
        else if (target === 'board') this.closeModal('#boardModal');
        else if (target === 'submit') this.closeModal('#submitModal');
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
        if (!q('#submitModal').hidden) { this.closeModal('#submitModal'); return; }
        if (!q('#boardModal').hidden) { this.closeModal('#boardModal'); }
      }
    });

    this.buildMirrors();
    this.renderStatic();
    this.bindSheetActions();

    const saved = localStorage.getItem(LS_VIEW);
    this.setView(saved === 'list' ? 'list' : 'plaza', false);
  }

  // ------------------------------------------------------------ static bits
  private renderStatic() {
    // 사이드 패널
    const hotBox = q('#sideHot');
    hotBox.textContent = '';
    const top = this.hot[0] ? this.hot[0].game : this.game(this.hotSlug);
    if (top) {
      const card = el('button', 'side-card side-card-hot');
      card.type = 'button';
      card.addEventListener('click', () => this.openBooth(top.slug));
      const img = el('img', 'side-thumb');
      img.src = top.cover; img.alt = ''; img.loading = 'lazy';
      const txt = el('span', 'side-card-text');
      txt.append(el('b', '', top.short), el('span', '', `★ ${top.stats.rating.toFixed(1)} · 오늘 ${top.stats.plays_1d}판`));
      card.append(img, txt);
      hotBox.append(card);
    }
    const newBox = q('#sideNew');
    newBox.textContent = '';
    const newest = [...this.games].sort((a, b) => +new Date(b.live_at) - +new Date(a.live_at)).slice(0, 3);
    for (const g of newest) {
      const b = el('button', 'side-link');
      b.type = 'button';
      b.addEventListener('click', () => this.openBooth(g.slug));
      b.append(el('span', 'side-dot'), el('span', '', `${g.short}`), el('em', '', isNew(g.live_at, this.nowMs) ? 'NEW' : ''));
      newBox.append(b);
    }
    // 실시간 한줄평 피드
    const feed = q('#sideFeed');
    feed.textContent = '';
    for (const b of this.seed.bubbles.slice(0, 6)) {
      const g = this.game(b.slug);
      if (!g) continue;
      const li = el('li', 'feed-item');
      const btn = el('button', 'feed-btn');
      btn.type = 'button';
      btn.addEventListener('click', () => this.openBooth(g.slug));
      btn.append(el('span', 'feed-text', normalizeText(b.text)), el('span', 'feed-game', g.short + ' · ' + stars(4.7)));
      li.append(btn);
      feed.append(li);
    }

    // HOT 티커
    const tg = top;
    if (tg) {
      q('#tickerName').textContent = `${tg.title} ★${tg.stats.rating.toFixed(1)} · 오늘 ${tg.stats.plays_1d}판`;
    }
    const chipText = document.getElementById('boardChipText');
    if (chipText) chipText.textContent = `광장 게시판 · 오늘 HOT ${tg ? tg.short : ''}`;
  }

  private buildMirrors() {
    const box = q('#boothMirrors');
    box.textContent = '';
    for (const g of this.games) {
      const b = el('button', '', `${g.title} — ★${g.stats.rating.toFixed(1)} — 상세 보기`);
      b.type = 'button';
      b.addEventListener('click', () => this.openBooth(g.slug));
      box.append(b);
    }
    const board = el('button', '', '광장 게시판 — 오늘 HOT · 주간 TOP 3 보기');
    board.type = 'button';
    board.addEventListener('click', () => this.openBoard());
    box.append(board);
  }

  // ------------------------------------------------------------ view toggle
  setView(v: 'plaza' | 'list', save = true) {
    this.view = v;
    if (save) localStorage.setItem(LS_VIEW, v);
    document.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((b) => {
      const on = b.dataset.view === v;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    q('#viewPlaza').hidden = v !== 'plaza';
    q('#viewList').hidden = v !== 'list';
    document.body.dataset.view = v;
    if (v === 'list') {
      this.renderList();
    } else {
      this.host.refreshPlazaSize();
    }
  }

  // ------------------------------------------------------------ list view
  private renderList() {
    const grid = q('#cardGrid');
    if (!this.listBuilt) {
      // 정렬 칩
      document.querySelectorAll<HTMLButtonElement>('#sortChips .chip').forEach((c) => {
        c.addEventListener('click', () => {
          this.sort = c.dataset.sort as typeof this.sort;
          document.querySelectorAll('#sortChips .chip').forEach((x) => x.classList.toggle('is-on', x === c));
          this.renderList();
        });
      });
      // 장르 칩
      const gc = q('#genreChips');
      gc.textContent = '';
      const mk = (key: string, label: string) => {
        const b = el('button', 'chip chip-sm', label);
        b.type = 'button';
        b.dataset.genre = key;
        b.addEventListener('click', () => {
          this.genre = key;
          gc.querySelectorAll('.chip').forEach((x) => x.classList.toggle('is-on', (x as HTMLElement).dataset.genre === key));
          this.renderList();
        });
        return b;
      };
      const allBtn = mk('all', '전체 장르');
      allBtn.classList.add('is-on');
      gc.append(allBtn);
      for (const [k, label] of Object.entries(GENRES)) gc.append(mk(k, label));
      this.listBuilt = true;
    }

    const hotScore = new Map<string, number>();
    this.hot.forEach((h) => hotScore.set(h.game.slug, h.score));

    let list = this.games.filter((g) => this.genre === 'all' || g.genre === this.genre);
    if (this.sort === 'hot') list = [...list].sort((a, b) => (hotScore.get(b.slug) ?? -1) - (hotScore.get(a.slug) ?? -1));
    else if (this.sort === 'new') list = [...list].sort((a, b) => +new Date(b.live_at) - +new Date(a.live_at));
    else if (this.sort === 'rating') list = [...list].sort((a, b) => (bayesRating(b) ?? b.stats.rating) - (bayesRating(a) ?? a.stats.rating));
    else list = [...list].sort((a, b) => a.slot - b.slot);

    grid.textContent = '';
    const count = q('#listCount');
    count.textContent = `${list.length}개 부스 · 평점·플레이 수는 프로토타입 데모 값`;

    for (const g of list) {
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
      meta.append(el('span', 'chip chip-genre', genreLabel(g.genre)));
      meta.append(el('span', 'chip chip-ai', `AI: ${g.ai_tools.map(aiLabel).join(', ')}`));
      const foot = el('div', 'card-foot');
      foot.append(el('span', '', `오늘 ${g.stats.plays_1d}판 · 이번 주 ${g.stats.plays_7d}판`), el('span', 'card-more', '부스 보기 ▶'));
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

    const section = (title: string, sub?: string) => {
      const sec = el('section', 'board-sec');
      const h = el('h3', 'board-sec-title', title);
      sec.append(h);
      if (sub) sec.append(el('p', 'board-sec-sub', sub));
      body.append(sec);
      return sec;
    };
    const row = (rank: string, g: Game, right: string, note?: string) => {
      const btn = el('button', 'board-row');
      btn.type = 'button';
      btn.addEventListener('click', () => { this.closeModal('#boardModal'); this.openBooth(g.slug); });
      btn.append(el('span', 'board-rank', rank));
      const mid = el('span', 'board-mid');
      mid.append(el('b', '', g.short), el('em', '', note ?? g.tagline));
      btn.append(mid, el('span', 'board-right', right));
      return btn;
    };

    // 오늘 HOT
    const s1 = section('오늘 HOT', '지난 7일 플레이 60% · 리뷰 25% · 평점 15% (매일 00:00 KST 갱신)');
    this.hot.slice(0, 3).forEach((h, i) => {
      s1.append(row(`${i + 1}위`, h.game, `★ ${h.game.stats.rating.toFixed(1)}`, `점수 ${h.score.toFixed(2)} · 7일 ${h.game.stats.plays_7d}판 · 리뷰 ${h.game.stats.reviews_7d}개`));
    });
    // 주간 TOP 3
    const s2 = section('주간 TOP 3', '지난 7일 플레이 수 기준');
    [...this.games].sort((a, b) => b.stats.plays_7d - a.stats.plays_7d).slice(0, 3).forEach((g, i) => {
      s2.append(row(`${i + 1}위`, g, `${g.stats.plays_7d}판`, `오늘 ${g.stats.plays_1d}판 · ★ ${g.stats.rating.toFixed(1)}`));
    });
    // 신규 입점
    const s3 = section('신규 입점', '최근 7일 안에 문을 연 부스');
    [...this.games].sort((a, b) => +new Date(b.live_at) - +new Date(a.live_at)).filter((g) => isNew(g.live_at, this.nowMs)).slice(0, 4).forEach((g) => {
      s3.append(row('NEW', g, formatDate(g.live_at), g.tagline));
    });
    // 로댕동 픽
    const picks = this.games.filter((g) => g.weekly_pick);
    if (picks.length) {
      const s4 = section('로댕동 픽', '로댕동이 골라 리뷰로 소개하는 부스');
      picks.forEach((g) => s4.append(row('픽', g, `★ ${g.stats.rating.toFixed(1)}`, g.tagline)));
    }
    // 최근 한줄평
    const s5 = section('최근 한줄평', '광장에 울린 한마디');
    const ul = el('ul', 'board-feed');
    for (const b of this.seed.bubbles.slice(0, 6)) {
      const g = this.game(b.slug);
      const li = el('li');
      const btn = el('button', 'feed-btn');
      btn.type = 'button';
      btn.addEventListener('click', () => { this.closeModal('#boardModal'); this.openBooth(b.slug); });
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
    pills.append(el('span', 'pill pill-genre', genreLabel(g.genre)));
    pills.append(el('span', 'pill pill-ai', `AI: ${g.ai_tools.map(aiLabel).join(', ')}`));
    if (g.slug === this.hotSlug) pills.append(el('span', 'pill pill-hot', '오늘 HOT'));
    if (g.weekly_pick) pills.append(el('span', 'pill pill-pick', '로댕동 픽'));
    q('#sheetTagline').textContent = g.tagline;
    q('#sheetDesc').textContent = g.description;
    q('#sheetStars').textContent = stars(g.stats.rating);
    q('#sheetRating').textContent = g.stats.rating.toFixed(1);
    q('#sheetCount').textContent = `(${g.stats.review_count}표)`;
    q('#sheetPlays').textContent = `오늘 ${g.stats.plays_1d}판 · 이번 주 ${g.stats.plays_7d}판`;

    // 태그 반응 top 3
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

    // 메타
    const meta = q('#sheetMeta');
    meta.textContent = '';
    const addMeta = (k: string, v: string) => {
      meta.append(el('dt', '', k), el('dd', '', v));
    };
    addMeta('조작법', g.controls);
    addMeta('제작자', g.creator);
    addMeta('입점', `${formatDate(g.live_at)} · ${g.certificate_no}`);
    addMeta('태그', g.tags.map((t) => '#' + t).join(' '));

    // 리뷰 목록
    this.renderSheetReviews(g);

    const newTab = q<HTMLAnchorElement>('#sheetNewTab');
    newTab.href = g.play_url;

    // 시트 열기
    sheet.hidden = false;
    document.body.classList.add('modal-open');
    requestAnimationFrame(() => sheet.classList.add('is-open'));
    const body = q('#sheetScroll');
    body.scrollTop = 0;

    // 로컬 리뷰 폼 초기화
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
    q('#sheetPlay').addEventListener('click', () => this.openPlay(this.currentSlug));
    q('#sheetReport').addEventListener('click', () => {
      this.toast('신고가 접수됐어요 — 운영자가 확인할게요 (프로토타입 · 로컬)');
    });

    // 별점 버튼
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
    // 태그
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
      const rec: LocalReview = { slug, rating: this.reviewSelection.rating, tags: [...this.reviewSelection.tags], comment, when: '방금' };
      this.localReviews = this.localReviews.filter((r) => r.slug !== slug);
      this.localReviews.push(rec);
      try { localStorage.setItem(LS_REVIEWS, JSON.stringify(this.localReviews)); } catch { /* ignore */ }
      // 데모: 화면 평점에도 살짝 반영
      const n = g.stats.review_count;
      const avg = g.stats.rating;
      g.stats.rating = Math.round(((avg * n + rec.rating) / (n + 1)) * 10) / 10;
      g.stats.review_count = n + 1;
      if (comment) g.reviews.unshift({ rating: rec.rating, text: comment, when: '방금' });
      this.resetReviewForm();
      this.openBooth(slug);
      this.toast('한줄평을 남겼어요 — 고마워요! (이 브라우저에만 저장)');
    });
  }

  // ------------------------------------------------------------ play overlay
  private playSlug = '';

  openPlay(slug: string) {
    const g = this.game(slug);
    if (!g) return;
    this.playSlug = slug;
    this.closeBooth();
    const overlay = q('#playOverlay');
    q('#playTitle').textContent = g.title;
    q('#playRating').textContent = `★ ${g.stats.rating.toFixed(1)}`;
    const loading = q('#playLoading');
    loading.hidden = false;
    loading.classList.remove('is-slow');
    const frame = q<HTMLIFrameElement>('#playFrame');
    frame.src = g.play_url;
    frame.onload = () => { loading.hidden = true; };
    q('#playNewTab').href = g.play_url;
    window.setTimeout(() => { if (!q('#playOverlay').hidden) loading.classList.add('is-slow'); }, 1800);
    overlay.hidden = false;
    document.body.classList.add('modal-open');
  }

  closePlay() {
    const overlay = q('#playOverlay');
    if (overlay.hidden) return;
    overlay.hidden = true;
    const frame = q<HTMLIFrameElement>('#playFrame');
    frame.src = 'about:blank';
    document.body.classList.remove('modal-open');
    this.host.refreshPlazaSize();
  }

  nextGame() {
    const order = this.hot.map((h) => h.game.slug);
    for (const g of this.games) if (!order.includes(g.slug)) order.push(g.slug);
    const idx = order.indexOf(this.playSlug);
    const next = order[(idx + 1) % order.length];
    if (next) this.openPlay(next);
  }

  bindPlayButtons() {
    q('#playBack').addEventListener('click', () => this.closePlay());
    q('#playNext').addEventListener('click', () => this.nextGame());
    q('#playCancel').addEventListener('click', () => this.closePlay());
  }

  // ------------------------------------------------------------ toast
  toast(msg: string) {
    const t = q('#toast');
    t.textContent = msg;
    t.classList.add('is-on');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('is-on'), 2600);
  }
}
