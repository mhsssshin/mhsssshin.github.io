import { SeedData } from './types';
import { Plaza } from './plaza';
import { UI } from './ui';
import { SubmitForm } from './submit';

async function boot() {
  const loading = document.getElementById('plazaLoading');
  let seed: SeedData;
  try {
    const res = await fetch('data/seed.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('seed fetch failed: ' + res.status);
    seed = (await res.json()) as SeedData;
  } catch (err) {
    const sub = document.querySelector('#plazaLoading .loading-sub');
    if (sub) sub.textContent = '광장 데이터를 불러오지 못했어요. 새로고침해 주세요.';
    console.error('[DD] seed load failed', err);
    return;
  }

  const canvas = document.getElementById('plazaCanvas') as HTMLCanvasElement;
  const wrap = document.getElementById('canvasWrap') as HTMLElement;

  // 하단 안내 문구: 모바일은 스와이프 팬 안내, 데스크톱(광장 전체뷰)은 기존 안내
  const hint = document.getElementById('guideHint');
  if (hint) {
    hint.textContent = window.innerWidth >= 1024
      ? '부스를 누르면 아바타가 달려가요 · 방향키로도 걸어 다녀요'
      : '드래그로 광장 구경 · 부스를 누르면 아바타가 달려가요';
  }

  let plaza: Plaza;
  const ui = new UI(seed, { refreshPlazaSize: () => plaza.refreshSize() });
  plaza = new Plaza(canvas, wrap, {
    onBoothSelect: (slug: string) => ui.openBooth(slug),
    onBoardTap: () => ui.openBoard(),
    onReady: () => {
      (window as unknown as { __ddReadyAt: number }).__ddReadyAt = Math.round(performance.now());
      if (loading) {
        loading.classList.add('is-done');
        window.setTimeout(() => loading.remove(), 500);
      }
    },
  });

  ui.init();
  ui.bindPlayButtons();
  const submit = new SubmitForm(ui);
  submit.init();

  await plaza.init(seed);

  // 딥링크: /dd-games/?booth={slug} → 해당 부스로 이동 후 상세 열기 (쇼츠 고정 댓글 직링크용)
  const params = new URLSearchParams(location.search);
  const booth = params.get('booth');
  if (booth && ui.game(booth)) {
    window.setTimeout(() => plaza.focusBooth(booth), 300);
  }

  // e2e/디버그 확인용 훅
  (window as unknown as { __DD: unknown }).__DD = { ui, plaza, submit, seed };
}

boot();
