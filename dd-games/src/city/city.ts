// DD 게임즈 v2.0 — 방사형 동심원 한옥 게임 도시 캔버스 엔진
// 자유 줌(핀치·휠·드래그·버튼·더블탭·키보드) + 3단계 시맨틱 LOD + 푯말/입주 대기 + 근접 카드 + 미니맵
import { Game } from '../types';
import { aiLabel } from '../constants';
import { drawAvatar, AVATAR_STYLES } from '../avatar';
import {
  CITY, FONT_STACK, SECTORS, SPRITES, SIGNPOST, SectorId, SectorDef, sectorOfAngle,
} from './constants';
import { PlacedGame, VacantLot, polarToWorld, ringRadius, worldToPolar } from './polar';
import { Lod, nextLodByZoom } from './lod';
import { FrameSet, buildFrames } from './frames';
import { ProximityCard, ProxGameView } from './proxcard';

export interface CityCallbacks {
  onProxPlay(slug: string): void;
  onProxMore(slug: string): void;
  onVacant(sector: SectorId): void;
  onRelay(): void;
  onLodChange(lod: Lod): void;
  onReady(): void;
}

export interface CityInitData {
  placed: PlacedGame[];
  vacant: VacantLot[];
  nowMs: number;
  demo: boolean;
  stress: number;
}

interface HitRect { kind: 'game' | 'vacant' | 'relay' | 'label'; key: string; x0: number; y0: number; x1: number; y1: number; }
interface PosterEntry { img: HTMLImageElement; requested: boolean; done: boolean; }
interface Npc { theta: number; dir: number; speed: number; ring: number; style: number; phase: number; center: number; }
interface Petal { x: number; y: number; vx: number; vy: number; r: number; rot: number; vr: number; a: number; }

const FRAME_MIN_PX = 24;   // LOD1 푯말 최소 화면 폭(px)
const FRAME_DENSE_PX = 16; // 밀집 시
const FOCUS_SCALE = 0.42;  // 근접·선택 푯말 강조 배율
const AVATAR_WU = 26;      // 아바타 월드 키(wu)
const BACKDROP_EXT = 980;  // city-backdrop.webp 가 덮는 월드 반폭(wu)

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed: ' + src));
    img.src = src;
  });
}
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
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}
function pill(ctx: CanvasRenderingContext2D, text: string, rightX: number, y: number, bg: string, fg: string, size: number): number {
  ctx.font = `900 ${size}px ${FONT_STACK}`;
  const tw = ctx.measureText(text).width;
  const w = tw + 10, h = size + 6;
  const x = rightX - w;
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = fg;
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
  return w;
}
function drawCrown(ctx: CanvasRenderingContext2D, cx: number, cy: number, scale: number, time: number, reduced: boolean) {
  const bob = reduced ? 0 : Math.sin(time * 2.4 + cx * 0.05) * 1.2;
  ctx.save();
  ctx.translate(cx, cy + bob);
  ctx.scale(scale, scale);
  ctx.shadowColor = 'rgba(120,70,0,0.45)';
  ctx.shadowBlur = 5; ctx.shadowOffsetY = 1.5;
  ctx.fillStyle = '#FFC93C';
  ctx.beginPath();
  ctx.moveTo(-9, 4);
  ctx.lineTo(-10.5, -5);
  ctx.lineTo(-4.5, -1);
  ctx.lineTo(0, -8);
  ctx.lineTo(4.5, -1);
  ctx.lineTo(10.5, -5);
  ctx.lineTo(9, 4);
  ctx.closePath();
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = '#A86A12';
  ctx.stroke();
  ctx.fillStyle = '#FFF3C4';
  ctx.beginPath(); ctx.arc(-10.5, -5, 1.5, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(0, -8, 1.6, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(10.5, -5, 1.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#E4574D';
  ctx.beginPath(); ctx.arc(0, 0.8, 1.5, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

export class City {
  private canvas: HTMLCanvasElement;
  private wrap: HTMLElement;
  private ctx: CanvasRenderingContext2D;
  private minimap: HTMLCanvasElement;
  private mmCtx: CanvasRenderingContext2D;
  private cb: CityCallbacks;
  private hintEl: HTMLElement | null;
  private lodChips: HTMLButtonElement[] = [];
  private sectorChips: HTMLButtonElement[] = [];
  private prox: ProximityCard;

  private W = 390; private H = 780; private dpr = 2;
  private cam = { x: 0, y: 0, z: 0.9 };
  private zMin = 0.27;
  private camAnim: { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; t0: number; dur: number } | null = null;
  private lastFreeView: { x: number; y: number; z: number } | null = null;

  private placed: PlacedGame[] = [];
  private vacant: VacantLot[] = [];
  private nowMs = Date.now();
  private demo = true;
  private stress = 0;
  private hotTop: PlacedGame | null = null;
  private sectorCount = new Map<string, number>();
  private vacantTotal = 0;

  private backdrop: HTMLImageElement | null = null;
  private pavilionImg: HTMLImageElement | null = null;
  private frames: FrameSet | null = null;
  private posters = new Map<string, PosterEntry>();
  private heat: HTMLCanvasElement | null = null;

  private lod: Lod = 0;
  private lodCandidate: Lod = 0;
  private lodSince = 0;
  private effLod: Lod = 0;
  private visibleGames: PlacedGame[] = [];
  private visibleVacant: VacantLot[] = [];

  private avatar = {
    x: 90, y: 30, dirX: 0.3, dirY: 0.95, walking: false, phase: 0,
    path: [] as { x: number; y: number }[],
    pending: null as null | { kind: 'game' | 'vacant' | 'relay'; key: string },
  };
  private followCam = true;
  private camOffsetY = 0;
  private keys = new Set<string>();
  private npcs: Npc[] = [];
  private petals: Petal[] = [];

  // 근접(Proximity)
  private activeSlug = '';
  private proxCandidate = '';
  private proxCandidateSince = 0;
  private suppressed = '';
  private focusAmt = new Map<string, number>();

  // 포인터
  private pointers = new Map<number, { x: number; y: number }>();
  private mode: 'idle' | 'pan' | 'pinch' = 'idle';
  private panStart = { x: 0, y: 0, camX: 0, camY: 0, t: 0 };
  private panMoved = false;
  private panVel = { x: 0, y: 0 }; // world wu/s
  private lastMove = { x: 0, y: 0, t: 0 };
  private pinchStart = { dist: 0, z: 1, fx: 0, fy: 0 };
  private lastTap = { t: 0, x: 0, y: 0 };

  private hitRects: HitRect[] = [];
  private gameRects: HitRect[] = [];
  private vacantRects: HitRect[] = [];
  private labelRects: HitRect[] = [];
  private relayRect: HitRect | null = null;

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
  private guideGone = false;
  playLog: { slug: string; source: string; at: number }[] = [];

  private mmDown = false;
  private mmMoved = false;
  private mmStart = { x: 0, y: 0 };

  constructor(canvas: HTMLCanvasElement, wrap: HTMLElement, minimap: HTMLCanvasElement, proxEl: HTMLElement, cb: CityCallbacks) {
    this.canvas = canvas;
    this.wrap = wrap;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.minimap = minimap;
    this.mmCtx = minimap.getContext('2d')!;
    this.cb = cb;
    this.hintEl = document.getElementById('guideHint');
    this.prox = new ProximityCard(proxEl);
    this.prox.bind({
      onPlay: (slug) => this.cb.onProxPlay(slug),
      onMore: (slug) => this.cb.onProxMore(slug),
      onClose: (slug) => this.closeProx(slug),
    });
    try { this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { /* noop */ }
  }

  async init(data: CityInitData): Promise<void> {
    this.placed = data.placed;
    this.vacant = data.vacant;
    this.nowMs = data.nowMs;
    this.demo = data.demo;
    this.stress = data.stress;
    this.hotTop = [...this.placed].sort((a, b) => a.hotRank - b.hotRank)[0] ?? null;
    for (const p of this.placed) this.sectorCount.set(p.sector.id, (this.sectorCount.get(p.sector.id) || 0) + 1);
    this.vacantTotal = this.vacant.length;

    // 이미지 로드 (전부 로컬 — 외부 요청 0)
    const [backdrop, pavilion, frameImg] = await Promise.all([
      loadImage(SPRITES.backdrop),
      loadImage(SPRITES.pavilion),
      loadImage(SIGNPOST.src),
    ]);
    this.backdrop = backdrop;
    this.pavilionImg = pavilion;
    this.frames = buildFrames(frameImg);
    this.buildHeat();
    this.buildNpcs();
    this.buildPetals();

    // 초기 카메라·아바타
    this.measure();
    const spawn = this.hotTop ? this.stopPoint(this.hotTop) : { x: 0, y: 60 };
    this.avatar.x = spawn.x; this.avatar.y = spawn.y;
    const mobile = window.innerWidth < 760;
    if (mobile && this.hotTop) {
      this.cam.z = 1.35; this.lod = 2; this.lodCandidate = 2;
      this.cam.x = spawn.x; this.cam.y = spawn.y - 6;
      this.followCam = true;
    } else {
      this.cam.z = this.zMin; this.lod = 0; this.lodCandidate = 0;
      this.cam.x = 0; this.cam.y = 0;
      this.followCam = false;
    }
    this.clampCam();

    this.bindUi();
    this.onLodChips();
    this.setGuide();
    this.running = true;
    this.lastTs = 0;
    this.fpsT0 = performance.now();
    this.raf = requestAnimationFrame((ts) => this.loop(ts));
    await new Promise<void>((res) => requestAnimationFrame(() => requestAnimationFrame(() => res())));
    this.cb.onReady();
  }

  // ================================================================ HUD/hit helpers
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

    document.querySelectorAll<HTMLButtonElement>('#lodChips .lod-chip').forEach((b) => {
      this.lodChips.push(b);
      b.addEventListener('click', () => this.gotoLod(Number(b.dataset.lod) as Lod));
    });
    const sc = document.getElementById('sectorChips');
    if (sc) {
      sc.textContent = '';
      const all = document.createElement('button');
      all.type = 'button'; all.className = 'sector-chip is-all'; all.dataset.sector = 'all';
      all.textContent = '전체';
      all.addEventListener('click', () => this.fitAll());
      sc.appendChild(all);
      this.sectorChips.push(all);
      for (const s of SECTORS) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'sector-chip'; b.dataset.sector = s.id;
        const dot = document.createElement('i'); dot.className = 'sector-dot'; dot.style.background = s.color;
        b.appendChild(dot);
        b.appendChild(document.createTextNode(s.name));
        b.addEventListener('click', () => this.warpSector(s.id));
        sc.appendChild(b);
        this.sectorChips.push(b);
      }
    }
    document.getElementById('zoomIn')?.addEventListener('click', () => this.zoomBy(1.3, this.W / 2, this.H / 2));
    document.getElementById('zoomOut')?.addEventListener('click', () => this.zoomBy(1 / 1.3, this.W / 2, this.H / 2));
    document.getElementById('zoomFit')?.addEventListener('click', () => this.toggleFit());

    this.minimap.addEventListener('pointerdown', this.onMinimapDown);
    this.minimap.addEventListener('pointermove', this.onMinimapMove);
    this.minimap.addEventListener('pointerup', this.onMinimapUp);
    this.minimap.addEventListener('pointercancel', () => { this.mmDown = false; });
  }

  private onResize = () => { this.measure(); };
  refreshSize() { this.measure(); }
  setActive(v: boolean) { this.active = v; if (v) this.measure(); }

  private measure() {
    const w = this.wrap.clientWidth || window.innerWidth;
    const h = this.wrap.clientHeight || (window.innerHeight - 52);
    this.W = Math.max(200, w); this.H = Math.max(200, h);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    this.canvas.style.width = this.W + 'px';
    this.canvas.style.height = this.H + 'px';
    const zFit = Math.min(this.W / (2 * CITY.R_CITY), this.H / (2 * CITY.R_CITY)) * 0.97;
    this.zMin = Math.max(CITY.Z_MIN_ABS, zFit);
    if (this.cam.z < this.zMin) this.cam.z = this.zMin;
    if (this.camAnim) this.camAnim.z1 = Math.max(this.camAnim.z1, this.zMin);
    this.clampCam();
    const ms = this.minimap.clientWidth || 104;
    this.minimap.width = Math.round(ms * this.dpr);
    this.minimap.height = Math.round(ms * this.dpr);
  }

  // ================================================================ camera
  private clampCam() {
    const hw = this.W / (2 * this.cam.z), hh = this.H / (2 * this.cam.z);
    const mx = Math.max(0, CITY.R_CITY - hw + 6);
    const my = Math.max(0, CITY.R_CITY - hh + 6);
    this.cam.x = clamp(this.cam.x, -mx, mx);
    this.cam.y = clamp(this.cam.y, -my, my);
  }
  private w2s(wx: number, wy: number): { x: number; y: number } {
    return { x: (wx - this.cam.x) * this.cam.z + this.W / 2, y: (wy - this.cam.y) * this.cam.z + this.H / 2 };
  }
  private s2w(sx: number, sy: number): { x: number; y: number } {
    return { x: (sx - this.W / 2) / this.cam.z + this.cam.x, y: (sy - this.H / 2) / this.cam.z + this.cam.y };
  }
  private markFreeView() {
    if (this.cam.z > this.zMin * 1.03) {
      // 애니메이션 중이면 목표 지점을 기억
      const a = this.camAnim;
      this.lastFreeView = a ? { x: a.x1, y: a.y1, z: a.z1 } : { x: this.cam.x, y: this.cam.y, z: this.cam.z };
    }
  }
  private flyTo(x: number, y: number, z: number, dur = 260) {
    const z1 = clamp(z, this.zMin, CITY.Z_MAX);
    this.camAnim = { x0: this.cam.x, y0: this.cam.y, z0: this.cam.z, x1: x, y1: y, z1, t0: performance.now(), dur };
  }
  zoomBy(factor: number, sx: number, sy: number) {
    this.markFreeView();
    this.followCam = false;
    const fw = this.s2w(sx, sy);
    const z1 = clamp(this.cam.z * factor, this.zMin, CITY.Z_MAX);
    const x1 = fw.x - (sx - this.W / 2) / z1;
    const y1 = fw.y - (sy - this.H / 2) / z1;
    this.flyTo(x1, y1, z1, 180);
  }
  fitAll(dur = 280) {
    this.markFreeView();
    this.flyTo(0, 0, this.zMin, dur);
    this.followCam = false;
    this.highlightSectorChip('all');
  }
  toggleFit() {
    const atFit = this.cam.z <= this.zMin * 1.02;
    if (atFit && this.lastFreeView) {
      const v = this.lastFreeView;
      this.flyTo(v.x, v.y, v.z, 260);
    } else {
      this.fitAll();
    }
  }
  /** 하단 LOD 칩: 전체 → z_min / 거리 → 1.0 / 근접 → 1.6 */
  gotoLod(lod: Lod) {
    if (lod === 0) { this.fitAll(); return; }
    const p = this.activeSlug ? this.bySlug(this.activeSlug) : null;
    const anchor = p ?? this.hotTop;
    if (lod === 1) {
      const sec = anchor ? anchor.sector : SECTORS[0];
      this.markFreeView();
      const t = polarToWorld(104, sec.center);
      this.flyTo(t.x, t.y, CITY.LOD1_Z, 300);
      this.followCam = false;
      this.highlightSectorChip(sec.id);
      return;
    }
    this.markFreeView();
    if (anchor) {
      const sp = this.stopPoint(anchor);
      this.avatar.x = sp.x; this.avatar.y = sp.y; this.avatar.path = [];
      this.flyTo(sp.x, sp.y, CITY.LOD2_Z, 300);
      this.followCam = true;
    }
  }
  warpSector(id: string, zOverride?: number) {
    const sec = SECTORS.find((s) => s.id === id);
    if (!sec) return;
    this.markFreeView();
    const t = polarToWorld(110, sec.center);
    const z = clamp(zOverride ?? (this.cam.z >= CITY.LOD12_UP ? this.cam.z : CITY.LOD1_Z), this.zMin, CITY.Z_MAX);
    this.flyTo(t.x, t.y, z, 320);
    this.followCam = false;
    this.highlightSectorChip(id);
  }
  private highlightSectorChip(id: string) {
    for (const b of this.sectorChips) b.classList.toggle('is-on', b.dataset.sector === id);
  }
  /** 딥링크 · 목록 미러: 해당 게임 푯말 앞으로 즉시 이동 + 카드 오픈 */
  focusGame(slug: string, z = CITY.LOD2_Z) {
    const p = this.bySlug(slug);
    if (!p) return;
    const sp = this.stopPoint(p);
    this.avatar.x = sp.x; this.avatar.y = sp.y; this.avatar.path = []; this.avatar.walking = false; this.avatar.pending = null;
    this.avatar.dirX = Math.sin(p.theta * Math.PI / 180); this.avatar.dirY = -Math.cos(p.theta * Math.PI / 180);
    this.camAnim = null;
    this.cam.x = sp.x; this.cam.y = sp.y; this.cam.z = clamp(z, this.zMin, CITY.Z_MAX);
    this.clampCam();
    this.followCam = true;
    this.suppressed = '';
    this.proxCandidate = p.game.slug;
    this.proxCandidateSince = performance.now() - 500;
  }
  private bySlug(slug: string): PlacedGame | null {
    return this.placed.find((p) => p.game.slug === slug) ?? null;
  }
  private stopPoint(p: PlacedGame): { x: number; y: number } {
    return polarToWorld(p.r + 21, p.theta);
  }
  /** 모바일에서 근접 카드가 떠 있을 때 아바타·푯말이 카드 위쪽에 보이도록 카메라를 아래로 비킨다(wu) */
  private followOffsetY(): number {
    const cardUp = this.prox.visible && this.W < 760;
    const tgt = cardUp ? Math.min(105, this.H * 0.135) : 0;
    this.camOffsetY += (tgt - this.camOffsetY) * 0.12;
    return this.camOffsetY / this.cam.z;
  }

  // ================================================================ LOD
  private updateLod(now: number) {
    const cand = nextLodByZoom(this.lod, this.cam.z);
    if (cand === this.lod) { this.lodCandidate = cand; return; }
    if (cand !== this.lodCandidate) { this.lodCandidate = cand; this.lodSince = now; return; }
    if (now - this.lodSince >= CITY.LOD_DEBOUNCE_MS) {
      this.lod = cand;
      this.setGuide();
    }
  }
  private setGuide() {
    if (!this.hintEl) return;
    const lod = this.effLod;
    this.hintEl.textContent = lod === 0
      ? '핀치·휠로 확대 · 지판을 눌러 입장'
      : lod === 1
        ? '푯말을 누르면 아바타가 다가가요'
        : '푯말에 가까이 가면 미리보기 카드가 떠요';
  }
  private onLodChips() {
    for (const b of this.lodChips) {
      const n = Number(b.dataset.lod);
      b.classList.toggle('is-on', n === this.effLod);
      b.setAttribute('aria-selected', n === this.effLod ? 'true' : 'false');
    }
  }

  // ================================================================ pointer input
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
    this.panVel = { x: 0, y: 0 };
    if (this.pointers.size === 1) {
      this.mode = 'pan';
      this.panStart = { x: p.x, y: p.y, camX: this.cam.x, camY: this.cam.y, t: performance.now() };
      this.panMoved = false;
      this.lastMove = { x: p.x, y: p.y, t: performance.now() };
    } else if (this.pointers.size === 2) {
      this.mode = 'pinch';
      const pts = [...this.pointers.values()];
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const fw = this.s2w(mid.x, mid.y);
      this.pinchStart = { dist: Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)), z: this.cam.z, fx: fw.x, fy: fw.y };
      this.followCam = false;
      this.panMoved = true;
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
    const now = performance.now();
    if (this.mode === 'pinch' && this.pointers.size >= 2) {
      const pts = [...this.pointers.values()];
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const dist = Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const z = clamp(this.pinchStart.z * (dist / this.pinchStart.dist), this.zMin, CITY.Z_MAX);
      this.cam.z = z;
      this.cam.x = this.pinchStart.fx - (mid.x - this.W / 2) / z;
      this.cam.y = this.pinchStart.fy - (mid.y - this.H / 2) / z;
      this.clampCam();
      return;
    }
    if (this.mode === 'pan') {
      const dx = p.x - this.panStart.x, dy = p.y - this.panStart.y;
      if (!this.panMoved && Math.hypot(dx, dy) > 8) { this.panMoved = true; this.followCam = false; }
      if (this.panMoved) {
        const nx = this.panStart.camX - dx / this.cam.z;
        const ny = this.panStart.camY - dy / this.cam.z;
        const dt = Math.max(0.004, (now - this.lastMove.t) / 1000);
        this.panVel = { x: this.panVel.x * 0.5 + ((nx - this.cam.x) / dt) * 0.5, y: this.panVel.y * 0.5 + ((ny - this.cam.y) / dt) * 0.5 };
        this.cam.x = nx; this.cam.y = ny;
        this.clampCam();
        this.lastMove = { x: p.x, y: p.y, t: now };
        this.markFreeView();
      }
    }
  };
  private onPointerUp = (e: PointerEvent) => {
    const p = this.localXY(e);
    const wasMode = this.mode;
    this.pointers.delete(e.pointerId);
    try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* noop */ }
    if (this.pointers.size === 1) {
      const rem = [...this.pointers.values()][0];
      this.mode = 'pan';
      this.panStart = { x: rem.x, y: rem.y, camX: this.cam.x, camY: this.cam.y, t: performance.now() };
      this.panMoved = true;
      this.panVel = { x: 0, y: 0 };
      return;
    }
    if (this.pointers.size === 0) {
      this.mode = 'idle';
      if (wasMode === 'pan' && !this.panMoved) {
        this.handleTapCandidate(p.x, p.y);
      } else if (wasMode === 'pan' && this.panMoved && !this.reducedMotion) {
        if (performance.now() - this.lastMove.t > 90) this.panVel = { x: 0, y: 0 };
        const sp = Math.hypot(this.panVel.x, this.panVel.y);
        if (sp > 900) { this.panVel.x *= 900 / sp; this.panVel.y *= 900 / sp; }
      } else {
        this.panVel = { x: 0, y: 0 };
      }
    }
  };
  private handleTapCandidate(x: number, y: number) {
    const now = performance.now();
    const isDouble = now - this.lastTap.t < 320 && Math.hypot(x - this.lastTap.x, y - this.lastTap.y) < 32;
    if (isDouble) {
      this.lastTap = { t: 0, x: 0, y: 0 };
      this.avatar.path = []; this.avatar.pending = null;
      if (this.cam.z < 1.2) {
        const w = this.s2w(x, y);
        this.markFreeView();
        this.followCam = false;
        this.flyTo(w.x, w.y, CITY.LOD2_Z, 220);
      } else {
        this.markFreeView();
        this.followCam = false;
        this.flyTo(this.cam.x, this.cam.y, clamp(1.05, this.zMin, CITY.Z_MAX), 220);
      }
      return;
    }
    this.lastTap = { t: now, x, y };
    this.tapAt(x, y);
  }
  private tapAt(x: number, y: number) {
    this.guideFade();
    const hit = this.hitTest(x, y);
    if (!hit) {
      if (this.effLod >= 1) {
        const w = this.s2w(x, y);
        const pol = worldToPolar(w.x, w.y);
        if (pol.r < CITY.R_CITY - 8) this.walkTo(w.x, w.y, null);
      }
      return;
    }
    if (hit.kind === 'label') { this.warpSector(hit.key); return; }
    if (hit.kind === 'game') {
      const p = this.bySlug(hit.key);
      if (!p) return;
      const sp = this.stopPoint(p);
      this.walkTo(sp.x, sp.y, { kind: 'game', key: hit.key });
      // 푯말 탭 → 그 푯말로 카메라가 확대(LOD2 근접뷰)하며 따라간다
      this.markFreeView();
      this.flyTo(sp.x, sp.y, Math.max(this.cam.z, CITY.LOD2_Z), 420);
    } else if (hit.kind === 'vacant') {
      const v = this.vacant.find((q) => this.vacantKey(q) === hit.key);
      if (!v) return;
      const sp = polarToWorld(v.r + 21, v.theta);
      this.walkTo(sp.x, sp.y, { kind: 'vacant', key: hit.key });
    } else if (hit.kind === 'relay') {
      const pol = worldToPolar(this.avatar.x, this.avatar.y);
      const sp = polarToWorld(52, pol.theta);
      this.walkTo(sp.x, sp.y, { kind: 'relay', key: 'relay' });
    }
  }
  private vacantKey(v: VacantLot): string { return `${v.sector.id}-${v.ring}-${v.slotIndex}`; }
  private hitTest(x: number, y: number): HitRect | null {
    for (let i = this.hitRects.length - 1; i >= 0; i--) {
      const r = this.hitRects[i];
      if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) return r;
    }
    return null;
  }
  private onWheel = (e: WheelEvent) => {
    if (e.ctrlKey) return;
    e.preventDefault();
    const p = this.localXY(e);
    this.markFreeView();
    const factor = Math.exp(-e.deltaY * 0.0015);
    const fw = this.s2w(p.x, p.y);
    const z1 = clamp(this.cam.z * factor, this.zMin, CITY.Z_MAX);
    this.camAnim = null;
    this.cam.z = z1;
    this.cam.x = fw.x - (p.x - this.W / 2) / z1;
    this.cam.y = fw.y - (p.y - this.H / 2) / z1;
    this.clampCam();
    this.followCam = false;
  };
  private onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const k = e.key.toLowerCase();
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd'].includes(k)) {
      if (document.body.dataset.view !== 'plaza') return;
      this.keys.add(k);
      e.preventDefault();
      return;
    }
    if (document.body.dataset.view !== 'plaza') return;
    if (k === '+' || k === '=') { this.zoomBy(1.25, this.W / 2, this.H / 2); e.preventDefault(); }
    else if (k === '-' || k === '_') { this.zoomBy(0.8, this.W / 2, this.H / 2); e.preventDefault(); }
    else if (k === '0') { this.fitAll(); e.preventDefault(); }
  };
  private onKeyUp = (e: KeyboardEvent) => { this.keys.delete(e.key.toLowerCase()); };

  // ================================================================ minimap input
  private mmPoint(e: PointerEvent) {
    const r = this.minimap.getBoundingClientRect();
    const s = r.width || 104;
    const ux = (e.clientX - r.left) / s, uy = (e.clientY - r.top) / s;
    return { x: (ux - 0.5) * (CITY.R_CITY / 0.44), y: (uy - 0.5) * (CITY.R_CITY / 0.44) };
  }
  private onMinimapDown = (e: PointerEvent) => {
    e.preventDefault();
    try { this.minimap.setPointerCapture(e.pointerId); } catch { /* noop */ }
    this.mmDown = true; this.mmMoved = false;
    const p = this.mmPoint(e); this.mmStart = { x: p.x, y: p.y };
  };
  private onMinimapMove = (e: PointerEvent) => {
    if (!this.mmDown) return;
    const p = this.mmPoint(e);
    if (Math.hypot(p.x - this.mmStart.x, p.y - this.mmStart.y) > 34) this.mmMoved = true;
    if (this.mmMoved) {
      this.camAnim = null;
      this.cam.x = p.x; this.cam.y = p.y;
      this.clampCam();
      this.followCam = false;
      this.markFreeView();
    }
  };
  private onMinimapUp = (e: PointerEvent) => {
    if (!this.mmDown) return;
    this.mmDown = false;
    if (this.mmMoved) return;
    const p = this.mmPoint(e);
    const pol = worldToPolar(p.x, p.y);
    if (pol.r < 62) {
      this.markFreeView();
      this.followCam = false;
      this.flyTo(0, 0, Math.max(CITY.LOD1_Z, Math.min(this.cam.z, CITY.LOD2_Z)), 300);
      this.highlightSectorChip('all');
    } else {
      this.warpSector(sectorOfAngle(pol.theta).id);
    }
  };

  // ================================================================ avatar & walking
  private walkTo(x: number, y: number, pending: { kind: 'game' | 'vacant' | 'relay'; key: string } | null) {
    const from = { x: this.avatar.x, y: this.avatar.y };
    const dist = Math.hypot(x - from.x, y - from.y);
    this.avatar.path = [];
    if (dist <= 320) {
      this.avatar.path.push({ x, y });
    } else {
      const a = worldToPolar(from.x, from.y);
      const b = worldToPolar(x, y);
      const rArc = Math.max(CITY.R_CORE + 20, Math.min(a.r, b.r));
      const dTheta = ((b.theta - a.theta + 540) % 360) - 180;
      const steps = Math.max(2, Math.ceil(Math.abs(dTheta) / 18));
      for (let i = 1; i <= steps; i++) {
        this.avatar.path.push(polarToWorld(rArc, a.theta + dTheta * (i / steps)));
      }
      this.avatar.path.push(polarToWorld(b.r, b.theta));
      this.avatar.path.push({ x, y });
    }
    this.avatar.pending = pending;
    this.avatar.walking = true;
    this.followCam = true;
    if (pending && pending.kind === 'game' && this.activeSlug && this.activeSlug !== pending.key) this.clearActive();
  }
  private updateAvatar(dt: number) {
    const a = this.avatar;
    let kx = 0, ky = 0;
    if (this.keys.size) {
      if (this.keys.has('arrowleft') || this.keys.has('a')) kx -= 1;
      if (this.keys.has('arrowright') || this.keys.has('d')) kx += 1;
      if (this.keys.has('arrowup') || this.keys.has('w')) ky -= 1;
      if (this.keys.has('arrowdown') || this.keys.has('s')) ky += 1;
    }
    if (kx || ky) {
      const len = Math.hypot(kx, ky) || 1;
      let nx = a.x + (kx / len) * CITY.AVATAR_SPEED * dt, ny = a.y + (ky / len) * CITY.AVATAR_SPEED * dt;
      const pol = worldToPolar(nx, ny);
      if (pol.r > CITY.R_CITY - 12) {
        nx = Math.sin(pol.theta * Math.PI / 180) * (CITY.R_CITY - 12);
        ny = -Math.cos(pol.theta * Math.PI / 180) * (CITY.R_CITY - 12);
      }
      a.x = nx; a.y = ny;
      a.dirX = kx / len; a.dirY = ky / len;
      a.walking = true;
      a.phase += dt * 11;
      a.path = []; a.pending = null;
      this.followCam = true;
      this.guideFade();
      return;
    }
    if (a.path.length) {
      const tgt = a.path[0];
      const dx = tgt.x - a.x, dy = tgt.y - a.y;
      const d = Math.hypot(dx, dy) || 0.0001;
      const step = CITY.AVATAR_SPEED * dt;
      if (d <= step) {
        a.x = tgt.x; a.y = tgt.y;
        a.path.shift();
        if (!a.path.length) {
          a.walking = false;
          const pend = a.pending; a.pending = null;
          if (pend) this.onArrive(pend);
        }
      } else {
        a.x += dx / d * step; a.y += dy / d * step;
        a.dirX = dx / d; a.dirY = dy / d;
        a.walking = true;
        a.phase += dt * 11;
      }
    } else {
      a.walking = false;
    }
  }
  private onArrive(pend: { kind: 'game' | 'vacant' | 'relay'; key: string }) {
    if (pend.kind === 'vacant') {
      const v = this.vacant.find((q) => this.vacantKey(q) === pend.key);
      if (v) this.cb.onVacant(v.sector.id as SectorId);
    } else if (pend.kind === 'relay') {
      this.cb.onRelay();
    } else if (pend.kind === 'game') {
      this.proxCandidate = pend.key;
      this.proxCandidateSince = performance.now() - CITY.R_IN_HOLD_MS - 1;
      this.suppressed = '';
    }
  }
  private buildNpcs() {
    this.npcs = [];
    let i = 0;
    for (const sec of SECTORS) {
      for (let j = 0; j < 2; j++) {
        this.npcs.push({
          theta: sec.center + (j === 0 ? -12 : 11),
          dir: j === 0 ? 1 : -1,
          speed: 3.0 + (i % 3) * 0.9,
          ring: j === 0 ? 1 : 3,
          style: (i * 3 + 1) % AVATAR_STYLES.length,
          phase: i * 1.7,
          center: sec.center,
        });
        i++;
      }
    }
  }
  private buildPetals() {
    this.petals = [];
    for (let i = 0; i < 16; i++) {
      this.petals.push({
        x: Math.random(), y: Math.random(),
        vx: 6 + Math.random() * 16, vy: 14 + Math.random() * 20,
        r: 2.4 + Math.random() * 2.2, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 2.4,
        a: 0.35 + Math.random() * 0.45,
      });
    }
  }
  private updateNpcs(dt: number) {
    for (const n of this.npcs) {
      n.theta += n.dir * n.speed * dt;
      if (n.theta > n.center + 26) { n.theta = n.center + 26; n.dir = -1; }
      if (n.theta < n.center - 26) { n.theta = n.center - 26; n.dir = 1; }
      n.phase += dt * 9;
    }
  }

  // ================================================================ proximity
  private clearActive() {
    if (this.activeSlug) {
      this.activeSlug = '';
      this.prox.hide();
    }
  }
  private closeProx(slug: string) {
    this.suppressed = slug;
    this.activeSlug = '';
    this.prox.hide();
  }
  private updateProximity(now: number) {
    const a = this.avatar;
    let best: PlacedGame | null = null;
    let bestD = Infinity;
    if (this.lod >= 1) {
      for (const p of this.placed) {
        const d = Math.hypot(p.x - a.x, p.y - a.y);
        if (d >= bestD) continue;
        // 화면 밖 푯말은 근접 판정에서 제외(섹터 워프·전체보기 뒤 엉뚱한 카드가 뜨지 않게)
        const s = this.w2s(p.x, p.y);
        if (s.x < 0 || s.x > this.W || s.y < 0 || s.y > this.H + 40) continue;
        bestD = d; best = p;
      }
    }
    if (!(best && bestD <= CITY.R_IN)) {
      this.proxCandidate = '';
      if (this.activeSlug && (!best || bestD > CITY.R_OUT)) this.clearActive();
      if (this.suppressed && (!best || bestD > CITY.R_OUT)) this.suppressed = '';
    } else if (best) {
      const slug = best.game.slug;
      if (slug !== this.proxCandidate) { this.proxCandidate = slug; this.proxCandidateSince = now; }
      if (this.suppressed === slug) {
        // 사용자가 닫은 푯말 — 범위를 벗어났다 다시 들어와야 열림
      } else if (now - this.proxCandidateSince >= CITY.R_IN_HOLD_MS && this.activeSlug !== slug) {
        this.activeSlug = slug;
        this.showProx(best);
      }
    }
    if (this.activeSlug) {
      const p = this.bySlug(this.activeSlug);
      if (!p || this.lod < 1 || Math.hypot(p.x - a.x, p.y - a.y) > CITY.R_OUT) this.clearActive();
    }
    // 포커스 강조값 보간
    for (const p of this.placed) {
      const tgt = p.game.slug === this.activeSlug ? 1 : 0;
      const cur = this.focusAmt.get(p.game.slug) || 0;
      if (cur === tgt) continue;
      const nv = cur + (tgt - cur) * 0.22;
      if (Math.abs(nv - tgt) < 0.02) { if (tgt === 0) this.focusAmt.delete(p.game.slug); else this.focusAmt.set(p.game.slug, 1); }
      else this.focusAmt.set(p.game.slug, nv);
    }
  }
  private showProx(p: PlacedGame) {
    const g: Game = p.game;
    const isNew = this.nowMs - new Date(g.live_at).getTime() <= 7 * 86400000;
    let moved = false, movedFrom: number | null = null;
    if (g.moved_at && g.move_from_ring != null) {
      const dt = this.nowMs - new Date(g.moved_at).getTime();
      if (dt >= 0 && dt < 48 * 3600000) { moved = true; movedFrom = g.move_from_ring; }
    }
    const v: ProxGameView = {
      slug: g.slug, title: g.title, tagline: g.tagline,
      rating: g.stats.rating, reviewCount: g.stats.review_count, cover: g.cover,
      sectorName: p.sector.name, sectorColor: p.sector.color, sectorSoft: p.sector.soft, sectorDark: p.sector.dark,
      rankInSector: p.rankInSector, ring: p.ring, isNew, moved, movedFromRing: movedFrom,
      isTopHot: p.hotRank === 1,
      aiText: g.ai_tools.map(aiLabel).join(', '), controls: g.controls, creator: g.creator, plays7d: g.stats.plays_7d,
      clipUrl: g.preview_clip_url || null, posterUrl: g.preview_poster_url || null,
    };
    this.prox.show(v);
  }

  // ================================================================ heat & posters
  private buildHeat() {
    const size = 512;
    const c = document.createElement('canvas'); c.width = size; c.height = size;
    const x = c.getContext('2d')!;
    const pxPerWu = size / (2 * CITY.R_CITY);
    const buckets = new Map<string, { count: number; score: number; sec: SectorDef; ring: number }>();
    for (const p of this.placed) {
      const key = `${p.sector.id}:${p.ring}`;
      const b = buckets.get(key) || { count: 0, score: 0, sec: p.sector, ring: p.ring };
      b.count++; b.score += p.rankScore;
      buckets.set(key, b);
    }
    const maxCount = Math.max(1, ...[...buckets.values()].map((b) => b.count));
    x.globalCompositeOperation = 'lighter';
    for (const b of buckets.values()) {
      const r = ringRadius(b.ring);
      const cx = size / 2 + Math.sin(b.sec.center * Math.PI / 180) * r * pxPerWu;
      const cy = size / 2 - Math.cos(b.sec.center * Math.PI / 180) * r * pxPerWu;
      const inten = Math.log1p(b.count) / Math.log1p(maxCount);
      const rad = Math.max(9, Math.min(44, 9 + b.count * 0.8));
      const g = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
      const col = hexToRgb(b.sec.color);
      g.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${0.38 + 0.42 * inten})`);
      g.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
      x.fillStyle = g;
      x.beginPath(); x.arc(cx, cy, rad, 0, Math.PI * 2); x.fill();
    }
    this.heat = c;
  }
  private poster(slug: string, hi: boolean): HTMLImageElement | null {
    if (this.stress > 0 && slug.startsWith('stress-')) return null;
    const key = `${slug}|${hi ? 'l' : 's'}`;
    let e = this.posters.get(key);
    if (!e) {
      const img = new Image();
      img.decoding = 'async';
      e = { img, requested: false, done: false };
      img.onload = () => { e!.done = true; };
      this.posters.set(key, e);
    }
    if (!e.requested) {
      e.requested = true;
      e.img.src = `assets/city/posters/${slug}-${hi ? 'l' : 's'}.webp`;
    }
    return e.done && e.img.naturalWidth > 0 ? e.img : null;
  }

  // ================================================================ main loop
  private loop(ts: number) {
    if (!this.running) return;
    this.raf = requestAnimationFrame((ts) => this.loop(ts));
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
      const e = easeOut(k);
      this.cam.x = a.x0 + (a.x1 - a.x0) * e;
      this.cam.y = a.y0 + (a.y1 - a.y0) * e;
      this.cam.z = a.z0 + (a.z1 - a.z0) * e;
      this.clampCam();
      if (k >= 1) this.camAnim = null;
    } else if (this.mode === 'idle' && (this.panVel.x || this.panVel.y)) {
      if (!this.reducedMotion) {
        this.cam.x += this.panVel.x * dt;
        this.cam.y += this.panVel.y * dt;
        const decay = Math.exp(-3.8 * dt);
        this.panVel.x *= decay; this.panVel.y *= decay;
        if (Math.hypot(this.panVel.x, this.panVel.y) < 12) { this.panVel.x = 0; this.panVel.y = 0; }
        this.clampCam();
      } else { this.panVel.x = 0; this.panVel.y = 0; }
    }

    this.updateAvatar(dt);
    this.updateNpcs(dt);
    this.updateLod(ts);
    if (this.followCam && !this.camAnim && this.mode === 'idle') {
      const k = 1 - Math.exp(-4.2 * dt);
      const offY = this.followOffsetY();
      this.cam.x += (this.avatar.x - this.cam.x) * k;
      this.cam.y += (this.avatar.y + offY - this.cam.y) * k;
      this.clampCam();
    }
    this.updateProximity(ts);
    this.render();
    this.updateMinimap();
    this.frameMs = Math.round((performance.now() - t0) * 10) / 10;
  }
  private dc() { this.drawCalls++; }

  // ================================================================ render
  private render() {
    const ctx = this.ctx;
    const { W, H, dpr, cam } = this;
    const z = cam.z;
    this.drawCalls = 0;
    this.gameRects = [];
    this.vacantRects = [];
    this.labelRects = [];
    this.relayRect = null;
    this.hitRects = [];
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#DDE9C9';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.dc();

    // ---- 정적 레이어(월드 변환)
    ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * (W / 2 - cam.x * z), dpr * (H / 2 - cam.y * z));
    ctx.imageSmoothingEnabled = true;
    {
      const hw = W / (2 * z) + 60, hh = H / (2 * z) + 60;
      const eg = ctx.createLinearGradient(0, -BACKDROP_EXT, 0, BACKDROP_EXT);
      eg.addColorStop(0, 'rgb(233,242,213)');
      eg.addColorStop(1, 'rgb(212,230,193)');
      ctx.fillStyle = eg;
      ctx.fillRect(cam.x - hw, cam.y - hh, hw * 2, hh * 2);
      this.dc();
    }
    if (this.backdrop) {
      ctx.drawImage(this.backdrop, -BACKDROP_EXT, -BACKDROP_EXT, 2 * BACKDROP_EXT, 2 * BACKDROP_EXT);
      this.dc();
    }

    // 가시 목록
    const pad = 70;
    this.visibleGames = [];
    this.visibleVacant = [];
    for (const p of this.placed) {
      const s = this.w2s(p.x, p.y);
      if (s.x > -pad && s.x < W + pad && s.y > -20 && s.y < H + pad + 90) this.visibleGames.push(p);
    }
    for (const v of this.vacant) {
      const s = this.w2s(v.x, v.y);
      if (s.x > -pad && s.x < W + pad && s.y > -20 && s.y < H + pad + 90) this.visibleVacant.push(v);
    }
    const dense = this.visibleGames.length > CITY.DENSE_LABELS;
    const effLod: Lod = (this.lod >= 1 && this.visibleGames.length > CITY.DENSE_SIGNPOSTS) ? 0 : this.lod;
    if (this.effLod !== effLod) {
      this.effLod = effLod;
      this.onLodChips();
      this.setGuide();
    }

    // LOD0 히트맵 blob
    if (effLod === 0 && this.heat) {
      ctx.save();
      ctx.globalAlpha = 0.92;
      ctx.drawImage(this.heat, -CITY.R_CITY, -CITY.R_CITY, 2 * CITY.R_CITY, 2 * CITY.R_CITY);
      ctx.restore();
      this.dc();
    }
    // LOD1+ 인기 링 강조(내곽 테두리 금/은)
    if (effLod >= 1) {
      for (let k = 1; k <= 8; k++) {
        ctx.beginPath();
        ctx.arc(0, 0, ringRadius(k) - 14, 0, Math.PI * 2);
        ctx.strokeStyle = k <= 3 ? 'rgba(236,184,72,0.42)' : 'rgba(196,204,216,0.3)';
        ctx.lineWidth = k <= 3 ? 1.6 : 1.0;
        ctx.stroke();
        this.dc();
      }
    }

    // ---- 동적 빌보드(화면 좌표계, y 정렬)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    type LItem = { y: number; kind: 'pav' | 'game' | 'vacant' | 'npc' | 'avatar'; p?: PlacedGame; v?: VacantLot; n?: Npc; sx?: number; sy?: number };
    const list: LItem[] = [];
    if (this.pavilionImg) list.push({ y: this.w2s(0, 15).y, kind: 'pav' });
    if (effLod >= 1) {
      for (const p of this.visibleGames) { const s = this.w2s(p.x, p.y); list.push({ y: s.y, kind: 'game', p }); }
      for (const v of this.visibleVacant) { const s = this.w2s(v.x, v.y); list.push({ y: s.y, kind: 'vacant', v }); }
      for (const n of this.npcs) { const pos = polarToWorld(ringRadius(n.ring) + 17, n.theta); const s = this.w2s(pos.x, pos.y); list.push({ y: s.y, kind: 'npc', n, sx: s.x, sy: s.y }); }
      const sa = this.w2s(this.avatar.x, this.avatar.y); list.push({ y: sa.y, kind: 'avatar' });
    }
    list.sort((a, b) => a.y - b.y);
    const minW = dense ? FRAME_DENSE_PX : FRAME_MIN_PX;
    const avatarBoost = Math.max(1, Math.min(1.5, 24 / (AVATAR_WU * z)));
    for (const it of list) {
      if (it.kind === 'pav') this.drawPavilion(ctx);
      else if (it.kind === 'game') this.drawGameSignpost(ctx, it.p!, effLod, minW);
      else if (it.kind === 'vacant') this.drawVacantSignpost(ctx, it.v!, minW);
      else if (it.kind === 'npc') {
        const n = it.n!;
        drawAvatar(ctx, AVATAR_STYLES[n.style], it.sx!, it.sy!, (AVATAR_WU * z / 60) * 0.86 * avatarBoost, Math.cos(n.theta * Math.PI / 180) * n.dir, 0.25, true, n.phase, false, this.time);
        this.dc();
      } else {
        const sa = this.w2s(this.avatar.x, this.avatar.y);
        drawAvatar(ctx, AVATAR_STYLES[0], sa.x, sa.y, (AVATAR_WU * z / 60) * avatarBoost, this.avatar.dirX, this.avatar.dirY, this.avatar.walking, this.avatar.phase, true, this.time);
        this.dc();
      }
    }

    // ---- LOD0 / LOD1+ 화면 오버레이
    if (effLod === 0) {
      // 입주 대기 은은한 윤곽(점선 원)
      ctx.setLineDash([2.2, 2.6]);
      ctx.lineWidth = 1.1;
      for (const v of this.visibleVacant) {
        const s = this.w2s(v.x, v.y);
        ctx.strokeStyle = hexA(v.sector.color, 0.52);
        ctx.beginPath(); ctx.arc(s.x, s.y, 3.4, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.setLineDash([]);
      this.dc();
      this.drawSectorLabels(ctx);
    } else {
      this.drawSignpostLabels(ctx, dense);
    }

    this.hitRects = [
      ...this.labelRects,
      ...(this.relayRect ? [this.relayRect] : []),
      ...this.vacantRects,
      ...this.gameRects,
    ];

    if (effLod === 0) {
      // 아바타 점 + 시야 콘
      const s = this.w2s(this.avatar.x, this.avatar.y);
      const ang = Math.atan2(this.avatar.dirY, this.avatar.dirX);
      ctx.save();
      ctx.translate(s.x, s.y);
      const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 24);
      g.addColorStop(0, 'rgba(255,176,86,0.45)');
      g.addColorStop(1, 'rgba(255,176,86,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 24, ang - 0.5, ang + 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath(); ctx.arc(0, 0, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = '#FF7A52'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#FFF8EC'; ctx.stroke();
      ctx.restore();
      this.dc();
    }

    if (effLod >= 1 && !this.reducedMotion) {
      ctx.save();
      for (const p of this.petals) {
        p.y += p.vy * 0.016; p.x += (p.vx + Math.sin(this.time * 1.3 + p.y * 0.01) * 12) * 0.016;
        p.rot += p.vr * 0.016;
        if (p.y > H + 10) { p.y = -10; p.x = Math.random() * W; }
        if (p.x > W + 10) p.x = -10;
        ctx.save();
        ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = `rgba(250,176,196,${p.a})`;
        ctx.beginPath(); ctx.ellipse(0, 0, p.r, p.r * 0.62, 0, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      ctx.restore();
      this.dc();
    }
    this.lastDrawCalls = this.drawCalls;
  }

  private drawPavilion(ctx: CanvasRenderingContext2D) {
    if (!this.pavilionImg) return;
    const z = this.cam.z;
    const wpx = Math.max(56 * z, 58);
    const ratio = this.pavilionImg.naturalHeight / this.pavilionImg.naturalWidth;
    const hpx = wpx * ratio;
    const s = this.w2s(0, 15);
    ctx.fillStyle = 'rgba(50,35,20,0.22)';
    ctx.beginPath();
    ctx.ellipse(s.x, s.y, wpx * 0.42, wpx * 0.12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(this.pavilionImg, s.x - wpx / 2, s.y - hpx, wpx, hpx);
    this.dc();
    if (z < 1.5) this.relayRect = { kind: 'relay', key: 'relay', x0: s.x - wpx / 2 - 4, y0: s.y - hpx - 2, x1: s.x + wpx / 2 + 4, y1: s.y + 10 };
  }

  private drawGameSignpost(ctx: CanvasRenderingContext2D, p: PlacedGame, effLod: Lod, minW: number) {
    const z = this.cam.z;
    const f = this.focusAmt.get(p.game.slug) || 0;
    const wpx = Math.max(SIGNPOST.worldW * z, minW) * (1 + FOCUS_SCALE * f);
    const hpx = wpx / SIGNPOST.aspect;
    const s = this.w2s(p.x, p.y);
    const left = s.x - wpx / 2, top = s.y - hpx;
    if (f > 0.02) {
      const col = hexToRgb(p.sector.color);
      const gcx = s.x, gcy = s.y - hpx * 0.55, gr = hpx * 0.95;
      const g = ctx.createRadialGradient(gcx, gcy, 0, gcx, gcy, gr);
      g.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${0.36 * f})`);
      g.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(gcx, gcy, gr, 0, Math.PI * 2); ctx.fill();
      this.dc();
    }
    // 그림자
    ctx.fillStyle = 'rgba(60,45,30,0.20)';
    ctx.beginPath();
    ctx.ellipse(s.x, s.y, wpx * 0.44, wpx * 0.13, 0, 0, Math.PI * 2);
    ctx.fill();
    this.dc();
    // 게시판 포스터(프레임 창 뒤)
    const b = SIGNPOST.board;
    const bx = left + b.x * wpx, by = top + b.y * hpx, bw = b.w * wpx, bh = b.h * hpx;
    const img = this.poster(p.game.slug, effLod >= 2);
    if (img) {
      const ia = img.naturalWidth / img.naturalHeight;
      const ta = bw / bh;
      let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
      if (ia > ta) { sw = sh * ta; sx = (img.naturalWidth - sw) / 2; } else { sh = sw / ta; }
      ctx.drawImage(img, sx, sy, sw, sh, bx, by, bw, bh);
    } else {
      ctx.fillStyle = p.sector.soft;
      ctx.fillRect(bx, by, bw, bh);
      if (this.stress > 0) {
        ctx.fillStyle = p.sector.dark;
        ctx.font = `900 ${Math.max(7, bh * 0.42)}px ${FONT_STACK}`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(p.game.title.replace(/^[^가-힣A-Za-z]+/, '').slice(0, 1) || 'G', bx + bw / 2, by + bh / 2);
      }
    }
    this.dc();
    if (this.frames) {
      ctx.drawImage(this.frames.normal[SECTORS.indexOf(p.sector)], left, top, wpx, hpx);
      this.dc();
    }
    this.gameRects.push({ kind: 'game', key: p.game.slug, x0: left - 6, y0: top - 4, x1: left + wpx + 6, y1: s.y + 8 });
  }

  private drawVacantSignpost(ctx: CanvasRenderingContext2D, v: VacantLot, minW: number) {
    const z = this.cam.z;
    const wpx = Math.max(SIGNPOST.worldW * z, minW);
    const hpx = wpx / SIGNPOST.aspect;
    const s = this.w2s(v.x, v.y);
    ctx.fillStyle = 'rgba(60,45,30,0.16)';
    ctx.beginPath();
    ctx.ellipse(s.x, s.y, wpx * 0.42, wpx * 0.12, 0, 0, Math.PI * 2);
    ctx.fill();
    if (this.frames) ctx.drawImage(this.frames.vacant[SECTORS.indexOf(v.sector)], s.x - wpx / 2, s.y - hpx, wpx, hpx);
    this.dc();
    this.vacantRects.push({ kind: 'vacant', key: this.vacantKey(v), x0: s.x - wpx / 2 - 5, y0: s.y - hpx - 3, x1: s.x + wpx / 2 + 5, y1: s.y + 8 });
  }

  private drawSectorLabels(ctx: CanvasRenderingContext2D) {
    for (const sec of SECTORS) {
      const count = this.sectorCount.get(sec.id) || 0;
      const pos = polarToWorld(378, sec.center);
      const s = this.w2s(pos.x, pos.y);
      if (s.x < -80 || s.x > this.W + 80 || s.y < -30 || s.y > this.H + 30) continue;
      const label = count > 0 ? `${sec.name} ${count}` : `${sec.name} · 신작 모집`;
      ctx.font = `800 12.5px ${FONT_STACK}`;
      const tw = ctx.measureText(label).width;
      const pw = tw + 24, ph = 25;
      const x0 = clamp(s.x - pw / 2, 4, this.W - pw - 4);
      const y0 = clamp(s.y - ph / 2, 4, this.H - ph - 4);
      ctx.save();
      ctx.shadowColor = 'rgba(40,30,20,0.28)';
      ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
      ctx.globalAlpha = count > 0 ? 0.95 : 0.74;
      roundRect(ctx, x0, y0, pw, ph, 12.5);
      ctx.fillStyle = sec.color;
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#FFFBF2';
      ctx.beginPath(); ctx.arc(x0 + 10, y0 + ph / 2, 3, 0, Math.PI * 2); ctx.fill();
      ctx.font = `800 12.5px ${FONT_STACK}`;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FFFBF2';
      ctx.fillText(label, x0 + 17, y0 + ph / 2 + 0.5);
      this.dc();
      this.labelRects.push({ kind: 'label', key: sec.id, x0, y0, x1: x0 + pw, y1: y0 + ph });
    }
  }

  private drawSignpostLabels(ctx: CanvasRenderingContext2D, dense: boolean) {
    const placedRects: { x0: number; y0: number; x1: number; y1: number }[] = [];
    const collides = (r: { x0: number; y0: number; x1: number; y1: number }) => {
      for (const q of placedRects) if (!(r.x1 < q.x0 || r.x0 > q.x1 || r.y1 < q.y0 || r.y0 > q.y1)) return true;
      return false;
    };
    const minW = dense ? FRAME_DENSE_PX : FRAME_MIN_PX;
    const order = [...this.visibleGames].sort((a, b) => {
      const pa = a.game.slug === this.activeSlug ? 0 : a.hotRank === 1 ? 1 : a.rankInSector === 1 ? 2 : 3;
      const pb = b.game.slug === this.activeSlug ? 0 : b.hotRank === 1 ? 1 : b.rankInSector === 1 ? 2 : 3;
      if (pa !== pb) return pa - pb;
      return b.rankScore - a.rankScore;
    });
    for (const p of order) {
      const f = this.focusAmt.get(p.game.slug) || 0;
      const wpx = Math.max(SIGNPOST.worldW * this.cam.z, minW) * (1 + FOCUS_SCALE * f);
      const hpx = wpx / SIGNPOST.aspect;
      const s = this.w2s(p.x, p.y);
      const top = s.y - hpx;
      const isTop = p.hotRank === 1;
      const isSec1 = p.hotRank === 1 || p.rankInSector === 1;
      const isNew = this.nowMs - new Date(p.game.live_at).getTime() <= 7 * 86400000;
      const active = p.game.slug === this.activeSlug;

      if (isSec1) {
        drawCrown(ctx, s.x, top - (isTop ? 12 : 9), isTop ? 1 : 0.78, this.time, this.reducedMotion);
        this.dc();
      }
      // 배지 (우상단)
      let bx = s.x + wpx * 0.5 - 2;
      const by = top + 3;
      if (isNew) {
        bx -= pill(ctx, 'NEW', bx, by, '#8FE3CF', '#1F4A43', 9.5) + 3;
        this.dc();
      }
      if (p.game.moved_at && p.game.move_from_ring != null && p.ring < p.game.move_from_ring) {
        const dt = this.nowMs - new Date(p.game.moved_at).getTime();
        if (dt >= 0 && dt < 48 * 3600000) {
          bx -= pill(ctx, `이사 ${p.game.move_from_ring}→${p.ring}`, bx, by, '#F4D06F', '#6C4229', 9.5) + 3;
          this.dc();
        }
      }

      const showLabel = dense ? (active || isSec1 || isNew) : true;
      if (!showLabel) continue;
      const name = p.game.short || p.game.title;
      ctx.font = `800 11.5px ${FONT_STACK}`;
      const nw = ctx.measureText(name).width;
      const ratingTxt = ` ★${p.game.stats.rating.toFixed(1)}`;
      ctx.font = `800 10.5px ${FONT_STACK}`;
      const rw = ctx.measureText(ratingTxt).width;
      const lw = nw + rw + 16, lh = 19;
      const lx = clamp(s.x - lw / 2, 4, this.W - lw - 4), ly = s.y + 5;
      if (ly + lh < -4 || ly > this.H + 4) continue;
      const lr = { x0: lx, y0: ly, x1: lx + lw, y1: ly + lh };
      if (!active && collides(lr)) continue;
      placedRects.push(lr);
      ctx.save();
      ctx.shadowColor = 'rgba(50,35,20,0.25)';
      ctx.shadowBlur = 4; ctx.shadowOffsetY = 1.5;
      roundRect(ctx, lx, ly, lw, lh, 8);
      ctx.fillStyle = active ? p.sector.color : 'rgba(255,250,240,0.95)';
      ctx.fill();
      ctx.restore();
      roundRect(ctx, lx + 0.6, ly + 0.6, lw - 1.2, lh - 1.2, 7.4);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = active ? '#FFF8EC' : p.sector.color;
      ctx.stroke();
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = `800 11.5px ${FONT_STACK}`;
      ctx.fillStyle = active ? '#FFFBF2' : '#3B3129';
      ctx.fillText(name, lx + 8, ly + lh / 2 + 0.5);
      ctx.font = `800 10.5px ${FONT_STACK}`;
      ctx.fillStyle = active ? '#FFE9B0' : '#D08412';
      ctx.fillText(ratingTxt, lx + 8 + nw, ly + lh / 2 + 0.5);
      this.dc();
    }

    // 2) 입주 대기 — 게임 라벨과 겹치지 않는 자리에만, 카메라 중심에 가까운 몇 곳만 작게 단다(푯말 게시판에도 문구가 그려져 있음)
    const limit = this.effLod >= 2 ? 6 : 4;
    const vlist = [...this.visibleVacant].sort((a, b) => Math.hypot(a.x - this.cam.x, a.y - this.cam.y) - Math.hypot(b.x - this.cam.x, b.y - this.cam.y));
    let drawnV = 0;
    for (const v of vlist) {
      if (drawnV >= limit) break;
      const s = this.w2s(v.x, v.y);
      const text = '입주 대기';
      ctx.font = `800 10px ${FONT_STACK}`;
      const tw = ctx.measureText(text).width;
      const lw = tw + 15, lh = 17;
      const lx = clamp(s.x - lw / 2, 4, this.W - lw - 4), ly = s.y + 5;
      if (ly + lh < -4 || ly > this.H + 4) continue;
      const lr = { x0: lx, y0: ly, x1: lx + lw, y1: ly + lh };
      if (collides(lr)) continue;
      placedRects.push(lr);
      drawnV++;
      ctx.save();
      ctx.shadowColor = 'rgba(50,35,20,0.14)';
      ctx.shadowBlur = 3; ctx.shadowOffsetY = 1;
      roundRect(ctx, lx, ly, lw, lh, 7.5);
      ctx.fillStyle = 'rgba(255,252,244,0.84)';
      ctx.fill();
      ctx.restore();
      ctx.save();
      ctx.setLineDash([3, 2.2]);
      ctx.lineWidth = 1.15;
      ctx.strokeStyle = hexA(v.sector.color, 0.85);
      roundRect(ctx, lx + 0.6, ly + 0.6, lw - 1.2, lh - 1.2, 7);
      ctx.stroke();
      ctx.restore();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `800 10px ${FONT_STACK}`;
      ctx.fillStyle = v.sector.dark;
      ctx.fillText(text, lx + lw / 2, ly + lh / 2 + 0.5);
      this.dc();
    }
  }

  // ================================================================ minimap
  private updateMinimap() {
    const c = this.mmCtx;
    const ms = this.minimap.width;
    if (!ms) return;
    const k = ms / 104;
    c.setTransform(k, 0, 0, k, 0, 0);
    c.clearRect(0, 0, 104, 104);
    const cx = 52, cy = 52, R = 46, s = R / CITY.R_CITY;
    c.save();
    c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.clip();
    c.fillStyle = '#F6EDD9';
    c.fillRect(0, 0, 104, 104);
    for (const sec of SECTORS) {
      const a0 = (sec.center - 30 - 90) * Math.PI / 180, a1 = (sec.center + 30 - 90) * Math.PI / 180;
      c.beginPath();
      c.moveTo(cx, cy);
      c.arc(cx, cy, R, a0, a1);
      c.closePath();
      c.fillStyle = hexA(sec.color, 0.85);
      c.fill();
    }
    c.strokeStyle = 'rgba(255,248,236,0.75)';
    c.lineWidth = 0.8;
    for (const kk of [1, 3, 5, 7, 9, 11]) {
      c.beginPath(); c.arc(cx, cy, ringRadius(kk) * s, 0, Math.PI * 2); c.stroke();
    }
    for (const v of this.vacant) {
      c.fillStyle = 'rgba(255,250,240,0.9)';
      c.beginPath(); c.arc(cx + v.x * s, cy + v.y * s, 1.3, 0, Math.PI * 2); c.fill();
    }
    for (const p of this.placed) {
      const x = cx + p.x * s, y = cy + p.y * s;
      c.fillStyle = '#3B3129';
      c.beginPath(); c.arc(x, y, p.hotRank === 1 ? 2.2 : 1.6, 0, Math.PI * 2); c.fill();
      if (p.hotRank === 1) { c.strokeStyle = '#FFE08A'; c.lineWidth = 1; c.stroke(); }
    }
    const hw = this.W / (2 * this.cam.z), hh = this.H / (2 * this.cam.z);
    c.strokeStyle = 'rgba(255,255,255,0.95)';
    c.lineWidth = 1.3;
    c.strokeRect(cx + (this.cam.x - hw) * s, cy + (this.cam.y - hh) * s, hw * 2 * s, hh * 2 * s);
    c.fillStyle = '#3E4A52';
    c.beginPath(); c.arc(cx, cy, 2.6, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#FF7A52';
    c.strokeStyle = '#FFF8EC'; c.lineWidth = 1.4;
    c.beginPath(); c.arc(cx + this.avatar.x * s, cy + this.avatar.y * s, 2.8, 0, Math.PI * 2); c.fill(); c.stroke();
    c.restore();
    c.strokeStyle = '#8A5A3B';
    c.lineWidth = 2.4;
    c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = 'rgba(255,246,233,0.9)';
    c.lineWidth = 0.8;
    c.beginPath(); c.arc(cx, cy, R - 1.6, 0, Math.PI * 2); c.stroke();
  }

  // ================================================================ debug/state
  addPlayLog(slug: string, source: string) {
    this.playLog.push({ slug, source, at: Date.now() });
  }
  screenOf(kind: 'game' | 'vacant' | 'relay' | 'label', key: string): { x: number; y: number; w: number; h: number } | null {
    const list: HitRect[] = kind === 'game' ? this.gameRects : kind === 'vacant' ? this.vacantRects : kind === 'relay' ? (this.relayRect ? [this.relayRect] : []) : this.labelRects;
    const r = list.find((q) => q.kind === kind && q.key === key);
    if (!r) return null;
    const rect = this.canvas.getBoundingClientRect();
    return { x: rect.left + (r.x0 + r.x1) / 2, y: rect.top + (r.y0 + r.y1) / 2, w: r.x1 - r.x0, h: r.y1 - r.y0 };
  }
  getState() {
    const a = worldToPolar(this.avatar.x, this.avatar.y);
    return {
      z: Math.round(this.cam.z * 1000) / 1000,
      zMin: Math.round(this.zMin * 1000) / 1000,
      cam: { x: Math.round(this.cam.x * 10) / 10, y: Math.round(this.cam.y * 10) / 10 },
      W: this.W, H: this.H, dpr: this.dpr,
      lod: this.lod, effLod: this.effLod,
      visibleGames: this.visibleGames.length,
      visibleVacant: this.visibleVacant.length,
      placed: this.placed.length,
      vacantTotal: this.vacantTotal,
      drawCalls: this.lastDrawCalls,
      fps: this.fps,
      frameMs: this.frameMs,
      followCam: this.followCam,
      avatar: { x: Math.round(this.avatar.x * 10) / 10, y: Math.round(this.avatar.y * 10) / 10, r: Math.round(a.r * 10) / 10, theta: Math.round(a.theta * 10) / 10, walking: this.avatar.walking },
      activeSlug: this.activeSlug,
      prox: this.prox.state(),
      stress: this.stress,
      reducedMotion: this.reducedMotion,
      hitRects: { game: this.gameRects.length, vacant: this.vacantRects.length, label: this.labelRects.length, relay: this.relayRect ? 1 : 0 },
    };
  }
  debugSetView(x: number, y: number, z: number, lod?: Lod) {
    this.camAnim = null;
    this.cam.x = x; this.cam.y = y; this.cam.z = clamp(z, this.zMin, CITY.Z_MAX);
    this.clampCam();
    if (lod !== undefined) { this.lod = lod; this.lodCandidate = lod; this.effLod = lod; this.onLodChips(); this.setGuide(); }
  }
  private guideFade() {
    if (this.guideGone || !this.hintEl) return;
    this.guideGone = true;
    this.hintEl.classList.add('is-gone');
  }
}
