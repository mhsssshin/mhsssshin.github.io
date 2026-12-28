// Owner-only player feedback admin (games/feedback.html). The table cannot be read from the browser: the list and
// status changes go through database functions that check the password (tools/feedback_admin.sql).
// The password lives only in this tab's sessionStorage. Player text is always set with textContent, never as HTML.
(() => {
  const RPC = 'https://waevdbksckdgdnazmtkl.supabase.co/rest/v1/rpc/';
  const KEY = 'sb_publishable_B2SaieIHhmnwywknUGgorA_pkfm-Fwh';
  const PAGE = 50, SS = 'fb_admin_pass';
  const SETTABLE = ['new', 'planned', 'apply', 'ignore', 'done']; // the select offers them all; 반영 완료 is what Claude sets after a fix ships
  const $ = (id) => document.getElementById(id);
  const games = JSON.parse($('fblGames').textContent);
  const kindNames = JSON.parse($('fblKindNames').textContent);
  const statusNames = JSON.parse($('fblStatusNames').textContent);
  const list = $('fblList'), summary = $('fblSummary'), more = $('fblMore');
  const gameSel = $('fblGame'), statusSel = $('fblStatus'), kinds = $('fblKinds');
  const login = $('fblLogin'), main = $('fblMain'), loginMsg = $('fblLoginMsg'), passIn = $('fblPass');
  let pass = '', kind = '', offset = 0, total = 0, token = 0;
  try { pass = sessionStorage.getItem(SS) || ''; } catch { /* storage off */ }

  const call = async (fn, body) => {
    const res = await fetch(RPC + fn, {
      method: 'POST',
      headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) { const e = new Error('HTTP ' + res.status); e.denied = res.status === 401 || res.status === 403 || /denied/.test(await res.text().catch(() => '')); throw e; }
    const t = await res.text();
    return t ? JSON.parse(t) : null;
  };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const when = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  };
  const lock = (msg) => {
    pass = ''; try { sessionStorage.removeItem(SS); } catch { /* storage off */ }
    main.hidden = true; login.hidden = false; list.replaceChildren();
    loginMsg.textContent = msg || ''; loginMsg.className = 'fb-status' + (msg ? ' err' : '');
    passIn.value = ''; passIn.focus();
  };

  function row(r) {
    const g = games[r.game_slug];
    const tr = el('div', 'fbl-row s-' + r.status); tr.setAttribute('role', 'row');
    const gc = el('div', 'fbl-game'); gc.setAttribute('role', 'cell');
    if (g) {
      const a = el('a'); a.href = g.page;
      const img = el('img'); img.src = g.icon; img.alt = ''; img.width = 36; img.height = 36; img.loading = 'lazy';
      a.append(img, el('span', null, g.ko));
      gc.append(a);
    } else gc.append(el('span', null, r.game_slug));
    const mc = el('div', 'fbl-msg'); mc.setAttribute('role', 'cell');
    mc.append(el('p', 'fbl-text', r.message));
    const meta = el('div', 'fbl-meta');
    meta.append(el('span', `fbl-kind k-${r.kind}`, kindNames[r.kind] || r.kind));
    if (r.rating) meta.append(el('span', 'fbl-stars', '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating)));
    meta.append(el('span', null, when(r.created_at)));
    if (r.nickname) meta.append(el('span', 'fbl-nick', r.nickname));
    if (r.device) meta.append(el('span', null, r.device === 'mobile' ? '모바일' : 'PC'));
    if (r.build) meta.append(el('span', 'fbl-build', 'v ' + r.build));
    mc.append(meta);
    const sc = el('div', 'fbl-state'); sc.setAttribute('role', 'cell');
    const sel = el('select'); sel.setAttribute('aria-label', '상태');
    for (const v of SETTABLE) { const o = el('option', null, statusNames[v] || v); o.value = v; sel.append(o); }
    sel.value = r.status;
    const note = el('span', 'fbl-state-note');
    sel.addEventListener('change', async () => {
      const prev = r.status, next = sel.value;
      sel.disabled = true; note.textContent = '저장 중…'; note.className = 'fbl-state-note';
      try {
        await call('feedback_admin_set_status', { p_pass: pass, p_id: r.id, p_status: next });
        r.status = next; tr.className = 'fbl-row s-' + next; note.textContent = '저장됨';
        setTimeout(() => { if (note.textContent === '저장됨') note.textContent = ''; }, 1500);
      } catch (e) {
        sel.value = prev;
        if (e.denied) { lock('비밀번호가 바뀌었거나 맞지 않아요. 다시 들어가 주세요.'); return; }
        note.textContent = '저장 실패'; note.className = 'fbl-state-note err';
      } finally { sel.disabled = false; }
    });
    sc.append(sel, note);
    tr.append(gc, mc, sc);
    return tr;
  }

  async function load(reset) {
    const my = ++token;
    if (reset) { offset = 0; list.replaceChildren(); }
    more.hidden = true;
    summary.textContent = '불러오는 중…'; summary.className = 'fbl-summary';
    try {
      const res = await call('feedback_admin_list', {
        p_pass: pass, p_game: gameSel.value || null, p_kind: kind || null, p_status: statusSel.value || null, p_limit: PAGE, p_offset: offset,
      });
      if (my !== token) return; // a newer filter won
      const rows = (res && res.rows) || [];
      total = Number(res && res.total) || 0;
      for (const r of rows) list.append(row(r));
      offset += rows.length;
      summary.textContent = total ? `피드백 ${total}건${offset < total ? ` · ${offset}건 표시` : ''}` : '조건에 맞는 피드백이 없어요.';
      more.hidden = offset >= total;
    } catch (e) {
      if (my !== token) return;
      if (e.denied) { lock('비밀번호가 맞지 않아요.'); return; }
      summary.textContent = '피드백을 불러오지 못했어요. 잠시 후 새로고침해 주세요.'; summary.className = 'fbl-summary err';
    }
  }

  login.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = login.querySelector('button'); btn.disabled = true;
    loginMsg.textContent = '확인 중…'; loginMsg.className = 'fb-status';
    try {
      const ok = await call('feedback_admin_login', { p_pass: passIn.value });
      if (ok !== true) { lock('비밀번호가 맞지 않아요.'); return; }
      pass = passIn.value; passIn.value = '';
      try { sessionStorage.setItem(SS, pass); } catch { /* storage off */ }
      login.hidden = true; main.hidden = false; loginMsg.textContent = '';
      load(true);
    } catch { loginMsg.textContent = '서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'; loginMsg.className = 'fb-status err'; }
    finally { btn.disabled = false; }
  });
  gameSel.addEventListener('change', () => load(true));
  statusSel.addEventListener('change', () => load(true));
  kinds.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-kind]');
    if (!b) return;
    for (const c of kinds.querySelectorAll('.chip')) c.classList.toggle('on', c === b);
    kind = b.dataset.kind; load(true);
  });
  $('fblRefresh').addEventListener('click', () => load(true));
  $('fblLogout').addEventListener('click', () => lock(''));
  more.addEventListener('click', () => load(false));
  if (pass) { login.hidden = true; main.hidden = false; load(true); } else passIn.focus();
})();
