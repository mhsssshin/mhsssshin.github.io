// 정면 2D 횡스크롤 복도 배치 — 층별 장르 분류·인기순 정렬·TOP 3 명예의 전당 (2027-01-02 C안)
import { Game } from '../types';
import { FloorDef, FloorId, FLOORS, FLOOR_BY_ID, STRESS_FLOOR, floorForGenre } from './constants';

export interface HallGame {
  game: Game;
  floor: FloorDef;
  rankScore: number;     // 0~100
  rankInFloor: number;   // 1.. (해당 층 인기순)
  floorCount: number;    // 해당 층 전체 오락기 수
  topRank: number;       // 전체 1.. (TOP 3 명예의 전당 = 1~3)
  isTop3: boolean;
}

export interface RankInfo { score: number; parts: { plays: number; engage: number; rating: number; fresh: number }; }

/** rank_score (0~100): 0.40·plays_n + 0.25·engage_n(공통 0.35) + 0.20·rating_n(베이즈) + 0.15·fresh_n */
export function computeRankScores(games: Game[], nowMs: number): Map<string, RankInfo> {
  const out = new Map<string, RankInfo>();
  const maxPlays = Math.max(1, ...games.map((g) => g.stats.plays_7d));
  const maxLog = Math.max(1e-9, Math.log1p(maxPlays));
  const PRIOR_ENGAGE = 0.35;
  for (const g of games) {
    const playsN = Math.min(1, Math.log1p(Math.max(0, g.stats.plays_7d)) / maxLog);
    const engageN = PRIOR_ENGAGE;
    const n = g.stats.review_count;
    const bayes = (g.stats.rating * n + 3.5 * 5) / (n + 5);
    const ratingN = Math.max(0, Math.min(1, bayes / 5));
    const days = Math.max(0, (nowMs - new Date(g.live_at).getTime()) / 86400000);
    const freshN = Math.max(0, Math.min(1, 1 - days / 14));
    const score = Math.round(100 * (0.40 * playsN + 0.25 * engageN + 0.20 * ratingN + 0.15 * freshN) * 100) / 100;
    out.set(g.slug, { score, parts: { plays: playsN, engage: engageN, rating: ratingN, fresh: freshN } });
  }
  return out;
}

function cmpRank(a: { score: number; game: Game }, b: { score: number; game: Game }): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.game.stats.rating !== a.game.stats.rating) return b.game.stats.rating - a.game.stats.rating;
  const da = new Date(a.game.live_at).getTime(), db = new Date(b.game.live_at).getTime();
  if (da !== db) return da - db;
  return a.game.slug < b.game.slug ? -1 : 1;
}

/**
 * 게임 목록 → 층별 복도 배치.
 * - 일반 모드: 장르별 층(2F~7F)에 인기순으로 나열.
 * - ?stress=N: 1,000대 전부를 한 층(2F 액션)에 이어 붙여 가상화·스트리밍을 실측.
 */
export function placeHall(games: Game[], nowMs: number, stress = 0): {
  placed: HallGame[];
  byFloor: Map<FloorId, HallGame[]>;
  top3: HallGame[];
} {
  const scores = computeRankScores(games, nowMs);
  const byFloor = new Map<FloorId, HallGame[]>();
  for (const f of FLOORS) byFloor.set(f.id, []);

  const buckets = new Map<FloorId, Game[]>();
  for (const f of FLOORS) buckets.set(f.id, []);
  for (const g of games) {
    const floorId: FloorId = stress > 0 ? STRESS_FLOOR : floorForGenre(g.genre).id;
    buckets.get(floorId)!.push(g);
  }

  // 전체 인기 순위(TOP 3 명예의 전당)
  const overall = games
    .map((g) => ({ game: g, score: scores.get(g.slug)?.score ?? 0 }))
    .sort(cmpRank);
  const topRankBySlug = new Map<string, number>();
  overall.forEach((o, i) => topRankBySlug.set(o.game.slug, i + 1));

  const placed: HallGame[] = [];
  for (const f of FLOORS) {
    if (f.id === 'lobby') continue;
    const list = buckets.get(f.id)!
      .map((g) => ({ game: g, score: scores.get(g.slug)?.score ?? 0 }))
      .sort(cmpRank);
    const floorCount = list.length;
    list.forEach((o, i) => {
      const topRank = topRankBySlug.get(o.game.slug) ?? (i + 1);
      const hg: HallGame = {
        game: o.game, floor: f, rankScore: o.score,
        rankInFloor: i + 1, floorCount, topRank, isTop3: topRank <= 3,
      };
      placed.push(hg);
      byFloor.get(f.id)!.push(hg);
    });
  }
  const top3 = placed.filter((p) => p.isTop3).sort((a, b) => a.topRank - b.topRank).slice(0, 3);
  return { placed, byFloor, top3 };
}
