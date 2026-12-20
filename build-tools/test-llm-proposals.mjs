// G4：LLM 契约提案的校验器纯函数测试（esbuild 打包成 CJS，不需要 EDA / 不需要真实 LLM）
import { build } from 'esbuild';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const outdir = mkdtempSync(join(tmpdir(), 'cc-llmprop-'));
const outfile = join(outdir, 'llm-proposals.cjs');
await build({
	entryPoints: [fileURLToPath(new URL('../extension/src/llm-proposals.ts', import.meta.url))],
	bundle: true, platform: 'node', format: 'cjs', outfile,
});
const { buildProposalPrompt, parseProposalReply } = await import(pathToFileURL(outfile).href);

let n = 0;
function ok(cond, msg) { if (!cond) { console.error('FAIL ' + msg); process.exit(1); } n++; }
const parts = [
	{ designator: 'C5', device: 'CL05A106MQ5NUNC', footprint: 'C0402', value: '10uF', supplierId: 'C15525', params: { Tolerance: '±20%' } },
	{ designator: 'C4', device: 'CL05A106MQ5NUNC', footprint: 'C0402', value: '10uF' },
	{ designator: 'U48', device: 'ESD5341N-ES', footprint: 'DFN1006-2L-RD', value: '' },
];
const allDes = parts.map(p => p.designator);

// prompt 带上了用户描述和位号
const pr = buildProposalPrompt('C5 的值不能改', parts);
ok(pr.includes('C5 的值不能改') && pr.includes('C5') && pr.includes('identity'), 'prompt 包含用户描述/位号/类型说明');

// 合法回复 → 规范化 4 条提案
const reply = JSON.stringify({ proposals: [
	{ type: 'identity', subject: ['C5'], reason: 'C5 容值不能改', confidence: 0.9 },
	{ type: 'relation', subject: ['C5'], reason: 'C5 和 C4 值应相等', confidence: 0.7, expect: { expr: 'C5 == C4' } },
	{ type: 'presence', subject: ['U48'], reason: 'U48 必须保留' },
	{ type: 'note', subject: ['C5'], reason: '布局时 C5 靠近芯片' },
] });
const r = parseProposalReply(reply, parts);
ok(r.ok && r.proposals.length === 4, '合法回复 → 4 条提案');
const id = r.proposals.find(x => x.type === 'identity');
ok(id.designator === 'C5' && id.expect.device === 'CL05A106MQ5NUNC' && id.expect.footprint === 'C0402', 'identity 的 expect 由系统填当前 device/footprint');
ok(id.expect.value === '10uF' && id.expect.supplierId === 'C15525' && id.expect.params && id.expect.params.Tolerance === '±20%', 'identity 的 expect 补齐 value/supplierId/params（否则判定会 WARN “未约定参数值”）');
ok(id.how === 'llm' && id.confidence === 0.9, 'identity how=llm / confidence 保留');
const rel = r.proposals.find(x => x.type === 'relation');
ok(rel.expect.expr === 'C5 == C4', 'relation expr 通过 validateExpr');
const pres = r.proposals.find(x => x.type === 'presence');
ok(pres.expect.must === true, 'presence expect.must=true');
const note = r.proposals.find(x => x.type === 'note');
ok(note.expect.text.includes('布局'), 'note expect.text = reason');

// 恶意/不合格 → 被丢弃
const bad = JSON.stringify({ proposals: [
	{ type: 'exec', subject: ['C5'], reason: 'x' },
	{ type: 'identity', subject: ['NOT_A_PART'], reason: 'x' },
	{ type: 'identity', subject: ['C5'], reason: '' },
	{ type: 'relation', subject: ['C5'], reason: 'bad', expect: { expr: 'C5 == C4; fetch(1)' } },
	{ type: 'relation', subject: ['C5'], reason: 'unknown var', expect: { expr: 'C5 == R999' } },
	{ type: 'note', subject: ['C5'], reason: 'ok note' },
] });
const b = parseProposalReply(bad, parts);
ok(b.ok && b.proposals.length === 1 && b.proposals[0].type === 'note', '非法类型/未知位号/空理由/非法表达式 全部被过滤（只剩合法 note）');
ok((b.dropped || []).length === 5, 'dropped 给出 5 条原因');
ok(!parseProposalReply('hello', parts).ok, '无 JSON → ok:false');
ok(!parseProposalReply('{"foo":1}', parts).ok, '无 proposals → ok:false');
ok(parseProposalReply('prefix {"proposals":[]} suffix', parts).proposals.length === 0, '允许包在文字里的 JSON');
// 真实 DeepSeek 回复里 relation 可能省掉 subject —— 应容错并推出 designator
const rs = parseProposalReply(JSON.stringify({ proposals: [{ type: 'relation', reason: 'C5 和 C4 相等', expect: { expr: 'C5 == C4' } }] }), parts);
ok(rs.ok && rs.proposals.length === 1 && rs.proposals[0].type === 'relation' && rs.proposals[0].designator === 'C5', 'relation 省略 subject 仍能通过（designator 从 expr 推出 C5）');


console.log(`全部通过：${n} 项（G4 LLM 提案校验器）`);
