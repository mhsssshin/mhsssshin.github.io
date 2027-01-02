// 기와 푯말 프레임 캔버스 (섹터 색 깃발 틴트) — 125×236 재합성(지붕 축소 + 게시판 패널, 얇은 나무 테두리)
import { SECTORS, SIGNPOST, SectorDef } from './constants';

export interface FrameSet {
  normal: HTMLCanvasElement[];
  w: number;
  h: number;
}

function make(w: number, h: number): { c: HTMLCanvasElement; x: CanvasRenderingContext2D } {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d')!;
  return { c, x };
}

function tintFlag(ctx: CanvasRenderingContext2D, sec: SectorDef, w: number, h: number) {
  const f = SIGNPOST.flag;
  const fx = f.x * w, fy = f.y * h, fw = f.w * w, fh = f.h * h;
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = sec.color;
  ctx.fillRect(fx - 1, fy - 1, fw + 2, fh + 2);
  // 페넌트 윗면 하이라이트
  ctx.fillStyle = 'rgba(255,255,255,0.30)';
  ctx.beginPath();
  ctx.moveTo(fx, fy + 1);
  ctx.lineTo(fx + fw * 0.82, fy + fh * 0.36);
  ctx.lineTo(fx, fy + fh * 0.62);
  ctx.closePath();
  ctx.fill();
  // 아래쪽 그늘
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.beginPath();
  ctx.moveTo(fx, fy + fh * 0.72);
  ctx.lineTo(fx + fw * 0.82, fy + fh * 0.52);
  ctx.lineTo(fx + fw, fy + fh * 0.66);
  ctx.lineTo(fx + fw * 0.82, fy + fh * 0.92);
  ctx.lineTo(fx, fy + fh);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function buildFrames(img: HTMLImageElement): FrameSet {
  const w = SIGNPOST.fileW, h = SIGNPOST.fileH;
  const r = SIGNPOST.roof, p = SIGNPOST.panel;
  const normal: HTMLCanvasElement[] = [];
  for (const sec of SECTORS) {
    // 지붕(원본 상단) + 게시판 패널(원본 중앙, 창은 투명) 재합성 → 나무 테두리를 얇게
    const n = make(w, h);
    n.x.imageSmoothingEnabled = true;
    n.x.drawImage(img, r.sx, r.sy, r.sw, r.sh, r.dx, r.dy, r.dw, r.dh);
    n.x.drawImage(img, p.sx, p.sy, p.sw, p.sh, p.dx, p.dy, p.dw, p.dh);
    tintFlag(n.x, sec, w, h);
    normal.push(n.c);
  }
  return { normal, w, h };
}
