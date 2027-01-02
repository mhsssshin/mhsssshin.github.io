// DD 게임즈 C안 — 손그림 치비 캐릭터 스프라이트 정의·렌더 (2027-01-02)
// images CLI 생성 → scripts/process_char_art.py:
//   공통 캔버스 224×380(2×) · 정면 bbox 높이 368px · 발 baseline 캔버스 하단 6px 위 · 알파 WebP
//   (2027-01-02 비례 확대: 로컬 표시 높이 최대 ~210 CSS px = 모바일 DPR2 420 device px → 380px 캔버스로 선명)
// 기존 평면 도형 drawAvatar 는 전면 폐기하고 이 스프라이트 렌더만 사용한다.

export const CHAR_BASE = 'assets/hall/chars/';

/** 공통 스프라이트 캔버스(px) — process_char_art.py 와 동일해야 한다 */
export const CHAR_CANVAS = { w: 224, h: 380 } as const;
export const CHAR_BOTTOM_PAD = 6;
/** 캔버스(380px)가 화면에서 차지하는 높이(로컬 px). avatarScale 을 곱해 사용 */
export const CHAR_BASE_H = 68;
/** 캔버스 높이 대비 발끝(y)에서 머리 끝까지의 비율(위·아래 여백 제외) — 184/190 과 같은 값 */
export const CHAR_HEAD_RATIO = 1 - (2 * CHAR_BOTTOM_PAD) / CHAR_CANVAS.h;
/** scale 1.0 스프라이트 한 마리의 머리 끝 높이(px) = CHAR_BASE_H * CHAR_HEAD_RATIO */
export const CHAR_UNIT_H = CHAR_BASE_H * CHAR_HEAD_RATIO;

export interface CharSetDef {
  key: string;
  front: string;
  walk: string[];
  back?: string;
}

export const CHAR_SETS: Record<string, CharSetDef> = {
  player: {
    key: 'player',
    front: 'player_front.webp',
    walk: ['player_walk1.webp', 'player_walk2.webp', 'player_walk3.webp', 'player_walk4.webp'],
    back: 'player_back.webp',
  },
  sailor: {
    key: 'sailor',
    front: 'sailor_front.webp',
    walk: ['sailor_walk1.webp', 'sailor_walk2.webp', 'sailor_walk3.webp', 'sailor_walk4.webp'],
  },
  pink: {
    key: 'pink',
    front: 'pink_front.webp',
    walk: ['pink_walk1.webp', 'pink_walk2.webp', 'pink_walk3.webp', 'pink_walk4.webp'],
  },
  blue: {
    key: 'blue',
    front: 'blue_front.webp',
    walk: ['blue_walk1.webp', 'blue_walk2.webp', 'blue_walk3.webp', 'blue_walk4.webp'],
    back: 'blue_back.webp',
  },
  tee: {
    key: 'tee',
    front: 'tee_front.webp',
    walk: ['tee_walk1.webp', 'tee_walk2.webp', 'tee_walk3.webp', 'tee_walk4.webp'],
  },
};

/** NPC 로 돌아다니는 세트 키(플레이어 제외) */
export const NPC_KEYS = ['sailor', 'pink', 'blue', 'tee'];

export interface CharImages {
  front: HTMLImageElement;
  walk: HTMLImageElement[];
  back: HTMLImageElement | null;
}

export function charAssetUrls(): { key: string; kind: 'front' | 'walk' | 'back'; url: string }[] {
  const out: { key: string; kind: 'front' | 'walk' | 'back'; url: string }[] = [];
  for (const set of Object.values(CHAR_SETS)) {
    out.push({ key: set.key, kind: 'front', url: CHAR_BASE + set.front });
    set.walk.forEach((w, i) => out.push({ key: set.key, kind: 'walk', url: CHAR_BASE + w }));
    if (set.back) out.push({ key: set.key, kind: 'back', url: CHAR_BASE + set.back });
  }
  return out;
}

/** 걷기 사이클 프레임 인덱스(phase 는 걷는 동안 dt*11 씩 증가) */
export function walkFrameIndex(phase: number, count: number): number {
  return ((Math.floor(phase / (Math.PI / 2)) % count) + count) % count;
}

/**
 * 스프라이트 1장을 (x, y)=발밑 기준으로 그린다.
 * - scale: 1.0 기준 캔버스 높이 CHAR_BASE_H * scale (px)
 * - flip: 좌우 반전(왼쪽을 볼 때)
 * - bob: 위로 뜨는 오프셋(px, 걷기 바운스/숨쉬기)
 */
export function drawCharSprite(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | undefined | null,
  x: number,
  y: number,
  scale: number,
  flip: boolean,
  bob: number,
): boolean {
  if (!img || !img.naturalWidth) return false;
  const dh = CHAR_BASE_H * scale;
  const dw = dh * (img.naturalWidth / img.naturalHeight);
  const pad = (CHAR_BOTTOM_PAD / CHAR_CANVAS.h) * dh;
  const ty = y - dh + pad + bob;
  if (flip) {
    ctx.save();
    ctx.translate(x, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(img, -dw / 2, ty, dw, dh);
    ctx.restore();
  } else {
    ctx.drawImage(img, x - dw / 2, ty, dw, dh);
  }
  return true;
}
