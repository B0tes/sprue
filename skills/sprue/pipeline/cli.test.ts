// The command line itself: what it says before any command runs. Run with
//   node --test skills/sprue/pipeline/cli.test.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { phaseSetsCut, SETS_CUT } from "./stages/quote.ts";

const SPRUE = join(import.meta.dirname, "..", "bin", "sprue");
/** `sprue where` with this environment's variables but its DISTINTA_* ones, and `env` on top. */
const where = (env: Record<string, string>) => {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("DISTINTA_")));
  return spawnSync(SPRUE, ["where"], { encoding: "utf8", env: { ...clean, ...env } as NodeJS.ProcessEnv });
};

test("a DISTINTA_* variable, from before the rename, gets a one-line warning that only SPRUE_* is read", () => {
  const one = where({ DISTINTA_OFFLINE: "1" });
  assert.equal(one.status, 0);
  assert.equal(one.stderr, "⚑ DISTINTA_OFFLINE is set, and Sprue (Distinta before the rename) reads only SPRUE_*: set SPRUE_OFFLINE instead\n");
  assert.match(one.stdout, /^pipeline: /);
  const two = where({ DISTINTA_PYTHON: "/nonexistent/python", DISTINTA_OFFLINE: "1" });
  assert.match(two.stderr, /^⚑ DISTINTA_OFFLINE and DISTINTA_PYTHON are set, .*: set SPRUE_OFFLINE and SPRUE_PYTHON instead\n$/);
  assert.equal(where({}).stderr, "");
});

test("the usage lists the four stages in order, sprue inspect under Inspect, and inspect takes a product", () => {
  const help = spawnSync(SPRUE, ["help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  const heads = help.stdout.split("\n").filter((l) => / \(stage \d\):$/.test(l)).map((l) => l.trim());
  assert.deepEqual(heads, ["design (stage 1):", "inspect (stage 2):", "source (stage 3):", "build (stage 4):"]);
  const inspect = help.stdout.slice(help.stdout.indexOf("inspect (stage 2):"), help.stdout.indexOf("source (stage 3):"));
  assert.match(inspect, /^ {2}sprue system <slug> /m);
  assert.match(inspect, /^ {2}sprue inspect <slug> /m);
  const source = help.stdout.slice(help.stdout.indexOf("source (stage 3):"), help.stdout.indexOf("build (stage 4):"));
  assert.match(source, /^ {2}sprue handoff <slug> +fab\/order\/: .*never uploads, quotes or orders$/m);
  assert.match(help.stdout, /^ {2}sprue state <slug> +the four gates: design, inspect, source, build$/m);
  const bare = spawnSync(SPRUE, ["inspect"], { encoding: "utf8" });
  assert.equal(bare.status, 1);
  assert.match(bare.stdout, /^inspect needs a product slug\n/);
});

test("past eight quoting shops, `sprue quote` and `sprue pick` say of order A or B alone that its search for the cheapest set of shops stopped", () => {
  // Twelve shops quote two CNC parts, two units with the first one built first (orders A and B, A's shipping its own).
  // With the search's limit at 31 of its bounds and sets visited (set before cli.ts runs, as tests lower it), the one
  // order's search ends, at $63.61 as with no limit, and order A's stops at $52.54, where it would come to $51.08: the
  // flag is A's, not the quote's. At 0 every search stops, and `sprue quote` and `sprue pick` say so of each.
  const tmp = mkdtempSync(join(tmpdir(), "sprue-sets-"));
  try {
    const dir = join(tmp, "products", "split");
    mkdirSync(dir, { recursive: true });
    const SPEC = { material: "aluminium 6061-T6" };
    const quoteOf = (supplier: string, part: string, t: number) => ({ supplier, sku: `${supplier}-${part}`, url: "https://example.com/q",
      priceBreaks: [{ qty: 1, shopTotal: t, unitUsd: t }, { qty: 2, shopTotal: Math.round(t * 170) / 100, unitUsd: Math.round(t * 85) / 100 }],
      stock: "unknown", leadDays: 9, source: "snapshot", capturedAt: "2026-11-25", shopQuote: { part: `fab/${part}.stl`,
        sha256: "a5707be7fcb55fdd63eac5350d24f23281fdeaa395ea42ee9587ca5b1876b078", spec: SPEC, currency: "USD", vat: "excluded", expires: "not stated" } });
    const L0 = { Q0: 32.3, Q1: 22.65, Q2: 24.71, Q3: 32.08, Q5: 37.92, Q6: 39.39, Q7: 24.14, Q8: 20.44, Q9: 33.64, Q11: 18.08 };
    const L1 = { Q0: 26.42, Q1: 11.82, Q2: 28.71, Q3: 18.35, Q4: 26.7, Q5: 14.4, Q6: 38.61, Q7: 35.58, Q8: 37.64, Q10: 20.5, Q11: 15.59 };
    const offers = { L0: Object.entries(L0).map(([s, t]) => quoteOf(s, "L0", t)), L1: Object.entries(L1).map(([s, t]) => quoteOf(s, "L1", t)),
      b0: Object.entries({ Q0: 0.56, Q6: 1.18, V: 4.52, W: 1.2 }).map(([s, unitUsd]) => ({ supplier: s, sku: `${s}-b0`, mpn: "M-b0", url: "https://example.com/s",
        priceBreaks: [{ qty: 1, unitUsd }], stock: 100, leadDays: 3, source: "snapshot", capturedAt: "2026-11-25" })) };
    const shipping = { Q0: 13.17, Q1: 1.35, Q2: 19.13, Q3: 9.63, Q4: 13.76, Q5: 19.66, Q6: 15.35, Q7: 9.29, Q8: 0.11, Q9: 10.09, Q10: 17.08, Q11: 9.21, V: 7.83, W: 4.91 };
    const first = { Q0: 9.97, Q1: 15.34, Q2: 0.08, Q3: 18.1, Q4: 11.1, Q5: 5.78, Q6: 7.24, Q7: 14.03, Q8: 4.79, Q9: 15.75, Q10: 1.44, Q11: 12.76 };
    const lines = [...["L0", "L1"].map((id) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` })),
      { id: "b0", name: "b0", role: "b0", process: "buy", qtyPerUnit: 1, spec: {}, mpn: "M-b0" }];
    writeFileSync(join(dir, "bom.json"), JSON.stringify({ slug: "split", units: 2, lines }));
    writeFileSync(join(dir, "catalog.json"), JSON.stringify({ shipping, shippingFirstArticle: first, offers }));
    writeFileSync(join(dir, "design.json"), JSON.stringify({ slug: "split", summary: "s", architecture: [], params: { firstArticleUnits: 1 }, assembly: [] }));
    writeFileSync(join(dir, "request.json"), JSON.stringify({ slug: "split", product: "split", brief: "b", units: 2, region: "EU" }));
    writeFileSync(join(dir, "checks.json"), JSON.stringify({ checks: [] }));
    // The limit is set in the module cli.ts imports, before it runs.
    const pre = join(tmp, "limit.mjs");
    writeFileSync(pre, `const { setSearch } = await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, "stages", "quote.ts")).href)});\n`
      + "if (process.env.SETS_MOST) setSearch.most = Number(process.env.SETS_MOST);\n");
    const run = (most: string | undefined, ...args: string[]) => spawnSync(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning",
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", pathToFileURL(pre).href, join(import.meta.dirname, "cli.ts"), ...args],
    { cwd: tmp, encoding: "utf8", env: { ...process.env, SETS_MOST: most ?? "" } });
    const flags = (out: string) => out.split("\n").filter((l) => l.includes("⚑ past eight")).map((l) => l.trim());
    const quotes = () => JSON.parse(readFileSync(join(dir, "quotes.json"), "utf8"));
    const whole = run(undefined, "quote", "split");
    assert.equal(whole.status, 0, whole.stderr);
    assert.match(whole.stdout, /quote: \$63\.61/);
    assert.match(whole.stdout, /order A \(1 unit\(s\)\): \$51\.08/);
    assert.deepEqual([flags(whole.stdout), quotes().setsCut, quotes().phases.map((p: { setsCut?: true }) => p.setsCut)], [[], undefined, [undefined, undefined]]);
    const cut = run("31", "quote", "split");
    assert.equal(cut.status, 0, cut.stderr);
    assert.match(cut.stdout, /quote: \$63\.61/);
    assert.match(cut.stdout, /order A \(1 unit\(s\)\): \$52\.54\b.*\n {4}⚑ /);
    assert.deepEqual([flags(cut.stdout), quotes().setsCut, quotes().phases.map((p: { setsCut?: true }) => p.setsCut)], [[`⚑ ${phaseSetsCut("A")}`], undefined, [true, undefined]]);
    const none = run("0", "quote", "split");
    assert.equal(none.status, 0, none.stderr);
    assert.deepEqual(flags(none.stdout), [`⚑ ${SETS_CUT}`, `⚑ ${phaseSetsCut("A")}`, `⚑ ${phaseSetsCut("B")}`]);
    const all = run("0", "pick", "split", "b0", "W");
    assert.equal(all.status, 0, all.stderr);
    assert.deepEqual(flags(all.stdout), [`⚑ ${SETS_CUT}`, `⚑ ${phaseSetsCut("A")}`, `⚑ ${phaseSetsCut("B")}`]);
    assert.deepEqual([quotes().setsCut, quotes().phases.map((p: { setsCut?: true }) => p.setsCut)], [true, [true, true]]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
