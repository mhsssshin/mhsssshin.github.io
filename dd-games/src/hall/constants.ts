// DD 게임즈 C안 — 정면 2D 횡스크롤 오락실 복도 상수 (2027-01-02)
// 90년대 한국 오락실+PC방 층별 복도: 1F 로비(사장님 카운터·릴레이 PC·TOP 3 명예의 전당·엘리베이터)
// + 2F~7F 장르 층(액션·아케이드·퍼즐·전략·캐주얼·시뮬)

export type FloorId = 'lobby' | 'action' | 'arcade' | 'puzzle' | 'strategy' | 'casual' | 'simulation';

export interface FloorDef {
  id: FloorId;
  code: string;       // '1F' ~ '7F'
  name: string;       // '로비', '액션', ...
  en: string;         // 아치 간판 영문명 'ACTION' ...
  genre: string | null; // 장르 층의 투고 폼 기본 장르(lobby 는 null)
  color: string;
  soft: string;
  dark: string;
  hue: number;        // 카비닛 스프라이트(코랄 레드 기준) hue-rotate 각도
}

export const FLOORS: FloorDef[] = [
  { id: 'lobby', code: '1F', name: '로비', en: 'LOBBY', genre: null, color: '#E4574D', soft: '#F7D9CF', dark: '#B23A32', hue: 0 },
  { id: 'action', code: '2F', name: '액션', en: 'ACTION', genre: 'action', color: '#E4574D', soft: '#F7D9CF', dark: '#B23A32', hue: 0 },
  { id: 'arcade', code: '3F', name: '아케이드', en: 'ARCADE', genre: 'arcade', color: '#2FAE93', soft: '#CFECE2', dark: '#1F7F6C', hue: 150 },
  { id: 'puzzle', code: '4F', name: '퍼즐', en: 'PUZZLE', genre: 'puzzle', color: '#8D7BD1', soft: '#E2DBF5', dark: '#6757A8', hue: 255 },
  { id: 'strategy', code: '5F', name: '전략', en: 'STRATEGY', genre: 'strategy', color: '#4C8FD9', soft: '#D5E5F6', dark: '#2F6DB3', hue: 205 },
  { id: 'casual', code: '6F', name: '캐주얼', en: 'CASUAL', genre: 'casual', color: '#F28BA4', soft: '#FADDE5', dark: '#C85A78', hue: 320 },
  { id: 'simulation', code: '7F', name: '시뮬', en: 'SIMULATION', genre: 'simulation', color: '#4F9E6B', soft: '#D5EAD8', dark: '#357A4F', hue: 115 },
];

export const FLOOR_BY_ID: Record<FloorId, FloorDef> = FLOORS.reduce((m, f) => { m[f.id] = f; return m; }, {} as Record<FloorId, FloorDef>);
export const GENRE_FLOORS: FloorDef[] = FLOORS.filter((f) => f.genre !== null);
export const LOBBY: FloorDef = FLOOR_BY_ID.lobby;

/** v1 8장르 → 층 매핑 */
export const GENRE_TO_FLOOR: Record<string, FloorId> = {
  action: 'action',
  arcade: 'arcade',
  rhythm: 'arcade',
  puzzle: 'puzzle',
  strategy: 'strategy',
  casual: 'casual',
  other: 'casual',
  simulation: 'simulation',
};

export function floorForGenre(genre: string): FloorDef {
  return FLOOR_BY_ID[GENRE_TO_FLOOR[genre] ?? 'casual'];
}

/** 층 id 문자열('2F'·'action'·'2') → FloorDef */
export function resolveFloor(input: string | null | undefined): FloorDef | null {
  if (!input) return null;
  const s = input.trim().toLowerCase();
  for (const f of FLOORS) {
    if (f.id === s || f.code.toLowerCase() === s || f.code.replace('f', '') === s) return f;
  }
  return null;
}

/** 층·장르별 카비닛 색상(로비는 코랄 레드 그대로) */
export const HALL_ASSETS = {
  cabinet: 'assets/hall/cabinet_shell.webp',
  counter: 'assets/hall/lobby_counter.webp',
  relayPc: 'assets/hall/relay_pc.webp',
  elevator: 'assets/hall/elevator_doors.webp',
  arch: 'assets/hall/arch_sign.webp',
  wall: 'assets/hall/wall_tile.webp',
  ceiling: 'assets/hall/ceiling_tile.webp',
  floor: 'assets/hall/floor_tile.webp',
  posters: 'assets/hall/posters/',
  chars: 'assets/hall/chars/',
} as const;

/** 스프라이트 실측 정규화 사각형 (scripts/process_hall_art.py → work/dd-games-hall/art-meta.json) */
export const CAB = {
  aspect: 0.5258,
  screen: { x: 0.1981, y: 0.1915, w: 0.6038, h: 0.4077 },
  marquee: { x: 0.0491, y: 0.0377, w: 0.9, h: 0.0724 },
  // 마퀴 텍스트 판 — 스프라이트 마퀴~화면 상단 사이를 덮는 크림 판
  plate: { x: 0.072, y: 0.03, w: 0.856, h: 0.148 },
} as const;
export const PC = { aspect: 0.7201, screen: { x: 0.3028, y: 0.0458, w: 0.3981, h: 0.2194 } } as const;
export const ELEV = { aspect: 6894 / 10000, display: { x: 0.2839, y: 0.0, w: 0.3114, h: 0.1199 } } as const;
export const ARCH = { aspect: 2.6649, text: { x: 0.2206, y: 0.1223, w: 0.5589, h: 0.7553 } } as const;
export const COUNTER = { aspect: 1.4446 } as const;

/**
 * 치비 캐릭터 비례(시안 2027-01-02): 복도에 선 캐릭터의 머리 끝 = 오락기 상단에서 0.635 지점
 * (캐비닛 스프라이트 실측: CRT 화면 하단 0.600 · 조이스틱 볼 0.625~0.638 · 버튼 0.66~0.69)
 * → 발끝이 바닥선(floorLine)일 때 캐릭터 키 ≈ 오락기 높이의 46~48%.
 * 값은 오락기 하단(wallBase) 기준 머리 끝 높이 / outerH.
 */
export const CHAR_HEAD_TOP = 0.365;
/** 캐비닛 앞(뒷모습) 발끝 선 = wallBase + 2 */
export const CHAR_BACK_Y_OFF = 2;

/** ?stress=N 더미 포스터: 실제 포스터 8종을 순환 매핑(고유 쿼리로 개별 로드/해제 검증) */
export const STRESS_POSTER_SLUGS = [
  'hotel-midnight', 'haulerang', 'ball-forge', 'ufo-feast',
  'marbleworks', 'chroma-frontier', 'inkwarden', 'aegis-core',
];
/** 스트레스 모드에서 1,000대가 이어지는 층 */
export const STRESS_FLOOR: FloorId = 'action';

export const HALL_CFG = {
  MAX_LOADED_POSTERS: 24,
  AVATAR_SPEED: 560,
  KEY_SCROLL_SPEED: 640,
  DRAG_THRESHOLD: 8,
  INERTIA_DECAY: 3.6,
  MAX_INERTIA: 2600,
} as const;

export const FONT_STACK = "system-ui, -apple-system, 'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', 'Segoe UI', sans-serif";
