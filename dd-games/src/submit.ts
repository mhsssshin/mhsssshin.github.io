import { AI_TOOLS, GENRES } from './constants';
import { UI } from './ui';

const LS_DRAFT = 'dd_submit_draft_v1';
const LS_PENDING = 'dd_submit_pending_v1';

interface Draft {
  savedAt: string;
  title: string; slug: string; tagline: string; desc: string; genre: string; tags: string;
  controls: string; host: string; url: string;
  fileNames: { land: string; square: string; portrait: string; game: string };
  ai: string[]; creator: string; email: string; age: string;
  rights: boolean[]; reviewConsent: boolean;
}

const REQUIRED_RIGHTS = [
  '본인 제작 또는 권리 보유',
  '외부 에셋 라이선스 준수',
  '타 플랫폼 독점 계약 없음',
  '도박·확률형 유료요소·외부 결제·외부 로그인·개인정보 수집 없음',
  'AI 생성물 사용 시 AI 도구를 사실대로 표기',
];

function $(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error('missing #' + id);
  return e;
}
function input(id: string): HTMLInputElement { return $(id) as HTMLInputElement; }
function textarea(id: string): HTMLTextAreaElement { return $(id) as HTMLTextAreaElement; }
function select(id: string): HTMLSelectElement { return $(id) as HTMLSelectElement; }

function slugify(title: string): string {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 26).replace(/-+$/g, '');
  if (base.length >= 2) return base;
  const rnd = Math.random().toString(36).slice(2, 6);
  return 'game-' + rnd;
}

function nowHM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export class SubmitForm {
  private ui: UI;
  private slugEdited = false;
  private saveTimer = 0;
  private files: { land: File | null; square: File | null; portrait: File | null; game: File | null } = { land: null, square: null, portrait: null, game: null };

  constructor(ui: UI) {
    this.ui = ui;
  }

  init() {
    const form = $('submitForm');
    const btn = $('btnOpenSubmit');
    btn.addEventListener('click', () => this.open());

    // 장르 select 채우기
    const genreSel = select('sGenre');
    genreSel.textContent = '';
    const ph = document.createElement('option');
    ph.value = ''; ph.textContent = '장르 선택'; ph.disabled = true; ph.selected = true;
    genreSel.append(ph);
    for (const [k, label] of Object.entries(GENRES)) {
      const o = document.createElement('option');
      o.value = k; o.textContent = label;
      genreSel.append(o);
    }
    // AI 도구 체크박스
    const aiBox = $('sAiList');
    aiBox.textContent = '';
    for (const [k, label] of Object.entries(AI_TOOLS)) {
      const lab = document.createElement('label');
      lab.className = 'chk';
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.name = 'sAi'; cb.value = k;
      lab.append(cb, document.createTextNode(' ' + label));
      aiBox.append(lab);
    }
    // 권리 확인 5종
    const rightBox = $('sRightList');
    rightBox.textContent = '';
    REQUIRED_RIGHTS.forEach((t, i) => {
      const lab = document.createElement('label');
      lab.className = 'chk chk-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.name = 'sRight'; cb.dataset.idx = String(i);
      lab.append(cb, document.createTextNode(' ' + t));
      rightBox.append(lab);
    });

    // 글자 수 카운터
    const bindCount = (id: string, out: string, max: number) => {
      const inp = $(id) as HTMLInputElement | HTMLTextAreaElement;
      const o = $(out);
      const upd = () => { o.textContent = `${inp.value.length}/${max}`; };
      inp.addEventListener('input', upd);
      upd();
    };
    bindCount('sTitle', 'sTitleCount', 40);
    bindCount('sTagline', 'sTaglineCount', 80);
    bindCount('sDesc', 'sDescCount', 2000);
    bindCount('sControls', 'sControlsCount', 200);

    // 제목 → 슬러그 자동
    input('sTitle').addEventListener('blur', () => {
      if (!this.slugEdited && !input('sSlug').value.trim()) input('sSlug').value = slugify(input('sTitle').value);
    });
    input('sSlug').addEventListener('input', () => { this.slugEdited = input('sSlug').value.length > 0; });
    ($('sSlugAuto') as HTMLButtonElement).addEventListener('click', () => {
      input('sSlug').value = slugify(input('sTitle').value);
      this.slugEdited = false;
    });

    // 플레이 방식 토글
    form.querySelectorAll<HTMLInputElement>('input[name="sHost"]').forEach((r) => {
      r.addEventListener('change', () => this.syncHost());
    });
    this.syncHost();

    // 파일 선택 상태 표시
    const bindFile = (id: string, key: 'land' | 'square' | 'portrait' | 'game', stateId: string) => {
      const inp = input(id);
      inp.addEventListener('change', () => {
        const f = inp.files && inp.files[0] ? inp.files[0] : null;
        this.files[key] = f;
        $(stateId).textContent = f ? `${f.name} (${Math.round(f.size / 1024)}KB)` : '선택 안 됨';
        this.scheduleSave();
      });
    };
    bindFile('cLand', 'land', 'cLandState');
    bindFile('cSquare', 'square', 'cSquareState');
    bindFile('cPortrait', 'portrait', 'cPortraitState');
    bindFile('sFile', 'game', 'sFileState');

    // 자동 저장
    form.addEventListener('input', () => this.scheduleSave());
    form.addEventListener('change', () => this.scheduleSave());

    // 버튼
    ($('sDraftSave') as HTMLButtonElement).addEventListener('click', () => {
      this.saveDraft();
      this.ui.toast('초안을 저장했어요 — 이 브라우저에만 남아요');
    });
    ($('sDraftClear') as HTMLButtonElement).addEventListener('click', () => {
      localStorage.removeItem(LS_DRAFT);
      form.reset();
      this.files = { land: null, square: null, portrait: null, game: null };
      this.slugEdited = false;
      this.syncHost();
      ['cLandState', 'cSquareState', 'cPortraitState', 'sFileState'].forEach((id) => { $(id).textContent = '선택 안 됨'; });
      $('sDraftInfo').textContent = '초안을 비웠어요';
      $('sFormResult').hidden = true;
      form.querySelectorAll('.is-invalid').forEach((e) => e.classList.remove('is-invalid'));
      $('sFormError').hidden = true;
      (input('sTitle') as HTMLInputElement).dispatchEvent(new Event('input'));
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.submit();
    });
  }

  private syncHost() {
    const host = this.currentHost();
    $('sUrlRow').hidden = host !== 'external';
    $('sFileRow').hidden = host !== 'snapshot';
  }

  private currentHost(): string {
    const r = document.querySelector<HTMLInputElement>('input[name="sHost"]:checked');
    return r ? r.value : 'external';
  }

  /** open(sectorGenre?) — 입주 대기 푯말·?genre= 딥링크에서 해당 장르를 미리 선택해 연다 */
  open(sectorGenre?: string) {
    const modal = $('submitModal');
    this.restoreDraft();
    if (sectorGenre) {
      const genreSel = select('sGenre');
      const has = [...genreSel.options].some((o) => o.value === sectorGenre);
      if (has) {
        genreSel.value = sectorGenre;
        genreSel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    $('sFormResult').hidden = true;
    $('sFormError').hidden = true;
    modal.hidden = false;
    document.body.classList.add('modal-open');
    requestAnimationFrame(() => modal.classList.add('is-open'));
    const scroller = document.querySelector('#submitModal .modal-body');
    if (scroller) scroller.scrollTop = 0;
  }

  // ------------------------------------------------------------ draft
  private collect(): Draft {
    const ai = [...document.querySelectorAll<HTMLInputElement>('input[name="sAi"]:checked')].map((c) => c.value);
    const rights = [...document.querySelectorAll<HTMLInputElement>('input[name="sRight"]')].map((c) => c.checked);
    const age = document.querySelector<HTMLInputElement>('input[name="sAge"]:checked');
    return {
      savedAt: new Date().toISOString(),
      title: input('sTitle').value,
      slug: input('sSlug').value,
      tagline: input('sTagline').value,
      desc: textarea('sDesc').value,
      genre: select('sGenre').value,
      tags: input('sTags').value,
      controls: input('sControls').value,
      host: this.currentHost(),
      url: input('sUrl').value,
      fileNames: { land: this.files.land?.name || '', square: this.files.square?.name || '', portrait: this.files.portrait?.name || '', game: this.files.game?.name || '' },
      ai,
      creator: input('sCreator').value,
      email: input('sEmail').value,
      age: age ? age.value : 'all',
      rights,
      reviewConsent: input('sReviewConsent').checked,
    };
  }

  private scheduleSave() {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.saveDraft(true), 450);
  }

  private saveDraft(silent = false) {
    const d = this.collect();
    try {
      localStorage.setItem(LS_DRAFT, JSON.stringify(d));
      $('sDraftInfo').textContent = `임시 저장됨 · ${nowHM()}${silent ? ' (자동)' : ''}`;
    } catch { /* ignore quota */ }
  }

  private restoreDraft() {
    let d: Draft | null = null;
    try { d = JSON.parse(localStorage.getItem(LS_DRAFT) || 'null'); } catch { d = null; }
    if (!d) { $('sDraftInfo').textContent = '아직 저장된 초안이 없어요'; return; }
    input('sTitle').value = d.title || '';
    input('sSlug').value = d.slug || '';
    input('sTagline').value = d.tagline || '';
    textarea('sDesc').value = d.desc || '';
    if (d.genre) select('sGenre').value = d.genre;
    input('sTags').value = d.tags || '';
    input('sControls').value = d.controls || '';
    const hostRadio = document.querySelector<HTMLInputElement>(`input[name="sHost"][value="${d.host || 'external'}"]`);
    if (hostRadio) hostRadio.checked = true;
    input('sUrl').value = d.url || '';
    input('sCreator').value = d.creator || '';
    input('sEmail').value = d.email || '';
    const ageRadio = document.querySelector<HTMLInputElement>(`input[name="sAge"][value="${d.age || 'all'}"]`);
    if (ageRadio) ageRadio.checked = true;
    document.querySelectorAll<HTMLInputElement>('input[name="sAi"]').forEach((c) => { c.checked = (d!.ai || []).includes(c.value); });
    document.querySelectorAll<HTMLInputElement>('input[name="sRight"]').forEach((c) => { c.checked = !!(d!.rights && d!.rights[Number(c.dataset.idx)]); });
    input('sReviewConsent').checked = !!d.reviewConsent;
    this.slugEdited = !!d.slug;
    this.syncHost();
    // 파일은 보안상 복원 불가 — 이름만 표시
    if (d.fileNames) {
      $('cLandState').textContent = d.fileNames.land ? `${d.fileNames.land} (다시 선택 필요)` : '선택 안 됨';
      $('cSquareState').textContent = d.fileNames.square ? `${d.fileNames.square} (다시 선택 필요)` : '선택 안 됨';
      $('cPortraitState').textContent = d.fileNames.portrait ? `${d.fileNames.portrait} (다시 선택 필요)` : '선택 안 됨';
      $('sFileState').textContent = d.fileNames.game ? `${d.fileNames.game} (다시 선택 필요)` : '선택 안 됨';
    }
    const savedTs = d.savedAt ? new Date(d.savedAt) : null;
    $('sDraftInfo').textContent = savedTs ? `임시 초안을 불러왔어요 · ${String(savedTs.getHours()).padStart(2, '0')}:${String(savedTs.getMinutes()).padStart(2, '0')} 저장` : '임시 초안을 불러왔어요';
    ['sTitle', 'sTagline', 'sDesc', 'sControls'].forEach((id) => $(id).dispatchEvent(new Event('input')));
  }

  // ------------------------------------------------------------ validate
  private validate(): { ok: boolean; errors: { id: string; msg: string }[] } {
    const errors: { id: string; msg: string }[] = [];
    const push = (id: string, msg: string) => errors.push({ id, msg });

    const title = input('sTitle').value.trim();
    if (title.length < 1 || title.length > 40) push('sTitle', '제목은 1~40자로 적어 주세요');
    const slug = input('sSlug').value.trim();
    if (!/^[a-z0-9][a-z0-9-]{1,29}$/.test(slug)) push('sSlug', '슬러그는 영문 소문자·숫자·하이픈 2~30자예요 (예: my-game)');
    const tagline = input('sTagline').value.trim();
    if (tagline.length < 2 || tagline.length > 80) push('sTagline', '한 줄 소개는 2~80자예요');
    if (/https?:\/\/|www\./i.test(tagline)) push('sTagline', '한 줄 소개에는 주소(URL)를 넣을 수 없어요');
    const desc = textarea('sDesc').value.trim();
    if (desc.length < 50 || desc.length > 2000) push('sDesc', '상세 설명은 50~2,000자예요');
    if (!select('sGenre').value) push('sGenre', '장르를 골라 주세요');
    const tags = input('sTags').value.split(',').map((t) => t.trim()).filter(Boolean);
    if (tags.length < 1 || tags.length > 5) push('sTags', '태그는 1~5개예요 (쉼표로 구분)');
    if (tags.some((t) => t.length > 12)) push('sTags', '태그는 하나에 12자까지예요');
    const controls = input('sControls').value.trim();
    if (controls.length < 1 || controls.length > 200) push('sControls', '조작법은 1~200자로 적어 주세요');

    const host = this.currentHost();
    if (host === 'external') {
      const url = input('sUrl').value.trim();
      if (!/^https:\/\/[^\s]+$/i.test(url)) push('sUrl', '플레이 URL은 https:// 로 시작해야 해요');
      else if (/^https?:\/\/(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(url)) push('sUrl', '로컬·사설 주소는 넣을 수 없어요');
    } else if (!this.files.game) {
      push('sFile', '게임 파일(index.html 또는 zip)을 선택해 주세요');
    }

    // 커버 3종
    const checkCover = (id: string, file: File | null, label: string) => {
      if (!file) { push(id, `${label} 커버 이미지를 선택해 주세요`); return; }
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) push(id, `${label} 커버는 PNG/JPG/WebP만 돼요`);
      else if (file.size > 500 * 1024) push(id, `${label} 커버는 500KB 이하여야 해요`);
    };
    checkCover('cLand', this.files.land, '가로(1280×720)');
    checkCover('cSquare', this.files.square, '정사각(1024×1024)');
    checkCover('cPortrait', this.files.portrait, '세로(1080×1620)');

    const ai = [...document.querySelectorAll<HTMLInputElement>('input[name="sAi"]:checked')];
    if (ai.length < 1) push('sAiList', 'AI 도구를 하나 이상 골라 주세요 (직접 제작이면 "직접 제작")');
    const creator = input('sCreator').value.trim();
    if (creator.length < 1 || creator.length > 24) push('sCreator', '제작자 표시명은 1~24자예요');
    const email = input('sEmail').value.trim();
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) push('sEmail', '이메일 형식을 확인해 주세요');

    const rights = [...document.querySelectorAll<HTMLInputElement>('input[name="sRight"]')];
    if (rights.some((c) => !c.checked)) push('sRightList', '저작권·규정 확인 5가지를 모두 체크해 주세요');

    return { ok: errors.length === 0, errors };
  }

  private submit() {
    const res = $('sFormResult');
    res.hidden = true;
    document.querySelectorAll('.is-invalid').forEach((e) => e.classList.remove('is-invalid'));
    const { ok, errors } = this.validate();
    const errBox = $('sFormError');
    if (!ok) {
      errBox.hidden = false;
      errBox.textContent = '';
      const ul = document.createElement('ul');
      for (const e of errors) ul.append(Object.assign(document.createElement('li'), { textContent: e.msg }));
      errBox.append(Object.assign(document.createElement('strong'), { textContent: `확인이 필요한 항목이 ${errors.length}개 있어요` }), ul);
      const seen = new Set<string>();
      for (const e of errors) {
        if (seen.has(e.id)) continue;
        seen.add(e.id);
        const node = $(e.id);
        node.classList.add('is-invalid');
        const field = node.closest('.field');
        if (field) field.classList.add('is-invalid');
      }
      const first = errors[0] && $(errors[0].id);
      if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    // 접수 준비 완료 — 프로토타입에서는 서버 전송 전(로컬 보관)
    const bytes = new Uint8Array(16);
    (window.crypto || (window as unknown as { msCrypto: Crypto }).msCrypto).getRandomValues(bytes);
    const token = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    const payload = this.collect();
    let pending: unknown[] = [];
    try { pending = JSON.parse(localStorage.getItem(LS_PENDING) || '[]'); } catch { pending = []; }
    pending.push({ token, submitted_at: new Date().toISOString(), payload, files: { ...payload.fileNames } });
    try { localStorage.setItem(LS_PENDING, JSON.stringify(pending)); } catch { /* ignore */ }
    localStorage.removeItem(LS_DRAFT);

    errBox.hidden = true;
    res.hidden = false;
    res.textContent = '';
    const h = document.createElement('h3');
    h.textContent = '✓ 제출 준비 완료 — 프로토타입 접수';
    const p1 = document.createElement('p');
    p1.textContent = '지금은 서버로 보내지 않고 이 브라우저에만 저장했어요. Supabase 연결(T2/T3) 후 실제 접수·상태 추적이 열려요.';
    const dl = document.createElement('dl');
    dl.className = 'result-meta';
    const add = (k: string, v: string) => {
      dl.append(Object.assign(document.createElement('dt'), { textContent: k }), Object.assign(document.createElement('dd'), { textContent: v }));
    };
    add('접수 토큰', token);
    add('상태 페이지(예정)', `/dd-games/status/?t=${token}`);
    add('다음 단계', input('sReviewConsent').checked
      ? '자동 QA(부팅·콘솔 에러·용량·외부 요청) + 리뷰 동의 → 실플레이 클립 녹화 → 사람 심사'
      : '자동 QA(부팅·콘솔 에러·용량·외부 요청) → 사람 심사 (리뷰 클립 녹화 제외)');
    res.append(h, p1, dl);
    const scroller = document.querySelector('#submitModal .modal-body');
    if (scroller) scroller.scrollTop = 0;
    this.ui.toast('제출 준비 완료 — 프로토타입이라 이 브라우저에만 저장됐어요');
  }
}
