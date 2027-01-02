// 방사형 도시 극좌표·순위·배치 계산 — PRD v2.0 §2.4·§3.1·§3.2
import { Game } from '../types';
import { CITY, SECTORS, SectorDef, SectorId, sectorForGenre } from './constants';

export interface RingSlot { ring: number; slotIndex: number; radialAngle: number; r: number; x: number; y: number; }

export interface RankInfo { score: number; parts: { plays: number; engage: number; rating: number; fresh: number }; }

export interface PlacedGame {
  game: Game;
  sector: SectorDef;
  ring: number;
  radialAngle: number;
  rankScore: number;
  rankInSector: number;
  slotIndex: number;
  r: number;
  theta: number;
  x: number;
  y: number;
  hotRank: number; // 전체 HOT(rank_score) 순위 1..
}

export function ringRadius(k: number): number {
  return CITY.R_CORE + (k - 0.5) * CITY.RING_W;
}

/** 링 용량 C_k = floor(((π/3)·r_k − 14) / 26) — PRD §2.4 표(3,5,7,9,11,13,15,17,19,21,24,26) */
export function ringCapacity(k: number): number {
  const r = ringRadius(k);
  return Math.floor(((Math.PI / 3) * r - 2 * CITY.AVENUE_MARGIN) / CITY.SLOT_PITCH);
}

/** 섹터 호 사용 가능 각(도): 60° − 2·deg(7 / r) */
export function usableAngleDeg(r: number): number {
  return 60 - 2 * (CITY.AVENUE_MARGIN / r) * 180 / Math.PI;
}

/** 슬롯 i의 각도(섹터 중심 기준 대칭 균등) */
export function slotAngleDeg(center: number, r: number, cap: number, i: number): number {
  const usable = usableAngleDeg(r);
  const a = center - usable / 2 + (i + 0.5) * (usable / cap);
  return ((a % 360) + 360) % 360;
}

/** 링 안 배치 순서 — 가운데 슬롯부터 바깥으로(인기 1위가 섹터 중심에 온다) */
export function centerFirstOrder(cap: number): number[] {
  const idx = Array.from({ length: cap }, (_, i) => i);
  idx.sort((a, b) => {
    const da = Math.abs((a + 0.5) / cap - 0.5);
    const db = Math.abs((b + 0.5) / cap - 0.5);
    return da - db || a - b;
  });
  return idx;
}

export function polarToWorld(r: number, thetaDeg: number): { x: number; y: number } {
  const t = thetaDeg * Math.PI / 180;
  return { x: r * Math.sin(t), y: -r * Math.cos(t) };
}

export function worldToPolar(x: number, y: number): { r: number; theta: number } {
  const r = Math.hypot(x, y);
  let theta = Math.atan2(x, -y) * 180 / Math.PI;
  theta = ((theta % 360) + 360) % 360;
  return { r, theta };
}

/** rank_score (0~100) — PRD §3.1: 0.40·plays_n + 0.25·engage_n + 0.20·rating_n + 0.15·fresh_n
 *  시드 데이터에는 완주율 원천(세션 로그)이 없으므로 engage_n 은 전체 공통 사전값(0.35)을 쓴다. */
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

interface Placement { sector: SectorId; ring: number; radialAngle: number; rankInSector: number; slotIndex: number; rankScore: number; r: number; theta: number; x: number; y: number; }

/** 인기순 동심원 배치 (PRD §3.2). 게임의 sector/genre 로 섹터를 정하고, rank_score 순으로 안쪽 링부터 채운다.
 *  링이 꽉 차지 않으면(예: Ring 1 에 2개) 그 링에 들어온 게임 수만큼 사용 가능한 호를 균등 분배한다
 *  (2개면 섹터 중심 ±12.75° — 간격이 넓어 커진 푯말이 서로 겹치지 않는다). 가운데 슬롯부터 우선 배정. */
export function placeCity(games: Game[], nowMs: number): { placed: PlacedGame[] } {
  const scores = computeRankScores(games, nowMs);
  const bySector = new Map<SectorId, Game[]>();
  for (const s of SECTORS) bySector.set(s.id, []);
  for (const g of games) {
    const sec = g.sector ? SECTORS.find((s) => s.id === g.sector) ?? sectorForGenre(g.genre) : sectorForGenre(g.genre);
    bySector.get(sec.id)!.push(g);
  }
  const placed: PlacedGame[] = [];
  for (const sec of SECTORS) {
    const list = bySector.get(sec.id)!;
    list.sort((a, b) => {
      const sa = scores.get(a.slug)!.score, sb = scores.get(b.slug)!.score;
      if (sb !== sa) return sb - sa;
      if (b.stats.rating !== a.stats.rating) return b.stats.rating - a.stats.rating;
      const da = new Date(a.live_at).getTime(), db = new Date(b.live_at).getTime();
      if (da !== db) return da - db;
      return a.slug < b.slug ? -1 : 1;
    });
    let idx = 0;
    for (let k = 1; k <= CITY.MAX_RING && idx < list.length; k++) {
      const cap = ringCapacity(k);
      const m = Math.min(cap, list.length - idx); // 이 링에 들어오는 게임 수
      if (m <= 0) continue;
      const r = ringRadius(k);
      const usable = usableAngleDeg(r);
      // m 슬롯 균등 배치(가운데 우선 순서)
      const order = centerFirstOrder(m);
      for (const i of order) {
        if (idx >= list.length) break;
        const g = list[idx];
        const rank = idx + 1;
        // m=2(한 섹터에 2개)면 호 양쪽으로 넓게(±0.3875·usable ≈ ±19.8°) 펼쳐 커진 푯말이 위아래로 겹치지 않게
        const spread = m === 2 ? 1.55 : 1;
        const theta = ((sec.center + ((i + 0.5) / m - 0.5) * usable * spread) % 360 + 360) % 360;
        const w = polarToWorld(r, theta);
        placed.push({
          game: g, sector: sec, ring: k, radialAngle: Math.round(theta * 1000) / 1000,
          rankScore: scores.get(g.slug)!.score, rankInSector: rank, slotIndex: i,
          r, theta, x: w.x, y: w.y, hotRank: 0,
        });
        idx++;
      }
    }
    // 12링 용량 초과분은 최외곽 마지막 슬롯에 겹쳐 배치(현재 시드에서는 미발생)
    while (idx < list.length) {
      const g = list[idx];
      const k = CITY.MAX_RING;
      const cap = ringCapacity(k);
      const r = ringRadius(k);
      const theta = slotAngleDeg(sec.center, r, cap, cap - 1);
      const w = polarToWorld(r, theta);
      placed.push({
        game: g, sector: sec, ring: k, radialAngle: Math.round(theta * 1000) / 1000,
        rankScore: scores.get(g.slug)!.score, rankInSector: idx + 1, slotIndex: cap - 1,
        r, theta, x: w.x, y: w.y, hotRank: 0,
      });
      idx++;
    }
  }
  // 전체 HOT 순위(동점 → 평점 → 먼저 입점)
  const order = [...placed].sort((a, b) => b.rankScore - a.rankScore || b.game.stats.rating - a.game.stats.rating || +new Date(a.game.live_at) - +new Date(b.game.live_at));
  order.forEach((p, i) => { p.hotRank = i + 1; });
  return { placed };
}
