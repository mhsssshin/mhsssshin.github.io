export interface ReactionStat {
  key: string;
  label: string;
  count: number;
}

export interface GameStats {
  rating: number;
  review_count: number;
  plays_1d: number;
  plays_7d: number;
  reviews_7d: number;
  reactions: ReactionStat[];
}

export interface GameReview {
  rating: number;
  text: string;
  when: string;
}

export type GameOrientation = 'portrait' | 'landscape' | 'any';

export interface Game {
  /** dd_games.id (실DB 행 UUID) — 플레이 이벤트·리뷰 기록에 사용 */
  id?: string;
  slug: string;
  title: string;
  short: string;
  tagline: string;
  description: string;
  genre: string;
  tags: string[];
  controls: string;
  ai_tools: string[];
  creator: string;
  cover: string;
  play_url: string;
  /** 권장 방향: landscape = 16:9 가로 전용(세로 화면에서는 16:9 레터박스 + 회전 안내) · any/portrait = 화면을 꽉 채움 */
  orientation?: GameOrientation;
  slot: number;
  theme: string;
  live_at: string;
  weekly_pick: boolean;
  allow_youtube_review: boolean;
  certificate_no: string;
  stats: GameStats;
  reviews: GameReview[];
  // ---- v2.0 방사형 도시 확장(선택; 없으면 클라이언트가 장르·통계로 계산) ----
  sector?: string;
  ring?: number;
  radial_angle?: number;
  rank_score?: number;
  rank_in_sector?: number;
  slot_index?: number;
  moved_at?: string | null;
  move_from_ring?: number | null;
  preview_clip_url?: string | null;
  preview_poster_url?: string | null;
  is_relay?: boolean;
}

export interface Bubble {
  slug: string;
  text: string;
}

export interface HotWeights {
  plays7d: number;
  reviews7d: number;
  rating: number;
  min_plays: number;
}

export interface SeedData {
  demo: boolean;
  note?: string;
  generated_at: string;
  hot_weights: HotWeights;
  games: Game[];
  bubbles: Bubble[];
}

export interface LocalReview {
  slug: string;
  rating: number;
  tags: string[];
  comment: string;
  when: string;
}
