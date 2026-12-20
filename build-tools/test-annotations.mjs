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


// v0.28.0：数值/线长注记 → 现有 length-budget 类型（不是考古专有类型）
const rl = A.makeProposal('【契约】HDMI0_TX0_D0P 的长度须 ≤ 100mm', { page: 'HDMI', primitiveId: 't4', x: 0, y: 0 }, parts, ['HDMI0_TX0_D0P', 'HDMI0_TX0_D0N']);
ok(rl.proposal && rl.proposal.type === 'length-budget' && rl.proposal.anchorKind === 'net' && rl.proposal.designator === 'HDMI0_TX0_D0P' && rl.proposal.expect.maxMil === 3937, '线长注记 → length-budget（expect {maxMil:3937}，net anchor）');
const rl2 = A.makeProposal('The SATA trace length is less than 5 inch for SATA_TXP', { page: 'X', primitiveId: 't5' }, parts, ['SATA_TXP']);
ok(rl2.proposal && rl2.proposal.type === 'length-budget' && rl2.proposal.expect.maxMil === 5000, 'inch → mil 换算 5 inch = 5000 mil');
const rl3 = A.makeProposal('【契约】该走线长度须 ≤ 100mm（未写网络名）', { page: 'X', primitiveId: 't6' }, parts, ['HDMI0_TX0_D0P']);
ok(!rl3.proposal, '没写网络名 → 不出提案（不瞎锚）');

console.log(`全部通过：${n} 项（v0.28.0 契约考古：全量 identity expect + 线长 length-budget）`);
