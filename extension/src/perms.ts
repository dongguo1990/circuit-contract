/** 角色与动作守卫（纯函数，便于 node 直接测试）。 */

export type Role = 'owner' | 'designer' | 'reviewer' | 'agent';
export type Action = 'create' | 'update' | 'delete' | 'approve' | 'propose';
export type Mode = 'personal' | 'collaboration';

export const ROLES: Role[] = ['owner', 'designer', 'reviewer', 'agent'];

export const ROLE_LABEL: Record<Role, string> = {
	owner: '所有者',
	designer: '设计者',
	reviewer: '评审',
	agent: 'AI 代理',
};

const MATRIX: Record<Role, Action[]> = {
	owner: ['create', 'update', 'delete', 'approve', 'propose'],
	designer: ['create', 'update', 'propose'],
	reviewer: ['approve', 'propose'],
	agent: ['propose'],
};

/**
 * 是否允许某角色执行某动作。
 * @param strength 目标强度：designer 只能创建/修改 soft、advisory；hard 需 owner
 */
export function allowed(role: Role, action: Action, mode: Mode = 'personal', strength?: string): boolean {
	if (mode === 'personal') return true;

	const actions = MATRIX[role] || [];
	if (!actions.includes(action)) return false;

	if (role === 'designer' && (action === 'create' || action === 'update')) {
		if (strength === 'hard') return false;
	}
	return true;
}

/** 动作被拒时的解释文案。 */
export function denyReason(role: Role, action: Action, strength?: string): string {
	if (role === 'agent') return 'AI 代理只能提出提案，不能直接建/改/删/批准契约';
	if (role === 'reviewer') return '评审角色只能批准基线或提提案，不能建/改/删契约';
	if (role === 'designer' && strength === 'hard') return '设计者不能创建或修改 hard 强度契约，请由所有者操作';
	return `当前角色（${ROLE_LABEL[role]}）无权执行该操作`;
}
