// ?stress=N — 1,000개 규모 밀도·성능 검증용 더미 게임 생성 (데모 시드와 같은 통계 형태)
import { Game } from '../types';
import { SECTORS, SectorId } from './constants';

const ADJ = ['불꽃', '달빛', '구름', '바람', '별님', '호수', '숲속', '노을', '안개', '유리', '고양이', '다람쥐', '탐험', '마법', '기사', '상인', '정원', '항해', '구름다리', '등불'];
const NOUN = ['퍼즐', '대모험', '레이스', '공방', '타워', '정원', '미로', '수호대', '낚시', '요리', '농장', '전투', '점프', '블록', '카드', '전략', '탐험대', '연금술', '사냥', '음악회'];
const GENRES: Record<SectorId, string> = {
  action: 'action', arcade: 'arcade', puzzle: 'puzzle', strategy: 'strategy', casual: 'casual', simulation: 'simulation',
};

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function makeStressGames(n: number, nowMs: number): Game[] {
  const rnd = lcg(20270102 + n);
  const out: Game[] = [];
  for (let i = 0; i < n; i++) {
    const sec = SECTORS[i % 6];
    const id = String(i + 1).padStart(4, '0');
    const title = `${ADJ[Math.floor(rnd() * ADJ.length)]} ${NOUN[Math.floor(rnd() * NOUN.length)]} ${id}`;
    const plays7 = Math.floor(20 + Math.pow(rnd(), 2.2) * 900);
    const rating = Math.round((3.6 + rnd() * 1.4) * 10) / 10;
    const reviews = Math.floor(3 + rnd() * 60);
    const daysAgo = 8 + rnd() * 32;
    out.push({
      slug: `stress-${id}`,
      title,
      short: title.slice(0, 10),
      tagline: `${sec.name} 지구 스트레스 테스트용 더미 게임`,
      description: '부하 테스트용으로 생성된 더미 게임입니다.',
      genre: GENRES[sec.id],
      tags: ['stress', sec.name],
      controls: '더미',
      ai_tools: ['claude_code'],
      creator: 'stress',
      cover: 'assets/covers/hotel-midnight-wide.webp',
      play_url: 'about:blank',
      slot: i,
      theme: sec.id,
      live_at: new Date(nowMs - daysAgo * 86400000).toISOString(),
      weekly_pick: false,
      allow_youtube_review: false,
      certificate_no: `STRESS-${id}`,
      stats: { rating, review_count: reviews, plays_1d: Math.floor(plays7 / 7), plays_7d: plays7, reviews_7d: Math.floor(reviews / 4), reactions: [] },
      reviews: [],
      sector: sec.id,
      preview_clip_url: null,
      preview_poster_url: null,
      is_relay: false,
    });
  }
  return out;
}
