/** 공통 DOM 헬퍼 (개발자 센터 · 관리자 심사함 · 패널) */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

export type StatusKey = 'draft' | 'submitted' | 'pending' | 'qa_running' | 'qa_passed' | 'qa_failed' | 'in_review' | 'approved' | 'rejected' | string;

export const STATUS_LABEL: Record<string, string> = {
  draft: '임시 저장',
  submitted: '심사 접수',
  pending: '심사 대기',
  qa_running: 'QA 진행 중',
  qa_passed: '1차 QA 통과',
  qa_failed: '1차 QA 실패',
  in_review: '2차 AI 심사 완료',
  approved: '라이브',
  rejected: '반려',
};

export const STATUS_CLASS: Record<string, string> = {
  draft: 'is-draft',
  submitted: 'is-pending',
  pending: 'is-pending',
  qa_running: 'is-running',
  qa_passed: 'is-passed',
  qa_failed: 'is-failed',
  in_review: 'is-review',
  approved: 'is-live',
  rejected: 'is-rejected',
};

export function statusBadge(status: StatusKey): HTMLElement {
  const s = el('span', `badge ${STATUS_CLASS[status] || 'is-pending'}`, STATUS_LABEL[status] || status);
  s.dataset.status = status;
  return s;
}

export function span(text: string, cls = ''): HTMLElement {
  return el('span', cls, text);
}
