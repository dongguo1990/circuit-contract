// CircuitContract PoC — baseline extractor v0.2 (read-only)
// Run: lceda-pro invoke --session <id> --code-file <this>
// Returns a JSON string; never writes to the project.

const t = {};
const T = () => Date.now();
const t0 = T();

async function digest(text) {
  try {
    const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(h)).map(b => b.toString(16).padStart(2, "0")).join("");
  } catch (e) {
    let h1 = 0x811c9dc5, h2 = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = (h1 ^ c) * 16777619 >>> 0;
      h2 = (h2 ^ (c + 7)) * 16777619 >>> 0;
    }
    return "fnv:" + h1.toString(16) + h2.toString(16);
  }
}

function canon(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  const keys = Object.keys(v).sort();
  return "{" + keys.map(k => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
}

// ---------- phase A: schematic ----------
const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
const page = pages[0];
const tabA = await eda.dmt_EditorControl.openDocument(page.uuid);
const readyA = await eda.dmt_EditorControl.waitForDocumentReady(tabA, 20000);
if (!readyA) throw new Error("schematic page not ready: " + page.name);

const comps = await eda.sch_PrimitiveComponent.getAll();
t.activateSch = t.components = T() - t0;

const kindOf = c => (c.componentType === "part" ? "part"
  : c.componentType === "netflag" ? "netflag"
  : c.componentType === "netport" ? "netport"
  : c.componentType === "sheet" ? "sheet" : (c.componentType || "other"));

const parts = comps.filter(c => kindOf(c) === "part")
  .map(c => ({
    designator: c.designator || "",
    uniqueId: c.uniqueId || "",
    device: c.component ? c.component.name : "",
    deviceUuid: c.component ? c.component.uuid : "",
    footprint: c.footprint ? c.footprint.name : "",
    footprintUuid: c.footprint ? c.footprint.uuid : "",
    supplierId: c.supplierId || "",
    manufacturerId: c.manufacturerId || "",
    value: (c.otherProperty && c.otherProperty["Value"]) || "",
    params: (function (o) {
      const keys = ["Tolerance", "Voltage Rated", "Temperature Coefficient", "Power", "Dielectric", "Precision"];
      const out = {};
      if (o) for (const k of keys) if (o[k]) out[k] = String(o[k]).trim();
      return out;
    })(c.otherProperty),
    inBom: c.addIntoBom !== false,
    inPcb: c.addIntoPcb !== false,
    locked: (c.locked === undefined ? null : c.locked)
  }))
  .sort((a, b) => a.designator.localeCompare(b.designator));

const nlRaw = await eda.sch_Netlist.getNetlist();
t.netlist = T() - t0;
if (!nlRaw || nlRaw.length < 10) throw new Error("empty netlist");
const nl = JSON.parse(nlRaw);

const nets = {};
const unconnectedPins = [];
let pinCount = 0;
for (const uid of Object.keys(nl.components || {})) {
  const c = nl.components[uid];
  const pim = c.pinInfoMap || {};
  const designator = (c.props && (c.props["Designator"] || c.props["designator"])) || uid;
  for (const pn of Object.keys(pim)) {
    const p = pim[pn];
    pinCount++;
    if (!p.net) { unconnectedPins.push([designator, p.number || pn, p.name || ""]); continue; }
    (nets[p.net] = nets[p.net] || []).push([designator, p.number || pn, p.name || ""]);
  }
}
for (const n of Object.keys(nets)) nets[n].sort();
unconnectedPins.sort();

const constraints = {
  netClass: nl.netClass || {},
  differentialPair: nl.differentialPair || {},
  equalLengthNetGroup: nl.equalLengthNetGroup || {},
  differentialPairGroups: nl.differentialPairGroups || {},
  designRule: nl.designRule || {}
};

// schematic ERC (verbose mode returns ISCH_DrcError[]; type: fatalError|error|warn)
let erc = null, ercError = null;
try {
  const e0 = T();
  const r = await eda.sch_Drc.check(true, false, true);
  t.erc = T() - e0;
  const items = Array.isArray(r) ? r.map(v => (typeof v === "string" ? { raw: v } : {
    type: v.type || "", rule: v.rule || "", net: v.net || "",
    objectCount: (v.primitives || []).length,
    objects: (v.primitives || []).slice(0, 12).map(p => p.name).filter(Boolean)
  })) : [{ raw: String(r) }];
  erc = { count: items.length, items };
} catch (e) { ercError = String((e && e.message) || e); }

// ---------- phase B: pcb ----------
const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
let pcbInfo = null, drc = null, drcError = null;
if (pcbs.length) {
  const p = pcbs[0];
  const tabB = await eda.dmt_EditorControl.openDocument(p.uuid);
  const readyB = await eda.dmt_EditorControl.waitForDocumentReady(tabB, 20000);
  const d0 = T();
  try {
    const r = await eda.pcb_Drc.checkDetailed();
    t.drc = T() - d0;
    const vs = (r.violations || []).map(v => ({
      rule: v.ruleName, type: v.errorType,
      obj1Type: v.obj1Type, obj2Type: v.obj2Type,
      layers: v.layerIds, at: v.position,
      note: (v.explanation || "").slice(0, 160)
    }));
    drc = { state: r.state, totalCount: r.totalCount, failedItems: r.failedItems, violations: vs };
  } catch (e) { drcError = String((e && e.message) || e); }
  pcbInfo = { name: p.name, uuid: p.uuid, ready: readyB };
}

// ---------- digests ----------
const digests = {
  topology: await digest(canon(nets)),
  bom: await digest(canon(parts)),
  constraints: await digest(canon(constraints)),
  drc: await digest(canon(drc)),
  erc: await digest(canon(erc))
};
t.total = T() - t0;

const proj = (await eda.dmt_Project.getCurrentProjectInfo()) || {};

const baseline = {
  schema: "circuit-contract/baseline@0.2",
  capturedAt: new Date().toISOString(),
  project: { name: proj.friendlyName || "", uuid: proj.uuid || "" },
  schematic: {
    page: { name: page.name, uuid: page.uuid },
    parts,
    nets,
    unconnectedPins,
    stats: {
      objects: comps.length,
      byKind: {
        part: comps.filter(c => kindOf(c) === "part").length,
        netflag: comps.filter(c => kindOf(c) === "netflag").length,
        netport: comps.filter(c => kindOf(c) === "netport").length,
        sheet: comps.filter(c => kindOf(c) === "sheet").length
      },
      parts: parts.length, pins: pinCount,
      nets: Object.keys(nets).length,
      unconnectedPins: unconnectedPins.length
    }
  },
  constraints, erc, ercError,
  pcb: pcbInfo, drc, drcError,
  digests, timing: t,
  host: { cli: "lceda-pro 4.1.126", extractor: "cc-poc/0.2" }
};

return JSON.stringify(baseline);
