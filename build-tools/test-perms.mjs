import { build } from 'esbuild';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const outdir = mkdtempSync(join(tmpdir(), 'cc-perms-'));
const outfile = join(outdir, 'perms.cjs');

await build({
	entryPoints: [fileURLToPath(new URL('../extension/src/perms.ts', import.meta.url))],
	bundle: true,
	platform: 'node',
	format: 'cjs',
	outfile,
});

const { allowed } = await import(pathToFileURL(outfile).href);

const cases = [
	['personal mode always allows', 'agent', 'delete', 'personal', undefined, true],
	['owner can delete', 'owner', 'delete', 'collaboration', undefined, true],
	['designer cannot delete', 'designer', 'delete', 'collaboration', undefined, false],
	['designer can create soft', 'designer', 'create', 'collaboration', 'soft', true],
	['designer cannot create hard', 'designer', 'create', 'collaboration', 'hard', false],
	['reviewer can approve', 'reviewer', 'approve', 'collaboration', undefined, true],
	['reviewer cannot create', 'reviewer', 'create', 'collaboration', undefined, false],
	['agent only proposes', 'agent', 'propose', 'collaboration', undefined, true],
	['agent cannot create', 'agent', 'create', 'collaboration', undefined, false],
	['agent cannot approve', 'agent', 'approve', 'collaboration', undefined, false],
];

let failed = 0;
for (const [name, role, action, mode, strength, want] of cases) {
	const got = allowed(role, action, mode, strength);
	const ok = got === want;
	console.log(ok ? 'ok  ' : 'FAIL', name, '→', got);
	if (!ok) failed++;
}

process.exit(failed ? 1 : 0);
