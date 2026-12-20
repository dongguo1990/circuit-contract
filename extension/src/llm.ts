/**
 * 可选的 LLM 适配器：把自然语言约束改写成表达式。
 *
 * 设计原则：
 * 1. 默认关闭；只有用户显式配置后才发请求；
 * 2. 输入/输出都必须落在"表达式"上，模型不能直接改契约；
 * 3. 输出必须通过白名单校验，否则丢弃并回退规则解析。
 */

export interface LlmConfig {
	enabled: boolean
	endpoint: string
	apiKey?: string
	model?: string
	timeoutMs?: number
}

export const DEFAULT_LLM_CONFIG: LlmConfig = {
	enabled: false,
	endpoint: '',
	model: '',
	timeoutMs: 12000,
};

const ALLOWED_EXPR = /^[0-9A-Za-z_+\-*/().<>=!&|% ,]*$/;

export function validateExpr(expr: string, designators: string[]): { ok: boolean, reason?: string } {
	const text = String(expr || '').trim();
	if (!text) return { ok: false, reason: '表达式为空' };
	if (!ALLOWED_EXPR.test(text)) return { ok: false, reason: '表达式含不允许的字符' };

	const calls = new Set<string>();
	for (const m of text.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) calls.add(m[1]);

	const allowedFns = new Set(['abs', 'min', 'max', 'round']);
	const known = new Set(designators);
	const bare = text
		.replace(/\.[A-Za-z_][A-Za-z0-9_]*/g, '')
		.replace(/'[^']*'|"[^"]*"/g, ' ');

	for (const m of bare.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
		const name = m[0];
		if (allowedFns.has(name) || calls.has(name) || name === 'and' || name === 'or') continue;
		if (!known.has(name)) return { ok: false, reason: `表达式引用了未知对象 ${name}` };
	}
	return { ok: true };
}

interface ParseOutcome {
	ok: boolean
	expr: string
	notes: string[]
	source: 'rule' | 'llm'
}

/** 调用 OpenAI 兼容的 /chat/completions 接口。失败时返回 ok:false，不抛异常。 */
export async function parseViaLLM(
	text: string,
	designators: string[],
	cfg: LlmConfig,
	fetcher: typeof fetch = globalThis.fetch,
): Promise<ParseOutcome> {
	const notes: string[] = [];
	if (!cfg || !cfg.enabled) return { ok: false, expr: '', notes: ['LLM 未启用'], source: 'llm' };
	if (!cfg.endpoint) return { ok: false, expr: '', notes: ['LLM 端点未配置'], source: 'llm' };

	const prompt = [
		'把下面的电路约束改写成一行表达式。',
		`只能使用这些位号：${designators.join(', ') || '(未提供)'}`,
		'允许：数字（可写 47nF/10k）、位号、+ - * / ( )、比较符、and/or、abs/min/max/round。',
		'只输出 JSON：{"expr":"..."}，不要解释。',
		'',
		`约束：${text}`,
	].join('\n');

	let timer: any = null;
	const timeoutMs = cfg.timeoutMs ?? 12000;
	try {
		const fetchP = fetcher(cfg.endpoint, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
			},
			body: JSON.stringify({
				model: cfg.model || 'gpt-4o-mini',
				temperature: 0,
				messages: [{ role: 'user', content: prompt }],
			}),
		});
		const timeoutP = new Promise<any>((_, reject) => { timer = setTimeout(() => reject(new Error(`LLM 超时 ${timeoutMs}ms`)), timeoutMs); });
		const res: any = await Promise.race([fetchP, timeoutP]);

		if (!res.ok) return { ok: false, expr: '', notes: [`LLM 返回 HTTP ${res.status}`], source: 'llm' };

		const data: any = await res.json();
		const content = data?.choices?.[0]?.message?.content ?? data?.content ?? '';
		const match = String(content).match(/\{[\s\S]*\}/);
		if (!match) return { ok: false, expr: '', notes: ['LLM 输出不是 JSON'], source: 'llm' };

		const parsed = JSON.parse(match[0]);
		const expr = String(parsed.expr || '').trim();
		const check = validateExpr(expr, designators);
		if (!check.ok) return { ok: false, expr: '', notes: [`LLM 表达式未通过校验：${check.reason}`], source: 'llm' };

		return { ok: true, expr, notes: ['由 LLM 生成，请人工复核'], source: 'llm' };
	}
	catch (e: any) {
		return { ok: false, expr: '', notes: [`LLM 调用失败：${e?.message ?? e}`], source: 'llm' };
	}
	finally {
		if (timer) clearTimeout(timer);
	}
}
