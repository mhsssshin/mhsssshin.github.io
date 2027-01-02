/**
 * PosterStreamManager — 1D 횡스크롤 복도 확장 (2027-01-02 C안)
 * - 기존 방사형 도시용(2D 반경) PosterStreamManager 를 1D 가로 복도용으로 확장했다.
 * - 호출측은 "뷰포트 안 + 바로 옆 ±3대" 캐비닛만 targets 로 넘긴다(가상화와 짝).
 * - targets 에서 빠진(화면 밖으로 나간) 캐비닛은 즉시 src 해제 + Map 제거로 디코딩 메모리 반환(LRU).
 * - 동시 로드 상한 MAX_LOADED_POSTERS=24 (모바일 실측 보통 8~12, 데스크톱 12~16).
 * - 로딩 중·해제된 캐비닛은 호출측이 장르 색+첫 글자 플레이스홀더를 그리고, 로드 완료 시 180ms 페이드인.
 */
export const MAX_LOADED_POSTERS = 24;
const FADE_MS = 180;
const THROTTLE_MS = 70;
const BLANK_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

export interface PosterTarget { slug: string; url: string; x: number; } // x = 화면 좌표(px) 캐비닛 중심

export interface PosterStats {
  loaded: number;      // 메모리에 로드 완료된 포스터 수 (≤ MAX_LOADED_POSTERS)
  loading: number;     // 로딩 중
  tracked: number;     // 매니저가 추적 중인 Image 수
  unloaded: number;    // 누적 해제 수(src 비움 + Map 제거)
  evictedFar: number;  // 뷰포트 밖(타깃 이탈) 해제
  evictedLru: number;  // LRU 한도 초과 해제
  requests: number;    // 누적 네트워크 요청 수
  errors: number;
  maxLoaded: number;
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

  /** 매 프레임 호출(내부 70ms 스로틀, force=true 면 즉시). focusX = 뷰포트 중심 화면 x. */
  update(targets: PosterTarget[], focusX: number, now: number, enabled = true, force = false) {
    if (!force && this.enabled === enabled && now - this.lastRun < THROTTLE_MS) return;
    this.lastRun = now;
    this.enabled = enabled;

    const targetSet = new Set<string>();
    if (enabled) for (const t of targets) targetSet.add(t.slug);

    // 타깃에서 빠진 캐비닛(뷰포트 밖)·비활성 상태는 즉시 해제
    for (const slug of [...this.map.keys()]) {
      if (!targetSet.has(slug)) this.unload(slug, 'far');
    }
    if (!enabled || targets.length === 0) return;

    // 뷰포트 중심에서 가까운 순서로 최대 MAX_LOADED_POSTERS 대만 유지
    const sorted = [...targets].sort((a, b) => Math.abs(a.x - focusX) - Math.abs(b.x - focusX));
    const keep = sorted.slice(0, MAX_LOADED_POSTERS);
    const keepSet = new Set(keep.map((k) => k.slug));

    if (this.map.size > MAX_LOADED_POSTERS) {
      const extra = [...this.map.keys()].filter((s) => !keepSet.has(s));
      extra.sort((a, b) => this.map.get(a)!.lastUsed - this.map.get(b)!.lastUsed);
      for (const slug of extra) {
        if (this.map.size <= MAX_LOADED_POSTERS) break;
        this.unload(slug, 'lru');
      }
    }
    for (const t of keep) {
      let e = this.map.get(t.slug);
      if (!e) {
        e = this.create(t, now);
        this.map.set(t.slug, e);
      }
      e.lastUsed = now;
    }
  }

  /** 층 이동 등 즉시 전부 해제 */
  clear(now: number) {
    for (const slug of [...this.map.keys()]) this.unload(slug, 'far');
    this.lastRun = now;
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
      maxLoaded: MAX_LOADED_POSTERS,
      loadedSlugs: slugs,
    };
  }
}
