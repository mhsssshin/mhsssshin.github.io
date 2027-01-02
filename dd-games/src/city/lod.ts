import { CITY } from './constants';

export type Lod = 0 | 1 | 2;

/** 배율 밴드 + 히스테리시스(PRD §5.4). 현재 LOD를 유지하려는 방향으로 경계가 바깥으로 벌어진다. */
export function nextLodByZoom(cur: Lod, z: number): Lod {
  if (cur === 0) {
    if (z >= CITY.LOD12_UP) return 2;
    if (z >= CITY.LOD01_UP) return 1;
    return 0;
  }
  if (cur === 1) {
    if (z >= CITY.LOD12_UP) return 2;
    if (z < CITY.LOD10_DOWN) return 0;
    return 1;
  }
  if (z < CITY.LOD21_DOWN) return z < CITY.LOD10_DOWN ? 0 : 1;
  return 2;
}

export function lodByZoomRaw(z: number): Lod {
  return z < 0.55 ? 0 : z < CITY.LOD12_UP ? 1 : 2;
}
