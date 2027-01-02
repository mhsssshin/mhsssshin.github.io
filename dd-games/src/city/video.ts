/**
 * 단일 프리뷰 영상 매니저 (PRD v2 §4.3)
 * - 페이지 전체에서 <video> 1개만 재사용. 카드 교체·이탈 시 pause + src 제거 + load()로 디코더 즉시 해제.
 * - muted · loop · playsinline 고정, preload="none". J4의 QA 클립 mp4가 preview_clip_url로 오면 그대로 꽂힌다.
 */
export interface PreviewVideoState {
  url: string;
  playing: boolean;
  muted: boolean;
  loop: boolean;
  playsinline: boolean;
  decoders: number;
}

export class PreviewVideoManager {
  readonly el: HTMLVideoElement;
  private url = '';
  private playFails = 0;

  constructor() {
    const v = document.createElement('video');
    v.className = 'prox-video';
    v.muted = true;
    v.defaultMuted = true;
    v.loop = true;
    v.playsInline = true;
    v.setAttribute('muted', '');
    v.setAttribute('loop', '');
    v.setAttribute('playsinline', '');
    v.setAttribute('preload', 'none');
    v.setAttribute('aria-hidden', 'true');
    v.hidden = true;
    this.el = v;
  }

  /** 카드가 영상 프레임을 띄울 때 호출. 이미 같은 url이면 유지. */
  show(url: string, poster?: string | null) {
    if (url === this.url && !this.el.paused) return;
    this.stop();
    this.url = url;
    if (poster) this.el.poster = poster;
    this.el.src = url;
    this.el.muted = true;
    this.el.hidden = false;
    const p = this.el.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => { this.playFails++; });
    }
  }

  /** 카드 닫힘·교체·LOD 이탈 시 — 디코더 해제 */
  stop() {
    if (!this.url) return;
    try {
      this.el.pause();
      this.el.removeAttribute('src');
      this.el.load();
    } catch { /* noop */ }
    this.url = '';
    this.el.hidden = true;
  }

  get activeUrl(): string { return this.url; }

  state(): PreviewVideoState {
    return {
      url: this.url,
      playing: !!this.url && !this.el.paused && !this.el.ended && this.el.readyState >= 2,
      muted: this.el.muted,
      loop: this.el.loop,
      playsinline: this.el.playsInline,
      decoders: this.url ? 1 : 0,
    };
  }
}
