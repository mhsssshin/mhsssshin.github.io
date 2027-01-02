/**
 * DD 게임즈 — Supabase 실DB 클라이언트 (2027-01-02)
 *
 * - 의존성 0 경량 REST 클라이언트 (PostgREST /rest/v1). anon(publishable) 키 + 로그인 세션 JWT 사용.
 * - 원천 테이블(dd_games · dd_submissions · dd_qa_runs · dd_play_events · dd_reviews · dd_admins·v_dd_game_metrics)은
 *   전부 `dd_` 접두사 — 기존 leaderboards / game_feedback 과 무관하다.
 * - 오락실 본체: seed.json 하드코딩 없이 `dd_games`(status=live) + `v_dd_game_metrics` + `dd_reviews` 를 읽어
 *   Game[] 로 변환한다. 서비스 키(service_role)는 어디에도 쓰지 않는다 — RLS 가 권한을 강제한다.
 */
import { DD_SUPABASE_ANON_KEY, DD_SUPABASE_URL, AuthSession } from './auth';
import { Bubble, Game, GameOrientation, GameReview, SeedData } from './types';
import { GENRES } from './constants';

const BASE = DD_SUPABASE_URL.replace(/\/+$/, '');
const ANON = DD_SUPABASE_ANON_KEY;

export type SubmissionStatus = 'draft' | 'submitted' | 'pending' | 'qa_running' | 'qa_passed' | 'qa_failed' | 'in_review' | 'approved' | 'rejected';

export interface SubmissionPayload {
  slug: string;
  title: string;
  short?: string;
  tagline: string;
  description: string;
  genre: string;
  tags?: string[];
  controls: string;
  play_url: string;
  poster_url?: string | null;
  cover?: string | null;
  orientation: GameOrientation;
  ai_tools: string[];
  creator: string;
  allow_youtube_review: boolean;
  submission_kind?: 'zip' | 'url';
  build_version?: number | null;
}

export interface DdGameRow {
  id: string;
  slug: string;
  owner_id: string | null;
  title: string;
  short: string;
  tagline: string;
  description: string;
  genre: string;
  tags: string[] | null;
  controls: string;
  play_url: string;
  poster_url: string | null;
  cover: string | null;
  orientation: GameOrientation;
  ai_tools: string[] | null;
  creator: string;
  allow_youtube_review: boolean;
  certificate_no: string | null;
  status: string;
  weekly_pick: boolean;
  submission_id: string | null;
  approved_at: string;
  live_at: string;
  admin_note?: string | null;
  live_build_id?: string | null;
  build_version?: number | null;
  build_zip_path?: string | null;
  cover_wide_url?: string | null;
  cover_portrait_url?: string | null;
  cover_square_url?: string | null;
}

export interface DdMetricsRow {
  game_id: string;
  slug: string;
  plays_total: number;
  unique_players: number;
  avg_duration_sec: number;
  rating_avg: number;
  rating_count: number;
  plays_today: number;
  plays_7d: number;
  last_played_at: string | null;
}

export interface DdReviewRow {
  id: string;
  game_id: string;
  user_id: string;
  author_name: string;
  rating: number;
  comment: string | null;
  status: string;
  created_at: string;
}

export interface DdSubmissionRow {
  id: string;
  owner_id: string;
  game_payload: SubmissionPayload;
  status: SubmissionStatus;
  reject_reason: string | null;
  submitted_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
  admin_note: string | null;
  created_at: string;
  updated_at: string;
  submission_kind?: 'zip' | 'url';
  build_id?: string | null;
  build_version?: number | null;
  build_zip_path?: string | null;
  build_zip_sha256?: string | null;
  build_zip_bytes?: number | null;
  build_file_count?: number | null;
  build_uncompressed_bytes?: number | null;
  cover_wide_url?: string | null;
  cover_portrait_url?: string | null;
  cover_square_url?: string | null;
}

export interface SubmissionInsert {
  status?: 'draft' | 'submitted';
  game_payload: SubmissionPayload;
  submission_kind?: 'zip' | 'url';
  build_version?: number | null;
  build_zip_path?: string | null;
  build_zip_sha256?: string | null;
  build_zip_bytes?: number | null;
  build_file_count?: number | null;
  build_uncompressed_bytes?: number | null;
  cover_wide_url?: string | null;
  cover_portrait_url?: string | null;
  cover_square_url?: string | null;
}

export interface DdQaRunRow {
  id: string;
  submission_id: string;
  score: number;
  passed: boolean;
  fps_avg: number | null;
  console_errors: number;
  load_ms: number | null;
  mobile_ok: boolean;
  orientation_detected: string | null;
  report_json: Record<string, unknown>;
  runner: string;
  checked_at: string;
}

export class DbError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code = '') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface RestOpts {
  method?: string;
  token?: string | null;
  body?: unknown;
  prefer?: string;
  keepalive?: boolean;
}

async function rest<T = unknown>(path: string, opts: RestOpts = {}): Promise<T> {
  const token = opts.token || null;
  const headers: Record<string, string> = {
    apikey: ANON,
    Authorization: `Bearer ${token || ANON}`,
    Accept: 'application/json',
  };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.prefer) headers.Prefer = opts.prefer;
  let res: Response;
  try {
    res = await fetch(`${BASE}/rest/v1/${path}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      keepalive: !!opts.keepalive,
    });
  } catch (e) {
    throw new DbError('네트워크에 연결하지 못했어요', 0, 'NETWORK');
  }
  if (!res.ok) {
    let msg = '';
    let code = '';
    try {
      const j = (await res.json()) as { message?: string; code?: string; error_description?: string };
      msg = j.message || j.error_description || '';
      code = j.code || '';
    } catch { /* noop */ }
    throw new DbError(msg || `요청 실패 (${res.status})`, res.status, code);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  try { return JSON.parse(text) as T; } catch { return undefined as T; }
}

export function friendlyError(e: unknown): string {
  if (e instanceof DbError) {
    const m = e.message || '';
    if (e.code === 'NETWORK') return '네트워크에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.';
    if (e.status === 401 || e.status === 403 || /permission denied|row-level security|JWT/i.test(m)) {
      return `권한이 없어요. Google 로그인 상태를 확인해 주세요. (HTTP ${e.status}${e.code ? ' · ' + e.code : ''}${m ? ' · ' + m.slice(0, 90) : ''})`;
    }
    if (/duplicate key|unique constraint/i.test(m)) return '이미 같은 슬러그의 게임이 있거나 신청이 대기 중이에요.';
    if (m === 'QA_NOT_PASSED') return '자동 QA 통과 기록이 있어야 승인할 수 있어요.';
    if (m === 'REASON_REQUIRED') return '반려 사유를 입력해 주세요.';
    if (m === 'ALREADY_REVIEWED') return '이미 심사가 끝난 신청이에요.';
    if (m === 'ADMIN_ONLY') return '관리자만 할 수 있는 작업이에요.';
    if (m === 'SLUG_TAKEN') return '이 슬러그는 이미 다른 게임이 쓰고 있어요.';
    if (m === 'INVALID_SLUG') return '슬러그 형식이 올바르지 않아요 (영문 소문자·숫자·하이픈 2~30자).';
    if (m === 'SUBMISSION_NOT_FOUND') return '신청 건을 찾을 수 없어요.';
    if (m === 'BAD_BUILD_PATH') return '빌드 저장 경로가 올바르지 않아요. 다시 시도해 주세요.';
    if (m === 'BUILD_VERSION_REQUIRED') return '빌드 버전이 없어요. 다시 시도해 주세요.';
    if (m === 'OWNER_REQUIRED') return '로그인 세션을 확인해 주세요.';
    if (m === 'INVALID_PLAY_URL') return '플레이 주소가 올바르지 않아요.';
    return (m || '요청에 실패했어요') + ` (HTTP ${e.status}${e.code ? ' · ' + e.code : ''})`;
  }
  return '요청에 실패했어요. 잠시 후 다시 시도해 주세요.';
}

// ---------------------------------------------------------------- helpers
function svgEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const GENRE_TINT: Record<string, [string, string]> = {
  action: ['#F7D9CF', '#B23A32'],
  arcade: ['#CFECE2', '#1F7F6C'],
  puzzle: ['#E2DBF5', '#6757A8'],
  strategy: ['#D5E5F6', '#2F6DB3'],
  casual: ['#FADDE5', '#C85A78'],
  simulation: ['#D5EAD8', '#357A4F'],
  rhythm: ['#FDEBC0', '#9A6A00'],
  other: ['#EFE3D2', '#7A5A3C'],
};

/** 커버 이미지가 없는 게임용 파스텔 플레이스홀더 (data URI SVG) */
export function placeholderCover(title: string, genre: string): string {
  const [soft, dark] = GENRE_TINT[genre] || GENRE_TINT.other;
  const initial = (title || 'G').trim().slice(0, 1);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFF8EC"/><stop offset="1" stop-color="${soft}"/></linearGradient></defs>`
    + `<rect width="1280" height="720" fill="url(#g)"/>`
    + `<circle cx="1080" cy="120" r="170" fill="${soft}" opacity="0.75"/>`
    + `<circle cx="160" cy="620" r="210" fill="${soft}" opacity="0.55"/>`
    + `<rect x="40" y="40" width="1200" height="640" rx="36" fill="none" stroke="${dark}" stroke-opacity="0.45" stroke-width="8" stroke-dasharray="22 16"/>`
    + `<text x="640" y="420" text-anchor="middle" font-family="system-ui, 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif" font-size="230" font-weight="900" fill="${dark}" fill-opacity="0.85">${svgEscape(initial)}</text>`
    + `<text x="640" y="590" text-anchor="middle" font-family="system-ui, 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif" font-size="54" font-weight="800" fill="${dark}">${svgEscape(title.slice(0, 18))}</text>`
    + `</svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

export function timeAgoKo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '';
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

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fmtDuration(sec: number | null | undefined): string {
  const s = Number(sec) || 0;
  if (s < 60) return `${Math.round(s * 10) / 10}초`;
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return `${m}분 ${r}초 (${(s / 60).toFixed(1)}분)`;
}

// ---------------------------------------------------------------- public: live arcade data
export const HOT_WEIGHTS = { plays7d: 0.6, reviews7d: 0.25, rating: 0.15, min_plays: 10 };

/**
 * 오락실 라이브 데이터 — dd_games(status=live) + v_dd_game_metrics + dd_reviews(visible).
 * DB 가 비어 있으면 games: [] (빈 오락실 안내 UI).
 */
export async function loadLiveSeed(): Promise<SeedData> {
  const [rows, metrics, reviews] = await Promise.all([
    rest<DdGameRow[]>('dd_games?status=eq.live&select=*&order=live_at.desc'),
    rest<DdMetricsRow[]>('v_dd_game_metrics?select=*'),
    rest<DdReviewRow[]>('dd_reviews?status=eq.visible&select=*&order=created_at.desc&limit=200'),
  ]);
  const mByGame = new Map<string, DdMetricsRow>();
  for (const m of metrics || []) mByGame.set(m.game_id, m);
  const reviewsByGame = new Map<string, DdReviewRow[]>();
  for (const r of reviews || []) {
    if (!reviewsByGame.has(r.game_id)) reviewsByGame.set(r.game_id, []);
    reviewsByGame.get(r.game_id)!.push(r);
  }

  const games: Game[] = [];
  const bubbles: Bubble[] = [];
  (rows || []).forEach((row, idx) => {
    const m = mByGame.get(row.id);
    const rv = reviewsByGame.get(row.id) || [];
    const cover = row.cover || row.poster_url || placeholderCover(row.title, row.genre);
    const when = (iso: string) => timeAgoKo(iso);
    const list: GameReview[] = rv.slice(0, 10).map((r) => ({
      rating: Number(r.rating) || 0,
      text: r.comment || '',
      when: when(r.created_at),
    })).filter((r) => r.text);
    const g: Game = {
      id: row.id,
      slug: row.slug,
      title: row.title,
      short: row.short || row.title.slice(0, 14),
      tagline: row.tagline,
      description: row.description,
      genre: row.genre,
      tags: row.tags || [],
      controls: row.controls,
      ai_tools: row.ai_tools || [],
      creator: row.creator,
      cover,
      play_url: row.play_url,
      orientation: row.orientation || 'any',
      slot: idx,
      theme: 'arcade',
      live_at: row.live_at,
      weekly_pick: !!row.weekly_pick,
      allow_youtube_review: !!row.allow_youtube_review,
      certificate_no: row.certificate_no || '',
      stats: {
        rating: Number(m?.rating_avg) || 0,
        review_count: Number(m?.rating_count) || 0,
        plays_1d: Number(m?.plays_today) || 0,
        plays_7d: Number(m?.plays_7d) || 0,
        reviews_7d: 0,
        reactions: [],
      },
      reviews: list,
      preview_clip_url: null,
      preview_poster_url: row.poster_url || cover,
    };
    games.push(g);
    for (const r of rv.slice(0, 2)) {
      if (r.comment) bubbles.push({ slug: row.slug, text: r.comment });
    }
  });

  return {
    demo: false,
    generated_at: new Date().toISOString(),
    hot_weights: HOT_WEIGHTS,
    games,
    bubbles: bubbles.slice(0, 12),
  };
}

// ---------------------------------------------------------------- public: play events
export function newSessionKey(): string {
  const b = new Uint8Array(12);
  try { crypto.getRandomValues(b); } catch { for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256); }
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export interface PlayEventInput {
  gameId: string;
  sessionKey: string;
  event: 'start' | 'end' | 'ping';
  durationSec?: number | null;
  source?: string | null;
  userId?: string | null;
  token?: string | null;
}

/** dd_play_events INSERT — 익명(anon) 허용 · 실패해도 앱 동작엔 영향 없음 */
export async function postPlayEvent(ev: PlayEventInput): Promise<void> {
  const token = ev.token || null;
  const body = {
    game_id: ev.gameId,
    user_id: token && ev.userId ? ev.userId : null,
    session_key: ev.sessionKey,
    event: ev.event,
    duration_sec: ev.durationSec != null ? Math.max(0, Math.min(7200, Math.round(ev.durationSec))) : null,
    source: ev.source || null,
  };
  await rest('dd_play_events', {
    method: 'POST',
    token,
    body,
    // ※ resolution=ignore-duplicates 는 PostgREST 가 내부적으로 RETURNING 을 써서 SELECT 권한이 필요하다(익명 거부 401).
    //    세션키는 플레이마다 새로 만들므로 중복이 없어 return=minimal 만 쓴다.
    prefer: 'return=minimal',
    keepalive: true,
  });
}

// ---------------------------------------------------------------- public: reviews
export async function submitReview(
  token: string,
  gameId: string,
  userId: string,
  authorName: string,
  rating: number,
  comment: string,
): Promise<void> {
  await rest('dd_reviews?on_conflict=game_id,user_id', {
    method: 'POST',
    token,
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: {
      game_id: gameId,
      user_id: userId,
      author_name: authorName.slice(0, 40),
      rating,
      comment: comment || null,
      status: 'visible',
    },
  });
}

// ---------------------------------------------------------------- developer center
export async function isAdmin(token: string): Promise<boolean> {
  try {
    const v = await rest<boolean>('rpc/dd_is_admin', { method: 'POST', token, body: {} });
    return v === true;
  } catch { return false; }
}

export async function getLiveMetrics(): Promise<DdMetricsRow[]> {
  return rest<DdMetricsRow[]>('v_dd_game_metrics?select=*');
}

export async function getMyGames(token: string, userId: string): Promise<DdGameRow[]> {
  return rest<DdGameRow[]>(`dd_games?owner_id=eq.${encodeURIComponent(userId)}&select=*&order=approved_at.desc`, { token });
}

export async function getMySubmissions(token: string): Promise<DdSubmissionRow[]> {
  return rest<DdSubmissionRow[]>('dd_submissions?select=*&order=submitted_at.desc', { token });
}

export async function getMyQaRuns(token: string): Promise<DdQaRunRow[]> {
  return rest<DdQaRunRow[]>('dd_qa_runs?select=*&order=checked_at.desc', { token });
}

export async function createSubmission(token: string, userId: string, ins: SubmissionInsert): Promise<DdSubmissionRow> {
  // 같은 슬러그의 진행 중 신청이 있으면 친절하게 막는다 (draft/submitted/pending/qa_running/qa_passed/in_review)
  const existing = await rest<DdSubmissionRow[]>(
    `dd_submissions?owner_id=eq.${encodeURIComponent(userId)}&select=id,status,game_payload&order=submitted_at.desc&limit=50`,
    { token },
  );
  const dup = (existing || []).find((s) =>
    ['draft', 'submitted', 'pending', 'qa_running', 'qa_passed', 'in_review'].includes(s.status)
    && String(s.game_payload?.slug || '').toLowerCase() === String(ins.game_payload.slug || '').toLowerCase());
  if (dup) {
    throw new DbError(
      dup.status === 'draft'
        ? '같은 슬러그의 임시 저장이 있어요 — 신청 내역에서 불러와 이어서 제출해 주세요.'
        : '같은 슬러그의 신청이 이미 심사 중이에요',
      dup.status === 'draft' ? 409 : 409,
      dup.status === 'draft' ? 'DUPLICATE_DRAFT' : 'DUPLICATE_PENDING',
    );
  }
  return rest<DdSubmissionRow>('dd_submissions', {
    method: 'POST',
    token,
    prefer: 'return=representation',
    body: { owner_id: userId, ...ins },
  }).then((r) => (Array.isArray(r) ? r[0] : r) as DdSubmissionRow);
}

/** 임시 저장(draft) 행을 제출(submitted)로 전환하거나 초안을 수정한다 (RLS: 본인 + status='draft' 만) */
export async function updateDraftSubmission(token: string, id: string, patch: Partial<SubmissionInsert>): Promise<DdSubmissionRow> {
  const r = await rest<DdSubmissionRow[]>(`dd_submissions?id=eq.${encodeURIComponent(id)}&status=eq.draft`, {
    method: 'PATCH',
    token,
    prefer: 'return=representation',
    body: patch,
  });
  const row = Array.isArray(r) ? r[0] : (r as unknown as DdSubmissionRow);
  if (!row || !row.id) throw new DbError('임시 저장 신청을 찾지 못했어요 (이미 제출됐거나 삭제됨)', 404, 'DRAFT_NOT_FOUND');
  return row;
}

// ---------------------------------------------------------------- builds · storage (2027-01-03)
/** 다음 불변 빌드 버전 번호 (RPC dd_next_build_version · slug 전역 기준) */
export async function nextBuildVersion(token: string, slug: string): Promise<number> {
  const v = await rest<number>('rpc/dd_next_build_version', { method: 'POST', token, body: { p_slug: slug } });
  const n = Number(v);
  if (!isFinite(n) || n < 1) throw new DbError('버전 번호를 받지 못했어요', 500, 'BAD_VERSION');
  return Math.floor(n);
}

export const DD_STORAGE = { builds: 'dd-builds', covers: 'dd-covers' } as const;

/** 공개 버킷(dd-covers) 오브젝트 URL */
export function storagePublicUrl(bucket: string, path: string): string {
  return `${BASE}/storage/v1/object/public/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * 인증 세션으로 Storage 오브젝트 업로드. 경로 규칙: {owner_id}/{slug}/v{n}/{filename}
 * - replaceOrphan=true 이면, 앞선 실패한 업로드가 남긴 “아직 DB가 참조하지 않는” 고아 객체(409 Duplicate)를 지우고 다시 올린다.
 *   (승인·제출로 참조된 객체는 Storage RLS 가 삭제를 막는다 — 불변)
 */
export async function uploadStorageObject(
  bucket: string, path: string, blob: Blob, token: string, contentType: string, replaceOrphan = true,
): Promise<void> {
  const url = `${BASE}/storage/v1/object/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`;
  const put = async (): Promise<Response> => {
    try {
      return await fetch(url, {
        method: 'POST',
        headers: { apikey: ANON, Authorization: `Bearer ${token}`, 'Content-Type': contentType, 'x-upsert': 'false' },
        body: blob,
      });
    } catch {
      throw new DbError('네트워크에 연결하지 못했어요', 0, 'NETWORK');
    }
  };
  let res = await put();
  // Storage 는 중복을 HTTP 400 + 본문 statusCode 409("The resource already exists") 로 돌려준다.
  if (!res.ok && (res.status === 409 || res.status === 400) && replaceOrphan) {
    // 고아 객체 삭제 시도(RLS: 본인 폴더 + 미참조만) 후 한 번 더
    try { await fetch(url, { method: 'DELETE', headers: { apikey: ANON, Authorization: `Bearer ${token}` } }); } catch { /* noop */ }
    res = await put();
  }
  if (!res.ok) {
    let msg = '', code = '';
    try { const j = (await res.json()) as { message?: string; error?: string; statusCode?: string }; msg = j.message || j.error || ''; code = j.statusCode || j.error || ''; } catch { /* noop */ }
    throw new DbError(msg || `업로드 실패 (${res.status})`, res.status, code);
  }
}

// ---------------------------------------------------------------- admin review
export async function getAllSubmissions(token: string): Promise<DdSubmissionRow[]> {
  return rest<DdSubmissionRow[]>('dd_submissions?select=*&order=submitted_at.desc', { token });
}

export async function getAllQaRuns(token: string): Promise<DdQaRunRow[]> {
  return rest<DdQaRunRow[]>('dd_qa_runs?select=*&order=checked_at.desc', { token });
}

export interface ReviewResult {
  ok: boolean;
  decision: string;
  submission_id: string;
  game_id?: string;
  slug?: string;
  certificate_no?: string;
  reason?: string;
}

export async function reviewSubmission(
  token: string, submissionId: string, decision: 'approved' | 'rejected', reason?: string, note?: string,
): Promise<ReviewResult> {
  return rest<ReviewResult>('rpc/dd_review_submission', {
    method: 'POST',
    token,
    body: {
      p_submission_id: submissionId,
      p_decision: decision,
      p_reason: reason || null,
      p_note: note || null,
    },
  });
}

export async function attachQaRun(token: string, submissionId: string, result: Record<string, unknown>): Promise<unknown> {
  return rest('rpc/dd_attach_qa_run', {
    method: 'POST',
    token,
    body: { p_submission_id: submissionId, p_result: result },
  });
}

export function sessionToken(s: AuthSession | null): string | null {
  return s && s.accessToken ? s.accessToken : null;
}

export function genreOptions(): [string, string][] {
  return Object.entries(GENRES);
}
