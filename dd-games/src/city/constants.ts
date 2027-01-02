// DD 게임즈 v2.0 방사형 한옥 게임 도시 — 월드 상수 (PRD v2.0 §2·§5 단일 소스)
export type SectorId = 'action' | 'arcade' | 'puzzle' | 'strategy' | 'casual' | 'simulation';

export interface SectorDef {
  id: SectorId;
  name: string;
  en: string;
  center: number;      // 섹터 중심각(도, 북=0 시계방향)
  color: string;       // 주 색
  soft: string;        // 밝은 바탕색
  dark: string;        // 진한 글자·테두리색
  landmark: string;    // 랜드마크 이름(문서용)
  defaultGenre: string; // 장르 지구 칩·?genre= 딥링크 → 투고 폼 기본 장르
}

export const SECTORS: SectorDef[] = [
  { id: 'action', name: '액션', en: 'ACTION', center: 30, color: '#E4574D', soft: '#F7D9CF', dark: '#B23A32', landmark: '북 치는 무예 망루', defaultGenre: 'action' },
  { id: 'arcade', name: '아케이드', en: 'ARCADE', center: 90, color: '#2FAE93', soft: '#CFECE2', dark: '#1F7F6C', landmark: '오락기 탑', defaultGenre: 'arcade' },
  { id: 'puzzle', name: '퍼즐', en: 'PUZZLE', center: 150, color: '#8D7BD1', soft: '#E2DBF5', dark: '#6757A8', landmark: '퍼즐 조각 정자', defaultGenre: 'puzzle' },
  { id: 'strategy', name: '전략', en: 'STRATEGY', center: 210, color: '#4C8FD9', soft: '#D5E5F6', dark: '#2F6DB3', landmark: '장기판 광장 · 망루', defaultGenre: 'strategy' },
  { id: 'casual', name: '캐주얼', en: 'CASUAL', center: 270, color: '#F28BA4', soft: '#FADDE5', dark: '#C85A78', landmark: '회전목마 사탕 가판대', defaultGenre: 'casual' },
  { id: 'simulation', name: '시뮬레이션', en: 'SIMULATION', center: 330, color: '#4F9E6B', soft: '#D5EAD8', dark: '#357A4F', landmark: '물레방아 농장', defaultGenre: 'simulation' },
];

export const SECTOR_BY_ID: Record<SectorId, SectorDef> = SECTORS.reduce((m, s) => { m[s.id] = s; return m; }, {} as Record<SectorId, SectorDef>);

/** v1 8장르 → 섹터 매핑 (PRD §2.3) */
export const GENRE_TO_SECTOR: Record<string, SectorId> = {
  action: 'action',
  arcade: 'arcade',
  rhythm: 'arcade',
  puzzle: 'puzzle',
  strategy: 'strategy',
  casual: 'casual',
  other: 'casual',
  simulation: 'simulation',
};

export function sectorForGenre(genre: string): SectorDef {
  return SECTOR_BY_ID[GENRE_TO_SECTOR[genre] ?? 'casual'];
}

export function sectorOfAngle(thetaDeg: number): SectorDef {
  const t = ((thetaDeg % 360) + 360) % 360;
  const idx = Math.floor(t / 60) % 6;
  return SECTORS[idx];
}

/** 월드 기하 상수 (wu = world unit) */
export const CITY = {
  R_CORE: 64,        // Ring 0 반경 (중심 로터리)
  RING_W: 52,        // 링 폭
  MAX_RING: 12,      // 동심원 링 최대
  R_CITY: 700,       // 도시 외곽(성벽 포함)
  SLOT_PITCH: 26,    // 링 위 푯말 1석 호 피치
  AVENUE_W: 10,      // 방사형 대로 폭
  AVENUE_MARGIN: 7,  // 대로 양쪽 여유
  R_IN: 34,          // 근접 카드 진입 반경
  R_OUT: 44,         // 근접 카드 이탈 반경
  R_IN_HOLD_MS: 120, // 근접 체류 시간
  Z_MIN_ABS: 0.2,
  Z_MAX: 2.0,
  LOD01_UP: 0.58,    // LOD0 → 1 진입
  LOD10_DOWN: 0.52,  // LOD1 → 0 진입 (히스테리시스)
  LOD12_UP: 1.19,    // LOD1 → 2 진입
  LOD21_DOWN: 1.11,  // LOD2 → 1 진입
  LOD_DEBOUNCE_MS: 80,
  LOD1_Z: 1.0,       // '거리' 대표 배율
  LOD2_Z: 1.6,       // '근접' 대표 배율
  Z_LOD2_EDGE: 1.15,
  AVATAR_SPEED: 120, // wu/s
  DENSE_SIGNPOSTS: 200, // 이 이상 보이면 LOD0 강등
  DENSE_LABELS: 60,     // 이 이상이면 HOT/NEW/근접만 라벨
};

/** 사인포스트 프레임 메타 — 원본 signpost_frame.webp(258×384)에서 지붕과 게시판 패널만 잘라
 *  125×236 캔버스로 재합성한다(나무 테두리 얇게 → 포스터가 푯말의 73%×62% 차지, 기존 36%×39%).
 *  치수는 재합성 캔버스(125×236) 기준 정규화 좌표. */
export const SIGNPOST = {
  src: 'assets/city/signpost_frame.webp',
  fileW: 125,
  fileH: 236,
  aspect: 125 / 236,
  // 원본 258×384 → 재합성 캔버스 125×236 배치
  roof: { sx: 0, sy: 0, sw: 258, sh: 120, dx: 0, dy: 0, dw: 125, dh: 58 },
  panel: { sx: 65, sy: 121, sw: 126, sh: 177, dx: 0, dy: 58, dw: 125, dh: 176 },
  board: { x: 17.9 / 125, y: 72.9 / 236, w: 91.2 / 125, h: 146.2 / 236 },
  flag: { x: 61.5 / 125, y: 0.5 / 236, w: 15 / 125, h: 11.5 / 236 },
  worldW: 33, // 푯말 프레임 월드 폭(wu) — LOD1 z=1.0 → 33px, LOD2 z=1.6 → 52.8px
};

export const SPRITES = {
  backdrop: 'assets/city/city-backdrop.webp',
  pavilion: 'assets/city/relay_pavilion.webp',
} as const;

export const FONT_STACK = "system-ui, -apple-system, 'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', 'Segoe UI', sans-serif";
