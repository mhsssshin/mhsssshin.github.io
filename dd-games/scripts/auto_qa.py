#!/usr/bin/env python3
"""
DD 게임즈 자동 QA 러너 (2027-01-02)
====================================
Playwright 로 게임 `play_url` 에 접속해 실측한다:
  · 데스크톱 1280×720 + 모바일 390×844 (DPR2 · 터치 · is_mobile)
  · HTTP 200 · 로드 시간(load_ms) · 콘솔 에러 수 · 기본 FPS 샘플(≈2.5s rAF) · 실제 방향(orientation) 감지
  · 0~100 점수 + 통과 여부(passed) 계산 → JSON 출력

사용 예
  python3 scripts/auto_qa.py --url https://mhsssshin.github.io/games/hotel-midnight/ --out qa.json
  python3 scripts/auto_qa.py --url ... --submission-id <uuid> --sql-out qa.sql
  SUPABASE_URL=... SUPABASE_ACCESS_TOKEN=<admin JWT> python3 scripts/auto_qa.py --url ... --submission-id <uuid> --post

--sql-out 은 Supabase SQL Editor / psql 에서 dd_qa_runs 적재 + dd_submissions 상태 갱신용 INSERT/UPDATE 문을 만든다.

.zip 빌드 검사 (2027-01-03)
  python3 scripts/auto_qa.py --zip ./game-build.zip --out qa.json
  python3 scripts/auto_qa.py --zip-url "<owner_id>/<slug>/v1/build.zip" --submission-id <uuid> --out qa.json
    → 압축을 안전하게 해제한 임시 격리 폴더에서 로컬 HTTP 서버를 띄워 실측한다(같은 검사 항목·배점).
    → --zip-url 은 Storage `dd-builds` 버킷 경로(또는 전체 URL). 비공개 버킷 읽기는 SUPABASE_DD_SECRET_KEY(환경변수)만 사용.
"""
import argparse, functools, http.server, json, os, re, shutil, socketserver, sys, tempfile, threading, time, urllib.request, zipfile
from datetime import datetime, timezone

# .zip 빌드 안전 해제 규칙 (agent-guide.md 와 동일)
ZIP_MAX_BYTES = 25 * 1024 * 1024
ZIP_MAX_FILES = 600
ZIP_MAX_UNCOMPRESSED = 150 * 1024 * 1024
ZIP_ALLOWED_EXT = {
    'html', 'htm', 'js', 'mjs', 'css', 'json', 'txt', 'map', 'wasm',
    'png', 'webp', 'jpg', 'jpeg', 'gif', 'svg', 'ico',
    'mp3', 'ogg', 'wav', 'mp4', 'webm',
    'woff2', 'woff', 'ttf', 'otf',
}


def _ext(name):
    base = name.rsplit('/', 1)[-1]
    return base.rsplit('.', 1)[-1].lower() if '.' in base[1:] else ''


def safe_extract_zip(zip_path, dest):
    """경로 이탈·허용 확장자·용량·개수 제한을 지키며 해제. 반환: 파일 수·해제 바이트."""
    if os.path.getsize(zip_path) > ZIP_MAX_BYTES:
        raise RuntimeError(f'zip 이 25MB 를 넘습니다 ({os.path.getsize(zip_path)} bytes)')
    total, count = 0, 0
    with zipfile.ZipFile(zip_path) as z:
        infos = z.infolist()
        for zi in infos:
            name = zi.filename.replace('\\', '/')
            if name.endswith('/'):
                continue
            if name.startswith('/') or re.match(r'^[a-zA-Z]:', name) or '..' in name.split('/'):
                raise RuntimeError(f'안전하지 않은 zip 경로: {name[:80]}')
            if name.startswith('__MACOSX/') or name.endswith('.DS_Store'):
                continue
            ext = _ext(name)
            if ext not in ZIP_ALLOWED_EXT:
                raise RuntimeError(f'허용되지 않은 확장자: {name[:80]}')
            count += 1
            total += zi.file_size
            if count > ZIP_MAX_FILES or total > ZIP_MAX_UNCOMPRESSED:
                raise RuntimeError('zip 파일 수/해제 용량 제한 초과 (600개, 150MB)')
            out = os.path.normpath(os.path.join(dest, name))
            if not out.startswith(os.path.normpath(dest) + os.sep):
                raise RuntimeError(f'안전하지 않은 zip 경로: {name[:80]}')
            os.makedirs(os.path.dirname(out), exist_ok=True)
            with z.open(zi) as src, open(out, 'wb') as dst:
                shutil.copyfileobj(src, dst, 1024 * 256)
    if not os.path.isfile(os.path.join(dest, 'index.html')):
        raise RuntimeError('zip 루트에 index.html 이 없습니다')
    return {'files': count, 'uncompressed': total}


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve_dir(directory):
    srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), functools.partial(_Quiet, directory=directory))
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


def download_build_zip(ref):
    """ref = 로컬 경로 | Storage 버킷 내부 경로(`owner/slug/v1/build.zip`) | 전체 URL."""
    if os.path.isfile(ref):
        return ref, None
    base = (os.environ.get('SUPABASE_URL') or 'https://waevdbksckdgdnazmtkl.supabase.co').rstrip('/')
    key = os.environ.get('SUPABASE_DD_SECRET_KEY') or os.environ.get('SUPABASE_SERVICE_ROLE_KEY') or ''
    if ref.startswith('http://') or ref.startswith('https://'):
        url = ref
    else:
        url = f'{base}/storage/v1/object/dd-builds/{ref.lstrip("/")}'
    if not key:
        raise RuntimeError('SUPABASE_DD_SECRET_KEY 가 없어 비공개 빌드 버킷을 읽을 수 없습니다')
    req = urllib.request.Request(url, headers={'apikey': key, 'Authorization': f'Bearer {key}'})
    fd, path = tempfile.mkstemp(suffix='.zip', prefix='dd_build_')
    with urllib.request.urlopen(req, timeout=60) as r, os.fdopen(fd, 'wb') as f:
        shutil.copyfileobj(r, f, 1024 * 256)
    return path, path


try:
    from playwright.sync_api import sync_playwright
except Exception as e:  # pragma: no cover
    print('playwright is required: pip install playwright && playwright install chromium', file=sys.stderr)
    raise

DESKTOP = {'width': 1280, 'height': 720}
MOBILE = {'width': 390, 'height': 844}
FPS_SAMPLE_MS = 2500

# 게임 로드 후 FPS·방향·콘텐츠 감지용 페이지 내 스크립트
PROBE_JS = """
async (sampleMs) => {
  const raf = () => new Promise(res => {
    let n = 0; const t0 = performance.now();
    const f = (t) => { n++; if (t - t0 >= sampleMs) res({ frames: n, ms: t - t0, fps: n * 1000 / Math.max(1, t - t0) }); else requestAnimationFrame(f); };
    requestAnimationFrame(f);
  });
  const sample = await raf();
  // 가장 큰 canvas(없으면 body)의 표시 비율로 실제 방향을 추정
  let best = null;
  for (const c of document.querySelectorAll('canvas')) {
    const r = c.getBoundingClientRect();
    if (!best || r.width * r.height > best.w * best.h) best = { w: r.width, h: r.height };
  }
  let ratio = 0, source = 'none';
  if (best && best.w > 0 && best.h > 0) { ratio = best.w / best.h; source = 'canvas'; }
  else { const r = document.body.getBoundingClientRect(); ratio = r.width / Math.max(1, r.height); source = 'body'; }
  let orientation = 'any';
  if (ratio < 0.9) orientation = 'portrait';
  else if (ratio > 1.1) orientation = 'landscape';
  return {
    fps: Math.round(sample.fps * 10) / 10,
    frames: sample.frames,
    orientation,
    orientation_ratio: Math.round(ratio * 100) / 100,
    orientation_source: source,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    has_canvas: document.querySelectorAll('canvas').length > 0,
    body_children: document.body ? document.body.children.length : 0,
    title: document.title || '',
  };
}
"""


def measure(browser, url, viewport, mobile: bool, timeout_ms: int, sample_ms: int):
    ctx = browser.new_context(
        viewport=viewport, device_scale_factor=2 if mobile else 1,
        has_touch=mobile, is_mobile=mobile,
    )
    page = ctx.new_page()
    out = {
        'status': None, 'load_ms': None, 'console_errors': 0, 'page_errors': 0,
        'failed_requests': 0, 'fps': None, 'orientation': 'unknown', 'orientation_ratio': None,
        'orientation_source': None, 'has_canvas': False, 'sample': None, 'errors': [],
    }
    errors = []
    page.on('console', lambda m: (out.__setitem__('console_errors', out['console_errors'] + 1), errors.append(m.text[:200])) if m.type == 'error' else None)
    page.on('pageerror', lambda e: (out.__setitem__('page_errors', out['page_errors'] + 1), errors.append(str(e)[:200])))

    def on_failed(req):
        u = req.url
        if u.startswith('data:') or u.startswith('blob:'):
            return
        out['failed_requests'] += 1
    page.on('requestfailed', on_failed)

    t0 = time.perf_counter()
    try:
        resp = page.goto(url, wait_until='load', timeout=timeout_ms)
        out['load_ms'] = int(round((time.perf_counter() - t0) * 1000))
        out['status'] = resp.status if resp else None
    except Exception as e:
        out['load_ms'] = int(round((time.perf_counter() - t0) * 1000))
        out['errors'].append('goto: ' + str(e)[:200])
        ctx.close()
        out['errors'] = errors[:5] + out['errors']
        return out

    # 게임 첫 프레임이 자리 잡을 시간을 잠깐 준 뒤 FPS·방향 프로브
    page.wait_for_timeout(400)
    try:
        probe = page.evaluate(PROBE_JS, sample_ms)
        out['fps'] = probe.get('fps')
        out['orientation'] = probe.get('orientation', 'unknown')
        out['orientation_ratio'] = probe.get('orientation_ratio')
        out['orientation_source'] = probe.get('orientation_source')
        out['has_canvas'] = bool(probe.get('has_canvas'))
        out['sample'] = probe
    except Exception as e:
        out['errors'].append('probe: ' + str(e)[:200])
    out['errors'] = errors[:5] + out['errors']
    ctx.close()
    return out


def score_and_verdict(desktop, mobile):
    """0~100 점수 · 통과 판정 (문서화된 규칙)"""
    d_ok = desktop.get('status') == 200
    m_ok_status = mobile.get('status') == 200
    mobile_ok = bool(m_ok_status and mobile.get('page_errors', 0) == 0
                     and (mobile.get('has_canvas') or (mobile.get('body_children') or 0) > 0))
    errors = int(desktop.get('console_errors', 0)) + int(desktop.get('page_errors', 0)) \
        + int(mobile.get('console_errors', 0)) + int(mobile.get('page_errors', 0))
    load_ms = max(int(desktop.get('load_ms') or 99999), 0)
    fps_vals = [f for f in (desktop.get('fps'), mobile.get('fps')) if isinstance(f, (int, float))]
    fps_avg = round(sum(fps_vals) / len(fps_vals), 1) if fps_vals else 0.0

    score = 0
    # 1) HTTP 200 (데스크톱 15 · 모바일 15)
    if d_ok: score += 15
    if m_ok_status: score += 15
    # 2) 콘솔 에러 0 (20 · 에러 1개당 -5, 하한 0)
    score += max(0, 20 - 5 * errors)
    # 3) 로드 시간 (15 · 1.5s 이하 만점, 5s 이상 0)
    if load_ms <= 1500: score += 15
    elif load_ms < 5000: score += int(round(15 * (5000 - load_ms) / 3500))
    # 4) FPS (20 · 50 이상 만점, 20 미만 0)
    if fps_avg >= 50: score += 20
    elif fps_avg > 20: score += int(round(20 * (fps_avg - 20) / 30))
    # 5) 모바일 대응 (15)
    if mobile_ok: score += 15
    score = max(0, min(100, score))

    passed = bool(d_ok and m_ok_status and mobile_ok and errors == 0 and fps_avg >= 30 and load_ms <= 6000 and score >= 60)
    orientation = mobile.get('orientation') if mobile.get('orientation') not in (None, 'unknown') else desktop.get('orientation', 'unknown')
    return {
        'score': score,
        'passed': passed,
        'fps_avg': fps_avg,
        'console_errors': errors,
        'load_ms': load_ms,
        'mobile_ok': mobile_ok,
        'orientation_detected': orientation if orientation in ('portrait', 'landscape', 'any') else 'unknown',
        'grade': 'A' if score >= 85 else 'B' if score >= 70 else 'C' if score >= 60 else 'D',
    }


def sql_text(submission_id, result):
    """SQL Editor / psql 용 INSERT + UPDATE 문 (문자열은 단순 이스케이프)"""
    rep = json.dumps(result['report_json'], ensure_ascii=False).replace("'", "''")
    fp = 'null' if result.get('fps_avg') is None else float(result['fps_avg'])
    lm = 'null' if result.get('load_ms') is None else int(result['load_ms'])
    od = result.get('orientation_detected') or 'unknown'
    sub = submission_id.replace("'", "''")
    status = 'qa_passed' if result['passed'] else 'qa_failed'
    return (
        "insert into public.dd_qa_runs (submission_id, score, passed, fps_avg, console_errors, load_ms, mobile_ok, orientation_detected, report_json, runner)\n"
        f"values ('{sub}', {int(result['score'])}, {'true' if result['passed'] else 'false'}, {fp}, {int(result['console_errors'])}, {lm}, "
        f"{'true' if result['mobile_ok'] else 'false'}, '{od}', '{rep}'::jsonb, '{result.get('runner', 'local')}');\n"
        f"update public.dd_submissions set status = '{status}' where id = '{sub}' and status not in ('approved', 'rejected');\n"
    )


def post_to_supabase(submission_id, result):
    base = (os.environ.get('SUPABASE_URL') or '').rstrip('/')
    token = os.environ.get('SUPABASE_ACCESS_TOKEN') or os.environ.get('SUPABASE_SERVICE_ROLE_KEY') or ''
    if not base or not token:
        print('SUPABASE_URL / SUPABASE_ACCESS_TOKEN 이 없어 --post 를 건너뜁니다', file=sys.stderr)
        return None
    body = json.dumps({
        'p_submission_id': submission_id,
        'p_result': {
            'score': result['score'], 'passed': result['passed'], 'fps_avg': result['fps_avg'],
            'console_errors': result['console_errors'], 'load_ms': result['load_ms'],
            'mobile_ok': result['mobile_ok'], 'orientation_detected': result['orientation_detected'],
            'report_json': result['report_json'], 'runner': result.get('runner', 'local'),
        },
    }).encode('utf-8')
    req = urllib.request.Request(f'{base}/rest/v1/rpc/dd_attach_qa_run', data=body, method='POST', headers={
        'apikey': os.environ.get('SUPABASE_ANON_KEY', token),
        'Authorization': f'Bearer {token}',
        'Content-Type': 'application/json',
    })
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode('utf-8'))


def run(url, timeout_ms=30000, sample_ms=FPS_SAMPLE_MS, headed=False, zip_ref=None):
    """zip_ref 가 있으면: 받아서 → 안전 해제 → 로컬 격리 폴더 HTTP 서버 → 실측."""
    extracted = None
    srv = None
    cleanup_dl = None
    build_meta = None
    try:
        if zip_ref:
            zip_path, cleanup_dl = download_build_zip(zip_ref)
            extracted = tempfile.mkdtemp(prefix='dd_build_extract_')
            build_meta = safe_extract_zip(zip_path, extracted)
            build_meta['zip_ref'] = zip_ref
            srv, port = serve_dir(extracted)
            url = f'http://127.0.0.1:{port}/index.html'
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=not headed)
            desktop = measure(browser, url, DESKTOP, False, timeout_ms, sample_ms)
            mobile = measure(browser, url, MOBILE, True, timeout_ms, sample_ms)
            browser.close()
    finally:
        if srv is not None:
            try: srv.shutdown()
            except Exception: pass
        if extracted:
            shutil.rmtree(extracted, ignore_errors=True)
        if cleanup_dl:
            try: os.remove(cleanup_dl)
            except Exception: pass
    verdict = score_and_verdict(desktop, mobile)
    result = {
        'url': url,
        **verdict,
        'runner': 'local',
        'checked_at': datetime.now(timezone.utc).isoformat(),
        'report_json': {
            'desktop': {k: desktop[k] for k in ('status', 'load_ms', 'console_errors', 'page_errors', 'failed_requests', 'fps', 'orientation', 'orientation_ratio', 'orientation_source', 'has_canvas')},
            'mobile': {k: mobile[k] for k in ('status', 'load_ms', 'console_errors', 'page_errors', 'failed_requests', 'fps', 'orientation', 'orientation_ratio', 'orientation_source', 'has_canvas')},
            'errors_sample': (desktop.get('errors') or [])[:5] + (mobile.get('errors') or [])[:5],
            'scoring': 'HTTP200 30 · 콘솔에러 20 · 로드시간 15 · FPS 20 · 모바일 15 (통과: 양쪽 200·에러0·모바일OK·FPS≥30·로드≤6s·점수≥60)',
            'viewport': {'desktop': DESKTOP, 'mobile': MOBILE},
            'build': build_meta or {'source': 'url'},
        },
    }
    return result


def main():
    ap = argparse.ArgumentParser(description='DD 게임즈 자동 QA (Playwright 실측)')
    ap.add_argument('--url', default=None, help='게임 play_url (https://)')
    ap.add_argument('--zip', default=None, help='게임 빌드 .zip 로컬 경로 — 압축 해제 후 격리 폴더에서 실측')
    ap.add_argument('--zip-url', default=None, help='Storage dd-builds 버킷 경로(owner/slug/v1/build.zip) 또는 URL — 받아서 해제 후 실측')
    ap.add_argument('--submission-id', default=None, help='dd_submissions.id (SQL/post 출력에 사용)')
    ap.add_argument('--out', default=None, help='결과 JSON 저장 경로')
    ap.add_argument('--sql-out', default=None, help='Supabase SQL Editor 용 SQL 저장 경로')
    ap.add_argument('--post', action='store_true', help='RPC dd_attach_qa_run 으로 Supabase 에 등록 (환경변수 토큰)')
    ap.add_argument('--timeout-ms', type=int, default=30000)
    ap.add_argument('--sample-ms', type=int, default=FPS_SAMPLE_MS)
    ap.add_argument('--headed', action='store_true')
    args = ap.parse_args()

    zip_ref = args.zip or args.zip_url
    if not args.url and not zip_ref:
        ap.error('--url 또는 --zip / --zip-url 중 하나는 필요합니다')

    result = run(args.url, args.timeout_ms, args.sample_ms, args.headed, zip_ref=zip_ref)
    text = json.dumps(result, ensure_ascii=False, indent=1)
    print(text)
    if args.out:
        with open(args.out, 'w', encoding='utf-8') as f:
            f.write(text + '\n')
    if args.sql_out:
        if not args.submission_id:
            print('--sql-out 에는 --submission-id 가 필요합니다', file=sys.stderr)
        else:
            with open(args.sql_out, 'w', encoding='utf-8') as f:
                f.write(sql_text(args.submission_id, result))
            print(f'\nSQL written: {args.sql_out}', file=sys.stderr)
    if args.post:
        if not args.submission_id:
            print('--post 에는 --submission-id 가 필요합니다', file=sys.stderr)
        else:
            try:
                print('\nposted: ' + json.dumps(post_to_supabase(args.submission_id, result), ensure_ascii=False), file=sys.stderr)
            except Exception as e:
                print('post failed: ' + str(e), file=sys.stderr)
                sys.exit(2)


if __name__ == '__main__':
    main()
