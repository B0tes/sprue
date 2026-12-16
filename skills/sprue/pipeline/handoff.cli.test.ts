// `sprue handoff` through the command line, on a product "lid" in a temporary folder with no Python: it writes
// fab/order/ whole, refuses (and takes away an earlier folder) on each planted fault, says when there is nothing to
// hand off, and `sprue status`, `score`, `package` and `all` remove a folder once it is out of date, and keep it
// otherwise, while `sprue cad` always does.
//   node --test skills/sprue/pipeline/handoff.cli.test.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { packageProblem, pricingProblems } from "./gates.ts";
import type { Explorer } from "./explore.ts";
import { handoffInput, handoffStaleness, handoffView, md, renderHandoff, writeHandoff, type HandoffFolder } from "./handoff.ts";
import { loadFx } from "./landed.ts";
import { buildPlan } from "./stages/plan.ts";
import { exportRecord, systemInputs } from "./stages/score.ts";
import type { Bom, BomLine, Checks, SystemCheck } from "./types.ts";
import { vsOne } from "../viewer/explorer.js";

const SPRUE = join(import.meta.dirname, "..", "bin", "sprue");
type V = [number, number, number];
/** A closed box as binary STL bytes, its faces counter-clockwise from outside. */
function box([x0, y0, z0]: V, [x1, y1, z1]: V): Buffer {
  const p = (i: number): V => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const tris = quads.flatMap(([a, b, c, d]) => [[p(a), p(b), p(c)], [p(a), p(c), p(d)]]);
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.forEach((v, j) => v.forEach((x, k) => buf.writeFloatLE(x, 84 + i * 50 + 12 + j * 12 + k * 4))));
  return buf;
}
const STEP = "ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1=SI_UNIT(.MILLI.,.METRE.);\nENDSEC;\nEND-ISO-10303-21;\n";
type Gate = SystemCheck["gates"][number];
const systemJson = (dir: string, gates: Gate[] = []): SystemCheck => ({
  slug: "lid", ok: gates.every((g) => g.status === "pass"), generatedAt: "2026-11-07T00:00:00.000Z", parts: 1, envelopes: 0,
  gates: [{ id: "overlap", title: "No two parts are in the same place", status: "pass", detail: "1 part", problems: 0 }, ...gates],
  stability: [], probes: [], selfTest: { ok: true, faults: [{ gate: "overlap", fault: "two parts in one place", caught: true, detail: "caught" }], untested: [] },
  inputs: systemInputs(dir), seconds: 1,
});
const clearance: Gate = { id: "clearance", title: "Every other pair is at least 0.2 mm apart", status: "fail", problems: 1,
  detail: "lid is 0.1 mm from cap", list: ["lid is 0.1 mm from cap"] };
/** An STL with its last two triangles dropped: a hole in the surface. */
const holed = (stl: Buffer) => {
  const n = stl.readUInt32LE(80) - 2, out = Buffer.from(stl.subarray(0, 84 + n * 50));
  out.writeUInt32LE(n, 80);
  return out;
};
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
/** fab/build.json as sprue cad writes it: what the parts were built from, and the sha256 of each file it wrote. */
const exported = (dir: string) => {
  const outputs: Record<string, string> = {};
  for (const d of ["fab", "previews"]) for (const f of readdirSync(join(dir, d)))
    if (/\.(stl|step|svg)$/.test(f) && statSync(join(dir, d, f)).isFile()) outputs[`${d}/${f}`] = sha(readFileSync(join(dir, d, f)));
  return { ...exportRecord(dir), outputs };
};

const LID: BomLine = { id: "lid", name: "Lid", role: "case", process: "print", qtyPerUnit: 1, spec: { volumeCm3: 1, material: "PETG" }, file: "fab/lid.stl" };
const BRACKET: BomLine = { id: "bracket", name: "Bracket", role: "bracket", process: "cnc", qtyPerUnit: 2, spares: 1,
  spec: { material: "aluminium 6061-T6", features: "two M4 tapped holes" }, file: "fab/bracket.step" };
const PLATE: BomLine = { id: "plate", name: "Plate", role: "plate", process: "sheet", qtyPerUnit: 1, spec: { material: "aluminium 5052", thicknessMm: 1.5 }, file: "fab/plate.step" };

/** Product "lid": a 10 mm printed cube (fab/lid.stl and .step, cad/lid.py, previews/lid.svg), with `cnc` a machined
 * bracket and with `sheet` a sheet-metal plate (each a box STL and a STEP, no preview); exports and a whole-product
 * check current, rules lid-ok (a part's, on param ok) and lid-fits (the parts together, on fit), and a quote written
 * by `sprue quote` (which leaves a CNC or sheet part unpriced). */
function product(t: { after: (f: () => void) => void }, { cnc = true, sheet = false } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), "sprue-handoff-cli-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const dir = join(tmp, "products", "lid");
  for (const d of ["cad", "fab", "previews"]) mkdirSync(join(dir, d), { recursive: true });
  const put = (file: string, v: unknown) => {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), typeof v === "string" || Buffer.isBuffer(v) ? v : JSON.stringify(v, null, 2));
  };
  const read = (file: string) => JSON.parse(readFileSync(join(dir, file), "utf8"));
  put("request.json", { slug: "lid", brief: "a lid", product: "lid", units: 1, region: "US", mustHave: ["a lid"], niceToHave: [], constraints: {} });
  put("design.json", { slug: "lid", summary: "a lid", architecture: [], params: { ok: 1, fit: 1 }, assembly: ["Put the lid on"] });
  put("bom.json", { slug: "lid", units: 1, lines: [LID, ...(cnc ? [BRACKET] : []), ...(sheet ? [PLATE] : [])] });
  put("catalog.json", { shipping: {}, offers: {} });
  put("state.json", { stage: "source", stages: { design: { status: "accepted", at: "2026-11-07T00:00:00.000Z" }, inspect: { status: "accepted", at: "2026-11-07T00:00:00.000Z" }, source: { status: "proposed", at: "2026-11-07T00:00:00.000Z" } } });
  put("rules.ts", `export const rules = [{ id: "lid-ok", title: "Lid is fine", needs: ["ok"],
  run: (c) => ({ status: Number(c.p.ok) === 1 ? "pass" : "fail", detail: "ok is " + c.p.ok }) },
  { id: "lid-fits", title: "Lid fits the cap", needs: ["fit"], scope: "assembly",
  run: (c) => ({ status: Number(c.p.fit) === 1 ? "pass" : "fail", detail: "fit is " + c.p.fit }) }];\n`);
  put("cad/_system.py", "# the whole product\n");
  const part = (stem: string, size: V) => {
    put(`cad/${stem}.py`, `# the ${stem}\n`);
    put(`fab/${stem}.stl`, box([0, 0, 0], size));
    put(`fab/${stem}.step`, STEP);
  };
  part("lid", [10, 10, 10]);
  put("previews/lid.svg", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100"/></svg>\n`);
  if (cnc) part("bracket", [42, 30, 12]);
  if (sheet) part("plate", [60, 40, 1.5]);
  const run = (...args: string[]) => spawnSync(SPRUE, args, { cwd: tmp, encoding: "utf8" });
  /** Exports and the whole-product check as `sprue cad` and `sprue system` would leave them, then the quote. */
  const current = (gates: Gate[] = []) => {
    put("fab/build.json", exported(dir));
    put("system.json", systemJson(dir, gates));
    run("quote", "lid");
  };
  current();
  const order = join(dir, "fab", "order");
  const tree = () => readdirSync(order, { recursive: true, encoding: "utf8" }).filter((f) => statSync(join(order, f)).isFile()).sort();
  const handoff = () => run("handoff", "lid");
  const bom = (): Bom => read("bom.json");
  return { tmp, dir, put, read, run, current, order, tree, handoff, bom };
}

/** The data view.html is drawn from: the explorer's, and what the page adds (production/, fab/order/). */
const pageData = (dir: string) => {
  const html = readFileSync(join(dir, "view.html"), "utf8");
  const json = html.slice(html.indexOf('id="a2-page-data">') + 'id="a2-page-data">'.length, html.indexOf("</script>", html.indexOf('id="a2-page-data">')));
  return (JSON.parse(json) as { explorer: Explorer & { handoffFolder?: HandoffFolder } }).explorer;
};

test("sprue handoff writes fab/order/ whole: the one file to upload, byte for byte, each ORDER.md and the record", (t) => {
  const p = product(t);
  // What a run killed mid-write leaves, for a part bom.json no longer has: none of it reaches fab/order/.
  p.put("fab/order.part/ghost/ORDER.md", "# Order the ghost\n");
  p.put("fab/order.part/ghost/lid-ghost.stl", "solid ghost\nendsolid ghost\n");
  const r = p.handoff();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(p.tree(), ["README.md", "bracket/ORDER.md", "bracket/lid-bracket.step", "lid.svg", "lid/ORDER.md", "lid/lid-lid.stl", "order.json"]);
  for (const [copy, src] of [["lid/lid-lid.stl", "fab/lid.stl"], ["bracket/lid-bracket.step", "fab/bracket.step"], ["lid.svg", "previews/lid.svg"]]) {
    const bytes = readFileSync(join(p.order, copy));
    assert.ok(bytes.equals(readFileSync(join(p.dir, src))), copy);
    if (!copy.endsWith(".svg")) assert.ok(readFileSync(join(p.order, copy.split("/")[0], "ORDER.md"), "utf8").includes(`sha256 ${sha(bytes)}`), copy);
  }
  const record = p.read("fab/order/order.json");
  assert.match(record.written, /^\d{4}-\d\d-\d\d$/);
  for (const f of p.tree().filter((x) => x !== "order.json")) assert.equal(record.files[f], sha(readFileSync(join(p.order, f))), f);
  assert.equal(Object.keys(record.files).length, 6);
  assert.ok(!existsSync(join(p.dir, "fab", "order.part")));
  assert.match(r.stdout, /wrote products\/lid\/fab\/order\/: lid \(lid-lid\.stl, \$6\.00 at Craftcloud, an estimate\), bracket \(lid-bracket\.step, not priced\)\. Start with fab\/order\/README\.md\. Nothing was uploaded, quoted or ordered/);
  assert.match(r.stdout, / {2}· bracket: not priced: its ORDER\.md lists the shops to ask/);
  // The lid's cart in euros, at fx.json's rate: $6 and $10.25 shipping at Craftcloud, one part so one item.
  const fx = loadFx(), e = (usd: number) => `€${(usd / fx.usdPerEur).toFixed(2)}`;
  const total = (Number(e(6).slice(1)) + Number(e(10.25).slice(1))).toFixed(2);
  assert.ok(readFileSync(join(p.order, "README.md"), "utf8").includes(`| Craftcloud | lid | €${total} | ${e(6)} to `));
  assert.match(readFileSync(join(p.order, "lid/ORDER.md"), "utf8"), /come on top, for 1 item: /);
  assert.doesNotMatch(readFileSync(join(p.order, "bracket/ORDER.md"), "utf8"), /In Italy, in euros/);
  // Written again, it is the same folder.
  assert.equal(p.handoff().status, 0);
  assert.equal(handoffStaleness(p.dir), undefined);
});

test("a folder written at another rate than fx.json's is out of date", (t) => {
  const p = product(t);
  assert.equal(p.handoff().status, 0);
  const input = handoffInput(p.dir, p.read("fab/order/order.json").written);
  // Whole and self-consistent, as sprue handoff would have written it with another fx.json.
  writeHandoff(p.dir, renderHandoff({ ...input, fx: { ...input.fx, usdPerEur: input.fx.usdPerEur + 0.01 } }));
  assert.match(handoffStaleness(p.dir) ?? "", /^README\.md would now say something else: .* or pipeline\/fx\.json's rate changed since sprue handoff wrote it/);
  const r = p.run("status", "lid");
  assert.match(r.stdout, /removed products\/lid\/fab\/order\/: README\.md would now say something else/);
  assert.ok(!existsSync(p.order));
});

test("sprue handoff refuses on each planted fault, writes nothing and takes away the folder of an earlier run", async (t) => {
  type Fault = [string, (p: ReturnType<typeof product>) => void, RegExp, { sheet?: boolean }?];
  const withBom = (p: ReturnType<typeof product>, f: (b: Bom) => void) => { const b = p.bom(); f(b); p.put("bom.json", b); };
  const faults: Fault[] = [
    ["a part check fails", (p) => p.put("design.json", { ...p.read("design.json"), params: { ok: 0, fit: 1 } }), /✗ check lid-ok fails: ok is 0/],
    ["an assembly check fails", (p) => p.put("design.json", { ...p.read("design.json"), params: { ok: 1, fit: 0 } }), /✗ check lid-fits fails: fit is 0/],
    ["the whole product fails", (p) => p.put("system.json", systemJson(p.dir, [clearance])), /✗ the whole-product check: .*clearance/],
    ["system.json is of an earlier design", (p) => p.put("cad/_system.py", "# the whole product, edited\n"), /✗ the whole-product check: system\.json is of an earlier design/],
    ["an export is stale", (p) => p.put("cad/lid.py", "# the lid, edited\n"), /✗ lid: fab\/lid\.stl: exported from an earlier design \(cad\/lid\.py/],
    ["the volume priced is not the mesh's", (p) => withBom(p, (b) => { b.lines[0].spec.volumeCm3 = 2; }), /✗ lid: fab\/lid\.stl: the mesh holds 1\.00 cm3 but bom\.json prices 2\.00 cm3/],
    ["the lid's mesh has a hole", (p) => { p.put("fab/lid.stl", holed(readFileSync(join(p.dir, "fab/lid.stl")))); p.put("fab/build.json", exported(p.dir)); }, /✗ lid: fab\/lid\.stl: the mesh is not one closed surface/],
    ["the STL beside the bracket's STEP has a hole", (p) => { p.put("fab/bracket.stl", holed(readFileSync(join(p.dir, "fab/bracket.stl")))); p.put("fab/build.json", exported(p.dir)); }, /✗ bracket: fab\/bracket\.stl: the mesh is not one closed surface/],
    ["the STEP edited after sprue cad wrote it", (p) => p.put("fab/bracket.step", `${STEP}/* edited in a CAD program */\n`), /✗ bracket: fab\/bracket\.step: changed since sprue cad exported it from cad\/bracket\.py \(its sha256 is not the one fab\/build\.json records\): run sprue cad/],
    ["the STL beside the bracket's STEP edited", (p) => p.put("fab/bracket.stl", Buffer.concat([readFileSync(join(p.dir, "fab/bracket.stl")), Buffer.from([0])])), /✗ bracket: fab\/bracket\.step: fab\/bracket\.stl changed since sprue cad exported it from cad\/bracket\.py/],
    ["the lid's STL replaced by the bracket's", (p) => p.put("fab/lid.stl", readFileSync(join(p.dir, "fab/bracket.stl"))), /✗ lid: fab\/lid\.stl: changed since sprue cad exported it from cad\/lid\.py/],
    ["the preview replaced", (p) => p.put("previews/lid.svg", "<svg/>\n"), /✗ lid: previews\/lid\.svg was changed since sprue cad wrote it/],
    ["a preview sprue cad never wrote", (p) => { const b = exported(p.dir); delete b.outputs["previews/lid.svg"]; p.put("fab/build.json", b); }, /✗ lid: previews\/lid\.svg is not a file sprue cad wrote: run sprue cad/],
    ["a holed STL and a replaced preview, both said", (p) => {
      p.put("fab/lid.stl", holed(readFileSync(join(p.dir, "fab/lid.stl"))));
      p.put("fab/build.json", exported(p.dir));
      p.put("previews/lid.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>\n");
    }, /^(?=[\s\S]*✗ lid: previews\/lid\.svg was changed since sprue cad wrote it: run sprue cad)(?=[\s\S]*✗ lid: fab\/lid\.stl: the mesh is not one closed surface)/],
    ["a STEP sprue cad never wrote", (p) => { const b = exported(p.dir); delete b.outputs["fab/bracket.step"]; p.put("fab/build.json", b); }, /✗ bracket: fab\/bracket\.step: not a file sprue cad exported from cad\/bracket\.py \(fab\/build\.json does not list it\)/],
    ["a build.json of an earlier Sprue, with no outputs", (p) => p.put("fab/build.json", exportRecord(p.dir)), /✗ lid: fab\/lid\.stl: fab\/build\.json is of an earlier Sprue, which did not record the files it wrote: run sprue cad/],
    ["fab/lid.stl is gone", (p) => rmSync(join(p.dir, "fab/lid.stl")), /✗ lid: fab\/lid\.stl is not made yet: run sprue cad/],
    ["fab/bracket.step is gone", (p) => rmSync(join(p.dir, "fab/bracket.step")), /✗ bracket: fab\/bracket\.step is not made yet: run sprue cad/],
    ["no quotes.json", (p) => rmSync(join(p.dir, "quotes.json")), /✗ no quotes\.json, so nothing is priced/],
    ["the catalog changed since the quote", (p) => p.put("catalog.json", { shipping: { Somewhere: 1 }, offers: {} }), /✗ quotes\.json was priced from an earlier catalog\.json/],
    ["a line id that leaves the folder", (p) => withBom(p, (b) => { b.lines[0].id = "../lid"; }), /✗ \.\.\/lid: a line id names a folder here/],
    ["two ids that differ only in case", (p) => withBom(p, (b) => { b.lines.push({ ...LID, id: "Lid", file: "fab/bracket.step", process: "cnc" }); }), /✗ lid and Lid: two line ids that differ only in case/],
    ["two lines of one file", (p) => withBom(p, (b) => { b.lines.push({ ...LID, id: "lid2" }); }), /✗ lid and lid2: both name fab\/lid, so one part would be ordered twice/],
    ["a file outside fab/", (p) => withBom(p, (b) => { b.lines[0].file = "parts/lid.stl"; }), /✗ lid: parts\/lid\.stl is not an export of cad\//],
    ["a file no cad/ part exports", (p) => { p.put("fab/foo.stl", readFileSync(join(p.dir, "fab/lid.stl"))); withBom(p, (b) => { b.lines[0].file = "fab/foo.stl"; }); }, /✗ lid: fab\/foo\.stl is not an export of cad\//],
    ["no material", (p) => withBom(p, (b) => { b.lines[1].spec.material = " "; }), /✗ bracket: spec\.material is empty/],
    ["a sheet part with no thickness", (p) => withBom(p, (b) => { delete b.lines.find((l) => l.id === "plate")!.spec.thicknessMm; }), /✗ plate: a sheet-metal part needs spec\.thicknessMm/, { sheet: true }],
    ["a sheet part with neither material nor thickness, both said", (p) => withBom(p, (b) => { b.lines.find((l) => l.id === "plate")!.spec = {}; }),
      /^(?=[\s\S]*✗ plate: spec\.material is empty)(?=[\s\S]*✗ plate: a sheet-metal part needs spec\.thicknessMm)/, { sheet: true }],
    ["half a part to order", (p) => withBom(p, (b) => { b.lines[0].qtyPerUnit = 0.5; }), /✗ lid: 0\.5 to order is not a whole number of at least 1/],
    ["a print with no file", (p) => withBom(p, (b) => { b.lines.push({ ...LID, id: "knob", file: undefined }); }), /✗ knob \(print\) names no file, so there is nothing to send a shop/],
    ["a preview that is a folder", (p) => { rmSync(join(p.dir, "previews/lid.svg")); mkdirSync(join(p.dir, "previews/lid.svg")); }, /✗ lid: previews\/lid\.svg is a link or not a plain file/],
    ["the STEP to upload a link to a file outside the product", (p) => {
      withBom(p, (b) => { b.lines[1].file = "fab/bracket.stl"; });
      writeFileSync(join(p.tmp, "other.step"), `${STEP}/* another product's part */\n`);
      rmSync(join(p.dir, "fab/bracket.step")); symlinkSync(join(p.tmp, "other.step"), join(p.dir, "fab/bracket.step"));
    }, /✗ bracket: fab\/bracket\.step is a link or not a plain file, so it may not be this product's export/],
    ["a bom.json line Sprue can't read", (p) => withBom(p, (b) => { delete (b.lines[0] as Partial<BomLine>).spec; }), /✗ bom\.json: lid: spec must be an object/],
    ["order A of half a part", (p) => {
      p.put("design.json", { ...p.read("design.json"), params: { ok: 1, fit: 1, firstArticleUnits: 1 } });
      withBom(p, (b) => { b.units = 4; b.lines[1].qtyPerUnit = 0.5; });
      p.current();
    }, /✗ bracket: the quote's order A would be 0\.5 \(qtyPerUnit 0\.5 x firstArticleUnits 1\), not a whole number/],
  ];
  await Promise.all(faults.map(([name, plant, says, opts]) => t.test(name, (st) => {
    const p = product(st, { sheet: !!opts?.sheet });
    const good = p.handoff();
    assert.equal(good.status, 0, good.stdout + good.stderr);
    plant(p);
    const r = p.handoff();
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, says);
    assert.match(r.stderr, /removed products\/lid\/fab\/order\/, which was of an earlier run/);
    assert.ok(!existsSync(p.order) && !existsSync(`${p.order}.part`));
    assert.deepEqual(readdirSync(join(p.tmp, "products")), ["lid"], "nothing is written beside the product");
  })));
});

test("a part file changed since sprue cad is one problem however its line writes the path", (t) => {
  for (const form of ["absolute", "fab//lid.stl", "fab/./lid.stl", "./fab/lid.stl", "parts/lid.stl"]) {
    const p = product(t, { cnc: false });
    if (form === "parts/lid.stl") symlinkSync("fab", join(p.dir, "parts"));
    p.put("bom.json", { ...p.bom(), lines: [{ ...LID, file: form === "absolute" ? join(p.dir, "fab", "lid.stl") : form }] });
    p.current();
    const good = p.handoff();
    assert.equal(good.status, 0, `${form}: ${good.stdout}${good.stderr}`);
    p.put("fab/lid.stl", box([0, 0, 0], [10, 10, 11]));
    const r = p.handoff();
    assert.equal(r.status, 1, form);
    assert.equal(r.stderr.match(/^ *✗ lid: /gm)?.length, 1, `${form}: ${r.stderr}`);
    assert.match(r.stderr, /changed since sprue cad exported it from cad\/lid\.py/, form);
    assert.match(r.stderr, /nothing handed off: 1 problem above/, form);
  }
});

test("with no made part there is nothing to hand off, and a leftover folder goes", (t) => {
  const p = product(t, { cnc: false });
  p.put("bom.json", { slug: "lid", units: 1, lines: [{ ...LID, process: "buy", mpn: "LID-1" }] });
  p.put("fab/order/README.md", "old\n");
  const r = p.handoff();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /nothing to hand off: bom\.json has no printed, CNC or sheet-metal part \(the board's is pcb\/order\/, from sprue verify\)/);
  assert.ok(!existsSync(p.order));
});

test("with no catalog.json the refusal names sprue quote, which sprue all skips, and after it the hand-off is written", (t) => {
  const p = product(t);
  rmSync(join(p.dir, "catalog.json"));
  rmSync(join(p.dir, "quotes.json"));
  const r = p.handoff();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /✗ no quotes\.json, so nothing is priced: run sprue quote lid \(sprue all skips the quote while there is no catalog\.json\)\n/);
  assert.doesNotMatch(r.stderr, /run sprue all/);
  // sprue quote writes the quote with the bracket unpriced (and so exits 1): the hand-off is how it gets a price.
  const q = p.run("quote", "lid");
  assert.match(q.stdout + q.stderr, /bracket/);
  assert.ok(existsSync(join(p.dir, "quotes.json")), q.stdout + q.stderr);
  const again = p.handoff();
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.ok(existsSync(join(p.order, "lid", "ORDER.md")));
});

test("sprue status removes fab/order/ once it is out of date, and keeps it otherwise", async (t) => {
  const removed = (r: { stdout: string }, why: RegExp) => {
    assert.match(r.stdout, new RegExp(`removed products/lid/fab/order/: ${why.source}[^\\n]*\\. Run sprue handoff lid to write it again\\n`));
  };
  const changes: [string, (p: ReturnType<typeof product>) => void, RegExp][] = [
    ["the units", (p) => { p.put("bom.json", { ...p.bom(), units: 2 }); p.run("quote", "lid"); }, /README\.md would now say something else/],
    ["the spares", (p) => { const b = p.bom(); b.lines[0].spares = 1; p.put("bom.json", b); p.run("quote", "lid"); }, /README\.md would now say something else/],
    ["a pin", (p) => { const b = p.bom(); b.lines[0].pin = { supplier: "Craftcloud" }; p.put("bom.json", b); p.run("quote", "lid"); }, /lid\/ORDER\.md would now say something else/],
    ["a part file of the same volume, exported again", (p) => { p.put("fab/lid.stl", box([0, 0, 0], [20, 5, 10])); p.put("fab/build.json", exported(p.dir)); }, /fab\/lid\.stl is not the file it was copied from/],
    ["a part file changed by hand", (p) => p.put("fab/lid.stl", box([0, 0, 0], [20, 5, 10])), /lid: fab\/lid\.stl: changed since sprue cad exported it from cad\/lid\.py/],
    ["an edit to the part's CAD", (p) => p.put("cad/lid.py", "# the lid, edited\n"), /lid: fab\/lid\.stl: exported from an earlier design/],
    ["a whole product that fails", (p) => p.put("system.json", systemJson(p.dir, [clearance])), /the whole-product check no longer passes on these parts/],
    ["a check that fails", (p) => { p.put("design.json", { ...p.read("design.json"), params: { ok: 0, fit: 1 } }); p.run("check", "lid"); }, /check lid-ok fails \(checks\.json\)/],
    ["the catalog", (p) => p.put("catalog.json", { shipping: { Somewhere: 1 }, offers: {} }), /quotes\.json was priced from an earlier catalog\.json/],
    ["the copy edited", (p) => writeFileSync(join(p.order, "lid/lid-lid.stl"), box([0, 0, 0], [20, 5, 10])), /lid\/lid-lid\.stl was changed by hand since sprue handoff wrote it/],
    ["an ORDER.md edited", (p) => writeFileSync(join(p.order, "lid/ORDER.md"), "edited\n"), /lid\/ORDER\.md was changed by hand since sprue handoff wrote it/],
    ["a file of it deleted", (p) => rmSync(join(p.order, "lid.svg")), /lid\.svg was removed or changed by hand since sprue handoff wrote it/],
    ["order.json deleted", (p) => rmSync(join(p.order, "order.json")), /it has no order\.json to tie it to the parts/],
    ["a bom.json that doesn't parse", (p) => p.put("bom.json", readFileSync(join(p.dir, "bom.json"), "utf8").slice(0, -5)), /bom\.json doesn't parse \([^\n]*\), so it can't be tied to the parts/],
    ["no checks.json", (p) => rmSync(join(p.dir, "checks.json")), /there is no checks\.json, so it can't be tied to the parts/],
    ["a bom.json line Sprue can't read", (p) => { const b = p.bom(); delete (b.lines[0] as Partial<BomLine>).spec; p.put("bom.json", b); }, /bom\.json: lid: spec must be an object/],
    ["a line's file not a path", (p) => { const b = p.bom(); (b.lines[0] as unknown as { file: number }).file = 5; p.put("bom.json", b); }, /bom\.json: lid: /],
    ["a made line added", (p) => {
      p.put("cad/plate.py", "# the plate\n"); p.put("fab/plate.stl", box([0, 0, 0], [60, 40, 1.5])); p.put("fab/plate.step", STEP);
      p.put("bom.json", { ...p.bom(), lines: [...p.bom().lines, PLATE] }); p.current();
    }, /the made parts changed \(plate\//],
  ];
  await Promise.all(changes.map(([name, change, why]) => t.test(name, (st) => {
    const p = product(st);
    assert.equal(p.handoff().status, 0);
    change(p);
    const r = p.run("status", "lid");
    removed(r, why);
    assert.ok(!existsSync(p.order), name);
  })));
  await t.test("controls: these keep it", (st) => {
    const p = product(st);
    assert.equal(p.handoff().status, 0);
    const kept = (what: string) => {
      const r = p.run("status", "lid");
      assert.doesNotMatch(r.stdout, /removed products\/lid\/fab\/order/, what);
      assert.ok(existsSync(join(p.order, "README.md")), what);
    };
    kept("status once");
    kept("status twice");
    p.put("design.json", { ...p.read("design.json"), costNotes: ["Craftcloud quoted $7 on 2026-11-08"] });
    kept("a cost note");
    p.put("design.json", { ...p.read("design.json"), assembly: ["Put the lid on", "Press it down"] });
    kept("an assembly step");
    writeFileSync(join(p.order, "notes.txt"), "mine\n");
    kept("a file of the person's own");
    assert.ok(existsSync(join(p.order, "notes.txt")));
  });
});

test("score, package and all take away a stale fab/order/, and sprue cad always does", async (t) => {
  const stale = (p: ReturnType<typeof product>) => {
    assert.equal(p.run("check", "lid").status, 0);
    assert.equal(p.run("view", "lid").status, 0);
    assert.equal(p.handoff().status, 0);
    writeFileSync(join(p.order, "lid/ORDER.md"), "edited\n");
  };
  /** The page, written again by the command that took the folder away, though it ends on a missing file. */
  const pageSaysNone = (p: ReturnType<typeof product>) => assert.deepEqual(pageData(p.dir).handoffFolder, { state: "none" });
  const gone = /removed products\/lid\/fab\/order\/: lid\/ORDER\.md was changed by hand since sprue handoff wrote it\. Run sprue handoff lid to write it again/;
  await t.test("score", (st) => {
    const p = product(st);
    stale(p);
    p.put("reference/reference.json", { slug: "lid", source: "https://example.com", units: 1, roles: [], batchUsd: { low: 1, high: 100, basis: "a guess" } });
    assert.match(p.run("score", "lid").stdout, gone);
    assert.ok(!existsSync(p.order));
    pageSaysNone(p);
  });
  await t.test("score, for a product with no reference", (st) => {
    const p = product(st);
    stale(p);
    const r = p.run("score", "lid");
    assert.match(r.stdout, gone);
    assert.match(r.stdout, /no reference at products\/lid\/reference\/reference\.json/);
    assert.ok(!existsSync(p.order));
  });
  await t.test("package", (st) => {
    const p = product(st);
    stale(p);
    p.put("build-plan.md", "# plan\n");
    assert.match(p.run("package", "lid").stdout, gone);
    assert.ok(!existsSync(p.order));
  });
  await t.test("package, with no build-plan.md", (st) => {
    const p = product(st);
    stale(p);
    const r = p.run("package", "lid");
    assert.equal(r.status, 1);
    assert.match(r.stdout + r.stderr, gone);
    assert.ok(!existsSync(p.order));
    pageSaysNone(p);
  });
  await t.test("score, with no quotes.json", (st) => {
    const p = product(st);
    stale(p);
    p.put("reference/reference.json", { slug: "lid", source: "https://example.com", units: 1, roles: [], batchUsd: { low: 1, high: 100, basis: "a guess" } });
    rmSync(join(p.dir, "quotes.json"));
    const r = p.run("score", "lid");
    assert.equal(r.status, 1);
    assert.match(r.stdout, /^removed products\/lid\/fab\/order\//m);
    // Written again: with no quote, Source has no hand-off to show.
    assert.equal(pageData(p.dir).handoff, undefined);
  });
  await t.test("all, with no reference", (st) => {
    const p = product(st);
    stale(p);
    assert.match(p.run("all", "lid").stdout, gone);
    assert.ok(!existsSync(p.order));
    pageSaysNone(p);
  });
  await t.test("all, with no catalog.json (no offers, so no score): the page says the folder went", (st) => {
    const p = product(st, { cnc: false });
    rmSync(join(p.dir, "catalog.json"));
    const q = p.run("quote", "lid");
    assert.equal(q.status, 0, q.stdout + q.stderr);
    stale(p);
    const r = p.run("all", "lid");
    assert.match(r.stdout, /· source and build: skipped, no products\/lid\/catalog\.json yet/);
    assert.match(r.stdout, gone);
    assert.ok(!existsSync(p.order));
    pageSaysNone(p);
  });
  await t.test("all, when a step after the checks fails", (st) => {
    const p = product(st);
    stale(p);
    p.put("catalog.json", "{ not json");
    const r = p.run("all", "lid");
    assert.equal(r.status, 1);
    assert.match(r.stdout, /^removed products\/lid\/fab\/order\//m);
    assert.ok(!existsSync(p.order));
  });
  await t.test("cad, whether or not its build runs", (st) => {
    const p = product(st);
    assert.equal(p.run("check", "lid").status, 0);
    assert.equal(p.run("view", "lid").status, 0);
    assert.equal(p.handoff().status, 0);
    assert.deepEqual(pageData(p.dir).handoffFolder?.state, "current");
    assert.match(p.run("cad", "lid").stdout, /removed products\/lid\/fab\/order\/: sprue cad exports the parts again\. Run sprue handoff lid once they pass/);
    assert.ok(!existsSync(p.order));
    // The build fails here (no build123d): the page says the folder went all the same.
    assert.deepEqual(pageData(p.dir).handoffFolder, { state: "none" });
  });
});

test("sprue status shows fab/order/ by its parts, and fab/ counts the same with it or without", (t) => {
  const p = product(t);
  const before = p.run("status", "lid").stdout;
  assert.match(before, /✓ fab\/ \(5\)/);
  // Not as a folder of its own, though the unpriced bracket's advice names the ORDER.md sprue handoff would write.
  assert.doesNotMatch(before, /fab\/order\/ \(/);
  assert.match(before, /sprue handoff lid writes fab\/order\/bracket\/ORDER\.md, with the file to upload and the shops that make it/);
  assert.equal(p.handoff().status, 0);
  const after = p.run("status", "lid").stdout;
  assert.match(after, /quotes\.json \(stale\) {2}✓ fab\/order\/ \(2 parts\)\n/);
  assert.match(after, /✓ fab\/ \(5\)/);
});

test("package ships no ORDER.md, says where the made parts' order sheets are, and the hand-off leaves production/ current", (t) => {
  const p = product(t, { cnc: false });
  assert.equal(p.run("check", "lid").status, 0);
  const plan = p.run("plan", "lid");
  assert.equal(plan.status, 0, plan.stdout + plan.stderr);
  // Before the hand-off, package says how to write it; after, where it is.
  const before = p.run("package", "lid");
  assert.equal(before.status, 0, before.stdout + before.stderr);
  assert.match(before.stdout, /^to order the 1 made part\(s\) by hand: sprue handoff lid writes an ORDER\.md for each in fab\/order\/, with the file to upload and the shops that make it$/m);
  assert.equal(p.handoff().status, 0);
  const r = p.run("package", "lid");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^the made parts' order sheets: fab\/order\/ \(sprue handoff\), an ORDER\.md for each of the 1 part\(s\), to order by hand$/m);
  const out = join(p.dir, "production");
  assert.ok(readdirSync(out, { recursive: true, encoding: "utf8" }).every((f) => !/ORDER\.md|order\.json/.test(f)));
  assert.ok(existsSync(p.order));
  assert.equal(packageProblem(p.dir, p.bom()), undefined);
});

test("an unpriced made part points to sprue handoff wherever its price is missed, or says what stops the hand-off", (t) => {
  const p = product(t);
  const pointer = "bracket (Bracket) has no price, so the total leaves it out: catalog.json holds no shop's quote for it: Sprue prices a CNC part only from a shop's quote";
  const handoff = /\. To get a shop's price by hand: sprue handoff lid writes fab\/order\/bracket\/ORDER\.md, with the file to upload and the shops that make it$/m;
  const quote = p.run("quote", "lid");
  assert.match(quote.stdout, /^ {2}✗ the total leaves out Bracket \(bracket\), which has no price: catalog\.json holds no shop's quote for it: Sprue prices a CNC part only from a shop's quote/m);
  assert.match(quote.stdout, handoff);
  assert.match(p.run("status", "lid").stdout, handoff);
  const accept = p.run("accept", "lid");
  assert.equal(accept.status, 1, accept.stdout + accept.stderr);
  assert.ok(accept.stderr.includes(pointer), accept.stderr);
  assert.match(accept.stderr, handoff);
  // sprue pick, which requotes, says it too: here of a bought cap put back on the cheapest mix of shops.
  const b = p.bom();
  p.put("bom.json", { ...b, lines: [...b.lines, { id: "cap", name: "Cap", role: "part", process: "buy", qtyPerUnit: 1, spec: {}, mpn: "CAP-1" }] });
  p.put("catalog.json", { shipping: { Shop: 5 }, offers: { cap: [{ supplier: "Shop", sku: "c1", mpn: "CAP-1", url: "https://example.com/c1",
    priceBreaks: [{ qty: 1, unitUsd: 2 }], stock: "in stock", leadDays: 5, source: "snapshot", capturedAt: "2026-11-07" }] } });
  const pick = p.run("pick", "lid", "cap", "auto");
  assert.match(pick.stdout, /^cap: back to the cheapest mix of shops$/m, pick.stdout + pick.stderr);
  assert.match(pick.stdout, /^ {2}✗ not priced: Bracket \(bracket\): catalog\.json holds no shop's quote for it: Sprue prices a CNC part/m);
  assert.match(pick.stdout, handoff);
  p.put("bom.json", b);
  // A line sprue handoff can't take as written gets what to fix first, not a folder it would never write.
  b.lines[1].id = "bracket v2";
  p.put("bom.json", b);
  const renamed = p.run("quote", "lid").stdout;
  assert.match(renamed, /\. sprue handoff, which writes what to send a shop for its price by hand, can't take it yet: a line id names a folder here, so it takes letters, digits, - and _ only/);
  assert.doesNotMatch(renamed, /fab\/order\/bracket v2/);
  b.lines[1] = { ...BRACKET, spec: { features: "two M4 tapped holes" } };
  p.put("bom.json", b);
  assert.match(p.run("quote", "lid").stdout, /can't take it yet: spec\.material is empty, and every shop asks for it: give it in bom\.json$/m);
  b.lines[1] = { ...BRACKET, file: "parts/bracket.step" };
  p.put("bom.json", b);
  assert.match(p.run("quote", "lid").stdout, /can't take it yet: parts\/bracket\.step is not an export of cad\/ \(fab\/<part>\.stl or \.step, with cad\/<part>\.py beside it\)/);
});

/** One "## " section of a markdown file, without its heading: what is under it up to the next. */
const sectionOf = (md: string, title: string) => {
  const at = md.indexOf(`\n## ${title}\n`);
  assert.ok(at >= 0, `no section ${title}`);
  const body = md.slice(at + title.length + 5), end = body.search(/^## /m);
  return end < 0 ? body : body.slice(0, end);
};

/** catalog.json's offer for the bracket, as its ORDER.md's snippet gives it, filled in as a person would from the
 * shop's quote: Weerg's quote Q-1, €30.00 a piece's total for each count it asks for. */
function recorded(orderMd: string, total = (n: number) => 30 * n, expires = "2099-12-31") {
  const block = /`offers\.bracket` in catalog\.json\. Or add it there yourself, and leave bom\.json as it is:\n {3}```\n([\s\S]*?)\n {3}```/.exec(orderMd);
  assert.ok(block, "ORDER.md gives the offer to fill in");
  const rate = Number(/"usdPerEur": ([\d.]+)/.exec(block[1])![1]);
  const json = block[1]
    .replace(/"<[^"]*, spelt so>"/, '"Weerg"').replace('"<the quote\'s number>"', '"Q-1"').replace('"<its page>"', '"https://www.weerg.com/en/global/quotation-tool/upload"')
    .replace(/<its total for (\d+)>/g, (_, n) => String(total(Number(n))))
    .replace(/<that total x [\d.]+ \/ (\d+)>/g, (_, n) => String((total(Number(n)) * rate) / Number(n)))
    .replace("<days>", "9").replace('"<date>"', '"2026-11-16"').replace('"<excluded, included or not stated>"', '"excluded"')
    .replace('"<the last day the quote holds, YYYY-MM-DD, or not stated>"', JSON.stringify(expires));
  return JSON.parse(json) as Record<string, unknown>;
}

test("the round trip: ORDER.md's own snippet, filled in from a shop's quote, prices the CNC part and the hand-off shows it", (t) => {
  const p = product(t);
  assert.equal(p.handoff().status, 0);
  const md0 = readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8");
  assert.match(md0, /^Sprue prices this part only from a shop's quote for this file, which you read at the shop and record in catalog\.json\./m);
  const offer = recorded(md0);
  assert.deepEqual(offer.shopQuote, { part: "fab/bracket.stl", sha256: sha(readFileSync(join(p.dir, "fab", "bracket.stl"))),
    spec: { material: "aluminium 6061-T6", features: "two M4 tapped holes" }, currency: "EUR", usdPerEur: loadFx().usdPerEur, vat: "excluded", expires: "2099-12-31" });
  // Read for an address in Italy, as the snippet's bullet says to add.
  offer.shopQuote = { ...(offer.shopQuote as object), readFor: "Italy" };
  const bom = readFileSync(join(p.dir, "bom.json"));
  p.put("catalog.json", { shipping: { Weerg: 20 }, shippingBasis: { Weerg: "€17.91 at Weerg's checkout to Milan" }, offers: { bracket: [offer] } });
  const q = p.run("quote", "lid");
  assert.equal(q.status, 0, q.stdout + q.stderr);
  assert.match(q.stdout, /Bracket: 3, Q-1, from Weerg \[snapshot\]/);
  assert.deepEqual(pricingProblems(p.dir, p.bom()), []);
  assert.equal(p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "bracket").orderUsd, 100.49);
  const r = p.handoff();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Start with fab\/order\/README\.md\. Sprue uploaded and ordered nothing; bracket is priced from the shop's quote you got$/m);
  const md = readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8");
  assert.match(md, /The quote \(quotes\.json\) buys it from Weerg: \$100\.49 for 3\. How Sprue worked it out: Weerg's quote Q-1 for fab\/bracket\.stl \(sha256 [0-9a-f]{12}\) and bom\.json's spec, read by a person on 2026-11-16/);
  assert.match(md, /Weerg's quote, as recorded in catalog\.json, gives its totals with VAT excluded\./);
  assert.match(md, /^### 1\. Weerg [^\n]*\n\nThe quote buys it here\./m);
  assert.match(md, /^Sprue's price above is Weerg's quote Q-1, as catalog\.json records it under `offers\.bracket`\./m);
  assert.doesNotMatch(md, /Sprue has no price for this part/);
  assert.match(readFileSync(join(p.order, "README.md"), "utf8"), /\| lid-bracket\.step \| \$100\.49 at Weerg \|/);
  // The opening says what Sprue did and did not do: the price is the quote the person got for this file.
  assert.match(md, /^Sprue has uploaded and ordered nothing\. Its price for this part is Weerg's quote Q-1, which you got for this file\. Ordering waits for your OK\.$/m);
  assert.doesNotMatch(md, /Nothing has been uploaded, quoted or ordered/);
  // In euros, the shop's own €90.00, not $100.49 converted back at fx.json's rate.
  assert.match(md, /^This part on its own: €90\.00 \(\$100\.49\)\. Weerg quoted it in euros, so €90\.00 is its own total, and the dollars are that total at the rate recorded with its quote \([\d.]+ USD a euro\), not at the ECB's rate above\./m);
  // Its shipping is what the person read at Weerg's checkout, back in euros at the quote's rate: not the quote's
  // figure for request.json's region, and counted as the shipping to Italy.
  assert.match(md, /^Sprue's figure for the parts: €90\.00, Weerg's quote in euros\. The shipping catalog\.json records for Weerg is €17\.91 \(\$20\.00, at the rate recorded with its quote, [\d.]+ USD a euro\)\. Where it comes from: estimate, not read from the shop's checkout or its rates: €17\.91 at Weerg's checkout to Milan\. The figures below count it as the shipping to Italy, which it is if it was read at the checkout for an address in Italy: the low figure as it is, the high one with 22% VAT on it, as Sprue does not know whether it holds VAT\./m);
  // Weerg sells from Italy and its quote leaves VAT out: 90 x 1.22 + 17.91, up to + 17.91 x 1.22, and no customs.
  assert.match(md, /^From Weerg, in the EU: €127\.71 to €131\.65\. A parcel from inside the EU clears no customs\. Weerg sells from Italy, so it charges Italy's 22% VAT, and its price, as catalog\.json records it, leaves VAT out\. The low figure, €127\.71, is the part with 22% VAT and the shipping as it is; the high one, €131\.65, is the part with 22% VAT and the shipping with 22% VAT\.$/m);
  assert.doesNotMatch(md, /for request\.json's region|no landed figure|does not know where it ships/);
  assert.doesNotMatch(md, /US advance tax|From a partner in the EU:|outside the EU:/);
  const readme = readFileSync(join(p.order, "README.md"), "utf8");
  assert.match(readme, /^Sprue has uploaded and ordered nothing\. bracket is priced from the shop's quote you got for its file; Sprue asked no shop for a price\./m);
  assert.match(readme, /^\| Weerg \| bracket \| €107\.91 \| €127\.71 to €131\.65 \| None: it ships from inside the EU \|$/m);
  assert.match(readme, /A quote in euros is the shop's own euro total\. Its shipping is the figure catalog\.json records for the shop, not one for request\.json's region\./);
  // bom.json is as it was: the part stays a CNC part, with its checks and its hand-off.
  assert.ok(readFileSync(join(p.dir, "bom.json")).equals(bom));
  // The page adds it up as the quote does, Weerg's shipping counted once.
  const v = p.run("view", "lid");
  assert.equal(v.status, 0, v.stdout + v.stderr);
  assert.doesNotMatch(v.stdout + v.stderr, /differs from quotes\.json/);
  assert.equal(pageData(p.dir).shipping.Weerg, 20);
  // The page's hand-off says which part is priced from a shop's quote, as the command does.
  assert.deepEqual(pageData(p.dir).handoff?.parts.map((x) => [x.id, x.quoted]), [["lid", undefined], ["bracket", true]]);
  // How long it holds is in the price's words, and a quote that still holds is said to have run out nowhere.
  assert.match(md, / and recorded in catalog\.json, holding until 2099-12-31: €90\.00 for 3, VAT excluded,/);
  for (const out of [q.stdout, r.stdout, md, readme]) assert.doesNotMatch(out, /held until|Quotes that ran out|otherwise now/);
  assert.match(q.stdout, /shipping \(Weerg\), estimate$/m);
  // The shipping read at Weerg's checkout, as step 4 says to record it: read, not an estimate, everywhere it is said.
  p.put("catalog.json", { shipping: { Weerg: 20, Craftcloud: 5 }, shippingRead: ["Weerg", "Craftcloud"],
    shippingBasis: { Weerg: "€17.91 at the checkout to Milan, read 2026-11-16", Craftcloud: "its shipping page" }, offers: { bracket: [offer] } });
  const q2 = p.run("quote", "lid");
  assert.equal(q2.status, 0, q2.stdout + q2.stderr);
  assert.match(q2.stdout, /shipping \(Weerg\), read at its checkout or from its rates$/m);
  // A print service's figure read from its rates is not a checkout's.
  assert.match(q2.stdout, /shipping \(Craftcloud\), read from its rates$/m);
  const ship = p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "ship:Weerg");
  assert.deepEqual([ship.mode, ship.basis], ["snapshot", "shipping read at the shop's checkout or from its published rates (catalog.json shippingRead): €17.91 at the checkout to Milan, read 2026-11-16"]);
  assert.equal(p.handoff().status, 0);
  assert.match(readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8"),
    /The shipping catalog\.json records for Weerg is €17\.91 \(\$20\.00, at the rate recorded with its quote, [\d.]+ USD a euro\)\. Where it comes from: shipping read at the shop's checkout or from its published rates \(catalog\.json shippingRead\): €17\.91 at the checkout to Milan, read 2026-11-16\. The figures below count it as the shipping to Italy/);
  // Its checkout said the figure holds VAT: the quote's shipping line says so, and the hand-off takes it so.
  p.put("catalog.json", { shipping: { Weerg: 20, Craftcloud: 5 }, shippingRead: ["Weerg", "Craftcloud"], shippingVat: { Weerg: "included" },
    shippingBasis: { Weerg: "€17.91 at the checkout to Milan, read 2026-11-16" }, offers: { bracket: [offer] } });
  assert.equal(p.run("quote", "lid").status, 0);
  const held = p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "ship:Weerg");
  assert.deepEqual([held.vat, held.basis], ["included", "shipping read at the shop's checkout or from its published rates (catalog.json shippingRead), holding VAT (catalog.json shippingVat): €17.91 at the checkout to Milan, read 2026-11-16"]);
  assert.equal(p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "ship:Craftcloud").vat, undefined);
  assert.equal(p.handoff().status, 0);
  assert.match(readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8"),
    /for an address in Italy, and as holding VAT, as catalog\.json's shippingVat says\./);
  // "not stated" is as no entry: the line says nothing of VAT. Said of a shop whose shipping is an estimate, nothing
  // reads it: validate notes it, and the quote prices on without it.
  p.put("catalog.json", { shipping: { Weerg: 20, Craftcloud: 5 }, shippingRead: ["Weerg", "Craftcloud"], shippingVat: { Weerg: "not stated" }, offers: { bracket: [offer] } });
  assert.equal(p.run("quote", "lid").status, 0);
  const unsaid = p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "ship:Weerg");
  assert.deepEqual([unsaid.vat, /shippingVat/.test(unsaid.basis)], [undefined, false]);
  p.put("catalog.json", { shipping: { Weerg: 20, Craftcloud: 5 }, shippingRead: ["Craftcloud"], shippingVat: { Weerg: "included" }, offers: { bracket: [offer] } });
  assert.match(p.run("validate", "lid").stdout, /· catalog\.json: shippingVat\.Weerg says whether Weerg's shipping holds VAT, but Weerg is not in shippingRead/);
  const estimate = p.run("quote", "lid");
  assert.equal(estimate.status, 0, estimate.stdout + estimate.stderr);
  assert.equal(p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "ship:Weerg").vat, undefined);
  // Its checkout named the service, BRT (shippingVia): the quote's shipping line carries it and its basis says it. Said of
  // a shop whose figure is an estimate, nothing reads it: validate notes it, and the line names no service.
  p.put("catalog.json", { shipping: { Weerg: 20, Craftcloud: 5 }, shippingRead: ["Weerg", "Craftcloud"], shippingVia: { Weerg: " BRT ", Craftcloud: "DPD" },
    shippingBasis: { Weerg: "€17.91 at the checkout to Milan, read 2026-11-16" }, offers: { bracket: [offer] } });
  assert.equal(p.run("validate", "lid").status, 0);
  assert.equal(p.run("quote", "lid").status, 0);
  const via = p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "ship:Weerg");
  assert.deepEqual([via.via, via.basis], ["BRT", "shipping read at the shop's checkout or from its published rates (catalog.json shippingRead), by BRT (catalog.json shippingVia): €17.91 at the checkout to Milan, read 2026-11-16"]);
  // Craftcloud's figure is read too, but its cart is at its print rate, which no service changes: no service on its line.
  assert.equal(p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "ship:Craftcloud").via, undefined);
  assert.equal(p.handoff().status, 0);
  p.put("catalog.json", { shipping: { Weerg: 20, Craftcloud: 5 }, shippingRead: ["Craftcloud"], shippingVia: { Weerg: "BRT" }, offers: { bracket: [offer] } });
  assert.match(p.run("validate", "lid").stdout, /· catalog\.json: shippingVia\.Weerg names the service Weerg's parcel goes by, but Weerg is not in shippingRead/);
  assert.equal(p.run("quote", "lid").status, 0);
  assert.equal(p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "ship:Weerg").via, undefined);
  // Its checkout showed euros, converted at 1.12 (shippingUsdPerEur): the quote's shipping line carries the rate, and the
  // hand-off takes the euros back at it, not at the quote's. Said of a shop whose figure is an estimate, validate notes it.
  const shipLine = (shop: string) => p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === `ship:${shop}`);
  p.put("catalog.json", { shipping: { Weerg: 20, Craftcloud: 5 }, shippingRead: ["Weerg", "Craftcloud"], shippingUsdPerEur: { Weerg: 1.12 },
    shippingBasis: { Weerg: "€17.86 at the checkout to Milan, read 2026-11-16" }, offers: { bracket: [offer] } });
  assert.equal(p.run("quote", "lid").status, 0);
  assert.deepEqual([shipLine("Weerg").usdPerEur, shipLine("Craftcloud").usdPerEur], [1.12, undefined]);
  assert.equal(p.handoff().status, 0);
  assert.match(readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8"),
    /The shipping catalog\.json records for Weerg is €17\.86 \(\$20\.00, at the rate catalog\.json's shippingUsdPerEur records for it, 1\.12 USD a euro\)\./);
  p.put("catalog.json", { shipping: { Weerg: 20, Craftcloud: 5 }, shippingRead: ["Craftcloud"], shippingUsdPerEur: { Weerg: 1.12 }, offers: { bracket: [offer] } });
  assert.match(p.run("validate", "lid").stdout, /· catalog\.json: shippingUsdPerEur\.Weerg gives the rate Weerg's shipping was converted at, but Weerg is not in shippingRead/);
  assert.equal(p.run("quote", "lid").status, 0);
  assert.equal(shipLine("Weerg").usdPerEur, undefined);
  p.put("catalog.json", { shipping: { Weerg: 20, Craftcloud: 5 }, shippingRead: ["Weerg", "Craftcloud"],
    shippingBasis: { Weerg: "€17.91 at the checkout to Milan, read 2026-11-16", Craftcloud: "its shipping page" }, offers: { bracket: [offer] } });
  assert.equal(p.run("quote", "lid").status, 0);
  assert.equal(p.run("view", "lid").status, 0);
  assert.deepEqual([pageData(p.dir).shippingRead, pageData(p.dir).shippingAtCheckout], [["Weerg", "Craftcloud"], ["Weerg"]]);
  // The page calls a shop's figure read as the quote counts it: catalog.json gives it and lists the shop. It is the
  // shop's whichever offer is picked, so Bolts, which the order buys nothing from, keeps its read figure for a pick.
  // Planted: shippingRead lists Weerg, Craftcloud (the lid's print shop) and Bolts, but catalog.json gives only
  // Craftcloud's and Bolts' figures. The quote counts Weerg's shipping as $0 and says it has no figure.
  const planted = (shipping: Record<string, number>) =>
    p.put("catalog.json", { shipping, shippingRead: ["Weerg", "Craftcloud", "Bolts"], offers: { bracket: [offer] } });
  const page = () => { assert.equal(p.run("view", "lid").status, 0); const d = pageData(p.dir); return [d.shippingRead, d.shippingAtCheckout]; };
  planted({ Craftcloud: 5, Bolts: 9 });
  const none = p.run("quote", "lid");
  assert.equal(none.status, 1, none.stdout + none.stderr);
  assert.match(none.stdout, /✗ catalog\.json's shipping has no figure for Weerg/);
  assert.equal(pageData(p.dir).shipping.Weerg, 0);
  assert.deepEqual(page(), [["Craftcloud", "Bolts"], undefined]);
  // Craftcloud with no figure of its own: the quote counts rates.json's print shipping, an estimate, and so does the page.
  planted({ Weerg: 20, Bolts: 9 });
  const fromRates = p.run("quote", "lid");
  assert.equal(fromRates.status, 0, fromRates.stdout + fromRates.stderr);
  assert.match(fromRates.stdout, /shipping \(Craftcloud\), estimate$/m);
  assert.deepEqual(page(), [["Weerg", "Bolts"], ["Weerg"]]);
  // Weerg's parts riding in Craftcloud's parcel: no shipping of its own in this order (the page says it rides, est.).
  p.put("catalog.json", { shipping: { Weerg: 20, Craftcloud: 5 }, shippingRead: ["Weerg", "Craftcloud"], shipsWith: { Weerg: "Craftcloud" }, offers: { bracket: [offer] } });
  const rides = p.run("quote", "lid");
  assert.equal(rides.status, 0, rides.stdout + rides.stderr);
  assert.doesNotMatch(rides.stdout, /shipping \(Weerg\)/);
  assert.deepEqual(page(), [["Weerg", "Craftcloud"], ["Weerg"]]);
  assert.deepEqual(pageData(p.dir).shipsWith, { Weerg: "Craftcloud" });
  assert.match(p.run("bom", "lid").stdout, /^Shipping: .*Weerg \$0\.00 \(in the Craftcloud parcel, est\.\)/m);
  // Only Bolts, which the order buys nothing from, had its rate read: the order's shipping is all estimates.
  p.put("catalog.json", { shipping: { Weerg: 20, Bolts: 9 }, shippingRead: ["Bolts"], offers: { bracket: [offer] } });
  assert.equal(p.run("quote", "lid").status, 0);
  assert.deepEqual(page(), [["Bolts"], undefined]);
  assert.match(p.run("bom", "lid").stdout, /^Shipping: .* \(estimates: no shop's rate was read\)$/m);
  // A quote that still holds is not flagged by status either.
  const s = p.run("status", "lid");
  assert.equal(s.status, 0, s.stdout + s.stderr);
  assert.doesNotMatch(s.stdout, /held until|otherwise now/);
  // The country a partner ships from, said of Weerg's quote: nothing reads it, so validate notes it and the price stays.
  const from = (supplier: string, shipsFrom: string | Record<string, string>) => ({ ...offer, supplier, shopQuote: { ...offer.shopQuote, shipsFrom } });
  p.put("catalog.json", { shipping: { Weerg: 20, Craftcloud: 5 }, shippingRead: ["Weerg", "Craftcloud"], offers: { bracket: [from("Weerg", "Germany")] } });
  assert.match(p.run("validate", "lid").stdout, /· catalog\.json: offers\.bracket\[0\] \(Weerg Q-1\): shopQuote\.shipsFrom is read only for a shop whose partner may ship from either side of the EU's border \(Craftcloud\)/);
  assert.equal(p.run("quote", "lid").status, 0);
  assert.equal(p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "bracket").orderUsd, 100.49);
  // Said of Craftcloud's, it goes through the quote to the hand-off. The lid, at Sprue's Craftcloud rate, is in the
  // same cart and says no country, so the cart may still come from either side of the border.
  p.put("catalog.json", { shipping: { Craftcloud: 5 }, shippingRead: ["Craftcloud"], offers: { bracket: [from("Craftcloud", "Germany")] } });
  const cq = p.run("quote", "lid");
  assert.equal(cq.status, 0, cq.stdout + cq.stderr);
  assert.equal(p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "bracket").shopQuote.shipsFrom, "Germany");
  // One for each count, keyed by the count: validate notes only the count whose country is outside the EU, and the
  // quote takes the order's count's, here the larger count, which costs less.
  const [b0] = offer.priceBreaks as { qty: number; shopTotal: number; unitUsd: number }[], more = { qty: b0.qty * 2, shopTotal: b0.shopTotal * 0.9, unitUsd: (b0.unitUsd * 0.9) / 2 };
  const byCount = { ...from("Craftcloud", { [String(b0.qty)]: "Poland", [String(more.qty)]: "China" }), priceBreaks: [b0, more] };
  p.put("catalog.json", { shipping: { Craftcloud: 5 }, shippingRead: ["Craftcloud"], offers: { bracket: [byCount] } });
  const checked = p.run("validate", "lid");
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.deepEqual((checked.stdout + checked.stderr).match(/shipsFrom\S*|priceBreaks/g), [`shipsFrom["${more.qty}"]`]);
  assert.equal(p.run("quote", "lid").status, 0);
  const took = p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "bracket");
  assert.deepEqual([took.orderQty, took.shopQuote.shipsFrom], [more.qty, "China"]);
  p.put("catalog.json", { shipping: { Craftcloud: 5 }, shippingRead: ["Craftcloud"], offers: { bracket: [from("Craftcloud", "Germany")] } });
  assert.equal(p.run("quote", "lid").status, 0);
  assert.equal(p.handoff().status, 0);
  assert.match(readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8"), /^From a partner in the EU: €\d+\.\d\d to €\d+\.\d\d\. A parcel from inside the EU clears no customs\. Craftcloud sells to you from Germany \(its terms, 4\.4\), whichever partner makes them\. Its parts are not all priced from quotes saying the country the partner ships from \(catalog\.json shopQuote\.shipsFrom\)\. That partner may be on either side of the border, so Sprue counts/m);
});

test("a shop's quote past its last day still prices the part, and quote, status and handoff say it ran out", (t) => {
  const p = product(t);
  assert.equal(p.handoff().status, 0);
  const offer: Record<string, unknown> = { ...recorded(readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8"), undefined, "2020-01-31"), capturedAt: "2020-01-02" };
  p.put("catalog.json", { shipping: { Weerg: 20 }, offers: { bracket: [offer] } });
  const said = "⚑ Weerg's quote Q-1 for bracket held until 2020-01-31 (catalog.json shopQuote.expires), so the shop may price it otherwise now: ask Weerg to quote it again and record its new totals, as bracket's ORDER.md from sprue handoff says, before you order";
  const q = p.run("quote", "lid");
  assert.equal(q.status, 0, q.stdout + q.stderr);
  assert.equal(p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "bracket").orderUsd, 100.49);
  assert.ok(q.stdout.includes(said), q.stdout);
  assert.match(p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "bracket").basis, /read by a person on 2020-01-02 from \S+ and recorded in catalog\.json, holding until 2020-01-31: /);
  const r = p.handoff();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(said), r.stdout);
  const md = readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8");
  assert.match(sectionOf(md, "Read this first"), /^Weerg's quote Q-1 held until 31 January 2020, before this folder was written, so Weerg may price this part otherwise now\. Ask it to quote this file again and record the new totals, as "When you have the shop's price" says, before you order\.$/m);
  assert.match(readFileSync(join(p.order, "README.md"), "utf8"),
    /^## Quotes that ran out\n\n- Weerg's quote Q-1 for bracket held until 31 January 2020, before this folder was written\. Ask Weerg to quote it again and record the new totals, as bracket\/ORDER\.md says, before you order\.$/m);
  // The folder is still what sprue handoff writes: status keeps it, and says the quote ran out.
  const s = p.run("status", "lid");
  assert.equal(s.status, 0, s.stdout + s.stderr);
  assert.ok(s.stdout.includes(`  ${said}`), s.stdout);
  assert.ok(existsSync(join(p.order, "bracket", "ORDER.md")));
  // Accepting the quote says it too, and accepts.
  const a = p.run("accept", "lid");
  assert.equal(a.status, 0, a.stdout + a.stderr);
  assert.ok(a.stdout.includes(`  ${said}`), a.stdout);
  // A newer quote recorded in its place: status says the quote is of earlier files, not that the old one ran out.
  p.put("catalog.json", { shipping: { Weerg: 20 }, offers: { bracket: [{ ...offer, sku: "Q-2", capturedAt: "2026-11-16", shopQuote: { ...(offer.shopQuote as object), expires: "2099-12-31" } }] } });
  const stale = p.run("status", "lid");
  assert.equal(stale.status, 0, stale.stdout + stale.stderr);
  assert.match(stale.stdout, /quotes\.json was priced from an earlier catalog\.json/);
  assert.doesNotMatch(stale.stdout, /⚑ Weerg's quote/);
  // A quote whose page did not say how long it holds never runs out here; it says so in its price's words.
  p.put("catalog.json", { shipping: { Weerg: 20 }, offers: { bracket: [{ ...offer, shopQuote: { ...(offer.shopQuote as object), expires: "not stated" } }] } });
  const q2 = p.run("quote", "lid");
  assert.equal(q2.status, 0, q2.stdout + q2.stderr);
  assert.doesNotMatch(q2.stdout, /⚑ Weerg's quote/);
  assert.equal(p.handoff().status, 0);
  const md2 = readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8");
  assert.match(md2, / and recorded in catalog\.json, its page not saying how long it holds: €90\.00 for 3,/);
  assert.doesNotMatch(md2 + readFileSync(join(p.order, "README.md"), "utf8"), /held until|Quotes that ran out/);
  assert.doesNotMatch(p.run("status", "lid").stdout, /⚑ Weerg's quote/);
  // The bracket changed since the shop quoted it: the quote is of another file, to be taken out, not one that ran out.
  p.put("catalog.json", { shipping: { Weerg: 20 }, offers: { bracket: [offer] } });
  assert.ok(p.run("quote", "lid").stdout.includes(said));
  p.put("fab/bracket.stl", box([0, 0, 0], [43, 30, 12]));
  p.put("fab/build.json", exported(p.dir));
  const moved = p.run("status", "lid");
  assert.match(moved.stdout, /○ quotes\.json \(stale\)/);
  assert.match(moved.stdout, /bracket \(Bracket\) is priced from Weerg's quote Q-1 for fab\/bracket\.stl sha256 \w+, but fab\/bracket\.stl is now/);
  assert.doesNotMatch(moved.stdout, /⚑ Weerg's quote/);
  const q3 = p.run("quote", "lid");
  assert.equal(q3.status, 1, q3.stdout + q3.stderr);
  assert.match(q3.stdout, /✗ bracket \(Bracket\) is priced from Weerg's quote Q-1 for fab\/bracket\.stl/);
  assert.doesNotMatch(q3.stdout, /⚑ Weerg's quote/);
});

test("two parts quoted by one shop: the count its quote prices, a reference price, one cart of quotes and a pin with the quote's number", (t) => {
  const p = product(t, { sheet: true });
  const held = (stem: string, spec: Record<string, unknown>) =>
    ({ part: `fab/${stem}.stl`, sha256: sha(readFileSync(join(p.dir, "fab", `${stem}.stl`))), spec, currency: "USD", vat: "excluded", expires: "2099-12-31" });
  const offer = (sku: string, shopQuote: unknown, priceBreaks: unknown[], source = "snapshot") =>
    ({ supplier: "JLCCNC", sku, url: "https://jlccnc.com/cnc-quote", priceBreaks, stock: "unknown", leadDays: 7, source, capturedAt: "2026-11-16", shopQuote });
  // JLCCNC quoted the bracket for 5 only (the batch needs 3), and the plate at a price it calls a reference.
  p.put("catalog.json", { shipping: { JLCCNC: 10 }, offers: {
    bracket: [offer("J-1", held("bracket", BRACKET.spec), [{ qty: 5, shopTotal: 150, unitUsd: 30 }])],
    plate: [offer("J-2", held("plate", PLATE.spec), [{ qty: 1, shopTotal: 40, unitUsd: 40 }], "estimate")] } });
  const q = p.run("quote", "lid");
  assert.equal(q.status, 0, q.stdout + q.stderr);
  const r = p.handoff();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Sprue uploaded and ordered nothing; bracket and plate are priced from the shop's quote you got$/m);
  const bracket = readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8"), plate = readFileSync(join(p.order, "plate", "ORDER.md"), "utf8");
  // The count the quote prices is the one to order for that price, not the 3 the batch needs.
  assert.match(bracket, /^Sprue's price is for 5: JLCCNC's total for 5, the lowest total it quoted for a count that covers the 3 the batch needs\. Order 5 for that price, or 3 at whatever the shop's total for 3 is\.$/m);
  assert.match(bracket, /^\| Quantity \| 5 \(the batch needs 3\) \|$/m);
  // That count is JLCCNC's: another shop is asked for the 3 the batch needs.
  const shop = (name: string) => bracket.slice(bracket.search(new RegExp(`^### \\d\\. ${name}`, "m"))).split(/\n### /)[0];
  assert.match(shop("JLCCNC"), /and 5 pieces, the count JLCCNC's quote J-1 prices \(the batch needs 3\)\./);
  assert.match(shop("Weerg"), /Then 3 pieces\.$/m);
  assert.doesNotMatch(shop("Weerg") + shop("Xometry Europe"), /5 pieces/);
  // A shop's reference price is no estimate of Sprue's own.
  assert.match(plate, /^The shop calls this price a reference, not a firm quote: it can change after the shop's review\.$/m);
  assert.doesNotMatch(plate, /This is an estimate, not a quote\./);
  // Two quotes at one shop go in one checkout: no upload to share, no partner to pick.
  const readme = readFileSync(join(p.order, "README.md"), "utf8");
  assert.match(readme, /^- JLCCNC: bracket and plate\. Put both in one cart: add their quotes to one cart and check out once\. The shop's checkout shows whether it ships them together\. Sprue counts its \$10\.00 shipping once\.$/m);
  assert.doesNotMatch(readme + bracket + plate, /pick one partner for all/);
  assert.match(bracket, /Put both in one cart, or you pay shipping twice: add their quotes to one cart and check out once/);
  assert.match(readme, /^\| Bracket \| bracket\/ \| CNC machining \| aluminium 6061-T6 \| 5 \|/m);
  // Pinned to JLCCNC's J-1: a newer quote's number goes in the pin as well, or the pin keeps the old one.
  p.put("bom.json", { ...p.bom(), lines: p.bom().lines.map((l) => (l.id === "bracket" ? { ...l, pin: { supplier: "JLCCNC", sku: "J-1" } } : l)) });
  p.current();
  assert.equal(p.handoff().status, 0);
  assert.match(readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8"),
    /Claude records it under `offers\.bracket` in catalog\.json and sets bracket's pin `sku` in bom\.json to its number\. Or add it there yourself, and change that `sku` to the quote's number:$/m);
});

test("orders A and B bought from two shops' quotes: the ORDER.md names both quotes, each order's shop and which euros are whose", (t) => {
  const p = product(t);
  const design = p.read("design.json"), request = p.read("request.json");
  p.put("design.json", { ...design, params: { ...design.params, firstArticleUnits: 1 } });
  p.put("request.json", { ...request, units: 3 });
  p.put("bom.json", { ...p.bom(), units: 3 });
  p.current();
  const held = { part: "fab/bracket.stl", sha256: sha(readFileSync(join(p.dir, "fab", "bracket.stl"))), spec: BRACKET.spec, vat: "excluded", expires: "2099-12-31" };
  const offer = (supplier: string, sku: string, currency: "EUR" | "USD", rate: number, totals: Record<number, number>) => ({
    supplier, sku, url: "https://example.com/q", stock: "unknown", leadDays: 9, source: "snapshot", capturedAt: "2026-11-16",
    priceBreaks: Object.entries(totals).map(([n, total]) => ({ qty: Number(n), shopTotal: total, unitUsd: (total * rate) / Number(n) })),
    shopQuote: { ...held, currency, ...(currency === "EUR" ? { usdPerEur: rate } : {}) } });
  // Order A's 2 cost least at Weerg (€60 at $1.10), order B's 5 at Protolabs ($150): one order of 7 goes to Weerg.
  p.put("catalog.json", { shipping: { Weerg: 20, Protolabs: 20 }, shippingFirstArticle: { Weerg: 15, Protolabs: 15 },
    shippingBasis: { Weerg: "Weerg's checkout", Protolabs: "Protolabs's checkout" },
    offers: { bracket: [offer("Weerg", "Q-1", "EUR", 1.1, { 2: 60, 5: 200, 7: 210 }), offer("Protolabs", "P-9", "USD", 1, { 2: 100, 5: 150, 7: 250 })] } });
  const q = p.run("quote", "lid");
  assert.equal(q.status, 0, q.stdout + q.stderr);
  assert.equal(p.handoff().status, 0);
  const md = readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8");
  assert.match(md, /^Sprue has uploaded and ordered nothing\. Its price for this part is Weerg's quote Q-1 and Protolabs's quote P-9, which you got for this file\./m);
  assert.match(md, /^In two orders: order A buys 2 from Weerg for \$66\.00; order B buys 5 from Protolabs for \$150\.00\.$/m);
  assert.match(md, /^Shipping at Protolabs: \$20\.00 for order B\. Where it comes from/m);
  assert.match(md, /^Prices are in USD, from the shops' quotes\. Weerg's quote, as recorded in catalog\.json, gives its totals with VAT excluded\. Protolabs's quote, as recorded in catalog\.json, gives its totals with VAT excluded\./m);
  // Of the €194.35, only Weerg's €60.00 is a shop's own euro total: Protolabs's $150 is at the ECB's rate.
  assert.match(md, /^This part, orders A and B together: €194\.35 \(\$216\.00; as one order the quote gives \$231\.00\)\. Of it, €60\.00 is Weerg's own total in euros, its dollars at the rate recorded with its quote \(1\.1 USD a euro\), not at the ECB's rate above; the rest is its dollars at the ECB's rate\./m);
  assert.match(md, /^Sprue's price above is Weerg's quote Q-1 and Protolabs's quote P-9, as catalog\.json records them under `offers\.bracket`\./m);
  // In the shops, each order is marked where it is bought.
  assert.match(md, /^### \d\. Weerg[^\n]*\n\nThe quote buys order A here\./m);
});

/** Product "lid" quoted in two orders (design.json firstArticleUnits 1, 3 units: the bracket's 7 is 2 in order A and 5
 * in order B), with `offers` for the bracket in catalog.json and each shop's shipping `ship`. */
function inTwo(t: { after: (f: () => void) => void }, offers: (held: Record<string, unknown>) => unknown[], ship: Record<string, number>, cnc = true) {
  const p = product(t, { cnc });
  const design = p.read("design.json"), request = p.read("request.json");
  p.put("design.json", { ...design, params: { ...design.params, firstArticleUnits: 1 } });
  p.put("request.json", { ...request, units: 3 });
  p.put("bom.json", { ...p.bom(), units: 3 });
  p.current();
  const held = { part: "fab/bracket.stl", sha256: sha(readFileSync(join(p.dir, "fab", "bracket.stl"))), spec: BRACKET.spec, vat: "excluded", expires: "2099-12-31" };
  p.put("catalog.json", { shipping: ship, offers: { bracket: offers(held) } });
  return p;
}
const quoteOf = (held: Record<string, unknown>, supplier: string, sku: string, currency: "EUR" | "USD", rate: number, totals: Record<number, number>) => ({
  supplier, sku, url: "https://example.com/q", stock: "unknown", leadDays: 9, source: "snapshot", capturedAt: "2026-11-16",
  priceBreaks: Object.entries(totals).map(([n, total]) => ({ qty: Number(n), shopTotal: total, unitUsd: (total * rate) / Number(n) })),
  shopQuote: { ...held, currency, ...(currency === "EUR" ? { usdPerEur: rate } : {}) } });

test("orders A and B at counts a shop's quote prices above their needs: the counts to order are the quote's, and the README's the one order's", (t) => {
  // Weerg quoted 5 and 10. Order A's 2 and order B's 5 (7 less A's 5 is 2) are each bought as 5; one order as 10.
  const p = inTwo(t, (held) => [quoteOf(held, "Weerg", "Q-1", "EUR", 1.1, { 5: 150, 10: 250 })], { Weerg: 20 });
  assert.equal(p.run("quote", "lid").status, 0);
  assert.equal(p.handoff().status, 0);
  const md = readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8");
  assert.match(md, /^Sprue's price for the two orders is for 5 in order A and 5 in order B: for each order, Weerg's lowest total for a count that covers what it still needs\. Order those counts for those prices, or 2 and 5 at whatever the shop's totals for them are\.$/m);
  assert.match(md, /^As one order, which the quote compares the two with, Sprue's price is for 10: Weerg's total for 10, the lowest total it quoted for a count that covers the 7 the batch needs\.$/m);
  assert.match(md, /^\| Quantity \| 10 \(the batch needs 7\): 5 in order A, 5 in order B \|$/m);
  assert.match(md, /5 pieces now, for order A \(order B, 5 pieces, follows once the first units are built\): the counts Weerg's quote Q-1 prices \(the batch needs 7\)/);
  // Another shop is asked for the split's own counts.
  assert.match(md, /^### \d\. JLCCNC[\s\S]*?2 pieces now, for order A \(order B, 5 pieces, follows once the first units are built\)\./m);
  assert.match(readFileSync(join(p.order, "README.md"), "utf8"), /^\| Bracket \| bracket\/ \| CNC machining \| aluminium 6061-T6 \| 10 \| lid-bracket\.step \| \$275\.00 at Weerg \|$/m);
  // A quote for 7 alone buys it all in order A, with nothing left for order B.
  const all = inTwo(t, (held) => [quoteOf(held, "Weerg", "Q-1", "EUR", 1.1, { 7: 210 })], { Weerg: 20 });
  assert.equal(all.run("quote", "lid").status, 0);
  assert.equal(all.handoff().status, 0);
  const md7 = readFileSync(join(all.order, "bracket", "ORDER.md"), "utf8");
  assert.match(md7, /^\| Quantity \| 7 \(the batch needs 7\): 7 in order A, 0 in order B \|$/m);
  assert.match(md7, /7 pieces now, for order A, which covers order B too: the counts Weerg's quote Q-1 prices/);
  assert.match(md7, /^Sprue's price for the two orders is for 7 in order A and none in order B, as order A's covers it:/m);
});

test("orders A and B at two shops at counts above their needs: each shop is asked for its own order's count", (t) => {
  // Order A's 2 is bought as Weerg's 3 ($50), order B's other 4 as JLCCNC's 4 ($60); one order of 7 at Weerg.
  const p = inTwo(t, (held) => [quoteOf(held, "Weerg", "Q-1", "USD", 1, { 3: 50, 7: 550 }), quoteOf(held, "JLCCNC", "J-9", "USD", 1, { 4: 60, 7: 600 })], { Weerg: 20, JLCCNC: 20 });
  assert.equal(p.run("quote", "lid").status, 0);
  assert.equal(p.handoff().status, 0);
  const md = readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8");
  const shop = (name: string) => md.split(/^### \d+\. /m).find((x) => x.startsWith(`${name} (`))!;
  assert.match(shop("Weerg"), /3 pieces now, for order A \(order B, 4 pieces, is bought at JLCCNC\): the count Weerg's quote Q-1 prices \(the batch needs 7\)/);
  assert.match(shop("JLCCNC"), /4 pieces for order B, once the first units are built \(order A, 3 pieces, is bought at Weerg\): the count JLCCNC's quote J-9 prices \(the batch needs 7\)/);
  assert.doesNotMatch(shop("JLCCNC"), /3 pieces now, for order A/);
  // A shop that quoted neither is asked for the split's own counts.
  assert.match(shop("Xometry Europe"), /2 pieces now, for order A \(order B, 5 pieces, follows once the first units are built\)/);
  // At the split's own counts too: order A's 2 at Weerg, order B's 5 at JLCCNC.
  const own = inTwo(t, (held) => [quoteOf(held, "Weerg", "Q-1", "USD", 1, { 2: 50, 7: 550 }), quoteOf(held, "JLCCNC", "J-9", "USD", 1, { 5: 60, 7: 600 })], { Weerg: 20, JLCCNC: 20 });
  assert.equal(own.run("quote", "lid").status, 0);
  assert.equal(own.handoff().status, 0);
  const md2 = readFileSync(join(own.order, "bracket", "ORDER.md"), "utf8");
  const shop2 = (name: string) => md2.split(/^### \d+\. /m).find((x) => x.startsWith(`${name} (`))!;
  assert.match(shop2("Weerg"), /2 pieces now, for order A \(order B, 5 pieces, is bought at JLCCNC\): the count Weerg's quote Q-1 prices \(the batch needs 7\)/);
  assert.match(shop2("JLCCNC"), /5 pieces for order B, once the first units are built \(order A, 2 pieces, is bought at Weerg\): the count JLCCNC's quote J-9 prices \(the batch needs 7\)/);
  assert.doesNotMatch(shop2("JLCCNC"), /2 pieces now, for order A/);
  assert.match(shop2("Xometry Europe"), /2 pieces now, for order A \(order B, 5 pieces, follows once the first units are built\)/);
  // A part the one order leaves unpriced is not priced: no shop is told the other order is bought elsewhere.
  const unpriced = inTwo(t, (held) => [quoteOf(held, "Weerg", "Q-1", "USD", 1, { 3: 50 }), quoteOf(held, "JLCCNC", "J-9", "USD", 1, { 4: 60 })], { Weerg: 20, JLCCNC: 20 });
  const run = unpriced.run("quote", "lid");
  const split = unpriced.read("quotes.json");
  // Orders A and B buy it at neither shop, so the two orders and the one are of the same lines: the lid's.
  assert.deepEqual([split.unquoted, split.phases.map((x: { lines: { lineId: string }[] }) => x.lines.some((y) => y.lineId === "bracket"))], [["bracket"], [false, false]]);
  const lidOnly = (lines: { lineId: string; orderUsd: number }[]) => lines.reduce((s, x) => s + x.orderUsd, 0);
  assert.equal(Math.round(split.batchUsd * 100), Math.round(lidOnly(split.lines) * 100));
  // The two orders cost the lid's Craftcloud shipping twice, not the bracket as well.
  assert.match(run.stdout, /^ {2}two orders: \$38\.50, \$10\.25 more than one order$/m);
  assert.doesNotMatch(buildPlan(unpriced.read("request.json"), unpriced.read("design.json"), unpriced.bom(), { slug: "lid", checks: [] } as unknown as Checks, split, []),
    /^\| Bracket \|/m);
  assert.equal(unpriced.handoff().status, 0);
  const md3 = readFileSync(join(unpriced.order, "bracket", "ORDER.md"), "utf8");
  assert.match(md3, /^Nothing has been uploaded, quoted or ordered\./m);
  assert.doesNotMatch(md3, /is bought at|quote (Q-1|J-9) prices/);
  for (const name of ["Weerg", "JLCCNC"])
    assert.match(md3.split(/^### \d+\. /m).find((x) => x.startsWith(`${name} (`))!, /2 pieces now, for order A \(order B, 5 pieces, follows once the first units are built\)/);
});

test("the page's How many is the one order's count, with the two orders' counts said as such where they come to another", (t) => {
  // The one order buys Weerg's 10, orders A and B its 2 and 5.
  const p = inTwo(t, (held) => [quoteOf(held, "Weerg", "Q-1", "EUR", 1.1, { 2: 60, 5: 150, 10: 250 })], { Weerg: 20 });
  assert.equal(p.run("quote", "lid").status, 0);
  assert.equal(p.handoff().status, 0);
  const b = handoffView(p.dir, p.bom(), p.read("checks.json"))!.parts.find((x) => x.id === "bracket")!;
  assert.deepEqual([b.n, b.split], [10, { a: 2, b: 5 }]);
  assert.match(readFileSync(join(p.order, "README.md"), "utf8"), /^\| Bracket \| bracket\/ \| CNC machining \| aluminium 6061-T6 \| 10 \| lid-bracket\.step \| \$275\.00 at Weerg \|$/m);
  assert.match(readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8"), /^\| Quantity \| 7: 2 in order A, 5 in order B \|$/m);
});

test("a part the quote does not price as one order is not priced, whatever its orders A and B are priced at; a second quote of one shop is named", (t) => {
  // Weerg quoted 2 and 5, not 7: orders A and B are priced, the one order is not.
  const p = inTwo(t, (held) => [quoteOf(held, "Weerg", "Q-1", "EUR", 1.1, { 2: 60, 5: 200 })], { Weerg: 20 });
  p.run("quote", "lid");
  assert.deepEqual(p.read("quotes.json").unquoted, ["bracket"]);
  assert.equal(p.handoff().status, 0);
  const md = readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8");
  assert.match(md, /^Nothing has been uploaded, quoted or ordered\./m);
  assert.match(md, /^Sprue prices this part only from a shop's quote for this file/m);
  assert.doesNotMatch(md, /Its price for this part is|The quote buys order|Sprue's price above is/);
  // Nor do README.md and the page, in their parts or their carts in euros.
  const readme = readFileSync(join(p.order, "README.md"), "utf8");
  assert.match(readme, /^\| Bracket \| bracket\/ \| CNC machining \| aluminium 6061-T6 \| 7 \| lid-bracket\.step \| not priced \|$/m);
  assert.doesNotMatch(readme, /^\| Weerg/m);
  assert.ok(!(handoffView(p.dir, p.bom(), p.read("checks.json"))!.italy?.carts ?? []).some((c) => /bracket/.test(c.parcel)));
  // Q-1 prices the one order, Q-2 orders A and B: both are named, and what each says of VAT.
  const two = inTwo(t, (held) => [quoteOf(held, "Weerg", "Q-1", "EUR", 1.1, { 7: 300 }), quoteOf({ ...held, vat: "included" }, "Weerg", "Q-2", "EUR", 1.1, { 2: 60, 5: 150 })], { Weerg: 20 });
  assert.equal(two.run("quote", "lid").status, 0);
  assert.equal(two.handoff().status, 0);
  const md2 = readFileSync(join(two.order, "bracket", "ORDER.md"), "utf8");
  assert.match(md2, /^Sprue has uploaded and ordered nothing\. Its price for this part is Weerg's quote Q-1 and Weerg's quote Q-2, which you got for this file\./m);
  assert.match(md2, /^This part, orders A and B together: €210\.00 [^\n]*Weerg quoted it in euros, so €210\.00 is its own total, and the dollars are that total at the rate recorded with its quote \(1\.1 USD a euro\)/m);
  assert.match(md2, /Weerg's quotes, as recorded in catalog\.json: Q-1 gives its totals with VAT excluded and Q-2 gives its totals with VAT included\./);
});

test("two orders that cost the same as one say so, and two that cost less say less, on the command line and the page", (t) => {
  const p = inTwo(t, (held) => [quoteOf(held, "JLCCNC", "J-1", "USD", 1, { 2: 66.1, 5: 150.2, 7: 216.3 })], { JLCCNC: 0 });
  p.put("bom.json", { ...p.bom(), lines: [BRACKET] });
  const q = p.run("quote", "lid");
  assert.equal(q.status, 0, q.stdout + q.stderr);
  assert.match(q.stdout, /^ {2}two orders: \$216\.30, the same as one order$/m);
  // A quote whose total for 7 is dearer than for 2 and 5.
  p.put("catalog.json", { shipping: { JLCCNC: 0 }, offers: { bracket: [quoteOf({ ...p.read("catalog.json").offers.bracket[0].shopQuote }, "JLCCNC", "J-1", "USD", 1, { 2: 60, 5: 150, 7: 250 })] } });
  const less = p.run("quote", "lid");
  assert.match(less.stdout, /^ {2}two orders: \$210\.00, \$40\.00 less than one order$/m);
  // build-plan.md and the page say the same of the same quote.
  const quotes = p.read("quotes.json"), both = quotes.phases.reduce((t: number, x: { batchUsd: number }) => t + x.batchUsd, 0);
  assert.match(buildPlan(p.read("request.json"), p.read("design.json"), p.bom(), { slug: "lid", checks: [] } as unknown as Checks, quotes, []),
    /Two orders cost \$210\.00, \$40\.00 less than one: a shop's quote prices the count one order needs dearer than the two orders' counts\./);
  assert.equal(vsOne(both, quotes.batchUsd), "$40.00 less than one");
  assert.equal(vsOne(216.29999999999998, 216.3), "the same as one");
});

test("a cart of a part at a rate and a part from the shop's quote: one upload and one quote in one checkout, and the rate keeps its region", (t) => {
  const p = product(t, { cnc: false });
  const LID12 = { ...LID, spec: { volumeCm3: 1, material: "PA12" } };
  const HOOK = { id: "hook", name: "Hook", role: "hook", process: "print", qtyPerUnit: 1, spec: { volumeCm3: 1, material: "stainless steel 316L" }, file: "fab/hook.stl" };
  p.put("bom.json", { ...p.bom(), lines: [LID12, HOOK] });
  p.put("cad/hook.py", "# the hook\n");
  p.put("fab/hook.stl", box([0, 0, 0], [20, 10, 5]));
  p.put("fab/hook.step", STEP);
  p.current();
  const held = { part: "fab/hook.stl", sha256: sha(readFileSync(join(p.dir, "fab", "hook.stl"))), spec: HOOK.spec, currency: "USD", vat: "excluded", expires: "2099-12-31" };
  p.put("catalog.json", { shipping: { JLC3DP: 8 }, offers: { hook: [{ supplier: "JLC3DP", sku: "M-1", url: "https://jlc3dp.com/q", stock: "unknown", leadDays: 7,
    source: "snapshot", capturedAt: "2026-11-16", priceBreaks: [{ qty: 1, shopTotal: 30, unitUsd: 30 }], shopQuote: held }] } });
  const q = p.run("quote", "lid");
  assert.equal(q.status, 0, q.stdout + q.stderr);
  assert.deepEqual(p.read("quotes.json").lines.filter((x: { lineId: string }) => !x.lineId.startsWith("ship:")).map((x: { lineId: string; supplier: string }) => [x.lineId, x.supplier]),
    [["lid", "JLC3DP"], ["hook", "JLC3DP"]]);
  assert.equal(p.handoff().status, 0);
  const readme = readFileSync(join(p.order, "README.md"), "utf8"), lid = readFileSync(join(p.order, "lid", "ORDER.md"), "utf8");
  assert.match(readme, /^- JLC3DP: lid and hook\. Put both in one cart: upload lid's file, add hook's quote to the same cart, and check out once\. The shop's checkout shows whether it ships them together\./m);
  assert.match(lid, /Put both in one cart, or you pay shipping twice: upload lid's file, add hook's quote to the same cart, and check out once\./);
  assert.doesNotMatch(readme + lid, /add their quotes to one cart/);
  // lid is at Sprue's rate for request.json's region, hook at the shop's quote: the euro sections say which is which.
  const hook = readFileSync(join(p.order, "hook", "ORDER.md"), "utf8");
  for (const text of [lid, hook, readme])
    assert.match(text, /A line at Sprue's rate is its price for request\.json's region \(US\); a shop's quote is the shop's own price, for the file and the count you asked it for, and its checkout says what an order to Italy adds\./);
  assert.doesNotMatch(lid + hook + readme, /These are Sprue's prices, for request\.json's region \(US\), landed in Italy/);
  // Its US tax still comes off the rate's line, and the cart's figure says so.
  // The cart lands by JLC3DP's rule, the rate's line and the quote's alike.
  assert.match(readme, /^\| JLC3DP \| lid and hook \| €[\d.]+ without the US tax \| None: it ships from outside the EU \| €[\d.]+ to €[\d.]+ \|$/m);
  // At Craftcloud each partner ships on its own: the file goes to the partner of the quote.
  p.put("bom.json", { ...p.bom(), lines: [LID, HOOK] });
  p.current();
  p.put("catalog.json", { shipping: { Craftcloud: 10.25 }, offers: { hook: [{ supplier: "Craftcloud", sku: "C-1", url: "https://craftcloud3d.com/q", stock: "unknown", leadDays: 7,
    source: "snapshot", capturedAt: "2026-11-16", priceBreaks: [{ qty: 1, shopTotal: 30, unitUsd: 30 }], shopQuote: held }] } });
  assert.equal(p.run("quote", "lid").status, 0);
  assert.deepEqual(p.read("quotes.json").lines.filter((x: { lineId: string }) => !x.lineId.startsWith("ship:")).map((x: { supplier: string }) => x.supplier), ["Craftcloud", "Craftcloud"]);
  assert.equal(p.handoff().status, 0);
  assert.match(readFileSync(join(p.order, "README.md"), "utf8"),
    /^- Craftcloud: lid and hook\. Put both in one cart: upload lid's file and pick the partner of hook's quote for it, add hook's quote to the same cart, and check out once\./m);
  // Two quotes may be from two partners, which Sprue does not record.
  const HOOK2 = { ...HOOK, id: "hook2", name: "Hook 2", file: "fab/hook2.stl" };
  p.put("bom.json", { ...p.bom(), lines: [LID, HOOK, HOOK2] });
  p.put("cad/hook2.py", "# the second hook\n");
  p.put("fab/hook2.stl", box([0, 0, 0], [20, 10, 5]));
  p.put("fab/hook2.step", STEP);
  p.current();
  const held2 = { ...held, part: "fab/hook2.stl", sha256: sha(readFileSync(join(p.dir, "fab", "hook2.stl"))) };
  p.put("catalog.json", { shipping: { Craftcloud: 10.25 }, offers: { hook: p.read("catalog.json").offers.hook, hook2: [{ ...p.read("catalog.json").offers.hook[0], sku: "C-2", shopQuote: held2 }] } });
  assert.equal(p.run("quote", "lid").status, 0);
  assert.equal(p.handoff().status, 0);
  const two = readFileSync(join(p.order, "README.md"), "utf8");
  assert.match(two, /^- Craftcloud: lid, hook and hook2\. Put them all in one cart: upload lid's file and pick the partner of one of hook's quote and hook2's quote for it \(Sprue does not record which partner a quote is from: quotes from two partners ship as two parcels\), add hook's quote and hook2's quote to the same cart/m);
  assert.doesNotMatch(two + readFileSync(join(p.order, "lid", "ORDER.md"), "utf8"), /pick the partner of hook's quote and hook2's quote/);
});

test("a quoted part whose shop rides in another's parcel (shipsWith) says so, in its price and its cart", (t) => {
  const p = product(t);
  p.put("bom.json", { ...p.bom(), lines: [{ ...LID, spec: { volumeCm3: 1, material: "PA12" } }, BRACKET] });
  p.current();
  const held = { part: "fab/bracket.stl", sha256: sha(readFileSync(join(p.dir, "fab", "bracket.stl"))), spec: BRACKET.spec, vat: "excluded", expires: "2099-12-31" };
  p.put("catalog.json", { shipping: { JLC3DP: 8, JLCCNC: 15 }, shipsWith: { JLCCNC: "JLC3DP" }, offers: { bracket: [quoteOf(held, "JLCCNC", "J-1", "USD", 1, { 3: 90 })] } });
  const q = p.run("quote", "lid");
  assert.equal(q.status, 0, q.stdout + q.stderr);
  const quotes = p.read("quotes.json");
  assert.equal(quotes.lines.find((x: { lineId: string }) => x.lineId === "ship:JLCCNC"), undefined);
  assert.equal(quotes.lines.find((x: { lineId: string }) => x.lineId === "bracket").shipsWith, "JLC3DP");
  assert.equal(p.handoff().status, 0);
  const md = readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8");
  assert.match(md, /; rides in the JLC3DP order's parcel, counted as no shipping of its own \(catalog\.json shipsWith, an estimate\)\./);
  assert.match(md, /The quote counts no shipping for JLCCNC: it rides in the JLC3DP order's parcel \(catalog\.json shipsWith, an estimate\), so order it in the same checkout as the JLC3DP order\. Ordered on its own, JLCCNC gives its shipping at checkout\./);
  assert.match(md, /Its parts go in the JLC3DP order's parcel, not one of their own, so its import charges are that parcel's: the JLC3DP cart, where Sprue lands one, counts them toward the €150 and the items\./);
  // The lid's JLC3DP parcel holds the bracket: its value and items count it ($90 at the ECB's rate).
  const lid = readFileSync(join(p.order, "lid", "ORDER.md"), "utf8"), readme = readFileSync(join(p.order, "README.md"), "utf8");
  assert.match(lid, /The parcel also holds bracket, bought from JLCCNC in the same checkout \(catalog\.json shipsWith\), worth €80\.61\./);
  assert.match(lid, /The parcel is worth €81\.51 \(the goods, without shipping\), up to €150[^\n]*for 2 items/);
  assert.match(readme, /^\| JLC3DP \| lid, with bracket riding along \| [^|]+ \| None: it ships from outside the EU \| €[\d.]+ to €[\d.]+ \|$/m);
  assert.match(readme, /^\| JLCCNC \| bracket \| €80\.61, before shipping \| In the JLC3DP parcel \| In the JLC3DP parcel \|$/m);
  assert.match(readme, /A cart in another order's parcel \(catalog\.json shipsWith\) is not landed on its own/);
  // A dearer bracket puts that parcel over €150.
  p.put("catalog.json", { ...p.read("catalog.json"), offers: { bracket: [quoteOf(held, "JLCCNC", "J-1", "USD", 1, { 3: 300 })] } });
  assert.equal(p.run("quote", "lid").status, 0);
  assert.equal(p.handoff().status, 0);
  assert.match(readFileSync(join(p.order, "lid", "ORDER.md"), "utf8"), /worth €269\.60 \(the goods, without shipping\), over €150/);
  assert.match(readFileSync(join(p.order, "README.md"), "utf8"), /^\| JLC3DP \| lid, with bracket riding along \| [^|]+ \| None: it ships from outside the EU \| Over €150: no figure \|$/m);
  // The page names the parcel a shop rides in where the quote does.
  assert.equal(p.run("view", "lid").status, 0);
  assert.deepEqual((p.read("explorer.json") as Explorer).shipsWith, { JLCCNC: "JLC3DP" });
  // The other way round: the lid's print rides in JLCCNC's parcel, and its JLC3DP cart is not landed on its own.
  p.put("catalog.json", { ...p.read("catalog.json"), shipsWith: { JLC3DP: "JLCCNC" } });
  assert.equal(p.run("quote", "lid").status, 0);
  assert.equal(p.read("quotes.json").lines.find((x: { lineId: string }) => x.lineId === "lid").shipsWith, "JLCCNC");
  assert.equal(p.handoff().status, 0);
  const lid2 = readFileSync(join(p.order, "lid", "ORDER.md"), "utf8"), readme2 = readFileSync(join(p.order, "README.md"), "utf8");
  assert.doesNotMatch(lid2, /The parcel is worth|the parcel is worth|before any shipping/);
  assert.match(lid2, /Its parts go in the JLCCNC order's parcel, not one of their own/);
  assert.match(readme2, /^\| JLC3DP \| lid \| [^|]+ \| In the JLCCNC parcel \| In the JLCCNC parcel \|$/m);
  assert.match(readme2, /^\| JLCCNC \| bracket, with lid riding along \|/m);
  // The notes on the figures are of the carts landed on their own.
  assert.doesNotMatch(readme2, /Where a figure says before shipping/);
  // JLCCNC's cart lands by its rule from outside the EU: the lid riding in it counts toward its €150 and items, and
  // the €269.60 bracket puts it over €150, so it gets no figure.
  const bracket2 = readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8");
  assert.match(bracket2, /The parcel also holds lid, bought from JLC3DP in the same checkout \(catalog\.json shipsWith\), worth €[\d.]+\. They count toward the €150 and the items below\.\n/);
  assert.match(bracket2, /From JLCCNC, outside the EU: the parcel is worth €[\d.]+ \(the goods, without shipping or VAT\), over €150/);
  assert.match(readme2, /^\| JLCCNC \| bracket, with lid riding along \| [^|]+ \| None: it ships from outside the EU \| Over €150: no figure \|$/m);
  assert.match(readme2, /A line riding along is in the same parcel/);
  // With no shipping of its own in catalog.json, JLC3DP's print is not said to ride, as riding saves none (rates.json's
  // is a $0 placeholder): not on the page either, which lands it on its own as the hand-off does.
  p.put("catalog.json", { ...p.read("catalog.json"), shipping: { JLCCNC: 15 } });
  assert.equal(p.run("quote", "lid").status, 0);
  assert.equal(p.read("quotes.json").lines.find((x: { lineId: string }) => x.lineId === "lid").shipsWith, undefined);
  assert.equal(p.run("view", "lid").status, 0);
  assert.equal((p.read("explorer.json") as Explorer).shipsWith, undefined);
});

test("a part the one order can't price is bought in neither order A nor B, so it rides in no cart; Craftcloud riding keeps its own price's shipping", (t) => {
  const p = inTwo(t, (held) => [quoteOf(held, "JLCCNC", "J-1", "USD", 1, { 2: 60, 5: 150 })], { JLC3DP: 8, JLCCNC: 15 });
  p.put("bom.json", { ...p.bom(), lines: [{ ...LID, spec: { volumeCm3: 1, material: "PA12" } }, BRACKET] });
  p.current();
  p.put("catalog.json", { ...p.read("catalog.json"), shipsWith: { JLCCNC: "JLC3DP" } });
  p.run("quote", "lid");
  const quotes = p.read("quotes.json");
  assert.deepEqual(quotes.unquoted, ["bracket"]);
  // JLCCNC quoted 2 and 5, not 7: neither order buys it, as the one order can't.
  assert.ok(!quotes.phases.some((x: { lines: { lineId: string }[] }) => x.lines.some((y) => y.lineId === "bracket")));
  assert.equal(p.handoff().status, 0);
  const readme = readFileSync(join(p.order, "README.md"), "utf8");
  assert.doesNotMatch(readme, /riding along/);
  assert.match(readme, /^\| JLC3DP, order A \| lid \| /m);
  assert.doesNotMatch(readFileSync(join(p.order, "lid", "ORDER.md"), "utf8"), /The parcel also holds bracket/);
  // A Craftcloud print riding in JLC3DP's parcel: Craftcloud's own price holds regular shipping, as its rule says.
  const c = product(t, { cnc: false });
  const CAP = { id: "cap", name: "Cap", role: "cap", process: "print", qtyPerUnit: 1, spec: { volumeCm3: 1, material: "PETG" }, file: "fab/cap.stl" };
  c.put("bom.json", { ...c.bom(), lines: [{ ...LID, spec: { volumeCm3: 1, material: "PA12" } }, CAP] });
  c.put("cad/cap.py", "# the cap\n");
  c.put("fab/cap.stl", box([0, 0, 0], [10, 10, 10]));
  c.put("fab/cap.step", STEP);
  c.current();
  c.put("catalog.json", { shipping: { JLC3DP: 8 }, shipsWith: { Craftcloud: "JLC3DP" }, offers: {} });
  assert.equal(c.run("quote", "lid").status, 0);
  assert.equal(c.read("quotes.json").lines.find((x: { lineId: string }) => x.lineId === "cap").shipsWith, "JLC3DP");
  assert.equal(c.handoff().status, 0);
  const cap = readFileSync(join(c.order, "cap", "ORDER.md"), "utf8");
  assert.match(cap, /it rides in the JLC3DP order's parcel \(catalog\.json shipsWith, an estimate\), so order it in the same checkout as the JLC3DP order\. Ordered on its own, Craftcloud's own price holds regular shipping\./);
  assert.doesNotMatch(cap, /Craftcloud gives its shipping at checkout|before any shipping/);
});

test("a part bought at a shop only in order A or B is in that shop's cart, from its quote there", (t) => {
  const p = product(t, { cnc: false });
  const LID12 = { ...LID, spec: { volumeCm3: 1, material: "PA12" } };
  const HOOK = { id: "hook", name: "Hook", role: "hook", process: "print", qtyPerUnit: 1, spec: { volumeCm3: 1, material: "stainless steel 316L" }, file: "fab/hook.stl" };
  const design = p.read("design.json"), request = p.read("request.json");
  p.put("design.json", { ...design, params: { ...design.params, firstArticleUnits: 1 } });
  p.put("request.json", { ...request, units: 3 });
  p.put("bom.json", { ...p.bom(), units: 3, lines: [LID12, HOOK] });
  p.put("cad/hook.py", "# the hook\n");
  p.put("fab/hook.stl", box([0, 0, 0], [20, 10, 5]));
  p.put("fab/hook.step", STEP);
  p.current();
  const held = { part: "fab/hook.stl", sha256: sha(readFileSync(join(p.dir, "fab", "hook.stl"))), spec: HOOK.spec, vat: "excluded", expires: "2099-12-31" };
  // As one order the hook's 3 cost least at Xometry Europe ($45 and its $30 shipping against $100); order A's 1 at
  // JLC3DP ($25), whose shipping the lid pays already.
  p.put("catalog.json", { shipping: { JLC3DP: 8, "Xometry Europe": 30 },
    offers: { hook: [quoteOf(held, "Xometry Europe", "X-1", "USD", 1, { 1: 20, 2: 40, 3: 45 }), quoteOf(held, "JLC3DP", "M-1", "USD", 1, { 1: 25, 3: 100 })] } });
  const q = p.run("quote", "lid");
  assert.equal(q.status, 0, q.stdout + q.stderr);
  const quotes = p.read("quotes.json"), hookIn = (lines: { lineId: string; supplier: string; shopQuote?: unknown }[]) => lines.find((x) => x.lineId === "hook")!;
  assert.equal(hookIn(quotes.lines).supplier, "Xometry Europe");
  assert.equal(hookIn(quotes.phases[0].lines).supplier, "JLC3DP");
  assert.ok(hookIn(quotes.phases[0].lines).shopQuote);
  assert.equal(p.handoff().status, 0);
  const md = readFileSync(join(p.order, "hook", "ORDER.md"), "utf8");
  assert.match(md, /^Shipping at JLC3DP: [^\n]*lid \(Lid\) shares it\. Put both in one cart, or you pay shipping twice: upload lid's file, add hook's quote to the same cart, and check out once\./m);
  assert.doesNotMatch(md, /in the same upload as this part's file/);
});

test("a shop's quote is held to the part's STL: a changed part stops the gates, sprue quote and sprue handoff; the same part exported again does not", (t) => {
  const p = product(t);
  assert.equal(p.handoff().status, 0);
  p.put("catalog.json", { shipping: { Weerg: 20 }, offers: { bracket: [recorded(readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8"))] } });
  assert.equal(p.run("quote", "lid").status, 0);
  // The same part exported again: a new STEP (it holds the time), the same STL. Nothing is stopped.
  p.put("fab/bracket.step", STEP.replace("HEADER;", "HEADER;\nFILE_NAME('Open CASCADE Shape Model','2026-11-16T09:00:00');"));
  p.put("fab/build.json", exported(p.dir));
  assert.deepEqual(pricingProblems(p.dir, p.bom()), []);
  assert.equal(p.run("quote", "lid").status, 0);
  // Planted: the part changed (2 mm taller), exported by sprue cad: the quote is of another file.
  p.put("fab/bracket.stl", box([0, 0, 0], [42, 30, 14]));
  p.put("fab/build.json", exported(p.dir));
  const held = /bracket \(Bracket\) is priced from Weerg's quote Q-1 for fab\/bracket\.stl sha256 [0-9a-f]{12}, but fab\/bracket\.stl is now sha256 [0-9a-f]{12}: a shop's price for another file is not this part's price\. Take that quote out of catalog\.json's offers\.bracket \(keep your copy\), run sprue all lid and sprue handoff lid, and ask the shop again for the file its new ORDER\.md gives/;
  const q = p.run("quote", "lid");
  assert.equal(q.status, 1, q.stdout + q.stderr);
  assert.match(q.stdout, new RegExp(`^ {2}✗ ${held.source}`, "m"));
  assert.ok(pricingProblems(p.dir, p.bom()).some((x) => held.test(x)));
  const accept = p.run("accept", "lid");
  assert.equal(accept.status, 1);
  assert.match(accept.stderr, held);
  assert.match(p.run("status", "lid").stdout, held);
  const h = p.handoff();
  assert.equal(h.status, 1, h.stdout + h.stderr);
  assert.match(h.stderr, held);
  assert.ok(!existsSync(p.order), "the folder of the earlier part is taken away");
  // Planted: the STL taken away, so the hold has nothing to read while the STEP is there.
  rmSync(join(p.dir, "fab", "bracket.stl"));
  assert.ok(pricingProblems(p.dir, p.bom()).includes("bracket (Bracket) is priced from Weerg's quote Q-1, which is held to fab/bracket.stl, and fab/bracket.step is there without it: run sprue cad"));
  // sprue pick of a bought line says why its requote stops, as sprue quote does.
  const [bom0, cat0] = [p.bom(), p.read("catalog.json")];
  p.put("bom.json", { ...bom0, lines: [...bom0.lines, { id: "scr", name: "Screw", role: "fastener", process: "buy", qtyPerUnit: 4, mpn: "M3X8", spec: {} }] });
  p.put("catalog.json", { ...cat0, shipping: { ...cat0.shipping, Bolts: 5 }, offers: { ...cat0.offers, scr: [{ supplier: "Bolts", sku: "B-1", mpn: "M3X8",
    url: "https://example.com/b-1", priceBreaks: [{ qty: 1, unitUsd: 0.1 }], stock: 100, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }] } });
  const pick = p.run("pick", "lid", "scr", "Bolts");
  assert.equal(pick.status, 1, pick.stdout + pick.stderr);
  assert.match(pick.stdout, /^ {2}✗ bracket \(Bracket\) is priced from Weerg's quote Q-1, which is held to fab\/bracket\.stl, and fab\/bracket\.step is there without it: run sprue cad$/m);
  p.put("bom.json", bom0);
  p.put("catalog.json", cat0);
  assert.equal(p.run("quote", "lid").status, 1);
  // At an open source stage, sprue status names the command that puts it right: sprue cad, not sprue quote.
  const st = p.read("state.json");
  p.put("state.json", { ...st, stages: { ...st.stages, source: { status: "drafting", at: "2026-11-07T00:00:00.000Z" } } });
  assert.match(p.run("status", "lid").stdout, /^next: sprue cad lid \(bracket \(Bracket\) is priced from Weerg's quote Q-1, which is held to fab\/bracket\.stl/m);
  // With no fab/ at all (CI, the site's build), the hold says nothing, as every hold on part files; bom.json's spec
  // still holds the quote with no fab/.
  rmSync(join(p.dir, "fab"), { recursive: true });
  assert.ok(!pricingProblems(p.dir, p.bom()).some((x) => /is priced from Weerg's quote/.test(x)));
  const b = p.bom();
  b.lines[1].spec = { ...b.lines[1].spec, material: "aluminium 7075-T6" };
  p.put("bom.json", b);
  assert.equal(p.run("quote", "lid").status, 1);
  assert.deepEqual(p.read("quotes.json").unquoted, ["bracket"]);
  assert.ok(pricingProblems(p.dir, p.bom()).some((x) => x.includes('Weerg Q-1 was quoted for bom.json\'s spec as it was (material "aluminium 6061-T6", now "aluminium 7075-T6")')));
});

test("a part written ./fab/<part>.step is priced from the quote its ORDER.md asks for; a path only the disk resolves is refused", (t) => {
  const p = product(t);
  const b = p.bom();
  b.lines[1].file = "./fab/bracket.step";
  p.put("bom.json", b);
  p.current();
  const h = p.handoff();
  assert.equal(h.status, 0, h.stdout + h.stderr);
  p.put("catalog.json", { shipping: { Weerg: 20 }, offers: { bracket: [recorded(readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8"))] } });
  const q = p.run("quote", "lid");
  assert.equal(q.status, 0, q.stdout + q.stderr);
  assert.equal(p.read("quotes.json").lines.find((l: { lineId: string }) => l.lineId === "bracket").supplier, "Weerg");
  // Planted: the same file by its absolute path, which only the disk takes to fab/: no quote can be held to it.
  b.lines[1].file = join(p.dir, "fab", "bracket.step");
  p.put("bom.json", b);
  p.current();
  const r = p.handoff();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /bracket: \/\S+\/fab\/bracket\.step reaches fab\/bracket only through the disk, so no shop's quote can be held to it: write it as fab\/bracket\.step in bom\.json/);
});

test("a part pinned to a shop: its ORDER.md asks that shop alone and says the pin keeps its quote", (t) => {
  const p = product(t);
  const b = p.bom();
  b.lines[1].pin = { supplier: "Weerg" };
  p.put("bom.json", b);
  p.current();
  const h = p.handoff();
  assert.equal(h.status, 0, h.stdout + h.stderr);
  const md0 = readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8");
  assert.match(md0, / bom\.json pins bracket to Weerg, so only its quotes price it: another shop's counts only once the pin is out of bom\.json\./);
  assert.match(md0, /"supplier": "<Weerg, spelt so>"/);
  p.put("catalog.json", { shipping: { Weerg: 20 }, offers: { bracket: [recorded(md0)] } });
  b.lines[1].pin = { supplier: "Weerg", sku: "Q-1" };
  p.put("bom.json", b);
  p.current();
  const r = p.handoff();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const md = readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8");
  assert.match(md, /^Sprue's price above is Weerg's quote Q-1, as catalog\.json records it under `offers\.bracket`\. A newer quote goes in its place the same way\. bom\.json pins bracket to Weerg Q-1, so only that quote prices it: a newer one needs the pin's `sku` changed to its number, and another shop's counts only once the pin is out of bom\.json\.$/m);
  assert.doesNotMatch(md, /the quote takes whichever/);
});

test("package says what to fix before sprue handoff can take a made part, and drops order sheets its own check run made stale", (t) => {
  // The lid from a downloaded STL, not an export of cad/: every gate passes it, but sprue handoff takes only exports.
  const p = product(t, { cnc: false });
  const b = p.bom();
  b.lines[0].file = "parts/lid.stl";
  p.put("bom.json", b);
  p.put("parts/lid.stl", readFileSync(join(p.dir, "fab/lid.stl")));
  p.current();
  assert.equal(p.run("check", "lid").status, 0);
  assert.equal(p.run("plan", "lid").status, 0);
  const pkg = p.run("package", "lid");
  assert.equal(pkg.status, 0, pkg.stdout + pkg.stderr);
  assert.match(pkg.stdout, /^to order the 1 made part\(s\) by hand, sprue handoff lid writes an ORDER\.md for each, but can't yet: lid: parts\/lid\.stl is not an export of cad\//m);
  assert.equal(p.handoff().status, 1);
  // Two made lines sprue handoff can't take: the first is said, and how many more stand after it.
  p.put("parts/cap.stl", readFileSync(join(p.dir, "fab/lid.stl")));
  p.put("bom.json", { ...b, lines: [...b.lines, { ...LID, id: "cap", name: "Cap", file: "parts/cap.stl" }] });
  p.current();
  assert.equal(p.run("check", "lid").status, 0);
  assert.equal(p.run("plan", "lid").status, 0);
  const two = p.run("package", "lid");
  assert.equal(two.status, 0, two.stdout + two.stderr);
  assert.match(two.stdout, /^to order the 2 made part\(s\) by hand, sprue handoff lid writes an ORDER\.md for each, but can't yet: lid: parts\/lid\.stl is not an export of cad\/.* \(and 1 more\)$/m);
  // The order sheets of the checks before: package's gate runs the checks again, and a new flag makes them stale.
  const q = product(t, { cnc: false });
  assert.equal(q.run("check", "lid").status, 0);
  assert.equal(q.run("plan", "lid").status, 0);
  assert.equal(q.handoff().status, 0);
  q.put("rules.ts", readFileSync(join(q.dir, "rules.ts"), "utf8").replace(/\];\n$/, `,\n  { id: "print-overhang", title: "Overhang", needs: [], run: () => ({ status: "flag", detail: "a 60 degree overhang" }) }];\n`));
  const again = q.run("package", "lid");
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.match(again.stdout, /^removed products\/lid\/fab\/order\/: [^\n]+\. Run sprue handoff lid to write it again$/m);
  assert.match(again.stdout, /^to order the 1 made part\(s\) by hand: sprue handoff lid writes an ORDER\.md for each in fab\/order\//m);
  assert.ok(!existsSync(q.order));
});

test("the date it was written, not today's, is what it is checked against", (t) => {
  const p = product(t);
  assert.equal(p.handoff().status, 0);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-11-07T12:00:00Z") });
  assert.equal(new Date().getFullYear(), 2027);
  assert.equal(handoffStaleness(p.dir), undefined);
  t.mock.timers.reset();
  assert.equal(relative(p.dir, p.order), join("fab", "order"));
});

test("a shop's quote that runs out after the folder was written leaves it current: ORDER.md and the README say what held on its day", (t) => {
  const p = product(t);
  assert.equal(p.handoff().status, 0);
  const offer = recorded(readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8"), undefined, "2098-12-31");
  p.put("catalog.json", { shipping: { Weerg: 20 }, offers: { bracket: [offer] } });
  assert.equal(p.run("quote", "lid").status, 0);
  assert.equal(p.handoff().status, 0);
  const files = () => ["bracket/ORDER.md", "README.md"].map((f) => readFileSync(join(p.order, f), "utf8"));
  for (const f of files()) assert.doesNotMatch(f, /held until|Quotes that ran out/);
  // A day after the quote's last: the folder is what sprue handoff wrote on its day, so it is still current.
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2099-06-01T12:00:00Z") });
  assert.equal(handoffStaleness(p.dir), undefined);
  t.mock.timers.reset();
  // Written on that day, both would say so.
  const later = renderHandoff(handoffInput(p.dir, "2099-06-01"));
  assert.match(sectionOf(later.get("bracket/ORDER.md")!.bytes.toString(), "Read this first"), /^Weerg's quote Q-1 held until 31 December 2098, before this folder was written,/m);
  assert.match(sectionOf(later.get("README.md")!.bytes.toString(), "Quotes that ran out"), /^- Weerg's quote Q-1 for bracket held until 31 December 2098, before this folder was written\./m);
});

test("a quote only order B buys from that ran out is said by quote, handoff, status, ORDER.md and the README", (t) => {
  // Order A and the one order at Weerg's Q-1, which holds; order B's 5 at JLCCNC's J-9, which ran out.
  const lapsed = (held: Record<string, unknown>) => {
    const o = quoteOf(held, "JLCCNC", "J-9", "USD", 1, { 2: 100, 5: 150, 7: 250 });
    return { ...o, capturedAt: "2020-01-02", shopQuote: { ...o.shopQuote, expires: "2020-01-31" } };
  };
  const p = inTwo(t, (held) => [quoteOf(held, "Weerg", "Q-1", "EUR", 1.1, { 2: 60, 5: 200, 7: 210 }), lapsed(held)], { Weerg: 20, JLCCNC: 20 });
  const q = p.run("quote", "lid");
  assert.equal(q.status, 0, q.stdout + q.stderr);
  const quotes = p.read("quotes.json");
  const at = (lines: { lineId: string; supplier: string }[]) => lines.find((l) => l.lineId === "bracket")?.supplier;
  assert.deepEqual([at(quotes.lines), ...quotes.phases.map((ph: { lines: { lineId: string; supplier: string }[] }) => at(ph.lines))], ["Weerg", "Weerg", "JLCCNC"]);
  const said = "⚑ JLCCNC's quote J-9 for bracket held until 2020-01-31 (catalog.json shopQuote.expires)";
  assert.ok(q.stdout.includes(said), q.stdout);
  assert.doesNotMatch(q.stdout, /⚑ Weerg's quote/);
  const r = p.handoff();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(said), r.stdout);
  assert.ok(p.run("status", "lid").stdout.includes(said));
  const md = readFileSync(join(p.order, "bracket", "ORDER.md"), "utf8");
  assert.match(sectionOf(md, "Read this first"), /^JLCCNC's quote J-9 held until 31 January 2020, before this folder was written, so JLCCNC may price this part otherwise now\./m);
  assert.doesNotMatch(md, /Weerg's quote Q-1 held until/);
  const readme = sectionOf(readFileSync(join(p.order, "README.md"), "utf8"), "Quotes that ran out");
  assert.equal(readme.trim(), "- JLCCNC's quote J-9 for bracket held until 31 January 2020, before this folder was written. Ask JLCCNC to quote it again and record the new totals, as bracket/ORDER.md says, before you order.");
  // Its recordQuote steps ask for each order's checkout shipping, and say where order A's goes.
  assert.match(md, /the shipping its checkout shows for order A's 2 and for all 7 and the address it is for/);
  assert.match(md, /\("€17\.91 for 7 and €12\.00 for 2 at the checkout to Milan, read 2026-11-16"\)/);
  assert.match(md, /Order A ships on its own: put the shipping its checkout shows for order A's 2 under `shippingFirstArticle` too, in dollars the same way\./);
});

test("sprue view puts in explorer.json what sprue handoff writes, cell for cell as README.md has it, but never the folder", (t) => {
  const p = product(t);
  // A name and a region with markdown's own characters: README.md escapes them, the page shows them as they are. And a
  // second print, so the two share Craftcloud's cart.
  const b = p.bom();
  b.lines[0].name = "Lid | top `v2` <b>x</b> \\ [a](b)";
  b.lines.push({ ...LID, id: "cap", name: "Cap", spec: { volumeCm3: 2, material: "PETG" }, file: "fab/cap.stl" });
  p.put("bom.json", b);
  const region = "US <CA>|x";
  assert.notEqual(md(region), region);
  p.put("request.json", { ...p.read("request.json"), region });
  p.put("cad/cap.py", "# the cap\n");
  p.put("fab/cap.stl", box([0, 0, 0], [10, 10, 20]));
  p.put("fab/cap.step", STEP);
  p.put("previews/cap.svg", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="50"/></svg>\n`);
  p.current();
  assert.equal(p.run("check", "lid").status, 0);
  let r = p.run("view", "lid");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const ex = p.read("explorer.json") as Explorer;
  const ho = ex.handoff!;
  assert.deepEqual(ho.problems, []);
  assert.deepEqual(ho.parts.map((x) => [x.id, x.name, x.madeBy, x.material, x.n, x.upload, x.price, x.priced]), [
    ["lid", "Lid | top `v2` <b>x</b> \\ [a](b)", "3D print", "PETG", 1, "lid-lid.stl", "$6.00 at Craftcloud, an estimate", true],
    ["bracket", "Bracket", "CNC machining", "aluminium 6061-T6", 3, "lid-bracket.step", "not priced", false],
    ["cap", "Cap", "3D print", "PETG", 1, "lid-cap.stl", "$6.00 at Craftcloud, an estimate", true],
  ]);
  // explorer.json is tracked for the examples, and fab/ is not: whether the folder is there is the page's to say.
  assert.equal("handoffFolder" in ex, false);
  assert.deepEqual(pageData(p.dir).handoffFolder, { state: "none" });
  assert.deepEqual(pageData(p.dir).handoff, ho);
  // Written, README.md's rows and lines are the same, md()'d; and sprue handoff writes the page again: no sprue view.
  assert.equal(p.handoff().status, 0);
  const written = p.read("fab/order/order.json").written;
  assert.deepEqual(pageData(p.dir).handoffFolder, { state: "current", written });
  const readme = readFileSync(join(p.order, "README.md"), "utf8");
  assert.ok(readme.includes(`| ${md(ho.parts[0].name)} | lid/ | 3D print | PETG | 1 | lid-lid.stl | $6.00 at Craftcloud, an estimate |\n`), readme);
  const together = readme.slice(readme.indexOf("## Order together\n\n") + 19).split("\n\n")[0].split("\n").map((l) => l.replace(/^- /, ""));
  assert.deepEqual(ho.together, together);
  assert.match(ho.together[0], /^Craftcloud: lid and cap\. Put both in one cart/);
  const cart = ho.italy!.carts[0];
  assert.equal(cart.parcel, "lid and cap");
  assert.ok(readme.includes(`\n| ${[cart.cart, cart.parcel, cart.figure, cart.eu, cart.outside].join(" | ")} |\n`), readme);
  // The notes: the region as it is on the page, escaped in README.md.
  assert.ok(ho.italy!.notes.some((n) => n.includes(`(${region})`)), ho.italy!.notes.join(" "));
  assert.ok(readme.includes(`\n${ho.italy!.notes.join(" ").replace(`(${region})`, `(${md(region)})`)}\n`), readme);
  const fx = loadFx();
  assert.deepEqual([ho.italy!.usdPerEur, ho.italy!.date, ho.italy!.read], [fx.usdPerEur, fx.date, fx.read]);
  // The page written without explorer.json's data (sprue view --page, as the site's build does): the same hand-off.
  r = p.run("view", "lid", "--page");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(pageData(p.dir).handoff, ho);
  assert.deepEqual(pageData(p.dir).handoffFolder, { state: "current", written });
  // Changed by hand: the page says why it is out of date, and leaves it for sprue status to remove, which writes the
  // page again.
  writeFileSync(join(p.order, "lid", "ORDER.md"), "# mine\n");
  assert.equal(p.run("view", "lid").status, 0);
  assert.deepEqual(pageData(p.dir).handoffFolder, { state: "stale", why: "lid/ORDER.md was changed by hand since sprue handoff wrote it" });
  assert.ok(existsSync(join(p.order, "lid", "ORDER.md")));
  assert.match(p.run("status", "lid").stdout, /^removed products\/lid\/fab\/order\//m);
  assert.deepEqual(pageData(p.dir).handoffFolder, { state: "none" });
  // A refusal takes the folder away, and the page says why, with no sprue view.
  assert.equal(p.handoff().status, 0);
  p.put("design.json", { ...p.read("design.json"), params: { ok: 0, fit: 1 } });
  assert.equal(p.handoff().status, 1);
  assert.ok(!existsSync(p.order));
  assert.deepEqual(pageData(p.dir).handoffFolder, { state: "none" });
  assert.match(pageData(p.dir).handoff!.problems[0], /^check lid-ok fails: ok is 0/);
});

test("with the quote split into orders A and B, each part says how many each buys, as the quote does", (t) => {
  const p = product(t, { cnc: false });
  p.put("bom.json", { ...p.bom(), units: 3 });
  p.put("design.json", { ...p.read("design.json"), params: { ok: 1, fit: 1, firstArticleUnits: 1 } });
  p.current();
  assert.equal(p.run("check", "lid").status, 0);
  assert.equal(p.run("view", "lid").status, 0);
  const q = p.read("quotes.json") as { phases: { name: string; lines: { lineId: string; orderQty: number }[] }[] };
  const of = (name: string) => q.phases.find((ph) => ph.name === name)!.lines.find((l) => l.lineId === "lid")!.orderQty;
  const part = (p.read("explorer.json") as Explorer).handoff!.parts[0];
  assert.deepEqual([part.n, part.split], [3, { a: of("A"), b: of("B") }]);
  assert.deepEqual(part.split, { a: 1, b: 2 });
});

test("explorer.json says why sprue handoff would write nothing, and has no hand-off without a made part or a quote", (t) => {
  const p = product(t);
  // No checks.json yet: sprue handoff runs the checks itself, the view can't, so it says so.
  assert.ok(!existsSync(join(p.dir, "checks.json")));
  let r = p.run("view", "lid");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual((p.read("explorer.json") as Explorer).handoff!.problems,
    ["there is no checks.json, so Sprue can't tell whether the checks pass: run sprue check lid"]);
  // sprue check writes the page again: now with the parts.
  assert.equal(p.run("check", "lid").status, 0);
  assert.deepEqual(pageData(p.dir).handoff!.parts.map((x) => x.id), ["lid", "bracket"]);
  // A check that fails, as checks.json has it.
  p.put("design.json", { ...p.read("design.json"), params: { ok: 0, fit: 1 } });
  assert.equal(p.run("check", "lid").status, 1);
  assert.match(pageData(p.dir).handoff!.problems[0], /^check lid-ok fails: ok is 0/);
  assert.equal(p.run("view", "lid").status, 0);
  const ho = (p.read("explorer.json") as Explorer).handoff!;
  assert.match(ho.problems[0], /^check lid-ok fails: ok is 0/);
  assert.deepEqual([ho.parts, ho.together, ho.italy], [[], [], undefined]);
  // A bom.json line Sprue can't read is said, as sprue handoff says it, and never stops the page.
  p.put("design.json", { ...p.read("design.json"), params: { ok: 1, fit: 1 } });
  assert.equal(p.run("check", "lid").status, 0);
  const good = p.bom();
  for (const [change, says] of [
    [(l: BomLine) => { (l as { file: unknown }).file = 5; }, "bom.json: lid: file must be a path in the product, as text, not 5"],
    [(l: BomLine) => { (l as { spec: unknown }).spec = null; }, "bom.json: lid: spec must be an object of the line's figures ({} for none), not null"],
  ] as const) {
    const bad = structuredClone(good);
    change(bad.lines[0]);
    p.put("bom.json", bad);
    r = p.run("view", "lid");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual((p.read("explorer.json") as Explorer).handoff!.problems, [says]);
    assert.deepEqual(pageData(p.dir).handoff!.problems, [says]);
    assert.match(p.handoff().stderr, new RegExp(`✗ ${says.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  }
  p.put("bom.json", good);
  // A product of bought parts only has nothing to hand off.
  const q = product(t, { cnc: false });
  q.put("bom.json", { ...q.bom(), lines: [{ id: "scr", name: "Screw", role: "fastener", process: "buy", qtyPerUnit: 4, spec: {} }] });
  q.current();
  assert.equal(q.run("view", "lid").status, 0);
  assert.equal("handoff" in q.read("explorer.json"), false);
  assert.equal("handoffFolder" in pageData(q.dir), false);
  // Before the quote, the page has no hand-off either: Source hasn't started.
  rmSync(join(p.dir, "quotes.json"));
  assert.equal(p.run("view", "lid").status, 0);
  assert.equal("handoff" in pageData(p.dir), false);
});

test("the site's build, with no fab/, keeps explorer.json's hand-off on the page; anywhere else the page says what this machine finds", (t) => {
  const p = product(t);
  assert.equal(p.run("check", "lid").status, 0);
  assert.equal(p.run("view", "lid").status, 0);
  const recorded = (p.read("explorer.json") as Explorer).handoff!;
  assert.equal(recorded.parts.length, 2);
  rmSync(join(p.dir, "fab"), { recursive: true });
  // As copy-figures writes the examples' pages: the hand-off the run recorded, not "run sprue cad", and no folder.
  const site = (...args: string[]) => spawnSync(SPRUE, args, { cwd: p.tmp, encoding: "utf8", env: { ...process.env, SPRUE_RECORDED_HANDOFF: "1" } });
  for (const args of [["view", "lid", "--page"], ["figure", "lid", "--draft"]]) {
    const r = site(...args);
    if (args[0] === "figure") continue; // lid has no figure.mjs: copy-figures falls back to view --page
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(pageData(p.dir).handoff, recorded);
    assert.equal("handoffFolder" in pageData(p.dir), false);
  }
  assert.deepEqual(p.read("explorer.json").handoff, recorded);
  // Without it, the same page says why sprue handoff would refuse here, and follows the files: a quote of 3 lids.
  let r = p.run("view", "lid", "--page");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const here = pageData(p.dir).handoff!;
  assert.deepEqual(here.parts, []);
  assert.ok(here.problems.some((x) => /^lid: fab\/lid\.stl/.test(x)), here.problems.join("\n"));
  assert.deepEqual(pageData(p.dir).handoffFolder, { state: "none" });
  // sprue handoff refuses, and the page it writes again says why, not what the run recorded.
  r = p.handoff();
  assert.equal(r.status, 1);
  assert.deepEqual(pageData(p.dir).handoff!.parts, []);
  // sprue view writes explorer.json from this machine's files too.
  assert.equal(p.run("view", "lid").status, 0);
  assert.deepEqual((p.read("explorer.json") as Explorer).handoff, pageData(p.dir).handoff);
});

test("a bought line's file sprue handoff refuses on makes the folder out of date, so the page and sprue status agree", (t) => {
  const p = product(t, { cnc: false });
  const b = p.bom();
  b.lines.push({ id: "knob", name: "Knob", role: "knob", process: "buy", qtyPerUnit: 1, spec: {}, file: "fab/knob.stl" });
  p.put("bom.json", b);
  p.put("cad/knob.py", "# the knob\n");
  p.put("fab/knob.stl", box([0, 0, 0], [5, 5, 5]));
  p.put("fab/knob.step", STEP);
  p.current();
  assert.equal(p.run("check", "lid").status, 0);
  assert.equal(p.handoff().status, 0, p.handoff().stderr);
  p.put("fab/knob.stl", box([0, 0, 0], [6, 6, 6]));
  assert.equal(p.run("view", "lid").status, 0);
  const page = pageData(p.dir);
  assert.match(page.handoff!.problems[0], /^knob: fab\/knob\.stl/);
  assert.equal(page.handoffFolder?.state, "stale");
  assert.match(p.run("status", "lid").stdout, /^removed products\/lid\/fab\/order\/: knob: fab\/knob\.stl/m);
  assert.deepEqual(pageData(p.dir).handoffFolder, { state: "none" });
});

test("handoffView never throws: a file it can't read is its problem", (t) => {
  const p = product(t);
  assert.equal(p.run("check", "lid").status, 0);
  p.put("request.json", "{");
  const v = handoffView(p.dir, p.bom(), p.read("checks.json"))!;
  assert.deepEqual([v.parts, v.together, v.italy], [[], [], undefined]);
  assert.match(v.problems[0], /^request\.json doesn't parse/);
  // No made line: no hand-off at all, even with a bom.json line Sprue can't read.
  assert.equal(handoffView(p.dir, { ...p.bom(), lines: [{ ...BRACKET, process: "buy", file: 5 as unknown as string }] }, p.read("checks.json")), undefined);
});
