#!/usr/bin/env node
// 端到端自测（用新的 CircuitContract CLI）。需要：前端已打开工程 + 已导入 circuit-contract 扩展。
// 用法：node tests/cli/05_cli_e2e.mjs
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = path.join(ROOT, 'cli', 'cc.mjs');

function run(args, allow = [0]) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (!allow.includes(r.status)) {
    console.error(`FAIL cc ${args.join(' ')} exit=${r.status}`);
    console.error((r.stderr || '').slice(0, 500));
    console.error((r.stdout || '').slice(0, 500));
    process.exit(1);
  }
  return { status: r.status, out: r.stdout || '' };
}

let n = 0;
function ok(cond, msg) { if (!cond) { console.error('FAIL ' + msg); process.exit(1); } n++; console.log('ok  ' + msg); }

// 1. guide: 自描述 JSON（AI 工具可读）
const guide = JSON.parse(run(['guide']).out);
ok(Array.isArray(guide.commands) && guide.commands.length >= 5, 'guide 输出了命令列表 (' + guide.commands.length + ')');

// 2. status
const st = JSON.parse(run(['status', '--json']).out);
ok(st.version && st.counts && st.counts.total > 0, `status: 工程 ${st.project || ''} · 契约 ${st.counts && st.counts.total}`);

// 3. check --json：无 FAIL/未解析
const ck = JSON.parse(run(['check', '--json']).out);
ok(ck.ok === true && ck.summary, 'check: summary=' + JSON.stringify(ck.summary));
ok((ck.summary.FAIL || 0) === 0 && (ck.summary.UNRESOLVED || 0) === 0, 'check: 无 FAIL / 无未解析');
ok(Array.isArray(ck.rows) && ck.rows.length === st.counts.total, 'check: rows 数量 == 契约数 (' + ck.rows.length + ')');
ok(ck.rows.filter(r => r.status === 'FAIL').every(r => r.suggestion), 'check: FAIL 行带 suggestion');

// 4. explain 第一条契约
const firstId = ck.rows[0] && ck.rows[0].lockId;
if (firstId) {
  const ex = JSON.parse(run(['explain', firstId, '--json']).out);
  ok(ex.ok === true && ex.lock && ex.lock.id === firstId, 'explain: ' + firstId + ' 详情可读');
}

// 5. drill --json：可改坏全部检出 & 修复后 PASS
const dr = JSON.parse(run(['drill', '--json'], [0, 3]).out);
ok(dr.ok === true && dr.summary, 'drill: summary=' + JSON.stringify(dr.summary));
ok(dr.summary.detected === dr.summary.breakable, 'drill: 可改坏 ' + dr.summary.breakable + ' / 检出 ' + dr.summary.detected);
const origNotPass = (dr.rows || []).filter(r => r.breakable && r.before !== 'PASS').length;
ok(dr.summary.passedAfter === dr.summary.breakable - origNotPass, 'drill: 回到原状态（' + dr.summary.passedAfter + '/' + dr.summary.breakable + '；其中 ' + origNotPass + ' 条本来就是待实测的 WARN）');
ok((dr.rows || []).filter(r => r.type === 'impedance' && r.breakable && /DRILL/.test(String(r.detail || '') + String(r.mutation || ''))).length >= 2, 'drill: 按网络 impedance 也能被改坏（DRILL 注入，≥2 条）');
ok(dr.summary.breakable + dr.summary.notApplicable === dr.summary.total, 'drill: breakable + notApplicable = total');

console.log(`\n全部通过：${n} 项（CircuitContract CLI e2e）`);
