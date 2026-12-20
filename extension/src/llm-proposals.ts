/**
 * G4：自然语言 → 契约提案（LLM 为辅，规则/校验为主）。
 *
 * 安全原则：LLM 只负责“提议案”；提案必须通过白名单校验（类型/位号/表达式），
 * 默认 advisory、不自动落库，仍需人工勾选确认。没有 model key 时不会发任何请求。
 */
import { validateExpr, type LlmConfig } from './llm';

export interface ProposalPart {
	designator: string;
	device?: string;
	footprint?: string;
	value?: string;
	supplierId?: string;
	manufacturerId?: string;
	params?: Record<string, string>;
}

export interface DraftProposal {
	type: 'identity' | 'presence' | 'relation' | 'note';
	designator: string;
	reason: string;
	expect: Record<string, any>;
	confidence: number;
	how: string;
}

const TYPES = ['identity', 'presence', 'relation', 'note'];

export function buildProposalPrompt(text: string, parts: ProposalPart[]): string {
	const byDes: Record<string, ProposalPart> = {};
	for (const p of parts) byDes[p.designator] = p;
	// 位号清单（太多了就截断，并提示）
	const all = Object.keys(byDes);
	const shown = all.slice(0, 500).join(', ') + (all.length > 500 ? ` …（共 ${all.length} 个）` : '');
	return [
		'你是电路契约助手。用户会用中文描述设计意图；请翻译成契约提案。只输出 JSON，不要解释。',
		'允许的 type: identity（器件同一性：型号/封装/料值不能变）、presence（器件必须存在）、relation（数值关系表达式）、note（只记录注记）。',
		'输出格式: {"proposals":[{"type":"identity","subject":["C5"],"reason":"简短理由","confidence":0.8,"expect":{}}]}',
		'- identity / presence：subject 是位号数组；identity 的 expect 留空（由系统填当前 device/footprint）。',
		'- relation：expect {"expr":"C5 == C4 或 1.44/((R5+2*R8)*C1) >= 900"}; 也要给 subject（例如 ["C5"]）。只能使用位号、数值（带 p/n/u/m/k/M/G 后缀）、+ - * / ( )、比较符、and/or、abs/min/max/round。',
		'- note：expect 留空，reason 写注记内容。',
		'- 只能引用下面清单里的位号；不确定就不要提议案。',
		'可用位号: ' + shown,
		'',
		'用户描述: ' + text,
	].join('\n');
}

/** 校验 LLM 返回的 JSON；不合格的提案丢弃并给出原因。返回规范化提案（每条一个 designator）。 */
export function parseProposalReply(
	content: string,
	parts: ProposalPart[],
): { ok: boolean, proposals?: DraftProposal[], error?: string, dropped?: string[] } {
	const dropped: string[] = [];
	let parsed: any;
	try {
		const m = String(content || '').match(/\{[\s\S]*\}/);
		if (!m) return { ok: false, error: 'LLM 回复里没有 JSON' };
		parsed = JSON.parse(m[0]);
	}
	catch (e: any) { return { ok: false, error: 'LLM 回复 JSON 解析失败：' + (e?.message ?? e) }; }

	const raw = Array.isArray(parsed) ? parsed : parsed?.proposals;
	if (!Array.isArray(raw)) return { ok: false, error: 'JSON 里没有 proposals 数组' };
	const byDes: Record<string, ProposalPart> = {};
	for (const p of parts) byDes[p.designator] = p;
	const allDes = Object.keys(byDes);
	const out: DraftProposal[] = [];

	for (let i = 0; i < raw.length; i++) {
		const r: any = raw[i] || {};
		if (!TYPES.includes(r.type)) { dropped.push(`#${i}: 未知类型 ${r.type}`); continue; }
		// 容错：relation 的约束写在 expr 里，subject 可省（真实 DeepSeek 回复就省了）；其余类型必须有 subject / designator
		const rawSub = r.subject ?? r.designator ?? r.designators ?? r.target ?? r.ref ?? r.component;
		const subjects: string[] = Array.isArray(rawSub) ? rawSub.map(String) : (rawSub ? [String(rawSub)] : []);
		const reason = String(r.reason || '').trim();
		if (!reason) { dropped.push(`#${i}: 缺少理由`); continue; }
		const conf = Math.max(0, Math.min(1, Number(r.confidence ?? 0.5)));

		if (r.type === 'relation') {
			const expr = String(r.expect?.expr ?? r.expr ?? r.expression ?? '').trim();
			const v = validateExpr(expr, allDes);
			if (!v.ok) { dropped.push(`#${i}: 表达式未通过校验（${v.reason}）`); continue; }
			const der = subjects[0] || ((expr.match(/[A-Za-z_][A-Za-z0-9_]*/) || [])[0] || '');
			out.push({ type: 'relation', designator: der, reason, expect: { expr }, confidence: conf, how: 'llm' });
			continue;
		}
		if (!subjects.length) { dropped.push(`#${i}: 缺少 subject`); continue; }

		for (const s of subjects) {
			const p = byDes[s];
			if (!p) { dropped.push(`#${i}: 位号 ${s} 不存在`); continue; }
			if (r.type === 'identity') {
				out.push({ type: 'identity', designator: s, reason, confidence: conf, how: 'llm', expect: {
					device: p.device || '',
					...(p.footprint ? { footprint: p.footprint } : {}),
					...(p.supplierId ? { supplierId: p.supplierId } : {}),
					...(p.value ? { value: p.value } : {}),
					...(p.params && Object.keys(p.params).length ? { params: p.params } : {}),
				} });
			}
			else if (r.type === 'presence') {
				out.push({ type: 'presence', designator: s, reason, expect: { must: true }, confidence: conf, how: 'llm' });
			}
			else if (r.type === 'note') {
				out.push({ type: 'note', designator: s, reason, expect: { text: reason }, confidence: conf, how: 'llm' });
			}
		}
	}
	return { ok: true, proposals: out, dropped };
}

/** 调 OpenAI 兼容 /chat/completions；失败返回 ok:false（不抛异常）。 */
export async function proposeViaLLM(
	text: string,
	parts: ProposalPart[],
	cfg: LlmConfig,
	fetcher: typeof fetch = globalThis.fetch,
): Promise<{ ok: boolean, proposals?: DraftProposal[], notes: string[] }> {
	const notes: string[] = [];
	if (!cfg || !cfg.enabled) return { ok: false, notes: ['LLM 未启用'] };
	if (!cfg.endpoint) return { ok: false, notes: ['LLM 端点未配置'] };
	const prompt = buildProposalPrompt(text, parts);
	let timer: any = null;
	const timeoutMs = cfg.timeoutMs ?? 30000;
	try {
		const fetchP = fetcher(cfg.endpoint, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}) },
			body: JSON.stringify({
				model: cfg.model || 'gpt-4o-mini',
				temperature: 0,
				messages: [{ role: 'user', content: prompt }],
			}),
		});
		const timeoutP = new Promise<any>((_, reject) => { timer = setTimeout(() => reject(new Error(`LLM 超时 ${timeoutMs}ms`)), timeoutMs); });
		const res: any = await Promise.race([fetchP, timeoutP]);
		if (!res.ok) return { ok: false, notes: [`LLM 返回 HTTP ${res.status}`] };
		const data: any = await res.json();
		const content = data?.choices?.[0]?.message?.content ?? data?.content ?? '';
		const p = parseProposalReply(String(content), parts);
		if (!p.ok) return { ok: false, notes: [...(p.dropped || []), p.error || 'LLM 回复不合格'] };
		notes.push(`LLM 提议 ${p.proposals!.length} 条（已通过白名单校验；仍需人工确认，默认 advisory）`);
		if (p.dropped && p.dropped.length) { notes.push('丢弃 ' + p.dropped.length + ' 条：' + p.dropped.slice(0, 3).join('；')); notes.push('原始回复节选：' + String(content).slice(0, 400)); }
		return { ok: true, proposals: p.proposals, notes };
	}
	catch (e: any) {
		return { ok: false, notes: [`LLM 调用失败：${e?.message ?? e}`] };
	}
	finally { if (timer) clearTimeout(timer); }
}
