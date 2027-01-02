/**
 * 개발자 센터 (#dev) — 2027-01-03  (.zip 빌드 업로드 · 커버 3규격 · 생명주기 타임라인 · AI 가이드)
 *
 * - 상단 「🤖 AI로 1분 만에 올리는 법」 가이드 카드: 3단계 칩 + 프롬프트 복사 버튼 + agent-guide.md · llms.txt 링크
 * - 내 게임 지표 대시보드: dd_games(owner) × v_dd_game_metrics × 최신 dd_qa_runs
 * - 신청 내역: dd_submissions + 불변 빌드(dd_builds) + 생명주기 타임라인
 *     등록 → 1차 자동 QA → 2차 AI 심사 → 최종 승인/반려 (+ 반려 사유 · 재제출 · 임시 저장 불러오기)
 * - 새 게임 신청 폼 (100% 파일 업로드 UI — URL 입력 없음)
 *     · 게임 빌드 .zip 드래그앤드롭/선택 → 클라이언트 즉시 검증(index.html 루트 · 25MB · 정적 화이트리스트 · 위험 확장자 차단)
 *     · 커버 3규격(16:9 가로 / 2:3 세로 CRT / 1:1 정사각) 업로드 + 즉시 미리보기
 *     · 임시 저장(draft) → 제출(submitted) → Supabase Storage 업로드 → dd_submissions INSERT + dd_builds 불변 스냅샷
 */
import { AuthClient, AuthSession } from './auth';
import { AI_TOOLS, GENRES } from './constants';
import { el, statusBadge } from './dom';
import {
  DD_STORAGE, DdGameRow, DdMetricsRow, DdQaRunRow, DdSubmissionRow, SubmissionInsert, SubmissionPayload,
  createSubmission, friendlyError, fmtDateTime, fmtDuration, getLiveMetrics, getMyGames, getMyQaRuns,
  getMySubmissions, nextBuildVersion, placeholderCover, storagePublicUrl, timeAgoKo, updateDraftSubmission,
  uploadStorageObject,
} from './db';
import { GameOrientation } from './types';
import { ZipReport, formatBytes as fmtZipBytes, inspectZipFile } from './zip';
import { COVER_SPECS, CoverKind, CoverResult, prepareCover, formatBytes as fmtCoverBytes } from './covers';

export interface DevHost {
  auth: AuthClient;
  toast(msg: string): void;
  openPlaza(): void;
  login(next: 'dev' | 'admin'): void;
}

/** AI 에이전트용 공개 가이드 (배포 루트의 정적 파일) */
export const AI_GUIDE_URL = 'https://ddgames-kr.pages.dev/agent-guide.md';
export const AI_LLMS_URL = 'https://ddgames-kr.pages.dev/llms.txt';

/** #dev 「AI 프롬프트 복사」 버튼이 클립보드에 넣는 문구 (그대로 복사) */
export const AI_PROMPT = [
  'https://ddgames-kr.pages.dev/agent-guide.md 를 먼저 읽고,',
  '지금 이 게임을 DD 게임즈 규격(.zip 루트 index.html · 25MB 이하 ·',
  '커버 3규격 16:9 / 2:3 / 1:1 · 콘솔 에러 0 · 모바일 대응)에 맞게',
  '빌드·검증·압축(game-build.zip)까지 끝내 줘.',
].join('\n');

const COVER_KINDS: CoverKind[] = ['wide', 'portrait', 'square'];

function slugify(title: string): string {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 26).replace(/-+$/g, '');
  return base.length >= 2 ? base : '';
}

function randomSlug(): string {
  return 'game-' + Math.random().toString(36).slice(2, 6);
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

type StepState = 'done' | 'active' | 'fail' | 'todo';
interface TimelineStep { label: string; state: StepState; sub: string; }

export class DevCenter {
  private root: HTMLElement;
  private host: DevHost;
  private session: AuthSession | null = null;
  private pendingGenre: string | null = null;
  private loading = false;
  private loadError = '';
  private games: DdGameRow[] = [];
  private subs: DdSubmissionRow[] = [];
  private qaRuns: DdQaRunRow[] = [];
  private metrics: DdMetricsRow[] = [];
  private formMsg: { kind: 'ok' | 'err'; text: string } | null = null;
  private submitting = false;
  private busyPhase: '' | 'saving' | 'uploading' | 'submitting' = '';
  private draft = {
    title: '', slug: '', tagline: '', genre: '', orientation: 'any' as GameOrientation,
    desc: '', controls: '', tags: '', ai: [] as string[], creator: '', consent: false,
  };
  private slugEdited = false;
  private needsLoad = true;
  private scrollToForm = false;
  // ---- 빌드(.zip) · 커버 3규격 상태 (렌더 사이 유지)
  private buildFile: File | null = null;
  private buildReport: ZipReport | null = null;
  private buildError = '';
  private covers: Record<CoverKind, CoverResult | null> = { wide: null, portrait: null, square: null };
  private coverErrors: Record<CoverKind, string> = { wide: '', portrait: '', square: '' };
  private coverBusy: CoverKind | '' = '';
  private draftId: string | null = null;
  private draftSlug: string | null = null;
  private copied = false;
  private copyTimer: number | null = null;

  constructor(host: DevHost) {
    this.root = document.getElementById('devRoot') as HTMLElement;
    this.host = host;
  }

  open(genre?: string | null) {
    if (genre && GENRES[genre]) this.pendingGenre = genre;
    void this.render();
  }

  /** 빈 층 CTA → 신청 폼 장르 미리 선택 */
  presetGenre(genre: string) {
    if (GENRES[genre]) this.pendingGenre = genre;
  }

  private async render() {
    const keepScroll = this.root.scrollTop;
    const session = await this.host.auth.getSession();
    const sessionChanged = (session?.user.id || '') !== (this.session?.user.id || '');
    this.session = session;
    if (sessionChanged) this.needsLoad = true;
    this.root.textContent = '';
    this.root.append(this.buildHead(session));

    if (!session) {
      this.root.append(this.buildGate());
      return;
    }
    if (this.needsLoad && !this.loading) {
      this.loading = true;
      this.loadError = '';
      this.root.append(el('p', 'panel-loading', '내 게임과 신청 내역을 불러오는 중…'));
      try {
        const uid = session.user.id;
        const token = session.accessToken;
        const [games, subs, qaRuns, metrics] = await Promise.all([
          getMyGames(token, uid), getMySubmissions(token), getMyQaRuns(token), getLiveMetrics(),
        ]);
        this.games = games || [];
        this.subs = subs || [];
        this.qaRuns = qaRuns || [];
        this.metrics = metrics || [];
        this.needsLoad = false;
      } catch (e) {
        this.loadError = friendlyError(e);
      } finally {
        this.loading = false;
      }
      // 로딩 중 다른 렌더가 겹치지 않게 다시 그린다
      this.root.textContent = '';
      this.root.append(this.buildHead(session));
    }
    if (this.loadError) {
      const err = el('div', 'form-error');
      err.append(el('strong', '', '데이터를 불러오지 못했어요'), el('span', '', this.loadError));
      const retry = el('button', 'btn btn-soft btn-sm', '다시 시도');
      retry.type = 'button';
      retry.addEventListener('click', () => { this.needsLoad = true; void this.render(); });
      err.append(retry);
      this.root.append(err);
      return;
    }
    this.root.append(this.buildAiGuideSection());
    this.root.append(this.buildMetricsSection());
    this.root.append(this.buildSubmissionsSection());
    this.root.append(this.buildFormSection());
    this.root.scrollTop = keepScroll;
    if (this.scrollToForm) {
      this.scrollToForm = false;
      const f = document.getElementById('devFormSection');
      if (f) f.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }

  private buildHead(session: AuthSession | null): HTMLElement {
    const head = el('div', 'panel-head');
    const back = el('button', 'btn btn-ghost btn-sm panel-back', '← 오락실');
    back.type = 'button';
    back.addEventListener('click', () => this.host.openPlaza());
    const title = el('div', 'panel-title');
    title.append(el('h1', '', '개발자 센터'), el('p', '', '내 게임 지표 · .zip 빌드 업로드 → 1차 QA → 2차 AI 심사 → 승인 → 라이브'));
    head.append(back, title);
    if (session) {
      const user = el('div', 'panel-user');
      if (session.user.avatarUrl) {
        const img = el('img', 'panel-avatar');
        img.src = session.user.avatarUrl; img.alt = ''; img.referrerPolicy = 'no-referrer';
        user.append(img);
      } else {
        user.append(el('span', 'panel-avatar fallback', (session.user.nickname || '나').slice(0, 1)));
      }
      user.append(el('span', 'panel-user-mail', session.user.email || ''));
      const out = el('button', 'btn-link', '로그아웃');
      out.type = 'button';
      out.addEventListener('click', async () => {
        await this.host.auth.signOut();
        this.needsLoad = true;
        this.games = []; this.subs = []; this.qaRuns = []; this.metrics = [];
        void this.render();
      });
      user.append(out);
      head.append(user);
    }
    return head;
  }

  private buildGate(): HTMLElement {
    const card = el('div', 'gate-card');
    card.append(el('div', 'gate-emoji', '🧑‍💻'));
    card.append(el('h2', '', '개발자 센터는 Google 로그인 후 이용할 수 있어요'));
    card.append(el('p', '', '로그인하면 내가 신청한 게임과 심사 상태, 라이브 입점 게임의 플레이·평점·자동 QA 지표를 볼 수 있어요.'));
    const gb = el('button', 'btn-google');
    gb.type = 'button';
    gb.append(googleIcon(), el('span', '', 'Google로 로그인'));
    gb.addEventListener('click', () => this.host.login('dev'));
    card.append(gb);
    return card;
  }

  // ------------------------------------------------------------------ 🤖 AI 가이드 카드
  private async copyPrompt(btn: HTMLButtonElement, stateEl: HTMLElement) {
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(AI_PROMPT);
        ok = true;
      }
    } catch { ok = false; }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = AI_PROMPT; ta.setAttribute('readonly', '');
        ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch { ok = false; }
    }
    this.copied = ok;
    btn.classList.toggle('is-copied', ok);
    btn.textContent = ok ? '✓ 복사됐어요!' : '📋 AI 프롬프트 복사';
    stateEl.hidden = false;
    stateEl.textContent = ok
      ? '복사됐어요! Claude Code · Cursor · Codex에 붙여넣어 보세요'
      : '복사가 막혔어요 — 아래 프롬프트를 길게 눌러 직접 복사해 주세요';
    stateEl.classList.toggle('is-err', !ok);
    if (ok) this.host.toast('복사됐어요! Claude Code · Cursor · Codex에 붙여넣어 보세요');
    if (this.copyTimer) window.clearTimeout(this.copyTimer);
    this.copyTimer = window.setTimeout(() => {
      this.copied = false;
      if (btn.isConnected) { btn.classList.remove('is-copied'); btn.textContent = '📋 AI 프롬프트 복사'; }
    }, 2600);
  }

  private buildAiGuideSection(): HTMLElement {
    const sec = el('section', 'ai-guide');
    sec.id = 'aiGuideCard';

    const head = el('div', 'ai-guide-head');
    head.append(el('span', 'ai-guide-emoji', '🤖'));
    const ht = el('div', 'ai-guide-ht');
    ht.append(el('h2', '', 'AI로 1분 만에 올리는 법'));
    ht.append(el('p', '', '프롬프트 한 번 붙여넣고, .zip 빌드와 커버 3장을 올리면 심사가 시작돼요.'));
    head.append(ht);
    sec.append(head);

    const steps = el('ol', 'ai-steps');
    const stepDefs: [string, string, string][] = [
      ['1', '프롬프트 복사', '아래 버튼 한 번'],
      ['2', 'AI에 붙여넣기', 'Claude Code · Cursor · Codex'],
      ['3', '파일 올리고 심사 요청', '.zip + 커버 3장'],
    ];
    for (const [no, t, d] of stepDefs) {
      const li = el('li', 'ai-step');
      li.append(el('span', 'ai-step-no', no));
      const body = el('div', 'ai-step-body');
      body.append(el('b', '', t), el('span', '', d));
      li.append(body);
      steps.append(li);
    }
    sec.append(steps);

    const box = el('div', 'ai-prompt-box');
    const chip = el('span', 'ai-prompt-tag', 'PROMPT');
    const pre = el('pre', 'ai-prompt-text', AI_PROMPT);
    box.append(chip, pre);
    const btn = el('button', 'btn btn-primary ai-copy-btn', '📋 AI 프롬프트 복사');
    btn.type = 'button'; btn.id = 'dCopyPrompt';
    const state = el('p', 'ai-copy-state');
    state.id = 'dCopyState'; state.hidden = true;
    btn.addEventListener('click', () => { void this.copyPrompt(btn, state); });
    box.append(btn, state);
    sec.append(box);

    const links = el('div', 'ai-guide-links');
    links.append(el('span', 'ai-guide-links-label', 'AI 에이전트용 가이드'));
    const a1 = el('a', '', 'agent-guide.md ↗'); a1.href = '/agent-guide.md'; a1.target = '_blank'; a1.rel = 'noopener';
    const a2 = el('a', '', 'llms.txt ↗'); a2.href = '/llms.txt'; a2.target = '_blank'; a2.rel = 'noopener';
    links.append(a1, el('span', 'dot', '·'), a2);
    sec.append(links);
    return sec;
  }

  // ------------------------------------------------------------------ 지표
  private latestQaFor(submissionId: string | null, slug?: string): DdQaRunRow | null {
    if (submissionId) {
      const hit = this.qaRuns.find((q) => q.submission_id === submissionId);
      if (hit) return hit;
    }
    if (slug) {
      const sub = this.subs.find((s) => String(s.game_payload?.slug || '') === slug);
      if (sub) return this.qaRuns.find((q) => q.submission_id === sub.id) || null;
    }
    return null;
  }

  private buildMetricsSection(): HTMLElement {
    const sec = el('section', 'panel-sec');
    const h = el('div', 'panel-sec-head');
    h.append(el('h2', '', '내 게임 지표'), el('span', 'panel-sec-sub', '라이브 입점 게임의 실측 플레이·평점·자동 QA'));
    sec.append(h);

    if (!this.games.length) {
      const empty = el('div', 'empty-soft');
      empty.append(el('b', '', '아직 라이브 입점한 게임이 없어요'));
      empty.append(el('span', '', '아래 「새 게임 신청」에서 .zip 빌드를 올리면 1차 QA → 2차 AI 심사 → 관리자 승인 후 이곳에 지표가 쌓여요.'));
      sec.append(empty);
      return sec;
    }

    const mByGame = new Map<string, DdMetricsRow>();
    for (const m of this.metrics) mByGame.set(m.game_id, m);

    for (const g of this.games) {
      const m = mByGame.get(g.id);
      const qa = this.latestQaFor(g.submission_id, g.slug);
      const card = el('article', 'dev-game');
      card.dataset.slug = g.slug;

      const top = el('div', 'dev-game-head');
      const img = el('img', 'dev-game-thumb');
      img.src = g.cover_wide_url || g.poster_url || g.cover || placeholderCover(g.title, g.genre);
      img.alt = '';
      const info = el('div', 'dev-game-info');
      const tline = el('div', 'dev-game-title');
      tline.append(el('b', '', g.title), statusBadge('approved'));
      if (g.build_version) {
        const vb = el('span', 'ver-chip', `v${g.build_version}`);
        vb.title = '현재 라이브 빌드 버전 (불변 스냅샷)';
        tline.append(vb);
      }
      info.append(tline);
      info.append(el('span', 'dev-game-sub', `${g.slug} · ${GENRES[g.genre] || g.genre}${g.certificate_no ? ' · ' + g.certificate_no : ''} · ${fmtDateTime(g.approved_at)} 입점`));
      top.append(img, info);
      const acts = el('div', 'dev-game-acts');
      const play = el('a', 'btn btn-play btn-sm', '▶ 바로 플레이 ↗');
      play.href = g.play_url; play.target = '_blank'; play.rel = 'noopener';
      acts.append(play);
      top.append(acts);
      card.append(top);

      const grid = el('div', 'metric-grid');
      const tile = (label: string, value: string, sub?: string) => {
        const t = el('div', 'metric-tile');
        t.append(el('span', 'metric-label', label), el('b', 'metric-value', value));
        if (sub) t.append(el('span', 'metric-sub', sub));
        grid.append(t);
      };
      tile('총 플레이', `${m?.plays_total ?? 0}회`);
      tile('오늘 플레이', `${m?.plays_today ?? 0}회`);
      tile('고유 플레이어', `${m?.unique_players ?? 0}명`);
      tile('평균 플레이타임', m && m.avg_duration_sec ? fmtDuration(m.avg_duration_sec) : '—', '플레이 종료 실측 평균');
      tile('평균 별점', m && m.rating_count ? `★ ${Number(m.rating_avg).toFixed(1)}` : '—', `${m?.rating_count ?? 0}건`);
      tile('최신 자동 QA', qa ? `${qa.score}점` : '—', qa ? (qa.passed ? '통과' : '실패') : 'QA 기록 없음');
      card.append(grid);

      if (qa) {
        const qbox = el('div', 'qa-brief');
        qbox.append(el('span', `qa-score ${qa.passed ? 'is-pass' : 'is-fail'}`, `${qa.score}점 · ${qa.passed ? 'QA 통과' : 'QA 실패'}`));
        qbox.append(el('span', 'qa-chip', `FPS ${qa.fps_avg != null ? Number(qa.fps_avg).toFixed(1) : '—'}`));
        qbox.append(el('span', 'qa-chip', `콘솔 에러 ${qa.console_errors}`));
        qbox.append(el('span', 'qa-chip', `로드 ${qa.load_ms != null ? qa.load_ms + 'ms' : '—'}`));
        qbox.append(el('span', `qa-chip ${qa.mobile_ok ? 'is-ok' : 'is-ng'}`, qa.mobile_ok ? '모바일 대응 OK' : '모바일 NG'));
        qbox.append(el('span', 'qa-chip', `방향 ${qa.orientation_detected || '—'}`));
        qbox.append(el('span', 'qa-when', `${timeAgoKo(qa.checked_at)} · ${qa.runner}`));
        card.append(qbox);
      }
      sec.append(card);
    }
    return sec;
  }

  // ------------------------------------------------------------------ 신청 내역 + 타임라인
  private buildSteps(s: DdSubmissionRow): TimelineStep[] {
    const st = s.status;
    const qas = this.qaRuns.filter((q) => q.submission_id === s.id);
    const t1 = qas.find((q) => !((q.report_json || {}) as { tier2?: unknown }).tier2) || null;
    const t2run = qas.find((q) => !!(((q.report_json || {}) as { tier2?: unknown }).tier2)) || null;
    const t2 = (t2run ? ((t2run.report_json || {}) as { tier2?: { total?: number; verdict?: string; red_flags?: unknown[] } }).tier2 : null) || null;
    const steps: TimelineStep[] = [];

    // 1) 등록
    if (st === 'draft') {
      steps.push({ label: '등록', state: 'active', sub: '임시 저장 — .zip 빌드와 커버 3장을 올리고 제출하세요' });
    } else if (s.submission_kind === 'zip' || s.build_zip_path) {
      const bits: string[] = [];
      if (s.build_version) bits.push(`빌드 v${s.build_version}`);
      if (s.build_zip_bytes) bits.push(fmtZipBytes(Number(s.build_zip_bytes)));
      if (s.build_file_count) bits.push(`파일 ${s.build_file_count}개`);
      steps.push({ label: '등록', state: 'done', sub: `.zip 제출 · ${bits.join(' · ') || '빌드 첨부'}` });
    } else {
      steps.push({ label: '등록', state: 'done', sub: '레거시 URL 제출' });
    }

    // 2) 1차 자동 QA
    if (st === 'draft' || st === 'submitted' || st === 'pending') {
      steps.push({ label: '1차 자동 QA', state: 'todo', sub: '대기 중 — 데스크톱·모바일 390×844 실측' });
    } else if (st === 'qa_running') {
      steps.push({ label: '1차 자동 QA', state: 'active', sub: '실측 중…' });
    } else if (st === 'qa_failed' || (t1 && !t1.passed)) {
      steps.push({ label: '1차 자동 QA', state: 'fail', sub: t1 ? `실패 · ${t1.score}점 — 콘솔 에러 ${t1.console_errors} · 모바일 ${t1.mobile_ok ? 'OK' : 'NG'}` : '실패 — 자동 QA 리포트를 확인하세요' });
    } else if (t1) {
      steps.push({ label: '1차 자동 QA', state: 'done', sub: `${t1.score}점 통과 · FPS ${t1.fps_avg != null ? Number(t1.fps_avg).toFixed(1) : '—'} · 에러 ${t1.console_errors}` });
    } else {
      steps.push({ label: '1차 자동 QA', state: st === 'approved' ? 'done' : 'active', sub: st === 'approved' ? '통과' : '결과 확인 중' });
    }

    // 3) 2차 AI 심사
    if (t2) {
      const verdict = t2.verdict === 'pass' ? '통과 권고' : t2.verdict === 'reject' ? '반려 권고' : String(t2.verdict || '완료');
      const flags = Array.isArray(t2.red_flags) ? t2.red_flags.length : 0;
      steps.push({ label: '2차 AI 심사', state: 'done', sub: `${t2.total ?? '—'}점 · ${verdict} · 레드플래그 ${flags}건` });
    } else if (st === 'in_review') {
      steps.push({ label: '2차 AI 심사', state: 'active', sub: '2차 AI 심층 심사 진행 중 (100점 루브릭)' });
    } else if (st === 'qa_passed') {
      steps.push({ label: '2차 AI 심사', state: 'active', sub: '1차 QA 통과 — 2차 AI 심층 심사 대기' });
    } else if (st === 'approved') {
      steps.push({ label: '2차 AI 심사', state: 'done', sub: '심사 완료' });
    } else {
      steps.push({ label: '2차 AI 심사', state: 'todo', sub: '1차 QA 통과 후 시작' });
    }

    // 4) 최종 승인
    if (st === 'approved') {
      steps.push({ label: '최종 승인', state: 'done', sub: s.build_version ? `승인 · 라이브 v${s.build_version} 스위칭 완료` : '승인 · 라이브 입점' });
    } else if (st === 'rejected') {
      steps.push({ label: '최종 승인', state: 'fail', sub: `반려 — ${s.reject_reason || '사유 없음'}` });
    } else if (st === 'in_review') {
      steps.push({ label: '최종 승인', state: 'active', sub: '관리자 최종 확인 중' });
    } else {
      steps.push({ label: '최종 승인', state: 'todo', sub: '관리자 최종 승인 대기' });
    }
    return steps;
  }

  private buildTimeline(s: DdSubmissionRow): HTMLElement {
    const ol = el('ol', 'tl');
    ol.dataset.submission = s.id;
    const steps = this.buildSteps(s);
    steps.forEach((step, i) => {
      const li = el('li', `tl-step is-${step.state}`);
      li.dataset.step = String(i + 1);
      const dot = el('span', 'tl-dot', step.state === 'done' ? '✓' : step.state === 'fail' ? '✕' : String(i + 1));
      const body = el('div', 'tl-body');
      body.append(el('b', 'tl-label', step.label), el('span', 'tl-sub', step.sub));
      li.append(dot, body);
      ol.append(li);
    });
    return ol;
  }

  private loadIntoForm(s: DdSubmissionRow, asDraft: boolean) {
    const pl = s.game_payload || ({} as SubmissionPayload);
    this.draft = {
      title: pl.title || '', slug: pl.slug || '', tagline: pl.tagline || '', genre: pl.genre || '',
      orientation: (pl.orientation as GameOrientation) || 'any', desc: pl.description || '',
      controls: pl.controls || '', tags: (pl.tags || []).join(', '), ai: [...(pl.ai_tools || [])],
      creator: pl.creator || this.session?.user.nickname || '', consent: !!pl.allow_youtube_review,
    };
    this.slugEdited = !!pl.slug;
    if (asDraft) { this.draftId = s.id; this.draftSlug = pl.slug || null; } else { this.draftId = null; this.draftSlug = null; }
    this.buildFile = null; this.buildReport = null; this.buildError = '';
    this.covers = { wide: null, portrait: null, square: null };
    this.coverErrors = { wide: '', portrait: '', square: '' };
    this.formMsg = null;
    this.scrollToForm = true;
    this.host.toast(asDraft ? '임시 저장을 불러왔어요 — 이어서 작성하세요' : '이전 신청 내용을 불러왔어요 — 새 버전으로 다시 제출하세요');
  }

  private buildSubmissionsSection(): HTMLElement {
    const sec = el('section', 'panel-sec');
    const h = el('div', 'panel-sec-head');
    h.append(el('h2', '', '신청 내역'), el('span', 'panel-sec-sub', `총 ${this.subs.length}건 · 등록 → 1차 QA → 2차 AI 심사 → 최종 승인`));
    sec.append(h);

    if (!this.subs.length) {
      const empty = el('div', 'empty-soft');
      empty.append(el('b', '', '아직 신청한 게임이 없어요'));
      empty.append(el('span', '', '아래 신청 폼에서 첫 .zip 빌드를 올려 보세요.'));
      sec.append(empty);
      return sec;
    }

    const list = el('div', 'sub-list');
    for (const s of this.subs) {
      const pl = s.game_payload || ({} as SubmissionPayload);
      const row = el('article', 'sub-row');
      row.dataset.submission = s.id;
      row.dataset.status = s.status;
      const qa = this.qaRuns.find((q) => q.submission_id === s.id) || null;
      const l1 = el('div', 'sub-row-top');
      l1.append(statusBadge(s.status));
      l1.append(el('b', 'sub-title', pl.title || pl.slug || '(제목 없음)'));
      l1.append(el('span', 'sub-slug', `/${pl.slug || '—'}`));
      if (s.build_version) l1.append(el('span', 'ver-chip', `v${s.build_version}`));
      l1.append(el('span', 'sub-when', fmtDateTime(s.submitted_at)));
      row.append(l1);
      const meta: string[] = [];
      if (pl.genre) meta.push(GENRES[pl.genre] || pl.genre);
      if (pl.orientation) meta.push(`방향 ${pl.orientation}`);
      if (qa) meta.push(`QA ${qa.score}점 ${qa.passed ? '통과' : '실패'}`);
      if (s.submission_kind === 'zip' && s.build_zip_bytes) meta.push(`.zip ${fmtZipBytes(Number(s.build_zip_bytes))}`);
      row.append(el('p', 'sub-meta', meta.join(' · ')));
      row.append(this.buildTimeline(s));
      if (s.status === 'rejected' && s.reject_reason) {
        row.append(el('p', 'sub-reject', `반려 사유: ${s.reject_reason}`));
      }
      if (s.status === 'approved') {
        row.append(el('p', 'sub-ok', `라이브 입점 완료${s.reviewed_at ? ' · ' + fmtDateTime(s.reviewed_at) : ''}`));
      }
      const acts = el('div', 'sub-acts');
      if (s.status === 'draft') {
        const b = el('button', 'btn btn-soft btn-sm', '불러와서 이어서 작성');
        b.type = 'button'; b.dataset.act = 'load-draft';
        b.addEventListener('click', () => { this.loadIntoForm(s, true); void this.render(); });
        acts.append(b);
      }
      if (s.status === 'qa_failed' || s.status === 'rejected') {
        const b = el('button', 'btn btn-soft btn-sm', s.status === 'rejected' ? '반려 사유 반영해 재제출' : '수정해서 재제출');
        b.type = 'button'; b.dataset.act = 'resubmit';
        b.addEventListener('click', () => { this.loadIntoForm(s, false); void this.render(); });
        acts.append(b);
        acts.append(el('span', 'sub-retry-hint', `새 버전 v${Number(s.build_version || 0) + 1} 으로 불변 스냅샷이 만들어져요`));
      }
      if (acts.childElementCount) row.append(acts);
      list.append(row);
    }
    sec.append(list);
    return sec;
  }

  // ------------------------------------------------------------------ 신청 폼 (.zip + 커버 3규격)
  private buildFormSection(): HTMLElement {
    const sec = el('section', 'panel-sec panel-sec-form');
    sec.id = 'devFormSection';
    const h = el('div', 'panel-sec-head');
    h.append(el('h2', '', '새 게임 신청'), el('span', 'panel-sec-sub', '.zip 빌드 + 커버 3규격 업로드 → 1차 QA → 2차 AI 심사 → 관리자 승인 → 라이브'));
    sec.append(h);

    const form = el('form', 'dev-form');
    form.id = 'devForm';
    form.noValidate = true;

    const msgBox = el('div', this.formMsg?.kind === 'ok' ? 'form-result' : 'form-error');
    msgBox.id = 'devFormMsg';
    msgBox.hidden = !this.formMsg;
    if (this.formMsg) msgBox.textContent = this.formMsg.text;
    form.append(msgBox);

    // ---- 기본 정보
    const fs1 = el('fieldset', 'fset');
    fs1.append(el('legend', '', '기본 정보'));

    const field = (labelText: string, inputEl: HTMLElement, hint?: string) => {
      const f = el('div', 'field');
      const lab = el('label', '', labelText);
      if (inputEl.id) lab.htmlFor = inputEl.id;
      f.append(lab, inputEl);
      if (hint) f.append(el('p', 'hint', hint));
      return f;
    };

    const titleIn = el('input'); titleIn.id = 'dTitle'; titleIn.type = 'text'; titleIn.maxLength = 40;
    titleIn.placeholder = '예: 별님 도넛 가게'; titleIn.autocomplete = 'off'; titleIn.value = this.draft.title;
    fs1.append(field('제목 *', titleIn));

    const slugIn = el('input'); slugIn.id = 'dSlug'; slugIn.type = 'text'; slugIn.maxLength = 30;
    slugIn.placeholder = 'my-game'; slugIn.autocomplete = 'off'; slugIn.spellcheck = false; slugIn.value = this.draft.slug;
    const slugField = field('슬러그 *', slugIn, '영문 소문자·숫자·하이픈 2~30자 · 게임 주소와 빌드 버전의 기준 (v1·v2…)');
    const slugAuto = el('button', 'btn-link', '제목에서 만들기');
    slugAuto.type = 'button';
    slugAuto.addEventListener('click', () => {
      slugIn.value = slugify(titleIn.value) || randomSlug();
      this.draft.slug = slugIn.value; this.slugEdited = true;
    });
    (slugField.querySelector('label') as HTMLElement).append(' ', slugAuto);
    fs1.append(slugField);

    const tagIn = el('input'); tagIn.id = 'dTagline'; tagIn.type = 'text'; tagIn.maxLength = 80;
    tagIn.placeholder = '한 줄 소개 (2~80자, 주소 금지)'; tagIn.autocomplete = 'off'; tagIn.value = this.draft.tagline;
    fs1.append(field('한 줄 소개 *', tagIn));

    const row1 = el('div', 'field-row');
    const genreSel = el('select'); genreSel.id = 'dGenre';
    const gph = el('option'); gph.value = ''; gph.textContent = '장르 선택'; gph.disabled = true;
    genreSel.append(gph);
    for (const [k, label] of Object.entries(GENRES)) {
      const o = el('option'); o.value = k; o.textContent = label; genreSel.append(o);
    }
    const initGenre = this.pendingGenre || this.draft.genre;
    if (initGenre && GENRES[initGenre]) genreSel.value = initGenre;
    else gph.selected = true;
    this.draft.genre = genreSel.value || '';
    this.pendingGenre = null;
    row1.append(field('장르 *', genreSel));

    const orientSel = el('select'); orientSel.id = 'dOrientation';
    const opts: [GameOrientation, string][] = [['any', '화면 비율 자동 (any)'], ['portrait', '세로 전용 (portrait)'], ['landscape', '가로 전용 (landscape)']];
    for (const [v, lab] of opts) { const o = el('option'); o.value = v; o.textContent = lab; orientSel.append(o); }
    orientSel.value = this.draft.orientation || 'any';
    row1.append(field('권장 방향 *', orientSel));
    fs1.append(row1);

    const descIn = el('textarea'); descIn.id = 'dDesc'; descIn.rows = 4; descIn.maxLength = 2000;
    descIn.placeholder = '어떤 게임인지, 무엇이 재미있는지 적어 주세요 (최대 2,000자)'; descIn.value = this.draft.desc;
    fs1.append(field('상세 설명 *', descIn));

    const ctrlIn = el('input'); ctrlIn.id = 'dControls'; ctrlIn.type = 'text'; ctrlIn.maxLength = 200;
    ctrlIn.placeholder = '예: 탭으로 점프, 길게 눌러 차지'; ctrlIn.autocomplete = 'off'; ctrlIn.value = this.draft.controls;
    fs1.append(field('조작법 *', ctrlIn));

    const tagsIn = el('input'); tagsIn.id = 'dTags'; tagsIn.type = 'text';
    tagsIn.placeholder = '한판승부, 타이밍 (쉼표 구분 · 선택 · 최대 5개)'; tagsIn.autocomplete = 'off'; tagsIn.value = this.draft.tags;
    fs1.append(field('태그 (선택)', tagsIn));
    form.append(fs1);

    // ---- 게임 빌드 (.zip)
    const fsZip = el('fieldset', 'fset');
    fsZip.append(el('legend', '', '게임 빌드 .zip *'));
    fsZip.append(this.buildZipField());
    form.append(fsZip);

    // ---- 커버 3규격
    const fsCover = el('fieldset', 'fset');
    fsCover.append(el('legend', '', '커버 3규격 *'));
    const coverIntro = el('p', 'hint cover-intro', '세 규격 모두 필요해요 — 올리면 규격 비율(±2%)을 검사해 정확한 크기의 WebP 로 자동 변환하고 미리보기를 보여줘요.');
    fsCover.append(coverIntro);
    const coverGrid = el('div', 'cover-grid');
    for (const kind of COVER_KINDS) coverGrid.append(this.buildCoverSlot(kind));
    fsCover.append(coverGrid);
    form.append(fsCover);

    // ---- 제작 정보
    const fs2 = el('fieldset', 'fset');
    fs2.append(el('legend', '', '제작 정보'));
    const aiField = el('div', 'field');
    aiField.append(el('label', '', 'AI 도구 * — 정직하게 표기해요 (AI 사용 감점 0점)'));
    const aiBox = el('div', 'chk-grid'); aiBox.id = 'dAiList';
    for (const [k, label] of Object.entries(AI_TOOLS)) {
      const lab = el('label', 'chk');
      const cb = el('input'); cb.type = 'checkbox'; cb.name = 'dAi'; cb.value = k;
      cb.checked = this.draft.ai.includes(k);
      lab.append(cb, document.createTextNode(' ' + label));
      aiBox.append(lab);
    }
    aiField.append(aiBox);
    fs2.append(aiField);

    const creatorIn = el('input'); creatorIn.id = 'dCreator'; creatorIn.type = 'text'; creatorIn.maxLength = 24;
    creatorIn.placeholder = '닉네임·스튜디오명 (1~24자)'; creatorIn.autocomplete = 'off';
    creatorIn.value = this.draft.creator || (this.session?.user.nickname || '');
    fs2.append(field('제작자 표시명 *', creatorIn));

    const consentLab = el('label', 'chk chk-row');
    const consentIn = el('input'); consentIn.type = 'checkbox'; consentIn.id = 'dReviewConsent';
    consentIn.checked = this.draft.consent;
    consentLab.append(consentIn, el('span', '', '승인 시 자동 QA 실플레이 클립·스크린샷·QA 점수를 로댕동 쇼츠·블로그 리뷰와 오락기 미리보기로 제작·게재하는 것에 동의합니다. (선택)'));
    fs2.append(consentLab);
    form.append(fs2);

    const note = el('div', 'qa-note');
    note.append(el('strong', '', '심사 안내'));
    note.append(el('span', '', '제출하면 불변 빌드 스냅샷(v{n})이 만들어지고 1차 자동 QA(데스크톱 + 모바일 390×844: 로드 시간 · 콘솔 에러 · FPS · 모바일 대응 · 방향) → 2차 AI 심층 심사(100점 루브릭) → 관리자 최종 승인 순으로 진행돼요. 업데이트는 새 버전(v2…)으로 올리면 기존 라이브는 그대로 유지되다가 승인 순간 원자적으로 교체돼요.'));
    form.append(note);

    const footer = el('div', 'submit-footer');
    footer.append(el('span', 'muted', '신청 1건 = 게임 1개 · 반려되면 사유를 반영해 새 버전으로 재제출할 수 있어요'));
    const btnRow = el('div', 'submit-btn-row');
    const draftBtn = el('button', 'btn btn-ghost', this.draftId ? '임시 저장 업데이트' : '임시 저장');
    draftBtn.type = 'button'; draftBtn.id = 'dSaveDraft';
    draftBtn.disabled = !!this.busyPhase;
    draftBtn.addEventListener('click', () => { this.bindForm(); void this.submit('draft'); });
    const submitBtn = el('button', 'btn btn-primary', this.busyPhase === 'uploading' ? '빌드 업로드 중…' : this.busyPhase ? '처리 중…' : '검수 요청 · 제출하기');
    submitBtn.type = 'submit'; submitBtn.id = 'dSubmit';
    submitBtn.disabled = !!this.busyPhase;
    btnRow.append(draftBtn, submitBtn);
    footer.append(btnRow);
    form.append(footer);

    // ---- 상태 동기화 (render 재호출에도 입력 유지)
    const sync = () => {
      this.draft.title = titleIn.value;
      this.draft.tagline = tagIn.value;
      this.draft.genre = genreSel.value;
      this.draft.orientation = orientSel.value as GameOrientation;
      this.draft.desc = descIn.value;
      this.draft.controls = ctrlIn.value;
      this.draft.tags = tagsIn.value;
      this.draft.ai = [...aiBox.querySelectorAll<HTMLInputElement>('input[name="dAi"]:checked')].map((c) => c.value);
      this.draft.creator = creatorIn.value;
      this.draft.consent = consentIn.checked;
      this.draft.slug = slugIn.value;
    };
    this.syncForm = sync;
    form.addEventListener('input', sync);
    form.addEventListener('change', sync);
    titleIn.addEventListener('blur', () => {
      if (!this.slugEdited && !slugIn.value.trim()) {
        const s = slugify(titleIn.value);
        if (s) { slugIn.value = s; this.draft.slug = s; }
      }
    });
    slugIn.addEventListener('input', () => { this.slugEdited = slugIn.value.length > 0; });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      sync();
      void this.submit('submit');
    });

    sec.append(form);
    return sec;
  }

  private syncForm: (() => void) | null = null;
  private bindForm() {
    if (this.syncForm) this.syncForm();
  }

  private buildZipField(): HTMLElement {
    const wrap = el('div', 'field zip-field');
    const r = this.buildReport;
    const zone = el('div', 'dropzone' + (r && r.ok ? ' has-file' : r && !r.ok ? ' has-error' : this.buildError ? ' has-error' : ''));
    zone.id = 'dZipDrop';
    zone.tabIndex = 0;
    zone.setAttribute('role', 'button');
    zone.setAttribute('aria-label', '게임 빌드 .zip 선택 또는 끌어다 놓기');

    const input = el('input', 'file-hidden');
    input.type = 'file'; input.id = 'dZipFile'; input.accept = '.zip,application/zip,application/x-zip-compressed';
    input.addEventListener('change', () => { const f = input.files && input.files[0] ? input.files[0] : null; void this.handleZipFile(f); });
    zone.append(input);

    if (r && r.ok && this.buildFile) {
      const card = el('div', 'zip-card');
      card.append(el('span', 'zip-ico', '📦'));
      const info = el('div', 'zip-card-info');
      info.append(el('b', 'zip-name', r.fileName));
      info.append(el('span', 'zip-sum', `${fmtZipBytes(r.zipBytes)} · 파일 ${r.fileCount}개 · 압축 해제 ${fmtZipBytes(r.totalUncompressed)}`));
      const chips = el('div', 'zip-chips');
      const c1 = el('span', 'zip-chip is-ok', '✓ index.html 루트');
      const c2 = el('span', 'zip-chip is-ok', '✓ 정적 파일만');
      const c3 = el('span', 'zip-chip is-ok', '✓ 25MB 이하');
      const c4 = el('span', 'zip-chip', `SHA-256 ${r.sha256.slice(0, 10)}…`);
      chips.append(c1, c2, c3, c4);
      info.append(chips);
      card.append(info);
      const swap = el('span', 'zip-swap', '다른 파일');
      card.append(swap);
      zone.append(card);
      if (r.warnings.length) {
        const wl = el('ul', 'zip-warnings');
        for (const w of r.warnings) wl.append(el('li', '', w));
        wrap.append(wl);
      }
    } else {
      const empty = el('div', 'dz-empty');
      empty.append(el('span', 'dz-ico', '⬆'));
      empty.append(el('b', '', '.zip 파일을 여기로 끌어다 놓거나 눌러서 선택'));
      empty.append(el('span', 'dz-sub', 'index.html 이 zip 루트에 있어야 해요 · 25MB 이하 · 정적 파일만 (.html .js .css .png .webp .jpg .svg .json .mp3 .ogg .wav .woff2 등)'));
      zone.append(empty);
    }

    zone.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('input')) return;
      input.click();
    });
    zone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
    });
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('is-drag'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('is-drag'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('is-drag');
      const dt = e.dataTransfer;
      const f = dt && dt.files && dt.files[0] ? dt.files[0] : null;
      void this.handleZipFile(f);
    });
    wrap.append(zone);

    if (this.buildError || (r && !r.ok)) {
      const box = el('div', 'zip-errors');
      box.id = 'dZipErrors';
      box.append(el('strong', '', '이 .zip 은 아직 올릴 수 없어요'));
      const ul = el('ul');
      const errs = r && r.errors.length ? r.errors : [this.buildError || '검증에 실패했어요'];
      for (const e of errs) ul.append(el('li', '', e));
      box.append(ul);
      wrap.append(box);
    }
    return wrap;
  }

  private async handleZipFile(file: File | null) {
    if (!file) { this.buildFile = null; this.buildReport = null; this.buildError = ''; return; }
    this.buildFile = file;
    this.buildError = '';
    this.buildReport = null;
    try {
      const rep = await inspectZipFile(file);
      this.buildReport = rep;
      if (!rep.ok) this.buildError = rep.errors[0] || '검증 실패';
    } catch (e) {
      this.buildError = 'zip을 검사하지 못했어요 — 파일이 손상됐을 수 있어요';
    }
    await this.render();
  }

  private buildCoverSlot(kind: CoverKind): HTMLElement {
    const spec = COVER_SPECS[kind];
    const res = this.covers[kind];
    const err = this.coverErrors[kind];
    const card = el('div', `cover-slot cover-${kind}` + (res ? ' has-cover' : err ? ' has-error' : ''));
    card.dataset.kind = kind;

    const top = el('div', 'cover-top');
    top.append(el('b', 'cover-title', spec.label));
    top.append(el('span', 'cover-ratio', spec.ratioLabel));
    card.append(top);
    card.append(el('p', 'cover-hint', spec.hint));

    const input = el('input', 'file-hidden');
    input.type = 'file'; input.id = `dCover_${kind}`; input.accept = 'image/png,image/jpeg,image/webp,image/*';
    input.addEventListener('change', () => {
      const f = input.files && input.files[0] ? input.files[0] : null;
      void this.handleCoverFile(kind, f);
    });

    const pick = el('button', 'cover-pick' + (res ? ' is-ready' : ''), this.coverBusy === kind ? '변환 중…' : res ? '다른 이미지로 바꾸기' : '이미지 선택');
    pick.type = 'button';
    pick.disabled = this.coverBusy === kind;
    pick.addEventListener('click', (e) => { e.stopPropagation(); input.click(); });

    if (res) {
      const frame = el('div', 'cover-preview');
      const img = el('img');
      img.src = res.previewUrl; img.alt = `${spec.label} 미리보기`;
      frame.append(img);
      card.append(frame);
      card.append(el('p', 'cover-ok', `✓ ${res.width}×${res.height} · ${fmtCoverBytes(res.bytes)} · ${res.mime.replace('image/', '').toUpperCase()}`));
      card.append(el('p', 'cover-src', `${res.sourceName} (${res.sourceWidth}×${res.sourceHeight})`));
    } else {
      const frame = el('div', 'cover-preview is-empty');
      frame.append(el('span', '', spec.ratioLabel));
      card.append(frame);
    }
    card.append(input, pick);
    if (err) card.append(el('p', 'cover-err', err));
    return card;
  }

  private async handleCoverFile(kind: CoverKind, file: File | null) {
    if (!file) return;
    this.coverBusy = kind;
    this.coverErrors[kind] = '';
    await this.render();
    try {
      const res = await prepareCover(file, kind);
      this.covers[kind] = res;
      this.coverErrors[kind] = '';
    } catch (e) {
      this.coverErrors[kind] = e instanceof Error ? e.message : '커버를 처리하지 못했어요';
    } finally {
      this.coverBusy = '';
    }
    await this.render();
  }

  // ------------------------------------------------------------------ 검증
  private validateMeta(): { ok: boolean; errors: string[]; payload?: SubmissionPayload } {
    const d = this.draft;
    const errors: string[] = [];
    const title = d.title.trim();
    if (title.length < 1 || title.length > 40) errors.push('제목은 1~40자로 적어 주세요');
    const slug = d.slug.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,29}$/.test(slug)) errors.push('슬러그는 영문 소문자·숫자·하이픈 2~30자예요 (예: my-game)');
    const tagline = d.tagline.trim();
    if (tagline.length < 2 || tagline.length > 80) errors.push('한 줄 소개는 2~80자예요');
    if (/https?:\/\/|www\./i.test(tagline)) errors.push('한 줄 소개에는 주소(URL)를 넣을 수 없어요');
    if (!d.genre || !GENRES[d.genre]) errors.push('장르를 골라 주세요');
    const desc = d.desc.trim();
    if (desc.length < 10 || desc.length > 2000) errors.push('상세 설명은 10~2,000자로 적어 주세요');
    const controls = d.controls.trim();
    if (controls.length < 1 || controls.length > 200) errors.push('조작법은 1~200자로 적어 주세요');
    const tags = d.tags.split(',').map((t) => t.trim()).filter(Boolean);
    if (tags.length > 5) errors.push('태그는 최대 5개까지예요');
    if (tags.some((t) => t.length > 12)) errors.push('태그는 하나에 12자까지예요');
    if (!d.ai.length) errors.push('AI 도구를 하나 이상 골라 주세요 (직접 제작이면 "직접 제작")');
    const creator = d.creator.trim();
    if (creator.length < 1 || creator.length > 24) errors.push('제작자 표시명은 1~24자예요');
    if (errors.length) return { ok: false, errors };
    return {
      ok: true,
      errors: [],
      payload: {
        slug, title, short: title.slice(0, 24), tagline, description: desc, genre: d.genre,
        tags, controls, play_url: '', poster_url: null, cover: null,
        orientation: d.orientation, ai_tools: d.ai, creator, allow_youtube_review: !!d.consent,
        submission_kind: 'zip', build_version: null,
      },
    };
  }

  private validate(mode: 'draft' | 'submit'): { ok: boolean; errors: string[]; payload?: SubmissionPayload } {
    const meta = this.validateMeta();
    if (mode === 'draft') return meta;
    const errors = [...meta.errors];
    if (!this.buildFile) errors.push('게임 빌드 .zip 파일을 올려 주세요');
    else if (!this.buildReport || !this.buildReport.ok) errors.push('게임 빌드 .zip 검증을 통과해야 해요 — 위 빨간 안내를 확인해 주세요');
    for (const kind of COVER_KINDS) {
      const spec = COVER_SPECS[kind];
      if (!this.covers[kind]) errors.push(`커버 ${spec.label}(${spec.ratioLabel})를 올려 주세요${this.coverErrors[kind] ? ' — ' + this.coverErrors[kind] : ''}`);
    }
    if (errors.length || !meta.payload) return { ok: false, errors };
    return { ok: true, errors: [], payload: meta.payload };
  }

  private showErrors(lines: string[]) {
    const box = document.querySelector('#devFormMsg') as HTMLElement | null;
    if (!box) return;
    box.className = 'form-error';
    box.hidden = false;
    box.textContent = '';
    box.append(el('strong', '', `확인이 필요한 항목이 ${lines.length}개 있어요`));
    const ul = el('ul');
    for (const l of lines) ul.append(el('li', '', l));
    box.append(ul);
    box.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  private resetBuildState() {
    this.buildFile = null; this.buildReport = null; this.buildError = '';
    this.covers = { wide: null, portrait: null, square: null };
    this.coverErrors = { wide: '', portrait: '', square: '' };
    this.draftId = null; this.draftSlug = null;
  }

  private resetForm() {
    this.draft = {
      title: '', slug: '', tagline: '', genre: '', orientation: 'any',
      desc: '', controls: '', tags: '', ai: [], creator: this.session?.user.nickname || '', consent: false,
    };
    this.slugEdited = false;
    this.resetBuildState();
  }

  // ------------------------------------------------------------------ 제출 (임시 저장 / 실제 제출)
  private async submit(mode: 'draft' | 'submit') {
    const { ok, errors, payload } = this.validate(mode);
    if (!ok || !payload) { this.showErrors(errors); return; }
    const session = await this.host.auth.getSession();
    if (!session) { this.host.login('dev'); return; }
    if (this.busyPhase) return;
    const token = session.accessToken;
    const uid = session.user.id;
    const slug = payload.slug;

    try {
      if (mode === 'draft') {
        this.busyPhase = 'saving';
        this.formMsg = null;
        const ins: SubmissionInsert = { status: 'draft', submission_kind: 'zip', game_payload: { ...payload, play_url: '' } };
        if (this.draftId) {
          await updateDraftSubmission(token, this.draftId, { game_payload: ins.game_payload });
        } else {
          const row = await createSubmission(token, uid, ins);
          this.draftId = row.id;
        }
        this.formMsg = { kind: 'ok', text: `✓ 임시 저장했어요 — 「${payload.title}」 초안이 저장됐어요. .zip 빌드와 커버 3장을 올린 뒤 「검수 요청 · 제출하기」를 누르세요.` };
        this.host.toast('임시 저장 완료 — 초안이 저장됐어요');
      } else {
        this.busyPhase = 'uploading';
        this.formMsg = null;
        await this.render();                       // 버튼 비활성 표시
        const version = await nextBuildVersion(token, slug);
        const base = `${uid}/${slug}/v${version}`;
        const zipPath = `${base}/build.zip`;
        const zip = this.buildFile as File;
        const rep = this.buildReport as ZipReport;

        // 1) .zip → dd-builds (비공개 버킷 · 본인 폴더만 · 불변)
        await uploadStorageObject(DD_STORAGE.builds, zipPath, zip, token, 'application/zip', true);

        // 2) 커버 3규격 → dd-covers (공개 버킷)
        const coverUrls: Record<CoverKind, string> = { wide: '', portrait: '', square: '' };
        for (const kind of COVER_KINDS) {
          const c = this.covers[kind] as CoverResult;
          const cpath = `${base}/${c.fileName}`;
          await uploadStorageObject(DD_STORAGE.covers, cpath, c.blob, token, c.mime, true);
          coverUrls[kind] = storagePublicUrl(DD_STORAGE.covers, cpath);
        }

        // 3) dd_submissions (submitted) → BEFORE 트리거가 dd_builds 불변 스냅샷 등록
        this.busyPhase = 'submitting';
        const gamePayload: SubmissionPayload = { ...payload, play_url: '', cover: coverUrls.wide, poster_url: coverUrls.wide, build_version: version };
        const ins: SubmissionInsert = {
          status: 'submitted', submission_kind: 'zip', game_payload: gamePayload,
          build_version: version, build_zip_path: zipPath, build_zip_sha256: rep.sha256 || null,
          build_zip_bytes: rep.zipBytes, build_file_count: rep.fileCount, build_uncompressed_bytes: rep.totalUncompressed,
          cover_wide_url: coverUrls.wide, cover_portrait_url: coverUrls.portrait, cover_square_url: coverUrls.square,
        };
        if (this.draftId) await updateDraftSubmission(token, this.draftId, ins);
        else await createSubmission(token, uid, ins);

        this.formMsg = { kind: 'ok', text: `✓ 검수 요청 완료 — 「${payload.title}」 빌드 v${version} 이 제출됐어요. 1차 자동 QA → 2차 AI 심사 → 관리자 승인 후 라이브로 입점해요. (기존 라이브가 있으면 승인 전까지 그대로 유지돼요)` };
        this.host.toast(`검수 요청 완료 — 빌드 v${version} 제출!`);
        this.resetForm();
        this.needsLoad = true;
      }
    } catch (e) {
      const code = (e as { code?: string }).code || '';
      if (code === 'DUPLICATE_PENDING') {
        this.formMsg = { kind: 'err', text: '같은 슬러그의 신청이 이미 심사 중이에요. 신청 내역을 확인해 주세요.' };
      } else if (code === 'DUPLICATE_DRAFT') {
        this.formMsg = { kind: 'err', text: '같은 슬러그의 임시 저장이 있어요. 신청 내역에서 「불러와서 이어서 작성」을 눌러 주세요.' };
      } else if (code === '23505') {
        this.formMsg = { kind: 'err', text: '이미 같은 버전(v)이 등록돼 있어요. 새 버전 번호로 다시 시도해 주세요.' };
      } else {
        this.formMsg = { kind: 'err', text: `${mode === 'draft' ? '임시 저장' : '제출'}에 실패했어요: ${friendlyError(e)}` };
      }
    } finally {
      this.busyPhase = '';
      await this.render();
    }
  }
}
