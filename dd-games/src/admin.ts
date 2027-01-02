/**
 * 관리자 심사함 (#admin) — 2027-01-02
 * - junsia694@gmail.com 관리자(dd_admins) Google 로그인 시에만 동작 (서버 RPC dd_is_admin 로 확인)
 * - 전체 dd_submissions + dd_qa_runs 목록 → 자동 QA 리포트 확인 → 승인(라이브 입점) / 반려(사유 필수)
 * - 승인/반려는 security definer RPC dd_review_submission 호출 (승인은 QA 통과 기록 필수)
 */
import { AuthClient, AuthSession } from './auth';
import { AI_TOOLS, GENRES } from './constants';
import { el, statusBadge } from './dom';
import {
  DdQaRunRow, DdSubmissionRow, SubmissionPayload,
  friendlyError, fmtDateTime, getAllQaRuns, getAllSubmissions, isAdmin, reviewSubmission, timeAgoKo,
} from './db';

export interface AdminHost {
  auth: AuthClient;
  toast(msg: string): void;
  openPlaza(): void;
  login(next: 'admin'): void;
  onDataChanged(): void;
}

const ACTIVE_ORDER: Record<string, number> = { draft: 0, submitted: 0, pending: 0, qa_running: 1, qa_passed: 2, in_review: 2, qa_failed: 3, approved: 4, rejected: 5 };

function fmtMB(n: number | null | undefined): string {
  const v = Number(n) || 0;
  if (!v) return '—';
  return v >= 1024 * 1024 ? `${(v / 1024 / 1024).toFixed(2)} MB` : `${(v / 1024).toFixed(0)} KB`;
}

function googleIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('g-logo');
  const paths: [string, string][] = [
    ['#EA4335', 'M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.6 2.4 30.2 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.2C12.5 13.4 17.8 9.5 24 9.5z'],
    ['#4285F4', 'M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.5 2.9-2.2 5.4-4.7 7.1l7.6 5.9c4.4-4.1 6.9-10.1 6.9-17.5z'],
    ['#FBBC05', 'M10.5 28.6C9.6 26.4 9 24 9 21.5s.6-4.9 1.5-7.1l-7.9-6.2C1 11.4 0 16.3 0 21.5s1 10.1 2.6 13.3l7.9-6.2z'],
    ['#34A853', 'M24 48c6.2 0 11.4-2 15.2-5.5l-7.6-5.9c-2.1 1.4-4.8 2.3-7.6 2.3-6.2 0-11.5-3.9-13.5-9.3l-7.9 6.2C6.5 42.6 14.6 48 24 48z'],
  ];
  for (const [fill, d] of paths) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('fill', fill);
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

export class AdminPanel {
  private root: HTMLElement;
  private host: AdminHost;
  private session: AuthSession | null = null;
  private admin: boolean | null = null;
  private loading = false;
  private loadError = '';
  private subs: DdSubmissionRow[] = [];
  private qaRuns: DdQaRunRow[] = [];
  private needsLoad = true;
  private busyId = '';
  private actionError = '';
  private actionMsg = '';
  private reasonDraft: Record<string, string> = {};
  private reasonOpen: Record<string, boolean> = {};
  private noteDraft: Record<string, string> = {};

  constructor(host: AdminHost) {
    this.root = document.getElementById('adminRoot') as HTMLElement;
    this.host = host;
  }

  open() { void this.render(); }

  private async render() {
    const session = await this.host.auth.getSession();
    const changed = (session?.user.id || '') !== (this.session?.user.id || '');
    this.session = session;
    this.root.textContent = '';
    this.root.append(this.buildHead(session));

    if (!session) {
      this.admin = null;
      this.root.append(this.buildGate(
        '🔐', '관리자 심사함은 관리자 Google 로그인 후 이용할 수 있어요',
        'junsia694@gmail.com 계정으로 로그인하면 신청 건과 자동 QA 리포트를 확인하고 승인·반려할 수 있어요.',
        'Google로 로그인',
        () => this.host.login('admin'),
      ));
      return;
    }

    if (changed || this.admin === null) {
      this.loading = true;
      this.admin = null;
      this.renderLoading('관리자 권한 확인 중…');
      this.admin = await isAdmin(session.accessToken);
      this.loading = false;
      this.root.textContent = '';
      this.root.append(this.buildHead(session));
    }

    if (!this.admin) {
      this.root.append(this.buildGate(
        '🚫', '관리자 전용 화면이에요',
        `${session.user.email || '현재 계정'}은(는) 관리자(dd_admins)로 등록돼 있지 않아요. junsia694@gmail.com 계정으로 로그인해 주세요.`,
        '', null,
      ));
      return;
    }

    if (this.needsLoad && !this.loading) {
      this.loading = true;
      this.loadError = '';
      this.renderLoading('신청 건과 자동 QA 리포트를 불러오는 중…');
      try {
        const [subs, qa] = await Promise.all([
          getAllSubmissions(session.accessToken),
          getAllQaRuns(session.accessToken),
        ]);
        this.subs = subs || [];
        this.qaRuns = qa || [];
        this.needsLoad = false;
      } catch (e) {
        this.loadError = friendlyError(e);
      } finally {
        this.loading = false;
      }
      this.root.textContent = '';
      this.root.append(this.buildHead(session));
    }

    if (this.loadError) {
      const err = el('div', 'form-error');
      err.append(el('strong', '', '불러오지 못했어요'), el('span', '', this.loadError));
      const retry = el('button', 'btn btn-soft btn-sm', '다시 시도');
      retry.type = 'button';
      retry.addEventListener('click', () => { this.needsLoad = true; void this.render(); });
      err.append(retry);
      this.root.append(err);
      return;
    }

    this.root.append(this.buildSummary());
    if (this.actionError) {
      const e = el('div', 'form-error');
      e.append(el('strong', '', '처리하지 못했어요'), el('span', '', this.actionError));
      this.root.append(e);
    }
    if (this.actionMsg) {
      const ok = el('div', 'form-result');
      ok.textContent = this.actionMsg;
      this.root.append(ok);
    }

    const sorted = [...this.subs].sort((a, b) => {
      const oa = ACTIVE_ORDER[a.status] ?? 9, ob = ACTIVE_ORDER[b.status] ?? 9;
      if (oa !== ob) return oa - ob;
      return Date.parse(b.submitted_at) - Date.parse(a.submitted_at);
    });
    if (!sorted.length) {
      const empty = el('div', 'empty-soft');
      empty.append(el('b', '', '아직 신청된 게임이 없어요'));
      empty.append(el('span', '', '개발자 센터에서 게임이 신청되면 이곳에 자동 QA 리포트와 함께 나타나요.'));
      this.root.append(empty);
      return;
    }
    const list = el('div', 'review-list');
    for (const s of sorted) list.append(this.buildCard(s));
    this.root.append(list);
  }

  private renderLoading(text: string) {
    this.root.textContent = '';
    this.root.append(this.buildHead(this.session));
    this.root.append(el('p', 'panel-loading', text));
  }

  private buildHead(session: AuthSession | null): HTMLElement {
    const head = el('div', 'panel-head');
    const back = el('button', 'btn btn-ghost btn-sm panel-back', '← 오락실');
    back.type = 'button';
    back.addEventListener('click', () => this.host.openPlaza());
    const title = el('div', 'panel-title');
    title.append(el('h1', '', '관리자 심사함'), el('p', '', '신청 건 · 1차 자동 QA + 2차 AI_GW 심층 심사 리포트 확인 → 승인(라이브 입점) / 반려(사유 필수)'));
    head.append(back, title);
    if (session) {
      const user = el('div', 'panel-user');
      user.append(el('span', 'panel-avatar fallback', (session.user.nickname || 'A').slice(0, 1)));
      user.append(el('span', 'panel-user-mail', session.user.email || ''));
      head.append(user);
    }
    return head;
  }

  private buildGate(emoji: string, title: string, desc: string, btnText: string, onClick: (() => void) | null): HTMLElement {
    const card = el('div', 'gate-card');
    card.append(el('div', 'gate-emoji', emoji));
    card.append(el('h2', '', title));
    card.append(el('p', '', desc));
    if (onClick && btnText) {
      const gb = el('button', 'btn-google');
      gb.type = 'button';
      gb.append(googleIcon(), el('span', '', btnText));
      gb.addEventListener('click', onClick);
      card.append(gb);
    }
    return card;
  }

  private buildSummary(): HTMLElement {
    const wrap = el('div', 'review-summary');
    const count = (k: string) => this.subs.filter((s) => s.status === k).length;
    const chips: [string, string][] = [
      ['전체', String(this.subs.length)],
      ['심사 접수', String(count('submitted') + count('pending'))],
      ['QA 통과', String(count('qa_passed') + count('in_review'))],
      ['QA 실패', String(count('qa_failed'))],
      ['라이브', String(count('approved'))],
      ['반려', String(count('rejected'))],
    ];
    for (const [label, n] of chips) {
      const c = el('span', 'sum-chip');
      c.append(el('em', '', label), el('b', '', n));
      wrap.append(c);
    }
    return wrap;
  }

  private qaFor(submissionId: string): DdQaRunRow[] {
    return this.qaRuns.filter((q) => q.submission_id === submissionId);
  }

  private buildCard(s: DdSubmissionRow): HTMLElement {
    const pl = (s.game_payload || {}) as SubmissionPayload;
    const card = el('article', 'review-card');
    card.dataset.submission = s.id;
    card.dataset.status = s.status;

    const head = el('div', 'review-head');
    head.append(statusBadge(s.status));
    head.append(el('h3', 'review-title', pl.title || pl.slug || '(제목 없음)'));
    head.append(el('span', 'review-slug', `/${pl.slug || '—'}`));
    head.append(el('span', 'review-when', `${fmtDateTime(s.submitted_at)} 신청 · ${timeAgoKo(s.submitted_at)}`));
    card.append(head);

    const qas = this.qaFor(s.id);
    const hasPassed = qas.some((q) => q.passed);

    const info = el('dl', 'review-info');
    const add = (k: string, v: string | HTMLElement) => {
      info.append(el('dt', '', k));
      info.append(typeof v === 'string' ? el('dd', '', v) : makeDd(v, info));
    };
    const isZipBuild = !!(s.build_zip_path || s.submission_kind === 'zip' || s.build_version);
    if (isZipBuild) {
      const hosted = `https://ddgames-play.pages.dev/g/${pl.slug || '—'}/v${s.build_version ?? '—'}/`;
      add('빌드 버전', `v${s.build_version ?? '—'} · 불변 스냅샷${s.build_id ? '' : ' (빌드 미등록 — 임시 저장)'}`);
      add('빌드 파일', s.build_zip_path ? `build.zip · ${fmtMB(s.build_zip_bytes)} · 파일 ${s.build_file_count ?? '—'}개 · 압축 해제 ${fmtMB(s.build_uncompressed_bytes)}` : '—');
      add('격리 호스팅 URL', (() => {
        const a = el('a', '', hosted);
        a.href = hosted; a.target = '_blank'; a.rel = 'noopener'; a.className = 'review-link';
        return a;
      })());
      if (s.build_zip_sha256) add('SHA-256', s.build_zip_sha256.slice(0, 24) + '…');
      if (s.cover_wide_url || s.cover_portrait_url || s.cover_square_url) {
        const covers = el('div', 'review-covers');
        const cv = (label: string, url: string | null | undefined, cls: string) => {
          if (!url) return;
          const fig = el('figure', `review-cover ${cls}`);
          const img = el('img'); img.src = url; img.alt = `${label} 커버`; img.loading = 'lazy';
          fig.append(img, el('figcaption', '', label));
          covers.append(fig);
        };
        cv('가로 16:9', s.cover_wide_url, 'is-wide');
        cv('세로 2:3 CRT', s.cover_portrait_url, 'is-portrait');
        cv('정사각 1:1', s.cover_square_url, 'is-square');
        card.append(covers);
      }
    } else {
      add('플레이 URL (레거시)', (() => {
        const a = el('a', '', pl.play_url || '—');
        if (pl.play_url) { a.href = pl.play_url; a.target = '_blank'; a.rel = 'noopener'; a.className = 'review-link'; }
        return a;
      })());
    }
    add('장르 · 방향', `${GENRES[pl.genre] || pl.genre || '—'} · ${pl.orientation || 'any'}`);
    add('조작법', pl.controls || '—');
    add('AI 도구', (pl.ai_tools || []).map((t) => AI_TOOLS[t] || t).join(', ') || '—');
    add('제작자', pl.creator || '—');
    add('유튜브 리뷰 동의', pl.allow_youtube_review ? '동의' : '미동의');
    add('포스터 URL', pl.poster_url || '—');
    add('신청자', s.owner_id ? s.owner_id.slice(0, 8) + '…' : '—');
    if (pl.description) add('설명', pl.description);
    card.append(info);

    // ---- 자동 QA 리포트
    const qaBox = el('div', 'review-qa');
    qaBox.append(el('h4', '', `자동 QA · 2차 AI_GW 심층 심사 리포트 (${qas.length}건)`));
    if (!qas.length) {
      qaBox.append(el('p', 'qa-none', '자동 QA 기록이 없어요 — QA 실행 결과(dd_qa_runs)가 등록돼야 승인할 수 있어요.'));
    } else {
      qas.forEach((q, i) => {
        const run = el('div', 'qa-run' + (i === 0 ? ' is-latest' : ''));
        const line = el('div', 'qa-run-line');
        line.append(el('span', `qa-score ${q.passed ? 'is-pass' : 'is-fail'}`, `${q.score}점 · ${q.passed ? '통과' : '실패'}`));
        line.append(el('span', 'qa-chip', `FPS ${q.fps_avg != null ? Number(q.fps_avg).toFixed(1) : '—'}`));
        line.append(el('span', 'qa-chip', `콘솔 에러 ${q.console_errors}`));
        line.append(el('span', 'qa-chip', `로드 ${q.load_ms != null ? q.load_ms + 'ms' : '—'}`));
        line.append(el('span', `qa-chip ${q.mobile_ok ? 'is-ok' : 'is-ng'}`, q.mobile_ok ? '모바일 OK' : '모바일 NG'));
        line.append(el('span', 'qa-chip', `방향 ${q.orientation_detected || '—'}`));
        line.append(el('span', 'qa-when', `${fmtDateTime(q.checked_at)} · ${q.runner}`));
        run.append(line);
        // ---- 2차 AI_GW 심층 심사 리포트 (report_json.tier2) — 루브릭 v1.0
        const rep = (q.report_json || {}) as { tier2?: Tier2Report; stage?: string };
        if (rep && rep.tier2) {
          const t2box = buildTier2(rep.tier2, pl);
          if (t2box) run.append(t2box);
        }
        const det = el('details', 'qa-detail');
        det.append(el('summary', '', '상세 리포트 JSON 보기'));
        const pre = el('pre', 'qa-json', JSON.stringify(q.report_json, null, 2));
        det.append(pre);
        run.append(det);
        qaBox.append(run);
      });
    }
    card.append(qaBox);

    // ---- 처리 결과 / 액션
    if (s.status === 'rejected') {
      const rej = el('div', 'review-result is-rejected');
      rej.append(el('b', '', '반려됨'), el('span', '', `사유: ${s.reject_reason || '—'} · ${fmtDateTime(s.reviewed_at)}`));
      card.append(rej);
    } else if (s.status === 'approved') {
      const ok = el('div', 'review-result is-approved');
      ok.append(el('b', '', '라이브 입점 완료'), el('span', '', `${fmtDateTime(s.reviewed_at)} 승인 · 오락실에 노출 중`));
      const go = el('button', 'btn btn-ghost btn-sm', '오락실에서 보기');
      go.type = 'button';
      go.addEventListener('click', () => this.host.openPlaza());
      ok.append(go);
      card.append(ok);
    } else {
      const acts = el('div', 'review-actions');
      const slugLive = this.subs.some((x) => x.status === 'approved' && String(x.game_payload?.slug || '') === String(pl.slug || ''));
      const approveLabel = this.busyId === s.id ? '처리 중…'
        : isZipBuild
          ? (slugLive ? `승인 — v${s.build_version ?? '?'} 라이브 스위칭` : `승인 — 라이브 입점 (v${s.build_version ?? '?'})`)
          : '승인 (라이브 입점)';
      const approve = el('button', 'btn btn-primary', approveLabel);
      approve.type = 'button';
      approve.dataset.act = 'approve';
      approve.disabled = this.busyId === s.id || !hasPassed;
      if (!hasPassed) approve.title = '자동 QA 통과 기록이 있어야 승인할 수 있어요';
      approve.addEventListener('click', () => void this.doReview(s, 'approved'));
      const reject = el('button', 'btn btn-ghost', '반려 (사유 필수)');
      reject.type = 'button';
      reject.dataset.act = 'reject';
      reject.disabled = this.busyId === s.id;
      reject.addEventListener('click', () => {
        this.reasonOpen[s.id] = !this.reasonOpen[s.id];
        void this.render();
      });
      acts.append(approve, reject);
      if (!hasPassed) acts.append(el('span', 'qa-hint', 'QA 통과 기록이 있어야 승인할 수 있어요'));
      card.append(acts);

      if (this.reasonOpen[s.id]) {
        const rbox = el('div', 'reject-box');
        const ta = el('textarea', 'reject-input');
        ta.rows = 2; ta.maxLength = 300;
        ta.placeholder = '반려 사유 (필수 · 최대 300자) — 예: 모바일에서 실행되지 않아요';
        ta.value = this.reasonDraft[s.id] || '';
        ta.addEventListener('input', () => { this.reasonDraft[s.id] = ta.value; });
        const conf = el('button', 'btn btn-soft btn-sm', '반려 확정');
        conf.type = 'button';
        conf.dataset.act = 'reject-confirm';
        conf.disabled = this.busyId === s.id;
        conf.addEventListener('click', () => {
          const reason = ta.value.trim();
          if (!reason) { this.actionError = '반려 사유를 입력해 주세요.'; this.actionMsg = ''; void this.render(); return; }
          void this.doReview(s, 'rejected', reason);
        });
        rbox.append(ta, conf);
        card.append(rbox);
      }
    }
    return card;
  }

  private async doReview(s: DdSubmissionRow, decision: 'approved' | 'rejected', reason?: string) {
    const session = this.session;
    if (!session || this.busyId) return;
    this.busyId = s.id;
    this.actionError = '';
    this.actionMsg = '';
    void this.render();
    try {
      const res = await reviewSubmission(session.accessToken, s.id, decision, reason, undefined);
      const pl = s.game_payload || ({} as SubmissionPayload);
      if (decision === 'approved') {
        this.actionMsg = `✓ 승인 완료 — 「${pl.title || pl.slug}」이 라이브로 입점했어요${res.certificate_no ? ' (' + res.certificate_no + ')' : ''}. 「오락실에서 보기」로 새로고침하면 오락실에 반영돼요.`;
        this.host.toast('승인 완료 — 라이브 입점!');
        this.host.onDataChanged();
      } else {
        this.actionMsg = `반려 처리됨 — 「${pl.title || pl.slug}」 (사유: ${reason})`;
        this.host.toast('반려 처리했어요');
        delete this.reasonOpen[s.id];
        delete this.reasonDraft[s.id];
      }
      this.needsLoad = true;
    } catch (e) {
      this.actionError = friendlyError(e);
      this.actionMsg = '';
    } finally {
      this.busyId = '';
      await this.render();
    }
  }
}

/** <dl> 안에 요소를 넣을 때 dd 래퍼로 감싼다 */
function makeDd(child: HTMLElement, parent: HTMLElement): HTMLElement {
  const dd = el('dd');
  dd.append(child);
  return dd;
}

// ============================================================================
// 2차 AI_GW 심층 심사 (루브릭 v1.0) 리포트 — report_json.tier2
//   100점 6항목(참신성25·완성도25·첫30초15·비주얼모바일15·리플레이10·사운드손맛10)
//   + 레드플래그 3종 즉시 반려 + 종합 의견 + 유사도·차별점 + 뮤즈용 보너스 메모
//   AI 사용 감점 0점(메이커 뱃지로만 표시)
// ============================================================================
interface Tier2ScoreMeta { label?: string; max?: number }
interface Tier2RedFlag { type?: string; label?: string; detail?: string }
interface Tier2Report {
  rubric_version?: string;
  total?: number;
  scores?: Record<string, number>;
  score_labels?: Record<string, Tier2ScoreMeta>;
  red_flags?: Array<Tier2RedFlag | string>;
  verdict?: string;
  reason?: string;
  similar_games?: Array<{ title?: string; similarity?: string; note?: string }>;
  muse_memo?: { hook?: string; scenes?: Array<{ t?: string; desc?: string } | string> } | string;
  highlights?: string[];
  improvements?: string[];
  evidence?: { played_in_browser?: boolean; devices?: string[]; notes?: string };
  maker_badge?: string[];
  ai_tools?: string[];
  job_id?: string;
  engine?: string;
}

const TIER2_ORDER: [string, string, number][] = [
  ['originality', '참신성·차별점', 25],
  ['completeness', '완성도 — 버그·밸런스', 25],
  ['first30', '첫 30초 직관성', 15],
  ['visual_ui', '비주얼·모바일 UI', 15],
  ['replay', '리플레이 동기', 10],
  ['juice', '사운드·손맛(타격감)', 10],
];

const RED_FLAG_KO: Record<string, string> = {
  copycat: '기존 입점작 카피캣',
  malicious: '악성 리다이렉트·과다 광고/결제 유도·저작권 도용',
  harmful: '유해/선정적 콘텐츠',
};

function buildTier2(t2: Tier2Report, pl: SubmissionPayload): HTMLElement | null {
  if (!t2 || typeof t2 !== 'object') return null;
  const total = Number(t2.total) || 0;
  const redFlags: Array<Tier2RedFlag | string> = Array.isArray(t2.red_flags) ? t2.red_flags : [];
  const isPass = t2.verdict === 'pass' && redFlags.length === 0 && total >= 70;
  const verdictText = redFlags.length
    ? '즉시 반려 (레드플래그)'
    : isPass ? '통과 (승인 후보)' : '기준 미달 (70점 미만)';

  const box = el('div', `tier2 ${isPass ? 'is-pass' : 'is-reject'}`);
  const head = el('div', 'tier2-head');
  head.append(el('span', 'tier2-badge', '2차 AI_GW 심층 심사'));
  head.append(el('span', `tier2-verdict ${isPass ? 'is-pass' : 'is-reject'}`, `${verdictText} · ${total}/100`));
  const meta = [
    `루브릭 ${t2.rubric_version || 'v1.0'}`,
    t2.engine ? String(t2.engine) : '',
    t2.job_id ? 'job ' + String(t2.job_id).slice(0, 8) : '',
  ].filter(Boolean).join(' · ');
  head.append(el('span', 'tier2-when', meta));
  box.append(head);

  // 6항목 점수표
  const table = el('div', 'tier2-scores');
  for (const [key, label, max] of TIER2_ORDER) {
    const sm = t2.score_labels && t2.score_labels[key];
    const mx = sm && typeof sm.max === 'number' ? sm.max : max;
    const lab = (sm && sm.label) || label;
    const sc = Number(t2.scores && t2.scores[key]) || 0;
    const pct = Math.max(0, Math.min(100, Math.round((sc / Math.max(1, mx)) * 100)));
    const row = el('div', 'tier2-row');
    row.append(el('span', 'tier2-name', lab));
    const bar = el('span', 'tier2-bar');
    const fill = el('i', pct >= 80 ? 'is-hi' : pct >= 60 ? 'is-mid' : 'is-lo');
    fill.style.width = `${pct}%`;
    bar.append(fill);
    row.append(bar);
    row.append(el('span', 'tier2-pts', `${sc} / ${mx}`));
    table.append(row);
  }
  box.append(table);

  // 레드플래그 3종
  const red = el('div', `tier2-red ${redFlags.length ? 'has-flag' : 'is-clean'}`);
  if (!redFlags.length) {
    red.append(el('b', '', '🚩 레드플래그 0건'));
  } else {
    red.append(el('b', '', `🚩 레드플래그 ${redFlags.length}건 — 점수와 무관하게 즉시 반려`));
    const ul = el('ul', 'tier2-redlist');
    for (const r of redFlags) {
      const li = el('li');
      if (typeof r === 'string') li.textContent = r;
      else {
        const ko = r.label || (r.type ? RED_FLAG_KO[r.type] || r.type : '레드플래그');
        li.append(el('strong', '', `${ko}: `), el('span', '', r.detail || ''));
      }
      ul.append(li);
    }
    red.append(ul);
  }
  box.append(red);

  // 종합 의견
  if (t2.reason) {
    const rs = el('div', 'tier2-sec');
    rs.append(el('b', '', '종합 의견'), el('p', '', t2.reason));
    box.append(rs);
  }

  // 강점·개선 제안
  const listSec = (title: string, items: string[] | undefined) => {
    if (!Array.isArray(items) || !items.length) return;
    const sec = el('div', 'tier2-sec');
    sec.append(el('b', '', title));
    const ul = el('ul', 'tier2-bullets');
    for (const it of items) ul.append(el('li', '', String(it)));
    sec.append(ul);
    box.append(sec);
  };
  listSec('강점', t2.highlights);
  listSec('개선 제안', t2.improvements);

  // 유사도·차별점 (기존 입점작·심사 중 신청작 대비)
  if (Array.isArray(t2.similar_games) && t2.similar_games.length) {
    const sg = el('div', 'tier2-sec');
    sg.append(el('b', '', '유사도·차별점 (기존 입점작·심사 중 신청작 대비)'));
    const ul = el('ul', 'tier2-simlist');
    for (const g of t2.similar_games) {
      const li = el('li');
      li.append(el('strong', '', (g.title || '—') + (g.similarity ? ` · 유사도 ${g.similarity}` : '')));
      if (g.note) li.append(document.createTextNode(' — ' + g.note));
      ul.append(li);
    }
    sg.append(ul);
    box.append(sg);
  }

  // 뮤즈용 보너스 메모 (점수 외)
  const mm = typeof t2.muse_memo === 'string' ? { hook: t2.muse_memo, scenes: [] as Array<{ t?: string; desc?: string } | string> } : (t2.muse_memo || {});
  if (mm.hook || (Array.isArray(mm.scenes) && mm.scenes.length)) {
    const mbox = el('div', 'tier2-muse');
    mbox.append(el('div', 'tier2-muse-head', '🎬 뮤즈용 보너스 메모 (점수 외) · 한 줄 훅 + 쇼츠/소개 추천 장면'));
    if (mm.hook) mbox.append(el('p', 'tier2-hook', `“${mm.hook}”`));
    if (Array.isArray(mm.scenes) && mm.scenes.length) {
      const ul = el('ul', 'tier2-scenes');
      for (const sc of mm.scenes) {
        const li = el('li');
        if (typeof sc === 'string') li.textContent = sc;
        else {
          li.append(el('span', 'tier2-t', sc.t || '–'));
          li.append(el('span', 'tier2-sc', sc.desc || ''));
        }
        ul.append(li);
      }
      mbox.append(ul);
    }
    box.append(mbox);
  }

  // 바닥: AI 감점 0(메이커 뱃지) + 검증 근거
  const foot = el('div', 'tier2-foot');
  const tools = (t2.maker_badge && t2.maker_badge.length ? t2.maker_badge : (t2.ai_tools && t2.ai_tools.length ? t2.ai_tools : (pl.ai_tools || []))) as string[];
  foot.append(el('span', 'tier2-ai', `AI 사용 감점 0점 · 메이커 뱃지: ${tools.map((t) => AI_TOOLS[t] || t).join(', ') || '직접 제작'}`));
  if (t2.evidence && (t2.evidence.played_in_browser !== undefined || t2.evidence.notes)) {
    const ev = t2.evidence.played_in_browser ? '브라우저 실플레이 확인' : '브라우저 실플레이 미확인(소스·화면 분석)';
    if (t2.evidence.notes) {
      const det = el('details', 'tier2-evidence');
      det.append(el('summary', '', `검증 근거 · ${ev}`));
      det.append(el('p', '', t2.evidence.notes));
      if (Array.isArray(t2.evidence.devices) && t2.evidence.devices.length) {
        det.append(el('p', 'tier2-devices', '확인 화면: ' + t2.evidence.devices.join(' · ')));
      }
      foot.append(det);
    } else {
      foot.append(el('span', 'tier2-ev', ev));
    }
  }
  box.append(foot);
  return box;
}
