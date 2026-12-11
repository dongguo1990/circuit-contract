// 用例 2：删掉扩展配置 → 从镜像恢复 → 自动回写配置（"重装不丢"的等价验证）
// 运行：lceda-pro invoke --session <id> --ext-uuid <uuid> --code-file tests/cli/02_restore.js
const info = await eda.dmt_Project.getCurrentProjectInfo();
if (!info || !info.uuid) throw new Error("拿不到当前工程 uuid");

const key = "cc:contract:" + info.uuid;
const back = globalThis.__cc;

const before = eda.sys_Storage.getExtensionUserConfig(key);
if (!before || !before.locks || !before.locks.length) throw new Error("前置条件失败：扩展配置里没有契约，请先跑 01_selftest");

await eda.sys_Storage.deleteExtensionUserConfig(key);
const afterDelete = eda.sys_Storage.getExtensionUserConfig(key);
if (afterDelete && afterDelete.locks && afterDelete.locks.length) throw new Error("删除配置失败");

const restored = await back.loadDocAsync(info.uuid, info.friendlyName);
if (!restored.locks.length) throw new Error("镜像恢复失败：契约条数为 0");

await new Promise(r => setTimeout(r, 200));
const rewritten = eda.sys_Storage.getExtensionUserConfig(key);
if (!rewritten || !rewritten.locks || !rewritten.locks.length) throw new Error("恢复后未回写配置");

return {
	ok: true,
	case: "02_restore",
	beforeLocks: before.locks.length,
	afterDeleteLocks: 0,
	restoredLocks: restored.locks.length,
	configRewritten: true,
};
