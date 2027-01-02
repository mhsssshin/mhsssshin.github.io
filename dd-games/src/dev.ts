/**
 * 개발자 센터 (#dev) — 2027-01-02
 * - Google 로그인(Supabase Auth) 유도: 미로그인 시 로그인 게이트 카드
 * - 내 게임 지표 대시보드: dd_games(owner) × v_dd_game_metrics × 최신 dd_qa_runs
 *   (총 플레이 · 오늘 플레이 · 고유 플레이어 · 평균 플레이타임 · 평균 별점 · 최신 자동 QA 점수/상세)
 * - 신청 내역: dd_submissions (상태 배지 + 반려 사유 + QA 점수)
 * - 새 게임 신청 폼 → 실제 Supabase dd_submissions INSERT
 */
import { AuthClient, AuthSession } from './auth';
import { AI_TOOLS, GENRES } from './constants';
import { el, statusBadge } from './dom';
import {
  DdGameRow, DdMetricsRow, DdQaRunRow, DdSubmissionRow, SubmissionPayload,
  createSubmission, friendlyError, fmtDateTime, fmtDuration, getLiveMetrics, getMyGames, getMyQaRuns,
  getMySubmissions, placeholderCover, timeAgoKo,
} from './db';
import { GameOrientation } from './types';

export interface DevHost {
  auth: AuthClient;
  toast(msg: string): void;
  openPlaza(): void;
  login(next: 'dev' | 'admin'): void;
}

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
  private draft = {
    title: '', slug: '', tagline: '', genre: '', orientation: 'any' as GameOrientation,
    url: '', poster: '', desc: '', controls: '', tags: '', ai: [] as string[], creator: '',
    consent: false,
  };
  private slugEdited = false;
  private needsLoad = true;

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
    this.root.append(this.buildMetricsSection());
    this.root.append(this.buildSubmissionsSection());
    this.root.append(this.buildFormSection());
  }

  private buildHead(session: AuthSession | null): HTMLElement {
    const head = el('div', 'panel-head');
    const back = el('button', 'btn btn-ghost btn-sm panel-back', '← 오락실');
    back.type = 'button';
    back.addEventListener('click', () => this.host.openPlaza());
    const title = el('div', 'panel-title');
    title.append(el('h1', '', '개발자 센터'), el('p', '', '내 게임 지표 · 새 게임 신청 → 자동 QA → 관리자 승인 → 라이브 입점'));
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
      empty.append(el('span', '', '아래 「새 게임 신청」으로 게임을 올리면 자동 QA → 관리자 승인 후 이곳에 지표가 쌓여요.'));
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
      img.src = g.poster_url || g.cover || placeholderCover(g.title, g.genre);
      img.alt = '';
      const info = el('div', 'dev-game-info');
      const tline = el('div', 'dev-game-title');
      tline.append(el('b', '', g.title), statusBadge('approved'));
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

  private buildSubmissionsSection(): HTMLElement {
    const sec = el('section', 'panel-sec');
    const h = el('div', 'panel-sec-head');
    h.append(el('h2', '', '신청 내역'), el('span', 'panel-sec-sub', `총 ${this.subs.length}건 · 신청 → 자동 QA → 관리자 심사`));
    sec.append(h);

    if (!this.subs.length) {
      const empty = el('div', 'empty-soft');
      empty.append(el('b', '', '아직 신청한 게임이 없어요'));
      empty.append(el('span', '', '아래 신청 폼에서 첫 게임을 올려 보세요.'));
      sec.append(empty);
      return sec;
    }

    const list = el('div', 'sub-list');
    for (const s of this.subs) {
      const pl = s.game_payload || ({} as SubmissionPayload);
      const row = el('article', 'sub-row');
      row.dataset.submission = s.id;
      const qa = this.qaRuns.find((q) => q.submission_id === s.id) || null;
      const l1 = el('div', 'sub-row-top');
      l1.append(statusBadge(s.status));
      l1.append(el('b', 'sub-title', pl.title || pl.slug || '(제목 없음)'));
      l1.append(el('span', 'sub-slug', `/${pl.slug || '—'}`));
      l1.append(el('span', 'sub-when', fmtDateTime(s.submitted_at)));
      row.append(l1);
      const meta: string[] = [];
      if (pl.genre) meta.push(GENRES[pl.genre] || pl.genre);
      if (pl.orientation) meta.push(`방향 ${pl.orientation}`);
      if (qa) meta.push(`QA ${qa.score}점 ${qa.passed ? '통과' : '실패'}`);
      if (pl.play_url) meta.push(pl.play_url);
      row.append(el('p', 'sub-meta', meta.join(' · ')));
      if (s.status === 'rejected' && s.reject_reason) {
        row.append(el('p', 'sub-reject', `반려 사유: ${s.reject_reason}`));
      }
      if (s.status === 'approved') {
        row.append(el('p', 'sub-ok', `라이브 입점 완료${s.reviewed_at ? ' · ' + fmtDateTime(s.reviewed_at) : ''}`));
      }
      list.append(row);
    }
    sec.append(list);
    return sec;
  }

  private buildFormSection(): HTMLElement {
    const sec = el('section', 'panel-sec panel-sec-form');
    const h = el('div', 'panel-sec-head');
    h.append(el('h2', '', '새 게임 신청'), el('span', 'panel-sec-sub', '제출 → 대기열 → 자동 QA 실측 → 관리자 승인 시 라이브 입점'));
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
    const slugField = field('슬러그 *', slugIn, '영문 소문자·숫자·하이픈 2~30자 · 게임 주소의 기준 (?booth=슬러그)');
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

    const urlIn = el('input'); urlIn.id = 'dUrl'; urlIn.type = 'url'; urlIn.inputMode = 'url';
    urlIn.placeholder = 'https://...'; urlIn.autocomplete = 'off'; urlIn.spellcheck = false; urlIn.value = this.draft.url;
    fs1.append(field('플레이 URL *', urlIn, 'https:// 만 · 로컬·사설 주소 금지 · 오락실 iframe 안에서 실행돼요'));

    const posterIn = el('input'); posterIn.id = 'dPoster'; posterIn.type = 'url'; posterIn.inputMode = 'url';
    posterIn.placeholder = 'https://.../poster.webp (선택)'; posterIn.autocomplete = 'off'; posterIn.spellcheck = false; posterIn.value = this.draft.poster;
    fs1.append(field('포스터 이미지 URL (선택)', posterIn, '가로 16:9 이미지 권장 · 없으면 제목 이니셜 플레이스홀더가 자동으로 쓰여요'));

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

    // ---- 제작 정보
    const fs2 = el('fieldset', 'fset');
    fs2.append(el('legend', '', '제작 정보'));
    const aiField = el('div', 'field');
    aiField.append(el('label', '', 'AI 도구 * — 정직하게 표기해요'));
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
    note.append(el('strong', '', '자동 QA 안내'), el('span', '', '신청하면 대기열에 들어가요. 자동 QA(데스크톱 + 모바일 390×844: 로드 시간 · 콘솔 에러 · FPS · 모바일 대응 · 방향) 실측 결과가 기록되고, 통과하면 관리자 승인 후 오락실에 라이브로 입점해요.'));
    form.append(note);

    const footer = el('div', 'submit-footer');
    footer.append(el('span', 'muted', '신청 1건 = 게임 1개 · 반려되면 사유 확인 후 다시 신청할 수 있어요'));
    const submitBtn = el('button', 'btn btn-primary', this.submitting ? '신청 중…' : '게임 신청하기');
    submitBtn.type = 'submit'; submitBtn.id = 'dSubmit';
    submitBtn.disabled = this.submitting;
    footer.append(submitBtn);
    form.append(footer);

    // ---- 상태 동기화 (render 재호출에도 입력 유지)
    const bind = () => {
      this.draft.title = titleIn.value;
      if (!this.slugEdited) { /* blur 시 자동 생성 */ }
      this.draft.tagline = tagIn.value;
      this.draft.genre = genreSel.value;
      this.draft.orientation = orientSel.value as GameOrientation;
      this.draft.url = urlIn.value;
      this.draft.poster = posterIn.value;
      this.draft.desc = descIn.value;
      this.draft.controls = ctrlIn.value;
      this.draft.tags = tagsIn.value;
      this.draft.ai = [...aiBox.querySelectorAll<HTMLInputElement>('input[name="dAi"]:checked')].map((c) => c.value);
      this.draft.creator = creatorIn.value;
      this.draft.consent = consentIn.checked;
      this.draft.slug = slugIn.value;
    };
    form.addEventListener('input', bind);
    form.addEventListener('change', bind);
    titleIn.addEventListener('blur', () => {
      if (!this.slugEdited && !slugIn.value.trim()) {
        const s = slugify(titleIn.value);
        if (s) { slugIn.value = s; this.draft.slug = s; }
      }
    });
    slugIn.addEventListener('input', () => { this.slugEdited = slugIn.value.length > 0; });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      bind();
      void this.submit(form);
    });

    sec.append(form);
    return sec;
  }

  private validate(): { ok: boolean; errors: string[]; payload?: SubmissionPayload } {
    const d = this.draft;
    const errors: string[] = [];
    const title = d.title.trim();
    if (title.length < 1 || title.length > 40) errors.push('제목은 1~40자로 적어 주세요');
    const slug = d.slug.trim();
    if (!/^[a-z0-9][a-z0-9-]{1,29}$/.test(slug)) errors.push('슬러그는 영문 소문자·숫자·하이픈 2~30자예요 (예: my-game)');
    const tagline = d.tagline.trim();
    if (tagline.length < 2 || tagline.length > 80) errors.push('한 줄 소개는 2~80자예요');
    if (/https?:\/\/|www\./i.test(tagline)) errors.push('한 줄 소개에는 주소(URL)를 넣을 수 없어요');
    if (!d.genre || !GENRES[d.genre]) errors.push('장르를 골라 주세요');
    const url = d.url.trim();
    if (!/^https:\/\/[^\s]+$/i.test(url)) errors.push('플레이 URL은 https:// 로 시작해야 해요');
    else if (/^https?:\/\/(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(url)) errors.push('로컬·사설 주소는 넣을 수 없어요');
    const poster = d.poster.trim();
    if (poster && !/^https:\/\/[^\s]+$/i.test(poster)) errors.push('포스터 URL은 https:// 로 시작해야 해요');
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
        tags, controls, play_url: url, poster_url: poster || null, cover: poster || null,
        orientation: d.orientation, ai_tools: d.ai, creator, allow_youtube_review: !!d.consent,
      },
    };
  }

  private async submit(form: HTMLFormElement) {
    const box = form.querySelector('#devFormMsg') as HTMLElement | null;
    const showErr = (lines: string[]) => {
      if (!box) return;
      box.className = 'form-error';
      box.hidden = false;
      box.textContent = '';
      box.append(el('strong', '', `확인이 필요한 항목이 ${lines.length}개 있어요`));
      const ul = el('ul');
      for (const l of lines) ul.append(el('li', '', l));
      box.append(ul);
      form.scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
    const { ok, errors, payload } = this.validate();
    if (!ok || !payload) { showErr(errors); return; }
    const session = await this.host.auth.getSession();
    if (!session) { this.host.login('dev'); return; }
    if (this.submitting) return;
    this.submitting = true;
    try {
      await createSubmission(session.accessToken, session.user.id, payload);
      this.formMsg = { kind: 'ok', text: `✓ 신청 완료 — 「${payload.title}」이 심사 대기열에 들어갔어요. 자동 QA → 관리자 승인 후 라이브로 입점해요.` };
      this.draft = {
        title: '', slug: '', tagline: '', genre: '', orientation: 'any', url: '', poster: '',
        desc: '', controls: '', tags: '', ai: [], creator: this.session?.user.nickname || '', consent: false,
      };
      this.slugEdited = false;
      this.needsLoad = true;
      this.host.toast('게임 신청 완료 — 심사 대기열에 들어갔어요');
    } catch (e) {
      if (e instanceof Error && (e as { code?: string }).code === 'DUPLICATE_PENDING') {
        this.formMsg = { kind: 'err', text: '같은 슬러그의 신청이 이미 심사 중이에요. 신청 내역을 확인해 주세요.' };
      } else {
        this.formMsg = { kind: 'err', text: `신청에 실패했어요: ${friendlyError(e)}` };
      }
    } finally {
      this.submitting = false;
      await this.render();
    }
  }
}
