import { Game, SeedData } from './types';
import { AVATAR_STYLES, AvatarStyle, drawAvatar } from './avatar';
import { PALETTE } from './constants';
import { computeHot, hotGameSlug, isNew } from './ranking';

// ---------------------------------------------------------------------------
// 등각 좌표계 · 광장 레이아웃 (PRD §2.6: 타일 64×32, 24×18)
// ---------------------------------------------------------------------------
export const GRID_W = 24;
export const GRID_H = 18;
export const TILE_W = 64;
export const TILE_H = 32;

export function iso(gx: number, gy: number) {
  return { x: (gx - gy) * (TILE_W / 2), y: (gx + gy) * (TILE_H / 2) };
}
export function unIso(x: number, y: number) {
  return { gx: (x / (TILE_W / 2) + y / (TILE_H / 2)) / 2, gy: (y / (TILE_H / 2) - x / (TILE_W / 2)) / 2 };
}

export const WORLD = { minX: -600, maxX: 800, minY: -128, maxY: 730 };
export const STAGE = { x: iso(12, 9).x, y: iso(12, 9).y, rx: 112, ry: 56 }; // (96, 336)

/** 링 슬롯 1~8 상대 좌표(중앙 무대 기준, 월드 px). 8번 = 빈 슬롯 → 게시판 자리 */
export const RING: Record<number, { x: number; y: number }> = {
  1: { x: 270, y: -120 },
  2: { x: 430, y: 25 },
  3: { x: 270, y: 190 },
  4: { x: 20, y: 275 },
  5: { x: -250, y: 140 },
  6: { x: -430, y: 25 },
  7: { x: -270, y: -120 },
  8: { x: 0, y: -266 },
};

const BOOTH_H = 156;
const STAGE_BOOTH_H = 214;
const BOARD_H = 152;
const ARCH_H = 250;

// 스와이프 팬(좌우·상하 드래그) + 관성
const PAN_THRESHOLD = 9;     // px — 이 이상 움직이면 스와이프(팬), 미만이면 탭
const PAN_FRICTION = 3.8;    // 관성 감쇠(1/s)
const PAN_MAX_SPEED = 2600;  // 월드 px/s
const PAN_MIN_SPEED = 14;    // 이보다 느려지면 관성 종료
const FOLLOW_RATE = 3.2;     // 아바타 추적 카메라 보간(1/s)

const SPRITE_BY_SLUG: Record<string, string> = {
  'hotel-midnight': 'booth_hotel',
  haulerang: 'booth_rocket',
  'ball-forge': 'booth_arcade',
  'ufo-feast': 'booth_claw',
  marbleworks: 'booth_candy',
  'chroma-frontier': 'booth_blocks',
  inkwarden: 'booth_ink',
  'aegis-core': 'booth_aegis',
};
const SPRITE_BY_THEME: Record<string, string> = {
  hotel: 'booth_hotel',
  rocket: 'booth_rocket',
  arcade: 'booth_arcade',
  claw: 'booth_claw',
  candy: 'booth_candy',
  blocks: 'booth_blocks',
};

export const ART_FILES = [
  'ground_tile', 'booth_hotel', 'booth_rocket', 'booth_arcade', 'booth_claw', 'booth_candy', 'booth_blocks',
  'booth_ink', 'booth_aegis', 'arch_gate', 'roof_canopy', 'notice_board', 'pot_pine', 'pot_cherry', 'bench',
  'fountain', 'stone_lantern', 'hanok_shop',
];

interface Cell { cx: number; cy: number }

interface Item {
  kind: 'booth' | 'stage' | 'board' | 'arch' | 'shop' | 'decor';
  img: string;
  x: number;
  y: number;
  h: number;
  w: number;
  baseY: number;
  game?: Game;
  bounce: number;
  bob: number;
}

interface DecorDef { img: string; x: number; y: number; h: number }
const SHOPS: DecorDef[] = [
  { img: 'hanok_shop', x: -440, y: 175, h: 152 },
  { img: 'hanok_shop', x: -240, y: 88, h: 150 },
  { img: 'hanok_shop', x: 315, y: 52, h: 150 },
  { img: 'hanok_shop', x: 545, y: 150, h: 152 },
];
const DECOR: DecorDef[] = [
  { img: 'pot_pine', x: -30, y: 278, h: 108 },
  { img: 'pot_cherry', x: 36, y: 446, h: 118 },
  { img: 'stone_lantern', x: -222, y: 318, h: 98 },
  { img: 'bench', x: 286, y: 318, h: 72 },
  { img: 'fountain', x: 606, y: 370, h: 122 },
  { img: 'pot_cherry', x: 486, y: 470, h: 110 },
  { img: 'stone_lantern', x: 452, y: 224, h: 96 },
];

interface Obstacle { gx: number; gy: number; r: number }

interface Npc {
  x: number; y: number;
  style: AvatarStyle;
  dirX: number; dirY: number;
  walking: boolean; phase: number;
  path: { x: number; y: number }[];
  wait: number;
  speed: number;
}

interface ActiveBubble { slug: string; text: string; t: number; dur: number }

export interface PlazaCallbacks {
  onBoothSelect: (slug: string) => void;
  onBoardTap: () => void;
  onReady?: () => void;
}

const FONT_STACK = "system-ui, -apple-system, 'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', sans-serif";

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed: ' + src));
    img.src = src;
  });
}

export class Plaza {
  private canvas: HTMLCanvasElement;
  private wrap: HTMLElement;
  private ctx: CanvasRenderingContext2D;
  private imgs: Record<string, HTMLImageElement> = {};
  private groundCache: HTMLCanvasElement | null = null;
  private groundCacheScale = 1.25;

  private games: Game[] = [];
  private seed!: SeedData;
  private hotSlug = '';
  private nowMs = Date.now();

  private W = 390;
  private H = 780;
  private dpr = 1;
  private scale = 1;
  private desktop = false;
  private cam = { x: 96, y: 325 };
  private camFixed = false;

  private items: Item[] = [];
  private obstacles: Obstacle[] = [];
  private walkable: boolean[][] = [];
  private bubbleQueue: { slug: string; text: string }[] = [];
  private bubbleIdx = 0;
  private bubbleTimer = 0;
  private activeBubbles: ActiveBubble[] = [];
  private petals: { x: number; y: number; vx: number; vy: number; r: number; a: number; spin: number; s: number }[] = [];
  private lanterns: { x: number; y: number; color: string; phase: number; size: number }[] = [];

  private player = {
    x: 96, y: 456, dirX: 0, dirY: 1, walking: false, phase: 0,
    path: [] as { x: number; y: number }[], pendingBooth: '' as string,
    style: AVATAR_STYLES[0],
  };
  private npcs: Npc[] = [];
  private keys = new Set<string>();
  private pendingPathMark: { x: number; y: number } | null = null;
  private hoverSlug = '';

  private reducedMotion = false;
  private raf = 0;
  private lastTs = 0;
  private time = 0;
  private running = false;
  private cb: PlazaCallbacks;
  private destroyed = false;
  private loadDone = false;
  private guideTimer = 0;
  private guideHidden = false;

  constructor(canvas: HTMLCanvasElement, wrap: HTMLElement, cb: PlazaCallbacks) {
    this.canvas = canvas;
    this.wrap = wrap;
    this.cb = cb;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d context unavailable');
    this.ctx = ctx;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('visibilitychange', this.onVisibility);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('pointercancel', this.onPointerCancel);
    canvas.addEventListener('lostpointercapture', this.onPointerCancel);
    canvas.addEventListener('keydown', this.onKeyDown);
    canvas.addEventListener('keyup', this.onKeyUp);
  }

  async init(seed: SeedData) {
    this.seed = seed;
    this.games = [...seed.games].sort((a, b) => a.slot - b.slot);
    this.nowMs = new Date(seed.generated_at).getTime() || Date.now();
    this.hotSlug = hotGameSlug(this.games, seed.hot_weights);

    const entries = await Promise.all(ART_FILES.map(async (k) => [k, await loadImage(`assets/art/${k}.webp`)] as const));
    for (const [k, img] of entries) this.imgs[k] = img;

    this.buildLayout();
    this.buildWalkGrid();
    this.buildAmbient();
    this.buildGroundCache();
    this.loadDone = true;
    this.resize();
    this.spawnNpcs();

    this.cb.onReady?.();
    this.start();
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('lostpointercapture', this.onPointerCancel);
  }

  // ------------------------------------------------------------------ layout
  private spriteFor(g: Game): string {
    return SPRITE_BY_SLUG[g.slug] ?? SPRITE_BY_THEME[g.theme] ?? 'booth_arcade';
  }

  private imgW(imgKey: string, h: number): number {
    const img = this.imgs[imgKey];
    if (!img) return h;
    return (img.naturalWidth / img.naturalHeight) * h;
  }

  private buildLayout() {
    const items: Item[] = [];
    const push = (kind: Item['kind'], img: string, x: number, y: number, h: number, game?: Game) => {
      const w = this.imgW(img, h);
      items.push({ kind, img, x, y, h, w, baseY: y, game, bounce: 0, bob: Math.random() * Math.PI * 2 });
    };

    for (const s of SHOPS) push('shop', s.img, s.x, s.y, s.h);
    for (const d of DECOR) push('decor', d.img, d.x, d.y, d.h);

    // 중앙 무대 = 오늘 HOT (slot 0)
    const hot = this.games.find((g) => g.slot === 0) ?? this.games.find((g) => g.slug === this.hotSlug) ?? this.games[0];
    if (hot) push('stage', this.spriteFor(hot), STAGE.x, STAGE.y + 2, STAGE_BOOTH_H, hot);

    // 링 부스 slots 1..7 (8번은 게시판)
    for (const g of this.games) {
      if (g.slot >= 1 && g.slot <= 7) {
        const off = RING[g.slot];
        push('booth', this.spriteFor(g), STAGE.x + off.x, STAGE.y + off.y, BOOTH_H, g);
      }
    }
    // 정자 게시판 (8번 자리)
    push('board', 'notice_board', STAGE.x + RING[8].x, STAGE.y + RING[8].y, BOARD_H);
    // 남쪽 입구 아치
    push('arch', 'arch_gate', 192, 700, ARCH_H);

    items.sort((a, b) => a.baseY - b.baseY || (a.kind === 'stage' ? 1 : 0) - (b.kind === 'stage' ? 1 : 0));
    this.items = items;
  }

  private buildWalkGrid() {
    const obstacles: Obstacle[] = [];
    obstacles.push({ gx: 12, gy: 9, r: 2.5 }); // 무대
    for (const it of this.items) {
      if ((it.kind === 'booth' || it.kind === 'board') && it.game !== undefined) {
        const { gx, gy } = unIso(it.x, it.y + 14);
        obstacles.push({ gx, gy, r: 1.55 });
      }
    }
    const boardPos = this.items.find((i) => i.kind === 'board');
    if (boardPos) {
      const { gx, gy } = unIso(boardPos.x, boardPos.y + 10);
      obstacles.push({ gx, gy, r: 1.1 });
    }
    const decoR: Record<string, number> = { fountain: 1.4, pot_pine: 0.8, pot_cherry: 0.95, bench: 0.95, stone_lantern: 0.55 };
    for (const it of this.items) {
      if (it.kind !== 'decor') continue;
      const { gx, gy } = unIso(it.x, it.y);
      obstacles.push({ gx, gy, r: decoR[it.img] ?? 0.8 });
    }
    this.obstacles = obstacles;

    const grid: boolean[][] = [];
    for (let cy = 0; cy < GRID_H; cy++) {
      const row: boolean[] = [];
      for (let cx = 0; cx < GRID_W; cx++) {
        let ok = true;
        const gx = cx + 0.5;
        const gy = cy + 0.5;
        if (gx < 0.8 || gx > GRID_W - 0.8 || gy < 0.8 || gy > GRID_H - 0.8) ok = false;
        if (ok) {
          for (const o of obstacles) {
            const d = Math.hypot(gx - o.gx, gy - o.gy);
            if (d < o.r) { ok = false; break; }
          }
        }
        row.push(ok);
      }
      grid.push(row);
    }
    this.walkable = grid;

    // 링 부스 도착 지점(부스 앞 타일)
    for (const it of this.items) {
      if (it.kind !== 'booth') continue;
      const target = this.nearestWalkableWorld(it.x, it.y + 34);
      if (target) (it as Item & { arrival?: Cell }).arrival = target;
    }
    const stage = this.items.find((i) => i.kind === 'stage');
    if (stage) (stage as Item & { arrival?: Cell }).arrival = this.nearestWalkableWorld(stage.x, stage.y + 90);
  }

  private cellWalkable(cx: number, cy: number): boolean {
    return cy >= 0 && cy < GRID_H && cx >= 0 && cx < GRID_W && this.walkable[cy][cx];
  }

  private worldOfCell(c: Cell) {
    return iso(c.cx + 0.5, c.cy + 0.5);
  }

  private cellOfWorld(x: number, y: number): Cell {
    const { gx, gy } = unIso(x, y);
    return { cx: Math.max(0, Math.min(GRID_W - 1, Math.floor(gx))), cy: Math.max(0, Math.min(GRID_H - 1, Math.floor(gy))) };
  }

  /** BFS로 가장 가까운 걸을 수 있는 칸을 찾는다(주어진 월드 좌표 주변). */
  private nearestWalkableWorld(wx: number, wy: number): Cell | null {
    const start = this.cellOfWorld(wx, wy);
    const seen = new Set<number>();
    const q: Cell[] = [start];
    seen.add(start.cy * GRID_W + start.cx);
    let guard = 0;
    while (q.length && guard++ < 600) {
      const c = q.shift()!;
      if (this.cellWalkable(c.cx, c.cy)) return c;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const nx = c.cx + dx;
        const ny = c.cy + dy;
        const key = ny * GRID_W + nx;
        if (nx < 0 || ny < 0 || nx >= GRID_W || ny >= GRID_H || seen.has(key)) continue;
        seen.add(key);
        q.push({ cx: nx, cy: ny });
      }
    }
    return null;
  }

  /** A* (8방향 · 코너 끼임 방지) */
  private findPath(from: Cell, to: Cell): Cell[] {
    if (!this.cellWalkable(to.cx, to.cy)) return [];
    const key = (c: Cell) => c.cy * GRID_W + c.cx;
    const open: { c: Cell; g: number; f: number }[] = [];
    const gScore = new Map<number, number>();
    const came = new Map<number, number>();
    const h = (c: Cell) => Math.max(Math.abs(c.cx - to.cx), Math.abs(c.cy - to.cy));
    open.push({ c: from, g: 0, f: h(from) });
    gScore.set(key(from), 0);
    const closed = new Set<number>();
    let guard = 0;
    while (open.length && guard++ < 2000) {
      open.sort((a, b) => a.f - b.f);
      const cur = open.shift()!;
      const ck = key(cur.c);
      if (closed.has(ck)) continue;
      if (cur.c.cx === to.cx && cur.c.cy === to.cy) {
        const path: Cell[] = [cur.c];
        let k = ck;
        while (came.has(k)) {
          const pk = came.get(k)!;
          const pc = { cx: pk % GRID_W, cy: Math.floor(pk / GRID_W) };
          path.unshift(pc);
          k = pk;
        }
        return path;
      }
      closed.add(ck);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const nx = cur.c.cx + dx;
        const ny = cur.c.cy + dy;
        if (!this.cellWalkable(nx, ny)) continue;
        if (dx !== 0 && dy !== 0) {
          // 대각선: 양옆 칸이 모두 열려 있어야 통과
          if (!this.cellWalkable(cur.c.cx + dx, cur.c.cy) || !this.cellWalkable(cur.c.cx, cur.c.cy + dy)) continue;
        }
        const nk = ny * GRID_W + nx;
        if (closed.has(nk)) continue;
        const step = dx !== 0 && dy !== 0 ? 1.4142 : 1;
        const ng = cur.g + step;
        if (ng < (gScore.get(nk) ?? Infinity)) {
          gScore.set(nk, ng);
          came.set(nk, ck);
          open.push({ c: { cx: nx, cy: ny }, g: ng, f: ng + h({ cx: nx, cy: ny }) });
        }
      }
    }
    return [];
  }

  // ------------------------------------------------------------------ ambient
  private buildAmbient() {
    // 청사초롱 등불(장식용 · 스프라이트 등불 위에 은은한 발광)
    this.lanterns = [
      { x: 192 - 74, y: 700 - 168, color: PALETTE.lanternRed, phase: 0.0, size: 40 },
      { x: 192 + 70, y: 700 - 160, color: PALETTE.lanternRed, phase: 1.1, size: 40 },
      { x: 96 - 56, y: 70 - 118, color: PALETTE.lanternYellow, phase: 0.6, size: 30 },
      { x: 96 + 60, y: 70 - 110, color: PALETTE.lanternYellow, phase: 1.9, size: 30 },
      { x: -440 - 84, y: 175 - 92, color: PALETTE.lanternYellow, phase: 0.9, size: 26 },
      { x: 545 + 84, y: 150 - 92, color: PALETTE.lanternYellow, phase: 2.2, size: 26 },
      { x: STAGE.x - 106, y: STAGE.y - 108, color: PALETTE.lanternRed, phase: 0.4, size: 34 },
      { x: STAGE.x + 108, y: STAGE.y - 108, color: PALETTE.lanternBlue, phase: 1.6, size: 34 },
    ];
    // 벚꽃잎
    const petals: typeof this.petals = [];
    let seed = 7;
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    for (let i = 0; i < 22; i++) {
      petals.push({
        x: WORLD.minX + rnd() * (WORLD.maxX - WORLD.minX),
        y: WORLD.minY + rnd() * (WORLD.maxY - WORLD.minY),
        vx: -8 - rnd() * 14, vy: 14 + rnd() * 18, r: 3 + rnd() * 2.4, a: rnd() * Math.PI * 2, spin: (rnd() - 0.5) * 2, s: rnd(),
      });
    }
    this.petals = petals;

    // 한줄평 말풍선 큐 (HOT 무대 게임은 배지와 겹쳐서 제외)
    this.bubbleQueue = this.seed.bubbles.filter((b) => b.slug !== this.hotSlug && this.games.some((g) => g.slug === b.slug));
  }

  // ------------------------------------------------------------------ ground
  private buildGroundCache() {
    const S = this.groundCacheScale;
    const w = WORLD.maxX - WORLD.minX;
    const h = WORLD.maxY - WORLD.minY;
    const cv = document.createElement('canvas');
    cv.width = Math.round(w * S);
    cv.height = Math.round(h * S);
    const c = cv.getContext('2d');
    if (!c) return;
    c.scale(S, S);
    c.translate(-WORLD.minX, -WORLD.minY);

    const N = iso(0, 0), E = iso(GRID_W, 0), So = iso(GRID_W, GRID_H), Wp = iso(0, GRID_H);
    const diamond = () => {
      c.beginPath();
      c.moveTo(N.x, N.y); c.lineTo(E.x, E.y); c.lineTo(So.x, So.y); c.lineTo(Wp.x, Wp.y);
      c.closePath();
    };

    // 바닥 그림자(살짝 떠 있는 느낌)
    c.save();
    c.translate(0, 10);
    diamond();
    c.fillStyle = 'rgba(120, 92, 60, 0.16)';
    c.fill();
    c.restore();

    // 돌바닥 커브(테두리)
    diamond();
    c.lineWidth = 16;
    c.strokeStyle = '#D9C39C';
    c.lineJoin = 'round';
    c.stroke();
    diamond();
    c.lineWidth = 5;
    c.strokeStyle = '#BFA37A';
    c.stroke();

    // 돌바닥 텍스처(등각 매핑)
    c.save();
    diamond();
    c.clip();
    c.fillStyle = '#EBD8B7';
    c.fillRect(WORLD.minX, WORLD.minY, w, h);

    const tex = this.imgs['ground_tile'];
    if (tex) {
      const pat = c.createPattern(tex, 'repeat');
      if (pat) {
        const S_tex = 40; // 텍스처 1px 이 덮는 타일 비율
        c.save();
        // texture (u,v) → world: x = (u-v)*32/S, y = (u+v)*16/S
        c.transform(32 / S_tex, 16 / S_tex, -32 / S_tex, 16 / S_tex, 0, 0);
        c.fillStyle = pat;
        c.fillRect(-6000, -6000, 12000, 12000);
        c.restore();
      }
    }
    // 따뜻한 빛 워시 + 중앙 원형 패턴
    const wash = c.createLinearGradient(0, 0, 0, 672);
    wash.addColorStop(0, 'rgba(255, 248, 235, 0.22)');
    wash.addColorStop(0.6, 'rgba(255, 246, 233, 0.04)');
    wash.addColorStop(1, 'rgba(240, 219, 186, 0.16)');
    c.fillStyle = wash;
    c.fillRect(WORLD.minX, WORLD.minY, w, h);

    // 중앙 무대 주변 원형 포장 라인
    c.save();
    c.strokeStyle = 'rgba(138, 90, 59, 0.20)';
    c.lineWidth = 4;
    c.beginPath(); c.ellipse(STAGE.x, STAGE.y, 300, 150, 0, 0, Math.PI * 2); c.stroke();
    c.lineWidth = 3;
    c.setLineDash([10, 12]);
    c.beginPath(); c.ellipse(STAGE.x, STAGE.y, 236, 118, 0, 0, Math.PI * 2); c.stroke();
    c.setLineDash([]);
    c.strokeStyle = 'rgba(138, 90, 59, 0.14)';
    c.lineWidth = 3;
    c.beginPath(); c.ellipse(STAGE.x, STAGE.y, 430, 215, 0, 0, Math.PI * 2); c.stroke();
    c.restore();

    // 가장자리 어두운 비네트(안쪽 그림자)
    diamond();
    c.lineWidth = 30;
    c.strokeStyle = 'rgba(138, 90, 59, 0.10)';
    c.stroke();
    c.restore();

    this.groundCache = cv;
  }

  // ------------------------------------------------------------------ window/input
  private onResize = () => this.resize();

  private resize() {
    if (!this.loadDone) return;
    const rect = this.wrap.getBoundingClientRect();
    this.W = Math.max(200, Math.round(rect.width));
    this.H = Math.max(200, Math.round(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    this.canvas.style.width = this.W + 'px';
    this.canvas.style.height = this.H + 'px';

    const wasDesktop = this.desktop;
    this.desktop = window.innerWidth >= 1024;
    if (this.desktop) {
      const worldW = WORLD.maxX - WORLD.minX;
      const worldH = WORLD.maxY - WORLD.minY;
      this.scale = Math.min(this.W / worldW, this.H / worldH) * 0.985;
      this.cam.x = (WORLD.minX + WORLD.maxX) / 2;
      this.cam.y = (WORLD.minY + WORLD.maxY) / 2;
      this.camFixed = true;
    } else {
      this.scale = Math.max(0.62, Math.min(1.05, Math.min(this.W / 500, this.H / 1000)));
      this.camFixed = false;
      if (wasDesktop) this.resumeFollow(); // 데스크톱 전체뷰 → 모바일 추적뷰로 바뀌면 아바타 추적 재개
      this.clampCam();
    }
    if (this.reducedMotion) this.draw();
  }

  /** 카메라를 광장 외곽 안으로 클램프하고, 각 축이 경계에 걸렸는지 반환(관성 정지 판정용) */
  private clampCam(): { hitX: boolean; hitY: boolean } {
    const halfW = this.W / 2 / this.scale;
    const halfH = this.H / 2 / this.scale;
    const minX = WORLD.minX - 10 + halfW;
    const maxX = WORLD.maxX + 10 - halfW;
    const minY = WORLD.minY - 6 + halfH;
    const maxY = WORLD.maxY + 6 - halfH;
    const px = this.cam.x;
    const py = this.cam.y;
    this.cam.x = minX <= maxX ? Math.max(minX, Math.min(maxX, this.cam.x)) : (WORLD.minX + WORLD.maxX) / 2;
    // 세로가 다 보이면 위쪽(입구 쪽) 여백을 줄이고 위에 붙인다
    this.cam.y = minY <= maxY ? Math.max(minY, Math.min(maxY, this.cam.y)) : WORLD.minY - 22 + halfH;
    return { hitX: Math.abs(this.cam.x - px) > 0.01, hitY: Math.abs(this.cam.y - py) > 0.01 };
  }

  /** 사용자가 아바타를 움직였을 때(탭·방향키) 카메라 추적을 부드럽게 재개 */
  private resumeFollow() {
    this.followCam = true;
    this.panVel.x = 0;
    this.panVel.y = 0;
  }

  private onVisibility = () => {
    if (document.hidden) this.stop();
    else this.start();
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (this.isUiBlocking()) return;
    const k = e.key;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'a', 'd', 'w', 's', 'A', 'D', 'W', 'S'].includes(k)) {
      this.keys.add(k.toLowerCase());
      if (k.startsWith('Arrow')) e.preventDefault();
      this.player.path = [];
      this.player.pendingBooth = '';
      this.pendingPathMark = null;
    } else if (k === 'Enter') {
      const near = this.nearestBoothTo(this.player.x, this.player.y);
      if (near && near.game) this.cb.onBoothSelect(near.game.slug);
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key.toLowerCase());
  };

  private isUiBlocking(): boolean {
    if (document.querySelector('.sheet:not([hidden]), .modal:not([hidden]), #playOverlay:not([hidden])')) return true;
    const el = document.activeElement;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el as HTMLElement).isContentEditable)) return true;
    return false;
  }

  // 스와이프 팬 상태 — 터치 1손가락·마우스 왼쪽 드래그. 임계값 미만이면 탭.
  private panPointer: number | null = null;
  private panStart = { cx: 0, cy: 0, camX: 0, camY: 0, t: 0 };
  private panLast = { cx: 0, cy: 0, t: 0 };
  private panDragging = false;
  private panVel = { x: 0, y: 0 };
  private followCam = true; // false = 사용자가 광장을 들여다보는 중(자동 추적 중지)

  private onPointerDown = (e: PointerEvent) => {
    if (this.panPointer !== null) return; // 멀티터치: 첫 손가락만
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.canvas.focus({ preventScroll: true });
    const now = performance.now();
    this.panPointer = e.pointerId;
    this.panStart = { cx: e.clientX, cy: e.clientY, camX: this.cam.x, camY: this.cam.y, t: now };
    this.panLast = { cx: e.clientX, cy: e.clientY, t: now };
    this.panDragging = false;
    this.panVel.x = 0; this.panVel.y = 0; // 굴러가던 관성 멈춤
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* 합성 이벤트 등 캡처 불가 시 무시 */ }
    this.markInteraction();
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.panPointer === e.pointerId) {
      const now = performance.now();
      const dxs = e.clientX - this.panStart.cx;
      const dys = e.clientY - this.panStart.cy;
      if (!this.panDragging && Math.hypot(dxs, dys) >= PAN_THRESHOLD) {
        this.panDragging = true;
        if (!this.camFixed) this.followCam = false; // 드래그 중에는 카메라를 아바타 쪽으로 끌어당기지 않는다
        if (this.desktop) this.canvas.style.cursor = 'grabbing';
      }
      if (this.panDragging) {
        e.preventDefault(); // 브라우저 제스처·스크롤 차단
        if (this.camFixed) return; // 데스크톱 전체뷰: 광장 전체가 이미 보이므로 카메라는 고정
        this.cam.x = this.panStart.camX - dxs / this.scale;
        this.cam.y = this.panStart.camY - dys / this.scale;
        this.clampCam();
        // 손가락 속도 → 카메라 관성 속도(월드 px/s), 최근 이동 EMA
        const dtm = Math.max(1, now - this.panLast.t) / 1000;
        if (dtm <= 0.12) {
          const vx = -((e.clientX - this.panLast.cx) / this.scale) / dtm;
          const vy = -((e.clientY - this.panLast.cy) / this.scale) / dtm;
          this.panVel.x = this.panVel.x * 0.3 + vx * 0.7;
          this.panVel.y = this.panVel.y * 0.3 + vy * 0.7;
        } else {
          this.panVel.x = 0; this.panVel.y = 0;
        }
        this.panLast = { cx: e.clientX, cy: e.clientY, t: now };
        if (this.reducedMotion) this.draw();
      }
      return;
    }
    // 데스크톱 호버 커서
    if (this.desktop && this.panPointer === null) {
      const rect = this.canvas.getBoundingClientRect();
      const hit = this.hitTest(e.clientX - rect.left, e.clientY - rect.top);
      const slug = hit && hit.item.game ? hit.item.game.slug : hit ? hit.item.kind : '';
      this.hoverSlug = slug;
      this.canvas.style.cursor = hit && (hit.item.game || hit.item.kind === 'board') ? 'pointer' : 'default';
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    if (this.panPointer !== e.pointerId) return;
    const wasDrag = this.panDragging;
    this.panPointer = null;
    this.panDragging = false;
    try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* noop */ }
    if (this.desktop) this.canvas.style.cursor = 'default';
    if (wasDrag) {
      // 스와이프는 탭이 아니다 — 부스/바닥 탭 처리 금지. 최근 이동이 있었을 때만 관성 부여
      const idle = performance.now() - this.panLast.t;
      const sp = Math.hypot(this.panVel.x, this.panVel.y);
      if (idle > 120 || sp < PAN_MIN_SPEED) {
        this.panVel.x = 0; this.panVel.y = 0;
      } else if (sp > PAN_MAX_SPEED) {
        this.panVel.x *= PAN_MAX_SPEED / sp;
        this.panVel.y *= PAN_MAX_SPEED / sp;
      }
      return;
    }
    this.panVel.x = 0; this.panVel.y = 0;
    const rect = this.canvas.getBoundingClientRect();
    this.handleTap(e.clientX - rect.left, e.clientY - rect.top);
  };

  private onPointerCancel = (e: PointerEvent) => {
    if (this.panPointer !== e.pointerId) return;
    this.panPointer = null;
    this.panDragging = false;
    this.panVel.x = 0; this.panVel.y = 0;
    if (this.desktop) this.canvas.style.cursor = 'default';
  };

  private onPointerLeave = () => {
    if (this.panPointer !== null) return; // 드래그 캡처 중에는 호버 초기화 안 함
    this.hoverSlug = '';
    if (this.desktop) this.canvas.style.cursor = 'default';
  };

  private w2s(wx: number, wy: number) {
    return {
      x: (wx - this.cam.x) * this.scale + this.W / 2,
      y: (wy - this.cam.y) * this.scale + this.H / 2,
    };
  }

  private s2w(sx: number, sy: number) {
    return {
      x: (sx - this.W / 2) / this.scale + this.cam.x,
      y: (sy - this.H / 2) / this.scale + this.cam.y,
    };
  }

  private hitTest(sx: number, sy: number): { item: Item } | null {
    const w = this.s2w(sx, sy);
    let best: Item | null = null;
    for (const it of this.items) {
      if (it.kind !== 'booth' && it.kind !== 'stage' && it.kind !== 'board') continue;
      const halfW = Math.max(it.w * 0.42, 40);
      if (w.x >= it.x - halfW && w.x <= it.x + halfW && w.y >= it.y - it.h * 0.92 && w.y <= it.y + 26) {
        if (!best || it.baseY > best.baseY || (it.kind === 'stage' && best.kind === 'stage')) best = it;
      }
    }
    return best ? { item: best } : null;
  }

  private handleTap(sx: number, sy: number) {
    this.resumeFollow(); // 탭으로 아바타를 움직이면 카메라가 다시 아바타를 따라온다
    const hit = this.hitTest(sx, sy);
    if (hit) {
      const it = hit.item;
      if (it.kind === 'board') {
        this.cb.onBoardTap();
        return;
      }
      if (it.game) {
        const arrival = (it as Item & { arrival?: Cell }).arrival;
        const slug = it.game.slug;
        if (arrival) {
          const p = this.worldOfCell(arrival);
          const dist = Math.hypot(this.player.x - p.x, this.player.y - p.y);
          if (dist < 26) {
            this.triggerBooth(it);
            return;
          }
          this.walkTo(arrival, slug);
        } else {
          this.cb.onBoothSelect(slug);
        }
        return;
      }
    }
    // 바닥 탭 → 걸어가기
    const w = this.s2w(sx, sy);
    const cell = this.cellOfWorld(w.x, w.y);
    if (this.cellWalkable(cell.cx, cell.cy)) {
      this.walkTo(cell, '');
    } else {
      const near = this.nearestWalkableWorld(w.x, w.y);
      if (near) this.walkTo(near, '');
    }
  }

  private walkTo(cell: Cell, boothSlug: string) {
    this.resumeFollow();
    // 이미 그 칸에 있으면 바로 처리
    const p = this.worldOfCell(cell);
    if (Math.hypot(this.player.x - p.x, this.player.y - p.y) < 14) {
      if (boothSlug) {
        const it = this.items.find((i) => i.game && i.game.slug === boothSlug);
        if (it) this.triggerBooth(it);
      }
      return;
    }
    const from = this.cellOfWorld(this.player.x, this.player.y);
    let path = this.findPath(from, cell);
    if (!path.length) {
      const start = this.nearestWalkableWorld(this.player.x, this.player.y);
      if (start) path = this.findPath(start, cell);
    }
    if (!path.length) return;
    this.player.path = path.map((c) => this.worldOfCell(c));
    this.player.pendingBooth = boothSlug;
    this.player.walking = true;
    this.pendingPathMark = p;
  }

  private triggerBooth(it: Item) {
    this.resumeFollow();
    it.bounce = 1;
    if (it.game) this.cb.onBoothSelect(it.game.slug);
  }

  private nearestBoothTo(x: number, y: number): Item | null {
    let best: Item | null = null;
    let bd = Infinity;
    for (const it of this.items) {
      if (!it.game) continue;
      const d = Math.hypot(it.x - x, it.y - y);
      if (d < bd) { bd = d; best = it; }
    }
    return best;
  }

  private markInteraction() {
    this.guideTimer = 0;
    this.guideHidden = true;
    const hint = document.getElementById('guideHint');
    if (hint) hint.classList.add('is-gone');
  }

  // ------------------------------------------------------------------ NPC
  private spawnNpcs() {
    // 광장을 도는 NPC 8명 (PRD: 로컬 NPC · 서버 동기화 없음)
    const spots: Cell[] = [];
    for (let cy = 2; cy < GRID_H - 2; cy++) {
      for (let cx = 2; cx < GRID_W - 2; cx++) {
        if (this.cellWalkable(cx, cy)) spots.push({ cx, cy });
      }
    }
    const npcs: Npc[] = [];
    for (let i = 0; i < 8; i++) {
      const c = spots[(i * 37 + 11) % spots.length];
      const p = this.worldOfCell(c);
      npcs.push({
        x: p.x, y: p.y, style: AVATAR_STYLES[(i + 1) % AVATAR_STYLES.length], dirX: 0, dirY: 1,
        walking: false, phase: Math.random() * 6, path: [], wait: 0.4 + Math.random() * 2.4, speed: 92 + Math.random() * 34,
      });
    }
    this.npcs = npcs;
  }

  private updateNpcs(dt: number) {
    const spots: Cell[] = [];
    if (!this.walkTargets) {
      const arr: Cell[] = [];
      for (let cy = 1; cy < GRID_H - 1; cy++) for (let cx = 1; cx < GRID_W - 1; cx++) if (this.cellWalkable(cx, cy)) arr.push({ cx, cy });
      this.walkTargets = arr;
    }
    const targets = this.walkTargets ?? spots;
    for (const n of this.npcs) {
      if (n.path.length) {
        const t = n.path[0];
        const dx = t.x - n.x;
        const dy = t.y - n.y;
        const d = Math.hypot(dx, dy);
        if (d < 3) {
          n.path.shift();
          if (!n.path.length) { n.walking = false; n.wait = 0.8 + Math.random() * 2.6; }
        } else {
          const step = Math.min(d, n.speed * dt);
          n.x += (dx / d) * step;
          n.y += (dy / d) * step;
          n.dirX = dx / d;
          n.dirY = dy / d;
          n.walking = true;
          n.phase += dt * 9.5;
        }
      } else {
        n.wait -= dt;
        if (n.wait <= 0 && targets.length) {
          const from = this.cellOfWorld(n.x, n.y);
          const to = targets[(Math.random() * targets.length) | 0];
          const path = this.findPath(from, to);
          if (path.length > 1) {
            n.path = path.slice(1).map((c) => this.worldOfCell(c));
          } else {
            n.wait = 1;
          }
        }
      }
    }
  }
  private walkTargets: Cell[] | null = null;

  // ------------------------------------------------------------------ loop
  start() {
    if (this.running || this.destroyed) return;
    if (this.reducedMotion) { this.draw(); return; }
    this.running = true;
    this.lastTs = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private frame = (ts: number) => {
    if (!this.running) return;
    const dt = Math.min(0.05, Math.max(0, (ts - this.lastTs) / 1000));
    this.lastTs = ts;
    this.time += dt;
    this.guideTimer += dt;
    if (!this.guideHidden && this.guideTimer > 6) {
      // 6초가 지나면 안내 문구를 부드럽게 숨긴다
      this.guideHidden = true;
      document.getElementById('guideHint')?.classList.add('is-gone');
    }
    this.update(dt);
    this.draw();
    this.raf = requestAnimationFrame(this.frame);
  };

  private update(dt: number) {
    const pl = this.player;

    // 키보드 이동
    let kx = 0;
    let ky = 0;
    if (this.keys.has('arrowleft') || this.keys.has('a')) kx -= 1;
    if (this.keys.has('arrowright') || this.keys.has('d')) kx += 1;
    if (this.keys.has('arrowup') || this.keys.has('w')) ky -= 1;
    if (this.keys.has('arrowdown') || this.keys.has('s')) ky += 1;
    if (kx || ky) {
      this.resumeFollow(); // 방향키로 직접 걸으면 카메라가 아바타를 다시 따라온다
      const len = Math.hypot(kx, ky) || 1;
      const step = 190 * dt;
      const nx = pl.x + (kx / len) * step;
      const ny = pl.y + (ky / len) * step;
      const cell = this.cellOfWorld(nx, ny);
      if (this.cellWalkable(cell.cx, cell.cy)) {
        pl.x = nx; pl.y = ny;
        pl.walking = true;
        pl.phase += dt * 10;
      } else {
        // 축 하나씩 시도
        const cx = this.cellOfWorld(nx, pl.y);
        const cyc = this.cellOfWorld(pl.x, ny);
        if (this.cellWalkable(cx.cx, cx.cy)) { pl.x = nx; pl.walking = true; pl.phase += dt * 10; }
        else if (this.cellWalkable(cyc.cx, cyc.cy)) { pl.y = ny; pl.walking = true; pl.phase += dt * 10; }
      }
      pl.dirX = kx / len;
      pl.dirY = ky / len;
    } else if (pl.path.length) {
      const t = pl.path[0];
      const dx = t.x - pl.x;
      const dy = t.y - pl.y;
      const d = Math.hypot(dx, dy);
      const speed = 250;
      if (d <= Math.max(3, speed * dt)) {
        pl.x = t.x; pl.y = t.y;
        pl.path.shift();
        if (!pl.path.length) {
          pl.walking = false;
          this.pendingPathMark = null;
          if (pl.pendingBooth) {
            const it = this.items.find((i) => i.game && i.game.slug === pl.pendingBooth);
            pl.pendingBooth = '';
            if (it) this.triggerBooth(it);
          }
        }
      } else {
        pl.x += (dx / d) * speed * dt;
        pl.y += (dy / d) * speed * dt;
        pl.dirX = dx / d;
        pl.dirY = dy / d;
        pl.walking = true;
        pl.phase += dt * 11;
      }
    } else {
      pl.walking = false;
    }

    this.updateNpcs(dt);

    // 말풍선
    this.bubbleTimer -= dt;
    if (this.bubbleTimer <= 0 && this.bubbleQueue.length) {
      this.bubbleTimer = 2.3;
      if (this.activeBubbles.length < 4) {
        const b = this.bubbleQueue[this.bubbleIdx % this.bubbleQueue.length];
        this.bubbleIdx++;
        if (!this.activeBubbles.some((a) => a.slug === b.slug)) {
          this.activeBubbles.push({ slug: b.slug, text: b.text, t: 0, dur: 5.0 });
        }
      }
    }
    for (const b of this.activeBubbles) b.t += dt;
    this.activeBubbles = this.activeBubbles.filter((b) => b.t < b.dur);

    // 부스 바운스 감쇠
    for (const it of this.items) if (it.bounce > 0) it.bounce = Math.max(0, it.bounce - dt * 2.6);

    // 벚꽃잎
    for (const p of this.petals) {
      p.x += (p.vx + Math.sin(this.time * 0.9 + p.a) * 8) * dt;
      p.y += p.vy * dt;
      p.a += p.spin * dt;
      if (p.y > WORLD.maxY) { p.y = WORLD.minY; p.x = WORLD.minX + ((p.x * 13.7) % (WORLD.maxX - WORLD.minX) + (WORLD.maxX - WORLD.minX)) % (WORLD.maxX - WORLD.minX); }
      if (p.x < WORLD.minX) p.x = WORLD.maxX;
    }

    // 스와이프 관성(손을 떼면 감속하며 미끄러지고, 광장 외곽 경계에 닿으면 그 축은 멈춘다)
    if (!this.camFixed && !this.panDragging && (this.panVel.x !== 0 || this.panVel.y !== 0)) {
      this.cam.x += this.panVel.x * dt;
      this.cam.y += this.panVel.y * dt;
      const hit = this.clampCam();
      if (hit.hitX) this.panVel.x = 0;
      if (hit.hitY) this.panVel.y = 0;
      const decay = Math.exp(-dt * PAN_FRICTION);
      this.panVel.x *= decay;
      this.panVel.y *= decay;
      if (Math.hypot(this.panVel.x, this.panVel.y) < PAN_MIN_SPEED) {
        this.panVel.x = 0; this.panVel.y = 0;
      }
    }

    // 모바일 카메라 추적 — 사용자가 드래그/관성으로 광장을 보는 중(followCam=false)에는 끌어당기지 않는다
    if (!this.camFixed && this.followCam && !this.panDragging) {
      const targetX = pl.x;
      const targetY = pl.y - 40;
      const k = Math.min(1, dt * FOLLOW_RATE);
      this.cam.x += (targetX - this.cam.x) * k;
      this.cam.y += (targetY - this.cam.y) * k;
      this.clampCam();
    }
  }

  // ------------------------------------------------------------------ draw
  private draw() {
    const ctx = this.ctx;
    const dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);

    // 배경 (하늘 대신 따뜻한 한지 그라디언트)
    const bg = ctx.createLinearGradient(0, 0, 0, this.H);
    bg.addColorStop(0, '#FDF5E6');
    bg.addColorStop(0.55, '#FAEEDB');
    bg.addColorStop(1, '#F4E3C8');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.W, this.H);

    // 부드러운 원형 빛무리
    const glow = ctx.createRadialGradient(this.W * 0.5, this.H * 0.42, 20, this.W * 0.5, this.H * 0.42, Math.max(this.W, this.H) * 0.72);
    glow.addColorStop(0, 'rgba(255, 250, 235, 0.85)');
    glow.addColorStop(1, 'rgba(255, 246, 233, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, this.W, this.H);

    // 월드 좌표계로 전환
    ctx.save();
    ctx.translate(this.W / 2, this.H / 2);
    ctx.scale(this.scale, this.scale);
    ctx.translate(-this.cam.x, -this.cam.y);

    // 1) 바닥 (캐시 블릿)
    if (this.groundCache) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.groundCache, WORLD.minX, WORLD.minY, WORLD.maxX - WORLD.minX, WORLD.maxY - WORLD.minY);
    }

    // 2) 무대 바닥 발광(아이템보다 아래)
    this.drawStageDais(ctx);

    // 3) 바닥 탭 목적지 표시
    if (this.pendingPathMark) {
      const m = this.pendingPathMark;
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 5);
      ctx.strokeStyle = `rgba(232, 106, 90, ${0.45 + 0.3 * pulse})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(m.x, m.y, 12 + pulse * 3, 6 + pulse * 1.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 4) 아이템(깊이 순: baseY)
    const drawables: { baseY: number; draw: () => void }[] = [];
    for (const it of this.items) {
      drawables.push({ baseY: it.baseY, draw: () => this.drawItem(ctx, it) });
    }
    // 아바타들
    const allAvatars: { baseY: number; draw: () => void }[] = [];
    for (const n of this.npcs) {
      allAvatars.push({
        baseY: n.y,
        draw: () => drawAvatar(ctx, n.style, n.x, n.y, 0.86, n.dirX, n.dirY, n.walking, n.phase, false, this.time),
      });
    }
    allAvatars.push({
      baseY: this.player.y,
      draw: () => drawAvatar(ctx, this.player.style, this.player.x, this.player.y, 0.92, this.player.dirX, this.player.dirY, this.player.walking, this.player.phase, true, this.time),
    });
    for (const a of allAvatars) drawables.push(a);
    drawables.sort((a, b) => a.baseY - b.baseY);
    for (const d of drawables) d.draw();

    // 5) 벚꽃잎
    for (const p of this.petals) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.a);
      ctx.fillStyle = `rgba(247, 182, 200, ${0.55 + p.s * 0.35})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.r, p.r * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 6) 등불 발광(가산 느낌)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const l of this.lanterns) {
      const pulse = 0.72 + 0.28 * Math.sin((this.time / 2.8) * Math.PI * 2 + l.phase);
      const rad = l.size * (1.25 + 0.15 * pulse);
      const g = ctx.createRadialGradient(l.x, l.y, 2, l.x, l.y, rad);
      g.addColorStop(0, `rgba(255, 214, 130, ${0.55 * pulse})`);
      g.addColorStop(0.45, `rgba(255, 190, 110, ${0.22 * pulse})`);
      g.addColorStop(1, 'rgba(255, 190, 110, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(l.x, l.y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.restore(); // 월드 좌표계 끝

    // 7) 화면 고정 오버레이 (배지·말풍선 — 글자가 또렷하게)
    this.drawOverlays(ctx);
  }

  private drawStageDais(ctx: CanvasRenderingContext2D) {
    const { x, y, rx, ry } = STAGE;
    ctx.save();
    // 무대 그림자
    ctx.fillStyle = 'rgba(110, 82, 52, 0.18)';
    ctx.beginPath(); ctx.ellipse(x, y + 12, rx + 12, ry + 8, 0, 0, Math.PI * 2); ctx.fill();
    // 바깥 단
    ctx.fillStyle = '#E7D3B1';
    ctx.strokeStyle = '#C6A97F';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.ellipse(x, y + 8, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // 안쪽 단
    ctx.fillStyle = '#F6E9D0';
    ctx.strokeStyle = '#D6BC93';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(x, y + 4, rx - 26, ry - 13, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // 따뜻한 발광
    const pulse = 0.75 + 0.25 * Math.sin((this.time / 2.8) * Math.PI * 2);
    const g = ctx.createRadialGradient(x, y + 2, 6, x, y + 2, rx - 30);
    g.addColorStop(0, `rgba(255, 226, 150, ${0.85 * pulse})`);
    g.addColorStop(0.6, `rgba(255, 208, 130, ${0.36 * pulse})`);
    g.addColorStop(1, 'rgba(255, 208, 130, 0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(x, y + 2, rx - 30, ry - 15, 0, 0, Math.PI * 2); ctx.fill();
    // 장식 점선 링
    ctx.strokeStyle = 'rgba(232, 106, 90, 0.35)';
    ctx.lineWidth = 3;
    ctx.setLineDash([9, 10]);
    ctx.beginPath(); ctx.ellipse(x, y + 6, rx - 14, ry - 7, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawShadow(ctx: CanvasRenderingContext2D, x: number, y: number, w: number) {
    const rx = Math.max(26, w * 0.42);
    ctx.save();
    ctx.fillStyle = 'rgba(80, 60, 40, 0.17)';
    ctx.beginPath(); ctx.ellipse(x, y - 2, rx, rx * 0.34, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(80, 60, 40, 0.12)';
    ctx.beginPath(); ctx.ellipse(x, y + 2, rx * 0.78, rx * 0.24, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  private drawItem(ctx: CanvasRenderingContext2D, it: Item) {
    const img = this.imgs[it.img];
    if (!img) return;
    if (it.kind === 'stage') {
      const bounce = it.bounce > 0 ? 1 + Math.sin(it.bounce * Math.PI) * 0.06 : 1;
      this.drawShadow(ctx, it.x, it.y + 2, it.w * 1.05);
      // 무대 기둥(뒤)
      ctx.save();
      ctx.fillStyle = '#9A6A47';
      ctx.strokeStyle = '#6C4229';
      ctx.lineWidth = 2;
      for (const sx of [-1, 1]) {
        const px = it.x + sx * (it.w * 0.40);
        ctx.beginPath();
        ctx.roundRect(px - 7, it.y - it.h + 24, 14, it.h - 24, 5);
        ctx.fill(); ctx.stroke();
      }
      ctx.restore();
      // 정자 지붕(뒤에 살짝 위로)
      const roof = this.imgs['roof_canopy'];
      if (roof) {
        const rw = it.w * 1.6;
        const rh = rw * (roof.naturalHeight / roof.naturalWidth);
        ctx.drawImage(roof, it.x - rw / 2, it.y - it.h + 6 - rh * 0.72, rw, rh);
      }
      // HOT 오락기(부스 스프라이트)
      ctx.save();
      ctx.translate(it.x, it.y);
      ctx.scale(bounce, bounce);
      ctx.drawImage(img, -it.w / 2, -it.h, it.w, it.h);
      ctx.restore();
      return;
    }

    if (it.kind === 'arch') {
      this.drawShadow(ctx, it.x, it.y - 4, it.w * 1.0);
      ctx.drawImage(img, it.x - it.w / 2, it.y - it.h, it.w, it.h);
      // 현판 "DD게임즈" (아치 스프라이트의 빈 목판 위에 나무 현판을 그려 넣는다)
      ctx.save();
      const px = it.x - it.w * 0.036;
      const py = it.y - it.h * 0.573;
      const pw = it.w * 0.305;
      const ph = it.w * 0.098;
      ctx.fillStyle = '#C79C63';
      ctx.strokeStyle = '#6C4229';
      ctx.lineWidth = Math.max(1.2, it.w * 0.012);
      ctx.beginPath();
      ctx.roundRect(px - pw / 2, py - ph / 2, pw, ph, ph * 0.22);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#4A2C17';
      ctx.font = `900 ${Math.round(it.w * 0.052)}px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('DD게임즈', px, py + 0.5);
      ctx.restore();
      return;
    }

    const bounce = it.bounce > 0 ? 1 + Math.sin(it.bounce * Math.PI) * 0.07 : 1;
    this.drawShadow(ctx, it.x, it.y, it.w);
    ctx.save();
    ctx.translate(it.x, it.y);
    ctx.scale(bounce, bounce);
    ctx.drawImage(img, -it.w / 2, -it.h, it.w, it.h);
    ctx.restore();
  }

  // ---------------------------------------------------------------- overlays
  private uiK(): number {
    return this.desktop ? 1.02 : 1.0;
  }

  private drawOverlays(ctx: CanvasRenderingContext2D) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const stage = this.items.find((i) => i.kind === 'stage');
    const booths = this.items.filter((i) => i.kind === 'booth');
    const board = this.items.find((i) => i.kind === 'board');
    const k = this.uiK();

    // 게시판 이름 푄
    if (board) {
      const top = this.w2s(board.x, board.y - board.h);
      ctx.font = `800 ${12.5 * k}px ${FONT_STACK}`;
      const label = '광장 게시판';
      const pw = ctx.measureText(label).width + 20 * k;
      this.roundRect(ctx, top.x - pw / 2, top.y - 7 * k - 22 * k, pw, 22 * k, 8 * k);
      ctx.fillStyle = 'rgba(62, 74, 82, 0.92)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(143, 227, 207, 0.75)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.fillStyle = '#FFF6E9';
      ctx.textAlign = 'center';
      ctx.fillText(label, top.x, top.y - 7 * k - 10.5 * k);
    }

    for (const it of [...booths, ...(stage ? [stage] : [])]) {
      if (!it.game) continue;
      const top = this.w2s(it.x, it.y - it.h);
      const isStage = it.kind === 'stage';
      const g = it.game;
      const isHot = g.slug === this.hotSlug;

      // --- 별점·오늘 플레이 pill
      const ratingTxt = `${g.stats.rating.toFixed(1)}`;
      const playsTxt = `오늘 ${g.stats.plays_1d}판`;
      ctx.font = `700 ${12 * k}px ${FONT_STACK}`;
      const w1 = ctx.measureText(ratingTxt).width;
      ctx.font = `600 ${11.5 * k}px ${FONT_STACK}`;
      const w2 = ctx.measureText(`· ${playsTxt}`).width;
      const pillW = 16 * k + 12 * k + w1 + 5 * k + w2 + 12 * k;
      const pillH = 22 * k;
      const pillY = isStage ? top.y - 16 * k : top.y - 34 * k;
      const pillX = top.x - pillW / 2;
      this.roundRect(ctx, pillX, pillY - pillH / 2, pillW, pillH, pillH / 2);
      ctx.fillStyle = isHot ? 'rgba(32, 40, 46, 0.92)' : 'rgba(44, 54, 60, 0.84)';
      ctx.fill();
      ctx.lineWidth = isHot ? 1.6 : 1.2;
      ctx.strokeStyle = isHot ? 'rgba(143, 227, 207, 0.95)' : 'rgba(255, 246, 233, 0.34)';
      ctx.stroke();
      // 별
      this.star(ctx, pillX + 12 * k, pillY + 0.5, 5.6 * k, '#FFD65C');
      ctx.fillStyle = '#FFF6E9';
      ctx.font = `700 ${12 * k}px ${FONT_STACK}`;
      ctx.textAlign = 'left';
      ctx.fillText(ratingTxt, pillX + 20 * k, pillY + 1);
      ctx.fillStyle = 'rgba(255, 246, 233, 0.86)';
      ctx.font = `600 ${11.5 * k}px ${FONT_STACK}`;
      ctx.fillText(`· ${playsTxt}`, pillX + 20 * k + w1 + 4 * k, pillY + 1.5);

      // --- 이름 현판
      const name = g.short;
      ctx.font = `800 ${12.5 * k}px ${FONT_STACK}`;
      const nw = ctx.measureText(name).width;
      const plateW = nw + 18 * k;
      const plateH = 22 * k;
      const plateY = isStage ? top.y + 8 * k : top.y - 10 * k;
      this.roundRect(ctx, top.x - plateW / 2, plateY - plateH / 2, plateW, plateH, 8 * k);
      ctx.fillStyle = 'rgba(122, 78, 49, 0.94)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 246, 233, 0.38)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = '#FFF6E9';
      ctx.textAlign = 'center';
      ctx.font = `800 ${12.5 * k}px ${FONT_STACK}`;
      ctx.fillText(name, top.x, plateY + 0.5);

      // 신규 배지
      if (!isHot && isNew(g.live_at, this.nowMs)) {
        const bx = top.x + plateW / 2 + 4 * k;
        this.roundRect(ctx, bx - 2 * k, plateY - 9 * k, 34 * k, 18 * k, 9 * k);
        ctx.fillStyle = '#E86A5A';
        ctx.fill();
        ctx.fillStyle = '#FFF6E9';
        ctx.font = `800 ${10 * k}px ${FONT_STACK}`;
        ctx.fillText('NEW', bx + 15 * k, plateY + 0.5);
      }

      // HOT 배지 (왕관 + 불꽃 + HOT)
      if (isHot) {
        const hy = pillY - 24 * k;
        const bw = 96 * k;
        const bh = 26 * k;
        const glow = 0.7 + 0.3 * Math.sin((this.time / 2.4) * Math.PI * 2);
        ctx.save();
        ctx.shadowColor = `rgba(143, 227, 207, ${0.85 * glow})`;
        ctx.shadowBlur = 14 * k;
        this.roundRect(ctx, top.x - bw / 2, hy - bh / 2, bw, bh, bh / 2);
        ctx.fillStyle = 'rgba(30, 40, 46, 0.95)';
        ctx.fill();
        ctx.restore();
        this.roundRect(ctx, top.x - bw / 2, hy - bh / 2, bw, bh, bh / 2);
        ctx.lineWidth = 2 * k;
        ctx.strokeStyle = `rgba(143, 227, 207, ${0.6 + 0.4 * glow})`;
        ctx.stroke();
        // 왕관
        this.crown(ctx, top.x - 30 * k, hy - 1 * k, 16 * k, '#FFD65C');
        // 불꽃
        this.flame(ctx, top.x - 12 * k, hy + 1 * k, 12 * k);
        ctx.fillStyle = '#8FE3CF';
        ctx.font = `900 ${13 * k}px ${FONT_STACK}`;
        ctx.textAlign = 'center';
        ctx.fillText('HOT', top.x + 16 * k, hy + 1 * k);
      }

      // --- 한줄평 말풍선 (HOT 무대는 배지와 겹쳐서 생략)
      const ab = isStage ? undefined : this.activeBubbles.find((b) => b.slug === g.slug);
      if (ab) {
        const fadeIn = Math.min(1, ab.t / 0.35);
        const fadeOut = Math.min(1, (ab.dur - ab.t) / 0.5);
        const alpha = Math.max(0, Math.min(fadeIn, fadeOut));
        const bobY = Math.sin(this.time * 2.4 + it.x * 0.02) * 3.2;
        const baseY = top.y - 62 * k - (isStage ? 56 * k : 0) + bobY;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.font = `700 ${12 * k}px ${FONT_STACK}`;
        const text = ab.text.length > 22 ? ab.text.slice(0, 21) + '…' : ab.text;
        const tw = ctx.measureText(text).width;
        const bw = tw + 22 * k;
        const bh = 28 * k;
        const bx = Math.max(12, Math.min(this.W - 12 - bw, top.x - bw / 2));
        const by = Math.max(10, baseY - bh);
        this.roundRect(ctx, bx, by, bw, bh, 12 * k);
        ctx.fillStyle = 'rgba(255, 250, 240, 0.97)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(138, 90, 59, 0.55)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        // 꼬리
        ctx.beginPath();
        const tailX = Math.max(bx + 16, Math.min(bx + bw - 16, top.x));
        ctx.moveTo(tailX - 6 * k, by + bh - 1);
        ctx.lineTo(tailX, by + bh + 8 * k);
        ctx.lineTo(tailX + 6 * k, by + bh - 1);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255, 250, 240, 0.97)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(138, 90, 59, 0.55)';
        ctx.beginPath();
        ctx.moveTo(tailX - 6 * k, by + bh);
        ctx.lineTo(tailX, by + bh + 8 * k);
        ctx.lineTo(tailX + 6 * k, by + bh);
        ctx.stroke();
        ctx.fillStyle = '#5B3A24';
        ctx.textAlign = 'center';
        ctx.font = `700 ${12 * k}px ${FONT_STACK}`;
        ctx.fillText(text, bx + bw / 2, by + bh / 2 + 1);
        ctx.restore();
      }
    }

    ctx.restore();
  }

  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  private star(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string) {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? r : r * 0.45;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = cx + Math.cos(a) * rad;
      const py = cy + Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  private crown(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, color: string) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx - w / 2, cy + w * 0.36);
    ctx.lineTo(cx - w / 2, cy - w * 0.22);
    ctx.lineTo(cx - w * 0.24, cy + w * 0.06);
    ctx.lineTo(cx, cy - w * 0.42);
    ctx.lineTo(cx + w * 0.24, cy + w * 0.06);
    ctx.lineTo(cx + w / 2, cy - w * 0.22);
    ctx.lineTo(cx + w / 2, cy + w * 0.36);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  private flame(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    ctx.moveTo(0, -w * 0.62);
    ctx.bezierCurveTo(w * 0.52, -w * 0.1, w * 0.46, w * 0.42, 0, w * 0.46);
    ctx.bezierCurveTo(-w * 0.46, w * 0.42, -w * 0.5, -w * 0.05, 0, -w * 0.62);
    ctx.closePath();
    ctx.fillStyle = '#FF8A3D';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, -w * 0.16);
    ctx.bezierCurveTo(w * 0.26, w * 0.06, w * 0.22, w * 0.36, 0, w * 0.4);
    ctx.bezierCurveTo(-w * 0.22, w * 0.36, -w * 0.24, w * 0.06, 0, -w * 0.16);
    ctx.closePath();
    ctx.fillStyle = '#FFD65C';
    ctx.fill();
    ctx.restore();
  }

  // ------------------------------------------------------------------ public
  /** 딥링크: 해당 부스로 아바타를 옮기고 도착 시 상세를 연다 */
  focusBooth(slug: string) {
    const it = this.items.find((i) => i.game && i.game.slug === slug);
    if (!it) return;
    const arrival = (it as Item & { arrival?: Cell }).arrival;
    if (arrival) {
      const p = this.worldOfCell(arrival);
      this.player.x = p.x; this.player.y = p.y; this.player.path = []; this.player.walking = false;
      this.resumeFollow();
      this.cam.x = p.x; this.cam.y = p.y - 40; if (!this.camFixed) this.clampCam();
      this.triggerBooth(it);
    }
    if (this.reducedMotion) this.draw();
  }

  /** 상세 시트에서 "바로 플레이" 등에 쓸 표시용 */
  getHotSlug(): string { return this.hotSlug; }

  /** 보기 전환 후 캔버스 크기 재계산 */
  refreshSize() {
    if (this.loadDone) this.resize();
  }
}
