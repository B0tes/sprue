// Tests of the seeded faults (`sprue faults`): a fault's edits go in exactly as written or not at all, a problem the
// clean copy also has (its numbers and the copy's folder aside) catches nothing, a problem must name what the fault broke, the clean copy's
// problems are false alarms unless the list knows them, and the score reads faults.json only while it is of the
// product and the gates there are now. The last test runs the real steps on a small product of bought parts. Run with
//   node --test skills/sprue/pipeline/faults.test.ts

import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { after, test } from "node:test";
import { applyEdits, collect, copyProduct, falseAlarms, faults, judge, names, readFaultList, shape, steps, type Said } from "./faults.ts";
import { errorText, linkInProduct, outsideProduct } from "./io.ts";
import { exportRecord, faultsAudit, faultsInputs, productFiles, productFolders, productLinks, systemInputs } from "./stages/score.ts";
import type { FaultList, FaultsReport, Problem } from "./types.ts";

const tmp = mkdtempSync(join(tmpdir(), "sprue-faults-test-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
/** A folder of files, each given as path to text (an object is written as JSON). */
function folder(files: Record<string, unknown>): string {
  const dir = join(tmp, `p${n++}`);
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), typeof body === "string" ? body : JSON.stringify(body, null, 2));
  }
  return dir;
}
const json = (dir: string, f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
const BIN = join(import.meta.dirname, "..", "bin", "sprue");
/** A product's links (productLinks), as an object: name to where it leads. */
const linksOf = (dir: string) => Object.fromEntries(productLinks(dir));

test("a problem's shape is its text with the numbers taken out, not the digits of a name", () => {
  assert.equal(shape("bot is 0.15 mm from scr1 beside where they touch, at (-24.0, -43.5, -4.3)"), "bot is # mm from scr1 beside where they touch, at (#, #, #)");
  assert.equal(shape("K1 is wired to GP7 (U1 pin 10), 28% open"), "K1 is wired to GP7 (U1 pin #), #% open");
  assert.equal(shape("U1.14 and sw9 at 3.5"), "U1.14 and sw9 at #");
});

test("a problem names a word only as a whole word, in any case", () => {
  assert.ok(names("mx-plate: Cutout 13.5 mm (14.0)", "cutout"));
  assert.ok(names("Missing: cable", "cable"));
  assert.ok(!names("K10 is wired to GP2", "K1"));
  assert.ok(!names("fault-sw1 moved", "sw1"));
  assert.ok(!names("sw1-cap", "sw1"));
  assert.ok(names("a.b is off", "a.b"));
  assert.ok(!names("axb is off", "a.b"), "a dot in the word is a dot, not any character");
});

test("edits: set and delete by path, replace once; anything that does not apply throws", () => {
  const dir = folder({
    "design.json": { params: { caseWallMm: 2.4 } },
    "bom.json": { lines: [{ id: "sw", qtyPerUnit: 9 }, { id: "cable", qtyPerUnit: 1 }] },
    "catalog.json": { offers: { ctrl: [], sw: [] } },
    "cad/top.py": "a = 1\nb = 2\nb = 2\n",
  });
  applyEdits(dir, [
    { file: "design.json", set: { "params.caseWallMm": 0.8 } },
    { file: "bom.json", set: { "lines[id=sw].qtyPerUnit": 8 }, delete: ["lines[id=cable]"] },
    { file: "catalog.json", delete: ["offers.ctrl"] },
    { file: "cad/top.py", replace: [{ from: "a = 1", to: "a = $& 2" }] },
  ]);
  assert.equal(json(dir, "design.json").params.caseWallMm, 0.8);
  assert.deepEqual(json(dir, "bom.json").lines, [{ id: "sw", qtyPerUnit: 8 }]);
  assert.deepEqual(Object.keys(json(dir, "catalog.json").offers), ["sw"]);
  assert.equal(readFileSync(join(dir, "cad/top.py"), "utf8"), "a = $& 2\nb = 2\nb = 2\n", "the replacement is taken as written");
  const fails = (edit: Parameters<typeof applyEdits>[1][number], msg: RegExp) => assert.throws(() => applyEdits(dir, [edit]), msg);
  fails({ file: "design.json", set: { "params.caseWalMm": 1 } }, /there is no caseWalMm/);
  // A name every object has is no more there than any other: catalog.json has offers for no line named so.
  fails({ file: "catalog.json", set: { "offers.constructor": [] } }, /offers\.constructor: there is no constructor/);
  fails({ file: "catalog.json", delete: ["offers.toString"] }, /offers\.toString: there is no toString/);
  fails({ file: "bom.json", set: { "lines[id=sock].qtyPerUnit": 1 } }, /lines has none with id sock/);
  fails({ file: "design.json", set: { "params[id=x].y": 1 } }, /params is not a list/);
  fails({ file: "cad/top.py", replace: [{ from: "b = 2", to: "b = 3" }] }, /is there 2 times, not once/);
  fails({ file: "cad/top.py", replace: [{ from: "c = 3", to: "" }] }, /is there 0 times, not once/);
  fails({ file: "cad/top.py", set: { a: 1 } }, /set and delete are for JSON files/);
  fails({ file: "cad/none.py", replace: [{ from: "a", to: "b" }] }, /cad\/none.py is not in the product/);
  // An edit that would put no fault in: a misspelt key, a `to` left out, a value already there.
  fails({ file: "bom.json", sett: { "lines[id=sw].qtyPerUnit": 7 } } as never, /sett: an edit takes only file, set, delete, replace, copy, after and optional/);
  fails({ file: "cad/top.py", replace: [{ from: "a = $& 2", too: "x" }] } as never, /replace must be a list of \{ from, to \}/);
  fails({ file: "design.json" }, /needs set, delete, replace or copy/);
  fails({ file: "design.json", set: { "params.caseWallMm": 0.8 } }, /design.json: the edit changes nothing/);
  fails({ file: "cad/top.py", replace: [{ from: "a = $& 2", to: "a = $& 2" }] }, /the edit changes nothing/);
  // A file the product may not have is skipped when optional, but a fault whose every edit was skipped put nothing in;
  // a replace sees the file as written, before a set rewrites it.
  applyEdits(dir, [{ file: "offers.digikey.json", delete: ["offers.ctrl"], optional: true }, { file: "catalog.json", delete: ["offers.sw"] }]);
  assert.deepEqual(json(dir, "catalog.json").offers, {});
  fails({ file: "offers.digikey.json", delete: ["offers.ctrl"], optional: true }, /offers.digikey.json: not in the product, and every edit is optional, so nothing was put in/);
  applyEdits(dir, []);
  writeFileSync(join(dir, "design.json"), '{ "params": { "caseWallMm": 0.8, "plateCutoutMm": 14.0 } }');
  applyEdits(dir, [{ file: "design.json", replace: [{ from: '"plateCutoutMm": 14.0', to: '"plateCutoutMm": 13.5' }], set: { "params.caseWallMm": 1 } }]);
  assert.deepEqual(json(dir, "design.json").params, { caseWallMm: 1, plateCutoutMm: 13.5 });
});

test("edits: copy puts another file's bytes in, and after waits for the step that writes a file", () => {
  const dir = folder({ "design.json": { params: { a: 1 } }, "cad/top.py": "top\n", "cad/bottom.py": "bottom\n" });
  mkdirSync(join(dir, "fab"));
  const top = Buffer.from([0, 1, 2, 255]), bottom = Buffer.from([0, 1, 2, 254]);
  writeFileSync(join(dir, "fab", "top.stl"), top);
  writeFileSync(join(dir, "fab", "bottom.stl"), bottom);
  const swap = { file: "fab/top.stl", copy: "fab/bottom.stl", after: "cad" as const };
  // Before the steps, an edit made after one is left for then; after cad, it goes in, byte for byte.
  applyEdits(dir, [swap]);
  assert.ok(readFileSync(join(dir, "fab", "top.stl")).equals(top));
  applyEdits(dir, [swap, { file: "design.json", set: { "params.a": 2 } }], "cad");
  assert.ok(readFileSync(join(dir, "fab", "top.stl")).equals(bottom), "the base's bytes, not a text copy of them");
  assert.equal(json(dir, "design.json").params.a, 1, "an edit with no after went in before the steps");
  const fails = (edit: unknown, msg: RegExp, step?: "cad") => assert.throws(() => applyEdits(dir, [edit as never], step), msg);
  fails(swap, /fab\/top\.stl: the edit changes nothing \(fab\/bottom\.stl has the same bytes\)/, "cad");
  fails({ file: "fab/top.stl", copy: "fab/none.stl", after: "cad" }, /fab\/none\.stl, to copy over it, is not in the product after sprue cad/, "cad");
  fails({ file: "fab/none.stl", copy: "fab/top.stl", after: "cad" }, /fab\/none\.stl is not in the product after sprue cad/, "cad");
  // What the run writes is undone by it, so an edit of it, or a copy from it, says after; and after names a step a gate
  // runs after.
  fails({ file: "fab/top.stl", copy: "cad/top.py" }, /fab\/top\.stl is what the run writes, so an edit before it would be undone: give after/);
  fails({ file: "checks.json", set: { a: 1 } }, /^Error: checks\.json: checks\.json is what sprue all, the last step, writes, so no gate would see an edit of it: edit what sprue all reads instead \(design\.json, bom\.json, catalog\.json\)$/);
  fails({ file: "./quotes.json", set: { a: 1 }, after: "validate" }, /quotes\.json is what sprue all, the last step, writes, so no gate would see an edit of it/);
  fails({ file: "design.json", copy: "score.json", after: "cad" }, /score\.json is what sprue all, the last step, writes, so it is not there to copy before any gate runs/);
  fails({ file: "fab/top.stl", set: { a: 1 } }, /give after \(the last step that writes it: cad for a part's export, verify for a board's files\)/);
  fails({ file: "firmware/fil.json", set: { a: 1 } }, /firmware\/fil\.json is what the run writes/);
  fails({ file: "cad/top.py", copy: "fab/bottom.stl" }, /fab\/bottom\.stl is what the run writes, so it is not there to copy before it/);
  fails({ ...swap, after: "all" }, /after must be one of the steps the gates run after: cad, verify, validate/);
  fails({ ...swap, after: "build" }, /after must be one of/);
  // A copy goes alone, from another file of the product, and nothing leaves the product.
  fails({ ...swap, replace: [{ from: "a", to: "b" }] }, /copy replaces the whole file, so it goes alone/);
  fails({ ...swap, copy: "./fab/top.stl" }, /copy names the file itself/);
  fails({ ...swap, copy: "" }, /copy must be the path of a file in the product/);
  fails({ ...swap, copy: "../other/fab/top.stl" }, /\.\.\/other\/fab\/top\.stl is not a path in the product/);
  fails({ file: "/etc/hosts", replace: [{ from: "a", to: "b" }] }, /\/etc\/hosts is not a path in the product/);
  fails({ file: "cad/../../x.py", replace: [{ from: "a", to: "b" }] }, /is not a path in the product/);
  // A product file may be edited after a step too (an edit after the export, which then reads as stale).
  applyEdits(dir, [{ file: "cad/top.py", replace: [{ from: "top", to: "top, edited" }], after: "cad" }], "cad");
  assert.equal(readFileSync(join(dir, "cad", "top.py"), "utf8"), "top, edited\n");
  // A fault is put in when any of its turns makes an edit: an optional edit skipped before the steps is no refusal
  // while an edit after a step is still to come, nor an optional one skipped after cad once one went in before.
  const optional = { file: "offers.digikey.json", delete: ["offers.ctrl"], optional: true };
  const late = { file: "fab/top.stl", copy: "fab/bottom.stl", after: "cad" as const };
  writeFileSync(join(dir, "fab", "top.stl"), top);
  assert.deepEqual(applyEdits(dir, [optional, late]), []);
  assert.deepEqual(applyEdits(dir, [optional, late], "cad", 0), ["fab/top.stl"]);
  const before = [{ file: "design.json", set: { "params.a": 3 } }, { ...optional, after: "cad" as const }];
  assert.deepEqual(applyEdits(dir, before), ["design.json"]);
  assert.deepEqual(applyEdits(dir, before, "cad", 1), []);
  // Only the fault's last turn says nothing was put in, and only when no turn made an edit.
  const none = [optional, { ...optional, file: "offers.mouser.json", after: "verify" as const }];
  assert.deepEqual(applyEdits(dir, none), []);
  assert.deepEqual(applyEdits(dir, none, "cad", 0), []);
  assert.throws(() => applyEdits(dir, none, "verify", 0), /offers\.digikey\.json, offers\.mouser\.json: not in the product, and every edit is optional, so nothing was put in/);
});

test("steps: an edit goes in after its step, and a step that writes an edited file again stops the fault as not put in", async () => {
  const root = folder({}), dir = join(root, "products", "kit");
  const product = () => {
    rmSync(join(root, "products"), { recursive: true, force: true });
    for (const [f, body] of Object.entries({ "bom.json": '{ "lines": [{ "id": "cord", "qtyPerUnit": 1 }] }\n', "cad/pcb.mjs": "// the board\n",
      "pcb/kit-F_Cu.gtl": "front\n", "pcb/kit-B_Cu.gbl": "back\n", "firmware/code.py": "# `sprue pcb kit` wrote it\n" })) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), body);
    }
  };
  // A stand-in for each step: it says what bom.json's cord quantity was when it ran, and the board's steps (cad and
  // verify, as sprue pcb does) write the board's files and its firmware again.
  const runner = (seen: string[]) => async (_: string, step: string): Promise<Said> => {
    seen.push(`${step}: ${json(dir, "bom.json").lines[0].qtyPerUnit}`);
    if (step === "cad" || step === "verify") {
      writeFileSync(join(dir, "pcb", "kit-F_Cu.gtl"), "front\n");
      writeFileSync(join(dir, "firmware", "code.py"), "# `sprue pcb kit` wrote it\n");
    }
    return { step, code: 0, out: "", err: "" };
  };
  product();
  let seen: string[] = [];
  const qty = { file: "bom.json", set: { "lines[id=cord].qtyPerUnit": "two" }, after: "validate" as const };
  assert.deepEqual(await steps(root, "kit", [qty], [], runner(seen)), { said: ["cad", "verify", "validate", "all"].map((step) => ({ step, code: 0, out: "", err: "" })) });
  assert.deepEqual(seen, ["cad: 1", "verify: 1", "validate: 1", "all: two"], "validate saw the BOM before the edit, all after it");
  // The board's Gerber swapped after cad is built again by verify: the fault never reached a gate.
  product();
  seen = [];
  const swap = { file: "pcb/kit-F_Cu.gtl", copy: "pcb/kit-B_Cu.gbl", after: "cad" as const };
  const undone = await steps(root, "kit", [swap], [], runner(seen));
  assert.equal(undone.error, "the fault was undone by sprue verify, which wrote pcb/kit-F_Cu.gtl again: make it after verify, or edit what verify reads");
  assert.deepEqual(undone.said.map((x) => x.step), ["cad", "verify"]);
  product();
  assert.equal((await steps(root, "kit", [{ ...swap, after: "verify" }], [], runner([]))).error, undefined, "made after verify, it stays");
  assert.equal(readFileSync(join(dir, "pcb", "kit-F_Cu.gtl"), "utf8"), "back\n");
  // An edit before the steps of a file sprue pcb writes again, firmware/code.py, is undone by cad.
  product();
  const keys = { file: "firmware/code.py", replace: [{ from: "wrote it", to: "wrote it\nKEYS = []" }] };
  const wrote = applyEdits(dir, [keys]);
  assert.equal((await steps(root, "kit", [keys], wrote, runner([]))).error, "the fault was undone by sprue cad, which wrote firmware/code.py again: make it after cad, or edit what cad reads");
  // A step that writes an edited file again two steps after the edit undoes it too, not only the step right after;
  // and one that removes it, or the last step, which no edit can come after, says so.
  product();
  const late = (does: (f: string) => void) => async (_: string, step: string): Promise<Said> => {
    if (step === "all") does(join(dir, "bom.json"));
    return { step, code: 0, out: "", err: "" };
  };
  const rewrite = late((f) => writeFileSync(f, '{ "lines": [{ "id": "cord", "qtyPerUnit": 1 }] }\n'));
  assert.equal((await steps(root, "kit", [{ ...qty, after: "cad" }], [], rewrite)).error,
    "the fault was undone by sprue all, which wrote bom.json again: no edit can come after sprue all, so edit what it reads");
  product();
  assert.equal((await steps(root, "kit", [{ ...qty, after: "cad" }], [], late((f) => rmSync(f)))).error,
    "the fault was undone by sprue all, which removed bom.json: no edit can come after sprue all, so edit what it reads");
  // A turn that wrote, then a later turn whose optional edit is skipped: the fault went in, in either order of turns.
  product();
  const cord = { file: "bom.json", set: { "lines[id=cord].qtyPerUnit": 2 } };
  const optionalCad = { file: "offers.digikey.json", delete: ["offers.cord"], optional: true, after: "cad" as const };
  const early = [cord, optionalCad];
  assert.equal((await steps(root, "kit", early, applyEdits(dir, early), runner([]))).error, undefined);
  product();
  const middle = [{ ...cord, after: "cad" as const }, { ...optionalCad, after: "validate" as const }];
  assert.equal((await steps(root, "kit", middle, applyEdits(dir, middle), runner([]))).error, undefined);
  // A fault whose every edit, in every turn, was optional and skipped was never put in.
  product();
  const optional = { file: "offers.digikey.json", delete: ["offers.cord"], optional: true };
  const none = [optional, { ...optional, after: "cad" as const }];
  assert.equal((await steps(root, "kit", none, applyEdits(dir, none), runner([]))).error,
    "the fault could not be put in after sprue cad: offers.digikey.json: not in the product, and every edit is optional, so nothing was put in");
  product();
  assert.equal((await steps(root, "kit", [optional, qty], applyEdits(dir, [optional, qty]), runner([]))).error, undefined);
});

test("an edit before the steps of a file sprue cad writes again is refused, not judged", async () => {
  const root = join(tmp, "undone"), dir = join(root, "products", "kit");
  const files: Record<string, string> = {
    "design.json": JSON.stringify({ params: { x: 1 } }),
    "bom.json": JSON.stringify({ slug: "kit", units: 1, lines: [] }),
    "notes.txt": "clean\n",
    // A part whose build writes notes.txt again, as sprue pcb writes firmware/code.py again.
    "cad/part.py": "import os\nhere = os.path.dirname(os.path.abspath(__file__))\nopen(os.path.join(here, '..', 'notes.txt'), 'w').write('clean\\n')\n",
    "reference/faults.json": JSON.stringify({ slug: "kit", faults: [{ id: "note", area: "mechanical", fault: "notes edited before the steps",
      edit: [{ file: "notes.txt", replace: [{ from: "clean", to: "broken" }] }], expect: ["notes"] }] }),
  };
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
  const cwd = process.cwd(), log = console.log;
  process.chdir(root);
  console.log = () => {};
  try {
    await faults("kit", { jobs: 1 });
  } finally {
    console.log = log;
    process.chdir(cwd);
  }
  const c = (json(dir, "faults.json") as FaultsReport).cases[0];
  assert.equal(c.ran, false);
  assert.equal(c.error, "the fault was undone by sprue cad, which wrote notes.txt again: make it after cad, or edit what cad reads");
});

test("the fault list is held to its shape before anything runs", () => {
  const fault = { id: "a", area: "bom", fault: "x", edit: [{ file: "bom.json", delete: ["lines[id=x]"] }], expect: ["x"] };
  const list = (faults: unknown[], known?: unknown) => folder({ "reference/faults.json": { slug: "x", faults, ...(known ? { known } : {}) } });
  assert.deepEqual(readFaultList(list([fault])).known, []);
  assert.throws(() => readFaultList(folder({ "design.json": "{}" })), /reference\/faults.json: there is none/);
  assert.throws(() => readFaultList(list([])), /faults is empty/);
  assert.throws(() => readFaultList(list([fault, fault])), /a: the id is taken/);
  assert.throws(() => readFaultList(list([{ ...fault, id: "clean" }])), /clean: the id is taken/);
  assert.throws(() => readFaultList(list([{ ...fault, id: "A b" }])), /lower-case letters/);
  assert.throws(() => readFaultList(list([{ ...fault, area: "firmware" }])), /area must be mechanical, pcb, bom or figure/);
  assert.equal(readFaultList(list([{ ...fault, area: "figure" }])).faults[0].area, "figure");
  assert.throws(() => readFaultList(list([{ ...fault, expect: [] }])), /expect must be a list/);
  assert.throws(() => readFaultList(list([{ ...fault, expect: "x" }])), /expect must be a list/, "a string is not a list, though it has a length");
  assert.throws(() => readFaultList(list([{ ...fault, edit: [] }])), /edit must be a list of edits/);
  assert.throws(() => readFaultList(list([{ ...fault, edit: [{ file: "bom.json", sets: { a: 1 } }] }])), /a: edit 1: sets: an edit takes only/);
  assert.throws(() => readFaultList(list([fault], { problem: "x", why: "y" })), /known must be a list/);
  assert.throws(() => readFaultList(list([fault], [{ problem: "x" }])), /needs problem and why/);
});

test("a copy holds the product's own files, not what a run wrote", () => {
  const dir = folder({
    "design.json": "{}", "cad/top.py": "", "cad/__pycache__/top.pyc": "", "cad/.top.py.swp": "", "reference/faults.json": "{}",
    "firmware/code.py": "", "firmware/fil.json": "", "fab/top.stl": "", "pcb/x.zip": "", "score.json": "", "system.json": "",
    "faults.json": "", "state.json": "", "view.html": "",
  });
  assert.deepEqual(productFiles(dir), ["cad/top.py", "design.json", "firmware/code.py", "reference/faults.json"]);
  // A link to the product's own pcb/ (a board line written board/x.zip) stays a link, to the copy's own pcb/.
  symlinkSync("pcb", join(dir, "board"));
  // A name like any other, though an object's would drop it.
  symlinkSync("design.json", join(dir, "__proto__"));
  assert.deepEqual([productFiles(dir).length, linksOf(dir)], [4, { board: "pcb", ["__proto__"]: "design.json" }]);
  const to = join(tmp, `copy${n++}`);
  copyProduct(dir, to);
  assert.deepEqual(productFiles(to), productFiles(dir));
  assert.ok(lstatSync(join(to, "board")).isSymbolicLink() && readlinkSync(join(to, "board")) === "pcb");
  assert.equal(readlinkSync(join(to, "__proto__")), "design.json");
  // Each link is an input by where it leads: pointed elsewhere it changes, written another way to the same place not.
  assert.deepEqual([faultsInputs(dir).board, faultsInputs(dir)["__proto__"]], ["-> pcb", "-> design.json"]);
  rmSync(join(dir, "board"));
  symlinkSync("firmware", join(dir, "board"));
  assert.equal(faultsInputs(dir).board, "-> firmware");
  rmSync(join(dir, "board"));
  symlinkSync(join(dir, "pcb"), join(dir, "board"));
  assert.equal(faultsInputs(dir).board, "-> pcb");
  assert.ok(!existsSync(join(to, "fab")) && !existsSync(join(to, "score.json")));
  // The firmware sprue pcb wrote is made again in each copy, so it is no input of the result; a user's own is.
  writeFileSync(join(dir, "firmware/code.py"), "# The x's firmware. `sprue pcb x` wrote it from the routed board.\n");
  assert.equal(faultsInputs(dir)["firmware/code.py"], undefined);
  writeFileSync(join(dir, "firmware/code.py"), "# mine\n");
  assert.ok(faultsInputs(dir)["firmware/code.py"]);
});

test("a copy holds design.json without its words for people and design.md empty, as faults.json's inputs hash them", () => {
  const design = {
    slug: "t", params: { wallMm: 2 }, costNotes: ["Duty: about $4", "K1 GP10 at JLC"], keyMap: { K1: "GP10" },
    assembly: ["Wire K1 GP10"], estimates: ["K1 GP10 is a guess"],
  };
  const dir = folder({ "design.json": design, "design.md": "# T\n", "cad/top.py": "a = 1\n" });
  const to = join(tmp, `copy${n++}`);
  copyProduct(dir, to);
  const { costNotes, estimates, ...rest } = design;
  assert.ok(costNotes.length && estimates.length);
  assert.deepEqual(json(to, "design.json"), rest);
  assert.equal(readFileSync(join(to, "design.md"), "utf8"), "");
  assert.equal(readFileSync(join(to, "cad/top.py"), "utf8"), "a = 1\n");
  // The copy is what the inputs hash, so a copy of it hashes the same; a cost note, an estimate or design.md written in
  // the product leaves them as they were.
  const again = join(tmp, `copy${n++}`);
  copyProduct(to, again);
  assert.deepEqual([faultsInputs(to), faultsInputs(again)], [faultsInputs(dir), faultsInputs(dir)]);
  assert.equal(faultsInputs(dir)["design.md"], createHash("sha256").update("").digest("hex"));
  // A fault's edit meets only what the gates read: "K1 GP10" is once in the copy, though three times in the product.
  assert.throws(() => applyEdits(dir, [{ file: "design.json", replace: [{ from: "K1 GP10", to: "K1 GP11" }] }]), /is there 3 times, not once/);
  applyEdits(again, [{ file: "design.json", replace: [{ from: "K1 GP10", to: "K1 GP11" }] }]);
  assert.deepEqual(json(again, "design.json").assembly, ["Wire K1 GP11"]);
  const before = faultsInputs(dir);
  writeFileSync(join(dir, "design.json"), JSON.stringify({ ...design, costNotes: ["Shipping"], estimates: [] }, null, 2));
  writeFileSync(join(dir, "design.md"), "# T, again\n");
  assert.deepEqual(faultsInputs(dir), before);
  // design.md that a name in the product leads to is copied and hashed, so the copy's link leads to what it did.
  symlinkSync("design.md", join(dir, "notes.md"));
  const linked = join(tmp, `copy${n++}`);
  copyProduct(dir, linked);
  assert.equal(readFileSync(join(linked, "notes.md"), "utf8"), "# T, again\n");
  assert.equal(faultsInputs(dir)["design.md"], createHash("sha256").update("# T, again\n").digest("hex"));
  // design.json a link to another file of the product: that file is what goes without the words, in the copy and the
  // inputs alike. design.md a link: kept, and the file it leads to an input.
  const named = folder({ "spec/design.json": design, "docs/d.md": "# T\n" });
  symlinkSync(join("spec", "design.json"), join(named, "design.json"));
  symlinkSync(join("docs", "d.md"), join(named, "design.md"));
  const through = join(tmp, `copy${n++}`);
  copyProduct(named, through);
  assert.deepEqual([json(through, "design.json"), readlinkSync(join(through, "design.json"))], [rest, "spec/design.json"]);
  assert.equal(readFileSync(join(through, "design.md"), "utf8"), "# T\n");
  const was = faultsInputs(named);
  assert.deepEqual([was["design.json"], was["design.md"]], ["-> spec/design.json", "-> docs/d.md"]);
  writeFileSync(join(named, "design.json"), JSON.stringify({ ...design, costNotes: ["Shipping"] }, null, 2));
  assert.deepEqual(faultsInputs(named), was);
  writeFileSync(join(named, "design.md"), "# T, again\n");
  assert.notDeepEqual(faultsInputs(named), was);
});

test("a copy's links lead into the copy, however the product's are written", () => {
  const real = folder({ "design.json": '{ "a": 1 }', "cad/top.py": "" });
  // The product as products/<slug> reaches it, through a link; an absolute link through that one to what a run has not
  // made yet, and a relative one that leaves the product and comes back in by its real folder's name.
  const named = join(tmp, `named${n++}`);
  symlinkSync(real, named);
  symlinkSync(join(named, "pcb"), join(real, "board"));
  symlinkSync(join("..", "..", basename(real), "design.json"), join(real, "cad", "params.json"));
  assert.deepEqual(linksOf(named), { board: "pcb", "cad/params.json": "design.json" });
  assert.deepEqual([linkInProduct(named, "board"), linkInProduct(named, "cad/params.json")], ["pcb", "design.json"]);
  // The repo's own layout: products/<slug> a relative link from a folder of its own, by another name, so the link's
  // text leads somewhere else when read from where the product is named.
  const repo = join(tmp, `repo${n++}`), there = join(repo, "a", "real"), here = join(repo, "products", "named");
  mkdirSync(join(there, "cad"), { recursive: true });
  mkdirSync(dirname(here));
  writeFileSync(join(there, "design.json"), "{}");
  symlinkSync(join("..", "a", "real"), here);
  symlinkSync(join("..", "..", "real", "design.json"), join(there, "cad", "params.json"));
  assert.deepEqual([linkInProduct(here, "cad/params.json"), linksOf(here)], ["design.json", { "cad/params.json": "design.json" }]);
  const to = join(tmp, `copy${n++}`);
  copyProduct(named, to);
  assert.deepEqual([readlinkSync(join(to, "board")), readlinkSync(join(to, "cad", "params.json"))], ["pcb", "../design.json"]);
  applyEdits(to, [{ file: "cad/params.json", set: { a: 2 } }]);
  assert.deepEqual([json(to, "design.json").a, json(real, "design.json").a], [2, 1], "the copy's edit lands in the copy, not in the product");
});

test("a link to a folder the product is in is not walked, and a later name for a folder or file out of it is a link to the first", () => {
  // products/p in a repo of its own, beside another product and below a file at the repo's top, which a walk up
  // through up/ or repo/ would count as this one's.
  const base = join(tmp, `deep${n++}`), dir = join(base, "products", "p"), out = join(base, "outside");
  for (const [f, body] of Object.entries({ "products/p/design.json": "{}", "products/p/cad/top.py": "", "products/other/bom.json": "{}",
    "PLAN.md": "x", "outside/notes.md": "x", "outside/lib/k.json": '{ "a": 1 }', "outside/data.json": '{ "b": 1 }', "outside/empty/.keep": "" })) {
    mkdirSync(dirname(join(base, f)), { recursive: true });
    writeFileSync(join(base, f), body);
  }
  symlinkSync("..", join(dir, "up"));
  symlinkSync(dirname(dir), join(dir, "parent"));
  symlinkSync(join("..", ".."), join(dir, "repo"));
  symlinkSync(out, join(dir, "ext"));
  symlinkSync(".", join(out, "self"));
  // Links no one can follow, in the product (cad/loop among the CAD, which the score's inputs pass over as Python
  // does) and out of it, to itself, through a file, or to nothing (a vendor's logo since moved): the copy has each,
  // failing the same way.
  symlinkSync("knot", join(dir, "knot"));
  symlinkSync("loop", join(dir, "cad", "loop"));
  symlinkSync("knot", join(out, "knot"));
  symlinkSync(join(out, "notes.md", "sub"), join(dir, "through"));
  symlinkSync(join("..", "..", "..", "outside", "gone", "logo.svg"), join(dir, "cad", "logo.svg"));
  // To nothing in a folder that is there, which a write through it would make.
  symlinkSync(join(out, "moved.svg"), join(dir, "cad", "moved.svg"));
  const unfollowable = ["cad/logo.svg", "cad/loop", "cad/moved.svg", "ext/knot", "knot", "through"];
  const fails = (d: string) => unfollowable.map((f) => { try { statSync(join(d, f)); return "followed"; } catch (error) { return (error as NodeJS.ErrnoException).code; } });
  assert.deepEqual(fails(dir), ["ENOENT", "ELOOP", "ENOENT", "ELOOP", "ELOOP", "ENOTDIR"]);
  // Three names for outside/lib (lib, through ext/, then cad/lib and ext/lib), three for outside/data.json (data.json,
  // cad/b.json and ext/data.json), two for outside/empty, which holds nothing counted: the shortest is counted and the
  // others, and ext/self, lead to it.
  symlinkSync(join("ext", "lib"), join(dir, "lib"));
  symlinkSync(join("..", "..", "..", "outside", "lib"), join(dir, "cad", "lib"));
  symlinkSync(join(out, "data.json"), join(dir, "data.json"));
  symlinkSync(join("..", "..", "..", "outside", "data.json"), join(dir, "cad", "b.json"));
  symlinkSync(join(out, "empty"), join(dir, "exports"));
  symlinkSync(join(out, "empty"), join(dir, "cad", "exports"));
  assert.deepEqual([linkInProduct(dir, "up"), linkInProduct(dir, "parent"), linkInProduct(dir, "repo")], ["..", "..", "../.."]);
  assert.ok(outsideProduct(".."), "a link to the folder above leaves the product");
  const files = ["cad/top.py", "data.json", "design.json", "ext/notes.md", "lib/k.json"];
  const links = { "cad/b.json": "data.json", "cad/exports": "exports", "cad/lib": "lib", "cad/logo.svg": "cad/logo.svg", "cad/loop": "cad/loop", "cad/moved.svg": "cad/moved.svg",
    "ext/data.json": "data.json", "ext/empty": "exports", "ext/knot": "ext/knot", "ext/lib": "lib", "ext/self": "ext", knot: "knot", through: "through" };
  assert.deepEqual([productFiles(dir), linksOf(dir)], [files, links]);
  const inputs = faultsInputs(dir);
  // exports/ (outside/empty) holds nothing counted, so it is an input itself; the others are there by their files.
  assert.deepEqual(productFolders(dir), ["cad", "exports", "ext", "lib"]);
  assert.deepEqual(Object.keys(inputs).sort(), [...files, ...Object.keys(links), "exports/", "sprue:gates"].sort());
  assert.deepEqual([inputs["cad/logo.svg"], inputs["cad/moved.svg"], inputs.through, inputs["ext/knot"]],
    ["-> cad/logo.svg (ENOENT, no folder)", "-> cad/moved.svg (ENOENT)", "-> through (ENOTDIR)", "-> ext/knot (ELOOP)"]);
  const to = join(tmp, `copy${n++}`), again = join(tmp, `copy${n++}`);
  copyProduct(dir, to);
  copyProduct(to, again);
  for (const d of [to, again]) {
    assert.deepEqual([productFiles(d), linksOf(d), fails(d)], [files, links, fails(dir)], "a copy, and a copy of it, has every name, failing as it did");
    assert.deepEqual([systemInputs(d), exportRecord(d)], [systemInputs(dir), exportRecord(dir)]);
  }
  assert.deepEqual([faultsInputs(again)["cad/logo.svg"], faultsInputs(again)["cad/moved.svg"]], ["-> cad/logo.svg (ENOENT, no folder)", "-> cad/moved.svg (ENOENT)"]);
  // A write through one to nothing makes the file where the product's would, in a folder that is there, and fails
  // where the product's would; either way nothing leaves the copy.
  assert.throws(() => writeFileSync(join(to, "cad", "logo.svg"), "x"), /ENOENT/);
  writeFileSync(join(to, "cad", "moved.svg"), "x");
  assert.equal(readFileSync(join(to, ".sprue-new", "cad", "moved.svg"), "utf8"), "x");
  assert.equal(existsSync(join(out, "gone")) || existsSync(join(out, "moved.svg")) || existsSync(join(to, ".sprue-gone")), false);
  assert.ok(statSync(join(to, "cad", "exports")).isDirectory(), "a second name for a folder that holds nothing leads to a folder");
  applyEdits(to, [{ file: "cad/lib/k.json", set: { a: 2 } }, { file: "cad/b.json", set: { b: 2 } }]);
  assert.deepEqual([json(to, "lib/k.json").a, json(to, "ext/lib/k.json").a, json(out, "lib/k.json").a], [2, 2, 1],
    "an edit through one name reaches the others in the copy, and not the folder out of the product");
  assert.deepEqual([json(to, "data.json").b, json(to, "ext/data.json").b, json(out, "data.json").b], [2, 2, 1]);
});

test("a loop of links among the score's inputs is not a file, as Python's is_file has it", () => {
  const dir = folder({ "cad/top.py": "", "cad/_system.py": "" });
  symlinkSync("design.json", join(dir, "design.json"));
  symlinkSync("logo.json", join(dir, "cad", "logo.json"));
  assert.deepEqual([Object.keys(systemInputs(dir, ["cad/logo.json"])), Object.keys(exportRecord(dir).inputs)],
    [["cad/_system.py", "cad/top.py", "sprue:cad/system.py"], ["cad/top.py"]]);
});

test("however links out of the product cross, each folder is walked once, by its shortest name", () => {
  const dir = folder({ "design.json": "{}" }), dag = join(tmp, `dag${n++}`);
  // Archives of versions, each linking to the one before, or the one after: a walk of every name, or a walk that
  // reached each by its longest, would chain 40 links and fail.
  for (const [name, next, by] of [["prev", -1, "back"], ["next", 1, "fwd"]] as const) {
    const arch = join(tmp, `${by}${n++}`);
    for (let i = 1; i <= 45; i++) {
      const v = (k: number) => `v${String(k).padStart(2, "0")}`;
      mkdirSync(join(arch, v(i)), { recursive: true });
      writeFileSync(join(arch, v(i), "part.step"), `part ${i}`);
      if (i + next >= 1 && i + next <= 45) symlinkSync(join("..", v(i + next)), join(arch, v(i), name));
    }
    symlinkSync(arch, join(dir, by));
  }
  // Folders each linking twice to the next, 45 deep: a walk of every path would take 2^45 of them, and one that read
  // the last by its name would follow more links than the system allows.
  mkdirSync(dag);
  for (let i = 0; i <= 45; i++) mkdirSync(join(dag, `L${i}`));
  for (let i = 0; i < 45; i++) for (const k of ["a", "b"]) symlinkSync(join("..", `L${i + 1}`), join(dag, `L${i}`, k));
  writeFileSync(join(dag, "L45", "f.txt"), "x");
  symlinkSync(join(dag, "L0"), join(dir, "dag"));
  const files = productFiles(dir), links = productLinks(dir);
  assert.deepEqual([files.length, links.size], [1 + 45 + 45 + 1, 44 + 44 + 45]);
  assert.ok(files.includes(`dag/${"a/".repeat(45)}f.txt`));
  assert.match(faultsInputs(dir)[`dag/${"a/".repeat(45)}f.txt`], /^[0-9a-f]{64}$/);
  assert.deepEqual([links.get("back/v02/prev"), links.get("fwd/v40/next")], ["back/v01", "fwd/v41"]);
  const to = join(tmp, `copy${n++}`);
  copyProduct(dir, to);
  assert.equal(readFileSync(join(to, "fwd", "v40", "next", "part.step"), "utf8"), "part 41");
});

test("every gate's problems are collected, and a stage that did not run is said apart", () => {
  const dir = folder({
    "checks.json": { checks: [{ id: "mx-plate", status: "fail", detail: "Cutout 13.5 mm (14.0)" }, { id: "standards", status: "flag", detail: "FCC" }] },
    "pcb/drc.json": { errors: ["track GND #5 on B.Cu is 0.20 mm wide, the minimum is 0.25 mm"] },
    "pcb/verify.json": { layers: [
      { id: "audit", status: "fail", errors: ["repeated from drc.json"] },
      { id: "readback", status: "fail", errors: ["OPEN: GP10 is in 2 pieces"] },
      { id: "firmware", status: "skip" },
      { id: "kicad", status: "fail", blocks: false, errors: ["KiCad: a short"] },
    ] },
    "system.json": { gates: [
      { id: "overlap", status: "fail", detail: "a; and 1 more", list: ["top and ins1 share 3.2 mm3", "bot and cable share 1.04 mm3"] },
      { id: "clearance", status: "fail", detail: "x is 0.1 mm from y; z is 0.1 mm from w" },
      { id: "inside", status: "pass", detail: "all inside" },
    ] },
    "score.json": {
      coverage: { missing: ["cable"] }, cost: { unpriced: ["ctrl"], withinBand: false, deltaPct: -31.2 },
      files: [{ name: "fab/top.stl", ok: true, detail: "one body" }, { name: "fab/bottom.stl", ok: false, detail: "exported from an earlier design (design.json changed since): run sprue cad" },
        { name: "pcb/x-gerbers.zip", ok: false, detail: "no pcb/readback.json, so nothing but our own code has read the files: run sprue verify" },
        { name: "pcb/y-gerbers.zip", ok: false, detail: "the board's firmware has not been run on that copper yet: run sprue verify" }],
    },
  });
  const got = collect(dir, [
    { step: "cad", code: 1, out: "", err: `Traceback (most recent call last):\n  File "top.py", line 3\nValueError: the lid's boss is outside the plate\n✗ cad: Command failed: python3 ${dirname(dirname(dir))}/products/x/cad\n` },
    { step: "validate", code: 1, out: "  ✗ bom.json: sw has no role\n  · pending\n", err: "" },
    { step: "all", code: 0, out: "  ✗ printed by all, not a problem list\n· design: figure\n" +
      "  ✗ feet (Adhesive rubber foot) is neither drawn nor hidden: add fig.part(\"feet\", ...) or fig.hidden(\"feet\", why)\n" +
      "  ⚑ sw: drawn 8, the BOM needs 9 per unit\n  · step 3 has no caption\n    ✗ indented deeper, not the figure's\n" +
      "wrote (with problems) products/x/figure.svg, figure.json and view.html\n" +
      "  ✗ fig.part(\"cap\"): its drawing has NaN or undefined in it (9 calls)\n· design: check\n  ✗ mx-plate: Cutout 13.5 mm (14.0)\n" +
      "· design: figure skipped, no products/x/figure.mjs yet\n  ✗ not the figure's either\n", err: "" },
  ]);
  const texts = got.problems.map((p) => `${p.gate} | ${p.text}`);
  assert.deepEqual(texts, [
    "cad:crash | ValueError: the lid's boss is outside the plate",
    "cad:crash | Command failed: python3 products/x/cad",
    "validate | bom.json: sw has no role",
    // The figure writes its problems to no file: they are read from its part of sprue all, and nothing else all prints.
    "figure | feet (Adhesive rubber foot) is neither drawn nor hidden: add fig.part(\"feet\", ...) or fig.hidden(\"feet\", why)",
    "figure | fig.part(\"cap\"): its drawing has NaN or undefined in it (9 calls)",
    "checks | mx-plate: Cutout 13.5 mm (14.0)",
    "pcb | track GND #5 on B.Cu is 0.20 mm wide, the minimum is 0.25 mm",
    "readback | OPEN: GP10 is in 2 pieces",
    "system:overlap | top and ins1 share 3.2 mm3",
    "system:overlap | bot and cable share 1.04 mm3",
    "system:clearance | x is 0.1 mm from y",
    "system:clearance | z is 0.1 mm from w",
    "score | the BOM has no cable (a role of the reference's)",
    "score | ctrl has no price, so the total counts it as $0",
    "score | the cost is -31.2% from the reference's, outside its 25% band",
  ]);
  assert.deepEqual(got.stale, ["score: fab/bottom.stl: exported from an earlier design (design.json changed since): run sprue cad",
    "score: pcb/x-gerbers.zip: no pcb/readback.json, so nothing but our own code has read the files: run sprue verify",
    "score: pcb/y-gerbers.zip: the board's firmware has not been run on that copper yet: run sprue verify"]);
  assert.equal(got.kicad, "caught");
  assert.equal(collect(folder({}), []).kicad, "not run");
  // A whole-product check that could not run leaves no system.json: the score's word for it is kept, as stale.
  const system = (detail: string, files: Record<string, unknown> = {}) => collect(folder({ ...files,
    "score.json": { coverage: { missing: [] }, cost: { unpriced: [], withinBand: true, deltaPct: 0 }, files: [], system: { ok: false, detail, failed: [] } } }), []);
  assert.deepEqual(system("no system.json: run sprue system").stale, ["score: no system.json: run sprue system"]);
  const missed = system("its self-test missed overlap (a part moved into its neighbour), so its pass proves nothing: see system.json", { "system.json": { gates: [{ id: "overlap", status: "pass", detail: "none" }] } });
  assert.deepEqual(missed.problems.map((p) => p.gate), ["score"]);
  const old = system("system.json is of an earlier design (bom.json changed): run sprue system", { "system.json": { gates: [{ id: "overlap", status: "fail", detail: "a and b share 1 mm3" }] } });
  assert.deepEqual([old.problems, old.stale], [[], ["score: system.json is of an earlier design (bom.json changed): run sprue system"]], "an earlier design's gates are not this copy's problems");
  // A whole-product check that could not start (cad/system.py Missing): a missing BOM line is a problem, which names
  // the line; a board zip that is not there, since the audit stopped it, only says a stage did not run.
  const inputs = (detail: string) => system(`the whole product can't be checked: ${detail}`, { "system.json": { gates: [{ id: "inputs", status: "fail", detail, list: [detail] }] } });
  const line = inputs("bom.json has no cable line, which cad/_system.py puts in the frame: put the line back, or take its part out of cad/_system.py");
  assert.deepEqual([line.problems.map((p) => `${p.gate} | ${p.text}`), line.stale], [["system:inputs | bom.json has no cable line, which cad/_system.py puts in the frame: put the line back, or take its part out of cad/_system.py"], []]);
  const zip = inputs("no pcb/x-gerbers.zip, which the board is read from: sprue pcb writes it once the board passes its audit, so fix what sprue pcb reports, then run sprue cad");
  assert.deepEqual([zip.problems, zip.stale], [[], ["system:inputs: no pcb/x-gerbers.zip, which the board is read from: sprue pcb writes it once the board passes its audit, so fix what sprue pcb reports, then run sprue cad"]]);
});

test("a crash is one wherever it is read, and a print cad did not build is a problem", () => {
  const broke = folder({
    "pcb/drc.json": { errors: ["TypeError: p.hole is not a function"] },
    "pcb/verify.json": { layers: [{ id: "readback", status: "fail", errors: ["the read-back stopped with an error, so it proves nothing: ValueError: no outline",
      "the read-back cannot read through the files (KeyError: 'G04'), so it stopped there: they hold something our writer never writes"] }] },
    "system.json": { gates: [{ id: "function", status: "fail", detail: "Can't run: 'cable'", list: ["Can't run: 'cable'"] }] },
    "score.json": { coverage: { missing: [] }, cost: { unpriced: [], withinBand: true, deltaPct: 0 }, files: [
      { name: "pcb/x-gerbers.zip", ok: false, detail: "our DRC found 1 error: TypeError: p.hole is not a function" },
      { name: "pcb/x-order.zip", ok: false, detail: "ENOENT: no such file or directory, open 'pcb/x-order.zip'" }] },
  });
  const got = collect(broke, [
    { step: "cad", code: 1, out: "  ✗ top: fab/top.stl not built\n", err: "✗ pcb: TypeError: p.hole is not a function\n" },
    { step: "verify", code: 1, out: "", err: "✗ verify: ENOENT: no such file or directory, rename 'pcb/firmware.uf2' -> 'x'\n" },
    { step: "all", code: 1, out: "", err: "✗ figure: Cannot access 'track' before initialization\n✗ all: Unexpected identifier 'hole'\n" +
      "✗ all: Cannot use 'in' operator to search for 'hole' in null\n✗ all: Reduce of empty array with no initial value\n" +
      "✗ all: Cannot convert undefined or null to object\n✗ all: Invalid array length\n✗ all: Converting circular structure to JSON\n" },
  ]);
  assert.deepEqual(got.problems.map((p) => p.gate), ["cad:crash", "cad", "verify:crash", ...Array(7).fill("all:crash"), "pcb:crash",
    "readback:crash", "readback:crash", "system:function:crash", "score:crash", "score:crash"]);
  const f = { id: "f", area: "pcb" as const, fault: "x", edit: [], expect: ["hole", "track", "cable", "firmware", "outline", "G04", "order"] };
  assert.deepEqual([judge(f, [], got).caught, judge(f, [], got).broke], [false, "cad:crash: TypeError: p.hole is not a function"]);
  // A print the BOM names that cad did not build is the design's, though a step of cad broke after it.
  assert.equal(judge({ ...f, expect: ["top"] }, [], got).caught, true);
  // The board and figure code print an engine's exception with its class, which is how CRASH knows it; the kit's own
  // refusal is a plain Error, printed as it is worded.
  assert.deepEqual([errorText(new TypeError("p.hole is not a function")), errorText(new Error("hole x must be a number, got null")), errorText("x")],
    ["TypeError: p.hole is not a function", "hole x must be a number, got null", "x"]);
  // The board kit refusing a design in its own words is a check, and so is a print the BOM names that nothing builds.
  const refused = collect(folder({ "pcb/drc.json": { errors: ["hole x must be a number, got null"] } }), [
    { step: "cad", code: 1, out: "built top: 7.74 cm3\n  ✗ top: fab/lid.stl not built\n", err: "✗ pcb: hole x must be a number, got null\n" },
  ]);
  assert.deepEqual(refused.problems, [{ gate: "cad", text: "hole x must be a number, got null" }, { gate: "cad", text: "top: fab/lid.stl not built" },
    { gate: "pcb", text: "hole x must be a number, got null" }]);
  assert.equal(judge({ ...f, expect: ["lid"] }, [], refused).caught, true);
  // As sprue pcb says it and leaves it in drc.json: an engine's exception with its class, the kit's refusal as worded.
  const root = join(tmp, `board${n++}`), board = join(root, "products", "b");
  mkdirSync(join(board, "cad"), { recursive: true });
  for (const [code, said] of [["const p = null;\nexport default p.hole;\n", "TypeError: Cannot read properties of null (reading 'hole')"],
    ['throw new Error("hole x must be a number, got null");\n', "hole x must be a number, got null"]]) {
    writeFileSync(join(board, "cad", "pcb.mjs"), code);
    const r = spawnSync(BIN, ["pcb", "b"], { cwd: root, encoding: "utf8" });
    assert.deepEqual([r.status, r.stderr.split("\n")[0], json(board, "pcb/drc.json").errors], [1, `✗ pcb: ${said}`, [said]]);
  }
  // And any command, stopped by an engine's exception, says it with its class (sprue validate names the file instead).
  writeFileSync(join(board, "bom.json"), JSON.stringify({ slug: "b", units: 1, lines: [] }));
  writeFileSync(join(board, "design.json"), JSON.stringify({ summary: "b", params: null }));
  assert.match(spawnSync(BIN, ["check", "b"], { cwd: root, encoding: "utf8" }).stderr.split("\n")[0], /^✗ check: TypeError: /);
});

test("a fault is caught only by a new problem that names what it broke", () => {
  const clean: Problem[] = [{ gate: "system:overlap", text: "bot and cable share 1.04 mm3" }];
  const fault = { id: "boss-off", area: "mechanical" as const, fault: "a boss 1 mm off", edit: [], expect: ["ins1", "boss"] };
  const run = (problems: Problem[]) => judge(fault, clean, { problems, stale: [], kicad: "not run" });
  // The clean copy's problem with its numbers moved is not new, and a new one that names something else catches nothing.
  const missed = run([{ gate: "system:overlap", text: "bot and cable share 1.31 mm3" }, { gate: "checks", text: "lid-headroom: 0.2 mm" }]);
  assert.equal(missed.caught, false);
  assert.deepEqual(missed.new.map((p) => p.text), ["lid-headroom: 0.2 mm"]);
  assert.equal(missed.kicad, undefined, "KiCad is said only for a board fault");
  const caught = run([{ gate: "system:overlap", text: "top and ins1 share 3.2 mm3" }, { gate: "system:contact", text: "ins1 does not touch top" }]);
  assert.equal(caught.caught, true);
  assert.deepEqual(caught.by, ["system:overlap", "system:contact"]);
  assert.equal(caught.got, "system:overlap: top and ins1 share 3.2 mm3");
  // A clean copy that already has the problem: the fault cannot be caught by it.
  assert.equal(judge(fault, [{ gate: "x", text: "top and ins1 share 9 mm3" }], { problems: [{ gate: "x", text: "top and ins1 share 3.2 mm3" }], stale: [], kicad: "not run" }).caught, false);
  assert.equal(judge({ ...fault, area: "pcb" }, clean, { problems: [], stale: [], kicad: "missed" }).kicad, "missed");
  // A crash that names the part, the volume and size notes on it (a fault that moves a wall moves the part's size, and
  // the size note names the part and its walls) and the file a score line starts with catch nothing.
  const lid = { ...fault, expect: ["boss", "top", "pcb", "wall"] };
  const none = judge(lid, clean, { problems: [
    { gate: "cad:crash", text: "TypeError: Cannot read properties of undefined (reading 'boss')" },
    { gate: "score", text: "fab/top.stl: the mesh holds 7.74 cm3 but bom.json prices 11.05 cm3 (spec.volumeCm3): copy the volume into top's spec.volumeCm3" },
    { gate: "score", text: "fab/top.stl: the mesh is 66.8 x 99.8 x 6.6 mm but bom.json gives 67.6 x 100.6 x 6.6 mm (spec.bboxMm): copy the size sprue cad prints for it (or the mesh's, for a part not built from cad/) into top's spec.bboxMm, then run sprue all, as the print shop's figures for its walls go by it" },
    { gate: "cad", text: "top: fab/top.stl: the mesh is 66.8 x 99.8 x 6.6 mm but bom.json gives 67.6 x 100.6 x 6.6 mm (spec.bboxMm): copy the size sprue cad prints for it into top's spec.bboxMm, then run sprue check, as the print shop's figures for its walls go by it" },
    { gate: "score", text: "pcb/x-gerbers.zip: our DRC found 1 error: silkscreen line at (1, 2) is 0.1 mm wide" },
  ], stale: [], kicad: "not run" });
  assert.deepEqual([none.caught, none.broke, none.new.length], [false, "cad:crash: TypeError: Cannot read properties of undefined (reading 'boss')", 5]);
  // A part file changed since sprue cad wrote it: the score's line names the part's cad/ file after its own, so it
  // catches, and it is a problem, not a stage the run skipped.
  const swapped = "fab/top.stl: changed since sprue cad exported it from cad/top.py (its sha256 is not the one fab/build.json records): run sprue cad";
  assert.equal(judge(lid, clean, { problems: [{ gate: "score", text: swapped }], stale: [], kicad: "not run" }).got, `score: ${swapped}`);
  const dir = folder({ "score.json": { coverage: { missing: [] }, cost: { unpriced: [], withinBand: true, deltaPct: 0 }, files: [{ name: "fab/top.stl", ok: false, detail: swapped.slice("fab/top.stl: ".length) }] } });
  assert.deepEqual(collect(dir, []), { problems: [{ gate: "score", text: swapped }], stale: [], kicad: "not run" });
});

test("the clean copy's problems are false alarms unless the list knows them, numbers aside", () => {
  const known: FaultList["known"] = [{ problem: "bot and cable share 1.04 mm3", why: "real" }, { problem: "gone 1 mm", why: "fixed since" }];
  const r = falseAlarms([{ gate: "system:overlap", text: "bot and cable share 1.2 mm3" }, { gate: "checks", text: "key-count: 9 keys" }], known);
  assert.deepEqual(r.falseAlarms, [{ gate: "checks", text: "key-count: 9 keys" }]);
  assert.deepEqual(r.known.map((k) => k.seen), [true, false]);
});

test("the score reads faults.json only while it is of the product and the gates there are now", () => {
  assert.equal(faultsAudit(folder({ "design.json": "{}" })), undefined, "no fault list, no faults line");
  const dir = folder({ "design.json": "{}", "reference/faults.json": "{}" });
  assert.match(faultsAudit(dir)!.detail, /^no faults.json: run sprue faults$/);
  const report = (over: Partial<FaultsReport>) => {
    const r = { slug: "x", ok: false, generatedAt: "", ran: 2, caught: 1, pct: 50, missed: ["b"], falseAlarms: 0,
      control: { problems: [], stale: [], falseAlarms: [], known: [] }, cases: [], inputs: faultsInputs(dir), seconds: 1, ...over } as FaultsReport;
    writeFileSync(join(dir, "faults.json"), JSON.stringify(r));
  };
  report({});
  assert.deepEqual(faultsAudit(dir), { ok: false, detail: "1 of 2 seeded faults caught (50%), missed b, 0 false alarms on the clean design", ran: 2, caught: 1, pct: 50, missed: ["b"], falseAlarms: 0 });
  report({ ok: true, caught: 2, pct: 100, missed: [] });
  assert.equal(faultsAudit(dir)!.ok, true);
  report({ ok: true, caught: 2, pct: 100, missed: [], inputs: { ...faultsInputs(dir), "sprue:gates": "0" } });
  assert.match(faultsAudit(dir)!.detail, /^faults.json was measured on earlier code of Sprue's gates \(it caught 2 of 2 then\): run sprue faults$/);
  assert.equal(faultsAudit(dir)!.ok, false);
  report({ ok: true, caught: 2, pct: 100, missed: [] });
  writeFileSync(join(dir, "design.json"), '{"params":{}}');
  assert.match(faultsAudit(dir)!.detail, /^faults.json is of an earlier design \(design.json changed; it caught 2 of 2 then\)/);
  // A folder that appears holding nothing changes what a copy runs, so it is an input too; one holding a file is there
  // by the file, and firmware/, which sprue pcb makes, holding only what sprue pcb wrote, is no change at all.
  report({ ok: true, caught: 2, pct: 100, missed: [] });
  mkdirSync(join(dir, "firmware"));
  writeFileSync(join(dir, "firmware", "README.md"), "`sprue pcb x` wrote it");
  assert.equal(faultsAudit(dir)!.ok, true);
  rmSync(join(dir, "firmware", "README.md"));
  assert.equal(faultsAudit(dir)!.ok, true);
  mkdirSync(join(dir, "cad"));
  assert.match(faultsAudit(dir)!.detail, /^faults.json is of an earlier design \(cad\/ changed/);
  writeFileSync(join(dir, "cad", "top.py"), "");
  assert.match(faultsAudit(dir)!.detail, /^faults.json is of an earlier design \(cad\/top.py changed/);
  writeFileSync(join(dir, "faults.json"), "{");
  assert.match(faultsAudit(dir)!.detail, /^faults.json is not readable/);
  // A product its walk cannot read (here a link out of it to a name too long for the system) is not faults.json's
  // fault, and running sprue faults again would not help.
  report({});
  symlinkSync(join("..", "x".repeat(300)), join(dir, "long"));
  assert.match(faultsAudit(dir)!.detail, /^faults.json could not be checked: the product could not be read \(ENAMETOOLONG/);
});

test("sprue faults runs every step on each copy: an unpriced line is caught, a param nothing reads is missed", async () => {
  const root = join(tmp, "run"), dir = join(root, "products", "kit");
  const offer = (sku: string, usd: number) => [{ supplier: "Shop", sku, url: `https://example.com/${sku}`, priceBreaks: [{ qty: 1, unitUsd: usd }], stock: "in stock", leadDays: 3, source: "snapshot", capturedAt: "2026-10-18" }];
  const files: Record<string, unknown> = {
    "request.json": { slug: "kit", brief: "a desk lamp kit", product: "Desk lamp kit", units: 1, region: "US", mustHave: ["gives light"], niceToHave: [], constraints: {} },
    "design.json": { summary: "A bulb and a cord, bought.", params: { shadeMm: 120 }, assembly: ["Screw the bulb into the cord's socket."] },
    "bom.json": { slug: "kit", units: 1, lines: [
      { id: "bulb", name: "LED bulb", role: "light", process: "buy", qtyPerUnit: 1, spec: {} },
      { id: "cord", name: "Socket cord", role: "cable", process: "buy", qtyPerUnit: 1, spec: {} }] },
    "catalog.json": { shipping: { Shop: 5 }, offers: { bulb: offer("B1", 4), cord: offer("C1", 6) } },
    "reference/reference.json": { slug: "kit", source: "https://example.com/kit", units: 1, roles: [{ role: "light", spec: "a bulb", qtyPerUnit: 1 }, { role: "cable", spec: "a cord", qtyPerUnit: 1 }],
      batchUsd: { low: 10, high: 20, basis: "a guess for the test" } },
    "reference/faults.json": { slug: "kit", faults: [
      { id: "unpriced", area: "bom", fault: "the bulb has no offer", edit: [{ file: "catalog.json", delete: ["offers.bulb"] }], expect: ["bulb"] },
      { id: "shade", area: "mechanical", fault: "the shade is four times as wide", edit: [{ file: "design.json", set: { "params.shadeMm": 500 } }], expect: ["shade", "shadeMm"] },
      { id: "typo", area: "bom", fault: "an edit that does not apply", edit: [{ file: "bom.json", set: { "lines[id=lamp].qtyPerUnit": 2 } }], expect: ["lamp"] },
      // Made between the steps: the cord's offer taken out once validate has run, so only sprue all sees it; and a
      // file the run has not written by then, which can't be edited.
      { id: "late", area: "bom", fault: "the cord's offer goes after validate", edit: [{ file: "catalog.json", delete: ["offers.cord"], after: "validate" }], expect: ["cord"] },
      { id: "too-soon", area: "bom", fault: "fab/build.json edited before any step writes it", edit: [{ file: "fab/build.json", set: { inputs: {} }, after: "cad" }], expect: ["x"] }] },
  };
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), JSON.stringify(body, null, 2));
  }
  const cwd = process.cwd(), log = console.log, temp = process.env.TMPDIR, copies = join(root, "tmp");
  const said: string[] = [];
  mkdirSync(copies);
  process.chdir(root);
  console.log = (...a: unknown[]) => said.push(a.join(" "));
  process.env.TMPDIR = copies;
  let ok: boolean;
  try {
    ok = await faults("kit", { jobs: 2 });
  } finally {
    console.log = log;
    process.chdir(cwd);
    if (temp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = temp;
  }
  assert.equal(ok, false);
  assert.deepEqual(readdirSync(copies), [], "the copies are removed at the end");
  const r = json(dir, "faults.json") as FaultsReport;
  assert.deepEqual([r.ran, r.caught, r.pct, r.missed, r.falseAlarms], [3, 2, 66.7, ["shade", "typo", "too-soon"], 0]);
  assert.deepEqual(r.control.problems, [], "the clean kit has no problem: cad and verify do not run on a product with no cad/");
  const [unpriced, shade, typo, late, soon] = r.cases;
  assert.deepEqual([unpriced.caught, unpriced.by, unpriced.got], [true, ["score"], "score: bulb has no price, so the total counts it as $0"]);
  assert.deepEqual([shade.ran, shade.caught, shade.new], [true, false, []]);
  assert.equal(typo.ran, false);
  assert.match(typo.error!, /^the fault could not be put in: lines\[id=lamp\]\.qtyPerUnit: lines has none with id lamp$/);
  assert.deepEqual([late.caught, late.got], [true, "score: cord has no price, so the total counts it as $0"]);
  assert.equal(soon.ran, false);
  assert.equal(soon.error, "the fault could not be put in after sprue cad: fab/build.json is not in the product after sprue cad");
  assert.match(said.at(-1)!, /^seeded faults: 2 of 3 caught \(66\.7%\), 2 not put in, 0 false alarms on the clean design, [\d.]+ s; wrote products\/kit\/faults.json$/);
  assert.deepEqual(productFiles(dir), [...Object.keys(files)].sort(), "the product itself is untouched but for faults.json");
  assert.ok(existsSync(join(dir, "faults.json")) && !existsSync(join(dir, "score.json")));
  assert.equal(faultsAudit(dir)!.ok, false);
  assert.match(faultsAudit(dir)!.detail, /^2 of 3 seeded faults caught \(66\.7%\), missed shade, typo, too-soon, 0 false alarms on the clean design; 2 could not be put in$/);
});

test("a signal, at any point, twice, or the output's reader going stops every step sprue faults started and removes the copies", async () => {
  const root = join(tmp, "signal"), marks = join(root, "marks"), temp = join(root, "tmp");
  mkdirSync(marks, { recursive: true });
  mkdirSync(temp);
  const product = (slug: string, files: Record<string, string>) => {
    for (const [f, body] of Object.entries(files)) {
      mkdirSync(dirname(join(root, "products", slug, f)), { recursive: true });
      writeFileSync(join(root, "products", slug, f), body);
    }
  };
  // Many files, so that removing the copies takes a while.
  const many = (slug: string) => {
    for (let i = 0; i < 5_000; i++) {
      if (i % 1000 === 0) mkdirSync(join(root, "products", slug, "data", `d${i / 1000}`), { recursive: true });
      writeFileSync(join(root, "products", slug, "data", `d${Math.floor(i / 1000)}`, `f${i}.txt`), "x");
    }
  };
  const fault = (id: string, x: number) => ({ id, area: "mechanical", fault: `x is ${x}`, edit: [{ file: "design.json", set: { "params.x": x } }], expect: ["x"] });
  // A part whose build never ends on the clean design (x 1), and that says when it began; on the faults' (x 2, x 3)
  // it stops at once, so their copies' steps run to their end.
  product("slow", {
    "design.json": JSON.stringify({ params: { x: 1 } }),
    "bom.json": JSON.stringify({ slug: "slow", units: 1, lines: [{ id: "slow", name: "Slow part", role: "case", process: "print", qtyPerUnit: 1, file: "fab/slow.stl", spec: {} }] }),
    "cad/slow.py": "import json, os, time\nhere = os.path.dirname(os.path.abspath(__file__))\n" +
      "if json.load(open(os.path.join(here, '..', 'design.json')))['params']['x'] == 1:\n" +
      "    open(os.path.join(os.environ['SPRUE_TEST_MARKS'], str(os.getpid())), 'w').close()\n    time.sleep(120)\n",
    "reference/faults.json": JSON.stringify({ slug: "slow", faults: [fault("x", 2), fault("y", 3)] }),
  });
  const wait = async (what: string, done: () => boolean, ms = 60_000, every = 100) => {
    for (const t0 = Date.now(); !done(); await new Promise((r) => setTimeout(r, every))) if (Date.now() - t0 > ms) assert.fail(`waited ${ms / 1000} s for ${what}`);
  };
  // Gone, or a zombie no one has reaped yet: either way it runs no more.
  const stat = (pid: number) => { try { return readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]?.split(" "); } catch { return undefined; } };
  const gone = (pid: number) => (stat(pid)?.[0] ?? "Z") === "Z";
  const builds = () => readdirSync(marks).map(Number);
  // Each run leads a process group of its own, so a test that fails can stop what is left of it, and its builds by theirs.
  const runs: ChildProcess[] = [];
  const start = (cmd: string, args: string[]) => {
    const child = spawn(cmd, args, { cwd: root, env: { ...process.env, TMPDIR: temp, SPRUE_TEST_MARKS: marks }, stdio: "ignore", detached: true });
    runs.push(child);
    return { child, closed: new Promise<number | null>((r) => child.on("close", (c) => r(c))) };
  };
  const sprue = (slug: string) => start(BIN, ["faults", slug, "--jobs", "1"]);
  const after = async (how: string) => {
    for (const pid of builds()) await wait(`the build (pid ${pid}) to stop`, () => gone(pid), 5_000);
    assert.deepEqual(readdirSync(temp), [], `${how}: the copies are removed`);
    for (const m of readdirSync(marks)) rmSync(join(marks, m));
  };
  try {
    // A closed terminal (SIGHUP) as well as Ctrl-C: the steps are in groups of their own, which neither reaches.
    for (const [signal, code] of [["SIGHUP", 129], ["SIGINT", 130]] as const) {
      const { child, closed } = sprue("slow");
      await wait("the slow part's build to begin", () => builds().length > 0);
      child.kill(signal);
      assert.equal(await closed, code, `${signal} exits as killed by it`);
      await after(signal);
    }
    // The output's reader goes (sprue faults | head -c 1): a line after it, when the faults' copies have run (Node lets
    // the first EPIPE pass, not the next), fails uncaught while the clean copy's build runs on; the exit stops it and
    // removes the copies all the same.
    {
      const { closed } = start("bash", ["-c", '"$0" faults slow --jobs 3 | head -c 1 >/dev/null; exit "${PIPESTATUS[0]}"', BIN]);
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise((r) => (timer = setTimeout(() => r("still running"), 60_000)));
      try {
        assert.equal(await Promise.race([closed, late]), 1, "EPIPE ends the run");
      } finally {
        clearTimeout(timer);
      }
      assert.equal(builds().length, 1, "the clean copy's build was running");
      await after("EPIPE");
    }
    // Ctrl-C twice: the second comes while the copies are being removed, and waits for them rather than killing the
    // run halfway.
    many("slow");
    {
      const { child, closed } = sprue("slow");
      await wait("the slow part's build to begin", () => builds().length > 0);
      child.kill("SIGINT");
      // The build stops just before the copies' removal begins.
      await wait("the build to stop", () => builds().every(gone), 5_000, 1);
      child.kill("SIGINT");
      assert.equal(await closed, 130, "a second Ctrl-C does not kill the run while it removes the copies");
      await after("SIGINT twice");
    }
    // Ctrl-C when every step has run, as faults.json is written and the copies removed: it is not lost, and the run
    // exits as killed by it rather than as if it had ended.
    product("done", { "design.json": JSON.stringify({ params: { x: 1 } }), "reference/faults.json": JSON.stringify({ slug: "done", faults: [fault("x", 2)] }) });
    many("done");
    {
      const { child, closed } = sprue("done");
      await wait("faults.json", () => existsSync(join(root, "products", "done", "faults.json")), 120_000, 1);
      child.kill("SIGINT");
      assert.equal(await closed, 130, "a Ctrl-C at the end is not dropped");
      await after("SIGINT at the end");
    }
  } finally {
    // A run still going when an assertion failed: SIGTERM, so it stops its steps and removes its copies itself, then
    // SIGKILL for what is left of it and its builds.
    const going = runs.filter((r) => r.exitCode === null && r.signalCode === null);
    for (const r of going) try { process.kill(r.pid!, "SIGTERM"); } catch { /* gone */ }
    await Promise.race([Promise.all(going.map((r) => new Promise((done) => r.once("close", done)))), new Promise((r) => setTimeout(r, 5_000).unref())]);
    for (const r of going) try { process.kill(-r.pid!, "SIGKILL"); } catch { /* gone */ }
    for (const pid of builds()) if (!gone(pid)) try { process.kill(-Number(stat(pid)![2]), "SIGKILL"); } catch { /* gone */ }
  }
});
