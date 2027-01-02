export interface AvatarStyle {
  hair: string;
  hairStyle: 'short' | 'bob' | 'bun' | 'pigtail' | 'cap' | 'beanie';
  skin: string;
  outfit: string;
  accent: string;
  pants: string;
  shoe: string;
}

export const AVATAR_STYLES: AvatarStyle[] = [
  { hair: '#4A3B34', hairStyle: 'short', skin: '#FFE0C4', outfit: '#7FB77E', accent: '#FFF6E9', pants: '#5E6B78', shoe: '#4A3B34' },
  { hair: '#6C4229', hairStyle: 'bob', skin: '#FFE3CB', outfit: '#F2A7B8', accent: '#FFF6E9', pants: '#8A6C5A', shoe: '#5B3E2E' },
  { hair: '#2F3A41', hairStyle: 'bun', skin: '#FFE0C4', outfit: '#6CA6D9', accent: '#F4D06F', pants: '#4A5568', shoe: '#2F3A41' },
  { hair: '#8A5A3B', hairStyle: 'pigtail', skin: '#FFE3CB', outfit: '#B79CFF', accent: '#FFF6E9', pants: '#5A4A6B', shoe: '#4A3B34' },
  { hair: '#3A2E28', hairStyle: 'cap', skin: '#FFE0C4', outfit: '#F4D06F', accent: '#E86A5A', pants: '#4F6B8A', shoe: '#3A2E28' },
  { hair: '#5B4636', hairStyle: 'beanie', skin: '#FFE3CB', outfit: '#E86A5A', accent: '#FFF6E9', pants: '#6C5B7B', shoe: '#4A3B34' },
  { hair: '#2F3A41', hairStyle: 'short', skin: '#FFE3CB', outfit: '#8FE3CF', accent: '#3E4A52', pants: '#6C4229', shoe: '#3E4A52' },
  { hair: '#7A4A2E', hairStyle: 'bob', skin: '#FFE0C4', outfit: '#F7B6C8', accent: '#8A5A3B', pants: '#5E6B78', shoe: '#5B3E2E' },
  { hair: '#4A3B34', hairStyle: 'beanie', skin: '#FFE3CB', outfit: '#7FB77E', accent: '#F4D06F', pants: '#4A5568', shoe: '#4A3B34' },
  { hair: '#3A2E28', hairStyle: 'pigtail', skin: '#FFE0C4', outfit: '#6CA6D9', accent: '#FFF6E9', pants: '#8A5A3B', shoe: '#3A2E28' },
];

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  if (typeof (ctx as unknown as { roundRect?: unknown }).roundRect === 'function') {
    (ctx as unknown as { roundRect: (x: number, y: number, w: number, h: number, r: number) => void }).roundRect(x, y, w, h, r);
  } else {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }
}

/** (x, y) = 발밑 중심. 로컬 좌표 기준 키 ≈ 60. */
export function drawAvatar(
  ctx: CanvasRenderingContext2D,
  st: AvatarStyle,
  x: number,
  y: number,
  scale: number,
  dirX: number,
  dirY: number,
  walking: boolean,
  phase: number,
  isPlayer: boolean,
  time: number,
) {
  const swing = walking ? Math.sin(phase) * 4.2 : 0;
  const armSwing = walking ? Math.sin(phase) * 3.2 : 0;
  const bob = walking ? Math.abs(Math.sin(phase)) * 1.6 : Math.sin(time * 2.1 + x * 0.01) * 0.7;
  const facingUp = dirY < -0.5 && Math.abs(dirY) > Math.abs(dirX);
  const fx = Math.max(-1, Math.min(1, dirX)) * 3.0;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  // 바닥 그림자
  ctx.fillStyle = 'rgba(70,52,36,0.22)';
  ctx.beginPath();
  ctx.ellipse(0, 0, 13.5, 5.2, 0, 0, Math.PI * 2);
  ctx.fill();

  if (isPlayer) {
    const pulse = 0.65 + 0.35 * Math.sin(time * 3.4);
    ctx.strokeStyle = `rgba(255, 196, 84, ${0.55 + 0.3 * pulse})`;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(0, 0.4, 15.5, 6.2, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.translate(0, -bob);

  // 다리
  ctx.fillStyle = st.pants;
  rr(ctx, -7.6 + swing * 0.55, -14, 6.6, 14, 3.1); ctx.fill();
  rr(ctx, 1.0 - swing * 0.55, -14, 6.6, 14, 3.1); ctx.fill();
  // 신발
  ctx.fillStyle = st.shoe;
  ctx.beginPath(); ctx.ellipse(-4.3 + swing * 0.55, -1.2, 4.3, 2.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(4.3 - swing * 0.55, -1.2, 4.3, 2.5, 0, 0, Math.PI * 2); ctx.fill();

  // 몸통(후드/니트)
  ctx.fillStyle = st.outfit;
  rr(ctx, -11.5, -37, 23, 26, 9.5); ctx.fill();
  // 주머니 포인트
  ctx.fillStyle = st.accent;
  ctx.globalAlpha = 0.9;
  rr(ctx, -5.2, -27, 10.4, 6.2, 3.1); ctx.fill();
  ctx.globalAlpha = 1;

  // 팔
  ctx.fillStyle = st.outfit;
  rr(ctx, -16.2, -34 + armSwing, 6, 15.5, 3); ctx.fill();
  rr(ctx, 10.2, -34 - armSwing, 6, 15.5, 3); ctx.fill();
  ctx.fillStyle = st.skin;
  ctx.beginPath(); ctx.arc(-13.2, -18.4 + armSwing, 3.0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(13.2, -18.4 - armSwing, 3.0, 0, Math.PI * 2); ctx.fill();

  // 머리
  ctx.fillStyle = st.skin;
  ctx.beginPath(); ctx.arc(0, -48.5, 14.6, 0, Math.PI * 2); ctx.fill();

  // 머리카락
  ctx.fillStyle = st.hair;
  if (facingUp) {
    ctx.beginPath(); ctx.arc(0, -48.5, 15.2, 0, Math.PI * 2); ctx.fill();
  } else {
    ctx.beginPath(); ctx.arc(0, -50, 15.4, Math.PI * 1.02, Math.PI * 1.98); ctx.fill();
    rr(ctx, -15.2 + fx * 0.7, -57.5, 30.4, 10.5, 5.4); ctx.fill();
  }
  if (st.hairStyle === 'bob') {
    rr(ctx, -16.6, -53, 6.2, 17, 3); ctx.fill();
    rr(ctx, 10.4, -53, 6.2, 17, 3); ctx.fill();
  } else if (st.hairStyle === 'bun') {
    ctx.beginPath(); ctx.arc(0, -66.5, 6.0, 0, Math.PI * 2); ctx.fill();
  } else if (st.hairStyle === 'pigtail') {
    ctx.beginPath(); ctx.arc(-16.5, -45.5, 5.2, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(16.5, -45.5, 5.2, 0, Math.PI * 2); ctx.fill();
  } else if (st.hairStyle === 'cap') {
    ctx.fillStyle = st.accent;
    ctx.beginPath(); ctx.arc(0, -53.5, 15.6, Math.PI, 0); ctx.fill();
    rr(ctx, -16, -55, 32, 4.2, 2); ctx.fill();
    rr(ctx, fx >= 0 ? 4 : -22, -54, 18, 4.4, 2.2); ctx.fill();
  } else if (st.hairStyle === 'beanie') {
    ctx.fillStyle = st.accent;
    ctx.beginPath(); ctx.arc(0, -53.5, 15.8, Math.PI * 0.95, Math.PI * 2.05); ctx.fill();
    rr(ctx, -16.2, -56.5, 32.4, 6.4, 3.2); ctx.fill();
    ctx.fillStyle = st.hair;
    ctx.beginPath(); ctx.arc(0, -70, 4.6, 0, Math.PI * 2); ctx.fill();
  }

  if (!facingUp) {
    // 눈
    ctx.fillStyle = '#3A2E28';
    ctx.beginPath(); ctx.arc(-5.1 + fx, -46.6, 2.0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(5.1 + fx, -46.6, 2.0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.arc(-4.4 + fx, -47.3, 0.7, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(5.8 + fx, -47.3, 0.7, 0, Math.PI * 2); ctx.fill();
    // 볼
    ctx.fillStyle = 'rgba(244,140,140,0.5)';
    ctx.beginPath(); ctx.ellipse(-8.6 + fx, -42.2, 2.9, 1.8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(8.6 + fx, -42.2, 2.9, 1.8, 0, 0, Math.PI * 2); ctx.fill();
    // 입
    ctx.strokeStyle = '#8A4B3C';
    ctx.lineWidth = 1.3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(fx * 0.8, -41.4, 2.6, Math.PI * 0.18, Math.PI * 0.82);
    ctx.stroke();
  }

  if (isPlayer) {
    // 내 아바타 표시 화살표
    const ay = -74 + Math.sin(time * 3.2) * 2.2;
    ctx.fillStyle = '#FF8A5C';
    ctx.strokeStyle = '#FFF6E9';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, ay + 7);
    ctx.lineTo(-5.4, ay - 2.5);
    ctx.lineTo(5.4, ay - 2.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}
