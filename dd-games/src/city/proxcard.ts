// LOD2 근접 상세 카드 (DOM 오버레이) + 단일 프리뷰 영상 매니저 (PRD v2 §4.3)
import { PreviewVideoManager, PreviewVideoState } from './video';

export interface ProxGameView {
  slug: string;
  title: string;
  tagline: string;
  rating: number;
  reviewCount: number;
  cover: string;          // 16:9 가로 커버 (포스터 폴백)
  sectorName: string;
  sectorColor: string;
  sectorSoft: string;
  sectorDark: string;
  rankInSector: number;
  ring: number;
  isNew: boolean;
  moved: boolean;
  movedFromRing: number | null;
  isTopHot: boolean;
  aiText: string;
  controls: string;
  creator: string;
  plays7d: number;
  clipUrl: string | null;
  posterUrl: string | null;
}

export interface ProxCallbacks {
  onPlay(slug: string): void;
  onMore(slug: string): void;
  onClose(slug: string): void;
}

function q<T extends HTMLElement>(root: ParentNode, sel: string): T {
  const el = root.querySelector(sel);
  if (!el) throw new Error('missing ' + sel);
  return el as T;
}

export class ProximityCard {
  readonly el: HTMLElement;
  readonly video: PreviewVideoManager;
  private poster: HTMLImageElement;
  private media: HTMLElement;
  private title: HTMLElement;
  private rating: HTMLElement;
  private chips: HTMLElement;
  private tagline: HTMLElement;
  private meta: HTMLElement;
  private playBtn: HTMLButtonElement;
  private moreBtn: HTMLButtonElement;
  private closeBtn: HTMLButtonElement;
  private cur: ProxGameView | null = null;
  private cb: ProxCallbacks | null = null;

  constructor(el: HTMLElement) {
    this.el = el;
    this.video = new PreviewVideoManager();
    this.media = q(this.el, '#proxMedia');
    this.poster = q<HTMLImageElement>(this.el, '#proxPoster');
    this.title = q(this.el, '#proxTitle');
    this.rating = q(this.el, '#proxRating');
    this.chips = q(this.el, '#proxChips');
    this.tagline = q(this.el, '#proxTagline');
    this.meta = q(this.el, '#proxMeta');
    this.playBtn = q<HTMLButtonElement>(this.el, '#proxPlay');
    this.moreBtn = q<HTMLButtonElement>(this.el, '#proxMore');
    this.closeBtn = q<HTMLButtonElement>(this.el, '#proxClose');
    this.media.insertBefore(this.video.el, this.media.firstChild);
    this.playBtn.addEventListener('click', () => { if (this.cur && this.cb) this.cb.onPlay(this.cur.slug); });
    this.moreBtn.addEventListener('click', () => { if (this.cur && this.cb) this.cb.onMore(this.cur.slug); });
    this.closeBtn.addEventListener('click', () => { if (this.cur && this.cb) this.cb.onClose(this.cur.slug); });
    // 미디어 프레임 탭 = 바로 플레이
    this.media.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('#proxPlayOverlay') || (e.target as HTMLElement).tagName === 'VIDEO' || (e.target as HTMLElement).id === 'proxPoster') {
        if (this.cur && this.cb) this.cb.onPlay(this.cur.slug);
      }
    });
  }

  bind(cb: ProxCallbacks) { this.cb = cb; }

  get visible(): boolean { return !this.el.hidden && this.el.classList.contains('is-on'); }
  get slug(): string { return this.cur ? this.cur.slug : ''; }

  show(v: ProxGameView) {
    const changed = !this.cur || this.cur.slug !== v.slug;
    this.cur = v;
    if (changed) {
      this.el.dataset.slug = v.slug;
      this.title.textContent = v.title;
      this.rating.textContent = `★ ${v.rating.toFixed(1)} (${v.reviewCount})`;
      this.tagline.textContent = v.tagline;
      this.chips.textContent = '';
      const chip = (text: string, bg: string, fg: string) => {
        const s = document.createElement('span');
        s.className = 'prox-chip';
        s.textContent = text;
        s.style.background = bg;
        s.style.color = fg;
        this.chips.appendChild(s);
      };
      if (v.isTopHot) chip('오늘 HOT', '#FF7A52', '#FFF8EC');
      chip(`${v.sectorName} ${v.rankInSector}위`, v.sectorSoft, v.sectorDark);
      chip(`Ring ${v.ring}`, '#F3E6CF', '#6C4229');
      if (v.isNew) chip('NEW', '#8FE3CF', '#1F4A43');
      if (v.moved) chip(v.movedFromRing ? `이사 ${v.movedFromRing}→${v.ring}링` : '이사', '#F4D06F', '#6C4229');
      chip(`AI: ${v.aiText}`, '#E4F5F0', '#2C6A5E');
      this.meta.textContent = `${v.controls} · 만든이 ${v.creator} · 이번 주 ${v.plays7d}판`;
      // 미디어: 클립이 있으면 영상, 없으면 정지 커버(부드러운 프리뷰 모션) 폴백
      if (v.clipUrl) {
        this.media.dataset.media = 'video';
        this.poster.hidden = true;
        this.poster.removeAttribute('src');
        this.video.show(v.clipUrl, v.posterUrl);
      } else {
        this.media.dataset.media = 'poster';
        this.video.stop();
        if (this.poster.getAttribute('src') !== v.cover) this.poster.src = v.cover;
        this.poster.alt = `${v.title} 미리보기 포스터`;
        this.poster.hidden = false;
        // 폴백 모션 재시작
        this.poster.classList.remove('is-anim');
        void this.poster.offsetWidth;
        this.poster.classList.add('is-anim');
      }
    }
    this.el.hidden = false;
    requestAnimationFrame(() => this.el.classList.add('is-on'));
  }

  hide() {
    if (this.el.hidden && !this.el.classList.contains('is-on')) { this.video.stop(); return; }
    this.el.classList.remove('is-on');
    this.video.stop();
    this.el.hidden = true;
    this.cur = null;
    this.el.removeAttribute('data-slug');
  }

  state(): { slug: string; visible: boolean; media: string; video: PreviewVideoState } {
    return {
      slug: this.slug,
      visible: this.visible,
      media: this.media.dataset.media || '',
      video: this.video.state(),
    };
  }
}
