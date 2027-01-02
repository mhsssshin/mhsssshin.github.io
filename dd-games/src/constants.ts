export const GENRES: Record<string, string> = {
  arcade: '아케이드',
  puzzle: '퍼즐',
  casual: '캐주얼',
  action: '액션',
  strategy: '전략',
  simulation: '시뮬레이션',
  rhythm: '리듬',
  other: '기타',
};

export const AI_TOOLS: Record<string, string> = {
  claude_code: 'Claude Code',
  chatgpt: 'ChatGPT',
  gemini: 'Gemini',
  cursor: 'Cursor',
  copilot: 'Copilot',
  other_ai: '기타 AI',
  handmade: '직접 제작',
};

export const REACTION_TAGS: { key: string; label: string }[] = [
  { key: 'fun', label: '재밌음' },
  { key: 'addictive', label: '중독성' },
  { key: 'art', label: '아트 좋음' },
  { key: 'mobile_awkward', label: '모바일 불편' },
  { key: 'bug', label: '버그' },
  { key: 'hard', label: '어려움' },
  { key: 'unclear', label: '설명 부족' },
];

export const PALETTE = {
  cream: '#FFF6E9',
  hanji: '#F3E6CF',
  walnut: '#8A5A3B',
  walnutDark: '#6C4229',
  giwa: '#3E4A52',
  pine: '#7FB77E',
  cherry: '#F7B6C8',
  lanternRed: '#E86A5A',
  lanternBlue: '#6CA6D9',
  lanternYellow: '#F4D06F',
  mint: '#8FE3CF',
  purple: '#B79CFF',
  ink: '#2F3A41',
  inkSoft: '#5C666D',
};

export function aiLabel(key: string): string {
  return AI_TOOLS[key] ?? key;
}

export function genreLabel(key: string): string {
  return GENRES[key] ?? key;
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}.${m}.${dd}`;
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
