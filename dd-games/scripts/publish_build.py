#!/usr/bin/env python3
"""
DD 게임즈 — 불변 .zip 빌드 → 격리 호스팅(Cloudflare Pages `ddgames-play`) 퍼블리시 (2027-01-03)

업로드된 .zip 빌드(Storage `dd-builds` · 불변 스냅샷)를 내려받아 안전하게 풀고
`work/dd-games-play/g/<slug>/v<n>/` 에 스테이징한 뒤 Cloudflare Pages 프로젝트 `ddgames-play` 로 배포한다.

  https://ddgames-play.pages.dev/g/<slug>/v<n>/index.html

왜 격리 오리진인가?
  · ddgames-kr.pages.dev(메인 오락실)와 다른 사이트(pages.dev 는 PSL private suffix) → 메인 사이트의 쿠키·Supabase 세션(localStorage)에 접근 불가.
  · 버전이 경로에 박혀 있어(v1, v2 …) 불변 — 새 버전을 승인하기 전까지 기존 라이브는 절대 바뀌지 않는다.
  · 승인(dd_review_submission) 시 dd_games.play_url 이 원자적으로 https://ddgames-play.pages.dev/g/<slug>/v<n>/ 로 교체된다.

사용
  python3 scripts/publish_build.py --slug mini-donut --version 1            # 스테이징 + 배포
  python3 scripts/publish_build.py --submission-id <uuid>                   # dd_submissions 기준
  python3 scripts/publish_build.py --slug mini-donut --version 1 --no-deploy # 스테이징만
  python3 scripts/publish_build.py --remove --slug mini-donut --version 1   # 테스트 정리(디렉터리 삭제 + 재배포)

환경: SUPABASE_DD_SECRET_KEY (vault 명명 시크릿) · CLOUDFLARE_API_TOKEN · CLOUDFLARE_ACCOUNT_ID
"""
import argparse, json, os, re, shutil, subprocess, sys, urllib.request, zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
WORKSPACE = REPO.parent
PLAY_DIR = WORKSPACE / 'dd-games-play'
HOST_BASE = 'https://ddgames-play.pages.dev'
SUPABASE_DEFAULT = 'https://waevdbksckdgdnazmtkl.supabase.co'
CF_ACCOUNT = os.environ.get('CLOUDFLARE_ACCOUNT_ID') or '739f380eba4510bf661bffe07f465779'
NODE_BIN = '/workspace/.tools/node-v24.24.0-linux-x64/bin'
WRANGLER = '/workspace/.tools/wrangler-tool/node_modules/wrangler/bin/wrangler.js'

ZIP_MAX_BYTES = 25 * 1024 * 1024
ZIP_MAX_FILES = 600
ZIP_MAX_UNCOMPRESSED = 150 * 1024 * 1024
ALLOWED_EXT = {
    'html', 'htm', 'js', 'mjs', 'css', 'json', 'txt', 'map', 'wasm',
    'png', 'webp', 'jpg', 'jpeg', 'gif', 'svg', 'ico',
    'mp3', 'ogg', 'wav', 'mp4', 'webm',
    'woff2', 'woff', 'ttf', 'otf',
}

LANDING = """<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>DD 게임즈 — 게임 샌드박스 호스트</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#2b1e3a;color:#fff6e9;font-family:system-ui,'Apple SD Gothic Neo','Noto Sans KR',sans-serif;text-align:center;padding:24px}
.card{max-width:420px}.emoji{font-size:44px}h1{font-size:20px;margin:10px 0 6px}p{font-size:13.5px;line-height:1.6;color:#e9d9c4}a{color:#ffd65c;font-weight:800}</style></head>
<body><div class="card"><div class="emoji">🎮</div><h1>DD 게임즈 게임 샌드박스 호스트</h1>
<p>게임 빌드는 <b>/g/&lt;slug&gt;/v&lt;버전&gt;/</b> 주소에서 서빙됩니다.<br>오락실은 <a href="https://ddgames-kr.pages.dev/">ddgames-kr.pages.dev</a> 에서.</p></div></body></html>
"""

HEADERS = """/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Robots-Tag: noindex
"""


def sb_key():
    key = os.environ.get('SUPABASE_DD_SECRET_KEY') or os.environ.get('SUPABASE_SERVICE_ROLE_KEY') or ''
    if not key:
        raise SystemExit('SUPABASE_DD_SECRET_KEY 가 필요합니다')
    return key


def sb(path, method='GET'):
    key = sb_key()
    base = (os.environ.get('SUPABASE_URL') or SUPABASE_DEFAULT).rstrip('/')
    req = urllib.request.Request(base + path, method=method, headers={'apikey': key, 'Authorization': f'Bearer {key}', 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=40) as r:
        raw = r.read().decode('utf-8')
        return json.loads(raw) if raw else None


def fetch_build(args):
    if args.submission_id:
        rows = sb(f'/rest/v1/dd_submissions?id=eq.{args.submission_id}&select=*')
        if not rows:
            raise SystemExit('submission not found')
        s = rows[0]
        if not s.get('build_zip_path'):
            raise SystemExit('이 신청은 .zip 빌드가 없습니다 (레거시 URL 제출)')
        pl = s.get('game_payload') or {}
        return {'slug': pl.get('slug'), 'version': s.get('build_version'), 'zip_path': s.get('build_zip_path'), 'status': s.get('status')}
    rows = sb(f'/rest/v1/dd_builds?slug=eq.{args.slug}&version=eq.{args.version}&select=*')
    if not rows:
        raise SystemExit(f'dd_builds 에 {args.slug} v{args.version} 가 없습니다')
    b = rows[0]
    return {'slug': b['slug'], 'version': b['version'], 'zip_path': b['build_zip_path'], 'status': b['status']}


def download(path):
    key = sb_key()
    base = (os.environ.get('SUPABASE_URL') or SUPABASE_DEFAULT).rstrip('/')
    url = f'{base}/storage/v1/object/dd-builds/{path.lstrip("/")}'
    req = urllib.request.Request(url, headers={'apikey': key, 'Authorization': f'Bearer {key}'})
    dest = Path('/workspace/tmp') / f'dd_build_dl_{os.getpid()}.zip'
    dest.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(req, timeout=90) as r, open(dest, 'wb') as f:
        shutil.copyfileobj(r, f, 1024 * 256)
    return dest


def safe_extract(zip_path, dest):
    dest = Path(dest).resolve()
    dest.mkdir(parents=True, exist_ok=True)
    size = os.path.getsize(zip_path)
    if size > ZIP_MAX_BYTES:
        raise SystemExit(f'zip 이 25MB 초과 ({size})')
    total, count = 0, 0
    with zipfile.ZipFile(zip_path) as z:
        for zi in z.infolist():
            name = zi.filename.replace('\\', '/')
            if name.endswith('/'):
                continue
            if name.startswith('/') or re.match(r'^[a-zA-Z]:', name) or '..' in name.split('/'):
                raise SystemExit(f'안전하지 않은 경로: {name[:80]}')
            if name.startswith('__MACOSX/') or name.endswith('.DS_Store'):
                continue
            ext = name.rsplit('.', 1)[-1].lower() if '.' in name.rsplit('/', 1)[-1][1:] else ''
            if ext not in ALLOWED_EXT:
                raise SystemExit(f'허용되지 않은 확장자: {name[:80]}')
            count += 1
            total += zi.file_size
            if count > ZIP_MAX_FILES or total > ZIP_MAX_UNCOMPRESSED:
                raise SystemExit('파일 수/해제 용량 제한 초과')
            out = (dest / name).resolve()
            if not str(out).startswith(str(dest) + os.sep):
                raise SystemExit(f'안전하지 않은 경로: {name[:80]}')
            out.parent.mkdir(parents=True, exist_ok=True)
            with z.open(zi) as src, open(out, 'wb') as dst:
                shutil.copyfileobj(src, dst, 1024 * 256)
    if not (dest / 'index.html').is_file():
        raise SystemExit('zip 루트에 index.html 이 없습니다')
    return {'files': count, 'uncompressed': total}


def ensure_base():
    PLAY_DIR.mkdir(parents=True, exist_ok=True)
    if not (PLAY_DIR / 'index.html').exists():
        (PLAY_DIR / 'index.html').write_text(LANDING, encoding='utf-8')
    if not (PLAY_DIR / '_headers').exists():
        (PLAY_DIR / '_headers').write_text(HEADERS, encoding='utf-8')


def deploy():
    env = dict(os.environ)
    env['PATH'] = NODE_BIN + os.pathsep + env.get('PATH', '')
    env['CLOUDFLARE_API_TOKEN'] = os.environ.get('CLOUDFLARE_API_TOKEN', '')
    env['CLOUDFLARE_ACCOUNT_ID'] = CF_ACCOUNT
    env['CI'] = 'true'
    cmd = ['node', WRANGLER, 'pages', 'deploy', '.', '--project-name', 'ddgames-play', '--branch', 'main', '--commit-dirty=true']
    print('▶', ' '.join(cmd), '(cwd=work/dd-games-play)')
    r = subprocess.run(cmd, cwd=str(PLAY_DIR), env=env, capture_output=True, text=True, timeout=300)
    tail = (r.stdout + '\n' + r.stderr).strip().splitlines()[-12:]
    print('\n'.join(tail))
    if r.returncode != 0:
        raise SystemExit(f'wrangler pages deploy 실패 (code {r.returncode})')


def main():
    ap = argparse.ArgumentParser(description='DD 게임즈 불변 빌드 → 격리 호스팅(dddgames-play.pages.dev) 퍼블리시')
    ap.add_argument('--slug'); ap.add_argument('--version', type=int)
    ap.add_argument('--submission-id')
    ap.add_argument('--remove', action='store_true', help='해당 버전 폴더를 제거하고 재배포(테스트 정리용)')
    ap.add_argument('--no-deploy', action='store_true')
    args = ap.parse_args()
    if not args.submission_id and not (args.slug and args.version):
        ap.error('--slug + --version 또는 --submission-id 가 필요합니다')

    ensure_base()

    if args.remove:
        target = PLAY_DIR / 'g' / args.slug / f'v{args.version}'
        if target.exists():
            shutil.rmtree(target)
            print('removed', target)
        else:
            print('not found (nothing to remove):', target)
        parent = PLAY_DIR / 'g' / args.slug
        if parent.exists() and not any(parent.iterdir()):
            parent.rmdir()
        if not args.no_deploy:
            deploy()
        return

    b = fetch_build(args)
    slug, version, zip_path = b['slug'], b['version'], b['zip_path']
    target = PLAY_DIR / 'g' / slug / f'v{version}'
    print(f"빌드: {slug} v{version} · {zip_path} · 상태 {b['status']}")
    if target.exists():
        shutil.rmtree(target)
    dl = download(zip_path)
    try:
        meta = safe_extract(dl, target)
    finally:
        try: dl.unlink()
        except Exception: pass
    print(f"해제 완료: {meta['files']}개 파일 · {meta['uncompressed'] / 1024:.1f} KB → {target}")
    hosted = f'{HOST_BASE}/g/{slug}/v{version}/'
    print('격리 호스팅 URL:', hosted)
    if not args.no_deploy:
        deploy()
        print('배포 후 확인:', hosted + 'index.html')
    print(json.dumps({'slug': slug, 'version': version, 'hosted_url': hosted, **meta}, ensure_ascii=False))


if __name__ == '__main__':
    main()
