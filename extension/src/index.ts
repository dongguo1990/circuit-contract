/**
 * CircuitContract 扩展入口
 *
 * W2 已实现「选 → 锁 → 查」闭环：
 *  1. 锁定选中对象：读选中集 → 选契约类型 → 填理由 → 存进扩展配置
 *  2. 契约列表：查看 / 调整强度 / 删除
 *  3. 检查契约：抽取当前工程 → 三键锚点解析 → 判定 → 报告 PASS/FAIL/未解析
 *
 * 仍未接入：Python 引擎（W3，经本地 HTTP）、空间类契约求值、面板数据联动。
 */

import type { AnnotationProposal, PartLite } from './annotations';
import { makeProposal } from './annotations';
import { evaluateExpression } from './expr';
import { allowed, denyReason, ROLES, ROLE_LABEL, type Role } from './perms';
import { DEFAULT_LLM_CONFIG, parseViaLLM, type LlmConfig } from './llm';
import { proposeViaLLM } from './llm-proposals';
import type { PanelPayload } from './panel-bridge';

const PANEL_ID = 'circuit-contract-panel';
// 注意：openIFrame 的路径按文件找，不接受 ?query（会报「引用的文件不存在」）。
// 用带版本号的文件名来破 webview 缓存：打包时把 iframe/index.html 复制成 iframe/panel-<版本>.html。
// 必须是函数：CC_VERSION 在本文件后面才声明，顶层立即求值会得到 undefined。
function panelHtmlPath(): string { return '/iframe/panel-' + CC_VERSION + '.html'; }
const STORAGE_PREFIX = 'cc:contract:';
const PROJECT_DIR_PREFIX = 'cc:projdir:';
const DOCK_ID = 'cc-dock';
const CC_VERSION = '0.31.1';

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------
type Fingerprint =
	| { kind: 'part'; device: string; value?: string; footprint?: string }
	| { kind: 'net'; endpoints: Array<[string, string]>; aliases?: string[] }
	| { kind: 'board' };


// ---------------------------------------------------------------------------
// 标签体系（与 engine/cc/registry.py 的 TYPE_META 保持一致）
// ---------------------------------------------------------------------------
const CONTRACT_META: Record<string, { family: string, domain: string, appliesTo: string }> = {
	identity: { family: 'F1', domain: 'electrical', appliesTo: 'sch' },
	presence: { family: 'F1', domain: 'electrical', appliesTo: 'sch' },
	module: { family: 'F1', domain: 'electrical', appliesTo: 'sch' },
	attested: { family: 'F1', domain: 'process', appliesTo: 'any' },
	topology: { family: 'F2', domain: 'electrical', appliesTo: 'net' },
	membership: { family: 'F2', domain: 'electrical', appliesTo: 'net' },
	'pin-assignment': { family: 'F2', domain: 'electrical', appliesTo: 'net' },
	interface: { family: 'F2', domain: 'electrical', appliesTo: 'net' },
	'diff-pair': { family: 'F2', domain: 'layout', appliesTo: 'pcb' },
	'length-budget': { family: 'F2', domain: 'layout', appliesTo: 'pcb' },
	'power-tree': { family: 'F3', domain: 'electrical', appliesTo: 'sch' },
	decoupling: { family: 'F3', domain: 'electrical', appliesTo: 'net' },
	sequencing: { family: 'F3', domain: 'electrical', appliesTo: 'sch' },
	placement: { family: 'F4', domain: 'layout', appliesTo: 'pcb' },
	envelope: { family: 'F4', domain: 'mechanical', appliesTo: 'bbox' },
	stackup: { family: 'F4', domain: 'manufacturing', appliesTo: 'pcb' },
	keepout: { family: 'F4', domain: 'layout', appliesTo: 'pcb' },
	'safety-spacing': { family: 'F4', domain: 'layout', appliesTo: 'pcb' },
	'geometry-budget': { family: 'F5', domain: 'mechanical', appliesTo: 'bbox' },
	bom: { family: 'F5', domain: 'manufacturing', appliesTo: 'bom' },
	'drc-baseline': { family: 'F5', domain: 'manufacturing', appliesTo: 'pcb' },
	'erc-baseline': { family: 'F5', domain: 'electrical', appliesTo: 'sch' },
	note: { family: 'F6', domain: 'process', appliesTo: 'any' },
	claim: { family: 'F6', domain: 'process', appliesTo: 'any' },
	relation: { family: 'F7', domain: 'electrical', appliesTo: 'sch' },
	'mounting-hole': { family: 'F4', domain: 'mechanical', appliesTo: 'pcb' },
	'trace-width': { family: 'F4', domain: 'layout', appliesTo: 'pcb' },
	'length-match': { family: 'F2', domain: 'layout', appliesTo: 'pcb' },
	impedance: { family: 'F4', domain: 'layout', appliesTo: 'pcb' },
};

/** 下一个可读契约 ID：LK-0001 起，按项目内单调递增。 */
function nextContractId(doc: { locks: { id?: string }[] }): string {
	let max = 0;
	for (const l of doc.locks || []) {
		const m = /^LK-(\d+)$/.exec(String(l.id || ''));
		if (m) max = Math.max(max, Number(m[1]));
	}
	return 'LK-' + String(max + 1).padStart(4, '0');
}

function typeMeta(type: string): { family: string, domain: string, appliesTo: string } {
	return CONTRACT_META[type] || { family: 'F?', domain: 'process', appliesTo: 'any' };
}

interface Lock {
	id: string
	type: string
	title?: string
	strength: 'hard' | 'soft' | 'advisory' | 'attested'
	anchor: {
		humanRef?: string
		stable?: { uniqueId?: string; primitiveId?: string }
		fingerprint: Fingerprint
	}
	expect: Record<string, any>
	provenance: { how: string; by?: string; at?: string; note?: string }
	/** 契约主体：一次操作/选中涉及的多个对象（单对象时 members 长度为 1）。 */
	subject?: { kind: 'part' | 'set' | 'net' | 'board'; members: SubjectMember[] }
}

interface SubjectMember {
	ref: string
	anchor: {
		humanRef?: string
		stable?: { uniqueId?: string; primitiveId?: string }
		fingerprint: Fingerprint
	}
	expect: Record<string, any>
}

interface HistoryEvent {
	at: string
	action: string
	lockId?: string
	by?: string
	note?: string
}

interface ContractDoc {
	schema: string
	project: { uuid: string; name: string }
	locks: Lock[]
	waivers: any[]
	updatedAt?: string
	history?: HistoryEvent[]
}

interface PartRec {
	designator: string
	uniqueId?: string
	primitiveId?: string
	device: string
	footprint?: string
	supplierId?: string
	manufacturerId?: string
	/** 参数值（元件 Value 属性，如 47nF / 10k） */
	value?: string
	/** 关键参数（容差、耐压、温度系数…） */
	params?: Record<string, string>
}

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// 面板通信：iframe 主动 postMessage，扩展用 event.source 回发真实契约
// ---------------------------------------------------------------------------
function panelPayload(doc: ContractDoc, project: string): PanelPayload {
	const ordered = [...doc.locks].sort((a, b) =>
		String(b.provenance?.at ?? '').localeCompare(String(a.provenance?.at ?? '')));
	const locks = ordered.map(l => ({
		id: l.id,
		type: l.type,
		title: l.title,
		strength: l.strength,
		target: subjectMembers(l).map(m => m.ref).filter(Boolean).join('+'),
		members: subjectMembers(l).length,
		note: (l.provenance.note || '').replace(/\s*\|\s*rebaseline@\S+/g, ''),
		how: l.provenance.how,
		at: fmtTime(l.provenance.at),
		...typeMeta(l.type),
	}));
	const counts = {
		total: locks.length,
		hard: locks.filter(l => l.strength === 'hard').length,
		soft: locks.filter(l => l.strength === 'soft').length,
		advisory: locks.filter(l => l.strength === 'advisory').length,
	};
	let lastAction: any = null;
	try {
		const raw = eda.sys_Storage.getExtensionUserConfig('cc:panel:last');
		lastAction = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
	}
	catch { lastAction = null; }

	return { project, generatedAt: fmtTime(nowIso()), version: CC_VERSION, locks, counts, lastAction };
}

/** 面板：一次取回契约数据 + 设置 + 选中数。 */
export async function getPanelState(): Promise<any> {
	const info = await projectInfo();
	const doc = await loadDocAsync(info.uuid, info.name);
	const payload = panelPayload(doc, info.name || info.uuid);

	let workDir = '';
	try { workDir = await projectFolder(); } catch { workDir = ''; }

	let mode = 'personal';
	try {
		const m = eda.sys_Storage.getExtensionUserConfig('cc:mode');
		if (m === 'collaboration') mode = 'collaboration';
	}
	catch { /* 默认个人模式 */ }

	let selection = 0;
	try {
		const sel = await eda.sch_SelectControl.getAllSelectedPrimitives();
		selection += (sel || []).length;
	}
	catch { /* 不在原理图 */ }
	try {
		const sel = await eda.pcb_SelectControl.getAllSelectedPrimitives();
		selection += (sel || []).length;
	}
	catch { /* 不在 PCB */ }

	const access = currentAccess();
	return {
		...payload,
		settings: {
			mode,
			workDir,
			version: CC_VERSION,
			role: access.role,
			roleLabel: ROLE_LABEL[access.role],
			roles: ROLES.map(r => ({ id: r, label: ROLE_LABEL[r] })),
			llm: loadLlmConfig(),
			impedance: loadImpedanceConfig(),
		},
		selection,
	};
}

/** 面板：把当前选中对象锁成契约。 */
export async function lockSelected(opts?: { type?: string; strength?: string; reason?: string; expr?: string }): Promise<{ ok: boolean, msg: string }> {
	try {
		const prep = await prepareSelection();
		if ('error' in prep) return { ok: false, msg: prep.error };

		const type = opts?.type || 'identity';
		const strength = (opts?.strength as any) || (type === 'note' ? 'advisory' : 'hard');

		const access = currentAccess();
		if (!allowed(access.role, 'create', access.mode, strength)) {
			return { ok: false, msg: denyReason(access.role, 'create', strength) };
		}
		const constrain = type === 'identity' ? inferConstrain(opts?.reason || '') : undefined;
		const extra = type === 'relation'
			? { expr: (opts?.expr || '').trim(), desc: opts?.reason || '' }
			: (constrain ? { constrain } : undefined);

		// 没填表达式时，先尝试从理由里解析（规则版）
		if (type === 'relation' && !extra?.expr) {
			const parsed = parseRelationText(opts?.reason || '');
			if (parsed.ok) extra!.expr = parsed.expr;
		}

		if (type === 'relation' && !extra?.expr) {
			return {
				ok: false,
				msg: '关联性契约需要表达式。可以直接在表达式框填写，或把理由写成“R4和R6的值应相等，且在30k-50k之间”后点「从理由解析」',
			};
		}

		await commitLocks(prep.parts, type, opts?.reason || '', prep.projectUuid, prep.projectName, strength, extra);

		return { ok: true, msg: `已锁定 ${prep.parts.map(p => p.designator).join('+')}（${type}/${strength}）` };
	}
	catch (e: any) {
		return { ok: false, msg: `锁定失败：${e?.message ?? e}` };
	}
}

/** 面板：修改单条契约的强度 / 理由 / 启用状态。 */
export async function updateLock(id: string, patch: { strength?: string; reason?: string; enabled?: boolean }): Promise<{ ok: boolean, msg: string }> {
	try {
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		const lock = doc.locks.find(l => l.id === id);
		if (!lock) return { ok: false, msg: `契约 ${id} 不存在` };

		const access = currentAccess();
		const nextStrength = patch.strength || lock.strength;
		if (!allowed(access.role, 'update', access.mode, nextStrength)) {
			return { ok: false, msg: denyReason(access.role, 'update', nextStrength) };
		}

		if (patch.strength) lock.strength = patch.strength as any;
		if (typeof patch.enabled === 'boolean') (lock as any).enabled = patch.enabled;
		if (typeof patch.reason === 'string') {
			lock.provenance = { ...lock.provenance, at: nowIso(), note: patch.reason };
		}
		appendHistory(doc, { action: 'updated', lockId: id, by: 'human', note: '面板编辑' });

		const ok = await saveDoc(doc);
		return { ok, msg: ok ? `已更新 ${id}` : '保存失败' };
	}
	catch (e: any) {
		return { ok: false, msg: `更新失败：${e?.message ?? e}` };
	}
}

/** 面板：删除单条契约。 */
/** 面板：单条契约详情（约定内容 vs 当前状态 + 溯源 + 历史）。 */
/** 面板：全部操作历史（倒序）。 */
export async function getHistory(): Promise<any> {
	try {
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		const events = [...(doc.history || [])].reverse();
		return { ok: true, events };
	}
	catch (e: any) {
		return { ok: false, msg: `读取历史失败：${e?.message ?? e}` };
	}
}

export async function getLockDetail(id: string): Promise<any> {
	try {
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		const lock = doc.locks.find(l => l.id === id);
		if (!lock) return { ok: false, msg: `契约 ${id} 不存在` };

		const snapshot = await readSnapshotAll();
		const parts = snapshot.parts;
		const members = subjectMembers(lock).map(m => {
			const kind = (m.anchor?.fingerprint as any)?.kind;
			let current: any = null;
			if (kind === 'board') {
				current = { kind: 'board', name: (m.anchor?.fingerprint as any)?.name || 'PCB' };
			}
			else if (kind === 'net') {
				const eps = snapshot.nets[m.ref];
				current = { kind: 'net', endpoints: eps ? eps.length : 0 };
			}
			else {
				const cur = parts.find(p => p.designator === m.ref);
				current = cur ? {
					uniqueId: cur.uniqueId,
					primitiveId: cur.primitiveId,
					device: cur.device,
					footprint: cur.footprint,
					supplierId: cur.supplierId,
					manufacturerId: cur.manufacturerId,
					value: cur.value,
					params: cur.params,
				} : null;
			}
			return {
				ref: m.ref,
				kind,
				expect: m.expect,
				anchor: { humanRef: m.anchor.humanRef, stable: m.anchor.stable, fingerprint: m.anchor.fingerprint },
				current,
			};
		});

		const history = (doc.history || []).filter(h => h.lockId === id);
		return {
			ok: true,
			lock: {
				id: lock.id,
				type: lock.type,
				title: lock.title,
				strength: lock.strength,
				enabled: (lock as any).enabled !== false,
				...typeMeta(lock.type),
				provenance: lock.provenance,
			},
			members,
			history,
		};
	}
	catch (e: any) {
		return { ok: false, msg: `读取详情失败：${e?.message ?? e}` };
	}
}

export async function deleteLock(id: string): Promise<{ ok: boolean, msg: string }> {
	try {
		const info = await projectInfo();
		const access = currentAccess();
		if (!allowed(access.role, 'delete', access.mode)) {
			return { ok: false, msg: denyReason(access.role, 'delete') };
		}

		const doc = await loadDocAsync(info.uuid, info.name);
		const before = doc.locks.length;
		doc.locks = doc.locks.filter(l => l.id !== id);
		if (doc.locks.length === before) return { ok: false, msg: `契约 ${id} 不存在` };

		appendHistory(doc, { action: 'deleted', lockId: id, by: 'human', note: '面板删除' });
		const ok = await saveDoc(doc);
		return { ok, msg: ok ? `已删除 ${id}，剩余 ${doc.locks.length} 条` : '保存失败' };
	}
	catch (e: any) {
		return { ok: false, msg: `删除失败：${e?.message ?? e}` };
	}
}

/** 面板：运行检查并返回结构化结果。 */
/** 读一次原理图 ERC（eda.sch_Drc.check 详细模式）；全工程范围，返回计数与规则分布。 */
async function readErcSummary(): Promise<{ total: number, errors: number, warns: number, rules: Record<string, number>, at: string } | null> {
	try {
		let list: any = null;
		try { list = await eda.sch_Drc.check(true, false, true); } catch { list = null; }
		if (!Array.isArray(list)) {
			// PCB 激活时 sch_Drc.check 会失败（返回非数组）→ 激活一个原理图页再试
			try {
				if (await ensureSchematicActive()) list = await eda.sch_Drc.check(true, false, true);
			}
			catch { /* 仍失败则返回 null */ }
		}
		if (!Array.isArray(list)) return null;
		let errors = 0, warns = 0;
		const rules: Record<string, number> = {};
		for (const v of list) {
			const ty = String(v && v.type || '');
			if (ty === 'warn') warns++; else errors++;
			const r = String(v && v.rule || '?');
			rules[r] = (rules[r] || 0) + 1;
		}
		return { total: list.length, errors, warns, rules, at: nowIso() };
	}
	catch { return null; }
}

/** 失败时的修复意见（按契约类型给出可操作的“改回什么”）。 */
function repairSuggestion(lock: Lock, detail: string): string {
	const exp: any = lock.expect || {};
	const ms: any[] = subjectMembers(lock) as any[];
	const m0: any = ms[0] || {};
	const ex = m0.expect || exp;
	const ref = ms.map(m => m.ref).filter(Boolean).join('+') || lock.anchor?.humanRef || '';
	const kv = (o: any, keys: string[]) => keys.filter(k => o[k] != null && o[k] !== '').map(k => `${k}=${o[k]}`).join('，');
	const pinsBrief = (p: any) => Object.entries(p || {}).slice(0, 4).map(([k, v]) => `${k}:${v}`).join('、');
	switch (lock.type) {
		case 'identity': return `把 ${ref} 恢复为约定：${kv(ex, ['device', 'footprint', 'supplierId', 'value'])}${ex.params && Object.keys(ex.params).length ? '，参数 ' + JSON.stringify(ex.params) : ''}；若是有意变更，请评审人「批准基线」更新。`;
		case 'presence': return `把 ${ref} 放回原理图（位号/唯一 ID 不变）；若已决定弃用，请删除该契约或审批基线。`;
		case 'relation': return `让表达式重新成立：${exp.expr || ''} —— 检查相关器件的值/参数是否被改，改回约定关系。`;
		case 'topology': return `恢复网络 ${ref} 的端点集合到约定（${((lock.anchor?.fingerprint as any)?.endpoints || []).length} 个端点），按原连接改回。`;
		case 'membership': return `恢复网络 ${ref} 的成员：${((exp.pins || []) as any[]).map(p => p.join('.')).slice(0, 4).join('、')}${((exp.pins || []) as any[]).length > 4 ? ' …' : ''}`;
		case 'decoupling': return `给 ${ref} 补回去耦电容，至少 ${exp.minCaps} 个（现在不够）。`;
		case 'pin-assignment': return `恢复 ${ref} 的引脚归属：${pinsBrief(exp.pins)}`;
		case 'interface': return `恢复 ${exp.connector || ref} 的引脚定义：${pinsBrief(exp.pins)}`;
		case 'power-tree': return `补齐电源轨：${(exp.rails || []).join('、')}（丢掉的轨要恢复）。`;
		case 'module': return `补齐模块成员：${(exp.members || []).join('、')}。`;
		case 'placement': return `把 ${ref} 移回 (${exp.x}, ${exp.y}) mm，旋转 ${exp.rotation ?? 0}°（容差 ${exp.tolMm ?? 0.5} mm）。`;
		case 'envelope': return `把板框恢复为 ${exp.width} × ${exp.height} mm。`;
		case 'mounting-hole': return `恢复安装孔 ${exp.count} 个、孔径 ${exp.minDiameter}–${exp.maxDiameter} mm，孔位回到约定（容差 ${exp.tolerance ?? 0.5} mm）。`;
		case 'trace-width': return `把铜层线宽恢复在 ${exp.min}–${exp.max} mm 范围内。`;
		case 'stackup': return `恢复叠层：${exp.layers ?? exp.copperLayers} 层铜，板厚 ${exp.thicknessMm} mm。`;
		case 'safety-spacing': return `修掉 DRC 报出的间距违规（看 DRC 明细定位），恢复 0 条违规。`;
		case 'length-match': return `调整 ${(exp.nets || []).join(' / ')} 走线，使长度差 ≤ ${exp.toleranceMm ?? 5} mm。`;
		case 'diff-pair': return `调整 ${(exp.members || []).join(' / ')} 走线，使偏斜 ≤ ${exp.maxSkewMil ?? 50} mil。`;
		case 'length-budget': return `把 ${ref} 走线缩短到 ≤ ${exp.maxMil} mil（或审批放宽预算）。`;
		case 'impedance': return `调整线宽/叠层，使估算阻抗回到 ${exp.ohm}Ω 附近（±${Math.round(Number(exp.tolerance ?? 0.15) * 100)}%）。`;
		case 'geometry-budget': return `降低超限项：过孔 ≤ ${exp.maxViaCount ?? '—'} 个，最长网络 ≤ ${exp.maxLengthMil ?? '—'} mil。`;
		case 'drc-baseline': return `修掉新增的 DRC 违规，使总数回到基线内（允许新增 ${exp.maxNewViolations ?? 0} 条）。`;
		case 'erc-baseline': return `修掉新增的 ERC 违规，使总数 ≤ 基线 ${exp.baselineCount} + 允许 ${exp.maxNewViolations ?? 0}。`;
		case 'keepout': return `恢复区域「${exp.region}」及其规则类型（${exp.ruleType}）。`;
		case 'bom': return `把 ${Object.keys(exp.supplierId || {})[0] || ref} 的供应商料号改回 ${Object.values(exp.supplierId || {})[0]}（或审批替代料）。`;
		case 'note': case 'attested': case 'claim': return '说明型契约：不参与自动判定，无修复语义。';
		default: return `按说明恢复被改动的项：${detail}`;
	}
}

function drillClone<T>(x: T): T { return JSON.parse(JSON.stringify(x)); }

/** 对快照做“改坏”一次（内存中的副本，不改真实工程）；返回被改动的描述，null 表示非判定型/无法构造。 */
function mutateForDrill(lock: Lock, s: any): string | null {
	const exp: any = lock.expect || {};
	const ms: any[] = subjectMembers(lock) as any[];
	const m0: any = ms[0] || {};
	const ex0 = m0.expect || exp;
	const ref = lock.anchor?.humanRef || (ms.map((x: any) => x.ref).filter(Boolean)[0] || '');
	const pickPart = (d: string) => s.parts.find((p: any) => p.designator === d);
	switch (lock.type) {
		case 'identity': {
			const p = pickPart(m0.ref || ref);
			if (!p) return null;
			const con = Array.isArray(ex0.constrain) ? ex0.constrain : null;
			if (con && con.includes('value')) { const before = p.value; p.value = '0.001pF'; return `${p.designator} 参数值 ${before} → ${p.value}`; }
			const beforeDev = p.device; p.device = String(ex0.device || p.device) + '-DRILL';
			return `${p.designator} 型号 ${beforeDev} → ${p.device}`;
		}
		case 'presence': { const i = s.parts.findIndex((p: any) => p.designator === ref); if (i < 0) return null; s.parts.splice(i, 1); return `删除 ${ref}`; }
		case 'relation': {
			const ds = [...String(exp.expr || '').matchAll(/\b[A-Z]+\d+\b/g)].map(m => m[0]);
			const target = ds[ds.length - 1] || ref;
			const p = pickPart(target); if (!p) return null;
			const before = p.value; p.value = '1pF'; return `把 ${target} 的值 ${before} → ${p.value}`;
		}
		case 'topology': case 'membership': { const net = ref; const a = s.nets[net]; if (!Array.isArray(a) || a.length < 2) return null; const removed = a.pop(); return `从网络 ${net} 移除端点 ${removed}`; }
		case 'decoupling': { const a = s.nets[ref]; if (!Array.isArray(a)) return null; const i = a.findIndex((e: string) => /^C\d+/i.test(e)); if (i < 0) return null; const rm = a.splice(i, 1)[0]; return `移除去耦电容端点 ${rm}`; }
		case 'pin-assignment': { const pins = exp.pins || {}; const pk = Object.keys(pins)[0]; if (!pk) return null; const ep = `${ref}.${pk}`; for (const k of Object.keys(s.nets)) { const a = s.nets[k]; const i = a.indexOf(ep); if (i >= 0) { a.splice(i, 1); return `断开 ${ep} 的 ${k} 连接`; } } return null; }
		case 'interface': { const conn = exp.connector || ref; const pins = exp.pins || {}; const pk = Object.keys(pins)[0]; if (!pk) return null; const ep = `${conn}.${pk}`; for (const k of Object.keys(s.nets)) { const a = s.nets[k]; const i = a.indexOf(ep); if (i >= 0) { a.splice(i, 1); return `断开 ${ep} 的 ${k} 连接`; } } return null; }
		case 'power-tree': { const rails = exp.rails || []; if (!rails.length) return null; const r = rails[0]; delete s.nets[r]; return `删除电源轨 ${r}`; }
		case 'module': { const m = (exp.members || [])[0]; if (!m) return null; const i = s.parts.findIndex((p: any) => p.designator === m); if (i >= 0) { s.parts.splice(i, 1); return `移除模块成员 ${m}`; } if (s.nets[m]) { delete s.nets[m]; return `移除模块成员网络 ${m}`; } return null; }
		case 'placement': { const pos = s.pcb?.positions?.[ref]; if (!pos) return null; const before = pos.x; pos.x = Number(pos.x) + 10; return `${ref} 位置 X ${before} → ${pos.x} mm`; }
		case 'envelope': { if (!s.pcb?.bbox) return null; const before = s.pcb.bbox.width; s.pcb.bbox.width = Number(before) + 10; return `板框宽 ${before} → ${s.pcb.bbox.width} mm`; }
		case 'mounting-hole': { const hs = s.pcb?.mountingHoles; if (!hs) return null; hs.count = Number(hs.count) - 1; if (Array.isArray(hs.holes)) hs.holes.pop(); if (Array.isArray(hs.diameters)) hs.diameters.pop(); return `删除 1 个安装孔（${hs.count + 1} → ${hs.count}）`; }
		case 'trace-width': { const tw = s.pcb?.traceWidth; if (!tw) return null; const before = tw.max; tw.max = Number(exp.max ?? tw.max) * 2; return `最大线宽 ${before} → ${tw.max} mm`; }
		case 'stackup': { const st = s.pcb?.stackup; if (!st) return null; const before = st.copperLayers; st.copperLayers = Number(before) + 2; return `铜层数 ${before} → ${st.copperLayers}`; }
		case 'safety-spacing': { if (!s.pcb?.drc) return null; s.pcb.drc.spacingViolations = ['DRILL: 两条走线间距 0.05mm < 0.2mm']; return '注入一条间距违规'; }
		case 'length-match': { const nets = exp.nets || []; if (nets.length < 2) return null; const L = s.pcb?.netLengths; if (!L) return null; L[nets[1]] = Number(L[nets[0]]) + (Number(exp.toleranceMm ?? 5) / 0.0254 + 500); return `把 ${nets[1]} 走线加长到超容差`; }
		case 'diff-pair': { const mm = exp.members || []; if (mm.length < 2) return null; const L = s.pcb?.netLengths; if (!L) return null; L[mm[1]] = Number(L[mm[0]]) + Number(exp.maxSkewMil ?? 50) + 200; return `把 ${mm[1]} 相对 ${mm[0]} 拉长`; }
		case 'length-budget': { const L = s.pcb?.netLengths; if (!L) return null; const key = (lock.anchor?.fingerprint as any)?.name || ref; if (L[key] == null) return null; L[key] = Number(exp.maxMil ?? L[key]) * 1.5; return `把 ${key} 走线加长到 ${Math.round(L[key])} mil`; }
		case 'impedance': {
			const inets: string[] = Array.isArray(exp.nets) ? exp.nets : [];
			if (inets.length) {
				if (!s.pcb) return null;
				const v = Math.round(Number(exp.ohm || 50) * 2 * 10) / 10;
				s.pcb.__impOverride = { ...(s.pcb.__impOverride || {}), [inets[0]]: v };
				return `把 ${inets[0]} 的阻抗改到 ${v} Ω（DRILL 注入）`;
			}
			if (!s.pcb?.impedance) return null; s.pcb.impedance.ohm = Number(exp.ohm || s.pcb.impedance.ohm) * 2; return `估算阻抗 ${exp.ohm} → ${s.pcb.impedance.ohm} Ω`;
		}
		case 'geometry-budget': { if (!s.pcb) return null; if (exp.maxViaCount != null) { s.pcb.counts.vias = Number(exp.maxViaCount) + 1; return `过孔数 → ${s.pcb.counts.vias}`; } if (exp.maxLengthMil != null) { const k = Object.keys(s.pcb.netLengths || {})[0]; s.pcb.netLengths[k] = Number(exp.maxLengthMil) * 1.5; return `把 ${k} 长度超预算`; } return null; }
		case 'drc-baseline': { if (!s.pcb?.drc) return null; s.pcb.drc.totalCount = Number(exp.maxNewViolations ?? 0) + 1; return `DRC 违规数 → ${s.pcb.drc.totalCount}`; }
		case 'keepout': { const want = String(exp.region || exp.regionName || '').trim(); if (!s.pcb?.regions || !want) return null; const before = s.pcb.regions.length; s.pcb.regions = s.pcb.regions.filter((r: any) => r.name !== want && r.id !== want); if (s.pcb.regions.length === before) return null; return `删除区域 ${want}`; }
		case 'bom': { const map = exp.supplierId && typeof exp.supplierId === 'object' ? exp.supplierId : null; if (!map) return null; const k = Object.keys(map)[0]; const p = pickPart(k); if (!p) return null; const before = p.supplierId; p.supplierId = 'C-DRILL'; return `${k} 供应商料号 ${before} → ${p.supplierId}`; }
		case 'erc-baseline': { if (!s.erc) return null; const base = Number(exp.baselineCount ?? s.erc.total); const allow = Number(exp.maxNewViolations ?? 0); s.erc.total = base + allow + 1; return `ERC 违规总数 → ${s.erc.total}`; }
		default: return null;
	}
}

/** 演练：对每条契约在内存快照上“改坏一次” → 应 FAIL → 给修复意见 → 恢复原快照 → 应 PASS。不改真实工程。 */
export async function runDrill(): Promise<any> {
	try {
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		const snap: any = await readSnapshotAll();
		if (doc.locks.some(l => ['envelope', 'mounting-hole', 'trace-width', 'length-budget', 'stackup', 'safety-spacing', 'length-match', 'impedance', 'diff-pair', 'geometry-budget', 'drc-baseline', 'placement', 'keepout'].includes(l.type)))
			snap.pcb = await readPcbGeometryAndReturn({ drc: doc.locks.some(l => l.type === 'safety-spacing' || l.type === 'drc-baseline') });
		if (doc.locks.some(l => l.type === 'erc-baseline')) snap.erc = await readErcSummary();

		const origRows = await evalRows(doc, snap);
		const byId: Record<string, EvalRow> = {};
		for (const r of origRows) byId[r.lockId] = r;

		const rows: any[] = [];
		let breakable = 0, detected = 0, notApplicable = 0, passedAfter = 0;
		for (const lock of doc.locks) {
			const o = byId[lock.id] || { status: 'SKIP', detail: '' } as any;
			const base = { id: lock.id, type: lock.type, target: o.target || '', strength: lock.strength, before: o.status };
			if (['note', 'attested', 'claim'].includes(lock.type)) {
				notApplicable++;
				rows.push({ ...base, breakable: false, broken: 'N/A', detail: '说明型（不参与自动判定）', suggestion: '—', after: o.status, mutation: '' });
				continue;
			}
			breakable++;
			const broken = drillClone(snap);
			const desc = mutateForDrill(lock, broken);
			if (!desc) { rows.push({ ...base, breakable: true, broken: 'NO-MUTATION', detail: '未能构造改坏', suggestion: '', after: o.status, mutation: '' }); continue; }
			const bRows = await evalRows({ ...doc, locks: [lock] } as any, broken);
			const b = bRows[0] || { status: 'SKIP', detail: '' } as any;
			const isDetected = b.status === 'FAIL' || b.status === 'WARN';
			if (isDetected) detected++;
			const suggestion = isDetected ? repairSuggestion(lock, b.detail) : '';
			const aRows = await evalRows({ ...doc, locks: [lock] } as any, drillClone(snap));
			const a = aRows[0] || { status: 'SKIP' } as any;
			if (a.status === 'PASS') passedAfter++;
			rows.push({ ...base, breakable: true, broken: b.status, detail: b.detail || '', suggestion, after: a.status, mutation: desc });
		}
		return { ok: true, at: fmtTime(nowIso()), summary: { total: doc.locks.length, breakable, detected, notApplicable, passedAfter }, rows };
	}
	catch (e: any) { return { ok: false, msg: String(e?.message ?? e), rows: [] }; }
}

/** 给 WARN 行套上豁免（仅 WARN 可豁免；需理由、审批人、时间）。 */
function applyWaivers(rows: EvalRow[], doc: ContractDoc): EvalRow[] {
	const ws: any[] = (doc as any).waivers || [];
	if (!ws.length) return rows;
	return rows.map(r => {
		if (r.status !== 'WARN') return r;
		const w = ws.find((x: any) => x && x.lockId === r.lockId);
		if (!w) return r;
		return { ...r, waived: { reason: String(w.reason || ''), by: w.by, at: w.at }, detail: `${r.detail} · 已豁免：${w.reason}` };
	});
}

/** 豁免一条 WARN 契约（必须写理由；需审批权限：reviewer / owner）。 */
export async function waiveLock(id: string, reason: string): Promise<{ ok: boolean, msg: string }> {
	try {
		const access = currentAccess();
		if (!allowed(access.role, 'approve', access.mode)) return { ok: false, msg: denyReason(access.role, 'approve') };
		const why = String(reason || '').trim();
		if (!why) return { ok: false, msg: '豁免必须填写理由' };
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		const lock = doc.locks.find(l => l.id === id);
		if (!lock) return { ok: false, msg: `契约 ${id} 不存在` };
		const others = ((doc as any).waivers || []).filter((w: any) => w && w.lockId !== id);
		others.push({ lockId: id, reason: why, by: access.role, at: nowIso() });
		(doc as any).waivers = others;
		appendHistory(doc, { action: 'waived', lockId: id, by: access.role, note: why });
		const ok = await saveDoc(doc);
		return { ok, msg: ok ? `已豁免 ${id}（理由：${why}）` : '保存失败' };
	}
	catch (e: any) { return { ok: false, msg: `豁免失败：${e?.message ?? e}` }; }
}

/** 撤销某条契约的豁免。 */
export async function revokeWaiver(id: string): Promise<{ ok: boolean, msg: string }> {
	try {
		const access = currentAccess();
		if (!allowed(access.role, 'approve', access.mode)) return { ok: false, msg: denyReason(access.role, 'approve') };
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		const before = ((doc as any).waivers || []).length;
		(doc as any).waivers = ((doc as any).waivers || []).filter((w: any) => w && w.lockId !== id);
		if (((doc as any).waivers || []).length === before) return { ok: false, msg: `契约 ${id} 没有豁免` };
		appendHistory(doc, { action: 'unwaived', lockId: id, by: access.role, note: '撤销豁免' });
		const ok = await saveDoc(doc);
		return { ok, msg: ok ? `已撤销 ${id} 的豁免` : '保存失败' };
	}
	catch (e: any) { return { ok: false, msg: `撤销失败：${e?.message ?? e}` }; }
}

const SNAPBASE_KEY = 'cc:snapbase:';

/** 语义 diff 的“基线快照”：把当前的器件/网络/PCB 关键指标 c存一份（给之后的 diff 用）。 */
export async function setSnapshotBaseline(): Promise<{ ok: boolean, msg: string, at?: string, parts?: number, nets?: number }> {
	try {
		const info = await projectInfo();
		const snap: any = await readSnapshotAll();
		let pcb: any = null;
		try { pcb = await readPcbGeometryAndReturn({ drc: false }); } catch { pcb = null; }
		const compact = {
			at: nowIso(), uuid: info.uuid,
			parts: snap.parts.map(p => ({ designator: p.designator, device: p.device || '', footprint: p.footprint || '', supplierId: p.supplierId || '', manufacturerId: p.manufacturerId || '', value: p.value || '', params: p.params || {} })),
			nets: snap.nets,
			pcb: pcb ? {
				bbox: pcb.bbox, traceWidth: pcb.traceWidth, stackup: pcb.stackup ? { copperLayers: pcb.stackup.copperLayers, layerCount: pcb.stackup.layerCount, totalThickness: pcb.stackup.totalThickness } : null,
				counts: pcb.counts, impedance: pcb.impedance ? { ohm: pcb.impedance.ohm } : null, mountingHoles: pcb.mountingHoles ? { count: pcb.mountingHoles.count } : null,
				regions: pcb.regions ? pcb.regions.length : 0,
			} : null,
		};
		await eda.sys_Storage.setExtensionUserConfig(SNAPBASE_KEY + info.uuid, compact);
		return { ok: true, msg: `已把当前快照存为语义 diff 基线（${compact.parts.length} 器件 / ${Object.keys(compact.nets).length} 网络）`, at: compact.at, parts: compact.parts.length, nets: Object.keys(compact.nets).length };
	}
	catch (e: any) { return { ok: false, msg: `保存基线失败：${e?.message ?? e}` }; }
}

function _setDiff(a: string[], b: string[]): { added: string[], removed: string[] } {
	const B = new Set(b), A = new Set(a);
	return { added: b.filter(x => !A.has(x)), removed: a.filter(x => !B.has(x)) };
}

/** 语义 diff：当前快照 vs 上一次「设为基线」的快照（器件/网络/PCB 指标）。 */
export async function diffSnapshot(): Promise<any> {
	try {
		const info = await projectInfo();
		let base: any = null;
		try { base = eda.sys_Storage.getExtensionUserConfig(SNAPBASE_KEY + info.uuid); } catch { base = null; }
		if (!base || !base.parts) return { ok: false, msg: '还没有基线快照：先在面板「审阅」里点「设为 diff 基线」' };
		const snap: any = await readSnapshotAll();
		let pcb: any = null;
		try { pcb = await readPcbGeometryAndReturn({ drc: false }); } catch { pcb = null; }

		// ---- parts ----
		const baseParts: Record<string, any> = {}; for (const p of base.parts) baseParts[p.designator] = p;
		const curParts: Record<string, any> = {}; for (const p of snap.parts) curParts[p.designator] = p;
		const added = Object.keys(curParts).filter(d => !baseParts[d]);
		const removed = Object.keys(baseParts).filter(d => !curParts[d]);
		const changed: any[] = [];
		for (const d of Object.keys(curParts)) {
			const a = baseParts[d]; if (!a) continue; const b = curParts[d];
			const fields: any = {};
			for (const k of ['device', 'footprint', 'supplierId', 'manufacturerId', 'value']) {
				if (String(a[k] || '') !== String(b[k] || '')) fields[k] = { from: a[k] || '', to: b[k] || '' };
			}
			if (JSON.stringify(a.params || {}) !== JSON.stringify(b.params || {})) fields.params = { from: a.params || {}, to: b.params || {} };
			if (Object.keys(fields).length) changed.push({ ref: d, fields });
		}

		// ---- nets ----
		const baseNets: Record<string, string[]> = base.nets || {};
		const curNets: Record<string, string[]> = snap.nets || {};
		const netAdded: string[] = [], netRemoved: string[] = [], netChanged: any[] = [];
		for (const n of Object.keys(curNets)) {
			if (!baseNets[n]) { netAdded.push(n); continue; }
			const { added: ea, removed: er } = _setDiff(baseNets[n], curNets[n]);
			if (ea.length || er.length) netChanged.push({ net: n, addedEndpoints: ea, removedEndpoints: er });
		}
		for (const n of Object.keys(baseNets)) if (!curNets[n]) netRemoved.push(n);

		const isPower = (n: string) => /VCC|VDD|3V3|1V8|5V0|VBUS|VIN/i.test(n);
		const power = { added: netAdded.filter(isPower), removed: netRemoved.filter(isPower), changed: netChanged.filter(x => isPower(x.net)).map(x => x.net) };

		// ---- pcb metrics ----
		const pcbChanges: any[] = [];
		if (base.pcb && pcb) {
			const cmp = (label: string, a: any, b: any) => { if (a !== b) pcbChanges.push({ metric: label, from: a, to: b }); };
			cmp('bbox.width', base.pcb.bbox?.width, pcb.bbox?.width);
			cmp('bbox.height', base.pcb.bbox?.height, pcb.bbox?.height);
			cmp('stackup.copperLayers', base.pcb.stackup?.copperLayers, pcb.stackup?.copperLayers);
			cmp('stackup.totalThickness', base.pcb.stackup?.totalThickness, pcb.stackup?.totalThickness);
			cmp('traceWidth.min', base.pcb.traceWidth?.min, pcb.traceWidth?.min);
			cmp('traceWidth.max', base.pcb.traceWidth?.max, pcb.traceWidth?.max);
			cmp('counts.vias', base.pcb.counts?.vias, pcb.counts?.vias);
			cmp('counts.lines', base.pcb.counts?.lines, pcb.counts?.lines);
			cmp('counts.components', base.pcb.counts?.components, pcb.counts?.components);
			cmp('mountingHoles.count', base.pcb.mountingHoles?.count, pcb.mountingHoles?.count);
			cmp('impedance.ohm', base.pcb.impedance?.ohm, pcb.impedance?.ohm);
			cmp('regions', base.pcb.regions, pcb.regions ? pcb.regions.length : null);
		}

		// ---- role counts ----
		const roleCounts = (parts: any[]) => {
			const out: Record<string, number> = {};
			for (const p of parts) { const m = /^([A-Za-z]+)/.exec(p.designator || ''); const k = m ? m[1].toUpperCase() : '?'; out[k] = (out[k] || 0) + 1; }
			return out;
		};
		const rb = roleCounts(base.parts), rc = roleCounts(snap.parts);
		const rolesChanged: any[] = [];
		for (const k of new Set([...Object.keys(rb), ...Object.keys(rc)])) if ((rb[k] || 0) !== (rc[k] || 0)) rolesChanged.push({ role: k, from: rb[k] || 0, to: rc[k] || 0 });

		const total = added.length + removed.length + changed.length + netAdded.length + netRemoved.length + netChanged.length + pcbChanges.length;
		return { ok: true, at: fmtTime(nowIso()), baseAt: base.at || '', identical: total === 0, summary: { partsAdded: added.length, partsRemoved: removed.length, partsChanged: changed.length, netsAdded: netAdded.length, netsRemoved: netRemoved.length, netsChanged: netChanged.length, pcbMetricsChanged: pcbChanges.length, rolesChanged: rolesChanged.length },
			parts: { added, removed, changed }, nets: { added: netAdded, removed: netRemoved, changed: netChanged }, power, pcbChanges, rolesChanged };
	}
	catch (e: any) { return { ok: false, msg: `diff 失败：${e?.message ?? e}` }; }
}

/** G4：自然语言 → 契约提案（LLM 提议，白名单校验，人工确认；默认 advisory）。 */
export async function llmPropose(text: string): Promise<{ ok: boolean, msg?: string, proposals?: any[], notes?: string[] }> {
	try {
		const cfg = loadLlmConfig();
		if (!cfg || !cfg.enabled) return { ok: false, msg: 'LLM 未启用：设置页开启 LLM 并填端点/模型后重试' };
		if (!cfg.endpoint) return { ok: false, msg: 'LLM 端点未配置' };
		const snap: any = await readSnapshotAll();
		const parts = (snap.parts || []).map((p: any) => ({ designator: p.designator, device: p.device || '', footprint: p.footprint || '', value: p.value || '', supplierId: p.supplierId || '', manufacturerId: p.manufacturerId || '', params: p.params || {} }));
		const r: any = await proposeViaLLM(String(text || ''), parts, cfg);
		if (!r.ok) return { ok: false, msg: (r.notes || []).join('；') || 'LLM 提案失败', notes: r.notes };
		return { ok: true, proposals: r.proposals || [], notes: r.notes || [], msg: (r.notes || []).join('；') };
	}
	catch (e: any) { return { ok: false, msg: `LLM 提案失败：${e?.message ?? e}` }; }
}

/** 把 LLM 提案（人工勾选后的列表）写成 advisory 契约。 */
export async function applyLlmProposals(list: any[]): Promise<{ ok: boolean, msg: string, added?: number }> {
	try {
		const access = currentAccess();
		if (!allowed(access.role, 'create', access.mode, 'advisory')) return { ok: false, msg: denyReason(access.role, 'create', 'advisory') };
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		let n = 0;
		for (const q of (list || [])) {
			if (!q || !q.type || !q.designator) continue;
			const id = nextContractId(doc);
			const exp = q.expect || {};
			const anchor: any = { humanRef: q.designator, fingerprint: { kind: 'part', device: exp.device || '', ...(exp.footprint ? { footprint: exp.footprint } : {}) } };
			const lock: Lock = {
				id, type: q.type, title: `${q.designator} · LLM 提案`, strength: 'advisory',
				anchor, expect: exp,
				provenance: { how: 'nl', by: 'user', at: nowIso(), note: `${q.reason || 'LLM 提案'}（LLM 提议，人工确认）` } as any,
			};
			(lock as any).subject = { kind: 'part', members: [{ ref: q.designator, anchor, expect: exp }] };
			doc.locks.push(lock);
			appendHistory(doc, { action: 'created', lockId: id, by: access.role, note: `LLM 提案：${(q.reason || '').slice(0, 60)}` });
			n++;
		}
		if (!n) return { ok: false, msg: '没有可写入的提案' };
		const ok = await saveDoc(doc);
		return { ok, msg: ok ? `已写入 ${n} 条 advisory 契约（LLM 提案，已人工确认）` : '保存失败', added: n };
	}
	catch (e: any) { return { ok: false, msg: `写入失败：${e?.message ?? e}` }; }
}

export async function runCheck(): Promise<{ ok: boolean, at: string, rows: EvalRow[], summary: Record<string, number>, msg?: string }> {
	try {
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		if (!doc.locks.length) return { ok: false, at: fmtTime(nowIso()), rows: [], summary: {}, msg: '没有契约可检查' };

		const snapshot: any = await readSnapshotAll();
		if (doc.locks.some(l => ['envelope', 'mounting-hole', 'trace-width', 'length-budget', 'stackup', 'safety-spacing', 'length-match', 'impedance', 'diff-pair', 'geometry-budget', 'drc-baseline', 'keepout'].includes(l.type))) {
			snapshot.pcb = await readPcbGeometryAndReturn({ drc: doc.locks.some(l => l.type === 'safety-spacing' || l.type === 'drc-baseline') });
		}
		if (doc.locks.some(l => l.type === 'erc-baseline')) snapshot.erc = await readErcSummary();
		const rows0 = await evalRows(doc, snapshot);
		const rowsMapped = rows0.map(r => (r.status === 'FAIL' || r.status === 'WARN')
			? { ...r, suggestion: repairSuggestion(doc.locks.find(l => l.id === r.lockId) as Lock, r.detail) }
			: r);
		const rows = applyWaivers(rowsMapped, doc);
		const summary = {
			PASS: rows.filter(r => r.status === 'PASS').length,
			WARN: rows.filter(r => r.status === 'WARN' && !r.waived).length,
			WAIVED: rows.filter(r => r.waived).length,
			FAIL: rows.filter(r => r.status === 'FAIL').length,
			UNRESOLVED: rows.filter(r => r.status === 'UNRESOLVED').length,
			SKIP: rows.filter(r => r.status === 'SKIP').length,
		};
		return { ok: true, at: fmtTime(nowIso()), rows, summary };
	}
	catch (e: any) {
		return { ok: false, at: fmtTime(nowIso()), rows: [], summary: {}, msg: String(e?.message ?? e) };
	}
}

/** 把最近一次检查（重新跑一遍）写成 Markdown 报告，落到 .cc/check-report.md。 */
export async function exportCheckReport(): Promise<{ ok: boolean, msg: string, path?: string, markdown?: string }> {
	try {
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		const r = await runCheck();
		if (!r.ok) return { ok: false, msg: r.msg || '检查失败' };
		const cell = (s: any) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
		const md: string[] = [];
		md.push('# CircuitContract 检查报告', '');
		md.push(`- 工程：${info.name || info.uuid}`);
		md.push(`- 时间：${r.at}`);
		md.push(`- CircuitContract 版本：${CC_VERSION}`);
		md.push(`- 契约数：${doc.locks.length}`);
		md.push('');
		md.push('## 汇总', '', '| PASS | WARN | FAIL | 未解析 | SKIP |', '|---|---|---|---|---|');
		md.push(`| ${r.summary.PASS ?? 0} | ${r.summary.WARN ?? 0} | ${r.summary.FAIL ?? 0} | ${r.summary.UNRESOLVED ?? 0} | ${r.summary.SKIP ?? 0} |`, '');
		md.push('## 逐条结果', '', '| 状态 | 契约 | 类型 | 对象 | 说明 |', '|---|---|---|---|---|');
		for (const row of r.rows) md.push(`| ${row.status} | ${row.lockId} | ${row.type} | ${cell(row.target)} | ${cell(row.detail)} |`);
		md.push('', '## 契约清单', '', '| ID | 类型 | 强度 | 对象 | 理由 | 来源 |', '|---|---|---|---|---|---|');
		for (const l of doc.locks) {
			const target = subjectMembers(l).map(m => m.ref).filter(Boolean).join('+') || l.anchor?.humanRef || '';
			md.push(`| ${l.id} | ${l.type} | ${l.strength} | ${cell(target)} | ${cell(l.provenance?.note || '')} | ${cell(l.provenance?.how || '')} |`);
		}
		const mdText = md.join('\n') + '\n';

		let path = '';
		try {
			const dir = await projectFolder();
			if (dir) {
				try { await eda.sys_FileSystem.createDirectoryInFileSystem(`${dir}.cc/`); } catch { /* 已存在 */ }
				const ok = await eda.sys_FileSystem.saveFileToFileSystem(`${dir}.cc/`, new Blob([mdText], { type: 'text/markdown' }), 'check-report.md');
				if (ok) path = `${dir}.cc/check-report.md`;
			}
		}
		catch { path = ''; }
		if (!path) return { ok: true, msg: '检查报告已生成（未设置工程目录，未写入文件）', markdown: mdText };
		return { ok: true, msg: `检查报告已写入 ${path}`, path, markdown: mdText };
	}
	catch (e: any) {
		return { ok: false, msg: `导出报告失败：${e?.message ?? e}` };
	}
}

/** 面板：设置工作模式（personal / collaboration）。 */
export async function setWorkMode(mode: string): Promise<{ ok: boolean, msg: string }> {
	const m = mode === 'collaboration' ? 'collaboration' : 'personal';
	try {
		await eda.sys_Storage.setExtensionUserConfig('cc:mode', m);
		return { ok: true, msg: m === 'personal' ? '已切换为个人模式' : '已切换为协作模式' };
	}
	catch (e: any) {
		return { ok: false, msg: `切换失败：${e?.message ?? e}` };
	}
}

/** 直连模式下面板直接调用：返回当前工程的可渲染数据。 */
export async function getPanelPayload(): Promise<PanelPayload> {
	const info = await projectInfo();
	const doc = await loadDocAsync(info.uuid, info.name);
	return panelPayload(doc, info.name || info.uuid);
}

async function replyPanel(source: any): Promise<void> {
	try {
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		source?.postMessage?.({ __cc: 1, type: 'data', payload: panelPayload(doc, info.name || info.uuid) }, '*');
	}
	catch (e: any) {
		source?.postMessage?.({
			__cc: 1, type: 'data',
			payload: { project: '', generatedAt: '', locks: [], counts: { total: 0, hard: 0, soft: 0, advisory: 0 }, error: String(e?.message ?? e) },
		}, '*');
	}
}

function setupPanelBridge(): void {
	const g = globalThis as any;
	if (g.__ccBridgeReady) return;
	g.__ccBridgeReady = true;
	try {
		g.addEventListener?.('message', (ev: any) => {
			void handlePanelMessage(ev);
		});
	}
	catch { /* 非浏览器环境忽略 */ }
}

export function activate(status?: string, arg?: string): void {
	setupPanelBridge();
	// eslint-disable-next-line no-console
	console.log('[circuit-contract] activated', status, arg);
}

export function about(): void {
	eda.sys_Dialog.showInformationMessage(
		'CircuitContract 0.2.0\n把设计意图变成可执行契约：改版后判定"有没有改坏、坏在哪"。',
		'关于 CircuitContract',
	);
}

/** 读取记住的停靠面板宽度（默认 380）。 */
function dockWidth(): number {
	try {
		const v = eda.sys_Storage.getExtensionUserConfig('cc:dock:width');
		const n = typeof v === 'number' ? v : Number(v);
		if (Number.isFinite(n) && n >= 300 && n <= 900) return Math.round(n);
	}
	catch { /* 默认值 */ }
	return 380;
}

/** 调整停靠面板宽度（面板左缘拖拽时调用），并记住该宽度。 */
export async function resizeDockPanel(width: number): Promise<boolean> {
	try {
		const w = Math.max(300, Math.min(900, Math.round(Number(width) || 380)));
		let vw = 1600, vh = 900;
		try {
			const vp: any = eda.sys_Window.getViewportSize();
			vw = vp?.width ?? vp?.w ?? vw;
			vh = vp?.height ?? vp?.h ?? vh;
		}
		catch { /* 默认值 */ }

		const ok = await eda.sys_IFrame.modifyIFrame(DOCK_ID, {
			width: w,
			height: Math.max(600, Math.round(vh) - 110),
			x: Math.max(0, vw - w - 8),
			y: 56,
		});
		if (ok) {
			void eda.sys_Storage.setExtensionUserConfig('cc:dock:width', w).catch(() => undefined);
		}
		return !!ok;
	}
	catch { return false; }
}

export async function openDockPanel(): Promise<void> {
	try {
		// 注意：getViewportSize() 是同步返回对象（不是 Promise），不能 .catch
		let vw = 1600;
		let vh = 900;
		try {
			const vp: any = eda.sys_Window.getViewportSize();
			vw = vp?.width ?? vp?.w ?? vw;
			vh = vp?.height ?? vp?.h ?? vh;
		}
		catch { /* 用默认值 */ }

		const w = dockWidth();
		const h = Math.max(600, Math.round(vh) - 110);
		const x = Math.max(0, vw - w - 8);
		// 同 id 的旧窗口可能还挂着上一版 HTML：先关掉再开，保证加载的是当前版本
		try { await eda.sys_IFrame.closeIFrame(DOCK_ID); } catch { /* 没开过就算了 */ }
		await new Promise(r => setTimeout(r, 120));

		const ok = await eda.sys_IFrame.openIFrame(panelHtmlPath(), w, h, DOCK_ID, {
			title: '契约 · 停靠',
			grayscaleMask: false,
			minimizeButton: true,
			maximizeButton: false,
			x,
			y: 56,
		});
		if (!ok) eda.sys_ToastMessage.showMessage('停靠面板打开失败', 'error');
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`打开停靠面板失败：${err?.message ?? err}`, 'error');
	}
}

export async function openPanel(): Promise<void> {
	const ok = await eda.sys_IFrame.openIFrame(panelHtmlPath(), 820, 560, PANEL_ID, {
		title: 'CircuitContract · 电路契约',
		minimizeButton: true,
		maximizeButton: true,
		grayscaleMask: false,
	});
	if (!ok)
		eda.sys_ToastMessage.showMessage('面板打开失败：请确认扩展已正确安装', 'error');
}

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------
function fmtTime(iso?: string): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (isNaN(d.getTime())) return iso;
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function nowIso(): string {
	return new Date().toISOString();
}

function norm(s: any): string {
	return String(s ?? '').trim().toLowerCase();
}

async function projectInfo(): Promise<{ uuid: string; name: string; linkName: string }> {
	const p = await eda.dmt_Project.getCurrentProjectInfo();
	return { uuid: p?.uuid ?? 'unknown', name: p?.friendlyName ?? '', linkName: (p as any)?.name ?? '' };
}

function storageKey(uuid: string): string {
	return STORAGE_PREFIX + uuid;
}

function parseMaybeString(v: any): any {
	if (typeof v === 'string') {
		try { return JSON.parse(v); }
		catch { return undefined; }
	}
	return v;
}

function isContractDoc(v: any): v is ContractDoc {
	return !!v && typeof v === 'object' && Array.isArray(v.locks);
}

function emptyDoc(uuid: string, name: string): ContractDoc {
	return { schema: 'circuit-contract/contract@0.3', project: { uuid, name }, locks: [], waivers: [] };
}

/** 列出所有以 cc:contract: 开头的扩展配置（形状兼容对象/数组两种返回）。 */
function listContractConfigs(): Array<[string, any]> {
	try {
		const all: any = eda.sys_Storage.getExtensionAllUserConfigs();
		if (!all) return [];
		if (Array.isArray(all))
			return all.map((x: any) => [String(x?.key ?? x?.name ?? ''), x?.value ?? x] as [string, any]);
		return Object.entries(all) as Array<[string, any]>;
	}
	catch {
		return [];
	}
}

function loadDoc(uuid: string, name: string): ContractDoc {
	const exact = parseMaybeString(eda.sys_Storage.getExtensionUserConfig(storageKey(uuid)));
	if (isContractDoc(exact)) return exact;

	// 升级/重装后精确 key 可能读不到：按 uuid 或工程名在全部契约配置里回找
	for (const [key, value] of listContractConfigs()) {
		if (!key.startsWith(STORAGE_PREFIX)) continue;
		const doc = parseMaybeString(value);
		if (!isContractDoc(doc)) continue;
		if (doc.project?.uuid === uuid || (name && doc.project?.name === name))
			return doc;
	}

	return emptyDoc(uuid, name);
}

// ---------------------------------------------------------------------------
// 持久化：扩展配置（快，但重装/升级可能读不到） + 文档目录镜像（durable）
//   Documents/LCEDA-Pro/circuit-contract/contract-<uuid>.json
// ---------------------------------------------------------------------------
async function mirrorDir(): Promise<string> {
	try {
		// 注意：getDocumentsPath() 返回 Promise<string>，必须 await
		const docs = await eda.sys_FileSystem.getDocumentsPath();
		if (!docs) return '';
		return `${String(docs).replace(/\\/g, '/')}/LCEDA-Pro/circuit-contract/`;
	}
	catch {
		return '';
	}
}

async function saveMirror(doc: ContractDoc): Promise<boolean> {
	const dir = await mirrorDir();
	if (!dir) return false;
	try {
		await eda.sys_FileSystem.createDirectoryInFileSystem(dir);
		const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
		return await eda.sys_FileSystem.saveFileToFileSystem(dir, blob, `contract-${doc.project.uuid}.json`);
	}
	catch {
		return false;
	}
}

async function loadMirror(uuid: string, name: string): Promise<ContractDoc | null> {
	const dir = await mirrorDir();
	if (!dir) return null;
	try {
		const file = await eda.sys_FileSystem.readFileFromFileSystem(`${dir}contract-${uuid}.json`);
		if (!file) return null;
		const doc = JSON.parse(await file.text());
		if (!isContractDoc(doc)) return null;
		doc.project = { uuid, name: name || doc.project?.name || '' };
		return doc;
	}
	catch {
		return null;
	}
}

function normDir(p: string): string {
	return String(p).replace(/\\/g, '/').replace(/\/+$/, '') + '/';
}

/** 用户手动指定的工程目录（按工程 uuid 记住）。 */
async function storedProjectFolder(uuid: string): Promise<string> {
	try {
		const v = eda.sys_Storage.getExtensionUserConfig(PROJECT_DIR_PREFIX + uuid);
		if (typeof v !== 'string' || !v) return '';
		if (await eda.sys_FileSystem.existsPathInFileSystem(v)) return v;
	}
	catch { /* ignore */ }
	return '';
}

/** 手动指定工程目录（写入 .cc/contracts.json 用）。 */
export async function setProjectFolderPath(path: string): Promise<boolean> {
	const info = await projectInfo();
	const dir = normDir(path);
	try {
		if (!(await eda.sys_FileSystem.existsPathInFileSystem(dir))) return false;
		await eda.sys_Storage.setExtensionUserConfig(PROJECT_DIR_PREFIX + info.uuid, dir);
		return true;
	}
	catch { return false; }
}

/** 菜单入口：选择一个工程目录并记住。 */
export async function setProjectFolder(): Promise<void> {
	try {
		const dir = await eda.sys_FileSystem.openReadFolderPathDialog();
		if (!dir) return;
		const ok = await setProjectFolderPath(dir);
		eda.sys_ToastMessage.showMessage(
			ok ? `工程目录已设置：${normDir(dir)}（契约将写入 .cc/contracts.json）` : '目录不存在或不可读',
			ok ? 'success' : 'error',
		);
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`设置失败：${err?.message ?? err}`, 'error');
	}
}

/** 找工程目录：用户指定 > 工程根目录扫描；云端工程返回空串。 */
async function projectFolder(): Promise<string> {
	try {
		const info = await projectInfo();
		const stored = await storedProjectFolder(info.uuid);
		if (stored) return stored;
		const roots: any = await eda.sys_FileSystem.getProjectsPaths();
		const names = [info.linkName, info.name].filter(Boolean) as string[];
		for (const root of (roots || [])) {
			for (const n of names) {
				const dir = `${String(root).replace(/\\/g, '/')}/${n}/`;
				try {
					if (await eda.sys_FileSystem.existsPathInFileSystem(dir)) return dir;
				}
				catch { /* 该路径不可读，继续 */ }
			}
		}
	}
	catch { /* 云端工程或接口不可用 */ }
	return '';
}

/** 读工程内 .cc/contracts.json（存在才返回）。 */
async function loadProjectFile(uuid: string, name: string): Promise<ContractDoc | null> {
	const dir = await projectFolder();
	if (!dir) return null;
	try {
		const file = await eda.sys_FileSystem.readFileFromFileSystem(`${dir}.cc/contracts.json`);
		if (!file) return null;
		const doc = JSON.parse(await file.text());
		if (!isContractDoc(doc)) return null;
		doc.project = { uuid, name: name || doc.project?.name || '' };
		return doc;
	}
	catch { return null; }
}

/** 写工程内 .cc/contracts.json；没有工程目录则跳过。 */
async function saveProjectFile(doc: ContractDoc): Promise<boolean> {
	const dir = await projectFolder();
	if (!dir) return false;
	try {
		await eda.sys_FileSystem.createDirectoryInFileSystem(`${dir}.cc/`);
		const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
		return await eda.sys_FileSystem.saveFileToFileSystem(`${dir}.cc/`, blob, 'contracts.json');
	}
	catch { return false; }
}

async function saveDoc(doc: ContractDoc): Promise<boolean> {
	doc.updatedAt = nowIso();
	let ok = false;
	try {
		ok = await eda.sys_Storage.setExtensionUserConfig(storageKey(doc.project.uuid), doc);
	}
	catch { ok = false; }
	// 无论配置是否成功，都写镜像；镜像成功即视为持久化成功
	const mirrored = await saveMirror(doc);
	const inProject = await saveProjectFile(doc);
	return ok || mirrored || inProject;
}

/** 先读扩展配置；读不到再读文档目录镜像（跨版本/重装可恢复）。 */
function migrateLegacyIds(doc: ContractDoc): boolean {
	if (!doc.locks.some(l => !/^LK-\d{4,}$/.test(String(l.id || '')))) return false;
	const ordered = [...doc.locks].sort((a, b) => String(a.provenance?.at ?? '').localeCompare(String(b.provenance?.at ?? '')));
	const map: Record<string, string> = {};
	ordered.forEach((l, i) => { map[l.id] = 'LK-' + String(i + 1).padStart(4, '0'); });
	for (const l of doc.locks) l.id = map[l.id] || l.id;
	for (const h of (doc.history || [])) if (h.lockId && map[h.lockId]) h.lockId = map[h.lockId];
	appendHistory(doc, { action: 'renumbered', by: 'system', note: `自动把旧 ID 迁移为 LK-xxxx（${doc.locks.length} 条）` });
	doc.updatedAt = nowIso();
	return true;
}

async function loadDocAsync(uuid: string, name: string): Promise<ContractDoc> {
	const live = loadDoc(uuid, name);
	if (live.locks.length) {
		if (migrateLegacyIds(live)) void saveDoc(live).catch(() => undefined);
		return live;
	}

	const inProject = await loadProjectFile(uuid, name);
	if (inProject) {
		void eda.sys_Storage.setExtensionUserConfig(storageKey(uuid), inProject).catch(() => undefined);
		if (migrateLegacyIds(inProject)) void saveDoc(inProject).catch(() => undefined);
		return inProject;
	}

	const mirror = await loadMirror(uuid, name);
	if (mirror) {
		// 顺手回写配置，下次更快
		void eda.sys_Storage.setExtensionUserConfig(storageKey(uuid), mirror).catch(() => undefined);
		if (migrateLegacyIds(mirror)) void saveDoc(mirror).catch(() => undefined);
		return mirror;
	}
	if (migrateLegacyIds(live)) void saveDoc(live).catch(() => undefined);
	return live;
}

/** 让原理图页处于激活状态执行 fn，结束后把焦点还给原来的 PCB。 */
async function withSchematicPage<T>(fn: () => Promise<T>): Promise<T> {
	let beforePcb: any;
	try {
		beforePcb = await eda.dmt_Pcb.getCurrentPcbInfo();
	}
	catch {
		beforePcb = undefined;
	}

	const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
	if (!pages.length) throw new Error('工程里没有原理图页');
	const tab = await eda.dmt_EditorControl.openDocument(pages[0].uuid);
	await eda.dmt_EditorControl.activateDocument(tab);
	const ready = await eda.dmt_EditorControl.waitForDocumentReady(tab, 15000);
	if (!ready) throw new Error(`原理图页 ${pages[0].name} 未就绪`);

	try {
		return await fn();
	}
	finally {
		if (beforePcb && beforePcb.uuid) {
			try {
				const back = await eda.dmt_EditorControl.openDocument(beforePcb.uuid);
				await eda.dmt_EditorControl.activateDocument(back);
			}
			catch { /* 恢复失败不影响主流程 */ }
		}
	}
}

/** 读当前工程的器件表（需原理图激活）。 */
/** 从元件的 otherProperty 里挑出关键参数（用于契约约束与详情展示）。 */
function pickParams(other: any): Record<string, string> {
	const keys = ['Tolerance', 'Voltage Rated', 'Temperature Coefficient', 'Power', 'Dielectric', 'Precision'];
	const out: Record<string, string> = {};
	if (!other || typeof other !== 'object') return out;
	for (const k of keys) {
		const v = other[k];
		if (v !== undefined && v !== null && String(v).trim()) out[k] = String(v).trim();
	}
	return out;
}


// ---------------------------------------------------------------------------
// 多页原理图：遍历所有页面读取器件与网络（单页工程自动退化为 1 次读取）
// ---------------------------------------------------------------------------
const snapshotCache: { at: number, uuid: string, parts: PartRec[], nets: Record<string, string[]> } = {
	at: 0, uuid: '', parts: [], nets: {},
};
const SNAP_TTL = 5 * 60 * 1000;
/** PCB 几何（含按需的 DRC）缓存：与快照同一 TTL；refreshSnapshot 一并清空。 */
const geoCache: { at: number, uuid: string, drc: boolean, geo: any } = { at: 0, uuid: '', drc: false, geo: null };

/** 手动失效快照缓存（编辑后想立刻看到新数据时调用）。 */
export async function refreshSnapshot(): Promise<{ ok: boolean, msg: string }> {
	snapshotCache.at = 0;
	snapshotCache.uuid = '';
	geoCache.at = 0; geoCache.uuid = ''; geoCache.geo = null; geoCache.drc = false;
	return { ok: true, msg: '已清空快照与 PCB 几何缓存，下一次检查会重新读取' };
}

/** 确保有原理图处于激活（PCB 激活时 sch_Netlist.getNetlist() 返回空串、sch_Drc.check 返回非数组）。 */
async function ensureSchematicActive(): Promise<boolean> {
	try {
		const cur = await eda.dmt_Schematic.getCurrentSchematicPageInfo();
		if (cur && cur.uuid) return true;
	}
	catch { /* 当前不是原理图 */ }
	try {
		const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
		if (!pages || !pages.length) return false;
		const tab = await eda.dmt_EditorControl.openDocument(pages[0].uuid);
		await eda.dmt_EditorControl.activateDocument(tab);
		await eda.dmt_EditorControl.waitForDocumentReady(tab, 3000);
		return true;
	}
	catch { return false; }
}

/** 直接从整工程网表构造器件/网络快照（不必逐页切换文档，冷启动从 ~40s 降到 <1s）。 */
async function readSnapshotFromNetlist(): Promise<{ parts: PartRec[], nets: Record<string, string[]> } | null> {
	try {
		await ensureSchematicActive();
		let raw: any = await eda.sch_Netlist.getNetlist();
		if (!raw || (typeof raw === 'string' && raw.length < 100)) {
			await ensureSchematicActive();
			raw = await eda.sch_Netlist.getNetlist();
		}
		if (!raw) return null;
		const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
		const comps = parsed && parsed.components ? parsed.components : null;
		if (!comps) return null;
		const parts: PartRec[] = [];
		const nets: Record<string, string[]> = {};
		for (const uid of Object.keys(comps)) {
			const c: any = comps[uid];
			const pr: any = c.props || {};
			const des = String(pr.Designator || '').trim();
			if (!des) continue;
			parts.push({
				designator: des,
				uniqueId: String(pr['Unique ID'] || ''),
				primitiveId: '',
				device: String(pr.DeviceName || ''),
				footprint: String(pr.FootprintName || ''),
				supplierId: String(pr['Supplier Part'] || ''),
				manufacturerId: String(pr['Manufacturer Part'] || ''),
				value: String(pr.Value ?? ''),
				params: pickParams(pr),
			});
			const pins: any = c.pinInfoMap || {};
			for (const pn of Object.keys(pins)) {
				const net = pins[pn].net;
				if (!net) continue;
				(nets[net] = nets[net] || []).push(`${des}.${pins[pn].number || pn}`);
			}
		}
		if (!parts.length) return null;
		return { parts, nets };
	}
	catch { return null; }
}

async function readSnapshotAll(): Promise<{ parts: PartRec[], nets: Record<string, string[]> }> {
	const info = await projectInfo();
	const CACHE_TTL = SNAP_TTL;
	if (snapshotCache.uuid === info.uuid && snapshotCache.at && Date.now() - snapshotCache.at < CACHE_TTL) {
		return { parts: snapshotCache.parts, nets: snapshotCache.nets };
	}

	// 快路径：整工程网表一次拿全（器件型号/封装/料号/参数 + 引脚网络），不切页
	const fast = await readSnapshotFromNetlist();
	if (fast && fast.parts.length) {
		snapshotCache.at = Date.now();
		snapshotCache.uuid = info.uuid;
		snapshotCache.parts = fast.parts;
		snapshotCache.nets = fast.nets;
		return fast;
	}

	// 兜底：逐页读（网表 API 不可用时）
	const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
	if (!pages.length) throw new Error('工程里没有原理图页');

	let beforePcb: any;
	try { beforePcb = await eda.dmt_Pcb.getCurrentPcbInfo(); } catch { beforePcb = undefined; }

	const parts: PartRec[] = [];
	const seen = new Set<string>();
	const nets: Record<string, string[]> = {};

	try {
		for (const pg of pages) {
			try {
				const tab = await eda.dmt_EditorControl.openDocument(pg.uuid);
				await eda.dmt_EditorControl.activateDocument(tab);
				await eda.dmt_EditorControl.waitForDocumentReady(tab, 3000);
				const snap = await readParts();
				for (const part of snap.parts) {
					if (!part.designator || seen.has(part.designator)) continue;
					seen.add(part.designator);
					parts.push(part);
				}
				for (const [name, eps] of Object.entries(snap.nets)) {
					const merged = new Set<string>(nets[name] || []);
					for (const e of (eps as string[])) merged.add(e);
					nets[name] = [...merged];
				}
			}
			catch { /* 单页读取失败继续下一页 */ }
		}
	}
	finally {
		if (beforePcb && beforePcb.uuid) {
			try {
				const back = await eda.dmt_EditorControl.openDocument(beforePcb.uuid);
				await eda.dmt_EditorControl.activateDocument(back);
			}
			catch { /* 恢复失败不影响主流程 */ }
		}
	}

	snapshotCache.at = Date.now();
	snapshotCache.uuid = info.uuid;
	snapshotCache.parts = parts;
	snapshotCache.nets = nets;
	return { parts, nets };
}

async function readParts(): Promise<{ parts: PartRec[]; nets: Record<string, string[]> }> {
	const comps = await eda.sch_PrimitiveComponent.getAll();
	const parts: PartRec[] = (comps || [])
		.filter((c: any) => c.componentType === 'part')
		.map((c: any) => ({
			designator: c.designator || '',
			uniqueId: c.uniqueId,
			primitiveId: c.primitiveId,
			device: c.component?.name || '',
			footprint: c.footprint?.name || '',
			supplierId: c.supplierId || '',
			manufacturerId: c.manufacturerId || '',
			value: String((c.otherProperty && c.otherProperty['Value']) || c.value || ''),
			params: pickParams(c.otherProperty),
		}));

	const nets: Record<string, string[]> = {};
	try {
		const raw = await eda.sch_Netlist.getNetlist();
		const parsed = JSON.parse(raw);
		for (const uid of Object.keys(parsed.components || {})) {
			const pins = parsed.components[uid].pinInfoMap || {};
			const des = parsed.components[uid].props?.Designator || uid;
			for (const pn of Object.keys(pins)) {
				const net = pins[pn].net;
				if (!net) continue;
				(nets[net] = nets[net] || []).push(`${des}.${pins[pn].number || pn}`);
			}
		}
	}
	catch { /* 网表失败不阻塞器件读取 */ }

	return { parts, nets };
}

async function readSelectionIds(): Promise<{ domain: 'sch' | 'pcb'; id: string; type: string }[]> {
	const out: { domain: 'sch' | 'pcb'; id: string; type: string }[] = [];
	try {
		for (const p of await eda.sch_SelectControl.getAllSelectedPrimitives()) {
			const id = p.getState_PrimitiveId?.();
			if (id) out.push({ domain: 'sch', id, type: p.getState_PrimitiveType?.() ?? 'unknown' });
		}
	}
	catch { /* 不在原理图上下文 */ }
	try {
		for (const p of await eda.pcb_SelectControl.getAllSelectedPrimitives()) {
			const id = p.getState_PrimitiveId?.();
			if (id) out.push({ domain: 'pcb', id, type: p.getState_PrimitiveType?.() ?? 'unknown' });
		}
	}
	catch { /* 不在 PCB 上下文 */ }
	return out;
}

// ---------------------------------------------------------------------------
// 锚点解析（与 engine/cc/anchors.py 同规则的精简 JS 版）
// ---------------------------------------------------------------------------
type Status = 'EXACT' | 'RENAMED' | 'MOVED' | 'AMBIGUOUS' | 'MISSING';

function normalizeDevice(s: any): string {
	return String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * 器件型号等价判断。
 * 只允许"一侧带 LCSC 后缀、另一侧不带"的情况视为同一型号：
 *   NE555DR  ==  NE555DR_C7593     ✓（换库同名料）
 *   NE555DR_C7593 != NE555DR_C7594 ✗（不同料号，必须报漂移）
 */
function deviceEquivalent(a: any, b: any): boolean {
	const x = normalizeDevice(a);
	const y = normalizeDevice(b);
	if (x === y) return true;
	const strip = (s: string) => s.replace(/_c\d+$/, '');
	if (strip(x) === strip(y) && (x === strip(x) || y === strip(y))) return true;
	return false;
}

function normalizeFootprint(s: any): string {
	return String(s ?? '').trim().toLowerCase().replace(/\s+/g, '');
}

/** 返回 null 表示匹配；否则返回人类可读的差异（写进失败信息，便于定位）。 */
function fpPartDiff(fp: any, p: PartRec, expect?: any): string | null {
	// 1) 有 LCSC 编号且一致时，视为同一颗料（换库不改料号）
	if (expect?.supplierId && p.supplierId && String(expect.supplierId) === String(p.supplierId))
		return null;
	if (!deviceEquivalent(fp.device, p.device))
		return `型号 ${fp.device} → ${p.device}`;
	if (fp.footprint && p.footprint && normalizeFootprint(fp.footprint) !== normalizeFootprint(p.footprint))
		return `封装 ${fp.footprint} → ${p.footprint}`;
	return null;
}

type PartResolution = { status: Status; target?: PartRec; drift?: boolean; detail?: string };

function resolvePart(lock: Lock, parts: PartRec[]): PartResolution {
	const fp: any = lock.anchor.fingerprint;
	const uid = lock.anchor.stable?.uniqueId;
	const human = lock.anchor.humanRef;

	if (uid) {
		const hit = parts.find(p => p.uniqueId === uid);
		if (hit) {
			const d = fpPartDiff(fp, hit, lock.expect);
			return { status: 'EXACT', target: hit, drift: !!d, detail: d ?? undefined };
		}
	}
	if (human) {
		const hits = parts.filter(p => p.designator === human);
		if (hits.length === 1) {
			const d = fpPartDiff(fp, hits[0], lock.expect);
			return { status: 'EXACT', target: hits[0], drift: !!d, detail: d ?? undefined };
		}
		if (hits.length > 1) return { status: 'AMBIGUOUS' };
	}
	const cands = parts.filter(p => !fpPartDiff(fp, p, lock.expect));
	if (cands.length === 1) return { status: 'RENAMED', target: cands[0] };
	if (cands.length > 1) return { status: 'AMBIGUOUS' };
	return { status: 'MISSING' };
}

function resolveNet(lock: Lock, nets: Record<string, string[]>): { status: Status; target?: string; drift?: boolean } {
	const fp: any = lock.anchor.fingerprint;
	const want = new Set<string>((fp.endpoints || []).map((e: string[]) => `${e[0]}.${e[1]}`));
	const names = [lock.anchor.humanRef, ...(fp.aliases || [])].filter(Boolean) as string[];

	for (const name of names) {
		if (nets[name]) {
			const have = new Set(nets[name]);
			const same = want.size === have.size && [...want].every(x => have.has(x));
			return { status: 'EXACT', target: name, drift: !same };
		}
	}

	let best: { name: string; jac: number } | undefined;
	for (const name of Object.keys(nets)) {
		const have = new Set(nets[name]);
		const inter = [...want].filter(x => have.has(x)).length;
		const union = new Set([...want, ...have]).size;
		const jac = union ? inter / union : 0;
		if (jac >= 0.8 && (!best || jac > best.jac)) best = { name, jac };
	}
	if (best) return { status: 'RENAMED', target: best.name };
	return { status: 'MISSING' };
}

// ---------------------------------------------------------------------------
// 1. 锁定选中对象
// ---------------------------------------------------------------------------
const TYPE_OPTIONS: Record<string, { value: string; displayContent: string }[]> = {
	part: [
		{ value: 'identity', displayContent: '器件同一性：型号/封装/参数不许换' },
		{ value: 'presence', displayContent: '存在性：这个器件不许删' },
		{ value: 'note', displayContent: '设计注记：只记录经验，不参与判定' },
	],
	net: [
		{ value: 'topology', displayContent: '网络拓扑：连接关系不许变' },
		{ value: 'note', displayContent: '设计注记：只记录经验，不参与判定' },
	],
	other: [
		{ value: 'note', displayContent: '设计注记：只记录经验，不参与判定' },
	],
};

type Prepared = { parts: PartRec[]; projectUuid: string; projectName: string } | { error: string };

async function prepareSelection(): Promise<Prepared> {
	const info = await projectInfo();
	return await withSchematicPage(async () => {
		const ids = await readSelectionIds();
		if (!ids.length) return { error: '没有选中对象：请先在原理图里选中器件' } as Prepared;
		const { parts } = await readParts();
		const byId = new Map(parts.map(p => [p.primitiveId, p]));
		const selected = ids.map(i => byId.get(i.id)).filter(Boolean) as PartRec[];
		if (!selected.length) return { error: '选中的不是器件（W2 仅支持器件；导线/图元请用注记）' } as Prepared;
		return { parts: selected, projectUuid: info.uuid, projectName: info.name } as Prepared;
	});
}

/** 一键锁定：不弹任何对话框，直接按"器件同一性"落库（保证可用的最短路径） */
export async function lockSelectionQuick(): Promise<void> {
	try {
		const prep = await prepareSelection();
		if ('error' in prep) {
			eda.sys_ToastMessage.showMessage(prep.error, 'warn');
			return;
		}
		await commitLocks(prep.parts, 'identity', '', prep.projectUuid, prep.projectName);
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`一键锁定失败：${err?.message ?? err}`, 'error');
	}
}

/** 路径二：只弹一个输入框填理由（器件同一性 + 理由） */
export async function lockSelectionWithReason(): Promise<void> {
	try {
		const prep = await prepareSelection();
		if ('error' in prep) {
			eda.sys_ToastMessage.showMessage(prep.error, 'warn');
			return;
		}
		const summary = prep.parts.slice(0, 6).map(p => `${p.designator}（${p.device}）`).join('、');
		eda.sys_Dialog.showInputDialog(
			`已选中 ${prep.parts.length} 个器件：${summary}`,
			'写清依据，会写入契约 provenance，评审与交接可追溯',
			'锁定并填写理由（器件同一性）',
			'text',
			'',
			{},
			(reason: any) => {
				void commitLocks(prep.parts, 'identity', String(reason ?? ''), prep.projectUuid, prep.projectName);
			},
		);
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`锁定失败：${err?.message ?? err}`, 'error');
	}
}

/** 路径三：只弹一个选择框选类型（理由留空） */
export async function lockSelectionWithType(): Promise<void> {
	try {
		const prep = await prepareSelection();
		if ('error' in prep) {
			eda.sys_ToastMessage.showMessage(prep.error, 'warn');
			return;
		}
		const summary = prep.parts.slice(0, 6).map(p => `${p.designator}（${p.device}）`).join('、');
		eda.sys_Dialog.showSelectDialog(
			TYPE_OPTIONS.part,
			`已选中 ${prep.parts.length} 个器件：${summary}`,
			'选择锁定方式（理由可稍后补充）',
			'锁定并选择类型',
			'identity',
			false,
			(value: any) => {
				const chosen = String(value || 'identity');
				void commitLocks(prep.parts, chosen, '', prep.projectUuid, prep.projectName);
			},
		);
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`锁定失败：${err?.message ?? err}`, 'error');
	}
}
function subjectMembers(lock: Lock): SubjectMember[] {
	const subj = (lock as any).subject;
	if (subj && Array.isArray(subj.members) && subj.members.length) return subj.members as SubjectMember[];
	return [{ ref: lock.anchor.humanRef ?? '', anchor: lock.anchor, expect: lock.expect }];
}

/** 契约主体指纹：成员位号排序后拼接，用于"同一批对象 + 同一类型"的判定。 */
function subjectKey(lock: Lock): string {
	return subjectMembers(lock).map(m => m.ref).sort().join(',');
}

/** 从理由里推断"这条契约要约束哪些字段"。没提到任何属性时返回 undefined（= 全约束）。 */
/** 当前访问上下文：模式 + 我的角色（个人模式恒为 owner）。 */
function currentAccess(): { mode: 'personal' | 'collaboration', role: Role } {
	let mode: 'personal' | 'collaboration' = 'personal';
	let role: Role = 'owner';
	try {
		const m = eda.sys_Storage.getExtensionUserConfig('cc:mode');
		if (m === 'collaboration') mode = 'collaboration';
		const r = eda.sys_Storage.getExtensionUserConfig('cc:me');
		if (typeof r === 'string' && (ROLES as string[]).includes(r)) role = r as Role;
	}
	catch { /* 默认 owner/personal */ }
	return { mode, role: mode === 'personal' ? 'owner' : role };
}

/** 面板：设置我在协作模式下的角色。 */
export async function setMyRole(role: string): Promise<{ ok: boolean, msg: string }> {
	if (!(ROLES as string[]).includes(role)) return { ok: false, msg: '未知角色' };
	try {
		await eda.sys_Storage.setExtensionUserConfig('cc:me', role);
		return { ok: true, msg: `已设置我的角色：${ROLE_LABEL[role as Role]}` };
	}
	catch (e: any) {
		return { ok: false, msg: `设置失败：${e?.message ?? e}` };
	}
}

/** 读取/保存 LLM 配置（默认关闭）。 */
function loadLlmConfig(): LlmConfig {
	try {
		const raw = eda.sys_Storage.getExtensionUserConfig('cc:llm');
		const cfg = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
		return { ...DEFAULT_LLM_CONFIG, ...(cfg || {}) };
	}
	catch { return { ...DEFAULT_LLM_CONFIG }; }
}

export async function getLlmConfig(): Promise<LlmConfig> {
	return loadLlmConfig();
}

/** 清除保存的 LLM API Key（保留其他 LLM 配置）。 */
export async function clearLlmKey(): Promise<{ ok: boolean, msg: string }> {
	try {
		const cfg = loadLlmConfig();
		await eda.sys_Storage.setExtensionUserConfig('cc:llm', { ...cfg, apiKey: '' });
		return { ok: true, msg: '已清除保存的 API Key' };
	}
	catch (e: any) { return { ok: false, msg: `清除失败：${e?.message ?? e}` }; }
}

export async function setLlmConfig(patch: Partial<LlmConfig>): Promise<{ ok: boolean, msg: string }> {
	try {
		const next = { ...loadLlmConfig(), ...patch };
		await eda.sys_Storage.setExtensionUserConfig('cc:llm', next);
		return { ok: true, msg: next.enabled ? 'LLM 已启用（仅用于把理由改写成表达式）' : 'LLM 已关闭' };
	}
	catch (e: any) {
		return { ok: false, msg: `保存失败：${e?.message ?? e}` };
	}
}

/** v0.29：阻抗判定数据源。mode=approx 用板级微带近似；mode=real 用用户填的 FR4 基础数据/板厂实测表。 */
export interface ImpedanceCfg {
	mode: 'approx' | 'real';
	er: number;      // FR4 介电常数 Dk
	hMm: number;     // 介质厚度 mm
	tMm: number;     // 铜厚 mm
	sMm: number;     // 差分对中心距 mm（边耦合近似用）
	table: string;   // 板厂/实测阻抗表：每行 "网络名=Ω" 或 "P,N=Ω"
}
export const DEFAULT_IMPEDANCE_CFG: ImpedanceCfg = { mode: 'approx', er: 4.5, hMm: 0.105, tMm: 0.035, sMm: 0.203, table: '' };

function loadImpedanceConfig(): ImpedanceCfg {
	try {
		const raw = eda.sys_Storage.getExtensionUserConfig('cc:impedance');
		const c = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null;
		const m = { ...DEFAULT_IMPEDANCE_CFG, ...(c || {}) };
		for (const k of ['er', 'hMm', 'tMm', 'sMm'] as const) if (!(Number((m as any)[k]) > 0)) (m as any)[k] = (DEFAULT_IMPEDANCE_CFG as any)[k];
		if (m.mode !== 'real') m.mode = 'approx';
		return m as ImpedanceCfg;
	}
	catch { return { ...DEFAULT_IMPEDANCE_CFG }; }
}

export async function getImpedanceConfig(): Promise<ImpedanceCfg> { return loadImpedanceConfig(); }

export async function setImpedanceConfig(patch: Partial<ImpedanceCfg>): Promise<{ ok: boolean, msg: string }> {
	try {
		const cur = loadImpedanceConfig();
		const next: any = { ...cur, ...patch };
		for (const k of ['er', 'hMm', 'tMm', 'sMm']) if (!(Number(next[k]) > 0)) next[k] = (DEFAULT_IMPEDANCE_CFG as any)[k];
		next.mode = next.mode === 'real' ? 'real' : 'approx';
		next.table = String(next.table || '');
		await eda.sys_Storage.setExtensionUserConfig('cc:impedance', next);
		return { ok: true, msg: next.mode === 'real' ? '阻抗判定：已选择「真实数据」（FR4 基础数据可改；实测表可填）' : '阻抗判定：近似微带模型（提示用）' };
	}
	catch (e: any) { return { ok: false, msg: `保存失败：${e?.message ?? e}` }; }
}

/** 从「板厂/实测阻抗表」查值：key 是 网络名 或 "P,N"（顺序无关）。 */
function impTableLookup(table: string, nets: string[]): number | null {
	const norm = (x: string) => String(x || '').replace(/\s+/g, '').split(',').filter(Boolean).sort().join(',');
	const want = norm(nets.slice(0, 2).join(','));
	for (const line of String(table || '').split(/\r?\n/)) {
		const m = line.match(/^\s*(.+?)\s*[=:：]\s*([0-9]+(?:\.[0-9]+)?)/);
		if (!m) continue;
		if (norm(m[1]) === want) return Number(m[2]);
	}
	return null;
}

/** 先规则、再 LLM：规则能解析就不发网络请求。 */
export async function parseRelationSmart(text: string, designators?: string[]): Promise<{ ok: boolean, expr: string, source: string, notes: string[] }> {
	const rule = parseRelationText(text, designators);
	if (rule.ok) return { ok: true, expr: rule.expr, source: 'rule', notes: rule.notes };

	const cfg = loadLlmConfig();
	if (!cfg.enabled) {
		return { ok: false, expr: '', source: 'none', notes: [...rule.notes, '（未启用 LLM，可在设置里配置）'] };
	}

	const llm = await parseViaLLM(text, designators || [], cfg);
	return { ok: llm.ok, expr: llm.expr, source: llm.ok ? 'llm' : 'none', notes: llm.notes };
}

function inferConstrain(reason: string): string[] | undefined {
	const text = String(reason || '');
	if (!text.trim()) return undefined;

	const fields: string[] = [];
	if (/(值|阻值|容值|参数值|容差|耐压)/.test(text)) fields.push('value');
	if (/(型号|器件)/.test(text)) fields.push('device');
	if (/(料号|物料|供应商)/.test(text)) fields.push('supplierId');
	if (/(封装|footprint)/.test(text)) fields.push('footprint');
	return fields.length ? fields : undefined;
}

function memberOf(p: PartRec, type: string, reason: string, extra?: Record<string, any>): SubjectMember {
	const fp: Fingerprint = { kind: 'part', device: p.device };
	if (p.footprint) (fp as any).footprint = p.footprint;
	if (p.value) (fp as any).value = p.value;

	return {
		ref: p.designator,
		anchor: {
			humanRef: p.designator,
			...(p.uniqueId ? { stable: { uniqueId: p.uniqueId, primitiveId: p.primitiveId } } : {}),
			fingerprint: fp,
		},
		expect: type === 'relation'
			? { ...(extra || {}) }
			: type === 'identity'
				? {
					device: p.device,
					...(p.footprint ? { footprint: p.footprint } : {}),
					...(p.supplierId ? { supplierId: p.supplierId } : {}),
					...(p.manufacturerId ? { manufacturerId: p.manufacturerId } : {}),
					...(p.value ? { value: p.value } : {}),
					...(p.params && Object.keys(p.params).length ? { params: p.params } : {}),
					...(extra && Array.isArray(extra.constrain) ? { constrain: extra.constrain } : {}),
				}
				: type === 'presence'
					? { must: true }
					: { text: reason || '（未填写理由）' },
	};
}

async function commitLocks(
	parts: PartRec[],
	type: string,
	reason: string,
	projectUuid: string,
	projectName: string,
	strengthOverride?: 'hard' | 'soft' | 'advisory',
	extraExpect?: Record<string, any>,
): Promise<void> {
	const doc = await loadDocAsync(projectUuid, projectName);
	const stamp = Date.now().toString(36);
	const access0 = currentAccess();
	const effectiveStrength = strengthOverride ?? (type === 'note' ? 'advisory' : 'hard');
	if (!allowed(access0.role, 'create', access0.mode, effectiveStrength)) {
		throw new Error(denyReason(access0.role, 'create', effectiveStrength));
	}

	const members = parts.map(p => memberOf(p, type, reason, extraExpect));
	const kind: 'part' | 'set' = members.length > 1 ? 'set' : 'part';
	const refsKey = members.map(m => m.ref).sort().join(',');

	const lock: Lock = {
		id: nextContractId(doc),
		type,
		title: `${members.map(m => m.ref).join('+')} ${type}`,
		strength: effectiveStrength,
		anchor: members[0].anchor,
		expect: members[0].expect,
		provenance: { how: 'selection', by: 'user', at: nowIso(), note: reason || '', role: currentAccess().role } as any,
		subject: { kind, members },
	};

	// 同一批对象 + 同一类型 → 原地更新（保留 id 与理由）；不同组合 → 新契约
	const same = doc.locks.filter(l => l.type === type && subjectKey(l) === refsKey);
	if (same.length) {
		const target = same.find(l => l.provenance.how !== 'annotation') ?? same[0];
		const wasNote = target.provenance.how === 'annotation';
		const stampNow = nowIso();

		target.strength = lock.strength;
		target.anchor = lock.anchor;
		target.expect = lock.expect;
		(target as any).subject = { kind, members };
		target.provenance = {
			...target.provenance,
			at: stampNow,
			note: target.provenance.note || lock.provenance.note || '',
		};

		appendHistory(doc, {
			action: wasNote ? 'promoted' : 'updated',
			lockId: target.id,
			by: 'human',
			note: `${refsKey} ${type}`,
		});
	}
	else {
		doc.locks.push(lock);
		appendHistory(doc, { action: 'created', lockId: lock.id, by: 'human', note: `${refsKey} ${type}` });
	}

	try {
		const ok = await saveDoc(doc);
		const label = members.length > 1 ? `${members.length} 个对象（${members.map(m => m.ref).join('+')}）` : members[0].ref;
		eda.sys_ToastMessage.showMessage(
			ok
				? `已锁定 ${label} 的 ${type} 契约，当前共 ${doc.locks.length} 条`
				: '契约保存失败：扩展存储返回 false',
			ok ? 'success' : 'error',
		);
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`契约保存异常：${err?.message ?? err}`, 'error');
	}
}

// 2. 契约列表 / 编辑
// ---------------------------------------------------------------------------
/** 契约详情（只读）：把每条契约的类型、强度、目标、理由、时间列清楚 */
export async function listContracts(): Promise<void> {
	try {
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		if (!doc.locks.length) {
			eda.sys_ToastMessage.showMessage('当前工程还没有契约：选中对象后用「一键锁定」创建', 'info');
			return;
		}

		const blocks = doc.locks.map((l, i) =>
			`${i + 1}) ${l.id}  [${l.strength}]  ${l.type}\n`
			+ `   目标：${l.anchor.humanRef ?? '(无)'}\n`
			+ `   理由：${(l.provenance.note || '（未填写）').replace(/\s*\|\s*rebaseline@\S+/g, '')}\n`
			+ `   创建：${fmtTime(l.provenance.at)}  来源：${l.provenance.how}`,
		);

		eda.sys_Dialog.showInformationMessage(
			`共 ${doc.locks.length} 条契约\n\n${blocks.join('\n\n')}`,
			'契约详情',
		);
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`读取契约失败：${err?.message ?? err}`, 'error');
	}
}

type ProjectRef = { uuid: string; name: string };

function lockSummary(lock: Lock, index: number): string {
	const note = (lock.provenance.note || '').replace(/\s*\|\s*rebaseline@\S+/g, '');
	return `${index + 1}. ${lock.id} [${lock.strength}] ${lock.type} ${lock.anchor.humanRef ?? ''}${note ? ` · ${note}` : ''}`;
}

function lockDetail(lock: Lock): string {
	const fp: any = lock.anchor.fingerprint;
	const desc = fp.kind === 'part'
		? `型号 ${fp.device}${fp.footprint ? ` / 封装 ${fp.footprint}` : ''}`
		: fp.kind === 'net' ? `网络 ${lock.anchor.humanRef ?? ''}（${(fp.endpoints || []).length} 个端点）` : '整板';
	return `目标：${lock.anchor.humanRef ?? '(无)'}\n指纹：${desc}\n类型：${lock.type}（强度 ${lock.strength}）\n`
		+ `理由：${(lock.provenance.note || '（未填写）').replace(/\s*\|\s*rebaseline@\S+/g, '')}\n`
		+ `创建：${fmtTime(lock.provenance.at)}  来源：${lock.provenance.how}`;
}

async function saveAndToast(doc: ContractDoc, message: string): Promise<void> {
	try {
		const ok = await saveDoc(doc);
		eda.sys_ToastMessage.showMessage(ok ? message : '保存失败：扩展存储返回 false', ok ? 'success' : 'error');
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`保存异常：${err?.message ?? err}`, 'error');
	}
}

/** 管理契约：选一条 → 看详情 / 改强度 / 改理由 / 删除 */
export async function manageContracts(): Promise<void> {
	try {
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		if (!doc.locks.length) {
			eda.sys_ToastMessage.showMessage('当前工程还没有契约：选中对象后用「一键锁定」创建', 'info');
			return;
		}

		eda.sys_Dialog.showSelectDialog(
			doc.locks.map((l, i) => ({ value: l.id, displayContent: lockSummary(l, i) })),
			`共 ${doc.locks.length} 条契约`,
			'选择一条契约，进入查看 / 修改 / 删除',
			'管理契约',
			doc.locks[0].id,
			false,
			(id: any) => {
				// 不在对话框回调里同步再弹一个：延后一拍
				setTimeout(() => { void openLockActions(info, String(id)); }, 120);
			},
		);
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`打开契约管理失败：${err?.message ?? err}`, 'error');
	}
}

async function openLockActions(info: ProjectRef, id: string): Promise<void> {
	try {
		const doc = await loadDocAsync(info.uuid, info.name);
		const lock = doc.locks.find(l => l.id === id);
		if (!lock) {
			eda.sys_ToastMessage.showMessage('该契约已不存在（可能已被删除）', 'warn');
			return;
		}

		eda.sys_Dialog.showSelectDialog(
			[
				{ value: 'view', displayContent: '查看详情' },
				{ value: 'strength', displayContent: '修改强度（hard / soft / advisory）' },
				{ value: 'reason', displayContent: '修改理由' },
				{ value: 'delete', displayContent: '删除这条契约' },
			],
			lockDetail(lock),
			'选择要执行的操作',
			`契约 ${lock.id}`,
			'view',
			false,
			(action: any) => setTimeout(() => applyLockAction(info, id, String(action)), 120),
		);
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`打开操作菜单失败：${err?.message ?? err}`, 'error');
	}
}

async function applyLockAction(info: ProjectRef, id: string, action: string): Promise<void> {
	try {
		const doc = await loadDocAsync(info.uuid, info.name);
		const lock = doc.locks.find(l => l.id === id);
		if (!lock) {
			eda.sys_ToastMessage.showMessage('该契约已不存在', 'warn');
			return;
		}

		if (action === 'view') {
			eda.sys_Dialog.showInformationMessage(lockDetail(lock), `契约 ${lock.id}`);
			return;
		}

		if (action === 'strength') {
			eda.sys_Dialog.showSelectDialog(
				[
					{ value: 'hard', displayContent: 'hard：违反即阻断（用于已验证/结构/安规）' },
					{ value: 'soft', displayContent: 'soft：违反给警告，可豁免（用于预算类）' },
					{ value: 'advisory', displayContent: 'advisory：只提示，不参与判定（用于经验注记）' },
				],
				`当前强度：${lock.strength}`,
				'选择新的强度',
				`修改强度 · ${lock.id}`,
				lock.strength,
				false,
				(value: any) => {
					const next = String(value) as Lock['strength'];
					lock.strength = next;
					lock.provenance.at = nowIso();
					void saveAndToast(doc, `${lock.id} 强度已改为 ${next}`);
				},
			);
			return;
		}

		if (action === 'reason') {
			eda.sys_Dialog.showInputDialog(
				'修改理由会覆盖原备注，并更新时间',
				'原理由：' + ((lock.provenance.note || '').replace(/\s*\|\s*rebaseline@\S+/g, '') || '（无）'),
				`修改理由 · ${lock.id}`,
				'text',
				lock.provenance.note ?? '',
				{},
				(reason: any) => {
					lock.provenance.note = String(reason ?? '');
					lock.provenance.at = nowIso();
					void saveAndToast(doc, `${lock.id} 理由已更新`);
				},
			);
			return;
		}

		if (action === 'delete') {
			eda.sys_Dialog.showConfirmationMessage(
				`确定删除契约 ${lock.id}（${lock.type} ${lock.anchor.humanRef ?? ''}）？\n\n删除后可重新「一键锁定」重建。`,
				'删除契约',
				'删除',
				'取消',
				(yes: boolean) => {
					if (!yes) return;
					doc.locks = doc.locks.filter(l => l.id !== id);
					appendHistory(doc, { action: 'deleted', lockId: id, by: 'human' });
					void saveAndToast(doc, `已删除 ${id}，剩余 ${doc.locks.length} 条`);
				},
			);
		}
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`操作失败：${err?.message ?? err}`, 'error');
	}
}
// ---------------------------------------------------------------------------
// 判定（供菜单与面板共用）
// ---------------------------------------------------------------------------
type EvalStatus = 'PASS' | 'WARN' | 'FAIL' | 'UNRESOLVED' | 'SKIP';

interface EvalRow {
	lockId: string
	type: string
	target: string
	strength: string
	status: EvalStatus
	detail: string
	suggestion?: string
	waived?: { reason: string, by?: string, at?: string }
}



// ---------------------------------------------------------------------------
// 自然语言 → 关联表达式（规则版；后续可替换为 LLM 适配器，接口不变）
// ---------------------------------------------------------------------------
const NL_IDENT = '[A-Za-z][A-Za-z0-9_]*';
const NL_NUM = '[0-9]+(?:\\.[0-9]+)?(?:[pnuµmkKMGT][A-Za-zΩ]*)?';
const NL_EQ = '(?:相等|相同|一致|一样)';

function nlFields(text: string): string[] {
	const fields: string[] = [];
	if (/(值|阻值|容值|参数值|容差|耐压)/.test(text)) fields.push('value');
	if (/(型号|器件|料号|物料)/.test(text)) fields.push('device');
	if (/(封装|footprint)/.test(text)) fields.push('footprint');
	return fields.length ? fields : ['value'];
}

export function parseRelationText(text: string, designators?: string[]): { ok: boolean, expr: string, fields: string[], notes: string[] } {
	const raw = String(text || '').trim();
	const notes: string[] = [];
	const clauses: string[] = [];
	let subject = '';

	const globalFlags = 'g';

	// 1) X 和 Y 的值应相等
	for (const m of raw.matchAll(new RegExp(`(${NL_IDENT})\\s*(?:和|与|、|及|,|，)\\s*(${NL_IDENT})\\s*(?:的)?(?:值|阻值|容值|参数值)?\\s*(?:应|要|必须|需)?\\s*${NL_EQ}`, globalFlags))) {
		clauses.push(`${m[1]} == ${m[2]}`);
		notes.push(`${m[1]} 与 ${m[2]} 相等`);
		subject = subject || m[1];
	}

	// 2) [X] 在 A-B 之间
	for (const m of raw.matchAll(new RegExp(`(?:(?:且|，|,)?\\s*(${NL_IDENT})\\s*(?:的)?(?:值|阻值|容值|参数值)?\\s*(?:应|要|必须|需)?\\s*)?(?:在|介于)\\s*(${NL_NUM})\\s*(?:-|~|到|至|—)\\s*(${NL_NUM})\\s*(?:之间|范围内|区间内)`, globalFlags))) {
		const a = m[1] || subject;
		if (!a) continue;
		clauses.push(`(${a} >= ${m[2]} and ${a} <= ${m[3]})`);
		notes.push(`${a} 在 ${m[2]}~${m[3]}`);
		subject = subject || a;
	}

	// 3) [X] 不低于 A
	for (const m of raw.matchAll(new RegExp(`(?:(?:且|，|,)?\\s*(${NL_IDENT})\\s*(?:的)?(?:值|阻值|容值|参数值)?\\s*(?:应|要|必须|需)?\\s*)?(?:不低于|不小于|至少|大于等于|>=)\\s*(${NL_NUM})`, globalFlags))) {
		const a = m[1] || subject;
		if (!a) continue;
		clauses.push(`${a} >= ${m[2]}`);
		notes.push(`${a} ≥ ${m[2]}`);
	}

	// 4) [X] 不高于 A
	for (const m of raw.matchAll(new RegExp(`(?:(?:且|，|,)?\\s*(${NL_IDENT})\\s*(?:的)?(?:值|阻值|容值|参数值)?\\s*(?:应|要|必须|需)?\\s*)?(?:不高于|不大于|最多|小于等于|<=)\\s*(${NL_NUM})`, globalFlags))) {
		const a = m[1] || subject;
		if (!a) continue;
		clauses.push(`${a} <= ${m[2]}`);
		notes.push(`${a} ≤ ${m[2]}`);
	}

	// 5) X 等于 A
	for (const m of raw.matchAll(new RegExp(`(${NL_IDENT})\\s*(?:的)?(?:值|阻值|容值|参数值)?\\s*(?:应|要|必须|需)?\\s*(?:等于|=|为)\\s*(${NL_NUM})`, globalFlags))) {
		clauses.push(`${m[1]} == ${m[2]}`);
		notes.push(`${m[1]} = ${m[2]}`);
	}

	// 6) X 是 Y 的 N 倍
	for (const m of raw.matchAll(new RegExp(`(${NL_IDENT})\\s*(?:是|为)\\s*(${NL_IDENT})\\s*的\\s*(${NL_NUM})\\s*倍`, globalFlags))) {
		clauses.push(`${m[1]} == ${m[3]} * ${m[2]}`);
		notes.push(`${m[1]} = ${m[3]} × ${m[2]}`);
	}

	if (designators && designators.length) {
		const known = new Set(designators);
		const stripped = raw.replace(new RegExp('(?<![A-Za-z])' + NL_NUM, 'g'), ' ');
		for (const name of new Set(stripped.match(new RegExp(NL_IDENT, 'g')) || [])) {
			if (!known.has(name)) notes.push(`表达式引用了未选中的对象：${name}`);
		}
	}

	if (!clauses.length) {
		return { ok: false, expr: '', fields: nlFields(raw), notes: ['没有识别出可用的约束（支持：相等 / 区间 / 上下限 / 倍数）'] };
	}
	return { ok: true, expr: clauses.join(' and '), fields: nlFields(raw), notes };
}

// ---------------------------------------------------------------------------
// 关联性契约：多对象数值表达式
// ---------------------------------------------------------------------------
const VALUE_MULT: Record<string, number> = {
	p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3, '': 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12,
};

function parseValue(text?: string): number | null {
	if (!text) return null;
	const m = String(text).trim().match(/^([0-9]*\.?[0-9]+)\s*([pnuµmkKMGT]?)\s*[A-Za-zΩ]*$/);
	if (!m) return null;
	const mult = VALUE_MULT[m[2]];
	if (mult === undefined) return null;
	return parseFloat(m[1]) * mult;
}

/** 把 20k / 47nF 这类写法换成纯数字。 */
function normalizeNumbers(expr: string): string {
	return expr.replace(/(^|[^A-Za-z0-9_])([0-9]+(?:\.[0-9]+)?)([pnuµmkKMGT])([A-Za-zΩ]*)/g,
		(_all, lead, num, prefix) => {
			const mult = VALUE_MULT[prefix];
			return mult === undefined ? _all : `${lead}${parseFloat(num) * mult}`;
		});
}

function evalRelationExpr(expr: string, parts: PartRec[]): { status: 'PASS' | 'FAIL' | 'UNRESOLVED', detail: string } {
	const norm = normalizeNumbers(expr);
	if (!/^[0-9A-Za-z_+\-*/().<>=!&|% ,]*$/.test(norm)) {
		return { status: 'FAIL', detail: '表达式含不允许的字符' };
	}

	const callNames = new Set<string>();
	for (const m of norm.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) callNames.add(m[1]);

	const vars: Record<string, number> = {};
	const missing: string[] = [];
	const unparsed: string[] = [];

	for (const m of norm.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
		const name = m[0];
		if (['abs', 'min', 'max', 'round'].includes(name) || callNames.has(name)) continue;
		if (name in vars) continue;

		const part = parts.find(pp => pp.designator === name);
		if (!part) { missing.push(name); continue; }
		const v = parseValue(part.value);
		if (v === null) { unparsed.push(`${name}=${part.value ?? '(空)'}`); continue; }
		vars[name] = v;
	}

	if (missing.length || unparsed.length) {
		const bits: string[] = [];
		if (missing.length) bits.push('找不到对象：' + missing.join(', '));
		if (unparsed.length) bits.push('参数值无法解析：' + unparsed.join(', '));
		return { status: 'UNRESOLVED', detail: bits.join('；') };
	}

	try {
		const names = Object.keys(vars);
		const result = evaluateExpression(norm, vars);
		const fmt = (v: number) => {
			if (!Number.isFinite(v)) return String(v);
			if (Math.abs(v) >= 1) return String(Number(v.toPrecision(4)));
			return v.toExponential(2);
		};
		const shown = names.map(n => `${n}=${fmt(vars[n])}`).join(', ');
		const ok = !!result;
		return { status: ok ? 'PASS' : 'FAIL', detail: `${expr} → ${ok ? '成立' : '不成立'}（${shown}）` };
	}
	catch (e: any) {
		return { status: 'FAIL', detail: `表达式求值失败：${e?.message ?? e}` };
	}
}


// ---------------------------------------------------------------------------
// PCB 几何读取（板框/安装孔/线宽）
// ---------------------------------------------------------------------------
const MIL2MM = 0.0254;

/** 从快照缓存按位号取器件型号（placement 锚点用）。 */
function readPartsOfSnapshot(ref: string): string {
	try {
		const hit = snapshotCache.parts.find(p => p.designator === ref);
		return hit ? hit.device : '';
	}
	catch { return ''; }
}

async function readPcbGeometry(opts?: { drc?: boolean }): Promise<any> {
	const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
	if (!pcbs.length) return null;

	const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
	await eda.dmt_EditorControl.activateDocument(tab);
	await eda.dmt_EditorControl.waitForDocumentReady(tab, 5000);

	const comps: any[] = (await eda.pcb_PrimitiveComponent.getAll()) || [];
	const lines: any[] = (await eda.pcb_PrimitiveLine.getAll()) || [];
	const pads: any[] = (await eda.pcb_PrimitivePad.getAll()) || [];
	let vias: any[] = [];
	try { vias = (await eda.pcb_PrimitiveVia.getAll()) || []; } catch { vias = []; }
	const fills: any[] = (await eda.pcb_PrimitiveFill.getAll()) || [];

	const positions: Record<string, { x: number, y: number, rot: number }> = {};
	for (const c of comps) {
		if (!c.designator) continue;
		positions[c.designator] = {
			x: Math.round(Number(c.x) * MIL2MM * 100) / 100,
			y: Math.round(Number(c.y) * MIL2MM * 100) / 100,
			rot: Number(c.rotation) || 0,
		};
	}

	const xs: number[] = [];
	const ys: number[] = [];
	for (const c of comps) { xs.push(Number(c.x)); ys.push(Number(c.y)); }
	for (const l of lines) {
		xs.push(Number(l.startX), Number(l.endX));
		ys.push(Number(l.startY), Number(l.endY));
	}

	const bbox = xs.length
		? {
			width: Math.round((Math.max(...xs) - Math.min(...xs)) * MIL2MM * 100) / 100,
			height: Math.round((Math.max(...ys) - Math.min(...ys)) * MIL2MM * 100) / 100,
		}
		: null;

	// 铜层判定：顶层(1)/底层(2)/内层(15..46) —— 丝印/装配等不计入线宽
	const isCopper = (layer: number) => layer === 1 || layer === 2 || (layer >= 15 && layer <= 46);

	const copperLines = lines.filter(l => isCopper(Number(l.layer)));
	const widths = copperLines
		.map(l => Number(l.lineWidth) || 0)
		.filter(w => w > 0)
		.map(w => Math.round(w * MIL2MM * 1000) / 1000);

	// 每个网络的总走线长度（mil，直线段累加，含多层）
	const netLengths: Record<string, number> = {};
	// v0.29：每个网络的走线宽度直方图（mm → 段数）—— 按网络阻抗估算/对照用
	const netWidths: Record<string, Record<string, number>> = {};
	for (const l of copperLines) {
		const net = l.net;
		if (!net) continue;
		const dx = Number(l.endX) - Number(l.startX);
		const dy = Number(l.endY) - Number(l.startY);
		const len = Math.sqrt(dx * dx + dy * dy);
		if (Number.isFinite(len)) netLengths[net] = Math.round(((netLengths[net] || 0) + len) * 10) / 10;
		const wmm = Math.round((Number(l.lineWidth) || 0) * MIL2MM * 1000) / 1000;
		if (wmm > 0) {
			const hw = (netWidths[net] = netWidths[net] || {});
			hw[String(wmm)] = (hw[String(wmm)] || 0) + 1;
		}
	}

	const holes = pads
		.filter(pd => Array.isArray(pd.hole) && Number(pd.hole[1]) > 0)
		.map(pd => Math.round(Number(pd.hole[1]) * MIL2MM * 100) / 100);

	// 安装孔：
	//   a) 孔径 >= 2mm 的焊盘/孔（普通插件孔通常 < 1.2mm）
	//   b) Multi-Layer 上的圆形填充（常见"安装孔"画法，选择时类型显示为 Region/Fill）
	const mountingPads = pads
		.filter(pd => Array.isArray(pd.hole) && Number(pd.hole[1]) * MIL2MM >= 2.0)
		.map(pd => ({
			id: pd.primitiveId,
			kind: 'pad',
			x: Math.round(Number(pd.x) * MIL2MM * 100) / 100,
			y: Math.round(Number(pd.y) * MIL2MM * 100) / 100,
			d: Math.round(Number(pd.hole[1]) * MIL2MM * 100) / 100,
		}));

	const mountingFills = fills
		.map(fl => {
			const poly = fl && fl.complexPolygon && fl.complexPolygon.polygon;
			if (!Array.isArray(poly) || poly[0] !== 'CIRCLE') return null;
			const x = Number(poly[1]);
			const y = Number(poly[2]);
			const r = Number(poly[3]);
			const d = Math.round(r * 2 * MIL2MM * 100) / 100;
			if (d < 2.0) return null;
			return {
				id: fl.primitiveId,
				kind: 'fill',
				x: Math.round(x * MIL2MM * 100) / 100,
				y: Math.round(y * MIL2MM * 100) / 100,
				d,
			};
		})
		.filter(Boolean);

	const mountingPadsAll = [...mountingPads, ...mountingFills];
	const mounting = mountingPadsAll.map(h => h.d);

	// 叠层：铜层数 + 总层数 + 板厚（mm）
	let stackup: any = null;
	try {
		const st: any = await eda.pcb_Layer.getStackup();
		const layers: any[] = (st && st.layers) || [];
		// 注意：getStackup 的厚度单位是 mil，这里统一换算成 mm
		const thicknessMil = layers.reduce((sum, l) => sum + (Number(l.thickness) || 0), 0);
		stackup = {
			copperLayers: Number(await eda.pcb_Layer.getTheNumberOfCopperLayers()) || 0,
			layerCount: layers.length,
			totalThickness: Math.round(thicknessMil * MIL2MM * 100) / 100,
			layers: layers.map(l => ({
				id: l.layerId,
				name: l.layerName,
				kind: l.kind,
				thickness: Math.round((Number(l.thickness) || 0) * MIL2MM * 1000) / 1000,
				permittivity: l.permittivity,
				material: l.material,
			})),
		};
	}
	catch { stackup = null; }

	// 特征阻抗近似（微带线模型）：用叠层介质厚度/介电常数 + 铜层线宽/厚度估算
	let impedance: any = null;
	try {
		if (stackup && stackup.layers && stackup.layers.length && widths.length) {
			const substrate = (stackup.layers as any[]).find(l => (l.kind === 'substrate' || l.kind === 'dielectric' || /SUBSTRATE|介电/i.test(String(l.name || ''))) && Number(l.thickness) > 0 && Number(l.thickness) > 0);
			const h = substrate ? Number(substrate.thickness) : 0;
			const er = substrate ? Number((substrate as any).permittivity) || 4.2 : 0;
			const copper = (stackup.layers as any[]).filter(l => l.kind === 'copper').map(l => Number(l.thickness) || 0);
			const tc = copper.length ? copper.reduce((a, b) => a + b, 0) / copper.length : 0.035;
			if (h > 0) {
				const z0 = (w: number) => {
					const wEff = Math.max(0.05, w);
					const ratio = 5.98 * h / (0.8 * wEff + tc);
					if (ratio <= 1.05) return null;   // 微带近似不适用于过宽走线
					return Math.round((87 / Math.sqrt(er + 1.41)) * Math.log(ratio) * 10) / 10;
				};
				const validWidths = widths.filter(w => z0(w) !== null);
				if (validWidths.length) {
					const zs = validWidths.map(w => z0(w) as number);
					impedance = {
						ohm: z0(validWidths[0]) as number,
						minOhm: Math.min(...zs),
						maxOhm: Math.max(...zs),
						er, h, w: validWidths[0], t: Math.round(tc * 1000) / 1000,
						model: 'microstrip-approx',
						net: null,
						validWidthCount: validWidths.length,
					};
				}
			}
		}
	}
	catch { impedance = null; }

	// DRC：只关心间距类违规（大板 DRC 较慢，仅在需要时读取）
	let drc: any = null;
	if (opts && opts.drc) try {
		const d: any = await (eda.pcb_Drc as any).checkDetailed();
		const violations = (d && d.violations) || [];
		const spacing = violations.filter((v: any) => /Spacing|Clearance|间距|安全间距/i.test(String(v.ruleName || v.rule || '')));
		drc = {
			state: d && d.state,
			totalCount: d && d.totalCount,
			spacingViolations: spacing.map((v: any) => `${v.ruleName || v.rule}: ${v.explanation || v.note || ''}`.slice(0, 120)),
		};
	}
	catch { drc = null; }

	// 区域图元（禁布/约束区）——keepout 契约用
	let regionList: any[] = [];
	try {
		const regs = (await eda.pcb_PrimitiveRegion.getAll()) || [];
		regionList = regs.map((r: any) => {
			let rt: any = null;
			try { rt = r.getState_RuleType(); } catch { rt = null; }
			if (Array.isArray(rt)) rt = rt[0];
			let nm = '';
			try { nm = String(r.getState_RegionName() || ''); } catch { nm = ''; }
			let lay: any = null;
			try { lay = r.getState_Layer(); } catch { lay = null; }
			let polyLen = 0;
			try { const cp = r.getState_ComplexPolygon(); polyLen = cp && cp.polygon ? cp.polygon.length : 0; } catch { polyLen = 0; }
			return { id: r.getState_PrimitiveId ? r.getState_PrimitiveId() : '', name: nm, type: rt == null ? null : Number(rt), layer: lay, polyLen };
		});
	}
	catch { regionList = []; }

	return {
		project: pcbs[0].name,
		regions: regionList,
		bbox,
		traceWidth: widths.length ? { min: Math.min(...widths), max: Math.max(...widths) } : null,
		netLengths,
		netWidths,
		positions,
		stackup,
		drc,
		impedance,
		mountingHoles: { count: mountingPadsAll.length, diameters: mounting, holes: mountingPadsAll },
		counts: { components: comps.length, lines: lines.length, pads: pads.length, holes: holes.length, vias: vias.length },
		readAt: fmtTime(nowIso()),
	};
}

/** 读几何后切回原理图，避免把用户留在 PCB。 */
async function readPcbGeometryAndReturn(opts?: { drc?: boolean }): Promise<any> {
	const wantDrc = !!(opts && opts.drc);
	let cacheUuid = '';
	try { cacheUuid = (await projectInfo()).uuid; } catch { cacheUuid = ''; }
	if (cacheUuid && geoCache.uuid === cacheUuid && geoCache.at && Date.now() - geoCache.at < SNAP_TTL && (!wantDrc || geoCache.drc)) {
		return geoCache.geo;
	}
	const geo = await readPcbGeometry(opts);
	try {
		const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
		if (pages.length) {
			const tab = await eda.dmt_EditorControl.openDocument(pages[0].uuid);
			await eda.dmt_EditorControl.activateDocument(tab);
			await eda.dmt_EditorControl.waitForDocumentReady(tab, 3000);
		}
	}
	catch { /* 切不回去也不影响已读到的数据 */ }
	try {
		const u = cacheUuid || (await projectInfo()).uuid;
		geoCache.at = Date.now(); geoCache.uuid = u;
		geoCache.drc = wantDrc;
		geoCache.geo = geo;
	} catch { /* 缓存失败不影响返回 */ }
	return geo;
}

/** 为一组"每种类型一条"的演示补齐契约；已存在同类型则跳过。 */
/** 面板：创建网络/引脚类契约（membership/decoupling/topology/pin-assignment）。 */
export async function createNetContract(type: string, reason?: string): Promise<{ ok: boolean, msg: string }> {
	try {
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		const snap = await readSnapshotAll();
		const nets = snap.nets || {};
		const id = nextContractId(doc);
		const access = currentAccess();
		const effStrength = ['decoupling', 'bom', 'erc-baseline'].includes(type) ? 'soft' : 'hard';
		if (!allowed(access.role, 'create', access.mode, effStrength)) {
			return { ok: false, msg: denyReason(access.role, 'create', effStrength) };
		}
		const note = (reason || '').trim() || `由当前工程创建（${type}）`;
		const mk = (lock: Lock, type2: string): { ok: boolean, msg: string } => {
			doc.locks.push(lock);
			appendHistory(doc, { action: 'created', lockId: lock.id, by: access.role, note: `${type2}：${note}` });
			return { ok: true, msg: `已创建 ${type2} 契约` };
		};

		if (type === 'membership' || type === 'topology' || type === 'decoupling') {
			let netName = '';
			if (type === 'decoupling') {
				let bestCaps = 0;
				for (const n of Object.keys(nets)) {
					const caps = new Set(nets[n].map(e => e.split('.')[0]).filter(d => /^C\\d/i.test(d)));
					if (caps.size > bestCaps) { bestCaps = caps.size; netName = n; }
				}
			}
			else {
				netName = Object.keys(nets).find(n => nets[n].length >= 2 && nets[n].length <= 8 && n !== 'GND' && n !== 'VCC') || '';
			}
			if (!netName) return { ok: false, msg: '没有合适的网络' };

			const expect: any = type === 'decoupling'
				? { minCaps: new Set(nets[netName].map(e => e.split('.')[0]).filter(d => /^C\\d/i.test(d))).size }
				: { pins: nets[netName].map(ep => { const i = ep.lastIndexOf('.'); return [ep.slice(0, i), ep.slice(i + 1)]; }), exact: type === 'membership' };
			const anchor = { humanRef: netName, fingerprint: { kind: 'net', aliases: [] as string[], endpoints: expect.pins || [] } as any };
			const lock: Lock = {
				id, type, title: `网络 ${netName} ${type}`, strength: type === 'decoupling' ? 'soft' : 'hard',
				anchor, expect,
				provenance: { how: 'selection', by: 'user', at: nowIso(), note, role: access.role } as any,
				subject: { kind: 'net', members: [{ ref: netName, anchor, expect }] },
			};
			return mk(lock, type);
		}

		if (type === 'pin-assignment') {
			const pinNet: Record<string, string> = {};
			for (const [n, eps] of Object.entries(nets)) for (const e of (eps as string[])) pinNet[e] = n;
			let targetRef = '';
			let pins: Record<string, string> = {};
			for (const p of snap.parts) {
				const mine: Record<string, string> = {};
				for (const key of Object.keys(pinNet)) {
					const [r, pin] = key.split('.');
					if (r === p.designator) mine[pin] = pinNet[key];
				}
				if (Object.keys(mine).length >= 2) { targetRef = p.designator; pins = mine; break; }
			}
			if (!targetRef) return { ok: false, msg: '没有带引脚归属的器件' };
			const expect = { pins };
			const anchor = { humanRef: targetRef, fingerprint: { kind: 'part', device: snap.parts.find(pp => pp.designator === targetRef)?.device || '' } as any };
			const lock: Lock = {
				id, type, title: `${targetRef} 引脚归属`, strength: 'hard',
				anchor, expect,
				provenance: { how: 'selection', by: 'user', at: nowIso(), note, role: access.role } as any,
				subject: { kind: 'part', members: [{ ref: targetRef, anchor, expect }] },
			};
			return mk(lock, type);
		}

		if (type === 'erc-baseline') {
			const erc = await readErcSummary();
			if (!erc) return { ok: false, msg: 'ERC 不可用（sch_Drc.check 失败）' };
			const expect = { baselineCount: erc.total, baselineErrors: erc.errors, maxNewViolations: 0 };
			const anchor = { humanRef: 'PCB', fingerprint: { kind: 'board', name: 'PCB' } as any };
			const lock: Lock = {
				id, type, title: 'ERC 基线', strength: 'soft',
				anchor, expect,
				provenance: { how: 'selection', by: 'user', at: nowIso(), note, role: access.role } as any,
				subject: { kind: 'board', members: [{ ref: 'PCB', anchor, expect }] },
			};
			return mk(lock, type);
		}

		if (type === 'bom') {
			const map: Record<string, string> = {};
			for (const p of snap.parts) {
				if (p.designator && p.supplierId) map[p.designator] = p.supplierId;
				if (Object.keys(map).length >= 3) break;
			}
			if (!Object.keys(map).length) return { ok: false, msg: '没有带料号的器件' };
			const first = Object.keys(map)[0];
			const expect = { supplierId: map };
			const anchor = { humanRef: first, fingerprint: { kind: 'part', device: snap.parts.find(pp => pp.designator === first)?.device || '' } as any };
			const lock: Lock = {
				id, type, title: 'BOM 关键料号', strength: 'soft',
				anchor, expect,
				provenance: { how: 'selection', by: 'user', at: nowIso(), note, role: access.role } as any,
				subject: { kind: 'set', members: Object.keys(map).map(r => ({ ref: r, anchor: { humanRef: r, fingerprint: { kind: 'part' } as any }, expect: { supplierId: map[r] } })) },
			};
			return mk(lock, type);
		}

		if (type === 'interface') {
			// 找一个连接器（J/CN/CON 前缀）且有 ≥2 个引脚
			const pinNet: Record<string, string> = {};
			for (const [n, eps] of Object.entries(nets)) for (const e of (eps as string[])) pinNet[e] = n;
			let conn = '';
			let pins: Record<string, string> = {};
			for (const p of snap.parts) {
				if (!/^(J|CN|CON)\d/i.test(p.designator)) continue;
				const mine: Record<string, string> = {};
				for (const key of Object.keys(pinNet)) {
					const [r, pin] = key.split('.');
					if (r === p.designator) mine[pin] = pinNet[key];
				}
				if (Object.keys(mine).length >= 2) { conn = p.designator; pins = mine; break; }
			}
			if (!conn) return { ok: false, msg: '没有找到带引脚定义的连接器' };
			const expect = { connector: conn, pins };
			const anchor = { humanRef: conn, fingerprint: { kind: 'part', device: snap.parts.find(pp => pp.designator === conn)?.device || '' } as any };
			const lock: Lock = {
				id, type, title: `${conn} 接口定义`, strength: 'hard',
				anchor, expect,
				provenance: { how: 'selection', by: 'user', at: nowIso(), note, role: access.role } as any,
				subject: { kind: 'part', members: [{ ref: conn, anchor, expect }] },
			};
			return mk(lock, type);
		}

		if (type === 'power-tree') {
			const rails = Object.keys(nets).filter(n => /VCC|VDD|3V3|1V8|5V0/i.test(n)).slice(0, 5);
			if (!rails.length) return { ok: false, msg: '没有识别到电源网络' };
			const expect = { rails };
			const anchor = { humanRef: 'PCB', fingerprint: { kind: 'board', name: 'PCB' } as any };
			const lock: Lock = {
				id, type, title: '电源树', strength: 'hard',
				anchor, expect,
				provenance: { how: 'selection', by: 'user', at: nowIso(), note, role: access.role } as any,
				subject: { kind: 'board', members: [{ ref: 'PCB', anchor, expect }] },
			};
			return mk(lock, type);
		}

		if (type === 'module') {
			const members = snap.parts.slice(0, 5).map(p => p.designator).filter(Boolean);
			if (!members.length) return { ok: false, msg: '工程里没有器件' };
			const expect = { members };
			const anchor = { humanRef: 'PCB', fingerprint: { kind: 'board', name: 'PCB' } as any };
			const lock: Lock = {
				id, type, title: '模块完整性', strength: 'hard',
				anchor, expect,
				provenance: { how: 'selection', by: 'user', at: nowIso(), note, role: access.role } as any,
				subject: { kind: 'board', members: [{ ref: 'PCB', anchor, expect }] },
			};
			return mk(lock, type);
		}

		if (type === 'attested') {
			const expect = { by: access.role === 'owner' ? 'owner' : access.role, ...(reason ? { note: reason } : {}) };
			const anchor = { humanRef: 'PCB', fingerprint: { kind: 'board', name: 'PCB' } as any };
			const lock: Lock = {
				id, type, title: '已验证戳', strength: 'attested',
				anchor, expect,
				provenance: { how: 'selection', by: 'user', at: nowIso(), note, role: access.role } as any,
				subject: { kind: 'board', members: [{ ref: 'PCB', anchor, expect }] },
			};
			return mk(lock, type);
		}

		if (type === 'claim') {
			const expect = { assert: (reason || '').trim() || '知识包断言（待补充）' };
			const anchor = { humanRef: 'PCB', fingerprint: { kind: 'board', name: 'PCB' } as any };
			const lock: Lock = {
				id, type, title: expect.assert.slice(0, 30), strength: 'advisory',
				anchor, expect,
				provenance: { how: 'selection', by: 'user', at: nowIso(), note, role: access.role } as any,
				subject: { kind: 'board', members: [{ ref: 'PCB', anchor, expect }] },
			};
			return mk(lock, type);
		}

		return { ok: false, msg: `不支持的自动创建类型：${type}` };
	}
	catch (e: any) {
		return { ok: false, msg: `创建失败：${e?.message ?? e}` };
	}
}

export async function createDemoSet(reasonPrefix = '演示：'): Promise<{ created: string[], skipped: string[], errors: string[] }> {
	const out = { created: [] as string[], skipped: [] as string[], errors: [] as string[] };
	try {
		const access0 = currentAccess();
		if (!allowed(access0.role, 'create', access0.mode, 'hard')) {
			out.errors.push(denyReason(access0.role, 'create', 'hard'));
			return out;
		}
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		const snap = await readSnapshotAll();
		const geo = await readPcbGeometryAndReturn({ drc: false });

		const has = (type: string) => doc.locks.some(l => l.type === type);
		const push = (lock: Lock, type: string) => {
			doc.locks.push(lock);
			appendHistory(doc, { action: 'created', lockId: lock.id, by: 'human', note: `${type}（演示集）` });
			out.created.push(type);
		};
		const mkId = () => nextContractId(doc);
		const partWithValue = snap.parts.find(p => p.value && p.designator);
		const twoSame = (() => {
			const byVal: Record<string, PartRec[]> = {};
			for (const p of snap.parts) if (p.value) (byVal[p.value] = byVal[p.value] || []).push(p);
			for (const val of Object.keys(byVal)) if (byVal[val].length >= 2) return { a: byVal[val][0], b: byVal[val][1], val };
			return null;
		})();

		// identity（只约束 value）
		if (!has('identity') || !doc.locks.some(l => l.type === 'identity' && (l.expect as any)?.constrain)) {
			if (partWithValue) {
				const m = memberOf(partWithValue, 'identity', '', { constrain: ['value'] });
				push({
					id: mkId(), type: 'identity', title: `${partWithValue.designator} 同一性（仅值）`, strength: 'hard',
					anchor: m.anchor, expect: m.expect,
					provenance: { how: 'selection', by: 'user', at: nowIso(), note: `${reasonPrefix}只约束参数值（型号/封装变化不报错）`, role: currentAccess().role } as any,
					subject: { kind: 'part', members: [m] },
				}, 'identity(值)');
			}
			else out.errors.push('没有带参数值的器件，跳过 identity(值)');
		}
		else out.skipped.push('identity(值)');

		// presence
		if (!has('presence')) {
			const p1 = snap.parts.find(p => p.designator && p.designator !== partWithValue?.designator) || snap.parts[0];
			if (p1) {
				const m = memberOf(p1, 'presence', '', undefined);
				m.expect = { must: true };
				push({
					id: mkId(), type: 'presence', title: `${p1.designator} 必须存在`, strength: 'hard',
					anchor: m.anchor, expect: m.expect,
					provenance: { how: 'selection', by: 'user', at: nowIso(), note: `${reasonPrefix}该器件不得被删除`, role: currentAccess().role } as any,
					subject: { kind: 'part', members: [m] },
				}, 'presence');
			}
		}
		else out.skipped.push('presence');

		// note
		if (!has('note')) {
			const p2 = partWithValue || snap.parts[0];
			const m = p2 ? memberOf(p2, 'note', '', undefined) : null;
			if (m) m.expect = { text: `${reasonPrefix}布局与丝印保持现状` };
			push({
				id: mkId(), type: 'note', title: '注记：布局与丝印保持现状', strength: 'advisory',
				anchor: m ? m.anchor : { humanRef: 'PCB', fingerprint: { kind: 'board', name: 'PCB' } as any },
				expect: { text: `${reasonPrefix}布局与丝印保持现状` },
				provenance: { how: 'selection', by: 'user', at: nowIso(), note: `${reasonPrefix}仅记录意图，不参与自动判定`, role: currentAccess().role } as any,
				subject: m ? { kind: 'part', members: [m] } : undefined,
			}, 'note');
		}
		else out.skipped.push('note');

		// relation（两个同值器件相等）
		if (!has('relation')) {
			if (twoSame) {
				const ma = memberOf(twoSame.a, 'relation', '', { expr: `${twoSame.a.designator} == ${twoSame.b.designator}`, desc: reasonPrefix + '两个器件参数值相等' });
				const mb = memberOf(twoSame.b, 'relation', '', { expr: `${twoSame.a.designator} == ${twoSame.b.designator}`, desc: reasonPrefix + '两个器件参数值相等' });
				push({
					id: mkId(), type: 'relation', title: `${twoSame.a.designator} == ${twoSame.b.designator}`, strength: 'hard',
					anchor: ma.anchor, expect: ma.expect,
					provenance: { how: 'selection', by: 'user', at: nowIso(), note: `${reasonPrefix}${twoSame.a.designator} 和 ${twoSame.b.designator} 的值应相等（同为 ${twoSame.val}）`, role: currentAccess().role } as any,
					subject: { kind: 'set', members: [ma, mb] },
				}, 'relation');
			}
			else out.errors.push('没有两个同值器件，跳过 relation');
		}
		else out.skipped.push('relation');

		// topology（选一个端点适中的网络）
		if (!has('topology')) {
			const nets = snap.nets || {};
			const pickNet = Object.keys(nets).find(n => nets[n].length >= 2 && nets[n].length <= 8 && n !== 'GND' && n !== 'VCC');
			if (pickNet) {
				const endpoints = nets[pickNet].map(ep => { const i = ep.lastIndexOf('.'); return i > 0 ? [ep.slice(0, i), ep.slice(i + 1)] : [ep, '']; });
				const anchor = { humanRef: pickNet, fingerprint: { kind: 'net', aliases: [], endpoints } as any };
				push({
					id: mkId(), type: 'topology', title: `网络 ${pickNet} 拓扑`, strength: 'hard',
					anchor, expect: { allowAddedPins: false, allowRemovedPins: false },
					provenance: { how: 'selection', by: 'user', at: nowIso(), note: `${reasonPrefix}网络 ${pickNet} 的连接集合不得变化`, role: currentAccess().role } as any,
					subject: { kind: 'net', members: [{ ref: pickNet, anchor, expect: { allowAddedPins: false, allowRemovedPins: false } }] },
				}, 'topology');
			}
			else out.errors.push('没有合适的网络，跳过 topology');
		}
		else out.skipped.push('topology');

		// membership（网络成员）
		if (!has('membership')) {
			const nets = snap.nets || {};
			const netName = Object.keys(nets).find(n => nets[n].length >= 2 && nets[n].length <= 8 && n !== 'GND' && n !== 'VCC');
			if (netName) {
				const pins = nets[netName].map(ep => { const i = ep.lastIndexOf('.'); return [ep.slice(0, i), ep.slice(i + 1)]; });
				const expect = { pins, exact: true };
				const anchor = { humanRef: netName, fingerprint: { kind: 'net', aliases: [], endpoints: pins } as any };
				push({
					id: mkId(), type: 'membership', title: `网络 ${netName} 成员`, strength: 'hard',
					anchor, expect,
					provenance: { how: 'selection', by: 'user', at: nowIso(), note: `${reasonPrefix}网络 ${netName} 的成员集合不得变化（${pins.length} 个端点）`, role: currentAccess().role } as any,
					subject: { kind: 'net', members: [{ ref: netName, anchor, expect }] },
				}, 'membership');
			}
			else out.errors.push('没有合适的网络，跳过 membership');
		}
		else out.skipped.push('membership');

		// decoupling（去耦电容数量）
		if (!has('decoupling')) {
			const nets = snap.nets || {};
			let bestNet = '';
			let bestCaps = 0;
			for (const n of Object.keys(nets)) {
				if (n === 'GND' || n === 'VCC') continue;
				const caps = new Set((nets[n] || []).map(e => e.split('.')[0]).filter(d => /^C\d/i.test(d)));
				// 优先电源网络上、数量适中的去耦电容（1–20）
				if (caps.size >= 1 && caps.size <= 20 && (/VDD|VCC|3V3|1V8|5V0|S0|S3/i.test(n) || !bestNet)) {
					if (caps.size > bestCaps) { bestCaps = caps.size; bestNet = n; }
				}
			}
			if (!bestNet) {
				for (const n of Object.keys(nets)) {
					if (n === 'GND') continue;
					const caps = new Set((nets[n] || []).map(e => e.split('.')[0]).filter(d => /^C\d/i.test(d)));
					if (caps.size > bestCaps) { bestCaps = caps.size; bestNet = n; }
				}
			}
			if (bestNet && bestCaps > 0) {
				const expect = { minCaps: bestCaps };
				const anchor = { humanRef: bestNet, fingerprint: { kind: 'net', name: bestNet } as any };
				push({
					id: mkId(), type: 'decoupling', title: `网络 ${bestNet} 去耦`, strength: 'soft',
					anchor, expect,
					provenance: { how: 'selection', by: 'user', at: nowIso(), note: `${reasonPrefix}网络 ${bestNet} 至少保留 ${bestCaps} 个去耦电容`, role: currentAccess().role } as any,
					subject: { kind: 'net', members: [{ ref: bestNet, anchor, expect }] },
				}, 'decoupling');
			}
			else out.errors.push('没有含电容的网络，跳过 decoupling');
		}
		else out.skipped.push('decoupling');

		// pin-assignment（引脚归属）
		if (!has('pin-assignment')) {
			const nets = snap.nets || {};
			const pinNet: Record<string, string> = {};
			for (const [n, eps] of Object.entries(nets)) for (const e of (eps as string[])) pinNet[e] = n;
			let targetRef = '';
			let pins: Record<string, string> = {};
			for (const p of snap.parts) {
				const mine: Record<string, string> = {};
				for (const key of Object.keys(pinNet)) {
					const [r, pin] = key.split('.');
					if (r === p.designator) mine[pin] = pinNet[key];
				}
				if (Object.keys(mine).length >= 2) { targetRef = p.designator; pins = mine; break; }
			}
			if (targetRef) {
				const expect = { pins };
				const anchor = { humanRef: targetRef, fingerprint: { kind: 'part', device: (snap.parts.find(pp => pp.designator === targetRef)?.device) || '' } as any };
				push({
					id: mkId(), type: 'pin-assignment', title: `${targetRef} 引脚归属`, strength: 'hard',
					anchor, expect,
					provenance: { how: 'selection', by: 'user', at: nowIso(), note: `${reasonPrefix}${targetRef} 的 ${Object.keys(pins).length} 个引脚网络归属不得变化`, role: currentAccess().role } as any,
					subject: { kind: 'part', members: [{ ref: targetRef, anchor, expect }] },
				}, 'pin-assignment');
			}
			else out.errors.push('没有带引脚归属的器件，跳过 pin-assignment');
		}
		else out.skipped.push('pin-assignment');

		// length-budget（选一条有走线长度的网络，上限设为当前 1.5 倍）
		if (!has('length-budget')) {
			const lens: Record<string, number> = (geo && geo.netLengths) || {};
			const pickLenNet = Object.keys(lens).filter(n => n !== 'GND' && n !== 'VCC' && lens[n] > 50).sort((a, b) => lens[b] - lens[a])[0]
				|| Object.keys(lens).find(n => lens[n] > 0);
			if (pickLenNet) {
				const lenMil = lens[pickLenNet];
				const anchor = { humanRef: pickLenNet, fingerprint: { kind: 'net', name: pickLenNet } as any };
				push({
					id: mkId(), type: 'length-budget', title: `网络 ${pickLenNet} 长度预算`, strength: 'soft',
					anchor, expect: { maxMil: Math.ceil(lenMil * 1.5) },
					provenance: { how: 'selection', by: 'user', at: nowIso(), note: `${reasonPrefix}网络 ${pickLenNet} 长度不超过 ${Math.ceil(lenMil * 1.5)} mil（当前 ${lenMil} mil）`, role: currentAccess().role } as any,
					subject: { kind: 'net', members: [{ ref: pickLenNet, anchor, expect: { maxMil: Math.ceil(lenMil * 1.5) } }] },
				}, 'length-budget');
			}
			else out.errors.push('没有带长度的网络，跳过 length-budget');
		}
		else out.skipped.push('length-budget');

		// diff-pair（同前缀的相邻两个网络）
		if (!has('diff-pair')) {
			const lens: Record<string, number> = (geo && geo.netLengths) || {};
			const ddr = Object.keys(lens).filter(n => /^DDR_CH0_D/.test(n)).sort((a, b) => Math.abs(lens[a] - lens[b]) - Math.abs(lens[b] - lens[0]) || 0);
			const pair = (() => {
				const names = Object.keys(lens).filter(n => /DD|DQ|DM/.test(n)).sort((a, b) => lens[a] - lens[b]);
				for (let i = 1; i < names.length; i++) {
					if (names[i - 1].split('_').slice(0, -1).join('_') === names[i].split('_').slice(0, -1).join('_')) return [names[i - 1], names[i]];
				}
				return names.slice(0, 2);
			})();
			if (pair.length === 2) {
				const skew = Math.abs(Number(lens[pair[0]] || 0) - Number(lens[pair[1]] || 0));
				const expect = { members: pair, maxSkewMil: Math.ceil(skew * 1.2) + 10 };
				const anchor = { humanRef: pair[0], fingerprint: { kind: 'net', name: pair[0] } as any };
				push({
					id: mkId(), type: 'diff-pair', title: `差分对 ${pair.join('/')}`, strength: 'hard',
					anchor, expect,
					provenance: { how: 'selection', by: 'user', at: nowIso(), note: `${reasonPrefix}${pair.join(' / ')} 偏斜不超过 ${expect.maxSkewMil} mil`, role: currentAccess().role } as any,
					subject: { kind: 'net', members: [{ ref: pair[0], anchor, expect }] },
				}, 'diff-pair');
			}
			else out.errors.push('没有可配对的网络，跳过 diff-pair');
		}
		else out.skipped.push('diff-pair');

		// geometry-budget（过孔数 / 最长网络）
		if (!has('geometry-budget')) {
			const lens: Record<string, number> = (geo && geo.netLengths) || {};
			const maxLen = Object.values(lens).reduce((m: number, v: any) => Math.max(m, Number(v) || 0), 0);
			const viaCount = Number(geo?.counts?.vias ?? 0);
			const expect = { maxViaCount: viaCount + Math.max(10, Math.ceil(viaCount * 0.1)), maxLengthMil: Math.ceil(maxLen * 1.2) };
			const anchor = { humanRef: 'PCB', fingerprint: { kind: 'board', name: (geo && geo.project) || 'PCB' } as any };
			push({
				id: mkId(), type: 'geometry-budget', title: 'PCB 几何预算', strength: 'soft',
				anchor, expect,
				provenance: { how: 'selection', by: 'user', at: nowIso(), note: `${reasonPrefix}过孔 ≤ ${expect.maxViaCount}、最长网络 ≤ ${expect.maxLengthMil} mil`, role: currentAccess().role } as any,
				subject: { kind: 'board', members: [{ ref: 'PCB', anchor, expect }] },
			}, 'geometry-budget');
		}
		else out.skipped.push('geometry-budget');

		// drc-baseline（当前 DRC 违规数为基线）
		if (!has('drc-baseline')) {
			out.skipped.push('drc-baseline（需要 DRC 数据，请用菜单/面板按需创建）');
		}

		// impedance（当前估算值）
		if (!has('impedance')) {
			if (geo && geo.impedance) {
				const expect = { ohm: geo.impedance.ohm, tolerance: 0.15 };
				const anchor = { humanRef: 'PCB', fingerprint: { kind: 'board', name: geo.project || 'PCB' } as any };
				push({
					id: mkId(), type: 'impedance', title: 'PCB 特征阻抗（近似）', strength: 'soft',
					anchor, expect,
					provenance: { how: 'selection', by: 'user', at: nowIso(), note: `${reasonPrefix}特征阻抗约 ${geo.impedance.ohm}Ω（微带近似）`, role: currentAccess().role } as any,
					subject: { kind: 'board', members: [{ ref: 'PCB', anchor, expect }] },
				}, 'impedance');
			}
			else out.errors.push('缺少叠层/线宽，跳过 impedance');
		}
		else out.skipped.push('impedance');

		const ok = await saveDoc(doc);
		if (!ok) out.errors.push('保存失败（扩展存储与镜像均不可写）');
		return out;
	}
	catch (e: any) {
		out.errors.push(String(e?.message ?? e));
		return out;
	}
}

/** 在当前画布上选中所有被契约锁定的对象（"锁定标记"的可视化：选中+缩放）。 */
export async function selectLockedObjects(): Promise<{ ok: boolean, msg: string }> {
	try {
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		const refs = [...new Set(doc.locks.flatMap(l => subjectMembers(l).map(m => m.ref)).filter(r => r && r !== 'PCB'))];
		if (!refs.length) return { ok: false, msg: '没有可定位的已锁定对象' };

		// 原理图：扫描各页，取命中最多的一页
		const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
		let ids: string[] = [];
		let bestPage: any = null;
		for (const pg of pages) {
			try {
				const tab = await eda.dmt_EditorControl.openDocument(pg.uuid);
				await eda.dmt_EditorControl.activateDocument(tab);
				await eda.dmt_EditorControl.waitForDocumentReady(tab, 3000);
				const comps = await eda.sch_PrimitiveComponent.getAll();
				const hit = (comps || []).filter((c: any) => refs.includes(c.designator)).map((c: any) => c.primitiveId).filter(Boolean);
				if (hit.length > ids.length) { ids = hit; bestPage = pg; }
			}
			catch { /* next */ }
		}

		if (ids.length && bestPage) {
			const tab = await eda.dmt_EditorControl.openDocument(bestPage.uuid);
			await eda.dmt_EditorControl.activateDocument(tab);
			await eda.dmt_EditorControl.waitForDocumentReady(tab, 3000);
			await eda.sch_SelectControl.doSelectPrimitives(ids);
			try { await (eda.dmt_EditorControl as any).zoomToSelectedPrimitives?.(); } catch { /* 可选 */ }
			return { ok: true, msg: `已在原理图「${bestPage.name}」选中 ${ids.length} 个被锁定器件（共 ${refs.length} 个被锁定对象）` };
		}

		// PCB 兜底
		const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
		const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
		await eda.dmt_EditorControl.activateDocument(tab);
		await eda.dmt_EditorControl.waitForDocumentReady(tab, 5000);
		const comps = await eda.pcb_PrimitiveComponent.getAll();
		const pcbIds = (comps || []).filter((c: any) => refs.includes(c.designator)).map((c: any) => c.primitiveId).filter(Boolean);
		if (pcbIds.length) {
			await eda.pcb_SelectControl.doSelectPrimitives(pcbIds);
			try { await (eda.dmt_EditorControl as any).zoomToSelectedPrimitives?.(); } catch { /* 可选 */ }
			return { ok: true, msg: `已在 PCB 选中 ${pcbIds.length} 个被锁定器件` };
		}
		return { ok: false, msg: '画布上没有找到被锁定的器件' };
	}
	catch (e: any) {
		return { ok: false, msg: `选中失败：${e?.message ?? e}` };
	}
}

/** 把现有契约重编号为 LK-0001 起（按创建时间排序），并同步 history 引用。 */
export async function renumberContracts(): Promise<{ ok: boolean, msg: string, mapping: Record<string, string> }> {
	try {
		const access = currentAccess();
		if (!allowed(access.role, 'update', access.mode)) {
			return { ok: false, msg: denyReason(access.role, 'update'), mapping: {} };
		}
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		const ordered = [...doc.locks].sort((a, b) =>
			String(a.provenance?.at ?? '').localeCompare(String(b.provenance?.at ?? '')));
		const mapping: Record<string, string> = {};
		ordered.forEach((l, i) => {
			mapping[l.id] = 'LK-' + String(i + 1).padStart(4, '0');
		});
		for (const l of doc.locks) l.id = mapping[l.id] || l.id;
		for (const h of (doc.history || [])) {
			if (h.lockId && mapping[h.lockId]) h.lockId = mapping[h.lockId];
		}
		appendHistory(doc, { action: 'renumbered', by: access.role, note: `契约 ID 重编号为 LK-xxxx（${doc.locks.length} 条）` });
		const ok = await saveDoc(doc);
		return { ok, msg: ok ? `已重编号 ${doc.locks.length} 条契约` : '保存失败', mapping };
	}
	catch (e: any) {
		return { ok: false, msg: `重编号失败：${e?.message ?? e}`, mapping: {} };
	}
}

const NET_COLOR_KEY = 'cc:netcolors:';

/** 契约涉及的网络（用于着色/高亮）。 */
function netsOfLock(lock: Lock): string[] {
	const exp: any = lock.expect || {};
	const out = new Set<string>();
	const kind = (lock.anchor?.fingerprint as any)?.kind;
	if (kind === 'net' && lock.anchor?.humanRef) out.add(lock.anchor.humanRef);
	if (Array.isArray(exp.nets)) for (const n of exp.nets) out.add(String(n));
	if (Array.isArray(exp.members)) for (const n of exp.members) {
		// diff-pair: members 是网络名；identity: 是对象——只取网络类
		if (lock.type === 'diff-pair') out.add(String(n));
	}
	if (Array.isArray(exp.rails)) for (const n of exp.rails) out.add(String(n));
	if (exp.pins && typeof exp.pins === 'object' && !Array.isArray(exp.pins)) {
		for (const v of Object.values(exp.pins)) if (typeof v === 'string' && v) out.add(v);
	}
	if (lock.type === 'interface' && exp.pins && typeof exp.pins === 'object') {
		for (const v of Object.values(exp.pins)) if (typeof v === 'string' && v) out.add(v);
	}
	return [...out];
}

function colorOfStatus(status: string): { r: number, g: number, b: number, alpha: number } {
	if (status === 'FAIL' || status === 'UNRESOLVED') return { r: 255, g: 60, b: 60, alpha: 255 };
	if (status === 'WARN') return { r: 255, g: 170, b: 0, alpha: 255 };
	return { r: 0, g: 170, b: 90, alpha: 255 };
}

/** 按契约检查结果给涉及的网络上色（持久化到 PCB 数据；可用 clearContractColors 还原）。 */
export async function applyContractColors(): Promise<{ ok: boolean, msg: string, colored?: number }> {
	try {
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		if (!doc.locks.length) return { ok: false, msg: '没有契约可着色' };

		const snapshot: any = await readSnapshotAll();
		if (doc.locks.some(l => ['envelope', 'mounting-hole', 'trace-width', 'length-budget', 'stackup', 'safety-spacing', 'length-match', 'impedance', 'diff-pair', 'geometry-budget', 'drc-baseline', 'keepout', 'placement'].includes(l.type))) {
			snapshot.pcb = await readPcbGeometryAndReturn({ drc: doc.locks.some(l => l.type === 'safety-spacing' || l.type === 'drc-baseline') });
		}
		if (doc.locks.some(l => l.type === 'erc-baseline')) snapshot.erc = await readErcSummary();
		const rows = await evalRows(doc, snapshot);
		const rank: Record<string, number> = { FAIL: 4, UNRESOLVED: 3, WARN: 2, PASS: 1, SKIP: 0 };
		const worst: Record<string, string> = {};
		for (const row of rows) {
			const lock = doc.locks.find(l => l.id === row.lockId);
			if (!lock) continue;
			for (const net of netsOfLock(lock)) {
				if (!worst[net] || (rank[row.status] ?? 0) > (rank[worst[net]] ?? 0)) worst[net] = row.status;
			}
		}
		const nets = Object.keys(worst);
		if (!nets.length) return { ok: false, msg: '契约里没有涉及网络（可着色的只有网络类契约）' };

		// 切到 PCB 才能操作网络颜色
		const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
		if (!pcbs.length) return { ok: false, msg: '工程里没有 PCB' };
		const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
		await eda.dmt_EditorControl.activateDocument(tab);
		await eda.dmt_EditorControl.waitForDocumentReady(tab, 5000);

		// 记录原始颜色（只记第一次，避免清除时丢失原值）
		let saved: Record<string, any> = {};
		try {
			const raw = eda.sys_Storage.getExtensionUserConfig(NET_COLOR_KEY + info.uuid);
			if (raw) saved = typeof raw === 'string' ? JSON.parse(raw) : raw;
		}
		catch { saved = {}; }

		let changed = 0;
		for (const net of nets) {
			if (!saved[net]) {
				let orig: any = null;
				try { orig = await eda.pcb_Net.getNetColor(net); } catch { orig = null; }
				saved[net] = orig || null;
			}
			const ok = await eda.pcb_Net.setNetColor(net, colorOfStatus(worst[net]));
			if (ok) changed++;
		}
		try { await eda.sys_Storage.setExtensionUserConfig(NET_COLOR_KEY + info.uuid, saved); } catch { /* ignore */ }
		return { ok: true, msg: `已按检查结果给 ${changed} 个网络上色（红=Fail/未解析，橙=Warn，绿=Pass）`, colored: changed };
	}
	catch (e: any) {
		return { ok: false, msg: `着色失败：${e?.message ?? e}` };
	}
}

/** 还原 applyContractColors 修改过的网络颜色。 */
export async function clearContractColors(): Promise<{ ok: boolean, msg: string }> {
	try {
		const info = await projectInfo();
		let saved: Record<string, any> = {};
		try {
			const raw = eda.sys_Storage.getExtensionUserConfig(NET_COLOR_KEY + info.uuid);
			if (raw) saved = typeof raw === 'string' ? JSON.parse(raw) : raw;
		}
		catch { saved = {}; }
		const nets = Object.keys(saved);
		if (!nets.length) return { ok: true, msg: '没有需要还原的网络颜色' };

		const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
		if (!pcbs.length) return { ok: false, msg: '工程里没有 PCB' };
		const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
		await eda.dmt_EditorControl.activateDocument(tab);
		await eda.dmt_EditorControl.waitForDocumentReady(tab, 5000);

		let restored = 0;
		for (const net of nets) {
			const ok = await eda.pcb_Net.setNetColor(net, saved[net] || null);
			if (ok) restored++;
		}
		try { await eda.sys_Storage.setExtensionUserConfig(NET_COLOR_KEY + info.uuid, {}); } catch { /* ignore */ }
		return { ok: true, msg: `已还原 ${restored} 个网络的原始颜色` };
	}
	catch (e: any) {
		return { ok: false, msg: `还原失败：${e?.message ?? e}` };
	}
}

export async function getPcbGeometry(withDrc?: boolean): Promise<any> {
	try {
		return { ok: true, geometry: await readPcbGeometryAndReturn({ drc: !!withDrc }) };
	}
	catch (e: any) {
		return { ok: false, msg: `读取 PCB 几何失败：${e?.message ?? e}` };
	}
}

/** 以当前 PCB 状态创建几何类契约（envelope / mounting-hole / trace-width）。 */
export async function createGeometryContract(type: string, reason?: string): Promise<{ ok: boolean, msg: string }> {
	try {
		// 先捕获选区（读几何/切页会丢失选区）
		let preNets: string[] = [];
		let prePlacementRefs: string[] = [];
		if (type === 'placement') {
			try {
				const sel = (await eda.pcb_SelectControl.getAllSelectedPrimitives()) || [];
				const ids = new Set(sel.map((s: any) => s.getState_PrimitiveId?.()).filter(Boolean));
				const comps = (await eda.pcb_PrimitiveComponent.getAll()) || [];
				prePlacementRefs = comps.filter(c => ids.has(c.primitiveId) && c.designator).map(c => c.designator);
			}
			catch { prePlacementRefs = []; }
		}
		if (type === 'length-match') {
			try {
				const sel = (await eda.pcb_SelectControl.getAllSelectedPrimitives()) || [];
				const ids = new Set(sel.map((s: any) => s.getState_PrimitiveId?.()).filter(Boolean));
				const allLines = (await eda.pcb_PrimitiveLine.getAll()) || [];
				preNets = [...new Set(allLines.filter(l => ids.has(l.primitiveId) && l.net).map(l => String(l.net)))];
			}
			catch { preNets = []; }
		}

		const geo = await readPcbGeometryAndReturn({ drc: type === 'safety-spacing' || type === 'drc-baseline' });
		if (!geo) return { ok: false, msg: '工程里没有 PCB' };

		let expect: any = null;
		if (type === 'envelope' && geo.bbox) expect = { width: geo.bbox.width, height: geo.bbox.height, tolerance: 0.05 };
		if (type === 'mounting-hole' && geo.mountingHoles) {
			const allHoles = geo.mountingHoles.holes || [];
			if (!geo.mountingHoles.count) {
				return { ok: false, msg: '没有识别到安装孔（要求孔径 ≥ 2mm 的焊盘/孔，或 Multi-Layer 上的圆形填充）' };
			}

			// 若 PCB 里选中了某个/某些孔，只约束选中的那些
			let holes = allHoles;
			let selectedNote = '';
			try {
				const sel = (await eda.pcb_SelectControl.getAllSelectedPrimitives()) || [];
				const ids = new Set(sel.map((s: any) => s.getState_PrimitiveId?.()).filter(Boolean));
				const picked = allHoles.filter((h: any) => ids.has(h.id));
				if (picked.length) {
					holes = picked;
					selectedNote = '（仅约束选中的 ' + picked.length + ' 个孔）';
				}
			}
			catch { /* 未选中也没关系，退化为全部 */ }

			const ds = holes.map((h: any) => h.d);
			expect = {
				count: holes.length,
				...(ds.length ? { minDiameter: Math.min(...ds), maxDiameter: Math.max(...ds) } : {}),
				holes,
				tolerance: 0.5,
			};
			if (selectedNote) {
				// 记到理由里，便于审计
				if (reason) reason = reason + selectedNote;
				else reason = selectedNote.replace(/^（|）$/g, '');
			}
		}
		if (type === 'trace-width' && geo.traceWidth) expect = { min: geo.traceWidth.min, max: geo.traceWidth.max };
		if (type === 'stackup' && geo.stackup) {
			expect = { layers: geo.stackup.copperLayers, thicknessMm: geo.stackup.totalThickness };
		}
		if (type === 'safety-spacing') {
			expect = { minMm: 0.2 };
		}
		if (type === 'length-match') {
			if (preNets.length < 2) {
				return { ok: false, msg: '等长组需要先选中至少 2 个网络（在 PCB 里选中相关走线）' };
			}
			expect = { nets: preNets, toleranceMm: 5 };
		}
		if (type === 'placement') {
			const refs = prePlacementRefs;
			if (!refs.length) return { ok: false, msg: '空间锚定需要先在 PCB 里选中器件' };
			const out: Lock[] = [];
			for (const ref of refs) {
				const pos = (geo.positions || {})[ref];
				if (!pos) continue;
				const expect = { x: pos.x, y: pos.y, rotation: pos.rot, tolMm: 0.5 };
				const anchor = { humanRef: ref, fingerprint: { kind: 'part', device: (readPartsOfSnapshot(ref)) || '' } as any };
				out.push({
					id: nextContractId({ locks: [...doc.locks, ...out] }), type: 'placement', title: `${ref} 位置`, strength: 'hard',
					anchor, expect,
					provenance: { how: 'selection', by: 'user', at: nowIso(), note: (reason || '').trim() || `位置锁定 (${pos.x}, ${pos.y}) mm`, role: currentAccess().role } as any,
					subject: { kind: 'part', members: [{ ref, anchor, expect }] },
				});
			}
			if (!out.length) return { ok: false, msg: '找不到选中器件的位置数据' };
			const info = await projectInfo();
			const doc = await loadDocAsync(info.uuid, info.name);
			for (const l of out) doc.locks.push(l);
			appendHistory(doc, { action: 'created', lockId: out[0].id, by: currentAccess().role, note: `placement ×${out.length}` });
			const ok = await saveDoc(doc);
			return { ok, msg: ok ? `已创建 ${out.length} 条空间锚定契约` : '保存失败' };
		}

		if (type === 'keepout') {
			const regs: any[] = geo.regions || [];
			let pick = regs.find(r => r.name && r.type === 2) || regs.find(r => r.name && r.type === 5) || regs.find(r => r.name);
			if (!pick) return { ok: false, msg: '没有带名称的禁布/约束区域' };
			expect = { region: pick.name, ruleType: pick.type };
		}

		if (type === 'impedance') {
			if (!geo.impedance) return { ok: false, msg: '缺少叠层/线宽数据，无法创建阻抗契约' };
			expect = { ohm: geo.impedance.ohm, tolerance: 0.15 };
		}
		if (type === 'diff-pair') {
			const lens: Record<string, number> = geo.netLengths || {};
			const names = Object.keys(lens).sort((a, b) => lens[a] - lens[b]);
			let pair: string[] = [];
			for (let i = 1; i < names.length; i++) {
				const pa = names[i - 1].split('_').slice(0, -1).join('_');
				const pb = names[i].split('_').slice(0, -1).join('_');
				if (pa && pa === pb) { pair = [names[i - 1], names[i]]; break; }
			}
			if (pair.length !== 2) return { ok: false, msg: '没有找到可配对的网络（需要两条同前缀网络）' };
			const skew = Math.abs(lens[pair[0]] - lens[pair[1]]);
			expect = { members: pair, maxSkewMil: Math.ceil(skew * 1.2) + 10 };
		}
		if (type === 'geometry-budget') {
			const lens: Record<string, number> = geo.netLengths || {};
			const maxLen = Object.values(lens).reduce((m: number, v: any) => Math.max(m, Number(v) || 0), 0);
			const viaCount = Number(geo.counts?.vias ?? 0);
			expect = { maxViaCount: viaCount + Math.max(10, Math.ceil(viaCount * 0.1)), maxLengthMil: Math.ceil(maxLen * 1.2) };
		}
		if (type === 'drc-baseline') {
			expect = { maxNewViolations: Number(geo.drc?.totalCount ?? 0) };
		}

		if (!expect) return { ok: false, msg: `当前 PCB 没有可用于 ${type} 的几何数据` };

		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		const access = currentAccess();
		if (!allowed(access.role, 'create', access.mode, 'hard')) {
			return { ok: false, msg: denyReason(access.role, 'create', 'hard') };
		}

		const id = nextContractId(doc);
		const lock: Lock = {
			id,
			type,
			title: `PCB ${type}`,
			strength: 'hard',
			anchor: { humanRef: 'PCB', fingerprint: { kind: 'board', name: geo.project || 'PCB' } as any },
			expect,
			provenance: { how: 'selection', by: 'user', at: nowIso(), note: (reason || '').trim() || '由当前 PCB 几何创建', role: access.role } as any,
			subject: { kind: 'board', members: [{ ref: 'PCB', anchor: { humanRef: 'PCB', fingerprint: { kind: 'board', name: geo.project || 'PCB' } as any }, expect }] },
		};

		doc.locks.push(lock);
		appendHistory(doc, { action: 'created', lockId: id, by: access.role, note: `PCB ${type}${reason ? '：' + reason : ''}` });
		const ok = await saveDoc(doc);
		return { ok, msg: ok ? `已创建 ${type} 契约（${JSON.stringify(expect)}）` : '保存失败' };
	}
	catch (e: any) {
		return { ok: false, msg: `创建几何契约失败：${e?.message ?? e}` };
	}
}

async function evalRows(doc: ContractDoc, snapshot: { parts: PartRec[], nets: Record<string, string[]>, pcb?: any }): Promise<EvalRow[]> {
	const rows: EvalRow[] = [];

	for (const lock of doc.locks) {
		if ((lock as any).enabled === false) continue;

		const members = subjectMembers(lock);
		const target = members.map(m => m.ref).filter(Boolean).join('+');
		const base = { lockId: lock.id, type: lock.type, target, strength: lock.strength };
		const kindOf = (members[0]?.anchor?.fingerprint as any)?.kind;

		if (lock.type === 'diff-pair') {
			const geo = snapshot.pcb;
			if (!geo) { rows.push({ ...base, status: 'SKIP', detail: '没有 PCB 几何数据' }); continue; }
			const lens = geo.netLengths || {};
			const exp: any = lock.expect || {};
			const members: string[] = exp.members || [];
			if (members.length < 2) { rows.push({ ...base, status: 'SKIP', detail: 'expect.members 需要 2 个网络' }); continue; }
			const missing = members.filter(n => lens[n] === undefined || lens[n] === null);
			if (missing.length) { rows.push({ ...base, status: 'UNRESOLVED', detail: `网络没有走线长度：${missing.join(', ')}` }); continue; }
			const skew = Math.abs(Number(lens[members[0]]) - Number(lens[members[1]]));
			const maxSkew = Number(exp.maxSkewMil ?? 50);
			rows.push(skew > maxSkew
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `${members[0]} vs ${members[1]} 偏斜 ${skew.toFixed(1)} mil > ${maxSkew} mil` }
				: { ...base, status: 'PASS', detail: `差分对偏斜 ${skew.toFixed(1)} mil ≤ ${maxSkew} mil` });
			continue;
		}

		if (lock.type === 'geometry-budget') {
			const geo = snapshot.pcb;
			if (!geo) { rows.push({ ...base, status: 'SKIP', detail: '没有 PCB 几何数据' }); continue; }
			const exp: any = lock.expect || {};
			const bad: string[] = [];
			const viaCount = Number(geo.counts?.vias ?? 0);
			if (exp.maxViaCount != null && viaCount > Number(exp.maxViaCount)) bad.push(`过孔 ${viaCount} > 上限 ${exp.maxViaCount}`);
			const lens: Record<string, number> = geo.netLengths || {};
			const maxLen = Object.values(lens).reduce((m: number, v: any) => Math.max(m, Number(v) || 0), 0);
			if (exp.maxLengthMil != null && maxLen > Number(exp.maxLengthMil)) bad.push(`最长网络 ${maxLen.toFixed(0)} mil > 上限 ${exp.maxLengthMil}`);
			rows.push(bad.length
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: bad.join('，') }
				: { ...base, status: 'PASS', detail: `过孔 ${viaCount} 个，最长网络 ${maxLen.toFixed(0)} mil（在预算内）` });
			continue;
		}

		if (lock.type === 'drc-baseline') {
			const geo = snapshot.pcb;
			if (!geo) { rows.push({ ...base, status: 'SKIP', detail: '没有 PCB 几何数据' }); continue; }
			if (!geo.drc) { rows.push({ ...base, status: 'SKIP', detail: '没有 DRC 结果' }); continue; }
			const exp: any = lock.expect || {};
			const maxNew = Number(exp.maxNewViolations ?? 0);
			const total = Number(geo.drc.totalCount ?? 0);
			rows.push(total > maxNew
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `DRC 违规 ${total} 条 > 允许新增 ${maxNew}` }
				: { ...base, status: 'PASS', detail: `DRC 违规 ${total} 条 ≤ 允许 ${maxNew}` });
			continue;
		}

		if (lock.type === 'stackup') {
			const geo = snapshot.pcb;
			if (!geo) { rows.push({ ...base, status: 'SKIP', detail: '没有 PCB 几何数据' }); continue; }
			const st = geo.stackup;
			if (!st) { rows.push({ ...base, status: 'SKIP', detail: 'PCB 缺少叠层数据' }); continue; }
			const exp: any = lock.expect || {};
			const bad: string[] = [];
			const wantLayers = exp.layers ?? exp.copperLayers;
			if (wantLayers != null && Number(st.copperLayers) !== Number(wantLayers)) bad.push(`铜层数 ${wantLayers} → ${st.copperLayers}`);
			if (exp.thicknessMm != null && st.totalThickness != null && Math.abs(Number(st.totalThickness) - Number(exp.thicknessMm)) > 0.05) bad.push(`板厚 ${exp.thicknessMm} → ${st.totalThickness} mm`);
			rows.push(bad.length
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: bad.join('，') }
				: { ...base, status: 'PASS', detail: `叠层 ${st.copperLayers} 层铜（总 ${st.layerCount} 层，板厚 ${st.totalThickness} mm）` });
			continue;
		}

		if (lock.type === 'safety-spacing') {
			const geo = snapshot.pcb;
			if (!geo) { rows.push({ ...base, status: 'SKIP', detail: '没有 PCB 几何数据' }); continue; }
			if (!geo.drc) { rows.push({ ...base, status: 'SKIP', detail: '没有 DRC 结果' }); continue; }
			const v: string[] = geo.drc.spacingViolations || [];
			rows.push(v.length
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `DRC 间距违规 ${v.length} 条：${v[0]}` }
				: { ...base, status: 'PASS', detail: 'DRC 未报告间距类违规' });
			continue;
		}

		if (lock.type === 'length-match') {
			const geo = snapshot.pcb;
			if (!geo) { rows.push({ ...base, status: 'SKIP', detail: '没有 PCB 几何数据' }); continue; }
			const lens = geo.netLengths || {};
			const exp: any = lock.expect || {};
			const nets: string[] = exp.nets || [];
			if (nets.length < 2) { rows.push({ ...base, status: 'SKIP', detail: '等长组至少需要 2 个网络' }); continue; }
			const missing = nets.filter(n => lens[n] === undefined || lens[n] === null);
			if (missing.length) { rows.push({ ...base, status: 'UNRESOLVED', detail: `网络没有走线长度：${missing.join(', ')}` }); continue; }
			const mm: Record<string, number> = {};
			for (const n of nets) mm[n] = Math.round(Number(lens[n]) * 0.0254 * 10) / 10;
			const vals = nets.map(n => mm[n]);
			const spread = Math.max(...vals) - Math.min(...vals);
			const tol = Number(exp.toleranceMm ?? 5);
			const detail = nets.map(n => `${n}=${mm[n]}mm`).join('，');
			rows.push(spread > tol + 1e-6
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `长度差 ${spread.toFixed(1)}mm > 容差 ${tol}mm（${detail}）` }
				: { ...base, status: 'PASS', detail: `长度差 ${spread.toFixed(1)}mm ≤ 容差 ${tol}mm（${detail}）` });
			continue;
		}

		if (lock.type === 'impedance') {
			const geo = snapshot.pcb;
			if (!geo) { rows.push({ ...base, status: 'SKIP', detail: '没有 PCB 几何数据' }); continue; }
			const exp: any = lock.expect || {};
			const pn: string[] = Array.isArray(exp.nets) ? exp.nets.map(String).filter(Boolean) : [];
			if (pn.length) {
				// v0.29：按网络/差分对阻抗 —— 数据源由设置里「近似 / 真实数据」选择
				const cfg = loadImpedanceConfig();
				const isDiff = exp.mode === 'diff' || pn.length >= 2;
				let got: number | null = null;
				let src = '';
				const ov: any = (geo as any).__impOverride;
				if (ov && ov[pn[0]] != null) { got = Number(ov[pn[0]]); src = 'DRILL 注入'; }
				if (got == null && cfg.mode === 'real') {
					const tv = impTableLookup(cfg.table, pn);
					if (tv != null) { got = tv; src = '板厂/实测表'; }
				}
				if (got == null) {
					const hw: any = (geo as any).netWidths && (geo as any).netWidths[pn[0]];
					if (hw) {
						let bw = '', bn = -1;
						for (const k of Object.keys(hw)) if (Number(hw[k]) > bn) { bn = Number(hw[k]); bw = k; }
						const w = Number(bw);
						const useCfg = cfg.mode === 'real';
						const er = Number(useCfg ? cfg.er : ((geo as any).impedance && (geo as any).impedance.er) || cfg.er) || 4.5;
						const hh = Number(useCfg ? cfg.hMm : ((geo as any).impedance && (geo as any).impedance.h) || cfg.hMm) || 0.105;
						const tt = Number(useCfg ? cfg.tMm : ((geo as any).impedance && (geo as any).impedance.t) || cfg.tMm) || 0.035;
						const ratio = 5.98 * hh / (0.8 * Math.max(0.05, w) + tt);
						if (w > 0 && ratio > 1.05) {
							const z0 = (87 / Math.sqrt(er + 1.41)) * Math.log(ratio);
							if (isDiff) {
								const kk = 1 - 0.48 * Math.exp(-0.96 * (Number(cfg.sMm) || 0.203) / hh);
								got = Math.round(z0 * 2 * kk * 10) / 10;
								src = cfg.mode === 'real' ? 'FR4 参数差分近似' : '微带+边耦合近似';
							}
							else { got = Math.round(z0 * 10) / 10; src = cfg.mode === 'real' ? 'FR4 参数微带近似' : '微带近似'; }
						}
					}
				}
				if (got == null) { rows.push({ ...base, status: 'SKIP', detail: `${pn.join('/')} 没有阻抗数据（可在设置里填「板厂/实测阻抗表」）` }); continue; }
				const want = Number(exp.ohm ?? (isDiff ? 100 : 50));
				const tol = Number(exp.tolerance ?? 0.1);
				const ok = Math.abs(got - want) <= want * tol + 1e-6;
				rows.push({ ...base, status: ok ? 'PASS' : (lock.strength === 'advisory' ? 'WARN' : 'FAIL'),
					detail: `${pn.join('/')}：${src} ${got}Ω ${ok ? '≤' : '>'} 约定 ${want}Ω ±${Math.round(tol * 100)}%` });
				continue;
			}
			const imp = geo.impedance;
			if (!imp || imp.ohm == null) { rows.push({ ...base, status: 'SKIP', detail: '缺少叠层/线宽，无法估算阻抗' }); continue; }
			const want = Number(exp.ohm ?? 50);
			const got = Number(imp.ohm);
			const tol = Number(exp.tolerance ?? 0.15);
			rows.push(Math.abs(got - want) > want * tol + 1e-6
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `估算阻抗 ${got}Ω 与约定 ${want}Ω 偏差（近似微带模型）` }
				: { ...base, status: 'PASS', detail: `估算阻抗 ${got}Ω（约定 ${want}Ω，近似微带模型）` });
			continue;
		}

		if (lock.type === 'length-budget') {
			const geo = snapshot.pcb;
			if (!geo) { rows.push({ ...base, status: 'SKIP', detail: '没有 PCB 几何数据' }); continue; }
			const net = (lock.anchor.fingerprint as any)?.name || lock.anchor.humanRef || '';
			const got = (geo.netLengths || {})[net];
			if (got === undefined || got === null) {
				rows.push({ ...base, status: 'UNRESOLVED', detail: `网络 ${net} 没有走线长度` });
				continue;
			}
			const exp: any = lock.expect || {};
			const bad: string[] = [];
			if (exp.maxMil != null && got > Number(exp.maxMil) + 1e-6) bad.push(`长度 ${got} mil > 上限 ${exp.maxMil} mil`);
			if (exp.minMil != null && got < Number(exp.minMil) - 1e-6) bad.push(`长度 ${got} mil < 下限 ${exp.minMil} mil`);
			rows.push(bad.length
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: bad.join('，') }
				: { ...base, status: 'PASS', detail: `网络 ${net} 长度 ${got} mil 在预算内` });
			continue;
		}

		if (lock.type === 'placement') {
			const geo = snapshot.pcb;
			if (!geo) { rows.push({ ...base, status: 'SKIP', detail: '没有 PCB 几何数据' }); continue; }
			const pos = (geo.positions || {})[lock.anchor.humanRef || ''];
			if (!pos) { rows.push({ ...base, status: 'UNRESOLVED', detail: `PCB 上找不到 ${lock.anchor.humanRef}` }); continue; }
			const exp: any = lock.expect || {};
			const tol = Number(exp.tolMm ?? exp.toleranceMm ?? 0.5);
			const bad: string[] = [];
			if (exp.x != null && Math.abs(Number(pos.x) - Number(exp.x)) > tol) bad.push(`X ${exp.x} → ${pos.x} mm`);
			if (exp.y != null && Math.abs(Number(pos.y) - Number(exp.y)) > tol) bad.push(`Y ${exp.y} → ${pos.y} mm`);
			if (exp.rotation != null && Math.abs((Number(pos.rot) - Number(exp.rotation) + 360) % 360) > 1 && Math.abs((Number(exp.rotation) - Number(pos.rot) + 360) % 360) > 1) {
				bad.push(`旋转 ${exp.rotation} → ${pos.rot}`);
			}
			rows.push(bad.length
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: bad.join('，') }
				: { ...base, status: 'PASS', detail: `${lock.anchor.humanRef} 位置 (${pos.x}, ${pos.y}) mm 未移动（容差 ${tol}mm）` });
			continue;
		}

		if (['envelope', 'mounting-hole', 'trace-width'].includes(lock.type)) {
			const geo = snapshot.pcb;
			if (!geo) { rows.push({ ...base, status: 'SKIP', detail: '没有 PCB 几何数据' }); continue; }

			const exp: any = lock.expect || {};
			if (lock.type === 'envelope') {
				if (!geo.bbox) { rows.push({ ...base, status: 'SKIP', detail: 'PCB 缺少外包络' }); continue; }
				const tol = Number(exp.tolerance ?? 0.05);
				const bad: string[] = [];
				for (const [k, label] of [['width', '宽'], ['height', '高']] as const) {
					const want = exp[k];
					const got = geo.bbox[k];
					if (want == null || got == null) continue;
					if (Math.abs(got - want) > Math.abs(want) * tol + 1e-6) bad.push(`${label} ${want} → ${got}`);
				}
				rows.push(bad.length
					? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: bad.join('，') }
					: { ...base, status: 'PASS', detail: `外包络 ${geo.bbox.width}×${geo.bbox.height} mm 在容差内` });
				continue;
			}
			if (lock.type === 'mounting-hole') {
				const hs = geo.mountingHoles || { count: 0, diameters: [], holes: [] };
				const bad: string[] = [];
				if (Number(exp.count ?? 0) !== Number(hs.count)) bad.push(`安装孔数量 ${exp.count} → ${hs.count}`);

				const ds: number[] = hs.diameters || [];
				if (exp.minDiameter != null && ds.length && Math.min(...ds) < Number(exp.minDiameter) - 1e-6) bad.push(`孔径 ${Math.min(...ds)} < 下限 ${exp.minDiameter}`);
				if (exp.maxDiameter != null && ds.length && Math.max(...ds) > Number(exp.maxDiameter) + 1e-6) bad.push(`孔径 ${Math.max(...ds)} > 上限 ${exp.maxDiameter}`);

				// 位置：按"约定孔位与当前孔位一一匹配"，允许 tolerance（默认 0.5mm）
				const wantHoles: any[] = Array.isArray(exp.holes) ? exp.holes : [];
				const gotHoles: any[] = Array.isArray(hs.holes) ? hs.holes : [];
				if (wantHoles.length && gotHoles.length) {
					const tol = Number(exp.tolerance ?? 0.5);
					if (wantHoles.length !== gotHoles.length) {
						bad.push(`安装孔数量 ${wantHoles.length} → ${gotHoles.length}`);
					}
					else {
						const moved: number[] = [];
						for (let i = 0; i < wantHoles.length; i++) {
							const w = wantHoles[i];
							const g = gotHoles[i];
							const dist = Math.hypot(Number(g.x) - Number(w.x), Number(g.y) - Number(w.y));
							if (dist > tol + 1e-6) moved.push(Math.round(dist * 100) / 100);
							if (w.d != null && g.d != null && Math.abs(Number(g.d) - Number(w.d)) > 1e-6) {
								bad.push(`孔径 ${w.d} → ${g.d}`);
							}
						}
						if (moved.length) bad.push(`孔位偏移 ${moved.join('/')} mm（容差 ${tol}mm）`);
					}
				}

				rows.push(bad.length
					? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: bad.join('，') }
					: { ...base, status: 'PASS', detail: `安装孔 ${hs.count} 个（孔径 ${ds.join('/')}，孔位一致）` });
				continue;
			}
			if (lock.type === 'trace-width') {
				const tw = geo.traceWidth;
				if (!tw) { rows.push({ ...base, status: 'SKIP', detail: 'PCB 缺少线宽数据' }); continue; }
				const bad: string[] = [];
				if (exp.min != null && tw.min < Number(exp.min) - 1e-6) bad.push(`最小线宽 ${tw.min} < 下限 ${exp.min}`);
				if (exp.max != null && tw.max > Number(exp.max) + 1e-6) bad.push(`最大线宽 ${tw.max} > 上限 ${exp.max}`);
				rows.push(bad.length
					? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: bad.join('，') }
					: { ...base, status: 'PASS', detail: `线宽区间 ${tw.min}~${tw.max} mm` });
				continue;
			}
		}

		if (lock.type === 'relation') {
			const expr = String((lock.expect as any)?.expr || '').trim();
			if (!expr) { rows.push({ ...base, status: 'SKIP', detail: '契约未填写表达式' }); continue; }
			const r = evalRelationExpr(expr, snapshot.parts);
			rows.push({ ...base, status: r.status, detail: r.detail });
			continue;
		}

		if (lock.type === 'membership') {
			const netName = lock.anchor.humanRef || '';
			const have = snapshot.nets[netName];
			if (!have) { rows.push({ ...base, status: 'UNRESOLVED', detail: `网络 ${netName} 不存在` }); continue; }
			const exp: any = lock.expect || {};
			const pins: string[] = (exp.pins || []).map((p: any[]) => `${p[0]}.${p[1]}`);
			if (!pins.length) { rows.push({ ...base, status: 'SKIP', detail: 'expect.pins 为空' }); continue; }
			const haveSet = new Set(have);
			const missing = pins.filter(p => !haveSet.has(p));
			const extra = have.filter(p => !pins.includes(p));
			const bad: string[] = [];
			if (missing.length) bad.push(`缺少 ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ' …' : ''}`);
			if (exp.exact !== false && extra.length) bad.push(`多出 ${extra.slice(0, 3).join(', ')}${extra.length > 3 ? ' …' : ''}`);
			rows.push(bad.length
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `网络 ${netName} 成员变化：${bad.join('；')}` }
				: { ...base, status: 'PASS', detail: `网络 ${netName} 成员一致（${pins.length} 个端点）` });
			continue;
		}

		if (lock.type === 'decoupling') {
			const netName = lock.anchor.humanRef || '';
			const have = snapshot.nets[netName];
			if (!have) { rows.push({ ...base, status: 'UNRESOLVED', detail: `网络 ${netName} 不存在` }); continue; }
			const need = Number((lock.expect as any)?.minCaps ?? 0);
			const caps = [...new Set(have.map(e => e.split('.')[0]).filter(d => /^C\d/i.test(d)))];
			rows.push(caps.length < need
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `网络 ${netName} 去耦电容 ${caps.length} < 要求 ${need}（${caps.join('/')}）` }
				: { ...base, status: 'PASS', detail: `网络 ${netName} 去耦电容 ${caps.length} 个 ≥ 要求 ${need}` });
			continue;
		}

		if (lock.type === 'pin-assignment') {
			const ref = lock.anchor.humanRef || '';
			const exp: any = lock.expect || {};
			const pins = exp.pins || {};
			const keys = Object.keys(pins);
			if (!keys.length) { rows.push({ ...base, status: 'SKIP', detail: 'expect.pins 为空' }); continue; }
			const netOf = (ref2: string, pin: string): string | undefined => {
				for (const [n, eps] of Object.entries(snapshot.nets)) {
					if ((eps as string[]).includes(`${ref2}.${pin}`)) return n;
				}
				return undefined;
			};
			const bad: string[] = [];
			for (const pin of keys) {
				const got = netOf(ref, pin) || '(未连接)';
				if (String(got) !== String(pins[pin])) bad.push(`${pin}: ${pins[pin]} → ${got}`);
			}
			rows.push(bad.length
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `${ref} 引脚归属变化：${bad.join('，')}` }
				: { ...base, status: 'PASS', detail: `${ref} 的 ${keys.length} 个引脚归属一致` });
			continue;
		}

		if (lock.type === 'interface') {
			const exp: any = lock.expect || {};
			const conn = exp.connector || lock.anchor.humanRef || '';
			const pins: Record<string, string> = exp.pins && typeof exp.pins === 'object' ? exp.pins : {};
			const keys = Object.keys(pins);
			if (!conn || !keys.length) { rows.push({ ...base, status: 'SKIP', detail: '接口契约需要 connector 与 pins' }); continue; }
			const netOf = (pin: string): string | undefined => {
				for (const [n, eps] of Object.entries(snapshot.nets)) {
					if ((eps as string[]).includes(`${conn}.${pin}`)) return n;
				}
				return undefined;
			};
			const bad: string[] = [];
			for (const pin of keys) {
				const got = netOf(pin) || '(未连接)';
				if (String(got) !== String(pins[pin])) bad.push(`${pin}: ${pins[pin]} → ${got}`);
			}
			rows.push(bad.length
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `${conn} 接口定义变化：${bad.join('，')}` }
				: { ...base, status: 'PASS', detail: `${conn} 的 ${keys.length} 个引脚定义一致` });
			continue;
		}

		if (lock.type === 'power-tree') {
			const exp: any = lock.expect || {};
			const rails: string[] = exp.rails || [];
			if (!rails.length) { rows.push({ ...base, status: 'SKIP', detail: '未声明 rails（电源轨列表）' }); continue; }
			const missing = rails.filter(r => !snapshot.nets[r]);
			if (missing.length) {
				rows.push({ ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `缺少电源轨：${missing.join(', ')}` });
				continue;
			}
			rows.push({ ...base, status: 'PASS', detail: `电源轨 ${rails.length} 条均存在（域间直连未校验）` });
			continue;
		}

		if (lock.type === 'module') {
			const exp: any = lock.expect || {};
			const mem: string[] = exp.members || [];
			if (!mem.length) { rows.push({ ...base, status: 'SKIP', detail: 'expect.members 为空' }); continue; }
			const refs = new Set(snapshot.parts.map(p => p.designator));
			const netsSet = new Set(Object.keys(snapshot.nets || {}));
			const missing = mem.filter(m => !refs.has(m) && !netsSet.has(m));
			rows.push(missing.length
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `模块成员缺失：${missing.join(', ')}` }
				: { ...base, status: 'PASS', detail: `模块成员存在 ${mem.length}/${mem.length}${exp.allowNew === false ? '（allowNew 未校验）' : ''}` });
			continue;
		}

		if (lock.type === 'attested') {
			const exp: any = lock.expect || {};
			rows.push({ ...base, status: 'PASS', detail: `已验证戳：${exp.by || ''}${exp.note ? '（' + exp.note + '）' : ''}` });
			continue;
		}

		if (lock.type === 'claim') {
			const exp: any = lock.expect || {};
			rows.push({ ...base, status: 'PASS', detail: `知识断言：${String(exp.assert || '').slice(0, 80)}` });
			continue;
		}

		if (lock.type === 'keepout') {
			const geo = snapshot.pcb;
			if (!geo) { rows.push({ ...base, status: 'SKIP', detail: '没有 PCB 几何数据' }); continue; }
			const regs: any[] = geo.regions || [];
			const exp: any = lock.expect || {};
			const want = String(exp.region || exp.regionName || '').trim();
			if (!want) { rows.push({ ...base, status: 'SKIP', detail: 'expect.region（区域名称）为空' }); continue; }
			const hit = regs.find(r => r.name === want || r.id === want);
			if (!hit) {
				rows.push({ ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `找不到区域 ${want}（可能被删除或改名）` });
				continue;
			}
			if (exp.ruleType != null && Number(hit.type) !== Number(exp.ruleType)) {
				rows.push({ ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `区域 ${hit.name} 规则类型 ${exp.ruleType} → ${hit.type}` });
				continue;
			}
			const typeName: Record<string, string> = { 2: '禁止元件', 5: '禁止布线', 6: '禁止填充', 7: '禁止铺铜', 8: '禁止内电层', 9: '约束区域' };
			rows.push({ ...base, status: 'PASS', detail: `区域 ${hit.name} 存在（${typeName[String(hit.type)] || ('规则 ' + hit.type)}，层 ${hit.layer}，${hit.polyLen} 个顶点）；未做几何侵入分析` });
			continue;
		}

		if (lock.type === 'bom') {
			const exp: any = lock.expect || {};
			if (exp.maxUnitPrice != null || exp.minStock != null) {
				rows.push({ ...base, status: 'SKIP', detail: '需要价格/库存数据（API 未提供）；当前只支持 supplierId（关键料号）校验' });
				continue;
			}
			let map: Record<string, string> = {};
			if (exp.supplierId && typeof exp.supplierId === 'object') map = exp.supplierId;
			else if (typeof exp.supplierId === 'string' && lock.anchor.humanRef) map = { [lock.anchor.humanRef]: exp.supplierId };
			const keys = Object.keys(map);
			if (!keys.length) { rows.push({ ...base, status: 'SKIP', detail: 'expect.supplierId 为空（需 {位号: 料号} 映射）' }); continue; }
			const bad: string[] = [];
			for (const ref of keys) {
				const hit = snapshot.parts.find(x => x.designator === ref);
				if (!hit) { bad.push(`${ref} 不存在`); continue; }
				if (String(hit.supplierId || '') !== String(map[ref])) bad.push(`${ref}: ${map[ref]} → ${hit.supplierId || '(空)'}`);
			}
			rows.push(bad.length
				? { ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `关键料号变化：${bad.join('，')}` }
				: { ...base, status: 'PASS', detail: `${keys.length} 个关键料的料号一致（${keys.join(', ')}）；未校验价格/库存` });
			continue;
		}

		if (lock.type === 'erc-baseline') {
			const erc = (snapshot as any).erc;
			if (!erc) { rows.push({ ...base, status: 'SKIP', detail: '没有 ERC 结果（sch_Drc.check 不可用或返回非数组）' }); continue; }
			const exp: any = lock.expect || {};
			if (exp.baselineCount == null) { rows.push({ ...base, status: 'SKIP', detail: '未设置 baselineCount（请重新创建或审批基线）' }); continue; }
			const baselineN = Number(exp.baselineCount);
			const allow = Number(exp.maxNewViolations ?? 0);
			const newCount = erc.total - baselineN;
			if (newCount > allow) {
				rows.push({ ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: `ERC 违规 ${erc.total} > 基线 ${baselineN} + 允许 ${allow}（新增 ${newCount}；error ${erc.errors} / warn ${erc.warns}）` });
				continue;
			}
			rows.push({ ...base, status: 'PASS', detail: `ERC 违规 ${erc.total} ≤ 基线 ${baselineN} + 允许 ${allow}（error ${erc.errors} / warn ${erc.warns}；整工程）` });
			continue;
		}

		if (kindOf === 'net') {
			const r = resolveNet(lock, snapshot.nets);
			if (!r.target) {
				rows.push({ ...base, status: 'UNRESOLVED', detail: `锚点未解析（${r.status}）` });
				continue;
			}
			if (r.drift) {
				rows.push({
					...base,
					status: lock.strength === 'advisory' ? 'WARN' : 'FAIL',
					detail: '端点集合已变',
				});
				continue;
			}
			rows.push({ ...base, status: 'PASS', detail: '端点集合一致' });
			continue;
		}

		if (kindOf === 'board') {
			rows.push({ ...base, status: 'SKIP', detail: 'board 类判定待接引擎' });
			continue;
		}

		if (lock.type === 'presence') {
			const p0 = members[0];
			const hit = p0 ? snapshot.parts.find(x => x.designator === p0.ref) : undefined;
			const must = (lock.expect as any)?.must !== false;
			if (must && hit) { rows.push({ ...base, status: 'PASS', detail: `${p0.ref} 存在（${hit.device}${hit.value ? '，' + hit.value : ''}）` }); continue; }
			if (!must && !hit) { rows.push({ ...base, status: 'PASS', detail: `${p0.ref} 已按要求移除` }); continue; }
			rows.push({ ...base, status: lock.strength === 'advisory' ? 'WARN' : 'FAIL', detail: must ? `${p0.ref} 不存在` : `${p0.ref} 仍存在，应被移除` });
			continue;
		}

		if (lock.type === 'note') {
			const text0 = String((lock.expect as any)?.text || '').slice(0, 80);
			rows.push({ ...base, status: 'PASS', detail: `注记：${text0}` });
			continue;
		}

		if (!['identity'].includes(lock.type)) {
			rows.push({ ...base, status: 'SKIP', detail: `该类型（${lock.type}）由引擎判定（CLI: cc check），面板暂不判定` });
			continue;
		}

		// identity：逐个成员判定，取最差状态
		let hasUnresolved = false;
		let hasFail = false;
		let hasWarn = false;
		const details: string[] = [];
		for (const m of members) {
			const pseudo: any = { ...lock, anchor: m.anchor, expect: m.expect };
			const r = resolvePart(pseudo, snapshot.parts);
			if (!r.target) {
				hasUnresolved = true;
				details.push(`${m.ref}: 未解析（${r.status}）`);
				continue;
			}
			// identity：按 constrain 决定比较哪些字段（未约束的漂移不算问题）
			const exp: any = m.expect || {};
			const cur = r.target as PartRec;
			const constrain: string[] | undefined = Array.isArray(exp.constrain) ? exp.constrain : undefined;
			const want = (field: string) => !constrain || constrain.includes(field);

			const diffs: string[] = [];
			let missingValue = false;

			if (want('device') && exp.device && cur.device && exp.device !== cur.device) {
				diffs.push(`型号 ${exp.device} → ${cur.device}`);
			}
			if (want('footprint') && exp.footprint && cur.footprint && exp.footprint !== cur.footprint) {
				diffs.push(`封装 ${exp.footprint} → ${cur.footprint}`);
			}
			if (want('supplierId') && exp.supplierId && cur.supplierId && String(exp.supplierId) !== String(cur.supplierId)) {
				diffs.push(`料号 ${exp.supplierId} → ${cur.supplierId}`);
			}

			if (want('value') && exp.value) {
				if (cur.value && String(exp.value) !== String(cur.value)) diffs.push(`参数值 ${exp.value} → ${cur.value}`);
			}
			else if (want('value') && cur.value) {
				missingValue = true;
			}

			if (want('params') && exp.params && cur.params) {
				for (const k of Object.keys(exp.params)) {
					const wantVal = exp.params[k];
					const got = cur.params[k];
					if (got !== undefined && String(got) !== String(wantVal)) diffs.push(`${k} ${wantVal} → ${got}`);
				}
			}

			if (r.drift && !diffs.length && !constrain) {
				if (lock.strength === 'advisory') hasWarn = true;
				else hasFail = true;
				details.push(`${m.ref}: 漂移（${r.detail ?? '型号/封装已变'}）`);
				continue;
			}

			if (diffs.length) {
				if (lock.strength === 'advisory') hasWarn = true;
				else hasFail = true;
				details.push(`${m.ref}: ${diffs.join('，')}`);
				continue;
			}
			if (missingValue) {
				hasWarn = true;
				details.push(`${m.ref}: 契约未约定参数值（旧契约），建议重新锁定`);
				continue;
			}
			// 说明"比对了什么"，而不是笼统的"一致"
			const checked: string[] = [];
			if (want('device') && exp.device) checked.push(`型号 ${exp.device}`);
			if (want('footprint') && exp.footprint) checked.push(`封装 ${exp.footprint}`);
			if (want('supplierId') && exp.supplierId) checked.push(`料号 ${exp.supplierId}`);
			if (want('value') && exp.value) checked.push(`参数值 ${exp.value}`);
			if (want('params') && exp.params && Object.keys(exp.params).length) {
				checked.push('参数 ' + Object.keys(exp.params).map(k => `${k}=${exp.params[k]}`).join('/'));
			}

			if (constrain) {
				const skipped = ['device', 'footprint', 'supplierId', 'value', 'params'].filter(f => !want(f));
				details.push(`${m.ref}: 约束 ${constrain.join(',')} 一致`
					+ (checked.length ? `（${checked.join('，')}）` : '')
					+ (skipped.length ? `；未约束 ${skipped.join(',')}` : ''));
			}
			else {
				details.push(`${m.ref}: 型号/封装/参数一致` + (checked.length ? `（${checked.join('，')}）` : ''));
			}
		}
		const worst: EvalStatus = hasUnresolved ? 'UNRESOLVED' : hasFail ? 'FAIL' : hasWarn ? 'WARN' : 'PASS';

		rows.push({
			...base,
			status: worst,
			detail: details.length > 1 ? details.join('；') : (details[0] ?? ''),
		});
	}

	return rows;
}

export async function locateContract(): Promise<void> {
	try {
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		if (!doc.locks.length) {
			eda.sys_ToastMessage.showMessage('当前工程还没有契约', 'warn');
			return;
		}

		eda.sys_Dialog.showSelectDialog(
			doc.locks.map(l => ({
				value: l.id,
				displayContent: `${l.id}  [${l.strength}] ${l.type} ${subjectMembers(l).map(m => m.ref).join('+')}`,
			})),
			`共 ${doc.locks.length} 条契约`,
			'选择一条，定位到画布上的对象',
			'定位契约',
			doc.locks[0].id,
			false,
			(id: any) => {
				setTimeout(async () => {
					try {
						const r = await locateLock(String(id));
						eda.sys_ToastMessage.showMessage(r.msg, r.ok ? 'success' : 'warn');
					}
					catch (e: any) {
						eda.sys_ToastMessage.showMessage(`定位失败：${e?.message ?? e}`, 'error');
					}
				}, 120);
			},
		);
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`打开定位菜单失败：${err?.message ?? err}`, 'error');
	}
}

export async function checkContract(): Promise<void> {
	try {
		const info = await projectInfo();
		const doc = await loadDocAsync(info.uuid, info.name);
		if (!doc.locks.length) {
			eda.sys_ToastMessage.showMessage('没有契约可检查。请选中对象用「一键锁定」重建，或用「从文件导入契约…」恢复备份。', 'warn');
			return;
		}

		const snapshot: any = await readSnapshotAll();
		if (doc.locks.some(l => ['envelope', 'mounting-hole', 'trace-width', 'length-budget', 'stackup', 'safety-spacing', 'length-match', 'impedance', 'diff-pair', 'geometry-budget', 'drc-baseline', 'keepout'].includes(l.type))) {
			snapshot.pcb = await readPcbGeometryAndReturn({ drc: doc.locks.some(l => l.type === 'safety-spacing' || l.type === 'drc-baseline') });
		}
		if (doc.locks.some(l => l.type === 'erc-baseline')) snapshot.erc = await readErcSummary();
		const rows = applyWaivers(await evalRows(doc, snapshot), doc);

		const pass = rows.filter(r => r.status === 'PASS').length;
		const warn = rows.filter(r => r.status === 'WARN' && !r.waived).length;
		const waived = rows.filter(r => r.waived).length;
		const fail = rows.filter(r => r.status === 'FAIL').length;
		const unresolved = rows.filter(r => r.status === 'UNRESOLVED').length;
		const skip = rows.filter(r => r.status === 'SKIP').length;

		const head = `PASS ${pass} / WARN ${warn} / FAIL ${fail} / 未解析 ${unresolved} / SKIP ${skip}` + (waived ? ` / 已豁免 ${waived}` : '') + `（共 ${doc.locks.length} 条）`;
		const problems = rows.filter(r => r.status === 'FAIL' || r.status === 'UNRESOLVED' || (r.status === 'WARN' && !r.waived));
		if (problems.length) {
			eda.sys_Dialog.showInformationMessage(
				`${head}\n\n` + problems.slice(0, 12).map(r => `${r.lockId} ${r.type} ${r.target}: ${r.detail}`).join('\n')
				+ (problems.length > 12 ? `\n… 共 ${problems.length} 条` : '')
				+ '\n\n提示：可在「打开契约面板」的「变更审阅」里逐条点击定位。',
				'契约检查结果',
			);
		}
		else {
			eda.sys_ToastMessage.showMessage(`${head}：全部满足`, 'success');
		}
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`检查失败：${err?.message ?? err}`, 'error');
	}
}

// ---------------------------------------------------------------------------
// 面板动作：定位 / 批准 / 历史
// ---------------------------------------------------------------------------
function appendHistory(doc: ContractDoc, ev: Omit<HistoryEvent, 'at'>): void {
	if (!doc.history) doc.history = [];
	doc.history.push({ at: nowIso(), ...ev });
	if (doc.history.length > 200) doc.history = doc.history.slice(-200);
}

/** 在画布上定位某条契约的对象（原理图优先，其次 PCB）。 */
async function locateLock(lockId: string): Promise<{ ok: boolean, msg: string }> {
	const info = await projectInfo();
	const doc = await loadDocAsync(info.uuid, info.name);
	const lock = doc.locks.find(l => l.id === lockId);
	if (!lock) return { ok: false, msg: `契约 ${lockId} 不存在` };

	const refs = subjectMembers(lock).map(m => m.ref).filter(Boolean) as string[];
	if (!refs.length) return { ok: false, msg: '该契约没有位号锚点（整板类），无法定位到具体对象' };
	const label = refs.join('+');

	const idsOf = (comps: any[], getRef: (c: any) => string | undefined): string[] =>
		(comps || [])
			.filter((c: any) => refs.includes(getRef(c) || ''))
			.map((c: any) => c.primitiveId)
			.filter(Boolean);

	// 1) 当前激活页直接选中（最快）
	try {
		const comps = await eda.sch_PrimitiveComponent.getAll();
		const ids = idsOf(comps, (c: any) => c.designator);
		if (ids.length) {
			await eda.sch_SelectControl.doSelectPrimitives(ids);
			try { await (eda.dmt_EditorControl as any).zoomToSelectedPrimitives?.(); } catch { /* 可选 */ }
			return { ok: true, msg: `已在原理图定位 ${label}` };
		}
	}
	catch { /* 当前不在原理图页 */ }

	// 2) 打开原理图第一页再选中
	try {
		const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
		if (pages.length) {
			const tab = await eda.dmt_EditorControl.openDocument(pages[0].uuid);
			await eda.dmt_EditorControl.activateDocument(tab);
			await eda.dmt_EditorControl.waitForDocumentReady(tab, 3000);
			const comps = await eda.sch_PrimitiveComponent.getAll();
			const ids = idsOf(comps, (c: any) => c.designator);
			if (ids.length) {
				await eda.sch_SelectControl.doSelectPrimitives(ids);
				try { await (eda.dmt_EditorControl as any).zoomToSelectedPrimitives?.(); } catch { /* 可选 */ }
				return { ok: true, msg: `已在原理图定位 ${label}` };
			}
		}
	}
	catch { /* 转到 PCB */ }

	// 3) PCB 兜底
	try {
		const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
		if (!pcbs.length) return { ok: false, msg: '工程里没有 PCB，且原理图里找不到该对象' };
		const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
		await eda.dmt_EditorControl.activateDocument(tab);
		await eda.dmt_EditorControl.waitForDocumentReady(tab, 3000);
		const comps = await eda.pcb_PrimitiveComponent.getAll();
		const ids = idsOf(comps, (c: any) => c.designator || c.attributes?.Designator);
		if (ids.length) {
			await eda.pcb_SelectControl.doSelectPrimitives(ids);
			try { await (eda.dmt_EditorControl as any).zoomToSelectedPrimitives?.(); } catch { /* 可选 */ }
			return { ok: true, msg: `已在 PCB 定位 ${label}` };
		}
	}
	catch (e: any) {
		return { ok: false, msg: `定位失败：${e?.message ?? e}` };
	}

	return { ok: false, msg: `画布上没找到 ${label}` };
}

/** 用当前状态批准契约基线（人会签动作；多成员逐个更新）。 */
async function approveLock(lockId: string): Promise<{ ok: boolean, msg: string }> {
	const info = await projectInfo();
	const doc = await loadDocAsync(info.uuid, info.name);
	const lock = doc.locks.find(l => l.id === lockId);
	if (!lock) return { ok: false, msg: `契约 ${lockId} 不存在` };

	const access = currentAccess();
	if (!allowed(access.role, 'approve', access.mode)) {
		return { ok: false, msg: denyReason(access.role, 'approve') };
	}

	const members = subjectMembers(lock);
	if (!members.length || !members[0].ref) return { ok: false, msg: '整板类契约不支持逐条批准' };

	const parts = (await readSnapshotAll()).parts;
	const now = nowIso();
	const missing: string[] = [];

	for (const m of members) {
		const part = parts.find(p => p.designator === m.ref);
		if (!part) { missing.push(m.ref); continue; }

		m.anchor.fingerprint = {
			kind: 'part',
			device: part.device,
			...(part.footprint ? { footprint: part.footprint } : {}),
			...(part.value ? { value: part.value } : {}),
		} as any;
		if (part.uniqueId) m.anchor.stable = { uniqueId: part.uniqueId, primitiveId: part.primitiveId };
		m.expect = {
			...m.expect,
			device: part.device,
			...(part.footprint ? { footprint: part.footprint } : {}),
			...(part.supplierId ? { supplierId: part.supplierId } : {}),
			...(part.manufacturerId ? { manufacturerId: part.manufacturerId } : {}),
			...(part.value ? { value: part.value } : {}),
			...(part.params && Object.keys(part.params).length ? { params: part.params } : {}),
		};
	}

	if (missing.length) return { ok: false, msg: `找不到 ${missing.join('+')}` };

	lock.anchor = members[0].anchor;
	lock.expect = members[0].expect;
	lock.provenance = { ...lock.provenance, at: now, note: `${lock.provenance.note ?? ''} | approved@${now}`.trim() };
	appendHistory(doc, { action: 'approved', lockId, by: 'human', note: `基线更新为 ${members.map(m => m.ref).join('+')}` });

	const ok = await saveDoc(doc);
	return { ok, msg: ok ? `已批准 ${lockId}（${members.map(m => m.ref).join('+')}）` : '保存失败' };
}

async function handlePanelMessage(ev: any): Promise<void> {
	const d = ev?.data;
	if (!d || d.__cc !== 1) return;
	const src = ev.source;
	void eda.sys_Storage.setExtensionUserConfig(
		'cc:panel:last', JSON.stringify({ type: d.type, stage: 'received', at: Date.now() }),
	).catch(() => undefined);
	const reply = (type: string, payload: any) => {
		try { src?.postMessage?.({ __cc: 1, type, payload }, '*'); }
		catch { /* ignore */ }
	};

	try {
		if (d.type === 'hello') {
			void eda.sys_Storage.setExtensionUserConfig('cc:panel:hello', JSON.stringify({ at: Date.now() })).catch(() => undefined);
			await replyPanel(src);
			return;
		}
		if (d.type === 'request') { await replyPanel(src); return; }

		if (d.type === 'check') {
			const info = await projectInfo();
			const doc = await loadDocAsync(info.uuid, info.name);
			const snapshot = await readSnapshotAll();
			const rows = await evalRows(doc, snapshot);
			reply('checkResult', { at: fmtTime(nowIso()), rows });
			return;
		}
		if (d.type === 'locate') {
			// 停靠模式下面板只占右侧 380px，不遮挡画布：不再收起，直接定位。
			// （早期悬浮大面板会盖住画布，所以那时才 hide；现在默认停靠。）

			let r: { ok: boolean, msg: string };
			try {
				r = await Promise.race([
					locateLock(String(d.lockId)),
					new Promise<{ ok: boolean, msg: string }>(resolve =>
						setTimeout(() => resolve({ ok: false, msg: '定位超时（6s），请重试或先打开原理图页' }), 6000)),
				]);
			}
			catch (e: any) {
				r = { ok: false, msg: `定位失败：${e?.message ?? e}` };
			}

			void eda.sys_Storage.setExtensionUserConfig(
				'cc:panel:last', JSON.stringify({ type: 'locate', lockId: d.lockId, ok: r.ok, msg: r.msg, at: Date.now() }),
			).catch(() => undefined);

			reply('located', r);
			eda.sys_ToastMessage.showMessage(r.msg, r.ok ? 'success' : 'warn');
			return;
		}
		if (d.type === 'approve') {
			const r = await approveLock(String(d.lockId));
			reply('approved', r);
			eda.sys_ToastMessage.showMessage(r.msg, r.ok ? 'success' : 'error');
			await replyPanel(src);
			return;
		}
		if (d.type === 'history') {
			const info = await projectInfo();
			const doc = await loadDocAsync(info.uuid, info.name);
			reply('history', { events: doc.history || [] });
			return;
		}
	}
	catch (e: any) {
		const msg = String(e?.message ?? e);
		void eda.sys_Storage.setExtensionUserConfig(
			'cc:panel:last', JSON.stringify({ type: d?.type, ok: false, msg, at: Date.now() }),
		).catch(() => undefined);
		reply('error', { msg });
		eda.sys_ToastMessage.showMessage(`面板动作失败（${d?.type}）：${msg}`, 'error');
	}
}

// 4. 自检（远程排障用：一次性验证工程读取 / 存储 / 抽取三条链路）
// ---------------------------------------------------------------------------
export async function diagnose(): Promise<void> {
	const lines: string[] = [];
	let info = { uuid: 'unknown', name: '' };
	try {
		info = await projectInfo();
		lines.push(`工程：${info.name || '(未命名)'}  uuid=${info.uuid.slice(0, 10)}…`);
	}
	catch (e: any) {
		lines.push(`工程读取失败：${e?.message ?? e}`);
	}

	try {
		try {
			const keys = listContractConfigs().filter(([k]) => k.startsWith(STORAGE_PREFIX));
			lines.push(`存储可见契约键：${keys.length} 个`);
		}
		catch { /* ignore */ }

		const key = 'cc:diag';
		const wrote = await eda.sys_Storage.setExtensionUserConfig(key, { t: Date.now() });
		const back = eda.sys_Storage.getExtensionUserConfig(key);
		lines.push(`扩展存储：write=${wrote} read=${back ? 'ok' : 'null'}`);
	}
	catch (e: any) {
		lines.push(`扩展存储异常：${e?.message ?? e}`);
	}

	try {
		const doc = await loadDocAsync(info.uuid, info.name);
		lines.push(`契约：${doc.locks.length} 条（key=cc:contract:${info.uuid.slice(0, 8)}…）`);
		if (doc.locks.length)
			lines.push('  ' + doc.locks.slice(0, 5).map(l => `${l.id}[${l.type}]${l.anchor.humanRef ?? ''}`).join('  '));
	}
	catch (e: any) {
		lines.push(`契约读取异常：${e?.message ?? e}`);
	}

	try {
		const dir = mirrorDir();
		const mirror = await loadMirror(info.uuid, info.name);
		lines.push(`镜像目录：${dir || '(不可用)'}`);
		lines.push(`镜像文件：${mirror ? `存在（${mirror.locks.length} 条契约）` : '不存在'}`);
	}
	catch (e: any) {
		lines.push(`镜像检查异常：${e?.message ?? e}`);
	}

	try {
		const snap = await readSnapshotAll();
		lines.push(`工程抽取：器件 ${snap.parts.length} 个 / 网络 ${Object.keys(snap.nets).length} 个`);
	}
	catch (e: any) {
		lines.push(`工程抽取异常：${e?.message ?? e}`);
	}

	const text = lines.join('\n');
	// 延后一拍，避免与"切换文档"竞争同一个对话框通道
	setTimeout(() => {
		try {
			eda.sys_Dialog.showInformationMessage(text, 'CircuitContract 自检');
		}
		catch {
			eda.sys_ToastMessage.showMessage('自检完成（对话框不可用，结果见上）', 'info');
		}
	}, 120);
}

// ---------------------------------------------------------------------------
// 5. 更新契约基线（把"这次改动是有意的"这件事记录成一次审批）
// ---------------------------------------------------------------------------
export async function rebaseline(): Promise<void> {
	try {
		const prep = await prepareSelection();
		if ('error' in prep) {
			eda.sys_ToastMessage.showMessage(prep.error, 'warn');
			return;
		}

		const doc = await loadDocAsync(prep.projectUuid, prep.projectName);
		const targets = new Set(prep.parts.map(p => p.designator));
		const affected = doc.locks.filter(l => l.anchor.humanRef && targets.has(l.anchor.humanRef));

		if (!affected.length) {
			eda.sys_ToastMessage.showMessage('选中的器件没有对应契约：先用「一键锁定」创建', 'warn');
			return;
		}

		eda.sys_Dialog.showConfirmationMessage(
			`将用当前状态更新 ${affected.length} 条契约的基线：\n${affected.map(l => `${l.id} ${l.anchor.humanRef}`).join('\n')}\n\n`
			+ '这一步等于"批准这次改动"，会记录时间与理由。',
			'更新契约基线',
			'批准更新',
			'取消',
			async (yes: boolean) => {
				if (!yes) return;
				const now = nowIso();
				for (const lock of affected) {
					const part = prep.parts.find(p => p.designator === lock.anchor.humanRef);
					if (!part) continue;
					lock.anchor.fingerprint = {
						kind: 'part',
						device: part.device,
						...(part.footprint ? { footprint: part.footprint } : {}),
						...(part.value ? { value: part.value } : {}),
					} as Fingerprint;
					if (part.uniqueId) lock.anchor.stable = { uniqueId: part.uniqueId, primitiveId: part.primitiveId };
					lock.expect = {
						...lock.expect,
						device: part.device,
						...(part.footprint ? { footprint: part.footprint } : {}),
						...(part.supplierId ? { supplierId: part.supplierId } : {}),
						...(part.manufacturerId ? { manufacturerId: part.manufacturerId } : {}),
						...(part.value ? { value: part.value } : {}),
						...(part.params && Object.keys(part.params).length ? { params: part.params } : {}),
					};
					lock.provenance = { ...lock.provenance, at: now, note: `${lock.provenance.note ?? ''} | rebaseline@${now}`.trim() };
					appendHistory(doc, { action: 'approved', lockId: lock.id, by: 'human', note: '更新基线（批量）' });
				}
				const ok = await saveDoc(doc);
				eda.sys_ToastMessage.showMessage(
					ok ? `已更新 ${affected.length} 条契约基线，重新「检查契约」应通过` : '基线保存失败',
					ok ? 'success' : 'error',
				);
			},
		);
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`更新基线失败：${err?.message ?? err}`, 'error');
	}
}
// ---------------------------------------------------------------------------
// 6. 契约文件导出 / 导入（让契约脱离扩展配置，能进 git、能跨版本）
// ---------------------------------------------------------------------------
export async function exportContracts(): Promise<void> {
	try {
		const { doc } = await withSchematicPage(async () => {
			const info = await projectInfo();
			return { doc: await loadDocAsync(info.uuid, info.name) };
		});

		if (!doc.locks.length) {
			eda.sys_ToastMessage.showMessage('当前工程没有契约可导出：先「一键锁定」创建', 'warn');
			return;
		}

		const text = JSON.stringify(doc, null, 2);
		const name = `circuit-contract-${new Date().toISOString().slice(0, 10)}.json`;
		const file = new File([text], name, { type: 'application/json' });
		eda.sys_FileSystem.saveFile(file, name);
		eda.sys_ToastMessage.showMessage(`已生成 ${doc.locks.length} 条契约的导出文件，请在保存对话框中选择位置`, 'info');
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`导出失败：${err?.message ?? err}`, 'error');
	}
}

/** 从工程目录的 .cc/contracts.json 直接导入（不弹文件对话框）。 */
export async function importFromProjectFile(): Promise<{ ok: boolean, msg: string }> {
	try {
		{
			const a = currentAccess();
			if (!allowed(a.role, 'update', a.mode)) return { ok: false, msg: denyReason(a.role, 'update') };
		}
		const dir = await projectFolder();
		if (!dir) return { ok: false, msg: '还没有设置工作目录（设置页 → 选择目录…）' };

		const file = await eda.sys_FileSystem.readFileFromFileSystem(`${dir}.cc/contracts.json`);
		if (!file) return { ok: false, msg: `读取失败：${dir}.cc/contracts.json` };

		const doc = JSON.parse(await file.text());
		if (!isContractDoc(doc)) return { ok: false, msg: '不是有效的契约文件' };

		const info = await projectInfo();
		doc.project = { uuid: info.uuid, name: info.name };
		doc.updatedAt = nowIso();
		const ok = await saveDoc(doc);
		return { ok, msg: ok ? `已从工程目录导入 ${doc.locks.length} 条契约` : '保存失败' };
	}
	catch (e: any) {
		return { ok: false, msg: `导入失败：${e?.message ?? e}` };
	}
}

export async function importContracts(): Promise<void> {
	try {
		{
			const a = currentAccess();
			if (!allowed(a.role, 'update', a.mode)) {
				eda.sys_ToastMessage.showMessage(denyReason(a.role, 'update'), 'error');
				return;
			}
		}
		const paths: any = await eda.sys_FileSystem.openReadFilePathDialog(['json'], false);

		// 诊断：记录对话框到底返回了什么（字符串路径 / File 对象 / 其他）
		void eda.sys_Storage.setExtensionUserConfig('cc:import:last', JSON.stringify({
			at: Date.now(),
			kind: Array.isArray(paths) ? 'array' : typeof paths,
			length: Array.isArray(paths) ? paths.length : null,
			first: Array.isArray(paths) ? (typeof paths[0] === 'string' ? paths[0] : Object.keys(paths[0] || {})) : null,
		})).catch(() => undefined);

		if (!paths || !paths.length) return;

		// 归一化：这个对话框在不同版本可能返回 string / string[] / File / {path}
		let first: any = paths;
		if (Array.isArray(paths)) first = paths[0];
		if (first && typeof first === 'object' && typeof (first as any).text !== 'function') {
			first = (first as any).path ?? (first as any).filePath ?? (first as any).uri ?? '';
		}

		let file: any = null;

		if (first && typeof first.text === 'function') {
			file = first;                       // 已经是 File 对象
		}
		else if (typeof first === 'string') {
			file = await eda.sys_FileSystem.readFileFromFileSystem(first);
		}
		else if (first && typeof first.path === 'string') {
			file = await eda.sys_FileSystem.readFileFromFileSystem(first.path);
		}

		if (!file) {
			eda.sys_ToastMessage.showMessage(`读取文件失败：${typeof first === 'string' ? first : JSON.stringify(first)}`, 'error');
			return;
		}

		const text = await file.text();
		const doc = JSON.parse(text);
		if (!isContractDoc(doc)) {
			eda.sys_ToastMessage.showMessage('不是有效的契约文件（缺少 locks 数组）', 'error');
			return;
		}

		const info = await projectInfo();
		doc.project = { uuid: info.uuid, name: info.name };
		doc.updatedAt = nowIso();

		const ok = await saveDoc(doc);
		eda.sys_ToastMessage.showMessage(
			ok ? `已导入 ${doc.locks.length} 条契约，可「检查契约」验证` : '导入后保存失败',
			ok ? 'success' : 'error',
		);
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`导入失败：${err?.message ?? err}`, 'error');
	}
}
// ---------------------------------------------------------------------------
// 7. 自测（无对话框；供 CLI/CI 调用，返回 JSON）
//    CLI: lceda-pro invoke --session <id> --ext-uuid <uuid> \
//         --code "return await globalThis.__cc.selftest('U4')"
// ---------------------------------------------------------------------------
export async function selftest(designator?: string): Promise<any> {
	const out: any = { steps: [] as string[] };
	try {
		const info = await projectInfo();
		out.project = info;

		const parts = (await readSnapshotAll()).parts;
		out.steps.push(`读取器件 ${parts.length} 个`);
		const target = parts.find(p => p.designator === (designator || parts[0]?.designator));
		out.target = target ? `${target.designator} / ${target.device}` : null;
		if (!target) return { ...out, error: `找不到位号 ${designator ?? '(空)'}` };

		await commitLocks([target], 'identity', 'selftest', info.uuid, info.name);
		out.steps.push(`创建契约：${target.designator}`);

		const doc = await loadDocAsync(info.uuid, info.name);
		out.locks = doc.locks.length;

		const dir = await mirrorDir();
		const mirror = await loadMirror(info.uuid, info.name);
		out.mirror = { dir, exists: !!mirror, locks: mirror ? mirror.locks.length : 0 };

		const snap = await readSnapshotAll();
		const verdicts = doc.locks.map((lock) => {
			if ((lock.anchor.fingerprint as any).kind === 'part') {
				const r = resolvePart(lock, snap.parts);
				return { id: lock.id, status: r.status, drift: !!r.drift, detail: r.detail ?? null };
			}
			return { id: lock.id, status: 'SKIP(非part)', drift: false, detail: null };
		});
		out.verdicts = verdicts;
		out.pass = verdicts.filter(v => v.status !== 'MISSING' && !v.drift).length;
		out.fail = verdicts.length - out.pass;
		return out;
	}
	catch (err: any) {
		return { ...out, error: String(err?.message ?? err) };
	}
}

/** 供 CLI 自测调用：把关键函数挂到 globalThis（仅本扩展上下文可见）。 */
(globalThis as any).__cc = {
	getPanelState,
	lockSelected,
	updateLock,
	deleteLock,
	getLockDetail,
	getHistory,
	parseRelationText,
	setMyRole,
	getLlmConfig,
	setLlmConfig,
	getImpedanceConfig,
	setImpedanceConfig,
	parseRelationSmart,
	refreshSnapshot,
	cancelScan,
	createDemoSet,
	createNetContract,
	selectLockedObjects,
	renumberContracts,
	applyContractColors,
	clearContractColors,
	getPcbGeometry,
	createGeometryContract,
	runCheck,
	runDrill,
	llmPropose,
	applyLlmProposals,
	clearLlmKey,
	waiveLock,
	revokeWaiver,
	setSnapshotBaseline,
	diffSnapshot,
	exportCheckReport,
	setWorkMode,
	setProjectFolder,
	exportContracts,
	importContracts,
	importFromProjectFile,
	getPanelPayload,
	resizeDockPanel,
	locateContract,
	handlePanelMessage,
	locateLock,
	approveLock,
	rebaseline,
	lockSelectionQuick,
	selftest,
	loadDocAsync,
	saveDoc,
	mirrorDir,
	loadMirror,
	projectFolder,
	setProjectFolderPath,
	checkContract,
	listContracts,
	diagnose,
	scanAnnotations,
	applyAnnotationProposals,
	version: CC_VERSION,
};

// ---------------------------------------------------------------------------
// 8. 契约考古：从注记挖契约（提案不自动落库，人工确认后才写入）
// ---------------------------------------------------------------------------
interface ScanResult {
	scanned: number
	proposals: AnnotationProposal[]
	dropped: { text: string, reason: string }[]
}

let lastScan: ScanResult | null = null;

async function collectTexts(): Promise<{ page: string, primitiveId: string, text: string, x?: number, y?: number }[]> {
	const out: { page: string, primitiveId: string, text: string, x?: number, y?: number }[] = [];
	const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
	for (const page of pages) {
		const tab = await eda.dmt_EditorControl.openDocument(page.uuid);
		await eda.dmt_EditorControl.activateDocument(tab);
		await eda.dmt_EditorControl.waitForDocumentReady(tab, 15000);
		const texts = await eda.sch_PrimitiveText.getAll();
		for (const t of texts || []) {
			const text = String(t.content ?? '').trim();
			if (!text) continue;
			out.push({ page: page.name, primitiveId: t.primitiveId, text, x: t.x, y: t.y });
		}
	}
	return out;
}

function toPartLite(c: any): PartLite {
	return {
		designator: c.designator || '',
		device: c.component?.name || '',
		footprint: c.footprint?.name || '',
		uniqueId: c.uniqueId,
		primitiveId: c.primitiveId,
		x: c.x,
		y: c.y,
		value: String((c.otherProperty && c.otherProperty['Value']) || c.value || ''),
		supplierId: c.supplierId || '',
		params: pickParams(c.otherProperty),
	};
}

/** 扫描注记并生成提案（只读）。 */
export let scanCancelRequested = false;

/** 请求停止正在进行的注记扫描（当前页完成后生效）。 */
export function cancelScan(): { ok: boolean, msg: string } {
	scanCancelRequested = true;
	return { ok: true, msg: '已请求停止扫描（当前页完成即停）' };
}

async function scanAnnotations(): Promise<ScanResult> {
	const result: ScanResult = { scanned: 0, proposals: [], dropped: [] };
	scanCancelRequested = false;
	const info = await projectInfo();

	// v0.28：数值/线长 注记落成现有 length-budget 类型 —— 需要网络名清单（网络名来自快照）
	let netNames: string[] = [];
	try { const sn: any = await readSnapshotAll(); netNames = Object.keys(sn.nets || {}); } catch { /* 没网表也能扫器件类 */ }

	const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
	let beforePcb: any;
	try { beforePcb = await eda.dmt_Pcb.getCurrentPcbInfo(); } catch { beforePcb = undefined; }

	try {
		for (const pg of pages) {
			if (scanCancelRequested) { (result as any).cancelled = true; break; }
			try {
				const tab = await eda.dmt_EditorControl.openDocument(pg.uuid);
				await eda.dmt_EditorControl.activateDocument(tab);
				await eda.dmt_EditorControl.waitForDocumentReady(tab, 3000);

				// 只读当前页的文本（不要调用 collectTexts：它会再遍历所有页面）
				const rawTexts = (await eda.sch_PrimitiveText.getAll()) || [];
				const texts: { page: string, primitiveId: string, text: string, x?: number, y?: number }[] = [];
				for (const tt of rawTexts as any[]) {
					const text = String(tt.content ?? '').trim();
					if (!text) continue;
					texts.push({ page: pg.name, primitiveId: tt.primitiveId, text, x: tt.x, y: tt.y });
				}
				const comps = await eda.sch_PrimitiveComponent.getAll();
				const parts = (comps || []).filter((c: any) => c.componentType === 'part').map(toPartLite);
				result.scanned += texts.length;

				for (const t of texts) {
					const r = makeProposal(t.text, {
						page: t.page || pg.name,
						primitiveId: t.primitiveId,
						x: t.x,
						y: t.y,
						text: t.text,
					}, parts, netNames);
					if (r.proposal) result.proposals.push(r.proposal);
					else result.dropped.push({ text: t.text.slice(0, 24), reason: r.dropped || '未命中' });
				}
			}
			catch { /* 单页失败继续 */ }
		}

		// G5：PCB 丝印（pcb_PrimitiveString）也扫；不传 x/y，避免把 PCB 坐标当原理图坐标做邻近推断
		if (!scanCancelRequested) {
			try {
				const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
				if (pcbs && pcbs.length) {
					const ptab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
					await eda.dmt_EditorControl.activateDocument(ptab);
					await eda.dmt_EditorControl.waitForDocumentReady(ptab, 4000);
					const rawStr = (await eda.pcb_PrimitiveString.getAll()) || [];
					let snapParts: any[] = [];
					try {
						snapParts = ((await readSnapshotAll()).parts || []).map((p: any) => ({ designator: p.designator, device: p.device || '', footprint: p.footprint || '', uniqueId: p.uniqueId || '', primitiveId: p.primitiveId || '', value: p.value || '', supplierId: p.supplierId || '', params: p.params || {} }));
					} catch { snapParts = []; }
					for (const ss of rawStr as any[]) {
						const text = String(ss.text ?? '').trim();
						if (!text) continue;
						result.scanned += 1;
						const r = makeProposal(text, { page: 'PCB', primitiveId: ss.primitiveId, text }, snapParts, netNames);
						if (r.proposal) {
							(r.proposal as any).source.layer = ss.layer;
							result.proposals.push(r.proposal);
						}
						else result.dropped.push({ text: text.slice(0, 24), reason: r.dropped || '未命中' });
					}
				}
			}
			catch { /* PCB 丝印读取失败不影响原理图扫描 */ }
		}
	}
	finally {
		if (beforePcb && beforePcb.uuid) {
			try {
				const back = await eda.dmt_EditorControl.openDocument(beforePcb.uuid);
				await eda.dmt_EditorControl.activateDocument(back);
			}
			catch { /* ignore */ }
		}
	}

	lastScan = result;
	(lastScan as any).project = info;
	return result;
}

/** 把上一次扫描的提案写入契约（默认只写指定下标；不传则全部）。 */
export async function applyAnnotationProposals(indices?: number[], picks?: Record<string, string>): Promise<{ applied: number, total: number }> {
	if (!lastScan) throw new Error('没有可用的扫描结果：请先执行「契约考古：扫描注记…」');
	{
		const a = currentAccess();
		if (!allowed(a.role, 'create', a.mode, 'advisory')) throw new Error(denyReason(a.role, 'create', 'advisory'));
	}
	const info = await projectInfo();
	const doc = await loadDocAsync(info.uuid, info.name);

	const pick = indices && indices.length ? indices : lastScan.proposals.map((_, i) => i);
	const stamp = Date.now().toString(36);
	let applied = 0;

	for (const idx of pick) {
		const p = lastScan.proposals[idx];
		if (!p) continue;
		// G6：邻近提案给了候选（最多 3 个）→ 用户选了哪个就按哪个落库
		let chosenDesignator = p.designator;
		let chosenExpect: any = p.expect;
		let chosenHow = p.how;
		let chosenConfidence = p.confidence;
		const pickDes = picks && picks[String(idx)];
		if (pickDes && pickDes !== p.designator) {
			const c: any = (p.candidates || []).find((x: any) => x.designator === pickDes);
			if (c) {
				chosenDesignator = c.designator;
				chosenConfidence = c.confidence;
				chosenHow = 'proximity-picked:' + c.designator;
				chosenExpect = p.type === 'identity'
					? { ...p.expect, device: c.device, ...(c.footprint ? { footprint: c.footprint } : {}) }
					: p.expect;
			}
		}
		const id = nextContractId(doc);
		const part = { designator: chosenDesignator };
		const isNetAnchor = (p as any).anchorKind === 'net';
		const lock: Lock = {
			id,
			type: p.type,
			title: `${chosenDesignator} · 注记挖掘`,
			strength: 'advisory',
			anchor: isNetAnchor
				? { humanRef: chosenDesignator, fingerprint: { kind: 'net', name: chosenDesignator } as any }
				: {
					humanRef: chosenDesignator,
					fingerprint: {
						kind: 'part',
						device: (chosenExpect as any).device || '',
						...((chosenExpect as any).footprint ? { footprint: (chosenExpect as any).footprint } : {}),
					},
				},
			expect: chosenExpect,
			provenance: {
				how: 'annotation',
				by: 'user',
				at: nowIso(),
				note: `${p.reason}｜原文：${p.source.text}｜位置：${p.source.page}/${p.source.primitiveId}`,
			},
		};
		(lock as any).subject = { kind: isNetAnchor ? 'net' : 'part', members: [{ ref: chosenDesignator, anchor: lock.anchor, expect: lock.expect }] };
		// 同位号+同类型：若已有人工契约，则把注记原文并入它的 provenance（保留证据，不叠加）
		const existing = doc.locks.find(l => subjectKey(l) === part.designator && l.type === p.type);
		if (existing && existing.provenance.how !== 'annotation') {
			const tag = `注记：${p.source.text}`;
			if (!String(existing.provenance.note || '').includes(tag)) {
				existing.provenance.note = `${existing.provenance.note || ''} | ${tag}`.trim();
			}
			continue;
		}
		doc.locks = doc.locks.filter(l => !(subjectKey(l) === part.designator && l.type === p.type));
		doc.locks.push(lock);
		appendHistory(doc, { action: 'mined', lockId: id, by: 'human', note: `注记挖掘：${p.source.text.slice(0, 40)}` });
		applied++;
	}

	const ok = await saveDoc(doc);
	if (!ok) throw new Error('保存失败：扩展存储与镜像均不可写');
	return { applied, total: doc.locks.length };
}

/** 菜单入口：扫描 → 汇总 → 确认 → 落库 */
export async function mineAnnotations(): Promise<void> {
	try {
		const res = await scanAnnotations();
		if (!res.proposals.length) {
			eda.sys_Dialog.showInformationMessage(
				`扫描 ${res.scanned} 条文字，未发现可成契约的约束。\n\n`
				+ `被忽略 ${res.dropped.length} 条（模板/标签/未命中）。`,
				'契约考古：扫描结果',
			);
			return;
		}

		const lines = res.proposals.slice(0, 8).map(p =>
			`· ${p.designator} → ${p.type}（${p.reason}，置信 ${p.confidence}）\n  原文：${p.source.text}`,
		);
		eda.sys_Dialog.showConfirmationMessage(
			`扫描 ${res.scanned} 条文字，生成 ${res.proposals.length} 条提案（被忽略 ${res.dropped.length} 条）。\n\n`
			+ lines.join('\n') + (res.proposals.length > 8 ? `\n… 共 ${res.proposals.length} 条` : '')
			+ '\n\n提案将以 advisory 强度写入，可稍后用「管理契约」调整或删除。是否接受全部？',
			'契约考古：确认提案',
			'接受全部',
			'取消',
			async (yes: boolean) => {
				if (!yes) return;
				try {
					const r = await applyAnnotationProposals();
					eda.sys_ToastMessage.showMessage(`已写入 ${r.applied} 条契约（共 ${r.total} 条）`, 'success');
				}
				catch (e: any) {
					eda.sys_ToastMessage.showMessage(`写入失败：${e?.message ?? e}`, 'error');
				}
			},
		);
	}
	catch (err: any) {
		eda.sys_ToastMessage.showMessage(`扫描失败：${err?.message ?? err}`, 'error');
	}
}

// 模块加载即注册面板桥（不依赖 activate 是否被调用）
setupPanelBridge();
