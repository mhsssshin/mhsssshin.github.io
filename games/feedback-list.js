// The player feedback list (games/feedback.html): every game's rows from the game_feedback table, newest first.
// Read only. Player text is always set with textContent, never as HTML.
(() => {
  const URL = 'https://waevdbksckdgdnazmtkl.supabase.co/rest/v1/game_feedback';
  const KEY = 'sb_publishable_B2SaieIHhmnwywknUGgorA_pkfm-Fwh';
  const PAGE = 50;
  const games = JSON.parse(document.getElementById('fblGames').textContent);
  const kindNames = JSON.parse(document.getElementById('fblKindNames').textContent);
  const list = document.getElementById('fblList');
  const summary = document.getElementById('fblSummary');
  const more = document.getElementById('fblMore');
  const gameSel = document.getElementById('fblGame');
  const kinds = document.getElementById('fblKinds');
  let kind = '', offset = 0, total = 0, token = 0;

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const when = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  };

  function row(r) {
    const g = games[r.game_slug];
    const tr = el('div', 'fbl-row'); tr.setAttribute('role', 'row');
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
    tr.append(gc, mc);
    return tr;
  }

  async function load(reset) {
    const my = ++token;
    if (reset) { offset = 0; list.replaceChildren(); }
    more.hidden = true;
    summary.textContent = '불러오는 중…'; summary.className = 'fbl-summary';
    const q = new URLSearchParams({ select: '*', order: 'created_at.desc', limit: String(PAGE), offset: String(offset) });
    if (gameSel.value) q.set('game_slug', 'eq.' + gameSel.value);
    if (kind) q.set('kind', 'eq.' + kind);
    try {
      const res = await fetch(`${URL}?${q}`, { headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, Prefer: 'count=exact' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const rows = await res.json();
      if (my !== token) return; // a newer filter won
      const range = res.headers.get('content-range') || '';
      total = Number(range.split('/')[1]) || offset + rows.length;
      for (const r of rows) list.append(row(r));
      offset += rows.length;
      summary.textContent = total ? `피드백 ${total}건${offset < total ? ` · ${offset}건 표시` : ''}` : '아직 피드백이 없어요.';
      more.hidden = offset >= total;
    } catch {
      if (my !== token) return;
      summary.textContent = '피드백을 불러오지 못했어요. 잠시 후 새로고침해 주세요.'; summary.className = 'fbl-summary err';
    }
  }

  gameSel.addEventListener('change', () => load(true));
  kinds.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-kind]');
    if (!b) return;
    for (const c of kinds.querySelectorAll('.chip')) c.classList.toggle('on', c === b);
    kind = b.dataset.kind; load(true);
  });
  document.getElementById('fblRefresh').addEventListener('click', () => load(true));
  more.addEventListener('click', () => load(false));
  load(true);
})();
