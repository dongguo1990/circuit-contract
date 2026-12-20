#!/usr/bin/env node
// CircuitContract CLI（节点版）— 让终端、脚本和其他 AI 工具都能调用 CircuitContract。
// 底层通过官方 lceda-pro CLI 的 invoke 在扩展上下文里调 globalThis.__cc.*（与面板同一套判定）。
// 用法：node cli/cc.mjs <command> [options]     （--json 输出机器可读结果）
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXE = process.env.CC_LEDA_EXE || 'C:\\Program Files\\lceda-pro\\lceda-pro.exe';
const EXT_NAME = 'circuit-contract';
const VERSION = '1.0.0';

function eda(args, timeout = 60000) {
  try {
    const out = execFileSync(EXE, args, { encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
    const s = String(out).trim();
    let p;
    try { p = JSON.parse(s); } catch { const i = s.indexOf('{'); p = JSON.parse(i >= 0 ? s.slice(i) : s); }
    return p;
  } catch (e) {
    const msg = (e && e.stderr) ? String(e.stderr).slice(0, 500) : (e && e.message) || String(e);
    throw new Error('lceda-pro CLI 调用失败: ' + msg);
  }
}

function pickSession(arg) {
  if (arg) return arg;
  const p = eda(['session', 'list']);
  if (!p.ok) throw new Error('无法获取 EDA 会话: ' + JSON.stringify(p.error || p));
  const alive = (p.value || []).filter(s => s.status === 'alive');
  if (!alive.length) throw new Error('没有存活的 EDA 会话：请先在客户端打开工程');
  return alive[0].sessionId;
}

function pickExt(sid) {
  const p = eda(['functions', '--session', sid]);
  if (!p.ok) throw new Error('无法读取扩展列表: ' + JSON.stringify(p.error || p));
  const hit = (p.value || []).find(x => x.config && (x.config.name === EXT_NAME || String(x.config.name || '').includes('circuit-contract') || String(x.config.displayName || '').includes('CircuitContract')));
  if (!hit) throw new Error('未找到 circuit-contract 扩展：请先导入 deliver/circuit-contract-latest.eext');
  return { uuid: hit.uuid || (hit.config && hit.config.uuid), version: hit.config && hit.config.version };
}

let CTX = null;
function ctx(opts = {}) {
  if (CTX && !opts._fresh) return CTX;
  const sid = pickSession(opts.session);
  const ext = pickExt(sid);
  CTX = { sid, extUuid: ext.uuid, extVersion: ext.version };
  return CTX;
}

/** 在扩展上下文执行一段 JS，返回其 value（JSON 序列化后传回）。 */
function invoke(code, opts = {}) {
  const c = ctx(opts);
  const timeout = Number(opts.timeout || 300000);
  const tmp = path.join(os.tmpdir(), `cc_cli_${process.pid}_${Date.now()}_${Math.floor(Math.random() * 1e6)}.js`);
  fs.writeFileSync(tmp, code, 'utf8');
  try {
    const p = eda(['invoke', '--session', c.sid, '--ext-uuid', c.extUuid, '--code-file', tmp, '--timeout', String(timeout)], timeout + 30000);
    if (!p || p.ok === false) throw new Error((p && (p.error && (p.error.message || p.error)) || JSON.stringify(p)).toString().slice(0, 800));
    return p.value;
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

// ---------- 命令实现 ----------

function cmdStatus(opts) {
  const st = invoke('return await globalThis.__cc.getPanelState();', opts);
  const c = ctx();
  const out = { project: st.project, generatedAt: st.generatedAt, version: st.version || c.extVersion, counts: st.counts, settings: { mode: st.settings.mode, role: st.settings.role }, lastAction: st.lastAction };
  if (opts.json) { console.log(JSON.stringify(out, null, 2)); return 0; }
  console.log(`工程: ${out.project}`);
  console.log(`CircuitContract: v${out.version}  |  模式: ${out.settings.mode} / 角色: ${out.settings.role}`);
  console.log(`契约: ${out.counts.total} 条（hard ${out.counts.hard} / soft ${out.counts.soft} / advisory ${out.counts.advisory}）`);
  console.log(`最近操作: ${out.lastAction || '—'}`);
  return 0;
}

function cmdList(opts) {
  const st = invoke('return await globalThis.__cc.getPanelState();', opts);
  let locks = st.locks || [];
  if (opts.type) locks = locks.filter(l => l.type === opts.type);
  if (opts.json) { console.log(JSON.stringify(locks.map(l => ({ id: l.id, type: l.type, family: l.family, domain: l.domain, appliesTo: l.appliesTo, target: l.target, strength: l.strength, how: l.how, note: l.note })), null, 2)); return 0; }
  console.log(`${locks.length} 条契约` + (opts.type ? `（type=${opts.type}）` : ''));
  for (const l of locks) console.log(`${l.id}\t${l.type}\t${l.target}\t${l.strength}\t${(l.note || '').slice(0, 50)}`);
  return 0;
}

function cmdCheck(opts) {
  const r = invoke('return await globalThis.__cc.runCheck();', opts);
  if (opts.json) console.log(JSON.stringify(r, null, 2));
  else {
    const s = r.summary || {};
    console.log(`PASS ${s.PASS ?? 0} / WARN ${s.WARN ?? 0} / FAIL ${s.FAIL ?? 0} / 未解析 ${s.UNRESOLVED ?? 0} / SKIP ${s.SKIP ?? 0}   (${r.at || ''})`);
    const rows = (r.rows || []).filter(x => opts.all || x.status !== 'PASS');
    for (const x of rows) {
      console.log(`${x.status}\t${x.lockId}\t${x.type}\t${x.target}\t${x.detail || ''}`);
      if (x.suggestion) console.log(`\t修复建议：${x.suggestion}`);
    }
    if (!rows.length) console.log('（全部 PASS）');
  }
  const s = r.summary || {};
  if ((s.FAIL || 0) + (s.UNRESOLVED || 0) > 0) return 3;
  if (opts.strict && (s.WARN || 0) > 0) return 4;
  return 0;
}

function cmdDrill(opts) {
  const r = invoke('return await globalThis.__cc.runDrill();', opts);
  if (opts.json) console.log(JSON.stringify(r, null, 2));
  else {
    const s = r.summary || {};
    console.log(`改坏演练: 总 ${s.total} · 可改坏 ${s.breakable} · 检出 ${s.detected} · 说明型 ${s.notApplicable} · 修复后 PASS ${s.passedAfter}`);
    for (const x of (r.rows || [])) {
      console.log(`${x.id}\t${x.type}\t改坏:${x.mutation || '—'}\t${x.before}→${x.broken}→${x.after}\t${x.suggestion || ''}`);
    }
  }
  const s = r.summary || {};
  return (r.ok && s.detected === s.breakable && s.passedAfter === s.breakable) ? 0 : 3;
}

function cmdReport(opts) {
  const r = invoke('return await globalThis.__cc.exportCheckReport();', opts);
  if (opts.out) { fs.writeFileSync(opts.out, r.markdown || '', 'utf8'); console.log(`已另存: ${opts.out} (${Buffer.byteLength(r.markdown || '')} 字节)`); }
  if (opts.json) { const { markdown, ...rest } = r; console.log(JSON.stringify({ ...rest, chars: (markdown || '').length }, null, 2)); }
  else { console.log(r.msg || ''); if (r.path) console.log('报告路径: ' + r.path); }
  return r.ok ? 0 : 3;
}

function cmdExplain(opts) {
  const id = opts._[0];
  if (!id) throw new Error('用法: cc explain <契约ID>');
  const r = invoke(`return await globalThis.__cc.getLockDetail(${JSON.stringify(id)});`, opts);
  if (opts.json) { console.log(JSON.stringify(r, null, 2)); return r.ok ? 0 : 3; }
  if (!r.ok) { console.log(r.msg || '详情读取失败'); return 3; }
  const l = r.lock;
  console.log(`${l.id} · ${l.type} · ${l.strength} · ${l.family || ''}/${l.domain || ''}`);
  console.log(`理由: ${(l.provenance && l.provenance.note) || ''}`);
  for (const m of (r.members || [])) console.log(`对象 ${m.ref}  expect=${JSON.stringify(m.expect).slice(0, 300)}  current=${JSON.stringify(m.current || null).slice(0, 300)}`);
  return 0;
}

function cmdColor(opts) {
  const action = opts._[0] || '';
  if (action !== 'apply' && action !== 'clear') throw new Error('用法: cc color apply|clear');
  const r = invoke(action === 'apply' ? 'return await globalThis.__cc.applyContractColors();' : 'return await globalThis.__cc.clearContractColors();', opts);
  if (opts.json) console.log(JSON.stringify(r, null, 2)); else console.log(r.msg || '');
  return r.ok ? 0 : 3;
}


function cmdWaive(opts) {
  const id = opts._[0];
  if (!id) throw new Error('用法: cc waive <契约ID> --reason "理由"');
  if (!opts.reason) throw new Error('豁免必须填写理由：--reason "..."');
  const r = invoke(`return await globalThis.__cc.waiveLock(${JSON.stringify(id)}, ${JSON.stringify(opts.reason)});`, opts);
  if (opts.json) console.log(JSON.stringify(r, null, 2)); else console.log(r.msg || '');
  return r.ok ? 0 : 3;
}

function cmdUnwaive(opts) {
  const id = opts._[0];
  if (!id) throw new Error('用法: cc unwaive <契约ID>');
  const r = invoke(`return await globalThis.__cc.revokeWaiver(${JSON.stringify(id)});`, opts);
  if (opts.json) console.log(JSON.stringify(r, null, 2)); else console.log(r.msg || '');
  return r.ok ? 0 : 3;
}


function cmdDiffBase(opts) {
  const r = invoke('return await globalThis.__cc.setSnapshotBaseline();', opts);
  if (opts.json) console.log(JSON.stringify(r, null, 2)); else console.log(r.msg || '');
  return r.ok ? 0 : 3;
}

function cmdDiff(opts) {
  const r = invoke('return await globalThis.__cc.diffSnapshot();', opts);
  if (opts.json) { console.log(JSON.stringify(r, null, 2)); return r.ok ? 0 : 3; }
  if (!r.ok) { console.log(r.msg || 'diff 失败'); return 3; }
  const s = r.summary || {};
  console.log(`语义 diff（基线 ${r.baseAt} → ${r.at}）` + (r.identical ? '：一致，无语义变化' : ''));
  console.log(`器件 +${s.partsAdded} −${s.partsRemoved} 改${s.partsChanged} | 网络 +${s.netsAdded} −${s.netsRemoved} 改${s.netsChanged} | PCB ${s.pcbMetricsChanged} | 角色 ${s.rolesChanged}`);
  for (const c of (r.parts.changed || [])) console.log(`器件改 ${c.ref}: ` + Object.entries(c.fields).map(([k,v]) => `${k}: ${v.from} → ${v.to}`).join('；'));
  for (const a of (r.parts.added || [])) console.log('器件+ ' + a);
  for (const a of (r.parts.removed || [])) console.log('器件− ' + a);
  for (const c of (r.nets.changed || [])) console.log(`网络改 ${c.net}: +${c.addedEndpoints.join(', ')} −${c.removedEndpoints.join(', ')}`);
  for (const a of (r.nets.added || [])) console.log('网络+ ' + a);
  for (const a of (r.nets.removed || [])) console.log('网络− ' + a);
  for (const c of (r.pcbChanges || [])) console.log(`PCB ${c.metric}: ${c.from} → ${c.to}`);
  return 0;
}

function cmdRefresh(opts) {
  const r = invoke('return await globalThis.__cc.refreshSnapshot();', opts);
  console.log(r.msg || ''); return 0;
}

function cmdAnnotations(opts) {
  const r = invoke('return await globalThis.__cc.scanAnnotations();', opts);
  if (opts.json) console.log(JSON.stringify(r, null, 2));
  else { console.log(`扫描 ${r.scanned} 条文本 → 提案 ${r.proposals.length} 条（丢弃 ${r.dropped.length}）`); for (const p of (r.proposals || []).slice(0, 20)) console.log(`- ${p.designator} · ${p.type} · ${p.reason} · 原文: ${p.source && p.source.text}`); }
  return 0;
}

function help() {
  console.log(`CircuitContract CLI v${VERSION} — 让终端、脚本和其他 AI 工具调用 CircuitContract

用法:
  node cli/cc.mjs <命令> [参数] [--json] [--session <sid>]

命令:
  status                  当前工程 / 扩展版本 / 契约统计 / 模式
  list [--type T]         列出契约（id 类型 目标 强度 理由）
  check [--all] [--strict]  运行检查：PASS/WARN/FAIL/未解析/SKIP + 修复建议
                            退出码 0=无 FAIL；3=有 FAIL/未解析；4=strict 且有 WARN
  drill                  逐条改坏演练（26/26 检出）→ 修复意见 → 修复后 PASS
  diffbase               把当前快照设为语义 diff 基线
  diff                   当前快照 vs 基线：器件/网络/PCB 指标/角色
  waive <ID> --reason 理由   豁免一条 WARN 契约（需要评审/所有者权限，必须写理由）
  unwaive <ID>            撤销豁免
  report [--out FILE]    导出 Markdown 检查报告（.cc/check-report.md）
  explain <ID>           看某条契约的详情
  color apply|clear      按结果给网络上色 / 还原
  annotations            扫描原理图注记 → 提案
  refresh                清空快照缓存（下次重读）
  guide                  给 AI 工具看的调用说明（JSON）
  mcp                    启动 MCP stdio 服务器（给 Claude/Cursor 等 AI 工具）

选项（任意位置）:
  --json      机器可读 JSON 输出
  --session <id> 指定 EDA 会话（默认取第一个存活的）
  --timeout <ms> 单次 invoke 超时（默认 300000）

环境变量: CC_LEDA_EXE 指定 lceda-pro 可执行文件（默认 C:\\Program Files\\lceda-pro\\lceda-pro.exe）
`);
}

function guide() {
  const g = {
    name: 'circuit-contract-cli', version: VERSION,
    what: 'CircuitContract 设计意图契约：列出契约、运行检查、逐条改坏演练、导出检查报告。判定与立创EDA面板同一套。',
    transport: 'cli', entry: 'node cli/cc.mjs <command> [--json]',
    commands: [
      { name: 'status', json: true, desc: '工程/版本/契约统计/模式' },
      { name: 'list', json: true, args: ['--type T'], desc: '契约列表' },
      { name: 'check', json: true, args: ['--all', '--strict'], desc: '运行检查（按需，不是实时监控）返回 summary + rows(含 suggestion)', exit: '0 无 FAIL；3 有 FAIL/未解析；4 strict 且有 WARN' },
      { name: 'drill', json: true, desc: '逐条改坏演练：summary{total,breakable,detected,notApplicable,passedAfter} + rows{id,type,mutation,broken,detail,suggestion,after}' },
      { name: 'diffbase', json: true, desc: '把当前快照设为语义 diff 基线' },
      { name: 'diff', json: true, desc: '当前快照 vs 基线：器件/网络/PCB/角色 语义变化' },
      { name: 'waive <ID> --reason T', json: true, desc: '豁免一条 WARN 契约（理由必填，需审批权限）' },
      { name: 'unwaive <ID>', json: true, desc: '撤销豁免' },
      { name: 'report', json: true, args: ['--out FILE'], desc: '导出 Markdown 检查报告' },
      { name: 'explain <ID>', json: true, desc: '契约详情' },
      { name: 'color apply|clear', json: true, desc: '网络着色 / 还原' },
      { name: 'annotations', json: true, desc: '扫描注记→提案（约 40s，可中止）' },
      { name: 'refresh', json: false, desc: '清空快照缓存' },
      { name: 'mcp', desc: '启动 MCP stdio server（tools: cc_status, cc_list, cc_check, cc_drill, cc_report, cc_explain）' },
    ],
    important_notes: ['check 是「你调用时」才运行的一次判定，不是实时监控/文件监听。', '面板与 CLI 共用 globalThis.__cc.*（在 EDA 扩展上下文里执行），所以前提是：立创EDA 打开了目标工程 + 已导入 CircuitContract 扩展。', '离线引擎（engine/) 另有 python -m cc validate|check|resolve|types，可脱离 EDA；但绑定快照需要 bridge 导出的 snapshot。'],
    needs: '一个存活的 lceda-pro 会话（客户端打开工程） + circuit-contract 扩展已安装',
  };
  console.log(JSON.stringify(g, null, 2));
}

// ---------- MCP (stdio JSON-RPC) ----------
function mcp() {
  let buf = '';
  const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
  const tools = [
    { name: 'cc_status', description: 'CircuitContract 状态：当前工程、扩展版本、契约统计、模式/角色', inputSchema: { type: 'object', properties: {} } },
    { name: 'cc_list', description: '列出所有契约（ID 类型 目标 强度 理由）', inputSchema: { type: 'object', properties: { type: { type: 'string', description: '按类型过滤' } } } },
    { name: 'cc_check', description: '运行一次契约检查（按需，不是实时）。返回 summary 与 rows（含 detail 与 suggestion 修复建议）。', inputSchema: { type: 'object', properties: { strict: { type: 'boolean' } } } },
    { name: 'cc_drill', description: '逐条改坏演练：每条契约改坏→应 FAIL→修复意见→恢复→PASS。返回 summary 与 rows。', inputSchema: { type: 'object', properties: {} } },
    { name: 'cc_report', description: '生成 Markdown 检查报告并写到工程 .cc/check-report.md', inputSchema: { type: 'object', properties: { out: { type: 'string', description: '可选：另存本地路径' } } } },
    { name: 'cc_explain', description: '查看某条契约的详情（expect 与 current）', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
    { name: 'cc_waive', description: '豁免一条 WARN 契约（必须给理由；需要 reviewer/owner 权限）', inputSchema: { type: 'object', properties: { id: { type: 'string' }, reason: { type: 'string' } }, required: ['id', 'reason'] } },
  ];
  const call = (name, args) => {
    args = args || {};
    if (name === 'cc_status') return cmdCapture(() => cmdStatus({ json: true }));
    if (name === 'cc_list') return cmdCapture(() => cmdList({ json: true, type: args.type }));
    if (name === 'cc_check') return cmdCapture(() => cmdCheck({ json: true, strict: !!args.strict }));
    if (name === 'cc_drill') return cmdCapture(() => cmdDrill({ json: true }));
    if (name === 'cc_report') return cmdCapture(() => cmdReport({ json: true, out: args.out }));
    if (name === 'cc_explain') return cmdCapture(() => cmdExplain({ json: true, _: [args.id] }));
    if (name === 'cc_waive') return cmdCapture(() => cmdWaive({ json: true, _: [args.id], reason: args.reason }));
    throw new Error('unknown tool ' + name);
  };
  function cmdCapture(fn) {
    // 拦截 console.log 到字符串，避免污染 json-rpc 的 stdout
    const old = console.log; const parts = [];
    console.log = (...a) => parts.push(a.join(' '));
    try { fn(); } finally { console.log = old; }
    const txt = parts.join('\n');
    try { return JSON.parse(txt); } catch { return { text: txt }; }
  }
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (ch) => {
    buf += ch;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      const id = m.id;
      try {
        if (m.method === 'initialize') {
          send({ jsonrpc: '2.0', id, result: { protocolVersion: (m.params && m.params.protocolVersion) || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'circuit-contract', version: VERSION } } });
        } else if (m.method === 'notifications/initialized') {
          // no response
        } else if (m.method === 'tools/list') {
          send({ jsonrpc: '2.0', id, result: { tools } });
        } else if (m.method === 'tools/call') {
          const { name, arguments: a } = m.params || {};
          const result = call(name, a);
          send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(result) }] } });
        } else if (m.method === 'ping') {
          send({ jsonrpc: '2.0', id, result: {} });
        } else if (id !== undefined) {
          send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + m.method } });
        }
      } catch (e) {
        if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32000, message: String(e && e.message || e) } });
      }
    }
  });
}

// ---------- argv ----------
function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--all') opts.all = true;
    else if (a === '--strict') opts.strict = true;
    else if (a === '--type') opts.type = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--reason') opts.reason = argv[++i];
    else if (a === '--session') opts.session = argv[++i];
    else if (a === '--timeout') opts.timeout = Number(argv[++i]);
    else opts._.push(a);
  }
  return opts;
}

async function main() {
  const argv = process.argv.slice(2);
  const opts = parseArgs(argv);
  const cmd = opts._.shift();
  try {
    if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') { help(); return 0; }
    if (cmd === 'mcp') { mcp(); return null; }
    if (cmd === 'guide') { guide(); return 0; }
    if (cmd === 'status') return cmdStatus(opts);
    if (cmd === 'list') return cmdList(opts);
    if (cmd === 'check') return cmdCheck(opts);
    if (cmd === 'drill') return cmdDrill(opts);
    if (cmd === 'report') return cmdReport(opts);
    if (cmd === 'explain') return cmdExplain(opts);
    if (cmd === 'color') return cmdColor(opts);
    if (cmd === 'annotations') return cmdAnnotations(opts);
    if (cmd === 'refresh') return cmdRefresh(opts);
    if (cmd === 'diffbase') return cmdDiffBase(opts);
    if (cmd === 'diff') return cmdDiff(opts);
    if (cmd === 'waive') return cmdWaive(opts);
    if (cmd === 'unwaive') return cmdUnwaive(opts);
    console.error(`未知命令: ${cmd}。用 "node cli/cc.mjs help" 查看用法。`);
    return 2;
  } catch (e) {
    console.error('错误: ' + (e && e.message || e));
    return 2;
  }
}

main().then((code) => { if (code !== null) process.exit(code); });
