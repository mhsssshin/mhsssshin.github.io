import { Game, HotWeights } from './types';

export interface HotEntry {
  game: Game;
  score: number;
  parts: { plays: number; reviews: number; rating: number };
}

/** 오늘 HOT 공식(PRD §4.3): 0.6·norm(plays7d) + 0.25·norm(reviews7d) + 0.15·(rating/5). 플레이 < min_plays 는 후보 제외. */
export function computeHot(games: Game[], w: HotWeights): HotEntry[] {
  const eligible = games.filter((g) => g.stats.plays_7d >= (w.min_plays ?? 10));
  const maxPlays = Math.max(1, ...eligible.map((g) => g.stats.plays_7d));
  const maxReviews = Math.max(1, ...eligible.map((g) => g.stats.reviews_7d));
  const out: HotEntry[] = eligible.map((g) => {
    const p = (w.plays7d ?? 0.6) * (g.stats.plays_7d / maxPlays);
    const r = (w.reviews7d ?? 0.25) * (g.stats.reviews_7d / maxReviews);
    const rt = (w.rating ?? 0.15) * (g.stats.rating / 5);
    return { game: g, score: p + r + rt, parts: { plays: g.stats.plays_7d / maxPlays, reviews: g.stats.reviews_7d / maxReviews, rating: g.stats.rating / 5 } };
  });
  out.sort((a, b) => b.score - a.score || b.game.stats.plays_7d - a.game.stats.plays_7d);
  return out;
}

export function hotGameSlug(games: Game[], w: HotWeights): string {
  const rank = computeHot(games, w);
  if (rank.length) return rank[0].game.slug;
  // 데이터 없으면 1번 슬롯(최신 승인작)
  const latest = [...games].sort((a, b) => +new Date(b.live_at) - +new Date(a.live_at))[0];
  return latest ? latest.slug : '';
}

export function isNew(iso: string, nowMs: number): boolean {
  const t = new Date(iso).getTime();
  return nowMs - t <= 7 * 24 * 3600 * 1000;
}

/** 베이즈 평균(최고 평점 랭킹): (Σr + m·C)/(n + m), m=5, C=3.5, 표수 ≥ 5 */
export function bayesRating(g: Game): number | null {
  if (g.stats.review_count < 5) return null;
  const m = 5;
  const C = 3.5;
  return (g.stats.rating * g.stats.review_count + m * C) / (g.stats.review_count + m);
}
