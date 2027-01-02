// DD 게임즈 C안 — 정면 2D 횡스크롤 오락실 복도 캔버스 엔진 (2027-01-02)
// 1F 로비(사장님 카운터·릴레이 PC·TOP 3 명예의 전당·엘리베이터) + 2F~7F 장르 층
// - 완전 정면 입면도(원근/쿼터뷰 없음): 나무 패널 벽·천장 형광등/선풍기/페넌트·타일 바닥·아치 간판
// - 카비닛 화면 = 정면 직사각형 게임 포스터(PosterStreamManager 1D 가상화: 뷰포트±3대만 로드, 최대 24)
// - 좌우 스와이프 관성 스크롤·휠/방향키·아바타 걷기·캐비닛 1탭 → 이동 후 상세 프리뷰 카드
import { Game } from '../types';
import { aiLabel } from '../constants';
import { CHAR_SETS, NPC_KEYS, CharImages, charAssetUrls, drawCharSprite, walkFrameIndex, CHAR_BASE_H, CHAR_UNIT_H } from '../chars';
import { HallGame } from './place';
import {
  FLOORS, FLOOR_BY_ID, GENRE_FLOORS, FloorDef, FloorId, HALL_ASSETS, CAB, PC, ELEV, ARCH, COUNTER,
  HALL_CFG, STRESS_POSTER_SLUGS, STRESS_FLOOR, FONT_STACK, ARCH as ARCH_META, CHAR_HEAD_TOP, CHAR_BACK_Y_OFF,
} from './constants';
import { ProximityCard, ProxGameView } from './proxcard';
import { PosterStreamManager, PosterTarget, PosterStats } from './posterstream';
import { guardCanvasTapClickThrough } from '../clickguard';

export interface HallCallbacks {
  onProxPlay(slug: string): void;
  onProxMore(slug: string): void;
  onRelay(): void;
  onBoard(): void;
  onSubmitGenre(genre: string): void;
  /** 빈 오락실(1F 로비 TOP 3 배너 CTA) → 개발자 센터 신청 폼 */
  onOpenDev(): void;
  onFloorChange?(floor: FloorDef): void;
  onReady(): void;
}

export interface HallInitData {
  placed: HallGame[];
  byFloor: Map<FloorId, HallGame[]>;
  top3: HallGame[];
  nowMs: number;
  demo: boolean;
  stress: number;
  hotTodaySlug?: string;
  startFloor?: FloorId;
}

type ItemKind = 'cabinet' | 'top3' | 'counter' | 'relay' | 'elevator' | 'banner';

interface FloorItem {
  kind: ItemKind;
  key: string;
  x: number; y: number; w: number; h: number;
  game?: HallGame;
  rank?: number;
}
interface ArchSign { cx: number; y: number; w: number; h: number; text: string; color: string; }
interface FloorLayout {
  floor: FloorDef;
  items: FloorItem[];
  cabinets: FloorItem[]; // poster 스트리밍·포커스용(화면 순)
  arches: ArchSign[];
  worldW: number;
}
interface HitRect { kind: 'game' | 'counter' | 'relay' | 'elevator' | 'cta'; key: string; x0: number; y0: number; x1: number; y1: number; }
interface CabBox { slug: string; x0: number; y0: number; x1: number; y1: number; screen: { x: number; y: number; w: number; h: number }; top3: boolean; rank: number; }
interface Npc { x: number; dir: number; speed: number; set: string; phase: number; yOff: number; lo: number; hi: number; idle: number; nextIdle: number; }

const NEW_MS = 7 * 86400000;

function clamp(v: number, a: number, b: number): number { return v < a ? a : v > b ? b : v; }
function easeOut(t: number): number { return 1 - Math.pow(1 - t, 3); }
function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function hexA(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed: ' + src));
    img.src = src;
  });
}

export class Hall {
  private canvas: HTMLCanvasElement;
  private wrap: HTMLElement;
  private ctx: CanvasRenderingContext2D;
  private cb: HallCallbacks;
  private hintEl: HTMLElement | null;
  private prox: ProximityCard;
  private floor = FLOOR_BY_ID.lobby;

  private W = 390; private H = 792; private dpr = 2;
  private outerW = 226; private outerH = 429;
  private top3Scale = 1.05;
  private k = 1;
  private wallBase = 661; private floorLine = 708; private ceilH = 89;
  private archW = 0;
  private floorDepth = 130;
  /** 복도(발밑 floorLine)에 선 치비 캐릭터의 스케일 — 오락기 높이에 비례(시안 46~48%) */
  private avatarScale = 2.6;
  /** 캐비닛 앞(뒷모습, 발끝 wallBase+2) 스케일 — 머리 끝이 CRT 화면 하단을 넘지 않는 상한 */
  private backScale = 2.2;

  private imgs!: { cabinet: HTMLImageElement; counter: HTMLImageElement; relayPc: HTMLImageElement; elevator: HTMLImageElement; arch: HTMLImageElement; wall: HTMLImageElement; ceiling: HTMLImageElement; floor: HTMLImageElement };
  private shells = new Map<FloorId, HTMLCanvasElement>();
  private layouts = new Map<FloorId, FloorLayout>();
  private layout!: FloorLayout;

  private placed: HallGame[] = [];
  private bySlug = new Map<string, HallGame>();
  private byFloor = new Map<FloorId, HallGame[]>();
  private top3: HallGame[] = [];
  private nowMs = Date.now();
  private demo = true;
  private stress = 0;
  private hotTodaySlug = '';

  private scrollX = 0;
  private scrollMem = new Map<FloorId, number>();
  private velX = 0; // scroll 관성(px/s)
  private camAnim: { x0: number; x1: number; t0: number; dur: number } | null = null;
  private lift = 0;

  readonly posterStream = new PosterStreamManager();

  private avatar = { x: 120, dirX: 0.75, walking: false, phase: 0, speed: 600, targetX: null as number | null, pending: null as string | null, startX: 0, endY: 0 };
  private avatarY = 0; // 아바타 발밑 y(캔버스 좌표) — 캐비닛 앞에서는 바닥 시작선까지 다가선다
  private liftCache = 0;
  private pendingSlug: string | null = null;
  private activeSlug = '';
  private npcs: Npc[] = [];
  private chars = new Map<string, CharImages>();
  private charImageCount = 0;
  private playerSprite: 'front' | 'walk' | 'back' = 'front';
  private keys = new Set<string>();

  // 포인터(1D 드래그/스와이프)
  private pointers = new Map<number, { x: number; y: number }>();
  private mode: 'idle' | 'pan' = 'idle';
  private panStart = { x: 0, y: 0, scrollX: 0 };
  private panMoved = false;
  private lastMove = { x: 0, t: 0 };
  private panVelX = 0;

  // 히트/디버그
  private gameRects: HitRect[] = [];
  private objRects: HitRect[] = [];
  private cabBoxes: CabBox[] = [];
  private archBoxes: { text: string; x: number; y: number; w: number; h: number }[] = [];
  private floorChips: HTMLButtonElement[] = [];

  private reducedMotion = false;
  private active = true;
  private raf = 0;
  private lastTs = 0;
  private time = 0;
  private running = false;
  private frames60 = 0;
  private fpsT0 = 0;
  private fps = 60;
  private frameMs = 0;
  private drawCalls = 0;
  private lastDrawCalls = 0;
  private renderedCabinets = 0;
  private guideGone = false;
  playLog: { slug: string; source: string; at: number }[] = [];

  constructor(canvas: HTMLCanvasElement, wrap: HTMLElement, proxEl: HTMLElement, cb: HallCallbacks) {
    this.canvas = canvas;
    this.wrap = wrap;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.cb = cb;
    this.hintEl = document.getElementById('guideHint');
    this.prox = new ProximityCard(proxEl);
    this.prox.bind({
      onPlay: (slug) => this.cb.onProxPlay(slug),
      onMore: (slug) => this.cb.onProxMore(slug),
      onClose: () => this.hideProx(),
    });
    try { this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { /* noop */ }
  }

  async init(data: HallInitData): Promise<void> {
    this.placed = data.placed;
    this.byFloor = data.byFloor;
    this.top3 = data.top3;
    this.nowMs = data.nowMs;
    this.demo = data.demo;
    this.stress = data.stress;
    this.hotTodaySlug = data.hotTodaySlug || '';
    this.bySlug = new Map(this.placed.map((p) => [p.game.slug, p]));

    const charJobs = charAssetUrls();
    const loaded = await Promise.all([
      loadImage(HALL_ASSETS.cabinet), loadImage(HALL_ASSETS.counter), loadImage(HALL_ASSETS.relayPc),
      loadImage(HALL_ASSETS.elevator), loadImage(HALL_ASSETS.arch), loadImage(HALL_ASSETS.wall),
      loadImage(HALL_ASSETS.ceiling), loadImage(HALL_ASSETS.floor),
      ...charJobs.map((j) => loadImage(j.url)),
    ]);
    const [cabinet, counter, relayPc, elevator, arch, wall, ceiling, floor] = loaded;
    this.imgs = { cabinet, counter, relayPc, elevator, arch, wall, ceiling, floor };
    this.buildChars(loaded.slice(8), charJobs);

    this.floor = FLOOR_BY_ID[data.startFloor || (this.stress > 0 ? STRESS_FLOOR : 'lobby')];
    this.measure();
    this.scrollX = 0;
    this.avatar.x = clamp(this.scrollX + Math.min(this.W * 0.34, 140), 24, this.worldW - 24);
    this.avatarY = this.floorLine;
    this.buildFloorDom();
    this.updateFloorChips();
    this.buildNpcs();
    this.bindUi();
    this.setGuide();

    this.running = true;
    this.lastTs = 0;
    this.fpsT0 = performance.now();
    this.raf = requestAnimationFrame(this.loop);
    await new Promise<void>((res) => requestAnimationFrame(() => requestAnimationFrame(() => res())));
    this.cb.onReady();
  }

  // ================================================================ geometry / layout
  private get worldW(): number { return this.layout ? this.layout.worldW : this.W; }
  private get maxScroll(): number { return Math.max(0, this.worldW - this.W); }

  private measure() {
    const w = this.wrap.clientWidth || window.innerWidth;
    const h = this.wrap.clientHeight || (window.innerHeight - 52);
    this.W = Math.max(240, w); this.H = Math.max(320, h);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    this.canvas.style.width = this.W + 'px';
    this.canvas.style.height = this.H + 'px';

    this.outerW = clamp(this.H * 0.285, 198, 226);
    this.outerH = this.outerW / CAB.aspect;
    this.k = this.outerW / 226;
    this.wallBase = Math.round(this.H * 0.835);
    this.floorDepth = this.H - this.wallBase;
    this.floorLine = this.wallBase + Math.round(clamp(this.floorDepth * 0.36, 24, 56));
    // 치비 캐릭터 비례(시안): 캐비닛 높이에 연동해 화면 크기와 무관하게 같은 비율을 유지한다.
    //  - 복도(floorLine): 머리 끝 = wallBase - outerH*CHAR_HEAD_TOP (오락기 상단에서 0.635 · 조이스틱/버튼 패널)
    //  - 캐비닛 앞(뒷모습): 한 단 깊이 들어간 셈으로 살짝 작게, 머리 끝은 CRT 화면 하단 -4px (포스터를 가리지 않는 상한)
    const scrBottom = this.wallBase - this.outerH * (1 - (CAB.screen.y + CAB.screen.h));
    this.backScale = Math.max(1.4, (this.wallBase + CHAR_BACK_Y_OFF - scrBottom - 4) / CHAR_UNIT_H);
    this.avatarScale = ((this.floorLine - this.wallBase) + this.outerH * CHAR_HEAD_TOP) / CHAR_UNIT_H;
    this.archW = this.outerW * 1.35;
    const top3H = this.outerH * this.top3Scale;
    const archH3 = (this.outerW * 1.5) / ARCH.aspect;
    this.ceilH = clamp(Math.round(this.wallBase - top3H - archH3 * 0.94 - 2), 40, 104);

    this.buildLayouts();
    this.buildShells();
    this.layout = this.layouts.get(this.floor.id)!;
    this.scrollX = clamp(this.scrollX, 0, this.maxScroll);
    this.avatar.x = clamp(this.avatar.x, 24, this.worldW - 24);
    this.avatarY = this.floorLine;
    this.liftCache = 0;
    this.clearHitRects();
  }

  /** 이전 프레임의 히트 영역 비우기 — 층 전환·리사이즈 직후 다음 렌더 전 탭이 옛 층/옛 레이아웃 좌표에 걸리지 않게 */
  private clearHitRects() {
    this.gameRects = [];
    this.objRects = [];
    this.cabBoxes = [];
    this.archBoxes = [];
    this.renderedCabinets = 0;
  }

  private buildLayouts() {
    const k = this.k;
    const base = this.wallBase;
    const oW = this.outerW, oH = this.outerH;
    const t3W = oW * this.top3Scale, t3H = oH * this.top3Scale;
    const layouts = new Map<FloorId, FloorLayout>();

    // ---------- 1F 로비
    {
      const items: FloorItem[] = [];
      const cabinets: FloorItem[] = [];
      const arches: ArchSign[] = [];
      let x = 26 * k;
      const cw = 430 * k, ch = cw / COUNTER.aspect;
      items.push({ kind: 'counter', key: 'counter', x, y: base - ch, w: cw, h: ch });
      x += cw + 34 * k;
      const pw = 150 * k, ph = pw / PC.aspect;
      items.push({ kind: 'relay', key: 'relay', x, y: base - ph, w: pw, h: ph });
      x += pw + 54 * k;
      const topStart = x;
      const archW3 = oW * 1.5;
      const archH3 = archW3 / ARCH.aspect;
      if (this.top3.length === 0) {
        // 0개 빈 오락실: TOP 3 자리에 「첫 번째 입점 게임을 기다리고 있어요」 배너 (사장님 카운터·릴레이 PC·엘리베이터는 그대로)
        const bw = clamp(this.W - 44, 290, 430);
        const bh = 208 * k;
        items.push({ kind: 'banner', key: 'lobby', x, y: base - bh - 4 * k, w: bw, h: bh });
        arches.push({ cx: x + bw / 2, y: base - bh - 4 * k - archH3 * 0.94, w: archW3, h: archH3, text: '명예의 전당 TOP 3', color: '#D08412' });
        x += bw;
      } else {
        this.top3.forEach((hg, i) => {
          const it: FloorItem = { kind: 'top3', key: hg.game.slug, x, y: base - t3H, w: t3W, h: t3H, game: hg, rank: i + 1 };
          items.push(it); cabinets.push(it);
          x += t3W + 18 * k;
        });
        const topEnd = x - 18 * k;
        arches.push({ cx: (topStart + topEnd) / 2, y: base - t3H - archH3 * 0.94, w: archW3, h: archH3, text: '명예의 전당 TOP 3', color: '#D08412' });
      }
      x += 38 * k;
      const ew = 196 * k, eh = ew / ELEV.aspect;
      items.push({ kind: 'elevator', key: 'elevator', x, y: base - eh, w: ew, h: eh });
      const worldW = x + ew + 46 * k;
      layouts.set('lobby', { floor: FLOOR_BY_ID.lobby, items, cabinets, arches, worldW });
    }

    // ---------- 2F~7F 장르 층
    const pitch = oW + 12 * k;
    for (const f of GENRE_FLOORS) {
      const list = this.byFloor.get(f.id) || [];
      const items: FloorItem[] = [];
      const cabinets: FloorItem[] = [];
      const arches: ArchSign[] = [];
      const ew = 196 * k, eh = ew / ELEV.aspect;
      let worldW = 0;
      if (list.length === 0) {
        const bw = clamp(this.W - 44, 290, 430);
        const bx = 22;
        const elevX = bx + bw + 48 * k;
        items.push({ kind: 'banner', key: f.id, x: bx, y: base - 292 * k, w: bw, h: 206 * k });
        items.push({ kind: 'elevator', key: 'elevator', x: elevX, y: base - eh, w: ew, h: eh });
        worldW = elevX + ew + 46 * k;
      } else {
        const startX = 26 * k;
        list.forEach((hg, i) => {
          const it: FloorItem = { kind: 'cabinet', key: hg.game.slug, x: startX + i * pitch, y: base - oH, w: oW, h: oH, game: hg };
          items.push(it); cabinets.push(it);
        });
        const last = list.length - 1;
        const groups = Math.ceil(list.length / 3);
        for (let g = 0; g < groups; g++) {
          const i0 = g * 3, i1 = Math.min(last, g * 3 + 2);
          const cxw = (startX + i0 * pitch + startX + i1 * pitch + oW) / 2;
          const n = i1 - i0 + 1;
          const aw = Math.min(oW * 1.55, n * pitch - 16 * k);
          const ah = aw / ARCH.aspect;
          arches.push({ cx: cxw, y: base - oH - ah * 0.94, w: aw, h: ah, text: f.en, color: f.color });
        }
        const elevX = startX + last * pitch + oW + 40 * k;
        items.push({ kind: 'elevator', key: 'elevator', x: elevX, y: base - eh, w: ew, h: eh });
        worldW = elevX + ew + 46 * k;
      }
      layouts.set(f.id, { floor: f, items, cabinets, arches, worldW });
    }
    // 월드가 화면보다 짧은 층(게임 1~2대)은 가운데 정렬
    for (const lay of layouts.values()) {
      if (lay.worldW < this.W) {
        const off = (this.W - lay.worldW) / 2;
        for (const it of lay.items) it.x += off;
        for (const a of lay.arches) a.cx += off;
        lay.worldW = this.W;
      }
    }
    this.layouts = layouts;
  }

  /** 층별 hue-rotate 를 미리 입힌 캐비닛 셸(그리기 성능용) */
  private buildShells() {
    const shells = new Map<FloorId, HTMLCanvasElement>();
    const cw = Math.max(1, Math.round(this.outerW * this.dpr));
    const ch = Math.max(1, Math.round(this.outerH * this.dpr));
    for (const f of FLOORS) {
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const x = c.getContext('2d')!;
      x.imageSmoothingEnabled = true;
      if (f.hue) x.filter = `hue-rotate(${f.hue}deg) saturate(1.06)`;
      x.drawImage(this.imgs.cabinet, 0, 0, cw, ch);
      x.filter = 'none';
      shells.set(f.id, c);
    }
    this.shells = shells;
  }

  // ================================================================ HUD / floor chips
  private buildFloorDom() {
    const box = document.getElementById('floorChips');
    this.floorChips = [];
    if (box) {
      box.textContent = '';
      for (const f of FLOORS) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'floor-chip'; b.dataset.floor = f.id;
        b.setAttribute('role', 'tab');
        const dot = document.createElement('i'); dot.className = 'floor-dot'; dot.style.background = f.color;
        const lab = document.createElement('span'); lab.textContent = `${f.code} ${f.name}`;
        b.append(dot, lab);
        const n = f.id === 'lobby' ? this.top3.length : (this.byFloor.get(f.id) || []).length;
        if (f.id !== 'lobby' && n > 0) {
          const em = document.createElement('em'); em.className = 'fc-count'; em.textContent = String(n);
          b.append(em);
        }
        b.addEventListener('click', () => this.goFloor(f.id));
        box.appendChild(b);
        this.floorChips.push(b);
      }
    }
    this.renderElevatorBody();
  }

  private renderElevatorBody() {
    const body = document.getElementById('elevatorBody');
    if (!body) return;
    body.textContent = '';
    for (const f of FLOORS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'elev-row' + (f.id === this.floor.id ? ' is-on' : '');
      b.dataset.floor = f.id;
      const code = document.createElement('b'); code.className = 'elev-code'; code.textContent = f.code;
      code.style.background = f.color;
      const mid = document.createElement('span'); mid.className = 'elev-mid';
      const nm = document.createElement('strong'); nm.textContent = f.name;
      const sub = document.createElement('em');
      if (f.id === 'lobby') sub.textContent = '사장님 카운터 · 릴레이 PC · 명예의 전당 TOP 3';
      else {
        const n = (this.byFloor.get(f.id) || []).length;
        sub.textContent = n > 0 ? `${f.name} 게임 ${n}대 · ${f.en}` : `${f.en} · 아직 입주한 게임이 없어요`;
      }
      mid.append(nm, sub);
      const right = document.createElement('span'); right.className = 'elev-right';
      right.textContent = f.id === this.floor.id ? '현재 층' : '이동 ▶';
      b.append(code, mid, right);
      b.addEventListener('click', () => this.goFloor(f.id));
      body.appendChild(b);
    }
  }

  private updateFloorChips() {
    for (const b of this.floorChips) {
      const on = b.dataset.floor === this.floor.id;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on && typeof b.scrollIntoView === 'function') {
        try { b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'auto' }); } catch { /* noop */ }
      }
    }
    this.renderElevatorBody();
  }

  openElevator() {
    const m = document.getElementById('elevatorModal');
    if (!m) return;
    this.renderElevatorBody();
    m.hidden = false;
    document.body.classList.add('modal-open');
    requestAnimationFrame(() => m.classList.add('is-open'));
  }

  // ================================================================ floor switch / focus
  goFloor(id: FloorId, opts: { resetScroll?: boolean; silent?: boolean } = {}) {
    const next = FLOOR_BY_ID[id];
    if (!next) return;
    if (this.floor.id === id && !opts.resetScroll) {
      this.flyTo(0, 260);
      return;
    }
    this.scrollMem.set(this.floor.id, this.scrollX);
    this.floor = next;
    this.layout = this.layouts.get(id)!;
    this.hideProx();
    this.pendingSlug = null;
    this.camAnim = null; this.velX = 0;
    this.scrollX = opts.resetScroll ? 0 : clamp(this.scrollMem.get(id) ?? 0, 0, this.maxScroll);
    this.avatar.x = clamp(this.scrollX + Math.min(this.W * 0.34, 140), 24, this.worldW - 24);
    this.avatar.targetX = null; this.avatar.pending = null; this.avatar.walking = false; this.avatar.dirX = 0.75;
    this.avatarY = this.floorLine;
    this.liftCache = 0;
    this.posterStream.clear(performance.now());
    this.clearHitRects();
    this.buildNpcs();
    this.updateFloorChips();
    if (!opts.silent) this.cb.onFloorChange?.(this.floor);
  }

  /** 딥링크·목록·개인 메뉴: 해당 게임의 층으로 이동해 캐비닛 앞에서 상세 카드 오픈 */
  focusGame(slug: string) {
    const hg = this.bySlug.get(slug);
    if (!hg) return;
    const lay = this.layouts.get(hg.floor.id);
    const it = lay?.cabinets.find((c) => c.key === slug);
    if (!lay || !it) return;
    if (this.floor.id !== hg.floor.id) this.goFloor(hg.floor.id, { resetScroll: true, silent: true });
    this.camAnim = null; this.velX = 0;
    const cx = it.x + it.w / 2;
    this.scrollX = clamp(cx - this.W / 2, 0, this.maxScroll);
    this.avatar.x = clamp(cx, 24, this.worldW - 24);
    this.avatar.targetX = null; this.avatar.pending = null; this.avatar.walking = false; this.avatar.dirX = 0.75;
    this.avatarY = this.wallBase + 2;
    this.pendingSlug = null;
    this.showProx(slug);
    this.updateFloorChips();
  }

  private flyTo(x: number, dur = 300) {
    this.camAnim = { x0: this.scrollX, x1: clamp(x, 0, this.maxScroll), t0: performance.now(), dur };
    this.velX = 0;
  }

  // ================================================================ UI binding / input
  private bindUi() {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', this.onResize);
  }
  private onResize = () => { if (this.imgs) { this.measure(); this.buildNpcs(); } };
  refreshSize() { if (this.imgs) { this.measure(); this.buildNpcs(); } }
  setActive(v: boolean) { this.active = v; if (v && this.imgs) this.measure(); if (!v) this.clearHitRects(); }

  private localXY(e: PointerEvent | WheelEvent | MouseEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  private onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* noop */ }
    const p = this.localXY(e);
    this.pointers.set(e.pointerId, p);
    this.camAnim = null;
    this.velX = 0;
    if (this.pointers.size === 1) {
      this.mode = 'pan';
      this.panStart = { x: p.x, y: p.y, scrollX: this.scrollX };
      this.panMoved = false;
      this.panVelX = 0;
      this.lastMove = { x: p.x, t: performance.now() };
    }
  };
  private onPointerMove = (e: PointerEvent) => {
    const p = this.localXY(e);
    if (!this.pointers.has(e.pointerId)) {
      if (e.pointerType === 'mouse') {
        const hit = this.hitTest(p.x, p.y);
        this.canvas.style.cursor = hit ? 'pointer' : 'grab';
      }
      return;
    }
    this.pointers.set(e.pointerId, p);
    if (this.mode !== 'pan') return;
    const now = performance.now();
    const dx = p.x - this.panStart.x;
    if (!this.panMoved && Math.abs(dx) > HALL_CFG.DRAG_THRESHOLD) {
      this.panMoved = true;
      this.hideProx();
      this.pendingSlug = null;
    }
    if (this.panMoved) {
      const nx = clamp(this.panStart.scrollX - dx, 0, this.maxScroll);
      const dt = Math.max(0.004, (now - this.lastMove.t) / 1000);
      const inst = -(p.x - this.lastMove.x) / dt; // scroll 속도(px/s)
      this.panVelX = this.panVelX * 0.55 + inst * 0.45;
      this.scrollX = nx;
      this.lastMove = { x: p.x, t: now };
    }
  };
  private onPointerUp = (e: PointerEvent) => {
    const p = this.localXY(e);
    const wasMode = this.mode;
    const moved = this.panMoved;
    this.pointers.delete(e.pointerId);
    try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* noop */ }
    if (this.pointers.size > 0) {
      const rem = [...this.pointers.values()][0];
      this.panStart = { x: rem.x, y: rem.y, scrollX: this.scrollX };
      this.panMoved = true;
      return;
    }
    this.mode = 'idle';
    if (wasMode === 'pan' && !moved) {
      this.tapAt(p.x, p.y);
    } else if (moved) {
      if (!this.reducedMotion && performance.now() - this.lastMove.t < 90) {
        this.velX = clamp(this.panVelX, -HALL_CFG.MAX_INERTIA, HALL_CFG.MAX_INERTIA);
      } else this.velX = 0;
    }
  };
  private onWheel = (e: WheelEvent) => {
    if (e.ctrlKey) return;
    e.preventDefault();
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    this.camAnim = null;
    this.velX = 0;
    const before = this.scrollX;
    this.scrollX = clamp(this.scrollX + d, 0, this.maxScroll);
    if (this.scrollX !== before && this.prox.visible) this.hideProx();
  };
  private onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const k = e.key.toLowerCase();
    if (['arrowleft', 'arrowright', 'a', 'd'].includes(k)) {
      if (document.body.dataset.view !== 'plaza') return;
      this.keys.add(k);
      this.camAnim = null; this.velX = 0;
      if (this.prox.visible) this.hideProx();
      e.preventDefault();
    } else if ((k === 'arrowup' || k === 'arrowdown' || k === 'w' || k === 's') && document.body.dataset.view === 'plaza') {
      e.preventDefault();
    }
  };
  private onKeyUp = (e: KeyboardEvent) => { this.keys.delete(e.key.toLowerCase()); };

  private hitTest(x: number, y: number): HitRect | null {
    for (const r of this.gameRects) if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) return r;
    for (const r of this.objRects) if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) return r;
    return null;
  }

  private tapAt(x: number, y: number) {
    this.guideFade();
    const hit = this.hitTest(x, y);
    if (!hit) {
      const wx = this.scrollX + x;
      if (wx > 20 && wx < this.worldW - 20) this.walkTo(clamp(wx, 24, this.worldW - 24), null);
      return;
    }
    if (hit.kind === 'game') {
      const it = this.layout.cabinets.find((c) => c.key === hit.key);
      if (!it) return;
      const cx = it.x + it.w / 2;
      this.hideProx();
      this.pendingSlug = hit.key;
      this.walkTo(clamp(cx, 24, this.worldW - 24), hit.key);
      this.flyTo(clamp(cx - this.W / 2, 0, this.maxScroll), 320);
      return;
    }
    if (hit.kind === 'counter') {
      const it = this.layout.items.find((c) => c.kind === 'counter');
      if (it) this.walkTo(clamp(it.x + it.w * 0.4, 24, this.worldW - 24), null);
      guardCanvasTapClickThrough(); // 같은 터치 제스처의 합성 click 이 방금 연 모달 행을 누르지 않게
      this.cb.onBoard();
      return;
    }
    if (hit.kind === 'relay') {
      const it = this.layout.items.find((c) => c.kind === 'relay');
      if (it) this.walkTo(clamp(it.x + it.w / 2, 24, this.worldW - 24), null);
      guardCanvasTapClickThrough();
      this.cb.onRelay();
      return;
    }
    if (hit.kind === 'elevator') { guardCanvasTapClickThrough(); this.openElevator(); return; }
    if (hit.kind === 'cta') {
      guardCanvasTapClickThrough();
      if (hit.key === 'lobby') { this.cb.onOpenDev(); return; }
      const f = FLOOR_BY_ID[hit.key as FloorId];
      if (f && f.genre) this.cb.onSubmitGenre(f.genre);
    }
  }

  // ================================================================ avatar / npcs
  private walkTo(worldX: number, pending: string | null) {
    const a = this.avatar;
    a.targetX = worldX;
    a.pending = pending;
    a.startX = a.x;
    a.endY = pending ? this.wallBase + 2 : this.floorLine;
    a.speed = clamp(Math.abs(worldX - a.x) / 0.45, HALL_CFG.AVATAR_SPEED, 2400);
    if (Math.abs(worldX - a.x) < 4) {
      a.x = worldX; a.targetX = null; a.walking = false;
      this.avatarY = a.endY;
      const p = a.pending; a.pending = null;
      if (p) this.onArrive(p);
    }
  }
  private onArrive(pending: string) {
    if (!this.bySlug.has(pending)) return;
    this.pendingSlug = null;
    this.activeSlug = pending;
    this.showProx(pending);
  }
  private updateAvatar(dt: number) {
    const a = this.avatar;
    const left = this.keys.has('arrowleft') || this.keys.has('a');
    const right = this.keys.has('arrowright') || this.keys.has('d');
    if (left || right) {
      const dir = (right ? 1 : 0) - (left ? 1 : 0);
      const sp = HALL_CFG.KEY_SCROLL_SPEED;
      this.scrollX = clamp(this.scrollX + dir * sp * dt, 0, this.maxScroll);
      a.x = clamp(a.x + dir * sp * dt, 24, this.worldW - 24);
      a.targetX = null; a.pending = null;
      a.dirX = dir * 0.75;
      a.walking = true;
      a.phase += dt * 11;
      this.avatarY += (this.floorLine - this.avatarY) * Math.min(1, dt * 12);
      return;
    }
    if (a.targetX != null) {
      const d = a.targetX - a.x;
      const dist = Math.abs(d);
      if (dist <= 3) {
        a.x = a.targetX; a.targetX = null; a.walking = false;
        const p = a.pending; a.pending = null;
        if (p) this.onArrive(p);
      } else {
        a.x += Math.sign(d) * Math.min(dist, a.speed * dt);
        a.dirX = d > 0 ? 0.75 : -0.75;
        a.walking = true;
        a.phase += dt * 11;
        // 캐비닛으로 걸어갈 때는 대각선으로 오락기 앞 바닥선까지 다가선다
        const total = Math.max(1, Math.abs(a.targetX - a.startX));
        const p = clamp(1 - Math.abs(a.targetX - a.x) / total, 0, 1);
        const wantY = this.floorLine + ((a.endY || this.floorLine) - this.floorLine) * p;
        this.avatarY += (wantY - this.avatarY) * Math.min(1, dt * 16);
      }
    } else {
      a.walking = false;
      const wantY = this.isPlayerBack() ? this.wallBase + 2 : this.floorLine;
      this.avatarY += (wantY - this.avatarY) * Math.min(1, dt * 12);
    }
  }
  private buildChars(imgs: HTMLImageElement[], jobs: { key: string; kind: 'front' | 'walk' | 'back'; url: string }[]) {
    this.chars.clear();
    this.charImageCount = 0;
    imgs.forEach((img, i) => {
      const job = jobs[i];
      if (!CHAR_SETS[job.key]) return;
      let entry = this.chars.get(job.key);
      if (!entry) { entry = { front: img, walk: [], back: null }; this.chars.set(job.key, entry); }
      if (job.kind === 'front') entry.front = img;
      else if (job.kind === 'walk') entry.walk.push(img);
      else entry.back = img;
      if (img.naturalWidth > 0) this.charImageCount++;
    });
  }
  private buildNpcs() {
    const count = clamp(Math.round(this.W / 190) + 1, 2, 6);
    const list: Npc[] = [];
    for (let i = 0; i < count; i++) {
      const dir = i % 2 === 0 ? 1 : -1;
      list.push({
        x: this.scrollX + (i + 0.4) * (this.W / count) + (Math.random() * 40 - 20),
        dir, speed: 26 + Math.random() * 26,
        set: NPC_KEYS[(i * 3 + 1) % NPC_KEYS.length],
        phase: i * 1.7, yOff: [-4, 8, 14, 2, 10, 6][i % 6],
        lo: 20, hi: Math.max(60, this.worldW - 20),
        idle: i === 1 ? 1.6 : 0, nextIdle: 3.5 + Math.random() * 7,
      });
    }
    this.npcs = list;
  }
  private updateNpcs(dt: number) {
    const lo = this.scrollX - 160;
    const hi = this.scrollX + this.W + 80;
    for (const n of this.npcs) {
      if (n.idle > 0) {
        n.idle -= dt;
        if (n.idle <= 0) { n.idle = 0; n.phase = 0; n.nextIdle = 4 + Math.random() * 7; }
        continue;
      }
      n.x += n.dir * n.speed * dt;
      if (n.x > hi) n.dir = -1;
      if (n.x < lo) n.dir = 1;
      n.phase += dt * 6.5;
      n.nextIdle -= dt;
      if (n.nextIdle <= 0 && !this.reducedMotion) n.idle = 1.4 + Math.random() * 2.4;
    }
  }

  /**
   * 모바일 프리뷰 카드 오픈 시 복도 리프트(px).
   * 카드 위 빈 공간에 (1) CRT 화면 전체와 타이틀 밴드, (2) 오락기 앞 바닥선에 선 아바타 뒷모습이
   * 함께 보이도록 카드 상단을 기준으로 계산한다.
   */
  private computeLift(): number {
    if (this.liftCache) return this.liftCache;
    const fallback = Math.min(150, this.H * 0.19);
    const cardTop = this.prox.el.offsetTop; // #canvasWrap 기준 레이아웃 좌표(트랜스폼 영향 없음)
    if (!(cardTop > 0 && cardTop < this.H)) return fallback;
    const need = this.wallBase - cardTop + 14; // 아바타 발끝이 카드 위 14px
    const cabTop = this.wallBase - this.outerH;
    const screenTop = cabTop + this.outerH * CAB.screen.y;
    const screenH = this.outerH * CAB.screen.h;
    const maxLift = Math.max(60, screenTop + screenH * 0.2806 - 48); // CRT 포스터 커버 상단이 층 칩(≈41px) 아래로
    this.liftCache = clamp(need, 60, Math.min(this.H * 0.42, maxLift));
    return this.liftCache;
  }

  // ================================================================ prox card
  private showProx(slug: string) {
    const hg = this.bySlug.get(slug);
    if (!hg) return;
    const g: Game = hg.game;
    const isNew = this.nowMs - new Date(g.live_at).getTime() <= NEW_MS;
    const v: ProxGameView = {
      slug: g.slug, title: g.title, tagline: g.tagline,
      rating: g.stats.rating, reviewCount: g.stats.review_count, cover: g.cover,
      floorCode: hg.floor.code, floorName: hg.floor.name, floorColor: hg.floor.color,
      floorSoft: hg.floor.soft, floorDark: hg.floor.dark,
      rankInFloor: hg.rankInFloor, isTop3: hg.isTop3, topRank: hg.topRank,
      isNew, isHotToday: g.slug === this.hotTodaySlug, orientation: g.orientation ?? 'any',
      aiText: g.ai_tools.map(aiLabel).join(', '), controls: g.controls, creator: g.creator, plays7d: g.stats.plays_7d,
      clipUrl: g.preview_clip_url || null, posterUrl: g.preview_poster_url || null,
    };
    this.activeSlug = slug;
    this.prox.show(v);
    this.liftCache = 0;
  }
  private hideProx() {
    if (this.activeSlug) this.activeSlug = '';
    if (this.prox.visible || this.prox.slug) this.prox.hide();
    this.liftCache = 0;
  }
  /** e2e/호스트용: 프리뷰 카드 닫기(바로 플레이 진입 시 등) */
  dismissProx() { this.hideProx(); this.pendingSlug = null; }

  // ================================================================ loop
  private loop = (ts: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.loop);
    if (!this.lastTs) { this.lastTs = ts; this.fpsT0 = ts; return; }
    const rawDt = (ts - this.lastTs) / 1000;
    this.lastTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    this.frames60++;
    if (ts - this.fpsT0 >= 500) {
      this.fps = Math.round((this.frames60 * 1000) / (ts - this.fpsT0));
      this.frames60 = 0; this.fpsT0 = ts;
    }
    if (!this.active) return;
    const t0 = performance.now();
    this.time += dt;

    if (this.camAnim) {
      const a = this.camAnim;
      const k = clamp((ts - a.t0) / a.dur, 0, 1);
      this.scrollX = a.x0 + (a.x1 - a.x0) * easeOut(k);
      if (k >= 1) this.camAnim = null;
    } else if (this.mode === 'idle' && this.velX) {
      if (!this.reducedMotion) {
        this.scrollX += this.velX * dt;
        this.velX *= Math.exp(-HALL_CFG.INERTIA_DECAY * dt);
        if (Math.abs(this.velX) < 18) this.velX = 0;
      } else this.velX = 0;
      const c = clamp(this.scrollX, 0, this.maxScroll);
      if (c !== this.scrollX) { this.scrollX = c; this.velX = 0; }
    }

    this.updateAvatar(dt);
    this.updateNpcs(dt);

    const liftTarget = this.prox.visible && this.W < 760 ? this.computeLift() : 0;
    this.lift += (liftTarget - this.lift) * Math.min(1, dt * 10);

    this.render();
    this.frameMs = Math.round((performance.now() - t0) * 10) / 10;
  };

  private dc() { this.drawCalls++; }

  // ================================================================ render helpers
  /** 가로 미러 반복 타일 밴드 (월드 스크롤에 고정) */
  private drawTileBand(ctx: CanvasRenderingContext2D, img: HTMLImageElement, yTop: number, bandH: number, tileW: number) {
    if (bandH <= 0.5) return;
    const i0 = Math.floor(this.scrollX / tileW) - 1;
    const i1 = Math.ceil((this.scrollX + this.W) / tileW) + 1;
    for (let i = i0; i <= i1; i++) {
      const sx = i * tileW - this.scrollX;
      if (i % 2 === 0) {
        ctx.drawImage(img, sx, yTop, tileW, bandH);
      } else {
        ctx.save();
        ctx.translate(sx + tileW, yTop);
        ctx.scale(-1, 1);
        ctx.drawImage(img, 0, 0, tileW, bandH);
        ctx.restore();
      }
      this.dc();
    }
  }

  private drawPlaque(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, h: number, text: string) {
    const k = this.k;
    // 매다는 줄
    ctx.strokeStyle = 'rgba(90,62,40,0.75)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.32, cy - h / 2); ctx.lineTo(cx - w * 0.36, cy - h / 2 - 12 * k);
    ctx.moveTo(cx + w * 0.32, cy - h / 2); ctx.lineTo(cx + w * 0.36, cy - h / 2 - 12 * k);
    ctx.stroke();
    ctx.save();
    ctx.shadowColor = 'rgba(70,45,20,0.30)';
    ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
    const g = ctx.createLinearGradient(0, cy - h / 2, 0, cy + h / 2);
    g.addColorStop(0, '#FBE6BE'); g.addColorStop(1, '#EFC98C');
    roundRect(ctx, cx - w / 2, cy - h / 2, w, h, h * 0.28);
    ctx.fillStyle = g; ctx.fill();
    ctx.restore();
    roundRect(ctx, cx - w / 2, cy - h / 2, w, h, h * 0.28);
    ctx.strokeStyle = '#8A5A3B'; ctx.lineWidth = Math.max(1.4, h * 0.07); ctx.stroke();
    ctx.fillStyle = '#5F3A22';
    ctx.font = `900 ${Math.round(h * 0.52)}px ${FONT_STACK}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy + 0.5);
    this.dc();
  }

  private drawFitText(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, maxW: number, maxH: number, color: string) {
    let size = Math.max(8, maxH);
    ctx.font = `900 ${size}px ${FONT_STACK}`;
    let tw = ctx.measureText(text).width || 1;
    if (tw > maxW) {
      size = Math.max(8, Math.floor(size * maxW / tw));
      ctx.font = `900 ${size}px ${FONT_STACK}`;
      tw = ctx.measureText(text).width;
    }
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.strokeStyle = '#6C4229'; ctx.lineWidth = Math.max(2.2, size * 0.34);
    ctx.strokeText(text, cx, cy + 1);
    ctx.strokeStyle = '#FFF8EC'; ctx.lineWidth = Math.max(1.8, size * 0.22);
    ctx.strokeText(text, cx, cy + 1);
    ctx.fillStyle = color;
    ctx.fillText(text, cx, cy + 1);
    ctx.restore();
  }

  private fitEllipsis(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
    if (ctx.measureText(text).width <= maxW) return text;
    let s = text;
    while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
    return s + '…';
  }

  // ================================================================ render
  private render() {
    const ctx = this.ctx;
    const { W, H, dpr } = this;
    const nowPerf = performance.now();
    this.drawCalls = 0;
    this.gameRects = [];
    this.objRects = [];
    this.cabBoxes = [];
    this.archBoxes = [];
    this.renderedCabinets = 0;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.fillStyle = '#F6E7CA';
    ctx.fillRect(0, 0, W, H);

    const oy = -this.lift;
    const lay = this.layout;
    const k = this.k;
    const ceilBottom = this.ceilH + oy;
    const wallBottom = this.wallBase + oy;
    const wallH = this.wallBase - this.ceilH;
    const floorH = H - wallBottom;

    // ---------- 천장
    if (this.ceilH > 0) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, W, Math.max(0, ceilBottom)); ctx.clip();
      this.drawTileBand(ctx, this.imgs.ceiling, oy, this.ceilH, Math.max(this.ceilH * 2.1, 70));
      // 천장 그늘
      const g = ctx.createLinearGradient(0, oy, 0, ceilBottom);
      g.addColorStop(0, 'rgba(90,60,30,0.16)'); g.addColorStop(1, 'rgba(255,246,220,0.10)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, Math.max(0, ceilBottom));
      ctx.restore();
      this.drawCeilingFixtures(ctx, oy);
    }

    // ---------- 벽 (나무 패널)
    if (wallH > 0) {
      this.drawTileBand(ctx, this.imgs.wall, ceilBottom, wallH, wallH * 1.45);
      // 파스텔 줄무늬 몰딩
      const stripeY = ceilBottom + Math.max(4, wallH * 0.012);
      const stripes = ['#F6B3AC', '#FBF0D2', '#9FDCCF', '#A9CDEB'];
      stripes.forEach((c, i) => {
        ctx.fillStyle = c;
        ctx.fillRect(0, stripeY + i * 5 * k, W, 4.4 * k);
      });
      // 아래 크림 몰딩(걸레받이)
      const wainH = 46 * k;
      const wg = ctx.createLinearGradient(0, wallBottom - wainH, 0, wallBottom);
      wg.addColorStop(0, '#FBEFD5'); wg.addColorStop(1, '#F0D9B2');
      ctx.fillStyle = wg;
      ctx.fillRect(0, wallBottom - wainH, W, wainH);
      ctx.fillStyle = 'rgba(138,90,59,0.45)';
      ctx.fillRect(0, wallBottom - wainH, W, 2);
      ctx.fillStyle = 'rgba(90,60,30,0.16)';
      ctx.fillRect(0, wallBottom - 2, W, 2);
      this.dc();
    }

    // ---------- 바닥 (타일)
    if (floorH > 0) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, wallBottom, W, floorH); ctx.clip();
      this.drawTileBand(ctx, this.imgs.floor, wallBottom, Math.max(floorH, 1), clamp(floorH * 1.15, 92, 160));
      const fg = ctx.createLinearGradient(0, wallBottom, 0, H);
      fg.addColorStop(0, 'rgba(90,60,30,0.20)');
      fg.addColorStop(0.18, 'rgba(255,250,235,0.06)');
      fg.addColorStop(1, 'rgba(60,40,20,0.10)');
      ctx.fillStyle = fg; ctx.fillRect(0, wallBottom, W, floorH);
      ctx.restore();
      this.dc();
    }

    // ---------- 페넌트 가랜드
    this.drawPennants(ctx, oy);

    // ---------- 아치 간판
    for (const a of lay.arches) {
      const cx = a.cx - this.scrollX;
      if (cx + a.w / 2 < -20 || cx - a.w / 2 > W + 20) continue;
      const x = cx - a.w / 2, y = a.y + oy;
      ctx.drawImage(this.imgs.arch, x, y, a.w, a.h);
      const tx = x + a.w * (ARCH.text.x + ARCH.text.w / 2);
      const ty = y + a.h * (ARCH.text.y + ARCH.text.h / 2) - a.h * 0.02;
      this.drawFitText(ctx, a.text, tx, ty, a.w * ARCH.text.w * 0.94, a.h * ARCH.text.h * 0.50, a.color);
      this.archBoxes.push({ text: a.text, x, y, w: a.w, h: a.h });
      this.dc();
    }

    // ---------- 포스터 스트리밍 타깃: 뷰포트 + 바로 옆 ±3대만
    const loadMargin = (this.outerW + 12 * k) * 3.2;
    const targets: PosterTarget[] = [];
    for (const it of lay.cabinets) {
      const x = it.x - this.scrollX;
      if (x + it.w < -loadMargin || x > W + loadMargin) continue;
      const hg = it.game!;
      targets.push({ slug: it.key, url: this.posterUrl(hg.game), x: x + it.w / 2 });
    }
    this.posterStream.update(targets, W / 2, nowPerf);

    // ---------- 바닥 오브젝트(카운터·릴레이 PC·캐비닛·엘리베이터·빈 층 배너)
    for (const it of lay.items) {
      const x = it.x - this.scrollX;
      if (x + it.w < -60 || x > W + 60) continue;
      const y = it.y + oy;
      if (it.kind === 'counter') this.drawCounter(ctx, it, x, y);
      else if (it.kind === 'relay') this.drawRelay(ctx, it, x, y);
      else if (it.kind === 'elevator') this.drawElevator(ctx, it, x, y);
      else if (it.kind === 'banner') this.drawBanner(ctx, it, x, y);
      else this.drawCabinet(ctx, it, x, y, it.kind === 'top3', nowPerf);
    }

    // ---------- 아바타·NPC (앞줄)
    this.drawActors(ctx, oy);

    this.lastDrawCalls = this.drawCalls;
  }

  private posterUrl(g: Game): string {
    const slug = g.slug;
    if (this.stress > 0 && slug.startsWith('stress-')) {
      const idx = (parseInt(slug.replace('stress-', ''), 10) || 1) - 1;
      const real = STRESS_POSTER_SLUGS[((idx % STRESS_POSTER_SLUGS.length) + STRESS_POSTER_SLUGS.length) % STRESS_POSTER_SLUGS.length];
      return `${HALL_ASSETS.posters}${real}-crt.webp?g=${idx + 1}`;
    }
    // 실DB 게임: 신청 시 받은 poster_url(또는 커버·플레이스홀더 SVG)을 그대로 CRT 화면에 합성한다
    if (g.preview_poster_url) return g.preview_poster_url;
    if (g.cover) return g.cover;
    return '';
  }

  // ---------------------------------------------------------------- ceiling
  private drawCeilingFixtures(ctx: CanvasRenderingContext2D, oy: number) {
    const { W } = this;
    const k = this.k;
    const ch = this.ceilH;
    if (ch < 24) return;
    // 형광등
    const gap = 330 * k;
    const lw = 104 * k, lh = 11 * k;
    const ly = Math.max(ch * 0.5, ch - 30 * k) + oy;
    for (let i = Math.floor(this.scrollX / gap) - 1; i * gap < this.scrollX + W + gap; i++) {
      const x = i * gap + 150 * k - this.scrollX - lw / 2;
      if (x + lw < -20 || x > W + 20) continue;
      ctx.save();
      const glow = ctx.createRadialGradient(x + lw / 2, ly + lh, 2, x + lw / 2, ly + lh, lw * 1.1);
      glow.addColorStop(0, 'rgba(255,246,205,0.62)');
      glow.addColorStop(1, 'rgba(255,246,205,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(x - lw * 0.6, ly - 8, lw * 2.2, ch + 30);
      ctx.fillStyle = '#E9D0A2';
      roundRect(ctx, x, ly, lw, lh, 3 * k); ctx.fill();
      ctx.strokeStyle = '#A97C46'; ctx.lineWidth = 1.4; ctx.stroke();
      ctx.fillStyle = '#FFFCEB';
      roundRect(ctx, x + 5 * k, ly + 2.4 * k, lw - 10 * k, lh * 0.48, 2 * k); ctx.fill();
      ctx.restore();
      this.dc();
    }
    // 천장 선풍기
    const fgap = 660 * k;
    const fy = Math.min(ch - 26 * k, Math.max(ch * 0.55, 46 * k)) + oy;
    const rot = this.reducedMotion ? 0.7 : this.time * 2.3;
    for (let i = Math.floor(this.scrollX / fgap) - 1; i * fgap < this.scrollX + W + fgap; i++) {
      const fx = i * fgap + 420 * k - this.scrollX;
      if (fx < -60 || fx > W + 60) continue;
      const r = Math.min(ch * 0.36, 26 * k);
      ctx.save();
      ctx.translate(fx, fy);
      ctx.strokeStyle = '#8A5A3B'; ctx.lineWidth = 3 * k; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(0, -fy - 2); ctx.lineTo(0, 0); ctx.stroke();
      ctx.rotate(rot);
      for (let b = 0; b < 4; b++) {
        ctx.rotate(Math.PI / 2);
        ctx.fillStyle = '#C08A50';
        ctx.beginPath();
        ctx.moveTo(r * 0.18, 0);
        ctx.quadraticCurveTo(r * 0.62, -r * 0.30, r, -r * 0.10);
        ctx.quadraticCurveTo(r * 1.04, r * 0.02, r, r * 0.10);
        ctx.quadraticCurveTo(r * 0.62, r * 0.20, r * 0.18, r * 0.08);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(110,72,38,0.75)'; ctx.lineWidth = 1.2; ctx.stroke();
      }
      ctx.fillStyle = '#8A5A3B';
      ctx.beginPath(); ctx.arc(0, 0, r * 0.16, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#F4D06F';
      ctx.beginPath(); ctx.arc(0, 0, r * 0.07, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      this.dc();
    }
  }

  private drawPennants(ctx: CanvasRenderingContext2D, oy: number) {
    const { W } = this;
    const k = this.k;
    const seg = 270 * k;
    const cols = ['#F2836F', '#F6D27A', '#7FD0C2', '#8FBFE8', '#F4A7B9', '#B79CFF'];
    const y0 = this.ceilH + 8 * k + oy;
    const sag = 20 * k;
    const triW = 13 * k, triH = 19 * k;
    for (let s = Math.floor(this.scrollX / seg) - 1; s * seg < this.scrollX + W + seg; s++) {
      const ax0 = s * seg - this.scrollX, ax1 = (s + 1) * seg - this.scrollX;
      if (ax1 < -10 || ax0 > W + 10) continue;
      ctx.strokeStyle = 'rgba(110,80,50,0.65)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(ax0, y0);
      ctx.quadraticCurveTo((ax0 + ax1) / 2, y0 + sag * 2, ax1, y0);
      ctx.stroke();
      const n = 9;
      for (let j = 0; j < n; j++) {
        const u = (j + 0.5) / n;
        const wx = ax0 + (ax1 - ax0) * u;
        const wy = y0 + sag * 4 * u * (1 - u);
        const sway = this.reducedMotion ? 0 : Math.sin(this.time * 1.8 + s * 1.3 + j) * 1.4;
        ctx.fillStyle = cols[(s * 3 + j) % cols.length];
        ctx.beginPath();
        ctx.moveTo(wx - triW / 2, wy + 1);
        ctx.lineTo(wx + triW / 2, wy + 1);
        ctx.lineTo(wx + sway, wy + triH);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(110,80,50,0.55)'; ctx.lineWidth = 1; ctx.stroke();
      }
      this.dc();
    }
  }

  // ---------------------------------------------------------------- objects
  private drawCounter(ctx: CanvasRenderingContext2D, it: FloorItem, x: number, y: number) {
    const k = this.k;
    ctx.drawImage(this.imgs.counter, x, y, it.w, it.h);
    this.drawPlaque(ctx, x + it.w * 0.27, y - 30 * k, 138 * k, 32 * k, '사장님 카운터');
    // 살짝 반짝이는 표시(카운터 위 램프)
    this.objRects.push({ kind: 'counter', key: 'counter', x0: x - 6, y0: y - 6, x1: x + it.w + 6, y1: y + it.h + 4 });
    this.dc();
  }

  private drawRelay(ctx: CanvasRenderingContext2D, it: FloorItem, x: number, y: number) {
    const k = this.k;
    ctx.drawImage(this.imgs.relayPc, x, y, it.w, it.h);
    // CRT 화면에 작은 픽셀 애니메이션(함께 만드는 게임 = 릴레이)
    const s = PC.screen;
    const sx = x + it.w * s.x, sy = y + it.h * s.y, sw = it.w * s.w, sh = it.h * s.h;
    ctx.save();
    roundRect(ctx, sx, sy, sw, sh, Math.max(2, sw * 0.06));
    ctx.clip();
    const g = ctx.createLinearGradient(sx, sy, sx, sy + sh);
    g.addColorStop(0, '#20304E'); g.addColorStop(1, '#17233B');
    ctx.fillStyle = g; ctx.fillRect(sx, sy, sw, sh);
    const cols = ['#8FE3CF', '#F4D06F', '#F2836F', '#8FBFE8', '#F4A7B9'];
    const cell = Math.max(3, sw / 9);
    const tick = this.reducedMotion ? 0 : Math.floor(this.time * 2.2);
    for (let i = 0; i < 4; i++) {
      const bx = sx + sw * 0.12 + ((i * 2 + tick) % 8) * cell;
      const by = sy + sh * 0.24 + (i % 2) * sh * 0.34;
      ctx.fillStyle = cols[(i + tick) % cols.length];
      ctx.fillRect(bx, by, cell * 1.1, cell * 1.1);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(sx, sy, sw, sh * 0.16);
    ctx.restore();
    this.drawPlaque(ctx, x + it.w / 2, y - 26 * k, 118 * k, 30 * k, '릴레이 PC');
    this.objRects.push({ kind: 'relay', key: 'relay', x0: x - 6, y0: y - 6, x1: x + it.w + 6, y1: y + it.h + 4 });
    this.dc();
  }

  private drawElevator(ctx: CanvasRenderingContext2D, it: FloorItem, x: number, y: number) {
    const k = this.k;
    ctx.drawImage(this.imgs.elevator, x, y, it.w, it.h);
    const d = ELEV.display;
    const dx = x + it.w * d.x, dy = y + it.h * d.y, dw = it.w * d.w, dh = it.h * d.h;
    ctx.fillStyle = '#3B3129';
    ctx.font = `900 ${Math.round(dh * 0.56)}px ${FONT_STACK}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(this.floor.code, dx + dw * 0.5, dy + dh * 0.54);
    this.drawPlaque(ctx, x + it.w * 0.5, y - 22 * k, 104 * k, 28 * k, '엘리베이터');
    this.objRects.push({ kind: 'elevator', key: 'elevator', x0: x - 6, y0: y - 8, x1: x + it.w + 6, y1: y + it.h + 4 });
    this.dc();
  }

  private drawBanner(ctx: CanvasRenderingContext2D, it: FloorItem, x: number, y: number) {
    const isLobby = it.key === 'lobby';
    const f = isLobby ? FLOOR_BY_ID.lobby : this.floor;
    const k = this.k;
    const w = it.w, h = it.h;
    const main = isLobby ? '#D08412' : f.color;
    const dark = isLobby ? '#8A5A0E' : f.dark;
    const soft = isLobby ? '#FBF0D2' : f.soft;
    const title = isLobby ? '첫 번째 입점 게임을 기다리고 있어요' : `${f.code} ${f.name} 층은 아직 비어 있어요`;
    const sub = isLobby ? '신청 → 자동 QA → 승인을 거쳐 이 자리에 오락기가 놓여요' : `${f.name} 장르의 첫 번째 오락기를 기다리는 중`;
    const cta = isLobby ? '+ 개발자 센터에서 신청하기' : '+ 이 장르 첫 게임 신청하기';
    ctx.save();
    ctx.shadowColor = 'rgba(70,45,20,0.28)';
    ctx.shadowBlur = 14; ctx.shadowOffsetY = 5;
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, '#FFF8E9'); g.addColorStop(1, soft);
    roundRect(ctx, x, y, w, h, 26 * k);
    ctx.fillStyle = g; ctx.fill();
    ctx.restore();
    roundRect(ctx, x, y, w, h, 26 * k);
    ctx.strokeStyle = main; ctx.lineWidth = 3; ctx.setLineDash([10 * k, 7 * k]); ctx.stroke();
    ctx.setLineDash([]);
    // 아치 장식(작게) — 로비는 arches[] 가 위에 따로 그린다
    if (!isLobby) {
      const aw = 150 * k, ah = aw / ARCH.aspect;
      ctx.drawImage(this.imgs.arch, x + (w - aw) / 2, y - ah * 0.42, aw, ah);
      this.drawFitText(ctx, f.en, x + w / 2, y - ah * 0.42 + ah * (ARCH.text.y + ARCH.text.h / 2), aw * ARCH.text.w * 0.92, ah * ARCH.text.h * 0.46, f.color);
    }
    // 안내 문구 — 폭에 맞춰 자동 축소
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const fitFont = (text: string, weight: number, base: number, maxW: number) => {
      let size = Math.max(10, Math.round(base));
      ctx.font = `${weight} ${size}px ${FONT_STACK}`;
      const tw = ctx.measureText(text).width || 1;
      if (tw > maxW) { size = Math.max(10, Math.floor(size * maxW / tw)); ctx.font = `${weight} ${size}px ${FONT_STACK}`; }
    };
    ctx.fillStyle = '#4C3A2C';
    fitFont(title, 900, Math.min(21 * k, w * 0.058), w * 0.86);
    ctx.fillText(title, x + w / 2, y + h * 0.29);
    ctx.fillStyle = '#6B5848';
    fitFont(sub, 700, Math.min(13.5 * k, w * 0.038), w * 0.88);
    ctx.fillText(sub, x + w / 2, y + h * 0.46);
    // CTA 버튼
    const bw = w * 0.82, bh = Math.max(40, h * 0.23), bx = x + (w - bw) / 2, by = y + h * 0.63;
    ctx.save();
    ctx.shadowColor = hexA(main, 0.45); ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
    roundRect(ctx, bx, by, bw, bh, bh / 2);
    const bg = ctx.createLinearGradient(0, by, 0, by + bh);
    bg.addColorStop(0, hexA(main, 0.96)); bg.addColorStop(1, dark);
    ctx.fillStyle = bg; ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#FFF8EC';
    fitFont(cta, 900, Math.min(16 * k, bh * 0.42), bw * 0.9);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(cta, bx + bw / 2, by + bh / 2 + 0.5);
    this.objRects.push({ kind: 'cta', key: it.key, x0: x, y0: y, x1: x + w, y1: y + h });
    this.dc();
  }

  private drawCabinet(ctx: CanvasRenderingContext2D, it: FloorItem, x: number, y: number, isTop3: boolean, nowPerf: number) {
    const hg = it.game!;
    const g = hg.game;
    const f = this.floor;
    const w = it.w, h = it.h;
    const k = this.k;
    const slug = g.slug;
    const focused = slug === this.activeSlug || slug === this.pendingSlug;

    // TOP 3 금빛 후광
    if (isTop3) {
      const gx = x + w / 2, gy = y + h * 0.42, gr = w * 1.05;
      const rg = ctx.createRadialGradient(gx, gy, w * 0.2, gx, gy, gr);
      rg.addColorStop(0, 'rgba(255,214,92,0.34)'); rg.addColorStop(1, 'rgba(255,214,92,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
      this.dc();
    }

    // 셸
    const shell = this.shells.get(isTop3 ? 'lobby' : f.id) || this.shells.get('action')!;
    ctx.drawImage(shell, x, y, w, h);
    this.dc();
    this.renderedCabinets++;

    // 화면(포스터)
    const s = CAB.screen;
    const px = x + w * s.x, py = y + h * s.y, pw = w * s.w, ph = h * s.h;
    const got = this.posterStream.get(slug, nowPerf);
    if (!got.img) {
      ctx.fillStyle = f.soft;
      ctx.fillRect(px, py, pw, ph);
      const ch = (g.short || g.title).replace(/^[^가-힣A-Za-z0-9]+/, '').slice(0, 1) || 'G';
      ctx.fillStyle = hexA(f.dark, 0.32);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `900 ${Math.round(pw * 0.42)}px ${FONT_STACK}`;
      ctx.fillText(ch, px + pw / 2, py + ph / 2 + 1);
    } else {
      if (got.alpha < 1) { ctx.fillStyle = f.soft; ctx.fillRect(px, py, pw, ph); }
      const img = got.img;
      // CRT 화면 비율(0.779)로 합성한 -crt 포스터를 contain 배치 — 타이틀 좌우/상하 1px도 자르지 않는다
      const ia = img.naturalWidth / img.naturalHeight;
      const ta = pw / ph;
      let dw: number, dh: number;
      if (ia > ta) { dw = pw; dh = pw / ia; } else { dh = ph; dw = ph * ia; }
      ctx.save();
      ctx.globalAlpha = got.alpha;
      ctx.fillStyle = '#141018';
      ctx.fillRect(px, py, pw, ph);
      ctx.drawImage(img, px + (pw - dw) / 2, py + (ph - dh) / 2, dw, dh);
      ctx.restore();
    }
    // 화면 유리 반사 + 베젤
    const gl = ctx.createLinearGradient(px, py, px + pw * 0.7, py + ph * 0.55);
    gl.addColorStop(0, 'rgba(255,255,255,0.16)'); gl.addColorStop(0.45, 'rgba(255,255,255,0.02)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gl; ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = 'rgba(26,22,34,0.6)'; ctx.lineWidth = Math.max(1.4, w * 0.009);
    ctx.strokeRect(px, py, pw, ph);
    this.dc();

    // 마퀴 판 + 게임명·평점·NEW 배지 (겹침 없이 2줄)
    const p = CAB.plate;
    const mx = x + w * p.x, my = y + h * p.y, mw = w * p.w, mh = h * p.h;
    ctx.save();
    roundRect(ctx, mx, my, mw, mh, mh * 0.26);
    const mg = ctx.createLinearGradient(0, my, 0, my + mh);
    mg.addColorStop(0, '#FFF9E6'); mg.addColorStop(1, '#FBEAC4');
    ctx.fillStyle = mg; ctx.fill();
    ctx.strokeStyle = hexA(f.dark, 0.72); ctx.lineWidth = Math.max(1.2, mh * 0.028); ctx.stroke();
    ctx.restore();

    const pad = Math.max(6, mw * 0.045);
    const fs1 = clamp(mh * 0.31, 10.5, 19);
    const fs2 = clamp(mh * 0.215, 8.5, 12.5);
    const l1y = my + mh * 0.31;
    const l2y = my + mh * 0.735;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = `900 ${fs1}px ${FONT_STACK}`;
    ctx.fillStyle = f.dark;
    ctx.fillText(this.fitEllipsis(ctx, g.short || g.title, mw - pad * 2), mx + pad, l1y + 0.5);

    // 2줄: ★평점 + (NEW / TOP n) 배지 — 겹치면 배지부터 생략
    const ratingTxt = `★ ${g.stats.rating.toFixed(1)}`;
    ctx.font = `900 ${fs2}px ${FONT_STACK}`;
    ctx.fillStyle = '#C97A0E';
    ctx.fillText(ratingTxt, mx + pad, l2y + 0.5);
    const ratingRight = mx + pad + ctx.measureText(ratingTxt).width;

    const isNew = this.nowMs - new Date(g.live_at).getTime() <= NEW_MS;
    const badges: { text: string; bg: string; fg: string }[] = [];
    if (isTop3 && it.rank) badges.push({ text: `TOP ${it.rank}`, bg: '#F4D06F', fg: '#6C4229' });
    if (isNew) badges.push({ text: 'NEW', bg: '#8FE3CF', fg: '#1F4A43' });
    let bxRight = mx + mw - pad;
    ctx.font = `900 ${Math.max(8, fs2 * 0.94)}px ${FONT_STACK}`;
    for (let i = badges.length - 1; i >= 0; i--) {
      const b = badges[i];
      const bw = ctx.measureText(b.text).width + fs2 * 0.95;
      const bh = fs2 * 1.38;
      if (bxRight - bw < ratingRight + 5) continue;
      roundRect(ctx, bxRight - bw, l2y - bh / 2, bw, bh, bh / 2);
      ctx.fillStyle = b.bg; ctx.fill();
      ctx.fillStyle = b.fg; ctx.textAlign = 'center';
      ctx.fillText(b.text, bxRight - bw / 2, l2y + 0.5);
      ctx.textAlign = 'left';
      bxRight -= bw + 4;
    }
    this.dc();

    // TOP 3 왕관
    if (isTop3) {
      this.drawCrown(ctx, x + w / 2, y - 3 * k, 1.35 * k, this.time, this.reducedMotion);
      this.dc();
    }

    // 포커스/선택 금빛 테두리
    if (focused) {
      ctx.save();
      ctx.shadowColor = 'rgba(255,190,60,0.95)';
      ctx.shadowBlur = 18;
      ctx.strokeStyle = 'rgba(255,206,80,0.95)';
      ctx.lineWidth = 3;
      roundRect(ctx, x - 2.5, y - 2.5, w + 5, h + 5, 14);
      ctx.stroke();
      ctx.restore();
      this.dc();
    }

    this.cabBoxes.push({ slug, x0: x, y0: y, x1: x + w, y1: y + h, screen: { x: px, y: py, w: pw, h: ph }, top3: isTop3, rank: it.rank || 0 });
    this.gameRects.push({ kind: 'game', key: slug, x0: x - 2, y0: y - 8, x1: x + w + 2, y1: y + h + 4 });
  }

  private drawCrown(ctx: CanvasRenderingContext2D, cx: number, cy: number, scale: number, time: number, reduced: boolean) {
    const bob = reduced ? 0 : Math.sin(time * 2.4 + cx * 0.02) * 1.4;
    ctx.save();
    ctx.translate(cx, cy + bob);
    ctx.scale(scale * 1.5, scale * 1.5);
    ctx.shadowColor = 'rgba(120,70,0,0.5)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
    ctx.fillStyle = '#FFC93C';
    ctx.beginPath();
    ctx.moveTo(-9, 4); ctx.lineTo(-10.5, -5); ctx.lineTo(-4.5, -1); ctx.lineTo(0, -8);
    ctx.lineTo(4.5, -1); ctx.lineTo(10.5, -5); ctx.lineTo(9, 4);
    ctx.closePath(); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 1.2; ctx.strokeStyle = '#A86A12'; ctx.stroke();
    ctx.fillStyle = '#FFF3C4';
    for (const [x, y, r] of [[-10.5, -5, 1.5], [0, -8, 1.6], [10.5, -5, 1.5]] as [number, number, number][]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#E4574D';
    ctx.beginPath(); ctx.arc(0, 0.8, 1.5, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  /** 플레이어가 캐비닛 앞에서 프리뷰를 보고 있으면 오락기를 바라보는 뒷모습 */
  private isPlayerBack(): boolean {
    const a = this.avatar;
    if (a.walking || a.targetX != null || !this.prox.visible || !this.activeSlug) return false;
    const it = this.layout.cabinets.find((c) => c.key === this.activeSlug);
    if (!it) return false;
    return Math.abs(a.x - (it.x + it.w / 2)) < it.w * 0.6;
  }

  private drawActorShadow(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, isPlayer: boolean) {
    ctx.save();
    ctx.fillStyle = 'rgba(70,52,36,0.24)';
    ctx.beginPath(); ctx.ellipse(x, y + 1.2 * scale, 14.2 * scale, 4.9 * scale, 0, 0, Math.PI * 2); ctx.fill();
    if (isPlayer) {
      const pulse = 0.65 + 0.35 * Math.sin(this.time * 3.4);
      ctx.strokeStyle = `rgba(255, 196, 84, ${0.55 + 0.3 * pulse})`;
      ctx.lineWidth = Math.min(3.4, 2.2 * scale * 0.62);
      ctx.beginPath(); ctx.ellipse(x, y + 2.0 * scale, 16.4 * scale, 6.1 * scale, 0, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }

  private drawActors(ctx: CanvasRenderingContext2D, oy: number) {
    const scale = this.avatarScale;
    // NPC(손님) — 손그림 치비 걷기 사이클, 가끔 멈춰 서서 정면 대기
    for (const n of this.npcs) {
      const x = n.x - this.scrollX;
      if (x < -140 || x > this.W + 140) continue;
      const set = this.chars.get(n.set);
      if (!set) continue;
      const y = this.floorLine + n.yOff + oy;
      const s = scale * 0.94;
      const bob = s / 2.2; // 걷기 바운스·숨쉬기 진폭도 캐릭터 크기에 비례
      this.drawActorShadow(ctx, x, y, s, false);
      if (n.idle > 0) {
        drawCharSprite(ctx, set.front, x, y, s, false, Math.sin(this.time * 2.1 + n.x * 0.01) * 0.7 * bob);
      } else {
        drawCharSprite(ctx, set.walk[walkFrameIndex(n.phase, set.walk.length)], x, y, s, n.dir < 0, -Math.abs(Math.sin(n.phase)) * 1.5 * bob);
      }
      this.dc();
    }
    // 플레이어 — 정면 대기 / 옆면 걷기(왼쪽은 좌우 반전) / 캐비닛 앞 뒷모습
    const ps = this.chars.get('player');
    if (!ps) return;
    const a = this.avatar;
    const px = a.x - this.scrollX, py = this.avatarY + oy;
    // 깊이 보정: 바닥(floorLine)에서는 avatarScale, 캐비닛 앞(wallBase+2)으로 다가가면 backScale 로 연속 보간
    const backY = this.wallBase + CHAR_BACK_Y_OFF;
    const depth = clamp((this.floorLine - this.avatarY) / Math.max(1, this.floorLine - backY), 0, 1);
    const pScale = scale + (this.backScale - scale) * depth;
    const bob = pScale / 2.2;
    this.drawActorShadow(ctx, px, py, pScale, true);
    let sprite: 'front' | 'walk' | 'back' = 'front';
    if (ps.back && this.isPlayerBack()) {
      sprite = 'back';
      drawCharSprite(ctx, ps.back, px, py, pScale, false, 0);
    } else if (a.walking) {
      sprite = 'walk';
      drawCharSprite(ctx, ps.walk[walkFrameIndex(a.phase, ps.walk.length)], px, py, pScale, a.dirX < 0, -Math.abs(Math.sin(a.phase)) * 1.6 * bob);
    } else {
      drawCharSprite(ctx, ps.front, px, py, pScale, false, Math.sin(this.time * 2.1 + a.x * 0.01) * 0.7 * bob);
    }
    this.playerSprite = sprite;
    // 내 아바타 표시 화살표(머리 위) — 화살표는 캐릭터 비율을 따라 조금만 커진다
    const arrowS = clamp(0.9 + pScale * 0.14, 1.0, 1.45);
    ctx.save();
    ctx.translate(px, py - (CHAR_BASE_H + 4) * pScale + Math.sin(this.time * 3.2) * 2.0 * arrowS);
    ctx.scale(arrowS, arrowS);
    ctx.fillStyle = '#FF8A5C';
    ctx.strokeStyle = '#FFF6E9';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, 6);
    ctx.lineTo(-5.4, -3.5);
    ctx.lineTo(5.4, -3.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    this.dc();
  }

  private setGuide() {
    if (!this.hintEl) return;
    this.hintEl.textContent = '좌우로 밀고 오락기를 탭해요 · 위에서 층 이동';
  }
  private guideFade() {
    if (this.guideGone || !this.hintEl) return;
    this.guideGone = true;
    this.hintEl.classList.add('is-gone');
  }

  // ================================================================ debug/state (e2e)
  addPlayLog(slug: string, source: string) {
    this.playLog.push({ slug, source, at: Date.now() });
  }
  scrollBy(dx: number) {
    this.camAnim = null; this.velX = 0;
    this.scrollX = clamp(this.scrollX + dx, 0, this.maxScroll);
  }
  debugSetScroll(x: number) {
    this.camAnim = null; this.velX = 0;
    this.scrollX = clamp(x, 0, this.maxScroll);
    // 아바타가 화면 밖이면 복도 안으로 데려온다
    if (this.avatar.x < this.scrollX + 10 || this.avatar.x > this.scrollX + this.W - 10) {
      this.avatar.x = clamp(this.scrollX + Math.min(this.W * 0.34, 140), 24, this.worldW - 24);
      this.avatar.targetX = null; this.avatar.pending = null; this.avatar.walking = false;
    }
  }
  screenOf(kind: 'game' | 'counter' | 'relay' | 'elevator' | 'cta', key: string): { x: number; y: number; w: number; h: number } | null {
    const list = kind === 'game' ? this.gameRects : this.objRects;
    const r = list.find((q) => q.kind === kind && q.key === key);
    if (!r) return null;
    const rect = this.canvas.getBoundingClientRect();
    return { x: rect.left + (r.x0 + r.x1) / 2, y: rect.top + (r.y0 + r.y1) / 2, w: r.x1 - r.x0, h: r.y1 - r.y0 };
  }
  cabinetRect(slug: string): { x: number; y: number; w: number; h: number; screen: { x: number; y: number; w: number; h: number }; top3: boolean; rank: number } | null {
    const b = this.cabBoxes.find((q) => q.slug === slug);
    if (!b) return null;
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: rect.left + b.x0, y: rect.top + b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0,
      screen: { x: rect.left + b.screen.x, y: rect.top + b.screen.y, w: b.screen.w, h: b.screen.h },
      top3: b.top3, rank: b.rank,
    };
  }
  getState() {
    const counts: Record<string, number> = {};
    for (const f of FLOORS) counts[f.id] = f.id === 'lobby' ? 0 : (this.byFloor.get(f.id) || []).length;
    return {
      floor: this.floor.id, floorCode: this.floor.code, floorName: this.floor.name,
      floors: FLOORS.map((f) => ({ id: f.id, code: f.code, name: f.name, count: counts[f.id] })),
      scrollX: Math.round(this.scrollX * 10) / 10,
      maxScroll: Math.round(this.maxScroll * 10) / 10,
      worldW: Math.round(this.worldW * 10) / 10,
      W: this.W, H: this.H, dpr: this.dpr,
      outerW: Math.round(this.outerW * 10) / 10, outerH: Math.round(this.outerH * 10) / 10,
      wallBase: this.wallBase, floorLine: this.floorLine, ceilH: this.ceilH, lift: Math.round(this.lift * 10) / 10,
      avatarScale: Math.round(this.avatarScale * 100) / 100, backScale: Math.round(this.backScale * 100) / 100,
      charPx: Math.round(CHAR_UNIT_H * this.avatarScale), charPct: Math.round((CHAR_UNIT_H * this.avatarScale / this.outerH) * 1000) / 10,
      backPx: Math.round(CHAR_UNIT_H * this.backScale), backPct: Math.round((CHAR_UNIT_H * this.backScale / this.outerH) * 1000) / 10,
      placed: this.placed.length,
      cabinetsInFloor: this.layout.cabinets.length,
      itemsInFloor: this.layout.items.length,
      renderedCabinets: this.renderedCabinets,
      visibleCabinets: this.cabBoxes.length,
      fps: this.fps, frameMs: this.frameMs, drawCalls: this.lastDrawCalls,
      avatar: { x: Math.round(this.avatar.x * 10) / 10, y: Math.round(this.avatarY * 10) / 10, walking: this.avatar.walking, targetX: this.avatar.targetX == null ? null : Math.round(this.avatar.targetX * 10) / 10, sprite: this.playerSprite, back: this.playerSprite === 'back' },
      chars: { sets: Object.keys(CHAR_SETS).length, loaded: this.chars.size, images: this.charImageCount, npcSets: this.npcs.map((n) => n.set) },
      activeSlug: this.activeSlug, pendingSlug: this.pendingSlug,
      prox: this.prox.state(),
      posters: this.posterStream.stats() as PosterStats,
      stress: this.stress,
      reducedMotion: this.reducedMotion,
      top3: this.top3.map((t) => t.game.slug),
      hitRects: {
        game: this.gameRects.length,
        counter: this.objRects.some((r) => r.kind === 'counter') ? 1 : 0,
        relay: this.objRects.some((r) => r.kind === 'relay') ? 1 : 0,
        elevator: this.objRects.some((r) => r.kind === 'elevator') ? 1 : 0,
        cta: this.objRects.some((r) => r.kind === 'cta') ? 1 : 0,
      },
      cabBoxes: this.cabBoxes.map((b) => ({ slug: b.slug, x0: Math.round(b.x0), y0: Math.round(b.y0), x1: Math.round(b.x1), y1: Math.round(b.y1), top3: b.top3, rank: b.rank, screen: { x: Math.round(b.screen.x), y: Math.round(b.screen.y), w: Math.round(b.screen.w), h: Math.round(b.screen.h) } })),
      archBoxes: this.archBoxes.map((a) => ({ text: a.text, x: Math.round(a.x), y: Math.round(a.y), w: Math.round(a.w), h: Math.round(a.h) })),
    };
  }
}
