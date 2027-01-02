/**
 * DD 게임즈 — .zip 빌드 클라이언트 검증 (의존성 0 · ZIP 중앙 디렉터리 파서)
 *
 * 크레이지게임즈·Poki 표준의 「불변 .zip 빌드 업로드」를 브라우저에서 업로드 전에 즉시 검사한다.
 *  - .zip 확장자 · 25MB 이하 · 실제 ZIP 시그니처
 *  - index.html 이 zip 루트에 존재(중첩 폴더 1겹이면 친절한 안내)
 *  - 정적 파일 화이트리스트(.html/.js/.css/.png/.webp/.jpg/.svg/.json/.mp3/.ogg/.wav/.woff2 + 안전한 정적 확장자)
 *  - 위험 확장자(.exe/.php/.sh/.bat …) · 경로 이탈(../) · 절대경로 · 암호화 zip · ZIP64 차단
 *  - 파일 수(≤600) · 압축 해제 총량(≤150MB, zip bomb 방지) · SHA-256
 */
export const BUILD_LIMITS = {
  maxZipBytes: 25 * 1024 * 1024,
  maxFiles: 600,
  maxUncompressedBytes: 150 * 1024 * 1024,
  maxPathLength: 180,
};

/** 업로드 허용 정적 파일 확장자 (화이트리스트) */
export const ALLOWED_EXT = [
  'html', 'htm', 'js', 'mjs', 'css', 'json', 'txt', 'map', 'wasm',
  'png', 'webp', 'jpg', 'jpeg', 'gif', 'svg', 'ico',
  'mp3', 'ogg', 'wav', 'mp4', 'webm',
  'woff2', 'woff', 'ttf', 'otf',
];

/** 실행·서버 스크립트 등 절대 금지 확장자 */
export const BLOCKED_EXT = [
  'exe', 'dll', 'msi', 'bat', 'cmd', 'com', 'scr', 'ps1', 'vbs', 'vbe', 'jsx', 'wsf', 'lnk', 'hta', 'jar',
  'php', 'phtml', 'phar', 'asp', 'aspx', 'jsp', 'jspx', 'cgi', 'pl', 'py', 'rb', 'sh', 'bash', 'zsh', 'app',
];

export interface ZipEntryInfo {
  name: string;
  size: number;
  compressed: number;
  dir: boolean;
}

export interface ZipReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  fileCount: number;
  totalUncompressed: number;
  compressedTotal: number;
  indexFound: boolean;
  files: ZipEntryInfo[];
  sha256: string;
  zipBytes: number;
  fileName: string;
}

const TD = new TextDecoder('utf-8');

function extOf(name: string): string {
  const base = name.slice(name.lastIndexOf('/') + 1);
  const i = base.lastIndexOf('.');
  if (i <= 0) return '';
  return base.slice(i + 1).toLowerCase();
}

function isJunk(name: string): boolean {
  return name.startsWith('__MACOSX/') || name.endsWith('.DS_Store') || name.startsWith('.DS_Store') || name.endsWith('/Thumbs.db') || name === 'Thumbs.db';
}

export function formatBytes(n: number): string {
  if (!isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  try {
    const d = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return '';
  }
}

/** ZIP 중앙 디렉터리 파싱 — 실패 시 throw(Error.message 는 사용자에게 보여줄 한국어) */
export function parseZipEntries(buf: ArrayBuffer): ZipEntryInfo[] {
  const v = new DataView(buf);
  const len = buf.byteLength;
  if (len < 22) throw new Error('ZIP 파일이 너무 작아요 (손상됐거나 빈 파일)');

  // End Of Central Directory (0x06054b50) — 끝에서 최대 65,557바이트 역방향 탐색
  let eocd = -1;
  const stop = Math.max(0, len - 65557);
  for (let i = len - 22; i >= stop; i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ZIP 형식이 아니에요 (중앙 디렉터리를 찾지 못했어요)');

  const diskNo = v.getUint16(eocd + 4, true);
  const cdDisk = v.getUint16(eocd + 6, true);
  const entriesDisk = v.getUint16(eocd + 8, true);
  const total = v.getUint16(eocd + 10, true);
  const cdSize = v.getUint32(eocd + 12, true);
  const cdOffset = v.getUint32(eocd + 16, true);
  if (diskNo !== 0 || cdDisk !== 0 || entriesDisk !== total) throw new Error('분할(멀티 디스크) ZIP은 지원하지 않아요');
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new Error('ZIP64(대용량) ZIP은 지원하지 않아요 — 일반 ZIP으로 다시 압축해 주세요');
  if (cdOffset + cdSize > len) throw new Error('ZIP 중앙 디렉터리가 손상됐어요');

  const entries: ZipEntryInfo[] = [];
  let p = cdOffset;
  for (let n = 0; n < total; n++) {
    if (p + 46 > len || v.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP 중앙 디렉터리 항목이 손상됐어요');
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const comp = v.getUint32(p + 20, true);
    const unco = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const nameBytes = new Uint8Array(buf, p + 46, nameLen);
    let name = TD.decode(nameBytes);
    if (!(flags & 0x0800)) {
      // UTF-8 플래그가 없어도 요즘 도구는 UTF-8 로 쓴다 — 유효 UTF-8 이면 그대로, 아니면 latin1 폴백
      try { name = new TextDecoder('utf-8', { fatal: true }).decode(nameBytes); }
      catch { name = new TextDecoder('latin1').decode(nameBytes); }
    }
    if (flags & 0x0001) throw new Error(`암호화(비밀번호) ZIP은 지원하지 않아요: ${name.slice(0, 60)}`);
    if (method !== 0 && method !== 8) throw new Error(`지원하지 않는 압축 방식(${method})이에요 — 표준 ZIP(Deflate/Store)으로 다시 압축해 주세요`);
    if (unco === 0xffffffff || comp === 0xffffffff) throw new Error('ZIP64 항목은 지원하지 않아요 — 일반 ZIP으로 다시 압축해 주세요');
    entries.push({ name, size: unco, compressed: comp, dir: name.endsWith('/') });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** .zip 파일 한 장을 검사해 리포트를 만든다 (네트워크 없음 · 브라우저 내부에서 끝) */
export async function inspectZipFile(file: File): Promise<ZipReport> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const report: ZipReport = {
    ok: false, errors, warnings, fileCount: 0, totalUncompressed: 0, compressedTotal: 0,
    indexFound: false, files: [], sha256: '', zipBytes: file.size, fileName: file.name || 'build.zip',
  };

  if (!/\.zip$/i.test(file.name || '')) errors.push('.zip 파일만 올릴 수 있어요 (지금 파일: ' + (file.name || '이름 없음') + ')');
  if (file.size <= 0) errors.push('빈 파일이에요');
  if (file.size > BUILD_LIMITS.maxZipBytes) errors.push(`파일이 너무 커요 — ${formatBytes(file.size)} (최대 25 MB)`);
  if (errors.length) return report;

  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  const sigOk = head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b
    && ((head[2] === 0x03 && head[3] === 0x04) || (head[2] === 0x05 && head[3] === 0x06) || (head[2] === 0x07 && head[3] === 0x08));
  if (!sigOk) {
    errors.push('ZIP 시그니처(PK)가 아니에요 — 확장자만 .zip 일 수 있어요');
    return report;
  }

  let entries: ZipEntryInfo[];
  try {
    entries = parseZipEntries(buf);
  } catch (e) {
    errors.push(e instanceof Error ? e.message : 'ZIP을 읽지 못했어요');
    return report;
  }

  report.sha256 = await sha256Hex(buf);

  const files: ZipEntryInfo[] = [];
  const blocked: string[] = [];
  const notAllowed: string[] = [];
  let totalUnco = 0;
  let totalComp = 0;
  let depthHint: string | null = null;

  for (const e of entries) {
    let name = e.name.replace(/\\/g, '/');
    if (isJunk(name)) { warnings.push(`불필요한 OS 파일은 무시돼요: ${name.slice(0, 60)}`); continue; }
    if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) { errors.push(`절대 경로는 넣을 수 없어요: ${name.slice(0, 60)}`); continue; }
    const segs = name.split('/');
    if (segs.some((s) => s === '..' || s === '.')) { errors.push(`경로 이탈(..)이 들어 있어요: ${name.slice(0, 60)}`); continue; }
    if (e.dir) continue;
    if (name.length > BUILD_LIMITS.maxPathLength) { errors.push(`파일 경로가 너무 길어요(>${BUILD_LIMITS.maxPathLength}자): ${name.slice(0, 50)}…`); continue; }

    totalUnco += e.size;
    totalComp += e.compressed;
    files.push({ name, size: e.size, compressed: e.compressed, dir: false });

    const ext = extOf(name);
    if (BLOCKED_EXT.includes(ext)) blocked.push(name);
    else if (!ALLOWED_EXT.includes(ext)) notAllowed.push(name);

    // 루트 index.html 이 없을 때 "폴더 한 겹" 패턴 감지용
    if (segs.length >= 2 && segs[1] === 'index.html' && /^[^/]+\/index\.html$/.test(name)) depthHint = segs[0];
  }

  report.files = files;
  report.fileCount = files.length;
  report.totalUncompressed = totalUnco;
  report.compressedTotal = totalComp;
  report.indexFound = files.some((f) => f.name === 'index.html');

  if (blocked.length) errors.push(`실행·서버 스크립트 파일은 올릴 수 없어요: ${blocked.slice(0, 3).join(', ')}${blocked.length > 3 ? ` 외 ${blocked.length - 3}개` : ''}`);
  if (notAllowed.length) errors.push(`허용되지 않은 파일 형식이에요(정적 파일만): ${notAllowed.slice(0, 4).map((n) => extOf(n) ? '.' + extOf(n) : n).join(', ')}${notAllowed.length > 4 ? ` 외 ${notAllowed.length - 4}개` : ''}`);

  if (!report.indexFound) {
    if (depthHint) errors.push(`zip 안에 「${depthHint}/」 폴더가 한 겹 더 있어요 — index.html 이 zip 루트에 오도록 폴더 안의 파일을 zip 최상단에 담아 주세요`);
    else errors.push('zip 루트에 index.html 이 없어요 — 게임의 시작 페이지 index.html 을 zip 최상단에 넣어 주세요');
  }
  if (files.length === 0) errors.push('게임 파일이 하나도 없어요');
  if (files.length > BUILD_LIMITS.maxFiles) errors.push(`파일이 너무 많아요 — ${files.length}개 (최대 ${BUILD_LIMITS.maxFiles}개)`);
  if (totalUnco > BUILD_LIMITS.maxUncompressedBytes) errors.push(`압축을 풀면 ${formatBytes(totalUnco)} 예요 — 최대 150 MB 를 넘을 수 없어요 (zip 폭탄 방지)`);

  if (warnings.length > 4) warnings.length = 4;
  if (errors.length > 6) errors.length = 6;
  report.ok = errors.length === 0;
  return report;
}

/** 테스트·미리보기용 빠른 요약 문구 */
export function zipSummary(r: ZipReport): string {
  return `${r.fileCount}개 파일 · 압축 해제 ${formatBytes(r.totalUncompressed)} · 원본 ${formatBytes(r.zipBytes)}`;
}
