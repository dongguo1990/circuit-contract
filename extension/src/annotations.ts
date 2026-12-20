/**
 * 契约考古：从原理图/PCB 的文字注记里挖契约提案（纯逻辑，不依赖 eda API）。
 *
 * 三条硬约束（产品原则，不可破）：
 *   1. 提案不自动落库，必须人工确认；
 *   2. 默认 advisory；
 *   3. 每条保留原文与位置，可回溯。
 */

export type ProposalType = 'identity' | 'presence' | 'stackup' | 'keepout' | 'decoupling' | 'note' | 'length-budget' | 'impedance';

export interface AnnotationSource {
	page: string
	primitiveId: string
	x?: number
	y?: number
	text: string
}

export interface AnchorCandidate { designator: string; device: string; footprint?: string; distance?: number; confidence: number }

export interface AnnotationProposal {
	type: ProposalType
	strength: 'advisory'
	designator: string
	how: string
	confidence: number
	expect: Record<string, any>
	source: AnnotationSource
	reason: string
	candidates?: AnchorCandidate[]
	/** 锚点域：part（器件，默认）/ net（网络，如 length-budget）/ board */
	anchorKind?: 'part' | 'net' | 'board'
}

export interface PartLite {
	designator: string
	device: string
	footprint?: string
	uniqueId?: string
	primitiveId?: string
	x?: number
	y?: number
	value?: string
	supplierId?: string
	params?: Record<string, string>
}

const NOISE = /设计流程|快捷键|顶部菜单|右键菜单|步骤|扫码|微信|联系|公众号|技术支持|电气连接/;

const RULES: { type: ProposalType; re: RegExp; reason: string }[] = [
	{ type: 'presence', re: /不可(删除|删)|必须保留/, reason: '存在性约束' },
	{ type: 'identity', re: /(必须|不可换|不能换|指定|型号|料号|替代)/, reason: '器件同一性约束' },
	{ type: 'identity', re: /不可(随意)?(修改|更改|改)|不能(改|动)|不要动|别动/, reason: '禁止改动的约束' },
	{ type: 'stackup', re: /板厚|层数|四层|4\s*层|阻抗/, reason: '叠层/阻抗约束' },
	{ type: 'keepout', re: /净空|禁布|禁放|远离|间距/, reason: '空间禁布约束' },
	{ type: 'decoupling', re: /去耦|旁路|滤波/, reason: '去耦/滤波约束' },
];

const DESIGNATOR = /\b([URCLDQJPFXY])(\d{1,3})\b/i;
const ALL_DESIGNATORS = /\b([URCLDQJPFXY])(\d{1,3})\b/gi;

/** 返回 null 表示不是噪声；否则返回丢弃原因。 */
export function noiseReason(text: string): string | null {
	const t = text.trim();
	if (!t) return '空文本';
	if (NOISE.test(t)) return '模板/教程噪声';
	// 多行且以 "1-" / "3、" 开头的说明段落
	if (t.split('\n').length >= 2 && /^\s*\d+\s*[-、.]/.test(t)) return '分步说明段落';
	// 短标签：无数字且 <= 8 字（图框标题，如 "电源输入"）
	if (t.length <= 8 && !/\d/.test(t)) return '短标签（图框标题）';
	if (t.length > 160) return '过长文本（说明段）';
	return null;
}

/** 从文本推断契约类型；未命中返回 null。 */
export function classify(text: string): { type: ProposalType; reason: string } | null {
	for (const r of RULES) {
		if (r.re.test(text)) return { type: r.type, reason: r.reason };
	}
	return null;
}

/** 从文本里找位号（取最后一个，避免 "C1 和 C2" 时误取第一个）。 */
export function designatorIn(text: string): string | null {
	const all = text.match(ALL_DESIGNATORS);
	if (!all || !all.length) return null;
	return all[all.length - 1].toUpperCase();
}

/** 位号优先；否则在半径内找最近器件。 */
export function anchorFor(
	text: string,
	parts: PartLite[],
	pos?: { x?: number, y?: number },
	radius = 300,
): { part: PartLite; how: string; confidence: number } | null {
	const des = designatorIn(text);
	if (des) {
		const hit = parts.find(p => p.designator.toUpperCase() === des);
		if (hit) return { part: hit, how: `designator:${des}`, confidence: 0.9 };
	}
	if (pos && pos.x !== undefined && pos.y !== undefined) {
		let best: PartLite | null = null;
		let bestD = Infinity;
		for (const p of parts) {
			if (p.x === undefined || p.y === undefined) continue;
			const d = Math.hypot(p.x - pos.x, p.y - pos.y);
			if (d < bestD) { bestD = d; best = p; }
		}
		if (best && bestD <= radius) {
			return { part: best, how: `proximity:${Math.round(bestD)}`, confidence: 0.6 };
		}
	}
	return null;
}

/** 从文字里抽「线长预算」：须同时有 长度/length + 比较符 + 数值(mm/mil/inch) + 文本中出现的一个网络名。
 *  输出的是现有契约类型 length-budget 的同款 expect（{maxMil}），与人工建的 LK-0011 一致。 */
export function lengthBudgetFromText(text: string, nets: string[]): { net: string, maxMil: number } | null {
	if (!/长度|length/i.test(text)) return null;
	const m = text.match(/(?:≤|<=|<|小于|不超过|less\s+than)\s*([0-9]+(?:\.[0-9]+)?)\s*(mm|mil|inch|in)\b/i);
	if (!m) return null;
	const v = Number(m[1]);
	if (!isFinite(v) || v <= 0) return null;
	const unit = m[2].toLowerCase();
	const maxMil = Math.round((unit === 'mm' ? v / 0.0254 : unit === 'mil' ? v : v * 1000) * 10) / 10;
	const found = nets.filter(n => n && text.includes(n)).sort((x, y) => y.length - x.length)[0];
	if (!found) return null;
	return { net: found, maxMil };
}

/** v0.30：从文字里抽阻抗约定 → 现有 impedance 类型的 expect（{ohm,tolerance,mode,nets}）。
 *  需要：阻抗/impedance + 数字+Ω/ohm + 文本里的网络名（差分需要 2 个）。 */
export function impedanceFromText(text: string, nets: string[]): { ohm: number, tolerance: number, mode: 'single' | 'diff', nets: string[] } | null {
	if (!/阻抗|impedance/i.test(text)) return null;
	const zm = text.match(/(?:阻抗|impedance)[^0-9\n]{0,24}?([0-9]+(?:\.[0-9]+)?)\s*(?:Ω|ohm|欧姆|欧)/i);
	if (!zm) return null;
	const ohm = Number(zm[1]);
	if (!isFinite(ohm) || ohm <= 0) return null;
	const tm = text.match(/(?:±|\+-|\+\/-)\s*([0-9]+(?:\.[0-9]+)?)\s*%/);
	const tolerance = tm ? Number(tm[1]) / 100 : 0.1;
	const found = nets.filter(n => n && text.includes(n));
	const diff = /差分|differential|\bdiff\b/i.test(text);
	if (diff) {
		if (found.length < 2) return null;
		return { ohm, tolerance, mode: 'diff', nets: found.slice(0, 2) };
	}
	if (!found.length) return null;
	return { ohm, tolerance, mode: 'single', nets: [found[0]] };
}

export function anchorCandidates(
	text: string,
	parts: PartLite[],
	pos?: { x?: number, y?: number },
	radius = 300,
	limit = 3,
): AnchorCandidate[] {
	if (!pos || pos.x === undefined || pos.y === undefined) return [];
	const near = parts
		.filter(p => p.x !== undefined && p.y !== undefined)
		.map(p => ({ p, d: Math.hypot((p.x as number) - pos.x!, (p.y as number) - pos.y!) }))
		.filter(o => o.d <= radius)
		.sort((a, b) => a.d - b.d)
		.slice(0, limit);
	return near.map((o, i) => ({
		designator: o.p.designator,
		device: o.p.device || '',
		footprint: o.p.footprint || '',
		distance: Math.round(o.d * 10) / 10,
		confidence: Math.max(0.2, Math.round((0.6 - i * 0.1) * 100) / 100),
	}));
}

export function makeProposal(
	text: string,
	source: AnnotationSource,
	parts: PartLite[],
	nets: string[] = [],
): { proposal?: AnnotationProposal; dropped?: string } {
	const noise = noiseReason(text);
	if (noise) return { dropped: noise };

	// 数值型注记（阻抗）→ 复用现有 impedance 类型（expect 里带 nets/ohm/tolerance/mode）
	const iz = nets.length ? impedanceFromText(text, nets) : null;
	if (iz) {
		return { proposal: {
			type: 'impedance', strength: 'advisory', designator: iz.nets[0], anchorKind: 'net',
			how: 'net:' + iz.nets.join('+'), confidence: 0.85,
			expect: { ohm: iz.ohm, tolerance: iz.tolerance, mode: iz.mode, nets: iz.nets },
			source: { ...source, text: text.trim() },
			reason: '阻抗约定（数值注记）',
		} };
	}

	// 数值型注记（线长）→ 复用现有 length-budget 类型 + 同款 expect({maxMil})，锚点是人读网络名
	const lb = nets.length ? lengthBudgetFromText(text, nets) : null;
	if (lb) {
		return { proposal: {
			type: 'length-budget', strength: 'advisory', designator: lb.net, anchorKind: 'net',
			how: 'net:' + lb.net, confidence: 0.85,
			expect: { maxMil: lb.maxMil },
			source: { ...source, text: text.trim() },
			reason: '线长预算（数值注记）',
		} };
	}

	const cls = classify(text);
	if (!cls) return { dropped: '未命中约束规则' };

	const anchor = anchorFor(text, parts, source);
	if (!anchor) return { dropped: '找不到锚点对象' };

	const p = anchor.part;
	const cands = anchor.how.startsWith('proximity') ? anchorCandidates(text, parts, source) : undefined;
	// identity：用当前器件的全量同一性（device/footprint/supplierId/value/params）——
	// 只填 device+footprint 的话，带 value 的器件判定会 WARN「未约定参数值」（v0.26.1 在 LLM 提案里同样修过）。
	const expect: Record<string, any> = cls.type === 'identity'
		? {
			device: p.device,
			...(p.footprint ? { footprint: p.footprint } : {}),
			...(p.supplierId ? { supplierId: p.supplierId } : {}),
			...(p.value ? { value: p.value } : {}),
			...(p.params && Object.keys(p.params).length ? { params: p.params } : {}),
		}
		: cls.type === 'presence'
			? { must: true, text: text.trim() }
			: { text: text.trim() };

	return {
		proposal: {
			type: cls.type,
			strength: 'advisory',
			designator: p.designator,
			how: anchor.how,
			confidence: anchor.confidence,
			expect,
			source: { ...source, text: text.trim() },
			reason: cls.reason,
			...(cands && cands.length ? { candidates: cands } : {}),
		},
	};
}
