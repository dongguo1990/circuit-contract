// 用例 3：注入一条指向不存在器件的契约 → 判定必须为 MISSING 且计入 FAIL（fail-closed）
// 运行：lceda-pro invoke --session <id> --ext-uuid <uuid> --code-file tests/cli/03_negative.js --args '{"designator":"U4"}'
const designator = (typeof __CLI__ !== "undefined" && __CLI__ && __CLI__.args && __CLI__.args.designator) || "U4";
const info = await eda.dmt_Project.getCurrentProjectInfo();
if (!info || !info.uuid) throw new Error("拿不到当前工程 uuid");

const back = globalThis.__cc;
const doc = await back.loadDocAsync(info.uuid, info.friendlyName);
const baseCount = doc.locks.length;

doc.locks.push({
	id: "L-FAKE-999",
	type: "identity",
	strength: "hard",
	anchor: { humanRef: "U9_NO_SUCH", fingerprint: { kind: "part", device: "NE555P" } },
	expect: { device: "NE555P" },
	provenance: { how: "dsl", by: "self-test", at: new Date().toISOString(), note: "negative test" },
});

let during = null;
try {
	await back.saveDoc(doc);
	const res = await back.selftest(designator);
	during = { locks: res.locks, pass: res.pass, fail: res.fail, verdicts: res.verdicts };
	if (!res.fail || res.fail < 1) throw new Error("负向用例失败：未把不存在的契约计入 FAIL");
	const missing = (res.verdicts || []).find(v => v.status === "MISSING");
	if (!missing) throw new Error("负向用例失败：没有 MISSING 状态");
}
finally {
	// 无论成败都清理，避免污染用户工程
	const cleanup = await back.loadDocAsync(info.uuid, info.friendlyName);
	cleanup.locks = cleanup.locks.filter(l => l.id !== "L-FAKE-999");
	await back.saveDoc(cleanup);
}

return { ok: true, case: "03_negative", baseCount, during };
