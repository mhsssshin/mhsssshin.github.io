/**
 * 개인 메뉴(내 게임) — 2027-01-02
 * - 헤더 우측 `내 메뉴` 버튼으로 여는 시트(로그인 전에도 열려 최근 기록·추천을 바로 보여 준다).
 * - 섹션 1 계정: Google로 로그인(Supabase Auth, 미설정 시 안내 모달) / 로그인 시 아바타·닉네임·로그아웃
 * - 섹션 2 최근 플레이 게임: localStorage `ddGames.recentPlays.v1` 에 { gameId, playedAt, count } 최대 10개 저장, UI 6개
 * - 섹션 3 맞춤 추천 게임: 최근 플레이 장르 가중치 + 미플레이/오래된 게임 우선 + rank_score → 최대 4개 + 추천 이유 1줄
 * - 향후 Supabase `play_history` 동기화 훅 인터페이스(PlayHistorySync) 포함 — 지금은 로컬 전용.
 */
import { Game, SeedData } from './types';
import { placeHall } from './hall/place';
import { AuthClient, AuthSession } from './auth';

export const RECENT_PLAYS_KEY = 'ddGames.recentPlays.v1';
export const RECENT_MAX_STORED = 10;
export const RECENT_MAX_SHOWN = 6;
export const REC_MAX = 4;

export interface RecentPlay { gameId: string; playedAt: string; count: number; }

/** 향후 Supabase `play_history` 동기화 훅 (J3) — 지금은 로컬 전용, 인터페이스만 열어 둔다 */
export interface PlayHistorySync {
  pushRecent(plays: RecentPlay[]): void;
}

export class RecentPlaysStore {
  private plays: RecentPlay[] = [];

  constructor() { this.load(); }

  load() {
    try {
      const raw = localStorage.getItem(RECENT_PLAYS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      this.plays = Array.isArray(arr)
        ? arr.filter((r) => r && typeof r.gameId === 'string')
          .map((r) => ({ gameId: String(r.gameId), playedAt: String(r.playedAt || new Date(0).toISOString()), count: Math.max(1, Number(r.count) || 1) }))
          .sort((a, b) => Date.parse(b.playedAt) - Date.parse(a.playedAt))
          .slice(0, RECENT_MAX_STORED)
        : [];
    } catch { this.plays = []; }
  }

  list(): RecentPlay[] { return this.plays.map((p) => ({ ...p })); }

  record(gameId: string, now: number = Date.now()): RecentPlay[] {
    const iso = new Date(now).toISOString();
    const found = this.plays.find((p) => p.gameId === gameId);
    if (found) { found.playedAt = iso; found.count += 1; }
    else this.plays.push({ gameId, playedAt: iso, count: 1 });
    this.plays.sort((a, b) => Date.parse(b.playedAt) - Date.parse(a.playedAt));
    this.plays = this.plays.slice(0, RECENT_MAX_STORED);
    try { localStorage.setItem(RECENT_PLAYS_KEY, JSON.stringify(this.plays)); } catch { /* noop */ }
    return this.list();
  }

  clear() {
    this.plays = [];
    try { localStorage.removeItem(RECENT_PLAYS_KEY); } catch { /* noop */ }
  }
}

export interface PersonalHost {
  auth: AuthClient;
  openPlay(slug: string, source: string): void;
  focusGame(slug: string): void;
  toast(msg: string): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function gIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('g-logo');
  const paths: [string, string][] = [
    ['#EA4335', 'M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.6 2.4 30.2 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.2C12.5 13.4 17.8 9.5 24 9.5z'],
    ['#4285F4', 'M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.5 2.9-2.2 5.4-4.7 7.1l7.6 5.9c4.4-4.1 6.9-10.1 6.9-17.5z'],
    ['#FBBC05', 'M10.5 28.6C9.6 26.4 9 24 9 21.5s.6-4.9 1.5-7.1l-7.9-6.2C1 11.4 0 16.3 0 21.5s1 10.1 2.6 13.3l7.9-6.2z'],
    ['#34A853', 'M24 48c6.2 0 11.4-2 15.2-5.5l-7.6-5.9c-2.1 1.4-4.8 2.3-7.6 2.3-6.2 0-11.5-3.9-13.5-9.3l-7.9 6.2C6.5 42.6 14.6 48 24 48z'],
  ];
  for (const [fill, d] of paths) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('fill', fill);
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

function timeAgo(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (!t) return '';
  const sec = Math.max(0, Math.round((now - t) / 1000));
  if (sec < 60) return '방금 전';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}분 전`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}시간 전`;
  const d = new Date(t);
  return `${d.getMonth() + 1}월 ${d.getDate()}일`;
}

export class PersonalMenu {
  readonly store = new RecentPlaysStore();
  sync: PlayHistorySync | null = null;
  private seed: SeedData;
  private host: PersonalHost;
  private seedNow: number;
  private session: AuthSession | null = null;
  private bound = false;

  constructor(seed: SeedData, host: PersonalHost) {
    this.seed = seed;
    this.host = host;
    this.seedNow = new Date(seed.generated_at).getTime() || Date.now();
  }

  init() {
    if (this.bound) return;
    this.bound = true;
    document.getElementById('btnPersonal')?.addEventListener('click', () => this.open());
    document.getElementById('personalBody')?.addEventListener('click', (e) => this.onBodyClick(e));
    this.host.auth.onAuthStateChange((s) => {
      this.session = s;
      this.updateHeader();
      if (this.isOpen()) this.render();
    });
    this.host.auth.getSession().then((s) => { this.session = s; this.updateHeader(); if (this.isOpen()) this.render(); });
    this.updateHeader();
  }

  private isOpen(): boolean {
    const m = document.getElementById('personalModal');
    return !!m && !m.hidden;
  }

  private openModal(sel: string) {
    const m = document.querySelector<HTMLElement>(sel);
    if (!m) return;
    m.hidden = false;
    document.body.classList.add('modal-open');
    requestAnimationFrame(() => m.classList.add('is-open'));
  }

  private onBodyClick(e: MouseEvent) {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!t) return;
    const act = t.dataset.act || '';
    const slug = t.dataset.slug || '';
    if (act === 'google-login') { this.loginGoogle(); return; }
    if (act === 'logout') { this.host.auth.signOut(); this.host.toast('로그아웃했어요'); return; }
    if (act === 'play' && slug) {
      this.close();
      this.host.openPlay(slug, 'personal');
      return;
    }
    if (act === 'city' && slug) {
      this.close();
      this.host.focusGame(slug);
      return;
    }
  }

  async loginGoogle() {
    try {
      await this.host.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } });
    } catch (err) {
      // 미설정(NOT_CONFIGURED) 포함 → 깔끔한 안내 모달(콘솔 에러 0)
      this.openModal('#authModal');
    }
  }

  /** 플레이 기록 — UI.openPlay → host.logPlay 경유로 매 플레이마다 호출 */
  recordPlay(slug: string) {
    if (!this.seed.games.some((g) => g.slug === slug)) return;
    const list = this.store.record(slug);
    if (this.sync) { try { this.sync.pushRecent(list); } catch { /* noop */ } }
    if (this.isOpen()) this.render();
  }

  /** 최근 플레이 장르(층) 가중치 + 미플레이/오래된 게임 우선 + rank_score → 최대 4개 (+추천 이유) */
  recommend(nowMs: number = Date.now()): { game: Game; reason: string; score: number }[] {
    const placed = placeHall(this.seed.games, this.seedNow, 0).placed;
    const plays = this.store.list();
    const weights = new Map<string, number>();
    const playedAt = new Map<string, number>();
    for (const r of plays) {
      const p = placed.find((q) => q.game.slug === r.gameId);
      if (!p) continue;
      const t = Date.parse(r.playedAt) || 0;
      const days = Math.max(0, (nowMs - t) / 86400000);
      const recency = 1 / (1 + days / 7); // 최근일수록 가중
      weights.set(p.floor.id, (weights.get(p.floor.id) || 0) + r.count * recency);
      playedAt.set(r.gameId, Math.max(playedAt.get(r.gameId) || 0, t));
    }
    const scored = placed.map((p) => {
      const w = weights.get(p.floor.id) || 0;
      let score = w * 40 + p.rankScore * 0.45;
      const last = playedAt.get(p.game.slug);
      if (last == null) score += 12; // 미플레이 우선
      else {
        const days = Math.max(0, (nowMs - last) / 86400000);
        score -= days < 3 ? 90 : days < 7 ? 55 : 25; // 최근 플레이한 게임은 뒤로, 오래된 게임은 다시 추천
      }
      return { p, w, score };
    });
    scored.sort((a, b) => b.score - a.score || a.p.topRank - b.p.topRank);
    return scored.slice(0, REC_MAX).map(({ p, w, score }) => {
      const fName = p.floor.name;
      let reason: string;
      if (w > 0) reason = `${fName} 층 게임을 즐겨 하셔서 추천`;
      else if (p.topRank === 1) reason = '인기 1위 추천';
      else if (p.rankInFloor === 1) reason = `${fName} 층 인기 1위 추천`;
      else reason = `인기 ${p.topRank}위 추천`;
      return { game: p.game, reason, score: Math.round(score * 10) / 10 };
    });
  }

  open() {
    this.render();
    this.openModal('#personalModal');
  }

  close() {
    const m = document.getElementById('personalModal');
    if (!m) return;
    m.classList.remove('is-open');
    m.hidden = true;
    if (!document.querySelector('.modal:not([hidden]), .sheet:not([hidden])')) document.body.classList.remove('modal-open');
  }

  updateHeader() {
    const ico = document.getElementById('personalIco');
    const label = document.getElementById('personalLabel');
    const btn = document.getElementById('btnPersonal');
    if (!ico || !label || !btn) return;
    const s = this.session;
    ico.textContent = '';
    if (s) {
      btn.classList.add('is-login');
      if (s.user.avatarUrl) {
        const img = el('img', 'personal-avatar');
        img.src = s.user.avatarUrl; img.alt = ''; img.referrerPolicy = 'no-referrer';
        ico.appendChild(img);
      } else {
        ico.appendChild(el('span', 'personal-initial', (s.user.nickname || '나').slice(0, 1)));
      }
      label.textContent = s.user.nickname || '내 메뉴';
      btn.setAttribute('aria-label', `내 메뉴 — ${s.user.nickname || '로그인됨'}`);
    } else {
      btn.classList.remove('is-login');
      ico.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.2" r="3.6" fill="currentColor"/><path d="M4.8 19.4c.6-3.5 3.6-5.4 7.2-5.4s6.6 1.9 7.2 5.4z" fill="currentColor"/></svg>';
      label.textContent = '내 메뉴';
      btn.setAttribute('aria-label', '내 메뉴');
    }
  }

  private card(g: Game, line: string, lineCls: string): HTMLElement {
    const art = el('article', 'pcard');
    const img = el('img', 'pcard-cover');
    img.src = g.cover; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
    const body = el('div', 'pcard-body');
    const title = el('b', 'pcard-title', g.title);
    const sub = el('span', `pcard-sub ${lineCls}`, line);
    const acts = el('div', 'pcard-actions');
    const play = el('button', 'btn btn-play btn-sm', '▶ 바로 플레이');
    play.type = 'button'; play.dataset.act = 'play'; play.dataset.slug = g.slug;
    const space = el('button', 'btn btn-ghost btn-sm', '오락실에서 보기');
    space.type = 'button'; space.dataset.act = 'city'; space.dataset.slug = g.slug;
    acts.append(play, space);
    body.append(title, sub, acts);
    art.append(img, body);
    return art;
  }

  render() {
    const body = document.getElementById('personalBody');
    if (!body) return;
    body.textContent = '';
    const bySlug = new Map(this.seed.games.map((g) => [g.slug, g]));

    // ---- 섹션 1: 계정
    const acc = el('section', 'personal-sec personal-account');
    acc.append(el('h3', 'personal-sec-title', '계정'));
    const s = this.session;
    if (s) {
      const user = el('div', 'personal-user');
      if (s.user.avatarUrl) {
        const img = el('img', 'personal-user-avatar');
        img.src = s.user.avatarUrl; img.alt = ''; img.referrerPolicy = 'no-referrer';
        user.append(img);
      } else {
        user.append(el('span', 'personal-user-avatar fallback', (s.user.nickname || '나').slice(0, 1)));
      }
      const info = el('div', 'personal-user-info');
      info.append(el('b', '', s.user.nickname || '사용자'), el('span', '', s.user.email || 'Google 로그인'));
      const out = el('button', 'btn-link', '로그아웃');
      out.type = 'button'; out.dataset.act = 'logout';
      user.append(info, out);
      acc.append(user);
      acc.append(el('p', 'personal-note', 'Google 계정으로 로그인됐어요. 기기 간 기록 동기화는 준비 중이에요.'));
    } else {
      const gb = el('button', 'btn-google');
      gb.type = 'button'; gb.dataset.act = 'google-login';
      gb.append(gIcon(), el('span', '', 'Google로 로그인'));
      acc.append(gb);
      acc.append(el('p', 'personal-note', '로그인하면 기기 간 플레이 기록을 저장할 수 있어요(준비 중). 지금은 이 기기에만 저장돼요.'));
    }
    body.append(acc);

    // ---- 섹션 2: 최근 플레이 게임
    const recent = el('section', 'personal-sec');
    const rhead = el('div', 'personal-sec-head');
    rhead.append(el('h3', 'personal-sec-title', '최근 플레이 게임'), el('span', 'personal-sec-sub', '이 기기 기록'));
    recent.append(rhead);
    const plays = this.store.list().slice(0, RECENT_MAX_SHOWN);
    if (!plays.length) {
      recent.append(el('p', 'personal-empty', '아직 플레이 기록이 없어요 — 오락실에서 게임을 한 판 해 보세요!'));
    } else {
      const list = el('div', 'pcard-list');
      for (const r of plays) {
        const g = bySlug.get(r.gameId);
        if (!g) continue;
        list.append(this.card(g, `${timeAgo(r.playedAt)} · ${r.count}회 플레이`, 'is-recent'));
      }
      recent.append(list);
    }
    body.append(recent);

    // ---- 섹션 3: 맞춤 추천 게임
    const recSec = el('section', 'personal-sec');
    const rchead = el('div', 'personal-sec-head');
    rchead.append(el('h3', 'personal-sec-title', '맞춤 추천 게임'), el('span', 'personal-sec-sub', plays.length ? '최근 플레이 기준' : '인기순'));
    recSec.append(rchead);
    const recList = el('div', 'pcard-list');
    for (const r of this.recommend()) recList.append(this.card(r.game, r.reason, 'is-reason'));
    recSec.append(recList);
    body.append(recSec);
  }
}
