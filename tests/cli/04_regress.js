// 用例 4：4.x 接口回归（文档激活 / 器件 / 网表 / PCB 详细 DRC），并给出耗时
// 运行：lceda-pro invoke --session <id> --code-file tests/cli/04_regress.js
const T = () => Date.now();
const out = { steps: [] };

const t0 = T();
const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
if (!pages.length) throw new Error("工程里没有原理图页");
out.steps.push(`pages=${pages.length} pcbs=${pcbs.length} (${T() - t0}ms)`);

const t1 = T();
const tab = await eda.dmt_EditorControl.openDocument(pages[0].uuid);
const activated = await eda.dmt_EditorControl.activateDocument(tab);
const ready = await eda.dmt_EditorControl.waitForDocumentReady(tab, 15000);
if (!activated || !ready) throw new Error("文档激活失败：activate=" + activated + " ready=" + ready);
const comps = await eda.sch_PrimitiveComponent.getAll();
out.steps.push(`activate+ready comps=${comps.length} (${T() - t1}ms)`);

const t2 = T();
const nl = JSON.parse(await eda.sch_Netlist.getNetlist());
const nets = new Set();
for (const uid of Object.keys(nl.components || {})) {
	for (const pn of Object.keys(nl.components[uid].pinInfoMap || {})) {
		const n = nl.components[uid].pinInfoMap[pn].net;
		if (n) nets.add(n);
	}
}
out.steps.push(`netlist components=${Object.keys(nl.components).length} nets=${nets.size} (${T() - t2}ms)`);

if (pcbs.length) {
	const t3 = T();
	const tabP = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
	await eda.dmt_EditorControl.activateDocument(tabP);
	const r = await eda.pcb_Drc.checkDetailed();
	out.drc = { state: r.state, total: r.totalCount, ms: T() - t3 };
	out.steps.push(`pcb drc ${out.drc.ms}ms state=${r.state}`);
}

return { ok: true, case: "04_regress", ...out };
