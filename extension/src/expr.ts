/**
 * 受限表达式求值器（不依赖 eval / Function，适配扩展沙箱）。
 *
 * 支持：
 *   数字（含 1e-9 科学计数）、标识符（位号）、+ - * / % **、
 *   比较 == != < <= > >=、逻辑 and/or/&&/||、括号、函数 abs/min/max/round
 */

type Token =
	| { kind: 'num', value: number }
	| { kind: 'ident', value: string }
	| { kind: 'op', value: string };

const OPS = ['**', '==', '!=', '<=', '>=', '&&', '||', '+', '-', '*', '/', '%', '<', '>', '(', ')', ','];

export function tokenize(expr: string): Token[] {
	const tokens: Token[] = [];
	let i = 0;

	while (i < expr.length) {
		const ch = expr[i];

		if (/\s/.test(ch)) { i++; continue; }

		if (/[0-9.]/.test(ch)) {
			let j = i;
			while (j < expr.length && /[0-9.eE+-]/.test(expr[j])) {
				// 只在 e/E 后允许正负号
				if ((expr[j] === '+' || expr[j] === '-') && !/[eE]/.test(expr[j - 1])) break;
				j++;
			}
			const text = expr.slice(i, j);
			const num = Number(text);
			if (!Number.isFinite(num)) throw new Error(`非法数字 ${text}`);
			tokens.push({ kind: 'num', value: num });
			i = j;
			continue;
		}

		if (/[A-Za-z_]/.test(ch)) {
			let j = i;
			while (j < expr.length && /[A-Za-z0-9_]/.test(expr[j])) j++;
			const word = expr.slice(i, j);
			if (word === 'and') tokens.push({ kind: 'op', value: '&&' });
			else if (word === 'or') tokens.push({ kind: 'op', value: '||' });
			else tokens.push({ kind: 'ident', value: word });
			i = j;
			continue;
		}

		const op = OPS.find(o => expr.startsWith(o, i));
		if (!op) throw new Error(`无法识别的字符 ${ch}`);
		tokens.push({ kind: 'op', value: op });
		i += op.length;
	}

	return tokens;
}

const FUNCS: Record<string, (...args: number[]) => number> = {
	abs: Math.abs,
	min: Math.min,
	max: Math.max,
	round: Math.round,
};

export function evaluateExpression(expr: string, vars: Record<string, number>): number | boolean {
	const tokens = tokenize(expr);
	let pos = 0;

	const peek = () => tokens[pos];
	const eat = (value?: string) => {
		const t = tokens[pos];
		if (!t) throw new Error('表达式意外结束');
		if (value !== undefined && (t.kind !== 'op' || t.value !== value)) {
			throw new Error(`期望 ${value}，实际 ${t.value}`);
		}
		pos++;
		return t;
	};

	function parseOr(): number | boolean {
		let left = parseAnd();
		while (peek()?.kind === 'op' && (peek() as any).value === '||') {
			eat('||');
			const right = parseAnd();
			left = Boolean(left) || Boolean(right);
		}
		return left;
	}

	function parseAnd(): number | boolean {
		let left = parseCompare();
		while (peek()?.kind === 'op' && (peek() as any).value === '&&') {
			eat('&&');
			const right = parseCompare();
			left = Boolean(left) && Boolean(right);
		}
		return left;
	}

	function parseCompare(): number | boolean {
		let left = parseAdd();
		for (;;) {
			const t = peek();
			if (!t || t.kind !== 'op') break;
			if (!['==', '!=', '<', '<=', '>', '>='].includes(t.value)) break;
			eat(t.value);
			const right = parseAdd();
			const l = Number(left);
			const r = Number(right);
			switch (t.value) {
				case '==': left = l === r; break;
				case '!=': left = l !== r; break;
				case '<': left = l < r; break;
				case '<=': left = l <= r; break;
				case '>': left = l > r; break;
				case '>=': left = l >= r; break;
			}
		}
		return left;
	}

	function parseAdd(): number {
		let left = parseMul();
		for (;;) {
			const t = peek();
			if (!t || t.kind !== 'op' || (t.value !== '+' && t.value !== '-')) break;
			eat(t.value);
			const right = parseMul();
			left = t.value === '+' ? Number(left) + Number(right) : Number(left) - Number(right);
		}
		return Number(left);
	}

	function parseMul(): number {
		let left = parsePow();
		for (;;) {
			const t = peek();
			if (!t || t.kind !== 'op' || !['*', '/', '%'].includes(t.value)) break;
			eat(t.value);
			const right = parsePow();
			const l = Number(left);
			const r = Number(right);
			if (t.value === '*') left = l * r;
			else if (t.value === '/') left = l / r;
			else left = l % r;
		}
		return left;
	}

	function parsePow(): number {
		let left = parseUnary();
		if (peek()?.kind === 'op' && (peek() as any).value === '**') {
			eat('**');
			const right = parsePow();
			left = Math.pow(Number(left), Number(right));
		}
		return left;
	}

	function parseUnary(): number {
		const t = peek();
		if (t && t.kind === 'op' && (t.value === '-' || t.value === '+')) {
			eat(t.value);
			const v = parseUnary();
			return t.value === '-' ? -Number(v) : Number(v);
		}
		return parsePrimary();
	}

	function parsePrimary(): number {
		const t = peek();
		if (!t) throw new Error('表达式意外结束');

		if (t.kind === 'num') { eat(); return t.value; }

		if (t.kind === 'ident') {
			eat();
			const next = peek();
			if (next && next.kind === 'op' && next.value === '(') {
				eat('(');
				const args: number[] = [];
				if (!(peek()?.kind === 'op' && (peek() as any).value === ')')) {
					args.push(Number(parseOr()));
					while (peek()?.kind === 'op' && (peek() as any).value === ',') {
						eat(',');
						args.push(Number(parseOr()));
					}
				}
				eat(')');
				const fn = FUNCS[t.value];
				if (!fn) throw new Error(`不允许的函数 ${t.value}`);
				return fn(...args);
			}
			if (!(t.value in vars)) throw new Error(`未知对象 ${t.value}`);
			return vars[t.value];
		}

		if (t.kind === 'op' && t.value === '(') {
			eat('(');
			const v = parseOr();
			eat(')');
			return Number(v);
		}

		throw new Error(`无法解析的记号 ${JSON.stringify(t)}`);
	}

	const result = parseOr();
	if (pos !== tokens.length) throw new Error('表达式末尾有多余内容');
	return result;
}
