/**
 * DD 게임즈 — 커버 3규격 클라이언트 검증·정규화 (16:9 가로 / 2:3 세로 CRT / 1:1 정사각)
 *
 * 브라우저에서 이미지를 읽어 비율·최소 크기를 검사한 뒤, 규격 캔버스(1280×720 · 800×1200 · 800×800)에
 * 가운데 크롭으로 그려 WebP(실패 시 PNG)로 다시 인코딩한다. → 항상 정확한 비율·3MB 이하로 업로드된다.
 */
export type CoverKind = 'wide' | 'portrait' | 'square';

export interface CoverSpec {
  kind: CoverKind;
  label: string;
  ratioLabel: string;
  w: number;
  h: number;
  ratio: number;
  minW: number;
  minH: number;
  hint: string;
}

export const COVER_SPECS: Record<CoverKind, CoverSpec> = {
  wide: {
    kind: 'wide', label: '가로 커버', ratioLabel: '16:9', w: 1280, h: 720, ratio: 16 / 9, minW: 640, minH: 360,
    hint: '오락실 목록·공유 카드용 · 1280×720 권장 (최소 640×360)',
  },
  portrait: {
    kind: 'portrait', label: '세로 CRT 커버', ratioLabel: '2:3', w: 800, h: 1200, ratio: 2 / 3, minW: 400, minH: 600,
    hint: '오락기 CRT 화면용 · 800×1200 권장 (최소 400×600)',
  },
  square: {
    kind: 'square', label: '정사각 커버', ratioLabel: '1:1', w: 800, h: 800, ratio: 1, minW: 400, minH: 400,
    hint: '정사각 썸네일용 · 800×800 권장 (최소 400×400)',
  },
};

export const COVER_MAX_SOURCE_BYTES = 3 * 1024 * 1024; // 3MB
export const COVER_MAX_OUTPUT_BYTES = 3 * 1024 * 1024;
export const COVER_RATIO_TOLERANCE = 0.02; // ±2%

export interface CoverResult {
  kind: CoverKind;
  blob: Blob;
  fileName: string;
  mime: string;
  width: number;
  height: number;
  bytes: number;
  previewUrl: string;
  sourceName: string;
  sourceWidth: number;
  sourceHeight: number;
}

export function formatBytes(n: number): string {
  if (!isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

async function decodeImage(file: File): Promise<{ w: number; h: number; draw: (ctx: CanvasRenderingContext2D, sx: number, sy: number, sw: number, sh: number, dw: number, dh: number) => void; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(file);
    return {
      w: bmp.width, h: bmp.height,
      draw: (ctx, sx, sy, sw, sh, dw, dh) => ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, dw, dh),
      close: () => { try { bmp.close(); } catch { /* noop */ } },
    };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('이미지를 읽지 못했어요'));
      im.src = url;
    });
    return {
      w: img.naturalWidth, h: img.naturalHeight,
      draw: (ctx, sx, sy, sw, sh, dw, dh) => ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh),
      close: () => URL.revokeObjectURL(url),
    };
  } catch (e) { URL.revokeObjectURL(url); throw e; }
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try { canvas.toBlob((b) => resolve(b), type, quality); } catch { resolve(null); }
  });
}

/** 커버 1장을 검사·정규화한다. 문제가 있으면 한국어 메시지의 Error를 던진다. */
export async function prepareCover(file: File, kind: CoverKind): Promise<CoverResult> {
  const spec = COVER_SPECS[kind];
  const t = (file.type || '').toLowerCase();
  if (!/^image\/(png|jpeg|jpg|webp)$/.test(t) && !/\.(png|jpe?g|webp)$/i.test(file.name || '')) {
    throw new Error(`${spec.label}(${spec.ratioLabel})는 PNG · JPG · WebP 이미지만 올릴 수 있어요`);
  }
  if (file.size > COVER_MAX_SOURCE_BYTES) {
    throw new Error(`${spec.label} 원본이 ${formatBytes(file.size)} 로 너무 커요 (최대 3 MB)`);
  }

  let img: Awaited<ReturnType<typeof decodeImage>>;
  try { img = await decodeImage(file); } catch { throw new Error('이미지를 읽지 못했어요 — PNG · JPG · WebP 파일인지 확인해 주세요'); }

  try {
    if (img.w < spec.minW || img.h < spec.minH) {
      throw new Error(`${spec.label}(${spec.ratioLabel})가 작아요 — ${img.w}×${img.h} (최소 ${spec.minW}×${spec.minH})`);
    }
    const ratio = img.w / img.h;
    const diff = Math.abs(ratio - spec.ratio) / spec.ratio;
    if (diff > COVER_RATIO_TOLERANCE) {
      const nearest = ratio > spec.ratio ? '더 가로로 길어요' : '더 세로로 길어요';
      throw new Error(`${spec.label}는 ${spec.ratioLabel} 비율이어야 해요 — 지금 이미지는 ${img.w}×${img.h} 로 ${nearest}`);
    }

    // 규격 캔버스에 가운데 크롭으로 그린다 (비율 오차 ±2% 이내라 크롭은 미세함)
    const canvas = document.createElement('canvas');
    canvas.width = spec.w; canvas.height = spec.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('브라우저가 캔버스를 지원하지 않아요');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    let sw = img.w, sh = img.h;
    if (ratio > spec.ratio) sw = Math.round(img.h * spec.ratio);
    else sh = Math.round(img.w / spec.ratio);
    const sx = Math.round((img.w - sw) / 2), sy = Math.round((img.h - sh) / 2);
    img.draw(ctx, sx, sy, sw, sh, spec.w, spec.h);

    let blob = await canvasToBlob(canvas, 'image/webp', 0.9);
    let mime = 'image/webp', ext = 'webp';
    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/png', 1);
      mime = 'image/png'; ext = 'png';
    }
    if (!blob) throw new Error('커버를 변환하지 못했어요 — 다른 이미지로 다시 시도해 주세요');
    if (blob.size > COVER_MAX_OUTPUT_BYTES) throw new Error(`${spec.label} 변환 결과가 3 MB 를 넘어요 — 조금 더 단순한 이미지를 써 주세요`);

    return {
      kind, blob, mime,
      fileName: `cover-${kind}.${ext}`,
      width: spec.w, height: spec.h, bytes: blob.size,
      previewUrl: URL.createObjectURL(blob),
      sourceName: file.name || spec.label,
      sourceWidth: img.w, sourceHeight: img.h,
    };
  } finally {
    img.close();
  }
}
