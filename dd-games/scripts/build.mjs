// DD 게임즈 광장 프로토타입 빌드 — esbuild로 src/*.ts → assets/app.js (IIFE, es2019)
// 사용: node scripts/build.mjs   (의존성: esbuild — 이 워크스페이스에서는 work/node_modules/esbuild 재사용)
import { statSync } from 'node:fs';
import { resolve } from 'node:path';

let esbuild;
try {
  esbuild = await import('esbuild');
} catch {
  esbuild = await import('/workspace/work/node_modules/esbuild/lib/main.js');
}
const { build } = esbuild;

const root = resolve(import.meta.dirname, '..');
const outfile = resolve(root, 'assets/app.js');

const res = await build({
  entryPoints: [resolve(root, 'src/main.ts')],
  bundle: true,
  format: 'iife',
  target: ['es2019'],
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  outfile,
  logLevel: 'info',
});
if (res.errors && res.errors.length) {
  console.error(res.errors);
  process.exit(1);
}
const kb = statSync(outfile).size / 1024;
console.log(`built ${outfile} (${kb.toFixed(1)} KB)`);
