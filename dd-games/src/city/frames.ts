// 기와 푯말 프레임 캔버스 (섹터 색 깃발 틴트 + 입주 대기 빈 푯말) — 258×384 (signpost_frame.webp 원본 크기)
import { FONT_STACK, SECTORS, SIGNPOST, SectorDef } from './constants';

export interface FrameSet {
  normal: HTMLCanvasElement[];
  vacant: HTMLCanvasElement[];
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
  const normal: HTMLCanvasElement[] = [];
  const vacant: HTMLCanvasElement[] = [];
  const b = SIGNPOST.board;
  const bx = b.x * w, by = b.y * h, bw = b.w * w, bh = b.h * h;
  for (const sec of SECTORS) {
    // 1) 일반 푯말 프레임(깃발 = 섹터 색)
    const n = make(w, h);
    n.x.drawImage(img, 0, 0, w, h);
    tintFlag(n.x, sec, w, h);
    normal.push(n.c);

    // 2) 입주 대기 빈 푯말: 점선 포스터 틀 + "+" + 문구, 위에 프레임을 덮는다
    const v = make(w, h);
    const ctx = v.x;
    // 게시판 바탕
    ctx.save();
    ctx.beginPath();
    const r = 5;
    ctx.moveTo(bx + r, by);
    ctx.arcTo(bx + bw, by, bx + bw, by + bh, r);
    ctx.arcTo(bx + bw, by + bh, bx, by + bh, r);
    ctx.arcTo(bx, by + bh, bx, by, r);
    ctx.arcTo(bx, by, bx + bw, by, r);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, by, 0, by + bh);
    g.addColorStop(0, '#FFFCF4');
    g.addColorStop(1, sec.soft);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.clip();
    // 은은한 빗금
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = sec.color;
    ctx.lineWidth = 1;
    for (let i = -bh; i < bw + bh; i += 14) {
      ctx.beginPath();
      ctx.moveTo(bx + i, by);
      ctx.lineTo(bx + i - bh, by + bh);
      ctx.stroke();
    }
    ctx.restore();
    // 점선 테두리
    ctx.save();
    ctx.strokeStyle = sec.color;
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([5.5, 4.5]);
    ctx.strokeRect(bx + 4.5, by + 4.5, bw - 9, bh - 9);
    ctx.restore();
    // "+" 원 + 문구
    const cx = bx + bw / 2, cy = by + bh / 2;
    ctx.save();
    ctx.fillStyle = sec.color;
    ctx.beginPath();
    ctx.arc(cx, cy - 26, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 3.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 7.5, cy - 26); ctx.lineTo(cx + 7.5, cy - 26);
    ctx.moveTo(cx, cy - 33.5); ctx.lineTo(cx, cy - 18.5);
    ctx.stroke();
    ctx.fillStyle = sec.dark;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 20px ${FONT_STACK}`;
    ctx.fillText('입주 대기', cx, cy + 14);
    ctx.font = `700 11px ${FONT_STACK}`;
    ctx.fillStyle = sec.dark;
    ctx.globalAlpha = 0.72;
    ctx.fillText('눌러서 게임 올리기', cx, cy + 36);
    ctx.restore();
    // 프레임(깃발 섹터 색) 덮어쓰기
    ctx.drawImage(n.c, 0, 0);
    vacant.push(v.c);
  }
  return { normal, vacant, w, h };
}
