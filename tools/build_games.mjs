#!/usr/bin/env node
// Builds the games section of the hub from the game repositories next to this one.
//   node tools/build_games.mjs            build every game, media and page
//   node tools/build_games.mjs --pages    only rewrite the HTML pages (fast)
// For each game: a production build of its committed source into games/<slug>/ (the CrazyGames SDK tag is
// removed: off CrazyGames the games run on local saves and show their ads as unavailable), a square tile
// image, a wide poster and a short muted hover clip from its store assets (ffmpeg), and a play page
// games/<slug>.html. games/index.html is the portal grid. sitemap.xml gets every games URL.
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.GAMES_SRC || join(SITE, '..', 'CrazyGames_projects');
const OUT = join(SITE, 'games');
const MEDIA = join(OUT, 'media');
const pagesOnly = process.argv.includes('--pages');
const TODAY = new Date().toISOString().slice(0, 10);

/** newest first; the first one is the big featured tile */
const GAMES = [
  {
    slug: 'inkwarden', dir: 'Inkwarden', title: 'Inkwarden: Living Parchment', ko: '잉크워든',
    tagline: '먹으로 그린 선이 곧 무기가 되는 드로잉 디펜스',
    desc: '양피지 위의 마지막 등불을 지키세요. 마우스나 손가락으로 그린 먹선이 적의 탄을 튕겨내고, 선을 한 바퀴 닫으면 그 안의 그림자가 한꺼번에 봉인됩니다. 불이 번지는 주홍 잉크, 수정 두 개를 잇는 번개 잉크까지 세 가지 잉크와 15장, 보스 3종이 기다립니다.',
    tags: ['액션', '디펜스'],
    controls: ['그리기: 마우스 왼쪽 버튼을 누른 채 드래그 (터치: 손가락으로 그리기)', '잉크 바꾸기: 1 · 2 · 3, 마우스 휠, 하단 잉크병', '모두 지우기: 오른쪽 클릭 또는 Space (잉크 30% 환원)', '일시정지 P · 음소거 M'],
  },
  {
    slug: 'marbleworks', dir: 'marbleworks-sorting-machine', title: 'Marbleworks: The Sorting Machine', ko: '마블웍스',
    tagline: '구슬 200개를 색깔별로 나누는 중력 퍼즐 기계',
    desc: '경사로, 깔때기, 분기기, 색 게이트와 컨베이어를 정해진 부품 수 안에서 조립한 뒤 구슬을 쏟아부으세요. 기계가 돌아가는 동안에도 부품을 고칠 수 있습니다. 5개 장, 80개 레벨과 매일 바뀌는 오늘의 기계가 있습니다.',
    tags: ['퍼즐', '캐주얼'], orient: 'any',
    controls: ['부품 놓기: 부품 서랍에서 끌어다 보드에 놓기', '회전: 고른 부품을 한 번 더 누르기, 마우스 휠, R · Q, 두 손가락', '구슬 붓기 Space · 실행 중 고치기 T · 2배속 F', '지우기 Del · 되돌리기 Z · 일시정지 P'],
  },
  {
    slug: 'haulerang', dir: 'Haulerang_WEB', title: 'Haulerang', ko: '하울러랑',
    tagline: '멀리 던지고, 돌아올 때 잡아야 내 것',
    desc: '부메랑을 멀리 던져 과일과 보물을 낚아채세요. 많이 실을수록 무거워져 돌아오기 힘들고, 돌아올 때 잡지 못하면 전부 바닥에 쏟아집니다. 15종의 부메랑과 공방 업그레이드, 다섯 개의 땅이 있습니다.',
    tags: ['캐주얼'],
    controls: ['길게 눌러 힘 모으기 → 떼면 던지기 (Space 또는 마우스 왼쪽, 터치 가능)', '날아가는 동안 다시 누르면 조금 더 멀리', '돌아올 때 장갑에 닿는 순간 눌러 잡기', '일시정지 P · 음소거 M'],
  },
  {
    slug: 'bistro-empire', dir: 'BistroEmpire_WEB', title: 'Bistro Empire: Street to Skyline', ko: '비스트로 엠파이어',
    tagline: '길거리 포장마차에서 하늘 위 레스토랑까지',
    desc: '작은 노점에서 꼬치를 굽고 서빙하고 돈을 모으세요. 요리사와 서버, 계산원을 고용해 가게를 자동으로 돌리고, 다섯 개의 가게를 차례로 키워 스카이라인 비스트로까지 올라갑니다.',
    tags: ['경영', '캐주얼'],
    controls: ['이동: WASD 또는 방향키, 마우스로 끌기, 터치 조이스틱', '조리·서빙·수금·건설은 다가가면 자동', '탭 열기 1~5 · 업그레이드 U · 일시정지 P'],
  },
  {
    slug: 'echo-heist', dir: 'EchoHeist_WEB', title: 'Echo Heist: Crew of One', ko: '에코 하이스트',
    tagline: '10초 안에 금고를 따라. 과거의 내가 동료가 된다',
    desc: '혼자서는 10초 안에 금고를 부술 수 없습니다. 되감으면 방금 한 플레이가 메아리가 되어 그대로 따라 움직이며 함께 싸웁니다. 나로만 이루어진 팀을 꾸려 24개의 금고를 깨세요.',
    tags: ['액션', '퍼즐'],
    controls: ['이동: WASD 또는 방향키', '대시: Space, Shift 또는 마우스 왼쪽', '사격: 자동', '되감기(이번 루프를 동료로): R 또는 E · 마지막 메아리 취소: Z'],
  },
  {
    slug: 'chroma-frontier', dir: 'ChromaFrontier_WEB', title: 'Chroma Frontier: Color-Mixing Merge Defense', ko: '크로마 프론티어 디펜스',
    tagline: '색을 섞어 합치는 머지 디펜스',
    desc: '빨강·파랑·노랑 원소를 합치고 섞어 주황, 초록, 보라, 그리고 빛과 어둠까지 만들어 보세요. 적마다 약한 색이 있고, 다섯 웨이브마다 보스가 나타납니다.',
    tags: ['디펜스', '전략'],
    controls: ['같은 색·같은 등급끼리 끌어다 합치기', '서로 다른 원색을 합치면 새 색', '빈 칸으로 끌어 옮기기 · 소환 버튼으로 새 타워'],
  },
  {
    slug: 'chroma-frontier-unity', external: '/ChromaFrontier/', shot: 'tools/media-src/chroma-frontier-unity.png', orient: 'portrait',
    title: 'Chroma Frontier', ko: '크로마 프론티어',
    tagline: '원소를 섞어 땅을 빼앗는 턴제 영토전 퍼즐',
    desc: '불·물·번개 원소를 섞어 8×8 보드의 땅을 빼앗는 쿼터뷰 픽셀 퍼즐입니다. 20턴 안에 다섯 장의 패로 전선을 만들고, 원소 조합과 연쇄 반응으로 판을 뒤집으세요. 로그인 없이 게스트로 바로 할 수 있습니다.',
    tags: ['퍼즐', '전략'],
    controls: ['패를 눌러 고른 뒤 보드의 칸을 눌러 놓기', '원소끼리 만나면 조합·연쇄 반응', '세로 화면 게임입니다 (휴대폰에 잘 맞아요)'],
  },
  {
    slug: 'aegis-core', dir: 'aegis-core-neon-bastion', title: 'Aegis Core: Neon Bastion', ko: '이지스 코어',
    tagline: '네온 아레나의 자동 사격 로그라이트',
    desc: '내 기체와 아레나 한가운데의 코어를 함께 지켜야 합니다. 무기는 자동으로 쏘고, 나는 피하고 대시하며 싸울 곳을 고릅니다. 레벨업마다 카드를 골라 무기를 진화시키고 10웨이브 끝의 보스를 쓰러뜨리세요.',
    tags: ['액션'],
    controls: ['이동: WASD 또는 방향키', '대시: Space 또는 Shift (오른쪽 클릭도 가능)', '무기는 가장 가까운 적에게 자동 발사', '일시정지 P'],
  },
  {
    slug: 'orbital-tether', dir: 'orbital-tether-salvage', title: 'Orbital Tether: Zero-G Salvage', ko: '오비탈 테더',
    tagline: '자석 줄로 우주 쓰레기를 끌어와 돈으로 바꾸는 물리 액션',
    desc: '자석 테더로 화물을 붙잡아 모선으로 끌고 오거나, 휘둘러 포탑에 내던지세요. 화물에는 질량이 있고 줄은 늘어나고 흔들립니다. 더 깊은 구역일수록 보상이 커지지만 연료가 바닥나기 전에 돌아와야 합니다.',
    tags: ['액션'],
    controls: ['추진: WASD 또는 방향키', '테더: 화물 위에서 마우스 왼쪽을 누르고 있기', '슬링샷: 휘두르다가 버튼 떼기', '부스트 Shift · Space · 줄 끊기 Q 또는 오른쪽 클릭'],
  },
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const sh = (cmd, cwd) => execSync(cmd, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString();

// ------------------------------------------------------------------ builds and media
if (!pagesOnly) {
  mkdirSync(MEDIA, { recursive: true });
  const ff = (args) => sh(`ffmpeg -loglevel error -y ${args}`, SITE);
  for (const g of GAMES.filter((x) => x.external)) {
    const shot = join(SITE, g.shot);  // portrait 9:16 screenshot
    ff(`-i "${shot}" -vf "crop=iw:iw:0:ih*0.28,scale=480:480" -quality 84 "${join(MEDIA, g.slug + '.webp')}"`);
    const wide = (w, h) => `[0]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=24:2,eq=brightness=-0.06[bg];[0]scale=-1:${h}[fg];[bg][fg]overlay=(W-w)/2:0`;
    ff(`-i "${shot}" -filter_complex "${wide(1200, 675)}" -quality 84 "${join(MEDIA, g.slug + '-wide.webp')}"`);
    ff(`-i "${shot}" -filter_complex "${wide(1200, 630)}" -q:v 4 "${join(MEDIA, g.slug + '-og.jpg')}"`);
    console.log(`${g.slug.padEnd(16)} external ${g.external}`);
  }
  for (const g of GAMES.filter((x) => !x.external)) {
    const dir = join(SRC, g.dir);
    const out = join(OUT, g.slug);
    const head = sh('git log -1 --format=%h', dir).trim();
    const dirty = sh('git status --porcelain', dir).trim();
    if (dirty) throw new Error(`${g.dir} has uncommitted changes; publish committed work only`);
    sh(`npx vite build --outDir "${out}" --emptyOutDir --logLevel error`, dir);
    let html = readFileSync(join(out, 'index.html'), 'utf8');
    // off CrazyGames: no SDK (the games fall back to local saves and offer no ads)
    html = html.replace(/<!--(?:(?!-->)[\s\S])*?crazygames(?:(?!-->)[\s\S])*?-->\s*/gi, '');
    html = html.replace(/<script\b[^>]*sdk\.crazygames\.com[^>]*>\s*<\/script>\s*/gi, '');
    html = html.replace(/<link\b[^>]*crazygames\.com[^>]*>\s*/gi, '');
    if (/crazygames\.com/i.test(html)) throw new Error(`${g.slug}: a CrazyGames reference is left in index.html`);
    html = html.replace('<head>', '<head>\n<meta name="robots" content="noindex">');
    writeFileSync(join(out, 'index.html'), html);
    const st = join(dir, 'store_assets');
    ff(`-i "${join(st, 'cover_square_800x800.png')}" -vf scale=480:480 -quality 84 "${join(MEDIA, g.slug + '.webp')}"`);
    ff(`-i "${join(st, 'cover_landscape_1920x1080.png')}" -vf scale=1200:675 -quality 84 "${join(MEDIA, g.slug + '-wide.webp')}"`);
    ff(`-i "${join(st, 'cover_landscape_1920x1080.png')}" -vf scale=1200:630:force_original_aspect_ratio=increase,crop=1200:630 -q:v 4 "${join(MEDIA, g.slug + '-og.jpg')}"`);
    // hover clip: 6 s from the gameplay part of the landscape preview, square crop
    ff(`-ss 4 -t 6 -i "${join(st, 'preview_landscape_1920x1080.mp4')}" -vf "crop=ih:ih,scale=360:360,fps=24" -an -c:v libx264 -preset slow -crf 30 -pix_fmt yuv420p -movflags +faststart "${join(MEDIA, g.slug + '.mp4')}"`);
    const size = readdirSync(out, { recursive: true }).reduce((a, f) => { const p = join(out, String(f)); return a + (statSync(p).isFile() ? statSync(p).size : 0); }, 0);
    g.build = { head, kb: Math.round(size / 1024) };
    console.log(`${g.slug.padEnd(16)} ${head}  ${g.build.kb} KB`);
  }
  writeFileSync(join(OUT, 'builds.json'), JSON.stringify(Object.fromEntries(GAMES.filter((g) => !g.external).map((g) => [g.slug, { ...g.build, date: TODAY }])), null, 2) + '\n');
}

// ------------------------------------------------------------------ pages
/** the build each page was published from: the feedback form sends it, so a report maps to a version */
const BUILDS = existsSync(join(OUT, 'builds.json')) ? JSON.parse(readFileSync(join(OUT, 'builds.json'), 'utf8')) : {};

/** player feedback under every game: games/feedback.js posts it to the game_feedback table (tools/feedback_table.sql) */
const KINDS = [['bug', '버그'], ['balance', '난이도·밸런스'], ['idea', '아이디어'], ['praise', '칭찬'], ['other', '기타']];
const feedback = (g) => `<section class="section feedback-wrap">
  <div class="wrap">
    <form class="feedback" id="feedback" data-slug="${g.slug}" data-build="${esc(BUILDS[g.slug]?.head ?? '')}" novalidate>
      <div class="fb-head">
        <h2>피드백 보내기</h2>
        <p>버그, 너무 어렵거나 쉬운 부분, 있었으면 하는 기능을 알려 주세요. 하나하나 읽고 다음 업데이트에 반영합니다.</p>
      </div>
      <div class="fb-kinds" role="radiogroup" aria-label="종류">
        ${KINDS.map(([v, t], i) => `<label class="fb-kind"><input type="radio" name="kind" value="${v}"${i === 0 ? ' checked' : ''}><span>${t}</span></label>`).join('\n        ')}
      </div>
      <div class="fb-rating" role="radiogroup" aria-label="별점 (선택)">
        <span class="fb-label">별점 <em>(선택)</em></span>
        ${[1, 2, 3, 4, 5].map((n) => `<label class="fb-star"><input type="radio" name="rating" value="${n}"><span aria-hidden="true">★</span><b class="sr">${n}점</b></label>`).join('')}
      </div>
      <label class="fb-field">
        <span class="fb-label">내용</span>
        <textarea name="message" rows="4" maxlength="1000" required placeholder="예) 3번째 땅에서 부메랑이 화면 밖으로 사라져요 / 공방 업그레이드가 너무 비싸요"></textarea>
        <span class="fb-count"><b id="fbCount">0</b> / 1000</span>
      </label>
      <div class="fb-row">
        <label class="fb-field fb-nick">
          <span class="fb-label">닉네임 <em>(선택)</em></span>
          <input name="nickname" maxlength="24" autocomplete="nickname" placeholder="익명">
        </label>
        <label class="fb-hp" aria-hidden="true">웹사이트<input name="website" tabindex="-1" autocomplete="off"></label>
        <button class="fb-send" type="submit">보내기</button>
      </div>
      <p class="fb-note">이메일·전화번호 같은 개인정보는 적지 마세요. 보낸 내용은 게임 개선에만 쓰이며, 기기 종류(PC/모바일)와 게임 버전이 함께 저장됩니다.</p>
      <p class="fb-status" id="fbStatus" role="status" aria-live="polite"></p>
    </form>
  </div>
</section>
`;

const HEAD = (title, desc, canonical, og) => `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="https://mhsssshin.github.io${canonical}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/css/hub.css">
<link rel="stylesheet" href="/css/games.css">
<meta name="google-adsense-account" content="ca-pub-5359505259767029">
<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-5359505259767029" crossorigin="anonymous"></script>
<!-- Google tag (gtag.js) -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-D57QW48TQX"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
  gtag('config', 'G-D57QW48TQX');
</script>
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="https://mhsssshin.github.io${canonical}">
<meta property="og:site_name" content="댕동 허브">
${og ? `<meta property="og:image" content="https://mhsssshin.github.io${og}">\n<meta name="twitter:card" content="summary_large_image">` : '<meta name="twitter:card" content="summary">'}
</head>`;

/** the games pages' header (the feedback admin page is owner-only: no menu item, the owner bookmarks it) */
const header = (active = 'games') => `<header class="site-header">
  <div class="wrap header-inner">
    <a class="logo" href="/"><span class="logo-mark">댕</span>댕동 허브</a>
    <nav class="nav" aria-label="프로젝트 바로가기">
      <a href="/#tools">웹툴</a>
      <a href="/games/"${active === 'games' ? ' class="on" aria-current="page"' : ''}>게임</a>
      <a href="/#edu">교육</a>
      <a href="/about.html">소개</a>
    </nav>
  </div>
</header>`;
const HEADER = header();

const FOOTER = `<footer class="site-footer">
  <div class="wrap">
    <div class="footer-top">
      <div class="footer-brand">
        <a class="logo" href="/"><span class="logo-mark">댕</span>댕동 허브</a>
        <p>직접 만들고 운영하는 웹 프로젝트 허브. 계산기·게임·교육 앱을 한곳에 모았습니다.</p>
      </div>
      <nav class="footer-links" aria-label="바닥글 링크">
        <a href="/webtool/">댕동 계산기</a>
        <a href="/games/">게임</a>
        <a href="/RR_Math/">로롱수학</a>
        <a href="/about.html">소개</a>
        <a href="/privacy.html">개인정보처리방침</a>
        <a href="/contact.html">문의</a>
      </nav>
    </div>
    <div class="footer-bottom">
      <p>댕동 허브(Dangdong Hub) · 운영: MH · 문의: mhsssshin@gmail.com</p>
      <p>© 2026 Dangdong Hub.</p>
    </div>
  </div>
</footer>`;

const src = (g) => g.external || `/games/${g.slug}/`;
const hasClip = (g) => existsSync(join(MEDIA, g.slug + '.mp4'));
const tile = (g, i, big = false) => `<a class="tile${big ? ' big' : ''}" href="/games/${g.slug}.html" data-tags="${esc(g.tags.join(' '))}" style="--i:${i}">
        <img src="/games/media/${g.slug}.webp" alt="" width="480" height="480" loading="${i < 6 ? 'eager' : 'lazy'}" decoding="async">
${hasClip(g) ? `        <video src="/games/media/${g.slug}.mp4" muted loop playsinline preload="none" aria-hidden="true"></video>
` : ''}        <span class="tile-name"><b>${esc(g.ko)}</b><em>${esc(g.tagline)}</em></span>
      </a>`;

const count = (t) => GAMES.filter((g) => g.tags.includes(t)).length;
const TAGS = [...new Set(GAMES.flatMap((g) => g.tags))].sort((a, b) => count(b) - count(a));

const HOVER_JS = `<script>
// hover (or keyboard focus) plays the tile's short clip, like the big portals do
for (const t of document.querySelectorAll('.tile')) {
  const v = t.querySelector('video');
  if (!v) continue;
  const on = () => { v.preload = 'auto'; v.currentTime = 0; v.play().then(() => t.classList.add('playing')).catch(() => {}); };
  const off = () => { t.classList.remove('playing'); v.pause(); };
  t.addEventListener('mouseenter', on); t.addEventListener('focus', on);
  t.addEventListener('mouseleave', off); t.addEventListener('blur', off);
}
</script>`;

function portal() {
  const desc = `직접 만든 HTML5 웹 게임 ${GAMES.length}종을 설치 없이 바로 플레이하세요. 드로잉 디펜스, 물리 퍼즐, 원버튼 캐주얼, 경영, 액션 로그라이트까지.`;
  return `${HEAD('게임 — 댕동 허브 | 설치 없이 바로 하는 웹 게임', desc, '/games/', `/games/media/${GAMES[0].slug}-og.jpg`)}
<body class="arcade">
${HEADER}
<main>
<section class="arcade-hero">
  <div class="wrap">
    <div class="hero-top">
      <h1>게임</h1>
      <a class="bar-btn fb-link" href="/games/feedback.html" title="플레이어 피드백 (관리자)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H8l-4 4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg><span>피드백 관리</span></a>
    </div>
    <p>직접 만든 웹 게임 ${GAMES.length}종. 아이콘을 누르면 바로 시작합니다. 회원가입도 설치도 없습니다.</p>
    <div class="chips" role="toolbar" aria-label="장르">
      <button class="chip on" data-tag="">전체 <span>${GAMES.length}</span></button>
      ${TAGS.map((t) => `<button class="chip" data-tag="${esc(t)}">${esc(t)} <span>${count(t)}</span></button>`).join('\n      ')}
    </div>
  </div>
</section>
<section class="arcade-grid-wrap">
  <div class="wrap">
    <div class="tiles">
      ${GAMES.map((g, i) => tile(g, i, i === 0)).join('\n      ')}
    </div>
  </div>
</section>
<section class="section arcade-about">
  <div class="wrap">
    <div class="article">
      <h2 style="margin-top:0">모든 게임은 브라우저에서 바로</h2>
      <p>여기 있는 게임은 모두 직접 기획하고 만든 HTML5 게임입니다. PC에서는 마우스와 키보드로, 휴대폰과 태블릿에서는 터치로 플레이할 수 있습니다. 진행 상황은 이 브라우저에 저장되니, 같은 기기·같은 브라우저로 오면 이어서 할 수 있습니다. 이 사이트에서는 게임 안 광고가 나오지 않아 광고를 보고 받는 보상은 쓸 수 없습니다. 휴대폰에서는 플레이를 누르면 전체 화면 가로 모드로 바로 시작합니다.</p>
    </div>
  </div>
</section>
</main>
${FOOTER}
<script>
// genre filter
const chips = document.querySelectorAll('.chip');
for (const c of chips) c.addEventListener('click', () => {
  for (const o of chips) o.classList.toggle('on', o === c);
  const tag = c.dataset.tag;
  for (const t of document.querySelectorAll('.tile')) t.hidden = !!tag && !t.dataset.tags.split(' ').includes(tag);
  document.querySelector('.tiles').classList.toggle('filtered', !!tag);
});
</script>
${HOVER_JS}
</body>
</html>
`;
}

function play(g) {
  const others = GAMES.filter((o) => o !== g);
  const desc = `${g.ko}(${g.title}) — ${g.tagline}. 설치 없이 브라우저에서 바로 플레이하세요.`;
  return `${HEAD(`${g.ko} (${g.title}) — 무료 웹 게임 | 댕동 허브`, desc, `/games/${g.slug}.html`, `/games/media/${g.slug}-og.jpg`)}
<body class="arcade">
${HEADER}
<main>
<section class="stage-wrap">
  <div class="stage-inner">
    <div class="stage${g.orient === 'portrait' ? ' portrait' : ''}" id="stage">
      <button class="stage-start" id="start" style="background-image:url(/games/media/${g.slug}-wide.webp)" aria-label="${esc(g.ko)} 플레이">
        <span class="play-ring"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></span>
        <span class="start-label">플레이</span>
      </button>
    </div>
    <div class="stage-bar${g.orient === 'portrait' ? ' portrait' : ''}">
      <img src="/games/media/${g.slug}.webp" alt="" width="44" height="44">
      <div class="stage-title"><h1>${esc(g.ko)}</h1><span>${esc(g.title)}</span></div>
      <a class="bar-btn" href="${src(g)}" target="_blank" rel="noopener" title="새 탭에서 열기">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>새 탭</span></a>
      <button class="bar-btn" id="fs" title="전체 화면">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>전체 화면</span></button>
    </div>
  </div>
</section>
<section class="section game-info">
  <div class="wrap info-grid">
    <div>
      <div class="tag-row">${g.tags.map((t) => `<span class="gtag">${esc(t)}</span>`).join('')}</div>
      <h2>${esc(g.tagline)}</h2>
      <p class="lead">${esc(g.desc)}</p>
    </div>
    <aside class="howto">
      <h3>조작법</h3>
      <ul>${g.controls.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
    </aside>
  </div>
</section>
${feedback(g)}<section class="arcade-grid-wrap more">
  <div class="wrap">
    <h2 class="more-title">다른 게임</h2>
    <div class="tiles small">
      ${others.map((o, i) => tile(o, i + 1)).join('\n      ')}
    </div>
    <p class="back"><a href="/games/">← 게임 목록으로</a></p>
  </div>
</section>
</main>
${FOOTER}
<script>
// the game loads only when asked, so the page (and the other tiles) stay light
const stage = document.getElementById('stage');
const start = () => {
  if (stage.querySelector('iframe')) return;
  const f = document.createElement('iframe');
  f.src = '${src(g)}';
  f.title = ${JSON.stringify(g.ko)};
  f.allow = 'autoplay; fullscreen; gamepad';
  f.setAttribute('allowfullscreen', '');
  stage.replaceChildren(f);
  stage.classList.add('live');
  f.addEventListener('load', () => f.contentWindow && f.contentWindow.focus());
  f.focus();
};
const goFull = () => {
  start();
  const el = stage;
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (req) req.call(el).then?.(() => screen.orientation && screen.orientation.lock && ${g.orient ? 'null' : "screen.orientation.lock('landscape').catch(() => {})"}).catch(() => { location.href = '${src(g)}'; });
  else location.href = '${src(g)}';
};
// phones: a landscape game in a portrait page is tiny, so Play goes straight to full screen
const touch = matchMedia('(pointer: coarse)').matches && ${g.orient ? 'false' : 'true'};
document.getElementById('start').addEventListener('click', touch ? goFull : start);
document.getElementById('fs').addEventListener('click', goFull);
// keys like Space must reach the game, not scroll this page
window.addEventListener('keydown', (e) => { if (stage.classList.contains('live') && ['Space', 'ArrowUp', 'ArrowDown'].includes(e.code) && document.activeElement === document.body) e.preventDefault(); });
</script>
<script src="/games/feedback.js" defer></script>
${HOVER_JS}
</body>
</html>
`;
}

/** owner-only: every game's player feedback with a status per row (games/feedback-list.js; tools/feedback_admin.sql) */
const STATUSES = [['new', '신규'], ['planned', '예정'], ['apply', '반영'], ['ignore', '무시'], ['done', '반영 완료']];
function feedbackList() {
  const names = Object.fromEntries(GAMES.map((g) => [g.slug, { ko: g.ko, page: `/games/${g.slug}.html`, icon: `/games/media/${g.slug}.webp` }]));
  const head = HEAD('플레이어 피드백 — 게임 | 댕동 허브', '댕동 허브 게임에 플레이어들이 남긴 피드백을 한곳에서 모아 봅니다.', '/games/feedback.html', null)
    .replace('</head>', '<meta name="robots" content="noindex">\n</head>'); // player-written text: not for search results
  return `${head}
<body class="arcade">
${header('')}
<main>
<section class="arcade-hero">
  <div class="wrap">
    <h1>플레이어 피드백</h1>
    <p>게임 페이지 아래 <b>피드백 보내기</b>로 들어온 의견을 최신순으로 모았습니다. 상태를 <b>반영</b>으로 바꾼 의견만 게임 수정에 쓰입니다.</p>
  </div>
</section>
<section class="section fbl-wrap">
  <div class="wrap">
    <form class="fbl-login" id="fblLogin">
      <h2>관리자 전용</h2>
      <p>비밀번호를 입력하세요.</p>
      <div class="fbl-login-row">
        <input type="password" id="fblPass" autocomplete="current-password" required aria-label="비밀번호">
        <button class="fb-send" type="submit">들어가기</button>
      </div>
      <p class="fb-status" id="fblLoginMsg" role="status" aria-live="polite"></p>
    </form>
    <div id="fblMain" hidden>
    <div class="fbl-tools">
      <label class="fbl-select"><span class="sr">게임</span>
        <select id="fblGame">
          <option value="">전체 게임</option>
          ${GAMES.map((g) => `<option value="${g.slug}">${esc(g.ko)}</option>`).join('\n          ')}
        </select>
      </label>
      <div class="chips" id="fblKinds" role="toolbar" aria-label="종류">
        <button class="chip on" data-kind="">전체</button>
        ${KINDS.map(([v, t]) => `<button class="chip" data-kind="${v}">${t}</button>`).join('\n        ')}
      </div>
      <label class="fbl-select"><span class="sr">상태</span>
        <select id="fblStatus">
          <option value="">모든 상태</option>
          ${STATUSES.map(([v, t]) => `<option value="${v}">${t}</option>`).join('\n          ')}
        </select>
      </label>
      <button class="bar-btn fbl-refresh" id="fblRefresh" title="새로고침">새로고침</button>
      <button class="bar-btn" id="fblLogout" title="잠그기">잠그기</button>
    </div>
    <p class="fbl-summary" id="fblSummary" role="status" aria-live="polite">불러오는 중…</p>
    <div class="fbl-table" role="table" aria-label="피드백 목록">
      <div class="fbl-row fbl-th" role="row"><span role="columnheader">게임</span><span role="columnheader">피드백 내용</span><span role="columnheader">상태</span></div>
      <div id="fblList" role="rowgroup"></div>
    </div>
    <button class="bar-btn fbl-more" id="fblMore" hidden>더 보기</button>
    </div>
  </div>
</section>
</main>
${FOOTER}
<script id="fblGames" type="application/json">${JSON.stringify(names).replace(/</g, '\\u003c')}</script>
<script id="fblKindNames" type="application/json">${JSON.stringify(Object.fromEntries(KINDS))}</script>
<script id="fblStatusNames" type="application/json">${JSON.stringify(Object.fromEntries(STATUSES))}</script>
<script src="/games/feedback-list.js" defer></script>
</body>
</html>
`;
}

writeFileSync(join(OUT, 'index.html'), portal());
writeFileSync(join(OUT, 'feedback.html'), feedbackList());
for (const g of GAMES) writeFileSync(join(OUT, `${g.slug}.html`), play(g));

// ------------------------------------------------------------------ sitemap
const smPath = join(SITE, 'sitemap.xml');
let sm = readFileSync(smPath, 'utf8');
sm = sm.replace(/\s*<url>\s*<loc>https:\/\/mhsssshin\.github\.io\/games\/[^<]*<\/loc>[\s\S]*?<\/url>/g, '');
const entry = (path, pr) => `\n  <url>\n    <loc>https://mhsssshin.github.io${path}</loc>\n    <lastmod>${TODAY}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>${pr}</priority>\n  </url>`;
sm = sm.replace('</urlset>', entry('/games/', '0.9') + GAMES.map((g) => entry(`/games/${g.slug}.html`, '0.8')).join('') + '\n</urlset>');
writeFileSync(smPath, sm);
console.log(`pages: games/index.html + ${GAMES.length} play pages, sitemap updated`);
if (!existsSync(join(SITE, 'css', 'games.css'))) console.warn('css/games.css is missing');
