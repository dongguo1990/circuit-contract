/**
 * 面板与扩展的通信（postMessage 通道）
 *
 * 背景：`sys_IFrame` 打开的是扩展包内的 HTML，它拿不到 `eda` API。
 * 我们让 iframe 主动 postMessage 给编辑器窗口（扩展代码就跑在这个窗口里），
 * 扩展收到后用 `event.source` 回发数据——不需要持有 iframe 句柄。
 *
 * 协议（全部带 __cc: 1 以便区分）：
 *   iframe → 扩展：{ __cc:1, type:'hello' } | { __cc:1, type:'request' }
 *   扩展 → iframe：{ __cc:1, type:'data', payload:{ project, locks, counts } }
 */

export interface PanelLock {
	id: string
	type: string
	title?: string
	strength: string
	members?: number
	target?: string
	note?: string
	how?: string
	at?: string
}

export interface PanelPayload {
	project: string
	generatedAt: string
	version?: string
	locks: PanelLock[]
	counts: { total: number, hard: number, soft: number, advisory: number }
	lastAction?: any
	error?: string
}
