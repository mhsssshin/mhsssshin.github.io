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

const ACTIVE_ORDER: Record<string, number> = { pending: 0, qa_running: 1, qa_passed: 2, qa_failed: 3, approved: 4, rejected: 5 };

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
    title.append(el('h1', '', '관리자 심사함'), el('p', '', '신청 건 · 자동 QA 리포트 확인 → 승인(라이브 입점) / 반려(사유 필수)'));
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
      ['심사 대기', String(count('pending'))],
      ['QA 통과', String(count('qa_passed'))],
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
    add('플레이 URL', (() => {
      const a = el('a', '', pl.play_url || '—');
      if (pl.play_url) { a.href = pl.play_url; a.target = '_blank'; a.rel = 'noopener'; a.className = 'review-link'; }
      return a;
    })());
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
    qaBox.append(el('h4', '', `자동 QA 리포트 (${qas.length}건)`));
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
      const approve = el('button', 'btn btn-primary', this.busyId === s.id ? '처리 중…' : '승인 (라이브 입점)');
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
