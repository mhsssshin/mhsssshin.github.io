/**
 * 캔버스 탭 click-through 가드 (2027-01-02)
 *
 * 터치 탭은 pointerdown → pointerup → touchend 뒤, 브라우저가 같은 좌표로 호환 마우스 이벤트
 * (mousedown/mouseup/click)를 합성한다. 합성 click 은 "그 순간 좌표 아래 있는 요소"로 떨어지므로
 * pointerup 안에서 모달(#boardModal·#relayModal·#elevatorModal·#submitModal)을 바로 열면
 * click 이 방금 뜬 모달의 버튼에 떨어진다.
 *   실제 재현(2027-01-02): 1F 로비 사장님 카운터를 터치로 탭 → tapAt 이 게시판 모달을 열고,
 *   ~10ms 뒤 합성 click 이 게시판 첫 행 "오늘 HOT 1위 호텔 미드나잇"에 떨어져
 *   행 핸들러(focusOrOpen → focusGame)가 실행 → 6F 캐주얼로 이동 + 미리보기 카드가 열렸다.
 *   엘리베이터를 터치로 탭해도 층 선택 모달이 열리자마자 그 자리의 층 행이 눌려 다른 층으로 이동했다.
 * (마우스는 click 대상이 mousedown/mouseup 의 공통 조상(캔버스)이라 이 문제가 없다 — 터치 전용)
 *
 * → 캔버스 탭으로 DOM 모달을 여는 순간, 같은 제스처에서 오는 합성 click 한 번을 캡처 단계에서 삼킨다.
 */
let armed = false;
let timer = 0;

function disarm(): void {
  armed = false;
  if (timer) { window.clearTimeout(timer); timer = 0; }
  window.removeEventListener('click', swallow, true);
}

function swallow(e: Event): void {
  if (!armed) return;
  disarm();
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();
}

/** 캔버스 탭이 DOM UI 를 열었을 때 호출 — 곧 따라오는 합성 click 한 번을 무시한다. */
export function guardCanvasTapClickThrough(ms = 500): void {
  if (armed) return;
  armed = true;
  window.addEventListener('click', swallow, true);
  timer = window.setTimeout(disarm, ms);
}
