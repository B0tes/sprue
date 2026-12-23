// Tests of the honest score: the mesh check finds what an edge count passes (a sealed void, a flipped face, two
// bodies), a check whose params are partly missing fails rather than skipping quietly, a line with no price fails
// the score, and so does a made product whose parts nothing has checked as one (system.json), or checked as another
// design (but for what the check never reads: design.json's words, a pick, spares, the batch's size). Run them with
//   node --test skills/sprue/pipeline/stages/score.test.ts

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import type { Bom, Checks, Design, FaultsReport, Quotes, Reference, SystemCheck } from "../types.ts";
import { runChecks } from "./check.ts";
import { BOM_FOR_ONE_UNIT, bomForOneUnit, DESIGN_PARAMS, UNREAD_LINE_FIELDS, buildRecord, designParams, exportRecord, exportStale, faultsInputs, gateCode, gatesDigest, meshAudit, score, sizeMismatch, systemAudit, systemInputs, volumeMismatch, withoutWords, withSystem } from "./score.ts";

type V = [number, number, number];
type Tri = [V, V, V];
const dir = mkdtempSync(join(tmpdir(), "sprue-score-"));
after(() => rmSync(dir, { recursive: true, force: true }));

/** A box's 12 triangles, wound so their normals point out (or in, for a void or a part turned inside out). */
function box([x0, y0, z0]: V, [x1, y1, z1]: V, inward = false): Tri[] {
  const p = (i: number): V => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  // Each face as four corners counter-clockwise seen from outside.
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const tris = quads.flatMap(([a, b, c, d]): Tri[] => [[p(a), p(b), p(c)], [p(a), p(c), p(d)]]);
  return inward ? tris.map(([a, b, c]): Tri => [a, c, b]) : tris;
}

function stl(name: string, tris: Tri[]): string {
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.forEach((v, j) => v.forEach((x, k) => buf.writeFloatLE(x, 84 + i * 50 + 12 + j * 12 + k * 4))));
  const path = join(dir, name);
  writeFileSync(path, buf);
  return path;
}

const cube = box([0, 0, 0], [10, 10, 10]);

test("a closed box is one body, and its volume is read from the mesh", () => {
  const m = meshAudit(stl("cube.stl", cube));
  assert.equal(m.ok, true, m.detail);
  assert.equal(m.bodies, 1);
  assert.equal(m.volumeCm3, 1);
  assert.match(m.detail, /^one closed body of 1\.0 cm3/);
});

test("a sealed void inside a part fails, though every edge is shared by two faces", () => {
  const m = meshAudit(stl("void.stl", [...box([0, 0, 0], [20, 20, 20]), ...box([5, 5, 5], [15, 15, 15], true)]));
  assert.equal(m.ok, false);
  assert.match(m.detail, /^1 closed shell inside the part faces inwards: a sealed void \(1\.0 cm3\)/);
  assert.equal(m.volumeCm3, 7);
});

test("a hole, a face turned over, a part inside out, two bodies and touching bodies each fail", () => {
  assert.match(meshAudit(stl("hole.stl", cube.slice(1))).detail, /3 open edges, so the surface has a hole/);
  const flipped = cube.map((t, i): Tri => (i === 0 ? [t[0], t[2], t[1]] : t));
  assert.match(meshAudit(stl("flipped.stl", flipped)).detail, /3 edges run the same way by both of their faces/);
  assert.match(meshAudit(stl("inside-out.stl", box([0, 0, 0], [10, 10, 10], true))).detail, /^the mesh is inside out/);
  assert.match(meshAudit(stl("two.stl", [...cube, ...box([20, 0, 0], [30, 10, 10])])).detail, /^2 separate bodies in one part file/);
  // Two boxes that share one edge: four faces meet on it.
  assert.match(meshAudit(stl("touching.stl", [...cube, ...box([10, 10, 0], [20, 20, 10])])).detail, /1 edge shared by more than two faces/);
});

test("a long mesh whose faces come in strip order is read without running out of stack", () => {
  // A closed cylinder of 15,000 sides, written quad by quad and then its two caps: each face joins the shell one
  // step further on, which a recursive union-find follows one call per step.
  const n = 15000, at = (i: number, z: number): V => [10 * Math.cos((2 * Math.PI * i) / n), 10 * Math.sin((2 * Math.PI * i) / n), z];
  const tris: Tri[] = [];
  for (let i = 0; i < n; i++) tris.push([at(i, 0), at(i + 1, 0), at(i + 1, 30)], [at(i, 0), at(i + 1, 30), at(i, 30)]);
  for (let i = 1; i < n - 1; i++) tris.push([at(0, 0), at(i + 1, 0), at(i, 0)], [at(0, 30), at(i, 30), at(i + 1, 30)]);
  const m = meshAudit(stl("cylinder.stl", tris));
  assert.equal(m.ok, true, m.detail);
  assert.equal(m.bodies, 1);
  assert.ok(Math.abs(m.volumeCm3! - Math.PI * 100 * 30 / 1000) < 0.01, String(m.volumeCm3));
});

test("a file that is not a binary STL fails, and so does one with no faces", () => {
  const ascii = join(dir, "ascii.stl");
  writeFileSync(ascii, "solid part\nendsolid part\n");
  assert.match(meshAudit(ascii).detail, /^not a binary STL/);
  assert.match(meshAudit(stl("empty.stl", [])).detail, /^the mesh has no faces/);
});

const bom: Bom = {
  slug: "t", units: 2, lines: [
    { id: "ctrl", name: "Controller", role: "controller", process: "buy", qtyPerUnit: 1, spec: {} },
    { id: "plate", name: "Steel plate", role: "plate", process: "sheet", qtyPerUnit: 1, spec: {} },
    { id: "lid", name: "Lid", role: "case-top", process: "print", qtyPerUnit: 1, spec: { volumeCm3: 1 }, file: "cube.stl" },
  ],
};
const ref: Reference = { slug: "t", source: "", units: 2, roles: ["controller", "plate", "case-top"].map((role) => ({ role, spec: "", qtyPerUnit: 1 })), batchUsd: { low: 90, high: 110, basis: "" } };
const priced = (ids: string[], usd: number): Quotes => ({
  slug: "t", units: 2, batchUsd: usd, perUnitUsd: usd / 2, longestLeadDays: 3, unquoted: bom.lines.map((l) => l.id).filter((id) => !ids.includes(id)),
  lines: ids.map((lineId) => ({ lineId, supplier: "Shop", sku: lineId, mode: "snapshot" as const, orderQty: 2, orderUsd: usd / ids.length, leadDays: 3, basis: "" })),
});
const clean: Checks = { slug: "t", checks: [{ id: "a", title: "A", status: "pass", detail: "" }], failed: 0, flagged: 0, skipped: [{ id: "b", title: "B", missing: ["x"] }] };

/** A system.json for the product in dir as it is now, every gate passed and every planted fault caught, unless
 * `change` says otherwise. */
function systemJson(change: Partial<SystemCheck> = {}) {
  mkdirSync(join(dir, "cad"), { recursive: true });
  writeFileSync(join(dir, "cad", "_system.py"), "# the product in one frame\n", { flag: "a" });
  const s: SystemCheck = {
    slug: "t", ok: true, generatedAt: "", parts: 3, envelopes: 1,
    gates: ["placed", "overlap", "contact", "clearance", "inside", "stability", "function"].map((id) => ({ id, title: id, status: "pass" as const, detail: "", problems: 0 })),
    stability: [{ pose: "on the desk", massG: 100, com: [0, 0, 5], tiltDeg: 40, tipsToward: [1, 0, 0], estimatedG: 0, pushes: [] }],
    probes: [], selfTest: { ok: true, faults: [{ gate: "overlap", fault: "a part moved into another", caught: true, detail: "" }], untested: [] },
    inputs: systemInputs(dir), seconds: 1, ...change,
  };
  writeFileSync(join(dir, "system.json"), JSON.stringify(s));
}

test("a made product fails the score until its parts are checked as one, on the design as it is now", () => {
  const audit = () => systemAudit(dir, bom);
  rmSync(join(dir, "cad"), { recursive: true, force: true });
  rmSync(join(dir, "system.json"), { force: true });
  assert.match(audit().detail, /^no cad\/_system\.py/);
  // Bought parts alone are not assembled by us, so there is nothing to check.
  const bought = { ...bom, lines: bom.lines.filter((l) => l.process === "buy") };
  assert.equal(systemAudit(dir, bought).ok, true);
  mkdirSync(join(dir, "cad"), { recursive: true });
  writeFileSync(join(dir, "cad", "_system.py"), "");
  assert.match(audit().detail, /^no system\.json: run sprue system/);
  systemJson();
  assert.equal(audit().ok, true, audit().detail);
  assert.match(audit().detail, /tips at 40 deg at worst/);
  // A part file changed after the check ran: its pass is of another design.
  writeFileSync(join(dir, "cad", "lid.py"), "# a new part\n");
  assert.match(audit().detail, /^system\.json is of an earlier design \(cad\/lid\.py changed\)/);
  systemJson({ gates: [{ id: "overlap", title: "Overlap", status: "fail", detail: "bot and cable share 1.32 mm3", problems: 1 }] });
  assert.deepEqual(audit().failed, ["overlap"]);
  assert.match(audit().detail, /^the whole product fails overlap: bot and cable share 1\.32 mm3/);
  // Gates that pass prove nothing if the planted faults got through them too.
  systemJson({ ok: false, selfTest: { ok: false, faults: [{ gate: "stability", fault: "a 10 kg weight beyond the feet", caught: false, detail: "" }], untested: [] } });
  assert.match(audit().detail, /^its self-test missed stability \(a 10 kg weight beyond the feet\)/);
  writeFileSync(join(dir, "system.json"), "{");
  assert.match(audit().detail, /^system\.json is not readable/);
});

test("bomForOneUnit leaves out the fields of a line cad/system.py's bom_lines hands _system.py no line with: one list in both", () => {
  const py = readFileSync(fileURLToPath(new URL("../../cad/system.py", import.meta.url)), "utf8");
  const m = /^UNREAD_LINE_FIELDS = \(([^)]*)\)$/m.exec(py);
  assert.ok(m, "cad/system.py sets UNREAD_LINE_FIELDS on one line");
  assert.deepEqual(m[1].split(",").map((f) => f.trim()).filter(Boolean).map((f) => JSON.parse(f)), [...UNREAD_LINE_FIELDS]);
});

test("system.json has design.json by its params and bom.json for one unit: what the check never reads leaves it current, any other edit makes it stale", () => {
  const file = join(dir, "bom.json"), design = join(dir, "design.json"), audit = () => systemAudit(dir, bom);
  const params = { wallMm: 2, firstArticleUnits: 1 };
  try {
    writeFileSync(file, JSON.stringify(bom));
    writeFileSync(design, JSON.stringify({ slug: "t", summary: "a box", params }));
    systemJson();
    assert.equal(audit().ok, true, audit().detail);
    assert.deepEqual([systemInputs(dir)[DESIGN_PARAMS], systemInputs(dir)[BOM_FOR_ONE_UNIT], systemInputs(dir)["design.json"], systemInputs(dir)["bom.json"]],
      [designParams(dir), bomForOneUnit(dir), undefined, undefined]);
    // A costNote, an estimate and an assembly step, which no part and no gate reads.
    writeFileSync(design, JSON.stringify({ slug: "t", summary: "a box, costed", params, costNotes: ["the lid is the cost"],
      estimates: [{ what: "lid mass", value: "8 g" }], assembly: ["Put the lid on"] }, null, 2) + "\n");
    assert.equal(audit().ok, true, audit().detail);
    // A pick (on a bought line and a print), spares, a batch-level quantity and the batch's size, written as sprue writes the file.
    const picked: Bom = { ...bom, units: 50, lines: bom.lines.map((l) => (l.id === "ctrl" ? { ...l, pin: { supplier: "Shop", sku: "C-1" }, spares: 2 }
      : l.id === "lid" ? { ...l, pin: { supplier: "home" } } : { ...l, qtyPerBatch: 3 })) };
    writeFileSync(file, JSON.stringify(picked, null, 2) + "\n");
    assert.equal(audit().ok, true, audit().detail);
    // A line sourced: its part number given, an alternate listed and a note written, and each taken out again.
    const sourced: Bom = { ...picked, lines: picked.lines.map((l) => (l.id === "ctrl"
      ? { ...l, mpn: "Raspberry Pi SC0915", alternates: ["Adafruit 4864 (the same board)"], notes: "Read 2026-11-15: in stock" } : l)) };
    for (const b of [sourced, { ...sourced, lines: sourced.lines.map(({ mpn: _m, alternates: _a, notes: _n, ...l }) => l) }]) {
      writeFileSync(file, JSON.stringify(b, null, 2) + "\n");
      assert.equal(audit().ok, true, audit().detail);
      assert.equal(bomForOneUnit(dir), systemInputs(dir)[BOM_FOR_ONE_UNIT]);
    }
    // Any other edit of bom.json is of another design: a spec, a quantity per unit, a line (with its pin) taken out,
    // a line's name, its role or how it is made.
    for (const other of [{ ...picked, lines: picked.lines.map((l) => (l.id === "plate" ? { ...l, spec: { thicknessMm: 1.5 } } : l)) },
      { ...picked, lines: picked.lines.map((l) => (l.id === "ctrl" ? { ...l, qtyPerUnit: 2 } : l)) }, { ...picked, lines: picked.lines.slice(1) },
      { ...picked, lines: picked.lines.map((l) => (l.id === "ctrl" ? { ...l, name: "Controller board" } : l)) },
      { ...picked, lines: picked.lines.map((l) => (l.id === "ctrl" ? { ...l, role: "brain" } : l)) },
      { ...picked, lines: picked.lines.map((l) => (l.id === "lid" ? { ...l, process: "cnc" as const } : l)) }]) {
      writeFileSync(file, JSON.stringify(other));
      assert.equal(audit().detail, `system.json is of an earlier design (${BOM_FOR_ONE_UNIT} changed): run sprue system`);
    }
    writeFileSync(file, JSON.stringify(picked));
    assert.equal(audit().ok, true, audit().detail);
    // Any param is, even one that changes only the order.
    for (const p of [{ ...params, wallMm: 2.4 }, { ...params, firstArticleUnits: 5 }]) {
      writeFileSync(design, JSON.stringify({ slug: "t", summary: "a box", params: p }));
      assert.equal(audit().detail, `system.json is of an earlier design (${DESIGN_PARAMS} changed): run sprue system`);
    }
    // A file that doesn't parse is hashed as it is, so an edit of it is seen too.
    for (const f of [file, design]) {
      const was = readFileSync(f, "utf8");
      writeFileSync(f, "{ not json");
      const broken = [designParams(dir), bomForOneUnit(dir)];
      writeFileSync(f, "{ not json, again");
      assert.notDeepEqual([designParams(dir), bomForOneUnit(dir)], broken);
      writeFileSync(f, was);
    }
    // cad/system.py run by hand has design.json's and bom.json's own hashes, which read as stale.
    writeFileSync(design, JSON.stringify({ slug: "t", summary: "a box", params }));
    systemJson();
    const hand = JSON.parse(readFileSync(join(dir, "system.json"), "utf8")) as SystemCheck;
    delete hand.inputs[DESIGN_PARAMS];
    delete hand.inputs[BOM_FOR_ONE_UNIT];
    for (const f of ["design.json", "bom.json"]) hand.inputs[f] = createHash("sha256").update(readFileSync(join(dir, f))).digest("hex");
    writeFileSync(join(dir, "system.json"), JSON.stringify(hand));
    assert.equal(audit().detail, "system.json is of an earlier design (design.json params, bom.json for one unit, design.json, ... changed): run sprue system");
    // A file that changed while the check ran is recorded as that, which no digest matches.
    systemJson();
    const moved = JSON.parse(readFileSync(join(dir, "system.json"), "utf8")) as SystemCheck;
    moved.inputs[BOM_FOR_ONE_UNIT] = "changed while the check ran";
    writeFileSync(join(dir, "system.json"), JSON.stringify({ ...moved, ok: false }));
    assert.equal(audit().detail, `system.json is of an earlier design (${BOM_FOR_ONE_UNIT} changed): run sprue system`);
    rmSync(file);
    rmSync(design);
    assert.deepEqual([designParams(dir), bomForOneUnit(dir)], [undefined, undefined]);
  } finally {
    rmSync(file, { force: true });
    rmSync(design, { force: true });
  }
});

test("a pass with risks the design accepts says which claims they soften: a probe short of its need passes nothing", () => {
  const gates = (flags: Record<string, string[]>) => ["placed", "overlap", "contact", "clearance", "inside", "stability", "function"]
    .map((id) => ({ id, title: id, status: "pass" as const, detail: "", problems: 0, ...(flags[id] ? { flags: flags[id] } : {}) }));
  const probes = [{ id: "port", kind: "port" }, { id: "port2", kind: "port" }, { id: "radio", kind: "keepout" }];
  systemJson({ probes });
  assert.match(systemAudit(dir, bom).detail, /: none overlap, the contacts touch, the rest keep their gap, it tips at 40 deg at worst, 3 function probes pass, and its self-test catches each fault put in$/);
  systemJson({ probes: probes.slice(0, 1) });
  assert.match(systemAudit(dir, bom).detail, /, 1 function probe passes, /);
  // The radio's keep-out has two screws in it, which the design accepts, and the block sits closer to the lid than the gap.
  systemJson({ probes, gates: gates({ function: ["radio: scr1 is in the keep-out (accepted: a test)", "radio: scr2 is 1.0 mm away, under 3 mm (accepted: a test)"],
    clearance: ["blk is 0.10 mm from lid (accepted: a gasket)"] }) });
  const a = systemAudit(dir, bom);
  assert.equal(a.ok, true, a.detail);
  assert.match(a.detail, /, the rest keep their gap or one the design accepts, it tips at 40 deg at worst, 2 of 3 function probes pass, and its self-test catches each fault put in; 3 risks the design accepts \(system\.json\)$/);
  // port2 and the radio short, as the design accepts: port still passes (port2's flag is not port's).
  systemJson({ probes, gates: gates({ function: ["port2: 56% of it sees out, under 95% (accepted: a test)", "radio: scr1 is in the keep-out (accepted: a test)"] }) });
  assert.match(systemAudit(dir, bom).detail, /, the rest keep their gap, it tips at 40 deg at worst, 1 of 3 function probes pass, /);
  // Every probe short, as the design accepts: none passes.
  systemJson({ probes, gates: gates({ function: probes.map((p) => `${p.id}: short (accepted: a test)`) }) });
  assert.match(systemAudit(dir, bom).detail, /, 0 of 3 function probes pass, /);
});

test("a line with no price fails the score instead of counting as $0", () => {
  stl("cube.stl", cube);
  systemJson();
  const all = score(dir, bom, clean, priced(["ctrl", "plate", "lid"], 100), ref);
  assert.equal(all.pass, true, JSON.stringify(all));
  assert.deepEqual(all.checks, { failed: 0, flagged: 0, ran: 1, skipped: ["b"] });
  // The sheet-metal plate has no fab adapter, so the quote leaves it out: the total looks in band and is not.
  const noPlate = score(dir, bom, clean, priced(["ctrl", "lid"], 100), ref);
  assert.equal(noPlate.pass, false);
  assert.deepEqual(noPlate.cost.unpriced, ["plate"]);
  // A line added to the BOM after the quote ran is not priced either, though quotes.json doesn't list it as unquoted.
  const older = { ...priced(["ctrl", "lid"], 100), unquoted: [] };
  assert.deepEqual(score(dir, bom, clean, older, ref).cost.unpriced, ["plate"]);
  // A line the batch needs none of is not ordered, so it needs no price.
  const none = { ...bom, lines: bom.lines.map((l) => (l.id === "plate" ? { ...l, qtyPerUnit: 0 } : l)) };
  assert.equal(score(dir, none, clean, priced(["ctrl", "lid"], 100), ref).pass, true);
});

test("a product that lists seeded faults passes only with each caught and no false alarm, on it as it is now", () => {
  stl("cube.stl", cube);
  systemJson();
  const quotes = priced(["ctrl", "plate", "lid"], 100), both = () => [score(dir, bom, clean, quotes, ref), withSystem(score(dir, bom, clean, quotes, ref), dir, bom)];
  // A product with no fault list is not held to one.
  assert.deepEqual(both().map((s) => [s.pass, s.faults]), [[true, undefined], [true, undefined]]);
  mkdirSync(join(dir, "reference"), { recursive: true });
  writeFileSync(join(dir, "reference", "faults.json"), "{}");
  try {
    const report = (over: Partial<FaultsReport>) => writeFileSync(join(dir, "faults.json"), JSON.stringify({
      slug: "t", ok: true, generatedAt: "", ran: 2, caught: 2, pct: 100, missed: [], falseAlarms: 0,
      control: { problems: [], stale: [], falseAlarms: [], known: [] }, cases: [], inputs: faultsInputs(dir), seconds: 1, ...over,
    }));
    for (const s of both()) assert.match(`${s.pass} ${s.faults?.detail}`, /^false no faults\.json: run sprue faults$/);
    report({ ok: false, caught: 1, pct: 50, missed: ["b"] });
    for (const s of both()) assert.match(`${s.pass} ${s.faults?.detail}`, /^false 1 of 2 seeded faults caught \(50%\), missed b/);
    report({ ok: false, falseAlarms: 1 });
    for (const s of both()) assert.equal(s.pass, false);
    report({});
    for (const s of both()) assert.equal(s.pass, true, s.faults?.detail);
    // Measured on another design: it says nothing of this one.
    writeFileSync(join(dir, "notes.md"), "a new file\n");
    for (const s of both()) assert.match(`${s.pass} ${s.faults?.detail}`, /^false faults\.json is of an earlier design \(notes\.md changed/);
  } finally {
    for (const f of ["reference", "faults.json", "notes.md"]) rmSync(join(dir, f), { recursive: true, force: true });
  }
});

test("faults.json hashes design.json without its words for people and design.md empty: a cost note, an estimate or design.md's text leaves it current, any other edit makes it stale", () => {
  const root = join(dir, "faults-inputs"), design = join(root, "design.json"), pretty = (o: unknown) => JSON.stringify(o, null, 2) + "\n";
  const base = { slug: "t", summary: "a box", architecture: ["USB 5V -> Pico VSYS"], params: { wallMm: 2 }, keyMap: { K1: "GP2" }, assembly: ["Wire K1 GP2"] };
  const sha = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");
  // base with more members written in before its closing brace, as bytes.
  const end = pretty(base).lastIndexOf("\n}");
  const at = (text: string | Buffer) => Buffer.concat([Buffer.from(pretty(base).slice(0, end)), Buffer.from(",\n  "), Buffer.from(text), Buffer.from(pretty(base).slice(end))]);
  mkdirSync(root, { recursive: true });
  try {
    writeFileSync(design, pretty(base));
    const first = faultsInputs(root), key = () => faultsInputs(root)["design.json"];
    assert.equal(first["design.json"], sha(pretty(base)), "with no words for people, the file as it is");
    // A cost note added where there was none, more of them and an estimate, both emptied and moved, as sprue and Claude
    // write the file; a word named with an escape, named twice, or holding escaped quotes and backslashes.
    for (const text of [pretty({ ...base, costNotes: ["Duty: about $4"] }), pretty({ ...base, costNotes: ["Duty", "Shipping"], estimates: ["Lid mass 8 g"] }),
      pretty({ costNotes: [], ...base, estimates: [] }), at('"estim\\u0061tes": ["y", "]\\"["]'), at('"costNotes": ["s"], "costNotes": ["x"]'),
      at('"costNotes": ["C:\\\\", "\\\\"], "estimates": ["20 \u00b0C"]')]) {
      writeFileSync(design, text);
      assert.deepEqual(faultsInputs(root), first, text.toString().slice(0, 200));
    }
    // The same with CRLF line ends.
    const crlf = (o: unknown) => pretty(o).replace(/\n/g, "\r\n");
    writeFileSync(design, crlf(base));
    const windows = key();
    for (const o of [{ ...base, costNotes: ["Duty: about $4"] }, { estimates: ["Lid mass 8 g"], ...base, costNotes: [] }]) {
      writeFileSync(design, crlf(o));
      assert.equal(key(), windows, JSON.stringify(o));
    }
    // design.md is there empty in each copy, as it is there in the product: its text is no input, being there is.
    writeFileSync(design, pretty(base));
    for (const text of ["# Box\n", "# Box, again\n", ""]) {
      writeFileSync(join(root, "design.md"), text);
      assert.deepEqual({ ...faultsInputs(root) }, { ...first, "design.md": sha("") });
    }
    rmSync(join(root, "design.md"));
    assert.deepEqual(faultsInputs(root), first);
    // Any other edit is of another design: a param (2.0 for 2 too, a float to Python's json), an assembly step (the
    // board's audit reads its key-to-GPIO map), keyMap, the slug (the board's silkscreen), the summary and the
    // architecture (limits.ts), a field Sprue does not know, and a word for people inside params.
    const seen = new Set([first["design.json"]]);
    for (const text of [pretty({ ...base, params: { wallMm: 2.4 } }), pretty(base).replace('"wallMm": 2', '"wallMm": 2.0'),
      pretty({ ...base, assembly: ["Wire K1 GP3"] }), pretty({ ...base, keyMap: { K1: "GP3" } }), pretty({ ...base, slug: "u" }),
      pretty({ ...base, summary: "a bigger box" }), pretty({ ...base, architecture: [] }), pretty({ ...base, notes: ["a field Sprue does not know"] }),
      pretty({ ...base, params: { wallMm: 2, costNotes: ["x"] } })]) {
      writeFileSync(design, text);
      assert.ok(!seen.has(key()), text);
      seen.add(key());
    }
    // A word that is not a list of text (the build plan maps costNotes), bytes Python's json stops on (one not UTF-8, a
    // number past its 4300 digits, nesting past its depth), and a file that does not parse as an object: hashed as they
    // are, words and all, so the copies meet what the product meets and any edit of them is another design.
    for (const text of [pretty({ ...base, costNotes: "Duty" }), pretty({ ...base, costNotes: "Shipping" }), pretty({ ...base, estimates: { lid: "8 g" } }),
      at('"costNotes": [1]'), at('"costNotes": [null]'), at('"estimates": [["x"]]'), at('"costNotes": "s", "costNotes": ["x"]'), at('"costNotes": ["x"], "costNotes": "s"'),
      at(Buffer.concat([Buffer.from('"costNotes": ["'), Buffer.from([0xff, 0xfe]), Buffer.from('"]')])), at(Buffer.concat([Buffer.from('"estimates": ["20 '), Buffer.from([0xb0]), Buffer.from('C"]')])),
      at(`"estimates": [${"9".repeat(5000)}]`), at(`"estimates": ${"[".repeat(30000)}${"]".repeat(30000)}`),
      "{ not json", '{"costNotes":["x"]', '{"costNotes":["y"]', "[1]", "[]", "null"]) {
      writeFileSync(design, text);
      assert.ok(!seen.has(key()), text.toString().slice(0, 200));
      assert.equal(key(), sha(text), text.toString().slice(0, 200));
      seen.add(key());
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("design.md's text is no input of faults.json, but it is read all the same: one that can't be read stops faultsInputs, as it would stop the explorer", () => {
  const root = join(dir, "faults-md");
  mkdirSync(root, { recursive: true });
  try {
    writeFileSync(join(root, "design.json"), "{}");
    writeFileSync(join(root, "design.md"), "# Box\n");
    chmodSync(join(root, "design.md"), 0o000);
    // As root a file's mode stops no read, so the child drops the capabilities that let it past.
    const drop = process.getuid?.() === 0 ? ["setpriv", "--bounding-set=-dac_override,-dac_read_search"] : [];
    const code = `import(${JSON.stringify(join(import.meta.dirname, "score.ts"))}).then((m) => { try { m.faultsInputs(${JSON.stringify(root)}); console.log("read"); } catch (e) { console.log(e.code); } })`;
    const r = spawnSync(drop[0] ?? process.execPath, [...drop.slice(1), ...(drop.length ? [process.execPath] : []), "--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "-e", code], { encoding: "utf8" });
    assert.equal(r.stdout.trim(), "EACCES", r.stderr);
  } finally {
    chmodSync(join(root, "design.md"), 0o644);
    rmSync(root, { recursive: true, force: true });
  }
});

test("withoutWords takes every top-level costNotes and estimates out of design.json's bytes while each is a list of text, and leaves every other byte; anything else comes back as it is", () => {
  const w = (t: string | Buffer) => withoutWords(Buffer.isBuffer(t) ? t : Buffer.from(t));
  const cases: [string, string][] = [
    ['{"a":1,"costNotes":["x"],"b":2}', '{"a":1,"b":2}'],
    ['{"costNotes":["x"],"a":1,"b":2}', '{"a":1,"b":2}'],
    ['{"a":1,"b":2,"costNotes":["x"]}', '{"a":1,"b":2}'],
    ['{"costNotes":["x"]}', "{}"],
    [' { "costNotes" : [ "x" ] , "estimates":["y"] } \n', " {  } \n"],
    ['{\n  "a": 1,\n  "costNotes": [\n    "x"\n  ],\n  "b": 2.0\n}\n', '{\n  "a": 1,\n  "b": 2.0\n}\n'],
    // CRLF line ends and tabs, as an editor on Windows writes them.
    ['{\r\n\t"a": 1,\r\n\t"costNotes": [\r\n\t\t"x"\r\n\t],\r\n\t"b": 2\r\n}\r\n', '{\r\n\t"a": 1,\r\n\t"b": 2\r\n}\r\n'],
    ['{\r\n\t"costNotes": [],\r\n\t"a": 1\t\r\n}\r\n', '{\r\n\t"a": 1\t\r\n}\r\n'],
    ['{"a":1\t,\r"estimates":["y"]\r,\t"b":true\r}', '{"a":1\t,\r"b":true\r}'],
    ['{"a":1\t,\r\n"costNotes":[]}', '{"a":1}'],
    ['{"b":true\r,"estimates":[]}', '{"b":true}'],
    // The comma that joined a word goes with the spaces around it.
    ['{"a":1 , "costNotes":[] , "b":2}', '{"a":1 , "b":2}'],
    // Named twice, both go; named with an escape, it is the same name; inside another member, or a longer name, it stays.
    ['{"costNotes":["s"],"a":1,"costNotes":["x"]}', '{"a":1}'],
    ['{"cost\\u004eotes":["1"],"a":1}', '{"a":1}'],
    ['{"params":{"costNotes":[1]},"estimatesMm":2}', '{"params":{"costNotes":[1]},"estimatesMm":2}'],
    // Strings that look like JSON, or end in an escaped backslash, in a value, a word or a name.
    ['{"a":"},\\"costNotes\\":[","costNotes":["]}"],"b":[{"c":"]"}]}', '{"a":"},\\"costNotes\\":[","b":[{"c":"]"}]}'],
    ['{"a":"x\\\\","costNotes":["\\\\"],"b":"\\\\"}', '{"a":"x\\\\","b":"\\\\"}'],
    ['{"a\\\\":1,"costNotes":["y\\\\"]}', '{"a\\\\":1}'],
    // Numbers, true, false and null beside a word.
    ['{"costNotes":[],"a":-1.5e3,"estimates":[],"b":false,"c":null,"d":true,"e":-0,"f":1E+5}', '{"a":-1.5e3,"b":false,"c":null,"d":true,"e":-0,"f":1E+5}'],
  ];
  for (const [from, to] of cases) {
    assert.equal(w(from).toString("utf8"), to, from);
    const { costNotes, estimates, ...rest } = JSON.parse(from) as Record<string, unknown>;
    assert.deepEqual(JSON.parse(to), rest, `what is left parses as the object less its words: ${from}`);
    assert.ok(costNotes !== undefined || estimates !== undefined || from === to);
  }
  // A word that is not a list of text, a file not strict UTF-8 (in a word or not), not an object, or not JSON: as it is.
  const kept = [Buffer.concat([Buffer.from('{"costNotes":["'), Buffer.from([0xff, 0xfe]), Buffer.from('"],"a":1}')]),
    Buffer.concat([Buffer.from('{"a":"'), Buffer.from([0xff]), Buffer.from('","costNotes":[]}')])];
  for (const t of [...kept, '{"costNotes":"s","a":1}', '{"estimates":{"lid":"8 g"}}', '{"costNotes":[1]}', '{"costNotes":[null]}', '{"estimates":[["x"]]}',
    '{"costNotes":["x"],"costNotes":"s"}', '{"costNotes":"s","costNotes":["x"]}', '["costNotes",["x"]]', "[]", '{"costNotes":["x"]', "{", '{"a":1,"costNotes":["x"]',
    "null", '"costNotes"', "\ufeff{\"costNotes\":[]}", ""]) {
    const b = Buffer.isBuffer(t) ? t : Buffer.from(t);
    assert.equal(w(b), b, b.toString());
  }
  const none = Buffer.from('{"a":1}');
  assert.equal(w(none), none, "with no words for people, the very bytes");
});

test("the score's files fail on a part with a sealed void", () => {
  stl("cube.stl", [...box([0, 0, 0], [20, 20, 20]), ...box([5, 5, 5], [15, 15, 15], true)]);
  const s = score(dir, bom, clean, priced(["ctrl", "plate", "lid"], 100), ref);
  assert.equal(s.pass, false);
  assert.match(s.files[0].detail, /sealed void/);
});

test("the score's files fail on a print whose mesh is not the volume its price is worked out from", () => {
  // The lid is priced at 1 cm3; a CAD edit made it twice as tall and was exported, but bom.json was not updated.
  stl("cube.stl", box([0, 0, 0], [10, 10, 20]));
  systemJson();
  const s = score(dir, bom, clean, priced(["ctrl", "plate", "lid"], 100), ref);
  assert.equal(s.pass, false);
  assert.equal(s.files[0].detail, "the mesh holds 2.00 cm3 but bom.json prices 1.00 cm3 (spec.volumeCm3): copy the volume sprue cad prints for it (or the mesh's, for a part not built from cad/) into lid's spec.volumeCm3, then run sprue all so the quote prices it");
  // A tessellated curve holds a few thousandths of a cm3 less than the solid it was cut from, which is the same part.
  assert.equal(volumeMismatch(90.96, 90.97), undefined);
  assert.equal(volumeMismatch(0.765, 0.77), undefined);
  assert.match(volumeMismatch(0.7, 0.77) ?? "", /^the mesh holds 0\.70 cm3 but bom\.json prices 0\.77 cm3/);
  assert.match(volumeMismatch(92, 90.97) ?? "", /holds 92\.00 cm3/);
  // A line with no volume yet is the checks' to report (it can't be quoted), not the files'.
  assert.equal(volumeMismatch(2, undefined), undefined);
  // A volume written as a string is priced as the number it reads as (adapters/fab.ts), so it is checked as one.
  assert.match(volumeMismatch(11.05, "5") ?? "", /^the mesh holds 11\.05 cm3 but bom\.json prices 5\.00 cm3/);
  assert.equal(volumeMismatch(11.05, "11.05"), undefined);
  assert.equal(volumeMismatch(11.05, ""), undefined);
  // What the quote would price at 0 or 1 cm3, and what it cannot price at all, fail too.
  assert.match(volumeMismatch(11.05, "  ") ?? "", /^the mesh holds 11\.05 cm3 but bom\.json prices 0\.00 cm3/);
  assert.match(volumeMismatch(11.05, true) ?? "", /^the mesh holds 11\.05 cm3 but bom\.json prices 1\.00 cm3/);
  assert.equal(volumeMismatch(11.05, "5 cm3"), 'spec.volumeCm3 ("5 cm3") is not a number');
  stl("cube.stl", cube);
});

test("the score's files fail on a print whose mesh is not the size its line gives, which the wall checks read", () => {
  // A CAD edit made the lid longer at the same volume and was exported, but bom.json kept the size it had.
  stl("cube.stl", box([0, 0, 0], [20, 10, 5]));
  systemJson();
  const sizedBom = (bboxMm: unknown) => ({ ...bom, lines: bom.lines.map((l) => (l.id === "lid" ? { ...l, spec: { ...l.spec, bboxMm } } : l)) });
  const s = score(dir, sizedBom("10.0 x 10.0 x 10.0"), clean, priced(["ctrl", "plate", "lid"], 100), ref);
  assert.equal(s.pass, false);
  assert.equal(s.files[0].ok, false);
  assert.equal(s.files[0].detail, "the mesh is 20.0 x 10.0 x 5.0 mm but bom.json gives 10 x 10 x 10 mm (spec.bboxMm): copy the size sprue cad prints for it (or the mesh's, for a part not built from cad/) into lid's spec.bboxMm, then run sprue all, as the print shop's figures for its walls go by it");
  // As sprue cad prints it, it is the same part; with none, the wall checks say so.
  assert.equal(score(dir, sizedBom("20.0 x 10.0 x 5.0"), clean, priced(["ctrl", "plate", "lid"], 100), ref).files[0].ok, true);
  assert.equal(score(dir, bom, clean, priced(["ctrl", "plate", "lid"], 100), ref).files[0].ok, true);
  // Within the 0.1 mm sprue cad rounds to, each side in its own axis; a side off by more, or the sides in another
  // order, is another part.
  assert.equal(sizeMismatch([66.8, 99.8, 6.6], "66.8 x 99.8 x 6.6"), undefined);
  assert.equal(sizeMismatch([66.84, 99.75, 6.6], "66.8 x 99.8 x 6.6"), undefined);
  assert.equal(sizeMismatch([66.8, 99.8, 6.6], [66.8, 99.8, 6.6]), undefined);
  assert.match(sizeMismatch([66.8, 99.8, 6.6], "66.8 x 99.8 x 6.0") ?? "", /^the mesh is 66\.8 x 99\.8 x 6\.6 mm but bom\.json gives 66\.8 x 99\.8 x 6 mm/);
  assert.match(sizeMismatch([66.8, 99.8, 6.6], "99.8 x 66.8 x 6.6") ?? "", /^the mesh is 66\.8 x 99\.8 x 6\.6 mm/);
  assert.equal(sizeMismatch([66.8, 99.8, 6.6], "66.8 by 99.8"), 'spec.bboxMm ("66.8 by 99.8") is not a size in mm (as in "66.8 x 99.8 x 6.6")');
  assert.equal(sizeMismatch([66.8, 99.8, 6.6], undefined), undefined);
  assert.equal(sizeMismatch(undefined, "1 x 2 x 3"), undefined);
  stl("cube.stl", cube);
});

test("a part exported from an earlier cad/ fails the score's files, and an editor's backup doesn't count", () => {
  const sub = mkdtempSync(join(tmpdir(), "sprue-export-"));
  try {
    mkdirSync(join(sub, "cad"), { recursive: true });
    mkdirSync(join(sub, "fab"), { recursive: true });
    writeFileSync(join(sub, "cad", "lid.py"), "# the lid\n");
    writeFileSync(join(sub, "design.json"), "{}");
    writeFileSync(join(sub, "fab", "lid.stl"), "");
    // A part with no cad/<part>.py, or not in fab/, is not ours to date.
    assert.equal(exportStale(sub, "fab/other.stl"), undefined);
    assert.equal(exportStale(sub, "cube.stl"), undefined);
    assert.match(exportStale(sub, "fab/lid.stl") ?? "", /^no fab\/build\.json/);
    // A record from before design.json's params were kept is of an earlier Sprue.
    writeFileSync(join(sub, "fab", "build.json"), JSON.stringify({ inputs: exportRecord(sub).inputs }));
    assert.match(exportStale(sub, "fab/lid.stl") ?? "", /^fab\/build\.json is of an earlier Sprue/);
    writeFileSync(join(sub, "fab", "build.json"), JSON.stringify(buildRecord(sub)));
    assert.equal(exportStale(sub, "fab/lid.stl"), undefined);
    assert.equal(exportStale(sub, "./fab/lid.step"), undefined);
    // An editor's swap file and backup, and the whole-product check, are not what the parts are built from.
    writeFileSync(join(sub, "cad", ".lid.py.swp"), "x");
    writeFileSync(join(sub, "cad", "lid.py~"), "x");
    writeFileSync(join(sub, "cad", "_system.py"), "x");
    assert.equal(exportStale(sub, "fab/lid.stl"), undefined);
    assert.ok(!Object.keys(systemInputs(sub)).some((k) => k.endsWith(".swp") || k.endsWith("~")));
    // Nor are the board's code (sprue pcb keeps its own record), design.json's words, the order-only params, or the
    // params' order and number format.
    writeFileSync(join(sub, "design.json"), JSON.stringify({ params: { b: 1.0, a: 2 } }));
    writeFileSync(join(sub, "fab", "build.json"), JSON.stringify(buildRecord(sub)));
    writeFileSync(join(sub, "cad", "pcb.mjs"), "// the board");
    writeFileSync(join(sub, "design.json"), '{ "params": { "a": 2.0, "b": 1, "firstArticleUnits": 2 }, "costNotes": ["a note"] }');
    assert.equal(exportStale(sub, "fab/lid.stl"), undefined);
    writeFileSync(join(sub, "design.json"), JSON.stringify({ params: { a: 2, b: 1.5 } }));
    assert.match(exportStale(sub, "fab/lid.stl") ?? "", /^exported from an earlier design \(design\.json's params changed since\): run sprue cad/);
    writeFileSync(join(sub, "design.json"), JSON.stringify({ params: { a: 2, b: 1 } }));
    // The bytes sprue cad wrote: the file asked of, then its twin, each held to fab/build.json's outputs once there.
    writeFileSync(join(sub, "fab", "build.json"), JSON.stringify(buildRecord(sub)));
    assert.deepEqual(Object.keys(buildRecord(sub).outputs), ["fab/lid.stl"], "only the files there are");
    assert.equal(exportStale(sub, "fab/lid.step"), undefined, "a twin not made is the caller's to say");
    writeFileSync(join(sub, "fab", "lid.stl"), "solid lid\nendsolid lid\n");
    assert.equal(exportStale(sub, "fab/lid.stl"), "changed since sprue cad exported it from cad/lid.py (its sha256 is not the one fab/build.json records): run sprue cad");
    writeFileSync(join(sub, "fab", "build.json"), JSON.stringify(buildRecord(sub)));
    writeFileSync(join(sub, "fab", "lid.step"), "ISO-10303-21;\n");
    assert.equal(exportStale(sub, "fab/lid.stl"), "fab/lid.step is not a file sprue cad exported from cad/lid.py (fab/build.json does not list it): run sprue cad");
    assert.equal(exportStale(sub, "fab/lid.step"), "not a file sprue cad exported from cad/lid.py (fab/build.json does not list it): run sprue cad");
    writeFileSync(join(sub, "fab", "build.json"), JSON.stringify(buildRecord(sub)));
    // A name in another case opens the export on a disk that ignores case, but no record lists it so, and package
    // takes a STEP beside an STL only by its .stl: the line is to name it as sprue cad writes it.
    for (const f of ["fab/lid.STEP", "fab/Lid.stl", "fab/LID.Stl"])
      assert.equal(exportStale(sub, f), `sprue cad writes this part as fab/lid.${f.toLowerCase().endsWith("step") ? "step" : "stl"}, in that case: name it so in bom.json`, f);
    // The asked file is the one held, and named by the caller, not as a twin.
    writeFileSync(join(sub, "fab", "lid.step"), "ISO-10303-21;\n/* edited */\n");
    assert.equal(exportStale(sub, "fab/lid.step"), "changed since sprue cad exported it from cad/lid.py (its sha256 is not the one fab/build.json records): run sprue cad");
    // However the line writes its path, the part's file in fab/ is held: its absolute path, fab/./ and fab// in it,
    // a folder linked to fab/. A file in another folder is not an export, a link on the file itself is not followed.
    for (const f of [join(sub, "fab", "lid.step"), "fab/./lid.step", "fab//lid.step", "./fab/../fab/lid.step"])
      assert.equal(exportStale(sub, f), "changed since sprue cad exported it from cad/lid.py (its sha256 is not the one fab/build.json records): run sprue cad", f);
    // The product folder as the CLI finds it, through products/, a link to skills/sprue/examples.
    const via = `${sub}-via`;
    symlinkSync(sub, via);
    try {
      for (const f of ["fab/lid.step", join(via, "fab", "lid.step"), join(sub, "fab", "lid.step")])
        assert.equal(exportStale(via, f), "changed since sprue cad exported it from cad/lid.py (its sha256 is not the one fab/build.json records): run sprue cad", `through a link: ${f}`);
    } finally {
      rmSync(via, { force: true });
    }
    symlinkSync("fab", join(sub, "parts"));
    assert.match(exportStale(sub, "parts/lid.stl") ?? "", /^fab\/lid\.step changed since sprue cad exported it/);
    mkdirSync(join(sub, "other"));
    writeFileSync(join(sub, "other", "lid.stl"), "solid other\nendsolid other\n");
    assert.equal(exportStale(sub, "other/lid.stl"), undefined);
    // build.py exports no _ file, so a part named for one is no export to hold.
    writeFileSync(join(sub, "fab", "_System.stl"), "solid s\nendsolid s\n");
    assert.equal(exportStale(sub, "fab/_System.stl"), undefined);
    assert.equal(exportStale(sub, "fab/_system.stl"), undefined);
    rmSync(join(sub, "fab", "_System.stl"));
    writeFileSync(join(sub, "fab", "build.json"), JSON.stringify(buildRecord(sub)));
    symlinkSync("lid.step", join(sub, "fab", "top.step"));
    writeFileSync(join(sub, "cad", "top.py"), "# the top\n");
    writeFileSync(join(sub, "fab", "build.json"), JSON.stringify({ ...buildRecord(sub), outputs: { ...buildRecord(sub).outputs, "fab/top.step": "0".repeat(64) } }));
    assert.match(exportStale(sub, "fab/top.step") ?? "", /^changed since sprue cad exported it from cad\/top\.py/, "top.step is top's though it links to the lid's");
    rmSync(join(sub, "fab", "top.step"));
    rmSync(join(sub, "cad", "top.py"));
    rmSync(join(sub, "parts"));
    writeFileSync(join(sub, "fab", "build.json"), JSON.stringify(buildRecord(sub)));
    rmSync(join(sub, "fab", "lid.step"));
    mkdirSync(join(sub, "fab", "lid.step"));
    assert.match(exportStale(sub, "fab/lid.stl") ?? "", /^fab\/lid\.step changed since sprue cad exported it from cad\/lid\.py/, "a folder in its place is no export");
    rmSync(join(sub, "fab", "lid.step"), { recursive: true });
    writeFileSync(join(sub, "fab", "build.json"), JSON.stringify({ ...buildRecord(sub), outputs: ["fab/lid.stl"] }));
    assert.equal(exportStale(sub, "fab/lid.stl"), "fab/build.json is of an earlier Sprue, which did not record the files it wrote: run sprue cad");
    writeFileSync(join(sub, "fab", "build.json"), JSON.stringify(buildRecord(sub)));
    assert.equal(exportStale(sub, "fab/lid.stl"), undefined);
    // An export of an earlier design is said as that first, though its bytes changed too.
    writeFileSync(join(sub, "fab", "lid.stl"), "solid other\nendsolid other\n");
    writeFileSync(join(sub, "cad", "lid.py"), "# the lid, 1 mm taller\n");
    assert.match(exportStale(sub, "fab/lid.stl") ?? "", /^exported from an earlier design \(cad\/lid\.py changed since\): run sprue cad/);
  } finally {
    rmSync(sub, { recursive: true, force: true });
  }
});

test("cad/ files that differ only in case are each held to their own exports", () => {
  const d = mkdtempSync(join(tmpdir(), "sprue-case-twins-"));
  try {
    mkdirSync(join(d, "cad"));
    mkdirSync(join(d, "fab"));
    writeFileSync(join(d, "design.json"), JSON.stringify({ params: {} }));
    for (const s of ["top", "Top"]) {
      writeFileSync(join(d, "cad", `${s}.py`), `# the ${s}\n`);
      writeFileSync(join(d, "fab", `${s}.stl`), `solid ${s}\nendsolid ${s}\n`);
      writeFileSync(join(d, "fab", `${s}.step`), `ISO-10303-21;\n/* ${s} */\n`);
    }
    writeFileSync(join(d, "fab", "build.json"), JSON.stringify(buildRecord(d)));
    for (const f of ["fab/top.stl", "fab/Top.stl", "fab/top.step", "fab/Top.step"]) assert.equal(exportStale(d, f), undefined, f);
    assert.equal(exportStale(d, "fab/TOP.stl"), "sprue cad writes this part as fab/Top.stl, in that case: name it so in bom.json");
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("a check runs, is skipped when the product lacks the parts it holds or the params a rules.ts rule names, and fails when it has only some", () => {
  const design = (params: Design["params"]): Design => ({ slug: "t", summary: "", architecture: [], params });
  const line = (id: string, role: string, process: Bom["lines"][number]["process"] = "buy") => ({ id, name: id, role, process, qtyPerUnit: 1, spec: {} });
  // A keypad's tray screwed shut, on feet: the parts feet-clear-heads holds.
  const keys = [line("sw", "switch"), line("cap", "keycap")];
  const tray = { slug: "t", units: 1, lines: [...keys, line("bot", "case-bottom", "print"), line("feet", "feet"), line("scr", "fastener-screw")] } as Bom;
  const all = runChecks(design({ footHeightMm: 4, screwHeadHeightMm: 2, counterboreDepthMm: 1.5, plateCutoutMm: 14, plateThicknessMm: 1.5, plateTopToPcbTopMm: 5 }), tray);
  assert.equal(all.checks.find((c) => c.id === "feet-clear-heads")?.status, "pass");
  // A check doesn't hold a product without a part it names, whatever params it has: a plate check, one with no plate.
  assert.deepEqual(all.skipped?.find((s) => s.id === "mx-plate"), { id: "mx-plate", title: "Plate matches the MX switch standard", missing: [],
    why: "bom.json has no line with role case-top or plate" });
  assert.ok(!all.checks.some((c) => c.id === "mx-plate"));
  const part = runChecks(design({ footHeightMm: 4 }), tray);
  const feet = part.checks.find((c) => c.id === "feet-clear-heads")!;
  assert.equal(feet.status, "fail");
  assert.match(feet.detail, /^Can't run: design.json has footHeightMm but not screwHeadHeightMm, counterboreDepthMm\. Add them, or .*\{ id: "feet-clear-heads", off: true \}/);
  // (Its keys make it a keypad, held to a keypad's roles and key grid, which it doesn't give.)
  assert.deepEqual(part.checks.filter((c) => c.status === "fail").map((c) => c.id), ["bom-roles", "key-count", "feet-clear-heads"]);
  assert.ok(!part.skipped?.some((s) => s.id === "feet-clear-heads"));
  // With its parts and none of its params, it fails rather than doesn't run, naming the parts.
  assert.equal(runChecks(design({}), tray).checks.find((c) => c.id === "feet-clear-heads")!.detail,
    `Can't run: the parts it holds are there (sw, cap, bot, feet and scr), but design.json has none of its params: footHeightMm, screwHeadHeightMm, counterboreDepthMm. Add them, or if the check doesn't fit this product, drop it in rules.ts with { id: "feet-clear-heads", off: true }`);
  // Feet, screws and a lid with no keys (the CO2 monitor's lid is at its back; a box's could be a tray): a keypad name
  // pulls nothing in.
  for (const role of ["case-back", "case-bottom"]) {
    const co2 = runChecks(design({ footHeightMm: 4 }), { ...tray, lines: [line("lid", role, "print"), line("feet", "feet"), line("scr", "fastener-screw")] });
    assert.ok(!co2.checks.some((c) => c.id === "feet-clear-heads"), role);
    assert.equal(co2.skipped?.find((s) => s.id === "feet-clear-heads")?.why, "bom.json has no keys: no lines with role switch and keycap, and design.json gives no key grid (keyRows with keyCols, or one of them with a switch or keycap)", role);
  }
  // A rule of rules.ts that names no parts is skipped with none of its params, and deleted there, not turned off (that
  // would give its id twice).
  const lamp = { id: "lamp-power", title: "Lamp", needs: ["lampMa", "supplyMa"], run: () => ({ status: "pass" as const, detail: "" }) };
  assert.deepEqual(runChecks(design({}), tray, [lamp]).skipped?.find((s) => s.id === "lamp-power"), { id: "lamp-power", title: "Lamp", missing: ["lampMa", "supplyMa"] });
  assert.match(runChecks(design({ lampMa: 100 }), tray, [lamp]).checks.find((c) => c.id === "lamp-power")!.detail, /or if the check doesn't fit this product, delete it from rules\.ts$/);
  // One that names its parts runs where they are, and with none of its params fails, saying which they are.
  const held = { ...lamp, holds: ["lamp", ["battery", "power-supply"]] };
  const lit = { ...tray, lines: [line("bulb", "lamp"), line("psu", "power-supply")] };
  assert.equal(runChecks(design({}), lit, [held]).checks.find((c) => c.id === "lamp-power")!.detail,
    "Can't run: the parts it holds are there (bulb and psu), but design.json has none of its params: lampMa, supplyMa. Add them, or if the check doesn't fit this product, delete it from rules.ts");
  assert.equal(runChecks(design({ lampMa: 1, supplyMa: 2 }), { ...lit, lines: [line("bulb", "lamp")] }, [held]).skipped?.find((s) => s.id === "lamp-power")?.why,
    "bom.json has no line with role battery or power-supply");
  // A line two of its parts name is named once.
  assert.match(runChecks(design({}), lit, [{ ...lamp, holds: ["lamp", ["lamp", "battery"]] }]).checks.find((c) => c.id === "lamp-power")!.detail, /^Can't run: the parts it holds are there \(bulb\), /);
  // A holds that isn't roles, or names none, fails, and the rule is held as one that names no parts.
  for (const bad of ["lamp", [3], [[]], [""], []]) {
    const odd = runChecks(design({}), lit, [{ ...lamp, holds: bad } as unknown as typeof lamp]);
    assert.equal(odd.checks.find((c) => c.id === "rules:lamp-power:holds")?.status, "fail", JSON.stringify(bad));
    assert.deepEqual(odd.skipped?.find((s) => s.id === "lamp-power")?.missing, ["lampMa", "supplyMa"], JSON.stringify(bad));
  }
  // A rule turned off in rules.ts is neither run nor counted as skipped.
  const off = runChecks(design({ footHeightMm: 4 }), tray, [{ id: "feet-clear-heads", off: true }]);
  assert.deepEqual(off.checks.filter((c) => c.status === "fail").map((c) => c.id), ["bom-roles", "key-count"]);
  assert.ok(!off.skipped?.some((s) => s.id === "feet-clear-heads"));
});

test("the gates' digest: their code and the drawing kit change it; their tests and pipeline/fx.json, the euro rate, do not", () => {
  const root = join(dir, "skill-digest");
  const put = (rel: string, body: string) => { mkdirSync(join(root, rel, ".."), { recursive: true }); writeFileSync(join(root, rel), body); };
  put("pipeline/gates.ts", "export const a = 1;\n");
  put("pipeline/gates.test.ts", "test 1\n");
  put("pipeline/fx.json", '{"usdPerEur":1.1}\n');
  put("pipeline/sub/fx.json", "{}\n");
  put("bin/sprue", "#!/bin/sh\n");
  put("kit/iso-kit.mjs", "export const b = 1;\n");
  const first = gatesDigest(root);
  put("pipeline/gates.test.ts", "test 2\n");
  put("pipeline/fx.json", '{"usdPerEur":1.2}\n');
  assert.equal(gatesDigest(root), first, "a test or the rate changed it");
  put("pipeline/sub/fx.json", '{"x":1}\n');
  assert.notEqual(gatesDigest(root), first, "a file named fx.json elsewhere is code like any other");
  const second = gatesDigest(root);
  put("pipeline/gates.ts", "export const a = 2;\n");
  assert.notEqual(gatesDigest(root), second, "a gate's code changed and the digest did not");
  const third = gatesDigest(root);
  put("kit/iso-kit.mjs", "export const b = 2;\n");
  assert.notEqual(gatesDigest(root), third, "the kit the figure is drawn with changed and the digest did not");
  assert.equal(gateCode("pipeline/fx.json"), false);
  assert.equal(gateCode("pipeline/landed.ts"), true);
  assert.equal(gateCode("cad/fx.json"), true);
});
