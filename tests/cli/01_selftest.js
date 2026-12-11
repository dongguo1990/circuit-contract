// 用例 1：建契约 → 写镜像 → 判定（应 PASS）
// 运行：lceda-pro invoke --session <id> --ext-uuid <uuid> --code-file tests/cli/01_selftest.js --args '{"designator":"U4"}'
const designator = (typeof __CLI__ !== "undefined" && __CLI__ && __CLI__.args && __CLI__.args.designator) || "U4";

const res = await globalThis.__cc.selftest(designator);

const problems = [];
if (!res || res.error) problems.push("selftest error: " + (res && res.error));
else {
	if (!res.locks || res.locks < 1) problems.push("没有创建契约");
	if (!res.mirror || !res.mirror.exists) problems.push("镜像文件未落地");
	if (res.fail !== 0) problems.push("判定出现 FAIL：" + JSON.stringify(res.verdicts));
}
if (problems.length) throw new Error(problems.join("; "));

return { ok: true, case: "01_selftest", target: res.target, locks: res.locks, mirror: res.mirror, pass: res.pass, fail: res.fail };
