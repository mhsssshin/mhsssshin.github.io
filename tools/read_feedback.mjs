#!/usr/bin/env node
// Prints player feedback from the game_feedback table (read only).
//   node tools/read_feedback.mjs                 last 30 days, every game
//   node tools/read_feedback.mjs haulerang 7     one game, last 7 days
//   node tools/read_feedback.mjs all 90 --json   raw rows as JSON
const URL = 'https://waevdbksckdgdnazmtkl.supabase.co/rest/v1/game_feedback';
const KEY = 'sb_publishable_B2SaieIHhmnwywknUGgorA_pkfm-Fwh';
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const slug = args[0] && args[0] !== 'all' ? args[0] : null;
const days = Number(args[1] || 30);
const since = new Date(Date.now() - days * 86400000).toISOString();
const q = new URLSearchParams({ select: '*', order: 'created_at.desc', limit: '1000', created_at: `gte.${since}` });
if (slug) q.set('game_slug', `eq.${slug}`);
const res = await fetch(`${URL}?${q}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
if (!res.ok) { console.error(`HTTP ${res.status}: ${await res.text()}`); process.exit(1); }
const rows = await res.json();
if (process.argv.includes('--json')) { console.log(JSON.stringify(rows, null, 2)); process.exit(0); }
const by = new Map();
for (const r of rows) { const a = by.get(r.game_slug) ?? []; a.push(r); by.set(r.game_slug, a); }
console.log(`${rows.length} feedback rows since ${since.slice(0, 10)}${slug ? ` for ${slug}` : ''}`);
for (const [g, list] of by) {
  const rated = list.filter((r) => r.rating);
  const avg = rated.length ? (rated.reduce((s, r) => s + r.rating, 0) / rated.length).toFixed(1) : '-';
  const kinds = Object.entries(list.reduce((m, r) => ({ ...m, [r.kind]: (m[r.kind] ?? 0) + 1 }), {})).map(([k, n]) => `${k} ${n}`).join(', ');
  console.log(`\n== ${g}: ${list.length} (avg ★ ${avg}; ${kinds})`);
  for (const r of list) {
    const stars = r.rating ? '★'.repeat(r.rating) : '';
    console.log(`- ${r.created_at.slice(0, 16).replace('T', ' ')} [${r.kind}] ${stars} ${r.device ?? ''} build ${r.build ?? '?'}${r.nickname ? ` — ${r.nickname}` : ''}\n  ${r.message.replace(/\s+/g, ' ')}`);
  }
}
