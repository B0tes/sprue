// The worked example's gates (runView in src/lib/example.ts) on the examples as committed: Ponder fails Inspect and
// says so at gate 2, the keypad passes, and with no record of the files as they are neither reads as passing a gate
// nothing says it passes. Run from the repo root, as the page is built.

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Explorer } from "../../skills/sprue/pipeline/explore.ts";
import { modelView } from "../../skills/sprue/pipeline/model.ts";
import { checkedOnFiles, inspectPrinted, runView, tryIt, tryWhy, type Gate, type RunView } from "./example.ts";
import { siteModelView } from "./model-view.ts";
import { requote } from "../../skills/sprue/viewer/explorer.js";
import { currentEntry, readRecord } from "./gate-inputs.mjs";

const root = join(import.meta.dirname, "..", "..");
const load = (slug: string) => JSON.parse(readFileSync(join(root, "skills", "sprue", "examples", slug, "explorer.json"), "utf8")) as Explorer;
const said = (g: Gate) => g.says.flatMap((s) => [s.text, ...(s.items ?? []), ...(s.more ?? [])]).join("\n");
const accept = (g: Gate) => g.options[0];
/** The gates while the record is of the files here (of explorer.json as it is, or as `edit` makes it); else the test is
 * skipped, as gate-outputs.test.ts fails then. */
function withRecord(t: TestContext, slug: string, edit = (ex: Explorer) => ex): RunView | undefined {
  if (!currentEntry(root, slug).entry) {
    t.skip(`src/lib/gate-outputs.json is not of ${slug}'s files: gate-outputs.test.ts says which`);
    return undefined;
  }
  return runView(edit(load(slug)));
}
/** explorer.json as `sprue view` wrote it before checks had a scope and Sprue had Inspect. */
const beforeInspect = (ex: Explorer): Explorer => ({ ...ex, checks: ex.checks.map((c) => ({ ...c, scope: undefined })), inspect: undefined });
/** The gates of a run's data with no record of its files: another slug, which the record doesn't have. */
function noRecord(t: TestContext, ex: Explorer): RunView {
  t.mock.method(console, "warn", () => {});
  return runView({ ...ex, slug: `${ex.slug}-unrecorded` });
}

test("Ponder fails Inspect at gate 2, says what fails, and nothing after it reads as reached", (t) => {
  const v = withRecord(t, "ponder");
  if (!v) return;
  const [, g2, g3, g4] = v.gates;
  assert.deepEqual(v.stops, { gate: 2, why: "the whole product fails its check" });
  assert.equal(g2.question, "The whole product fails. How do you want to go on?");
  assert.equal(g2.ran?.[0].cmd, "sprue inspect ponder");
  assert.match(g2.ran![0].out, /✗ inspect: 10 problems/);
  const text = said(g2);
  assert.doesNotMatch(text, /Not inspected/);
  assert.match(text, /^Whole product fails: 5 of 7 gates pass \(10 problems\)/m);
  assert.match(text, /^Failed: Every other pair is at least 0\.2 mm apart \(6 problems\):/m);
  assert.match(text, /\(4 problems\):/);
  assert.equal(text.match(/^pi-radio: .* under 15 mm$/gm)?.length, 4);
  assert.match(text, /^Assembly checks: 19 run, 0 failed, 7 flagged\.$/m);
  assert.equal(accept(g2).accepts, false);
  assert.equal(accept(g2).go, undefined);
  assert.equal(accept(g2).ran?.ok, false);
  for (const g of [g3, g4]) {
    assert.match(g.ahead ?? "", /refuses at gate 2/);
    assert.equal(accept(g).accepts, false);
  }
  assert.match(v.caption, /the whole product fails Inspect/);
});

test("Ponder's gate 1 counts the checks of its parts alone, as checks.json sorts them", (t) => {
  const v = withRecord(t, "ponder");
  if (!v) return;
  const g1 = said(v.gates[0]);
  assert.match(g1, /^Part checks: 9 run, 0 failed, 4 flagged for you:$/m);
  // Its printed walls and skins, which its rules.ts holds, are flagged: JLC3DP asks thicker of most of them.
  assert.match(g1, /^Flagged: Printed walls are thick enough to print$/m);
  assert.match(g1, /^Flagged: Printed skins are thick enough to print$/m);
  // The checks of the parts together are gate 2's.
  assert.doesNotMatch(g1, /Survives a fall from desk height|Camera-on light/);
  assert.match(v.intro.design, /ran 9 part checks/);
  assert.match(v.intro.inspect, /ran 19 checks of the parts together/);
  // explorer.json is of Inspect: nothing on the page is older than the run's files.
  assert.deepEqual(v.under, {});
});

test("an explorer.json from before Inspect takes the scopes and the verdict from the record's sprue inspect", (t) => {
  const v = withRecord(t, "ponder", beforeInspect);
  if (!v) return;
  const [g1, g2] = v.gates;
  assert.match(said(g1), /^Part checks: 9 run, 0 failed, 4 flagged for you:$/m);
  assert.match(v.under?.design ?? "", /all 28 checks here, the 19 of the parts together too/);
  assert.match(v.under?.inspect ?? "", /from before Sprue had Inspect.*from `sprue inspect ponder`, run on these files/);
  assert.deepEqual(v.stops, { gate: 2, why: "the whole product fails its check" });
  const text = said(g2);
  assert.match(text, /^Whole product fails: 10 problems\.$/m);
  assert.match(text, /^Failed: clearance \(6 problems\):/m);
  assert.match(text, /^Assembly checks: 19 run, 0 failed, 7 flagged\.$/m);
  assert.equal(accept(g2).accepts, false);
});

test("the keypad passes every gate, with what each stage ran", (t) => {
  const v = withRecord(t, "macropad");
  if (!v) return;
  assert.equal(v.stops, undefined);
  for (const g of v.gates) {
    assert.equal(g.ahead, undefined, g.header);
    assert.equal(accept(g).accepts, true, g.header);
    assert.equal(accept(g).ran?.ok, true, g.header);
  }
  const [, g2, , g4] = v.gates;
  assert.equal(accept(g2).go, "source");
  assert.equal(g2.question, "Accept the whole product and source it?");
  assert.match(said(g2), /^Whole product passes: 7 of 7 gates pass; self-test (\d+) of \1 faults caught; 41 of 44 parts are envelopes\.$/m);
  // The verdict counts the envelopes, so the line after it only says what one is.
  assert.match(said(g2), /^Envelopes are bought parts drawn at their datasheet sizes/m);
  assert.doesNotMatch(said(g2), /Not inspected|^\d+ of \d+ parts are envelopes, /m);
  assert.deepEqual(g4.ran?.map((r) => r.cmd), ["sprue verify macropad", "sprue package macropad"]);
  assert.match(g4.ran![0].out, /^VERIFIED/m);
});

test("with no record of its files, Ponder still stops at gate 2, as its Inspect fails the whole product", (t) => {
  const v = noRecord(t, load("ponder"));
  const [, g2, g3, g4] = v.gates;
  assert.deepEqual(v.stops, { gate: 2, why: "the whole product fails its check" });
  assert.equal(g2.question, "The whole product fails. How do you want to go on?");
  assert.match(said(g2), /^Whole product fails: 5 of 7 gates pass \(10 problems\)/m);
  for (const g of [g2, g3, g4]) assert.equal(accept(g).accepts, false, g.header);
  assert.equal(accept(g2).go, undefined);
  assert.ok(g3.ahead && g4.ahead);
});

test("with no record and an explorer.json from before Inspect, Ponder stops at gate 2, as its score fails the whole product", (t) => {
  const v = noRecord(t, beforeInspect(load("ponder")));
  const [, g2, g3, g4] = v.gates;
  assert.deepEqual(v.stops, { gate: 2, why: "the whole product fails its check" });
  assert.match(said(g2), /score, written with the same data, has the whole product failing clearance and function/);
  for (const g of [g2, g3, g4]) assert.equal(accept(g).accepts, false, g.header);
  // With no record, the checks' scopes aren't known: none is called a part's.
  assert.match(said(v.gates[0]), /^Checks: 28 run, 0 failed, 11 flagged for you:$/m);
  assert.match(v.intro.design, /ran 28 checks/);
});

test("with no record, the keypad's Inspect of these files takes it through gate 2", (t) => {
  const v = noRecord(t, load("macropad"));
  const g2 = v.gates[1];
  assert.equal(v.stops, undefined);
  assert.equal(accept(g2).accepts, true);
  assert.equal(accept(g2).go, "source");
  // Nothing was run on these files: no command's output is shown.
  assert.equal(g2.ran, undefined);
  assert.equal(accept(g2).ran, undefined);
});

test("with no record and no verdict of its files, the keypad isn't shown past gate 2", (t) => {
  const v = noRecord(t, beforeInspect(load("macropad")));
  const [, g2, g3, g4] = v.gates;
  assert.deepEqual(v.stops, { gate: 2, why: "this page has no result of the whole-product check on these files", unknown: true });
  assert.equal(accept(g2).accepts, false);
  assert.equal(accept(g2).go, undefined);
  assert.match(accept(g2).reply, /^Not shown: /);
  for (const g of [g3, g4]) {
    assert.match(g.ahead ?? "", /isn't shown as reached/);
    assert.equal(accept(g).accepts, false);
  }
});

test("a run that stops at gate 1 shows gate 2 as not reached", (t) => {
  const ex = load("macropad");
  const failing = { ...ex, checks: ex.checks.map((c, i) => (i === 0 ? { ...c, status: "fail" as const } : c)) };
  const v = noRecord(t, failing);
  const [g1, g2] = v.gates;
  assert.equal(v.stops?.gate, 1);
  assert.equal(accept(g1).accepts, false);
  assert.match(g2.ahead ?? "", /^Stage 2 hasn't started: a check of a part fails/);
  assert.match(accept(g2).reply, /^Not yet: /);
  assert.equal(accept(g2).accepts, false);
});

test("sprue inspect's output reads back as cli.ts and cad/system.py print it", () => {
  const record = readRecord(root);
  const out = (slug: string) => record[slug]?.gates.find((g: { stage: string }) => g.stage === "inspect")?.ran[0]?.out;
  // The record's: system.json was current, so the check didn't run again and only cli.ts's lines are there.
  const p = inspectPrinted(out("ponder"))!;
  assert.equal(p.ok, false);
  assert.equal(p.whole, false);
  assert.deepEqual(p.failing.map((g) => [g.id, g.title, g.problems.length]), [["clearance", "clearance", 6], ["function", "function", 4]]);
  assert.deepEqual(p.counts, { run: 19, failed: 0, flagged: 7 });
  assert.equal(p.checks.length, 19);
  assert.equal(p.flags.length, 6);
  assert.equal(p.gates, undefined);
  assert.equal(p.selfTest, undefined);
  const k = inspectPrinted(out("macropad"))!;
  assert.equal(k.ok && k.whole, true);
  assert.deepEqual(k.failing, []);
  // When the check ran again, cad/system.py's lines come between: a line per gate, then one per fault its self-test put
  // in (cut from a run of sprue inspect ponder).
  const ranAgain = inspectPrinted([
    "  ✓ Tallest parts fit inside the base: 35 mm inside",
    "assembly checks: 1 run, 0 failed, 0 flagged",
    "· the whole product (cad/_system.py)",
    "  ✓ No two parts are in the same place: 62 parts, no two share volume but the fits meant to (15)",
    "  ✗ Every other pair is at least 0.2 mm apart: head-lower is 0.10 mm from sd",
    "  ✗ Sound gets out, ports and views are clear, light reaches its window, radios keep clear of metal: pi-radio: scr25-4 is 8.9 mm away, under 15 mm",
    "  ✓ self-test, clearance: moved spk to 0.15 mm from talk: caught",
    "  ✗ self-test, function: put a steel block on pi-radio: missed",
    "system: FAIL, 62 parts, 357.5 s; system.json",
    "✗ the whole product: the whole product fails clearance, function: head-lower is 0.10 mm from sd",
    "  ✗ clearance: head-lower is 0.10 mm from sd",
    "  ✗ function: pi-radio: scr25-4 is 8.9 mm away, under 15 mm",
    "✗ inspect: 2 problems: fix the design, then run sprue inspect ponder again",
  ].join("\n"))!;
  assert.deepEqual(ranAgain.gates, { passed: 1, of: 3 });
  assert.deepEqual(ranAgain.selfTest, { caught: 1, of: 2 });
  assert.deepEqual(ranAgain.failing.map((g) => g.title), ["Every other pair is at least 0.2 mm apart", "Sound gets out, ports and views are clear, light reaches its window, radios keep clear of metal"]);
  assert.equal(ranAgain.checks.length, 1);
  // Only cli.ts's lines, as when system.json was current and the check didn't run again: no gates or self-test.
  const short = inspectPrinted("  ✓ A check: fine\nassembly checks: 1 run, 0 failed, 0 flagged\n✗ the whole product: fails x\n  ✗ x: a problem\n✗ inspect: 1 problem: fix it");
  assert.deepEqual(short?.failing, [{ id: "x", title: "x", problems: ["a problem"] }]);
  assert.equal(short?.gates, undefined);
  assert.equal(inspectPrinted("design accepted"), undefined);
});

/** Files copy-figures would put in public/examples/<slug>/ (model.json, system.glb), made here where the build hasn't
 * (it hasn't in CI's test job), and taken away again after the test with the folders made for them. */
function publicFiles(t: TestContext, files: string[]) {
  const made: string[] = [];
  for (const file of files) {
    const path = join(root, "public", "examples", file);
    if (existsSync(path)) continue;
    let dir = dirname(path);
    const dirs: string[] = [];
    while (!existsSync(dir)) { dirs.push(dir); dir = dirname(dir); }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "{}");
    made.push(path, ...dirs);
  }
  t.after(() => { for (const path of made) rmSync(path, { recursive: true, force: true }); });
}
/** The VERCEL_GIT_* variables as `set` has them for the test, and as they were after it. */
function vercelEnv(t: TestContext, set: Record<string, string> = {}) {
  const keys = ["VERCEL_GIT_REPO_OWNER", "VERCEL_GIT_REPO_SLUG", "VERCEL_GIT_COMMIT_SHA"];
  const was = keys.map((k) => process.env[k]);
  t.after(() => keys.forEach((k, i) => (was[i] === undefined ? delete process.env[k] : (process.env[k] = was[i]))));
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, set);
}

test("Fig 1's 3D tab: the record says sprue inspect found both examples' system.json of their files, so neither model is called stale", (t) => {
  vercelEnv(t);
  publicFiles(t, ["macropad/model.json", "macropad/system.glb", "ponder/model.json", "ponder/system.glb"]);
  for (const slug of ["macropad", "ponder"]) {
    const v = withRecord(t, slug);
    if (!v) return;
    // Ponder's check fails, on its files as they are: its record didn't run the check again either.
    assert.deepEqual(v.model, { current: true, files: `https://github.com/B0tes/sprue/blob/main/skills/sprue/examples/${slug}/` }, slug);
  }
});

test("Fig 1 has a 3D tab only with both of the model's files; its files link to GitHub at the commit built; with no record it isn't current", (t) => {
  const ex = load("macropad");
  vercelEnv(t);
  assert.equal(noRecord(t, ex).model, undefined);
  publicFiles(t, ["macropad-unrecorded/model.json"]);
  assert.equal(noRecord(t, ex).model, undefined, "no system.glb");
  publicFiles(t, ["macropad-unrecorded/system.glb"]);
  assert.deepEqual(noRecord(t, ex).model, { current: false, files: "https://github.com/B0tes/sprue/blob/main/skills/sprue/examples/macropad-unrecorded/" });
  // At the commit Vercel builds, in the repo it builds; a repo named by half falls back to this one.
  Object.assign(process.env, { VERCEL_GIT_REPO_OWNER: "someone", VERCEL_GIT_REPO_SLUG: "fork", VERCEL_GIT_COMMIT_SHA: "0a1b2c3" });
  assert.equal(noRecord(t, ex).model?.files, "https://github.com/someone/fork/blob/0a1b2c3/skills/sprue/examples/macropad-unrecorded/");
  delete process.env.VERCEL_GIT_REPO_SLUG;
  assert.equal(noRecord(t, ex).model?.files, "https://github.com/B0tes/sprue/blob/0a1b2c3/skills/sprue/examples/macropad-unrecorded/");
});

test("an inspect that ran the whole-product check again wasn't of system.json as committed; one that didn't was", () => {
  const head = "  ✓ A check: fine\nassembly checks: 1 run, 0 failed, 0 flagged\n";
  assert.equal(checkedOnFiles(inspectPrinted(`${head}✓ the whole product: passes\n✓ inspect: proposed`)), true);
  assert.equal(checkedOnFiles(inspectPrinted(`${head}✗ the whole product: fails x\n  ✗ x: a problem\n✗ inspect: 1 problem: fix it`)), true, "a fail of these files");
  const again = `${head}  ✓ placed: every part is where it should be\n  ✓ self-test, placed: moved a part: caught\nsystem: PASS, 3 parts, 1.0 s; system.json\n✓ the whole product: passes\n✓ inspect: proposed`;
  assert.notEqual(inspectPrinted(again)?.gates, undefined);
  assert.equal(checkedOnFiles(inspectPrinted(again)), false);
  // A self-test printed with no gate's line (only a file that changed while it ran) is a run too.
  const tested = `${head}  ⚑ design.json changed while the check ran\n  ✓ self-test, placed: moved a part: caught\n✓ the whole product: passes\n✓ inspect: proposed`;
  assert.deepEqual([inspectPrinted(tested)?.gates, inspectPrinted(tested)?.selfTest], [undefined, { caught: 1, of: 1 }]);
  assert.equal(checkedOnFiles(inspectPrinted(tested)), false);
  assert.equal(checkedOnFiles(undefined), false, "no record");
});

test("the site's 3D tab clears stale only when the record says the check is of the files", () => {
  const dir = mkdtempSync(join(tmpdir(), "sprue-site-model-"));
  try {
    cpSync(join(root, "skills", "sprue", "examples", "macropad"), dir, { recursive: true, filter: (src) => !/[/\\](fab|pcb|shots|production|history)$/.test(src) });
    const view = modelView(dir)!;
    assert.deepEqual([view.stale, view.missing], [["pcb/macropad-gerbers.zip"], ["pcb/macropad-gerbers.zip"]], "this build has no pcb/");
    assert.deepEqual(siteModelView(view, true), { ...view, stale: [], missing: [] });
    assert.equal(siteModelView(view, false), view);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gate 3 names each made part's shop and price from fab/order/ and its cart in euros, or why no order sheet is written", (t) => {
  const ex = load("macropad");
  const g3 = (handoff: Explorer["handoff"]) => said(noRecord(t, { ...ex, handoff }).gates[2]);
  assert.match(g3(ex.handoff), /^The made parts, to order by hand from `fab\/order\/README\.md`: Case top \/ switch plate, \$6\.00 at Craftcloud, an estimate and Case bottom tray, \$6\.00 at Craftcloud, an estimate\. In Italy, in euros, the Craftcloud cart is €10\.74 to €24\.30 from inside the EU and €15\.74 to €36\.50 from outside it\.$/m);
  // A cart Sprue can't land in Italy is left out of the euros, and with none the sentence is.
  const ho = ex.handoff!;
  const cart = ho.italy!.carts[0];
  assert.match(g3({ ...ho, italy: { ...ho.italy!, carts: [{ ...cart, outside: "Over €150: no figure" }] } }), /the Craftcloud cart is €10\.74 to €24\.30 from inside the EU\.$/m);
  assert.doesNotMatch(g3({ ...ho, italy: { ...ho.italy!, carts: [{ ...cart, eu: "No rule", outside: "No rule" }] } }), /In Italy/);
  // A cart from outside the EU only (JLC3DP's) says "the EU", and one before shipping says so at its end.
  const jlc = { ...cart, cart: "JLC3DP", eu: "None: it ships from outside the EU", outside: "€14.37 to €20.25, before shipping" };
  assert.match(g3({ ...ho, italy: { ...ho.italy!, carts: [jlc] } }), /In Italy, in euros, the JLC3DP cart is €14\.37 to €20\.25 from outside the EU, before shipping\.$/m);
  // Two carts, a sentence each.
  assert.match(g3({ ...ho, italy: { ...ho.italy!, carts: [cart, jlc] } }),
    /In Italy, in euros, the Craftcloud cart is €10\.74 to €24\.30 from inside the EU and €15\.74 to €36\.50 from outside it\. The JLC3DP cart is €14\.37 to €20\.25 from outside the EU, before shipping\.$/m);
  // A part printed at home is not one to order by hand: it is named apart, with its filament.
  const home = { ...ho.parts[1], madeBy: "3D print, at home", price: "$0.84 of filament, printed at home" };
  assert.match(g3({ ...ho, parts: [ho.parts[0], home] }),
    /^The made parts, to order by hand from `fab\/order\/README\.md`: Case top \/ switch plate, \$6\.00 at Craftcloud, an estimate\. To print at home, from each one's `ORDER\.md`: Case bottom tray, \$0\.84 of filament\./m);
  assert.match(g3({ ...ho, parts: [home], italy: undefined }), /^The made parts, to print at home, from each one's `ORDER\.md`: Case bottom tray, \$0\.84 of filament\.$/m);
  // Why none is written: how many, the first by its name (the rest of it is on the page), and the page lists them all.
  assert.match(g3({ ...ho, problems: ["check lid-ok fails: ok is 0", "the whole-product check: it fails clearance", "three", "four"], parts: [] }),
    /^No order sheets for the made parts yet: `sprue handoff macropad-unrecorded` writes none while 4 problems stand \(the first: check lid-ok fails\)\. The page lists them under Source\.$/m);
  assert.match(g3({ ...ho, problems: ["the whole-product check: the whole product fails clearance, function: base-top is 0.15 mm from junction"], parts: [] }),
    /while 1 problem stands \(the whole-product check\)\. The page lists it under Source\.$/m);
  // A part's own problem is named by the part and what is wrong, not the line id alone.
  const named = (p: string) => g3({ ...ho, problems: [p], parts: [] }).match(/while 1 problem stands \((.*)\)\. The page lists it under Source\.$/m)?.[1];
  assert.equal(named("top: fab/top.stl is not made yet: run sprue cad"), "top: fab/top.stl is not made yet");
  assert.equal(named("top: fab/top.stl: exported from an earlier design (cad/top.py changed since): run sprue cad"),
    "top: fab/top.stl: exported from an earlier design (cad/top.py changed since)");
  assert.equal(named("bom.json: top: spec must be an object of the line's figures ({} for none), not null"),
    "bom.json: top: spec must be an object of the line's figures ({} for none), not null");
  assert.equal(named("bom.json: line 2: file must be a path in the product, as text, not 5"), "bom.json: line 2: file must be a path in the product, as text, not 5");
  // No bracket left open.
  assert.equal(named("pipeline/fx.json can't be read (SyntaxError: Unexpected end of JSON input)"), "pipeline/fx.json can't be read (SyntaxError: Unexpected end of JSON input)");
  // A product with no made part has no hand-off to name.
  assert.doesNotMatch(g3(undefined), /order sheets|fab\/order/);
});

test("the Try this card names a shop as leaving the order only where nothing is bought or made there, a board fab as only making its board then, and moves only to the picked shop", () => {
  const offer = (supplier: string, usd: number) => ({ supplier, sku: supplier, unitUsd: usd, orderQty: 1, orderUsd: usd, stock: 100, leadDays: 3,
    url: "https://example.com", source: "snapshot", capturedAt: "2026-11-21" });
  const ex = (lines: unknown[], shipping: Record<string, number>) => ({ slug: "t", lines, shipping, totals: { batchUsd: 0 } }) as unknown as Explorer;
  const buy = (id: string, offers: [string, number][], chosen = 0) => ({ id, name: id, process: "buy", options: offers.map(([s, usd]) => offer(s, usd)), chosen });
  // Craftcloud prints the lid and sells the screws at $2: Bolts and Nuts' at $0.44 cost $7.39 more with its $8.95
  // shipping, and Craftcloud, still printing the lid, saves none (the card said it saved its $10).
  const lid = { id: "lid", name: "lid", process: "print", options: [], chosen: -1,
    made: { supplier: "Craftcloud", sku: "PETG", orderQty: 1, orderUsd: 6, leadDays: 5, mode: "estimate", basis: "" } };
  const stays = tryIt(ex([lid, buy("screws", [["Bolts and Nuts", 0.44], ["Craftcloud", 2]], 1)], { Craftcloud: 10, "Bolts and Nuts": 8.95 }));
  assert.deepEqual(stays,
    { line: "screws", lineId: "screws", from: "Craftcloud", to: "Bolts and Nuts", partDelta: -1.56, totalDelta: 7.39, newTotal: 25.39, leaves: undefined, joins: 8.95, moves: undefined });
  assert.deepEqual(tryWhy(stays!), ["Bolts and Nuts adds $8.95 of shipping"]);
  // A pick of X's a moves b to Z, a third shop: the card has no words for that, so it shows b at Z instead (it said the
  // requote bought b at X too).
  assert.deepEqual(tryIt(ex([buy("a", [["P", 1], ["X", 1.5]]), buy("b", [["P", 1], ["Z", 1.5]])], { P: 2, X: 1.5, Z: 1.2 })),
    { line: "b", lineId: "b", from: "P", to: "Z", partDelta: 0.5, totalDelta: 1.7, newTotal: 5.7, leaves: undefined, joins: 1.2, moves: undefined });
  // A pick of X's a moves b to X, the picked shop, too: the card says so (P leaves, X joins), as the site's Ponder card
  // does with Pololu's screws.
  const both = tryIt(ex([buy("a", [["P", 1], ["X", 1.5]]), buy("b", [["P", 1], ["X", 1.2]])], { P: 2, X: 2 }));
  assert.deepEqual(both, { line: "a", lineId: "a", from: "P", to: "X", partDelta: 0.5, totalDelta: 0.7, newTotal: 4.7, leaves: 2, joins: 2, moves: ["b"] });
  assert.deepEqual(tryWhy(both!), ["the requote buys the b there too", "P leaves the order, which saves its $2.00 shipping", "X adds $2.00 of shipping"]);
  // P makes the board, whose shipping is in its price, and sells the screws: the order pays P's $4 for the screws alone,
  // so a pick of X's saves P's $4, P then only making the board (the card said P left the order).
  const board = { id: "board", name: "board", process: "pcb", options: [], chosen: -1, shipsFree: true,
    made: { supplier: "P", sku: "board", orderQty: 1, orderUsd: 5, leadDays: 5, mode: "estimate", basis: "" } };
  const boardFab = tryIt(ex([board, buy("screws", [["P", 1], ["X", 1.2]])], { P: 4, X: 4.5 }));
  assert.deepEqual(boardFab,
    { line: "screws", lineId: "screws", from: "P", to: "X", partDelta: 0.2, totalDelta: 0.7, newTotal: 10.7, leaves: 4, keeps: ["board"], joins: 4.5, moves: undefined });
  assert.deepEqual(tryWhy(boardFab!), ["P's $4.00 shipping comes off, as P then only makes the board, whose price includes its shipping", "X adds $4.50 of shipping"]);
  // With the board made at JLCPCB, P leaves the order.
  const elsewhere = tryIt(ex([{ ...board, made: { ...board.made, supplier: "JLCPCB" } }, buy("screws", [["P", 1], ["X", 1.2]])], { P: 4, X: 4.5 }));
  assert.deepEqual([elsewhere?.leaves, elsewhere?.keeps, tryWhy(elsewhere!)], [4, undefined, ["P leaves the order, which saves its $4.00 shipping", "X adds $4.50 of shipping"]]);
  // With a daughter board at P too, P then makes both.
  const two = tryIt(ex([board, { ...board, id: "daughter", name: "daughter board" }, buy("screws", [["P", 1], ["X", 1.2]])], { P: 4, X: 4.5 }));
  assert.deepEqual([two?.keeps, tryWhy(two!)[0]], [["board", "daughter board"],
    "P's $4.00 shipping comes off, as P then only makes the board and the daughter board, whose price includes its shipping"]);
  // An order the quote made before 2026-11-22, when it printed a lid at JLC3DP only where a line rode in its parcel, as
  // an explorer.json written then holds it: it holds only with a line riding there (needsRider), JLCMC's nut, so a pick
  // of Z's buys JLCMC's washer to ride, a third shop, so no card. Without the rider search the card said the total went
  // to $30.23, keeping Adafruit's washer, $0.50 less than that quote's `sprue pick` gave; with no rider needed, it does.
  // (The quote now prints the lid at JLC3DP whatever rides there, and `sprue pick` quotes that pick at $30.23.)
  const lid3 = { ...lid, made: { ...lid.made, supplier: "JLC3DP", orderUsd: 9.73 } };
  const rider = { ...ex([lid3, buy("cap", [["Adafruit", 2]]), buy("washer", [["Adafruit", 1], ["JLCMC", 1.5]]), buy("nut", [["Z", 0.5], ["JLCMC", 1]], 1)],
    { JLC3DP: 3, Adafruit: 5, JLCMC: 0, Z: 9 }), shipsWith: { JLCMC: "JLC3DP" }, needsRider: "JLC3DP", riders: ["JLCMC"] } as Explorer;
  assert.equal(tryIt(rider), undefined);
  const plain = tryIt({ ...rider, needsRider: undefined, riders: undefined });
  assert.deepEqual(plain,
    { line: "nut", lineId: "nut", from: "JLCMC", to: "Z", partDelta: -0.5, totalDelta: 8.5, newTotal: 30.23, leaves: 0, joins: 9, moves: undefined });
  // Where the search for the ways of making the made parts a pick could make the cheapest stopped short, the same pick
  // may come to more than `sprue pick` quotes for it: no card.
  assert.equal(tryIt({ ...rider, needsRider: undefined, riders: undefined, waysCut: true }), undefined);
  // Nor past eight shops quoting the made parts, where the swap's own search for the cheapest set of them may stop at its
  // limit and quote more.
  assert.equal(tryIt({ ...rider, needsRider: undefined, riders: undefined, setsSearched: true }), undefined);
  // JLCMC's $0 coming off is no reason: the card said it saved its $0.00 shipping.
  assert.deepEqual(tryWhy(plain!), ["Z adds $9.00 of shipping"]);
  // Where Craftcloud prints the lid for $6 and $3 shipping (explorer.json ways), the pick of Z's nut makes it there, as
  // `sprue pick` would: $26.50, not $30.23. The card has no words for a part made elsewhere: no card.
  const moving = { ...rider, needsRider: undefined, riders: undefined, lines: [{ ...lid3, fabs: [{ ...lid.made, orderUsd: 6 }, lid3.made] }, ...rider.lines.slice(1)], quoteWay: 0,
    // The second way's shipping, as explorer.json keeps it, is what differs from the quote's way's: Craftcloud's $3 for
    // the lid, JLCMC's $8 now it rides nowhere, and no JLC3DP.
    ways: [{ at: [1, -1, -1, -1], moves: 1, shipping: rider.shipping, shipsWith: rider.shipsWith }, { at: [0, -1, -1, -1], moves: 0, shipping: { Craftcloud: 3, JLCMC: 8, JLC3DP: null } }] } as Explorer;
  assert.deepEqual([requote(moving, new Map([[3, 0]])).total, requote(moving, new Map([[3, 0]])).way, tryIt(moving)], [26.5, 1, undefined]);
  assert.deepEqual(tryWhy({ ...plain!, leaves: 2 }), ["JLCMC leaves the order, which saves its $2.00 shipping", "Z adds $9.00 of shipping"]);
  assert.deepEqual(tryWhy({ ...plain!, joins: 0 }), []);
  assert.deepEqual(tryWhy({ ...plain!, leaves: undefined, joins: undefined, moves: ["washer", "cap"] }), ["the requote buys the washer and the cap there too"]);
});

test("the site's client component bundles no module that needs Node: it takes example.ts's types only, and the Try this words from try-it.ts", () => {
  // Every module WorkedExample.tsx imports for its values, and every one they import in turn (`import type` is
  // erased; CSS and React are left out), must import nothing from node:, which the browser bundle can't hold: next
  // build failed when the component took tryWhy from example.ts, which reads the product's files.
  const resolve = (from: string, spec: string) => {
    const base = spec.startsWith("@/") ? join(root, "src", spec.slice(2)) : join(dirname(from), spec);
    return ["", ".ts", ".tsx", ".js", ".mjs"].map((x) => base + x).find((f) => existsSync(f) && !f.endsWith("/"))!;
  };
  const seen = new Map<string, string[]>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    const src = readFileSync(file, "utf8");
    const specs = [...src.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^;"]*?\sfrom\s+)?"([^"]+)"/gm)].map((m) => m[1]);
    seen.set(file, specs.filter((s) => s.startsWith("node:")));
    for (const s of specs) if ((s.startsWith(".") || s.startsWith("@/")) && !s.endsWith(".css")) walk(resolve(file, s));
  };
  walk(join(root, "src", "components", "WorkedExample.tsx"));
  const rel = (f: string) => f.slice(root.length + 1);
  assert.ok(seen.has(join(root, "src", "lib", "try-it.ts")), "try-it.ts is bundled");
  assert.ok(!seen.has(join(root, "src", "lib", "example.ts")), "example.ts is not");
  assert.deepEqual([...seen].filter(([, n]) => n.length).map(([f, n]) => `${rel(f)}: ${n.join(", ")}`), []);
});
