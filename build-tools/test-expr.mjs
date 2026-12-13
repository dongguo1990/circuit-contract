// 用 esbuild 把 expr.ts 打包成 CJS，便于 node 直接跑断言（不依赖扩展环境）。
import { build } from 'esbuild';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const outdir = mkdtempSync(join(tmpdir(), 'cc-expr-'));
const outfile = join(outdir, 'expr.cjs');

await build({
	entryPoints: [fileURLToPath(new URL('../extension/src/expr.ts', import.meta.url))],
	bundle: true,
	platform: 'node',
	format: 'cjs',
	outfile,
});

const { evaluateExpression } = await import(pathToFileURL(outfile).href);

const cases = [
	['R4 == R6', { R4: 47000, R6: 47000 }, true],
	['R4 == R6', { R4: 47000, R6: 22000 }, false],
	['R4 >= 30000 and R4 <= 50000', { R4: 47000 }, true],
	['R4 >= 30000 and R4 <= 50000', { R4: 22000 }, false],
	['1.44 / ((R5 + 2*R8) * C1) >= 900', { R5: 10000, R8: 10000, C1: 47e-9 }, true],
	['abs(R4 - R6) < 1', { R4: 47000, R6: 47000 }, true],
	['min(R4, R6) >= 30000', { R4: 47000, R6: 47000 }, true],
	['(R4 == R6) and (R4 >= 30000)', { R4: 47000, R6: 47000 }, true],
];

let failed = 0;
for (const [expr, vars, want] of cases) {
	let got;
	try {
		got = evaluateExpression(expr, vars);
	}
	catch (e) {
		console.error('EVAL ERROR', expr, e.message);
		failed++;
		continue;
	}
	const ok = Boolean(got) === want;
	console.log(ok ? 'ok  ' : 'FAIL', expr, '→', got);
	if (!ok) failed++;
}

// 安全：函数白名单之外的调用必须报错
for (const bad of ['__import__("os")', 'require("fs")', 'R4.constructor']) {
	try {
		evaluateExpression(bad, { R4: 1 });
		console.error('SECURITY FAIL: accepted', bad);
		failed++;
	}
	catch {
		console.log('ok   rejected', bad);
	}
}

process.exit(failed ? 1 : 0);
