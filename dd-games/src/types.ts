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

export interface Game {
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
  slot: number;
  theme: string;
  live_at: string;
  weekly_pick: boolean;
  allow_youtube_review: boolean;
  certificate_no: string;
  stats: GameStats;
  reviews: GameReview[];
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
