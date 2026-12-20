// v0.27.0 · 契约考古 makeProposal：identity 必须带全量 expect（否则会 WARN「未约定参数值」）
import { build } from 'esbuild';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const outdir = mkdtempSync(join(tmpdir(), 'cc-annot-'));
const outfile = join(outdir, 'annotations.cjs');
await build({ entryPoints: [fileURLToPath(new URL('../extension/src/annotations.ts', import.meta.url))], bundle: true, platform: 'node', format: 'cjs', outfile });
const A = await import(pathToFileURL(outfile).href);

let n = 0;
function ok(cond, msg) { if (!cond) { console.error('FAIL ' + msg); process.exit(1); } n++; }

const parts = [
  { designator: 'R16', device: 'RC0201FR-078K2L', footprint: 'R0201', value: '8.2kΩ', supplierId: 'C473470', params: { Tolerance: '±1%' }, x: 0, y: 0 },
  { designator: 'D2', device: 'PESD5V0S1BA', footprint: 'SOD-323', supplierId: 'C314260', x: 100, y: 0 },
];

// identity：expect 必须补齐 value/supplierId/params
const r1 = A.makeProposal('R16 的 8.2kΩ 1% 阻值不可更改 —— TYPEC0 的 REXT', { page: 'TYPEC', primitiveId: 't1', x: 0, y: 0 }, parts);
ok(r1.proposal && r1.proposal.type === 'identity' && r1.proposal.designator === 'R16', 'R16 → identity 提案');
ok(r1.proposal.expect.value === '8.2kΩ' && r1.proposal.expect.supplierId === 'C473470' && r1.proposal.expect.params.Tolerance === '±1%' && r1.proposal.expect.device === 'RC0201FR-078K2L', 'identity expect 全量：device/value/supplierId/params');

// presence：must:true
const r2 = A.makeProposal('D2 必须保留：PMIC 输入 TVS，不可删除', { page: 'PMIC', primitiveId: 't2', x: 100, y: 0 }, parts);
ok(r2.proposal && r2.proposal.type === 'presence' && r2.proposal.designator === 'D2' && r2.proposal.expect.must === true, 'D2 → presence，must=true');

// designatorIn 取最后一个位号；不在 parts 里则回退到邻近
ok(A.designatorIn('C70 与 C71 各 12pF') === 'C71', 'designatorIn 取最后位号 C71');
const r3 = A.makeProposal('该处电容不可更改（C70、C71）', { page: 'OSC', primitiveId: 't3', x: 0, y: 0 }, parts);
ok(r3.proposal && r3.proposal.how.startsWith('proximity:'), '未知位号时回退邻近（候选）');

console.log(`全部通过：${n} 项（v0.27.0 契约考古全量 identity expect）`);
