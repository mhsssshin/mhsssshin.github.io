// Player feedback form under every game page (tools/build_games.mjs writes the form).
// Rows go to the Supabase table game_feedback (tools/feedback_table.sql): insert only from here,
// no update or delete. The key is the project's publishable key (public by design; RLS guards the table).
(() => {
  const URL = 'https://waevdbksckdgdnazmtkl.supabase.co/rest/v1/game_feedback';
  const KEY = 'sb_publishable_B2SaieIHhmnwywknUGgorA_pkfm-Fwh';
  const COOLDOWN_MS = 30000;
  const form = document.getElementById('feedback');
  if (!form) return;
  const msg = form.elements.namedItem('message');
  const count = document.getElementById('fbCount');
  const status = document.getElementById('fbStatus');
  const send = form.querySelector('.fb-send');
  const say = (text, kind) => { status.textContent = text; status.className = 'fb-status' + (kind ? ' ' + kind : ''); };
  msg.addEventListener('input', () => { count.textContent = String(msg.value.length); if (status.classList.contains('err')) say(''); });
  // keys typed here must not reach the game's page-level handlers
  form.addEventListener('keydown', (e) => e.stopPropagation());

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const message = String(data.get('message') || '').trim();
    if (String(data.get('website') || '')) { say('보냈어요. 고마워요!', 'ok'); form.reset(); return; } // bots fill the hidden field
    if (message.length < 2) { say('내용을 두 글자 이상 적어 주세요.', 'err'); msg.focus(); return; }
    let last = 0;
    try { last = Number(localStorage.getItem('fb_last_' + form.dataset.slug) || 0); } catch { /* storage off */ }
    if (Date.now() - last < COOLDOWN_MS) { say('잠시 후 다시 보내 주세요.', 'err'); return; }
    const rating = Number(data.get('rating') || 0);
    const row = {
      game_slug: form.dataset.slug,
      build: form.dataset.build || null,
      kind: String(data.get('kind') || 'other'),
      rating: rating >= 1 && rating <= 5 ? rating : null,
      message: message.slice(0, 1000),
      nickname: String(data.get('nickname') || '').trim().slice(0, 24) || null,
      device: matchMedia('(pointer: coarse)').matches ? 'mobile' : 'desktop',
    };
    send.disabled = true; say('보내는 중…');
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 10000);
      const res = await fetch(URL, {
        method: 'POST', signal: ctl.signal,
        headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(row),
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      try { localStorage.setItem('fb_last_' + form.dataset.slug, String(Date.now())); } catch { /* storage off */ }
      form.reset(); count.textContent = '0';
      say('보냈어요. 소중한 의견 고마워요!', 'ok');
    } catch {
      say('보내지 못했어요. 잠시 후 다시 시도해 주세요.', 'err');
    } finally {
      send.disabled = false;
    }
  });
})();
