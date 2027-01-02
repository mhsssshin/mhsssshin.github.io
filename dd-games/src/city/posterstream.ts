/**
 * PosterStreamManager — 근접 스트리밍 + LRU 텍스처 해제 매니저 (2027-01-02)
 * - 푯말 포스터 이미지를 전부 한꺼번에 new Image() 하지 않는다.
 * - 현재 카메라(중심) 기준 가까운 순서로 최대 MAX_LOADED_POSTERS=24 개만 동적 로딩.
 * - 반경(UNLOAD_RADIUS) 밖으로 나가거나 LRU 한도를 넘긴 오래된 포스터는 즉시 src 해제 + Map 제거로
 *   디코딩된 이미지 메모리를 반환한다.
 * - 로딩 중·해제된 푯말은 호출측이 가벼운 장르 색 플레이스홀더를 그리고, 로드 완료 시 alpha 0→1 페이드인.
 */
export const MAX_LOADED_POSTERS = 24;
export const POSTER_LOAD_RADIUS = 260;   // wu — 이 반경 안에서만 로딩 후보
export const POSTER_UNLOAD_RADIUS = 400; // wu — 이 밖은 즉시 해제
const FADE_MS = 180;
const THROTTLE_MS = 90;
const BLANK_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

export interface PosterTarget { slug: string; url: string; x: number; y: number; }

export interface PosterStats {
  loaded: number;      // 메모리에 로드 완료된 포스터 수 (≤ MAX_LOADED_POSTERS)
  loading: number;     // 로딩 중
  tracked: number;     // 매니저가 추적 중인 Image 수
  unloaded: number;    // 누적 해제 수(src 비움 + Map 제거)
  evictedFar: number;  // 반경 밖 해제
  evictedLru: number;  // LRU 한도 초과 해제
  requests: number;    // 누적 네트워크 요청 수
  errors: number;
  maxLoaded: number;
  loadRadius: number;
  unloadRadius: number;
  loadedSlugs: string[];
}

interface Entry {
  img: HTMLImageElement;
  url: string;
  state: 'loading' | 'loaded' | 'error';
  loadedAt: number;
  lastUsed: number;
}

export class PosterStreamManager {
  private map = new Map<string, Entry>();
  private lastRun = -1e9;
  private unloaded = 0;
  private evictedFar = 0;
  private evictedLru = 0;
  private requests = 0;
  private errors = 0;
  private enabled = true;

  /** 매 프레임 호출(내부 90ms 스로틀). enabled=false(LOD0 등 포스터 미표시)면 전부 해제. */
  update(targets: PosterTarget[], focus: { x: number; y: number }, now: number, enabled = true, force = false) {
    if (!force && this.enabled === enabled && now - this.lastRun < THROTTLE_MS) return;
    this.lastRun = now;
    this.enabled = enabled;
    if (!enabled || targets.length === 0) {
      if (!enabled) for (const slug of [...this.map.keys()]) this.unload(slug, 'far');
      return;
    }

    const distBySlug = new Map<string, number>();
    const cands: { t: PosterTarget; d: number }[] = [];
    for (const t of targets) {
      const d = Math.hypot(t.x - focus.x, t.y - focus.y);
      distBySlug.set(t.slug, Math.min(d, distBySlug.get(t.slug) ?? Infinity));
      if (d <= POSTER_LOAD_RADIUS) cands.push({ t, d });
    }
    cands.sort((a, b) => a.d - b.d);

    // 반경 밖 / 화면 밖(타깃 없음) → 즉시 해제
    for (const slug of [...this.map.keys()]) {
      const d = distBySlug.get(slug);
      if (d === undefined || d > POSTER_UNLOAD_RADIUS) this.unload(slug, 'far');
    }

    const keep = cands.slice(0, MAX_LOADED_POSTERS);
    const keepSet = new Set(keep.map((k) => k.t.slug));

    // LRU 한도 초과분 해제(가장 오래 안 쓴 것부터)
    if (this.map.size > MAX_LOADED_POSTERS) {
      const extra = [...this.map.keys()].filter((s) => !keepSet.has(s));
      extra.sort((a, b) => (this.map.get(a)!.lastUsed) - (this.map.get(b)!.lastUsed));
      for (const slug of extra) {
        if (this.map.size <= MAX_LOADED_POSTERS) break;
        this.unload(slug, 'lru');
      }
    }

    // 가까운 순서대로 로딩
    for (const { t } of keep) {
      let e = this.map.get(t.slug);
      if (!e) {
        e = this.create(t, now);
        this.map.set(t.slug, e);
      }
      e.lastUsed = now;
    }
  }

  private create(t: PosterTarget, now: number): Entry {
    const img = new Image();
    img.decoding = 'async';
    const e: Entry = { img, url: t.url, state: 'loading', loadedAt: 0, lastUsed: now };
    img.onload = () => {
      if (this.map.get(t.slug) !== e) return;
      if (img.naturalWidth > 0) { e.state = 'loaded'; e.loadedAt = performance.now(); }
      else { e.state = 'error'; this.errors++; }
    };
    img.onerror = () => {
      if (this.map.get(t.slug) !== e) return;
      e.state = 'error';
      this.errors++;
    };
    this.requests++;
    img.src = t.url;
    return e;
  }

  /** 렌더용: 로드 완료 이미지와 페이드인 alpha(0..1). 로딩 중/해제됨이면 img=null. */
  get(slug: string, now: number): { img: HTMLImageElement | null; alpha: number } {
    const e = this.map.get(slug);
    if (!e) return { img: null, alpha: 0 };
    if (e.state === 'loading' && e.img.complete && e.img.naturalWidth > 0) {
      e.state = 'loaded';
      e.loadedAt = performance.now();
    }
    if (e.state !== 'loaded' || !e.img.naturalWidth) return { img: null, alpha: 0 };
    const alpha = Math.max(0, Math.min(1, (now - e.loadedAt) / FADE_MS));
    return { img: e.img, alpha };
  }

  isTracked(slug: string): boolean { return this.map.has(slug); }

  private unload(slug: string, reason: 'far' | 'lru') {
    const e = this.map.get(slug);
    if (!e) return;
    e.img.onload = null;
    e.img.onerror = null;
    try { e.img.src = BLANK_GIF; } catch { /* noop */ }
    this.map.delete(slug);
    this.unloaded++;
    if (reason === 'far') this.evictedFar++;
    else this.evictedLru++;
  }

  stats(): PosterStats {
    let loaded = 0, loading = 0;
    const slugs: string[] = [];
    for (const [slug, e] of this.map) {
      if (e.state === 'loaded') { loaded++; slugs.push(slug); }
      else if (e.state === 'loading') loading++;
    }
    return {
      loaded, loading, tracked: this.map.size,
      unloaded: this.unloaded, evictedFar: this.evictedFar, evictedLru: this.evictedLru,
      requests: this.requests, errors: this.errors,
      maxLoaded: MAX_LOADED_POSTERS, loadRadius: POSTER_LOAD_RADIUS, unloadRadius: POSTER_UNLOAD_RADIUS,
      loadedSlugs: slugs,
    };
  }
}
