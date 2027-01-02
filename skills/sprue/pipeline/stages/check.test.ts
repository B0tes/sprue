// Tests of the printed-wall checks on the keypad as it is and as seeded faults v0 broke it: a case wall under the
// least wall the print shop takes fails and names its param, one under JLC3DP's figure for the part's size (its
// spec.bboxMm) is a person's call, and so is a skin, since no shop says whether its table holds for one; and on any
// product, every printed part is held or named for a person, a product's rules.ts holding its own walls the same way.
// And of each check's scope: a part on its own (Design's gate) or the parts together (Inspect's); and of the power,
// standards and parts-list checks on any product. Run them with
//   node --test skills/sprue/pipeline/stages/check.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { names } from "../faults.ts";
import type { Bom, Design } from "../types.ts";
import { FASTENER_WALL_MM, PRINT_WALLS, PROCESSES, printProcess, runChecks, type LocalRule, type Rule, type Wall, type WallOpts } from "./check.ts";

const examples = join(import.meta.dirname, "..", "..", "examples");
const read = <T>(slug: string, file: string) => JSON.parse(readFileSync(join(examples, slug, file), "utf8")) as T;
const keypad = read<Design>("macropad", "design.json"), keypadBom = read<Bom>("macropad", "bom.json");
type Line = Bom["lines"][number];

/** The keypad with some params changed (undefined takes one out) and its case lines changed, and its two wall checks.
 * A changed spec keeps the line's size (spec.bboxMm) unless it gives one. `lines` replaces the case lines altogether. */
function walls(params: Record<string, number | string | undefined> = {}, line: (l: Line) => Partial<Line> = () => ({}), lines?: (ls: Line[]) => Line[]) {
  const p: Design["params"] = { ...keypad.params };
  for (const [k, v] of Object.entries(params)) if (v === undefined) delete p[k]; else p[k] = v;
  const cases = keypadBom.lines.filter((l) => /^case-/.test(l.role)).map((l) => {
    const o = line(l);
    return { ...l, ...o, spec: o.spec ? { bboxMm: l.spec.bboxMm, ...o.spec } : l.spec };
  });
  const bom = { ...keypadBom, lines: [...keypadBom.lines.filter((l) => !/^case-/.test(l.role)), ...(lines ? lines(cases) : cases)] };
  const all = runChecks({ ...keypad, params: p }, bom);
  const get = (id: string) => all.checks.find((c) => c.id === id)!;
  return { walls: get("print-walls"), skins: get("print-skins"), all };
}
const walls_ = (...a: Parameters<typeof walls>) => walls(...a);
/** The case lines this size (spec.bboxMm), and the rest of `also` on them. */
const sized = (box: string, also: (l: Line) => Partial<Line> = () => ({})) => (l: Line) => ({ ...also(l), spec: { ...l.spec, ...also(l).spec, bboxMm: box } });

test("the keypad's walls and skins under JLC3DP's figure for its size are a person's call", () => {
  const { walls: w, skins: s } = walls();
  // The standoffs are over the 1.5 mm JLC3DP asks round fasteners, but under the 2 mm it asks of a wall this size.
  assert.equal(w.status, "flag");
  assert.equal(w.detail, "Standoff walls 1.8 mm (standoffOuterMm, screwClearanceMm) are under the 2 mm JLC3DP asks of FDM up to 100 mm long; case walls 2.4 mm (caseWallMm) and boss walls 2.1 mm (bossOuterMm, insertOuterMm) are thick enough (printed FDM; top and bot are 99.8 mm long): ask the print shop before ordering");
  assert.equal(s.status, "flag");
  assert.match(s.detail, /^The plate 1\.5 mm \(plateThicknessMm\), the skin over the controller 1 mm \(lidSkinOverControllerMm\) and the skin over the inserts 1 mm \(plateTopToPcbTopMm, insertLengthMm\) are under the 2 mm JLC3DP asks of FDM up to 100 mm long; the tray floor 2 mm \(trayFloorMm\) is thick enough/);
  assert.match(s.detail, /JLC3DP doesn't say whether its table holds for a horizontal skin: ask the print shop before ordering$/);
});

test("a case wall under the least wall the shop takes fails, naming the param seeded faults v0 thinned", () => {
  const { walls: w } = walls({ caseWallMm: 0.8, caseCornerMm: 2.2 });
  assert.equal(w.status, "fail");
  assert.match(w.detail, /^Case walls 0\.8 mm \(caseWallMm\) are under the 1 mm Craftcloud takes of FDM; standoff walls/);
  assert.ok(names(w.detail, "caseWallMm"), "the wall-thin fault expects caseWallMm");
  // The flagged walls beside it are named for the shop, so they don't read as failures too.
  assert.match(w.detail, /: ask the print shop about standoff walls before ordering$/);
  // Down to the shop's least wall is in: 1 mm passes it, and is under JLC3DP's 2 mm for a part this size.
  const one = walls({ caseWallMm: 1, standoffOuterMm: 7.4 }).walls;
  assert.match(`${one.status} ${one.detail}`, /^flag Case walls 1 mm \(caseWallMm\) are under the 2 mm JLC3DP asks of FDM up to 100 mm long; standoff walls 2 mm/);
  assert.equal(walls({ caseWallMm: 2, standoffOuterMm: 7.4 }).walls.status, "pass");
});

test("failures are said first, whatever order the walls are in", () => {
  // The boss walls are last in the list, but they fail, so they lead.
  assert.match(walls({ bossOuterMm: 5.8 }).walls.detail, /^Boss walls 0\.8 mm \(bossOuterMm, insertOuterMm\) are under the 1 mm Craftcloud takes of FDM; standoff walls 1\.8 mm/);
});

test("JLC3DP's column is the smallest each part's longest side fits in", () => {
  assert.match(walls({}, sized("66.8 x 125.8 x 6.6")).walls.detail, /^Case walls 2\.4 mm \(caseWallMm\), standoff walls 1\.8 mm \(standoffOuterMm, screwClearanceMm\) and boss walls 2\.1 mm \(bossOuterMm, insertOuterMm\) are under the 2\.5 mm JLC3DP asks of FDM up to 200 mm long/);
  // Parts 42 x 42 mm are in the 50 mm column, the smallest FDM has, whichever side is the longest.
  const small = walls({ caseWallMm: 1.5 }, sized("42 x 42 x 6.6"));
  assert.match(small.walls.detail, /^Case walls 1\.5 mm \(caseWallMm\) are under the 1\.6 mm JLC3DP asks of FDM up to 50 mm long; .*top and bot are 42 mm long/);
  assert.equal(walls({ caseWallMm: 1.6 }, sized("42 x 42 x 6.6")).walls.status, "pass");
  assert.equal(walls({ caseWallMm: 1.6 }, sized("6.6 x 42 x 42")).walls.status, "pass");
  assert.match(walls({ caseWallMm: 1.6 }, sized("6.6 x 42 x 51")).walls.detail, /^Case walls 1\.6 mm \(caseWallMm\) and standoff walls 1\.8 mm \(standoffOuterMm, screwClearanceMm\) are under the 2 mm JLC3DP asks of FDM up to 100 mm long/);
  // Each part by its own size, not the PCB's: a tray longer than the lid puts the walls in both in its column, and the
  // bosses in the lid alone in the lid's.
  const tall = walls({ caseWallMm: 2, standoffOuterMm: 7.4 }, (l) => (l.role === "case-bottom" ? sized("66.8 x 120 x 6")(l) : {})).walls;
  assert.match(tall.detail, /^Case walls 2 mm \(caseWallMm\) and standoff walls 2 mm \(standoffOuterMm, screwClearanceMm\) are under the 2\.5 mm JLC3DP asks of FDM up to 200 mm long; boss walls 2\.1 mm \(bossOuterMm, insertOuterMm\) are thick enough \(printed FDM; top is 99\.8 mm long, bot is 120 mm long\)/);
  assert.equal(walls({ pcbWidthMm: 38, pcbHeightMm: 300 }).walls.detail, walls().walls.detail);
});

test("on a case past JLC3DP's table every wall is a person's call, with no figure put in its mouth", () => {
  const big = walls({ caseWallMm: 2.6 }, sized("67.2 x 306.2 x 6.6"));
  assert.equal(big.walls.status, "flag");
  assert.match(big.walls.detail, /^Case walls 2\.6 mm \(caseWallMm\), standoff walls 1\.8 mm \(standoffOuterMm, screwClearanceMm\) and boss walls 2\.1 mm \(bossOuterMm, insertOuterMm\) are on a part longer than JLC3DP's FDM table goes \(2\.5 mm up to 200 mm, and thicker past that, it says\) \(printed FDM; top and bot are 306\.2 mm long\): ask the print shop before ordering$/);
  assert.doesNotMatch(`${big.walls.detail} ${big.skins.detail}`, /past 200 mm long/);
  assert.match(big.skins.detail, /^The plate 1\.5 mm \(plateThicknessMm\), .* the tray floor 2 mm \(trayFloorMm\) are on a part longer than JLC3DP's FDM table goes/);
  // A nylon lid on a PETG tray: each table is named with its own last figure.
  const mixed = walls({ caseWallMm: 2.6 }, sized("67.2 x 306.2 x 6.6", (l) => (l.role === "case-top" ? { spec: { material: "PA12", process: "MJF" } } : {}))).walls;
  assert.match(mixed.detail, /^Case walls 2\.6 mm \(caseWallMm\) and standoff walls 1\.8 mm \(standoffOuterMm, screwClearanceMm\) are on a part longer than JLC3DP's FDM table goes \(2\.5 mm up to 200 mm, and thicker past that, it says\); boss walls 2\.1 mm \(bossOuterMm, insertOuterMm\) are on a part longer than JLC3DP's MJF\/SLS table goes \(2 mm up to 200 mm/);
  // Beside a failure, walls flagged only for the part's size are named, not said to be under a figure.
  const failing = walls({ caseWallMm: 2.6, standoffOuterMm: 9, bossOuterMm: 5.8 }, sized("67.2 x 306.2 x 6.6")).walls;
  assert.match(`${failing.status} ${failing.detail}`, /^fail Boss walls 0\.8 mm .*: ask the print shop about case walls and standoff walls before ordering$/);
  assert.doesNotMatch(failing.detail, /under JLC3DP's figures/);
});

test("a wall round a fastener needs more than 1.5 mm, and JLC3DP's figure for its size, and the shop's least wall", () => {
  const at = walls({ standoffOuterMm: 6.4 }).walls;
  assert.equal(at.status, "flag");
  assert.match(at.detail, /^Standoff walls 1\.5 mm \(standoffOuterMm, screwClearanceMm\) are not over the 1\.5 mm JLC3DP asks round fasteners; case walls/);
  // 1.6 mm is over 1.5 mm, but under the 2 mm JLC3DP asks of a wall on a case this size.
  assert.match(walls({ standoffOuterMm: 6.6 }).walls.detail, /^Standoff walls 1\.6 mm \(standoffOuterMm, screwClearanceMm\) are under the 2 mm JLC3DP asks of FDM up to 100 mm long/);
  assert.equal(walls({ standoffOuterMm: 7.4 }).walls.status, "pass");
  assert.match(walls({ bossOuterMm: 5.8 }).walls.detail, /^Boss walls 0\.8 mm \(bossOuterMm, insertOuterMm\) are under the 1 mm Craftcloud takes of FDM/);
});

test("a skin under the shop's least wall fails, and the skins beside it under JLC3DP's are still the shop's call", () => {
  const s = walls({ plateThicknessMm: 0.9 }).skins;
  assert.equal(s.status, "fail");
  assert.match(s.detail, /^The plate 0\.9 mm \(plateThicknessMm\) is under the 1 mm Craftcloud takes of FDM; the skin over the controller/);
  assert.match(s.detail, /\. JLC3DP doesn't say whether its table holds for a horizontal skin: ask the print shop about the skin over the controller and the skin over the inserts before ordering$/);
  // With nothing flagged beside a failure there is nothing to ask the shop.
  const only = walls({ caseWallMm: 0.8, caseCornerMm: 2.2, standoffOuterMm: 7.4 }).walls;
  assert.match(`${only.status} ${only.detail}`, /^fail Case walls 0\.8 mm \(caseWallMm\) are under the 1 mm Craftcloud takes of FDM; standoff walls 2 mm .* are thick enough \(printed FDM; top and bot are [\d.]+ mm long\)$/);
});

test("a value is shown with the decimals it takes to be on the side of the limit it is", () => {
  assert.match(walls({ caseWallMm: 0.996 }).walls.detail, /^Case walls 0\.996 mm \(caseWallMm\) are under the 1 mm Craftcloud takes/);
  assert.match(walls({ caseWallMm: 1.996, standoffOuterMm: 7.4 }).walls.detail, /^Case walls 1\.996 mm \(caseWallMm\) are under the 2 mm JLC3DP asks/);
  assert.match(walls({ lidSkinOverControllerMm: 0.996 }).skins.detail, /^The skin over the controller 0\.996 mm \(lidSkinOverControllerMm\) is under the 1 mm/);
  // A wall of 1.502 mm is over the 1.5 mm round fasteners, and doesn't read as 1.5 mm.
  assert.match(walls({ standoffOuterMm: 6.404 }).walls.detail, /^Standoff walls 1\.502 mm \(standoffOuterMm, screwClearanceMm\) are under the 2 mm JLC3DP asks of FDM/);
  // A part 100.004 mm long is past the 100 mm column, and doesn't read as 100 mm.
  assert.match(walls({}, sized("66.8 x 100.004 x 6.6")).walls.detail, /up to 200 mm long.*top and bot are 100\.004 mm long/);
  // However close to the limit.
  assert.match(walls({ caseWallMm: 0.9999999 }).walls.detail, /^Case walls 0\.9999999 mm \(caseWallMm\) are under the 1 mm/);
  assert.match(walls({}, sized("66.8 x 100.0000005 x 6.6")).walls.detail, /top and bot are 100\.0000005 mm long/);
  assert.match(walls().walls.detail, /standoff walls 1\.8 mm .*top and bot are 99\.8 mm long/i);
});

test("each case part is held to its own process, a wall in two parts to the stricter", () => {
  const as = (spec: Record<string, string>) => printProcess({ ...keypadBom.lines[0], spec });
  assert.equal(as({ material: "ABS" }), "FDM");
  assert.equal(as({ material: "PA12", process: "MJF" }), "MJF/SLS");
  assert.equal(as({ material: "PA 12" }), "MJF/SLS");
  assert.equal(as({ material: "Tough resin" }), "SLA");
  assert.equal(as({ material: "PETG", process: "fff" }), "FDM");
  // Resins named after the plastic they act like are resins, with the word resin or without.
  for (const m of ["ABS-like resin", "PC-like resin", "ABS-Like White", "PC-like", "ABS Like White", "Siraya Tech Fast ABS-like", "Tough 2000 (ABS-like)", "Durable (PP-like)", "Flexible TPU-like"])
    assert.equal(as({ material: m }), "SLA", m);
  // A filament can be like something too, and stays a filament.
  for (const m of ["PLA (wood-like)", "TPU (rubber-like)", "PCTG (PETG-like)", "PLA Silk (metal-like)"]) assert.equal(as({ material: m }), "FDM", m);
  assert.equal(as({ material: "Marble-like PLA" }), undefined);
  // A nylon with anything after its grade but the word nylon is FDM at one shop, SLS or MJF at another and continuous
  // fibre at a third, so it needs its spec.process.
  for (const m of ["PA12-CF", "PA12 GB", "PA12 glass filled", "PA12+CF15", "PA12-GF30", "PA12 CF15", "PA12 CCF", "PA12-CCF", "PA12 CBF"]) assert.equal(as({ material: m }), undefined, m);
  assert.equal(as({ material: "PA12 nylon" }), "MJF/SLS");
  assert.equal(as({ material: "PA12-CF", process: "FDM" }), "FDM");
  // spec.process is a process's name, or two of the same process's, as shops spell them, and nothing else: anything
  // else about the print (a finish, inserts, a second process, a metal) goes in the line's notes, so such a line fails,
  // saying so, rather than being read as one of the plastic rows.
  const plastic: Record<string, string> = { FDM: "PETG", "MJF/SLS": "PA12", SLA: "Standard resin" };
  for (const [k, names] of PROCESSES) for (const n of names) assert.equal(as({ material: plastic[k], process: n.toLowerCase() }), k, n);
  for (const [p, is] of [["HP  MJF", "MJF/SLS"], ["HP_MJF", "MJF/SLS"], ["Fused deposition modeling (FDM)", "FDM"], ["HP MultiJet Fusion", "MJF/SLS"], ["HP MJF", "MJF/SLS"], ["Multi Jet Fusion", "MJF/SLS"], ["Multi-Jet Fusion", "MJF/SLS"], ["Selective laser sintering", "MJF/SLS"], ["SLS/MJF", "MJF/SLS"],
    ["Selective Laser Sintering (SLS)", "MJF/SLS"], ["FDM/FFF", "FDM"], ["Fused deposition", "FDM"], ["Fused deposition modelling (FDM)", "FDM"], ["Fused filament fabrication", "FDM"],
    ["fused-filament fabrication", "FDM"], ["Fused Layer Modeling (FLM)", "FDM"], [" fdm ", "FDM"], ["MSLA", "SLA"], ["Resin", "SLA"],
    ["FDM/SLA", undefined], ["FDM or selective laser sintering", undefined], ["SLS or FFF", undefined], ["FDM (SLA)", undefined], ["FDM/FFF/SLS", undefined],
    ["Binder jetting", undefined], ["MultiJet Printing (MJP)", undefined], ["Multi Jet Modeling", undefined], ["FGF", undefined], ["Fused granulate fabrication", undefined],
    ["Direct metal laser sintering", undefined], ["Metal SLS", undefined], ["DMLS", undefined], ["Selective laser melting", undefined], ["Metal FFF", undefined],
    ["Markforged Metal X (FFF)", undefined], ["Bound metal FFF", undefined], ["SLS métal", undefined], ["Metall-Lasersintern", undefined], ["FFF, 316L stainless", undefined],
    ["FFF, sintered", undefined], ["FDM, debound", undefined], ["FFF, kiln-fired", undefined], ["FFF, gesintert", undefined], ["FFF (copper)", undefined],
    ["FDM, metal M2.5 heat-set inserts", undefined], ["FDM with metal inserts", undefined], ["FDM, XTC-3D resin coated", undefined], ["FDM (metallic silver)", undefined],
    ["FDM, PLA", undefined], ["Bambu X1C, FDM", undefined], ["", "FDM"]])
    for (const material of is ? [plastic[is]] : Object.values(plastic)) assert.equal(as({ material, process: p! }), is, `${p} in ${material}`);
  // A plastic process holds only a plastic it prints: a metal or ceramic named by itself, with any process, is none.
  for (const [material, process, is] of [["Prusament PETG", "FDM", "FDM"], ["Copper-filled PLA", "FDM", "FDM"], ["Stainless steel PLA", "FDM", "FDM"], ["Glass-filled PA12", "SLS", "MJF/SLS"], ["PA2200", "SLS", "MJF/SLS"],
    // Makers' names: a prefix or a grade run into the plastic, and the plastics with trade names of their own.
    ["eSUN ePLA-Matte", "FDM", "FDM"], ["eSUN eTPU-95A", "FDM", "FDM"], ["eSUN eASA", "FDM", "FDM"], ["eSUN ePA-CF", "FDM", "FDM"], ["Prusament rPLA", "FDM", "FDM"], ["Proto-pasta HTPLA", "FDM", "FDM"],
    ["PolyFlex TPU95", "FDM", "FDM"], ["Bambu PAHT-CF", "FDM", "FDM"], ["Bambu PET-CF", "FDM", "FDM"], ["Fiberlogy Easy PET-G", "FDM", "FDM"], ["Bambu PPS-CF", "FDM", "FDM"], ["PolyMide CoPA", "FDM", "FDM"],
    ["Markforged Onyx", "FFF", "FDM"], ["Stratasys ABSplus-P430", "FDM", "FDM"], ["PA12CF", "FDM", "FDM"],
    ["BASF Ultrasint TPU01", "MJF", "MJF/SLS"], ["Ultrasint TPU88A", "SLS", "MJF/SLS"], ["Versatile Plastic", "SLS", "MJF/SLS"], ["EOS Alumide", "SLS", "MJF/SLS"], ["DuraForm GF", "SLS", "MJF/SLS"],
    ["Polyamid 12", "SLS", "MJF/SLS"], ["Poliammide 12", "MJF", "MJF/SLS"], ["Poliamida 12", "SLS", "MJF/SLS"], ["Nylon PA12", "MJF", "MJF/SLS"], ["HP 3D HR PA 12", "MJF", "MJF/SLS"],
    ["316L stainless steel", "Laser sintering", undefined], ["BASF Ultrafuse 316L", "FFF", undefined], ["Ti6Al4V", "SLS", undefined], ["Zirconia", "FFF", undefined], ["Quartz sand", "Laser sintering", undefined],
    ["acciaio", "SLS con polveri metalliche", undefined], ["", "FDM", undefined], ["Inconel 718", "SLS", undefined], ["Edelstahl 1.4404", "Lasersintern (Edelstahl)", undefined],
    ["Copper", "FFF", undefined], ["Porcelain", "FDM", undefined],
    ["colorFabb nGen", "FDM", "FDM"], ["colorFabb XT", "FDM", "FDM"], ["colorFabb HT", "FDM", "FDM"], ["Formfutura HDglass", "FDM", "FDM"], ["Formfutura ApolloX", "FDM", "FDM"],
    ["MatterHackers NylonX", "FDM", "FDM"], ["NylonG", "FDM", "FDM"], ["Polycarbonat", "FDM", "FDM"], ["Policarbonato", "FDM", "FDM"], ["Polypropylen", "MJF", "MJF/SLS"],
    ["Polipropilene", "SLS", "MJF/SLS"], ["Polipropileno", "FDM", "FDM"], ["Windform XT", "FDM", undefined],
    ["Stratasys Antero 800NA", "FDM", "FDM"], ["White Strong & Flexible", "SLS", "MJF/SLS"], ["EOS PrimePart PLUS", "SLS", "MJF/SLS"], ["Windform SP", "SLS", "MJF/SLS"],
    ["EOS CarbonMide", "SLS", "MJF/SLS"], ["Polyamid 6", "FDM", "FDM"], ["ecoPLA", "FDM", "FDM"], ["Polymaker Panchroma CoPE", "FDM", "FDM"], ["Polymaker PolySmooth", "FDM", "FDM"],
    ["co-polyester (colorFabb XT)", "FDM", "FDM"], ["Laser-sintered PA12", "SLS", "MJF/SLS"], ["Fire-retardant PLA", "FDM", "FDM"],
    // A metal or ceramic held in a plastic binder, or a part debound and fired after printing, names a plastic but
    // isn't one: no plastic row's least wall holds it.
    ["Copper Filamet (PLA binder)", "FFF", undefined], ["316L Stainless Filamet (PLA binder)", "FFF", undefined], ["Bronze Filamet", "FDM", undefined],
    ["Copper Filamet PLA", "FDM", undefined], ["316L, POM binder", "FFF", undefined], ["Kupfer-Filamet (PLA-Binder)", "FFF", undefined], ["Filamet cuivre (liant PLA)", "FFF", undefined],
    ["PLA, sintered", "FDM", undefined], ["Sintered copper (Copper Filamet, PLA binder)", "FFF", undefined], ["PLA, debound", "FDM", undefined], ["PLA, kiln-fired", "FFF", undefined],
    ["PLA, gesintert", "FFF", undefined], ["PLA fritté", "FFF", undefined], ["PA12 (binder)", "SLS", undefined], ["PLA binder, copper", "", undefined],
    ["Cuivre (liant PLA)", "FFF", undefined], ["Rame (legante PLA)", "FFF", undefined], ["PLA, entbindert", "FFF", undefined], ["PLA, déliantage", "FFF", undefined],
    ["PLA, de-binding", "FFF", undefined], ["PLA, furnace", "FFF", undefined], ["PLA, im Ofen", "FFF", undefined], ["PLA, in forno", "FFF", undefined],
    ["PLA, kiln", "FFF", undefined], ["PLA, fired", "FFF", undefined], ["Bronze powder in PLA binders", "FFF", undefined], ["PLA binding agent, bronze", "FFF", undefined],
    ["PLA-bound bronze", "FFF", undefined], ["PLA, de-bound", "FFF", undefined], ["Porcelain PLA, needs firing", "FFF", undefined], ["PLA, binder burnt out", "FDM", undefined], ["PLA, burnt out", "FDM", undefined], ["PLA, debinding step", "FFF", undefined],
    ["PLA + bronze, burnout", "FDM", undefined], ["PLA-Ton, im Brennofen", "FFF", undefined], ["PLA-Ton, gebrannt", "FFF", undefined], ["Kupfer in PLA-Bindemittel", "FFF", undefined],
    ["PLA céramique, cuit", "FFF", undefined], ["PLA céramique, cuisson", "FFF", undefined], ["PLA céramique, au four", "FFF", undefined], ["PLA cerámico, horno", "FFF", undefined],
    ["PLA cerámico, cocido", "FFF", undefined], ["PLA cerámico, cocción", "FFF", undefined], ["Cobre (aglutinante PLA)", "FFF", undefined], ["Cobre (ligante PLA)", "FFF", undefined],
    // A resin is cured in a UV oven; one of ceramic, metal or sand is fired, and an empty material is none.
    ["Tough resin, post-cured im UV-Ofen", "SLA", "SLA"], ["Formlabs Grey Resin", "DLP", "SLA"], ["Zirconia", "LCD", undefined], ["Formlabs Ceramic Resin", "SLA", undefined],
    ["Ceramic resin", "", undefined], ["316L in photopolymer binder", "DLP", undefined], ["Porcelite resin", "SLA", undefined], ["Alumina resin", "MSLA", undefined],
    ["Silica resin", "SLA", undefined], ["Sand resin", "SLA", undefined], ["Zirconia resin", "SLA", undefined], ["316L resin", "SLA", undefined], ["PETG", "SLA", undefined], ["Metal-filled resin", "SLA", undefined], ["Steel resin", "SLA", undefined], ["Stainless resin", "SLA", undefined],
    ["Copper resin", "SLA", undefined], ["Bronze resin", "SLA", undefined], ["Titanium resin", "SLA", undefined], ["Keramik-Resin", "SLA", undefined], ["", "SLA", undefined]])
    assert.equal(as({ material: material!, process: process! }), is, `${process} in ${material}`);
  // A plastic named first and like another is a filament, not a resin.
  for (const m of ["Tough PLA (ABS-like)", "CPE (PETG-like)", "PA12 (PP-like)", "Prusament PETG (PC-like)", "Generic PETG-like filament"]) assert.notEqual(as({ material: m }), "SLA", m);
  // Both parts in nylon: Craftcloud takes 0.8 mm, so a 0.9 mm wall is a person's call, not a failure.
  const nylon = walls({ caseWallMm: 0.9 }, () => ({ spec: { material: "PA12", process: "MJF" } }));
  assert.match(`${nylon.walls.status} ${nylon.walls.detail}`, /^flag Case walls 0\.9 mm \(caseWallMm\) and standoff walls 1\.8 mm \(standoffOuterMm, screwClearanceMm\) are under the 2 mm JLC3DP asks of MJF\/SLS up to 100 mm long/);
  // A nylon lid on a PETG tray: the case walls are in both, so FDM's 1 mm holds; the bosses are the lid's alone.
  const mixed = walls({ caseWallMm: 0.9, bossOuterMm: 6.0 }, (l) => (l.role === "case-top" ? { spec: { material: "PA12", process: "MJF" } } : {}));
  assert.match(mixed.walls.detail, /^Case walls 0\.9 mm \(caseWallMm\) are under the 1 mm Craftcloud takes of FDM; standoff walls 1\.8 mm \(standoffOuterMm, screwClearanceMm\) are under the 2 mm JLC3DP asks of FDM up to 100 mm long; boss walls 0\.9 mm \(bossOuterMm, insertOuterMm\) are not over the 1\.5 mm JLC3DP asks round fasteners/);
  assert.match(mixed.walls.detail, /\(printed MJF\/SLS and FDM; top and bot are 99\.8 mm long\)/);
});

test("a print the checks can't place, or whose process has no shop's least wall here, fails rather than passing", () => {
  const sla = walls({}, () => ({ spec: { material: "Standard resin", process: "SLA" } })).walls;
  assert.match(`${sla.status} ${sla.detail}`, /^fail Sprue has no print shop's least wall for SLA yet: add one, with its page, to PRINT_WALLS in pipeline\/stages\/check\.ts$/);
  assert.equal(walls({}, () => ({ spec: { material: "ABS-like resin" } })).walls.status, "fail");
  const odd = walls({}, (l) => ({ spec: { material: "Unobtainium" }, ...(l.role === "case-bottom" ? { process: "cnc" as const } : {}) })).walls;
  assert.match(`${odd.status} ${odd.detail}`, /^fail Can't tell how top is printed: give its spec\.process \(FDM, FFF, MJF, SLS or SLA\)$/);
  // A spec.process that is not a process's name (another process, two processes, a metal print, a finish) is to be
  // written as just the name, or added to both tables.
  const add = 'add its process, with its names and its shop\'s page, to PROCESSES \\(marked "fired" if its prints are debound, sintered or fired\\) and PRINT_WALLS in pipeline\\/stages\\/check\\.ts, and write one of those names in spec\\.process';
  for (const process of ["MultiJet Printing (MJP)", "Metal SLS", "Binder jetting", "FDM/SLA", "FDM, metal M2.5 heat-set inserts"]) {
    const not = walls({}, () => ({ spec: { material: "PA12", process } })).walls;
    const said = JSON.stringify(process).replace(/[().*+?/]/g, "\\$&");
    assert.match(`${not.status} ${not.detail}`, new RegExp(`^fail Top's spec\\.process ${said} is not the name of a process Sprue reads: if it is FDM, MJF, SLS or SLA, write just the name there \\(as in FDM, FFF, MJF, SLS, SLA or "Fused deposition modeling \\(FDM\\)"\\) and the rest in the line's notes; if it is a print in metal, ceramic or sand, one fired, sintered or debound after printing, or another process, ${add}; bot's spec\\.process`), process);
  }
  // A plastic process in a material it doesn't print, or in a metal or ceramic bound in a plastic, says which and what to do.
  const steel = walls({}, () => ({ spec: { material: "316L stainless steel", process: "Laser sintering" } })).walls;
  assert.match(`${steel.status} ${steel.detail}`, new RegExp(`^fail Top's spec\\.process "Laser sintering" is MJF\\/SLS, but its spec\\.material "316L stainless steel" names no material Sprue knows MJF\\/SLS prints: if it is one, write its plastic there \\(as in "PETG", "Onyx \\(nylon\\)" or "Grey resin"\\); if it is a plastic Sprue doesn't list, add it, with its shop's page for its least wall, to MJF\\/SLS's materials in PROCESSES in pipeline\\/stages\\/check\\.ts; if it is a metal, ceramic or sand, ${add}; bot`));
  const filamet = walls({}, () => ({ spec: { material: "Copper Filamet (PLA binder)", process: "FFF" } })).walls;
  assert.match(`${filamet.status} ${filamet.detail}`, new RegExp(`^fail Top's spec\\.material "Copper Filamet \\(PLA binder\\)" reads as a metal, ceramic or sand held in a plastic binder, or a part debound, sintered or fired after printing \\(it says "FILAMET"\\), which no FDM least wall holds: if it is a plastic part used as printed, leave that word out; if not, ${add}; bot`));
  // Following the refusal of "FFF, sintered" by moving the word to the notes still fails: the notes are read too.
  const notes = walls({}, () => ({ spec: { material: "Copper-filled PLA", process: "FFF" }, notes: "Debound and sintered after printing." })).walls;
  assert.match(`${notes.status} ${notes.detail}`, /^fail Top's notes "Debound and sintered after printing\." reads as .* \(it says "DEBOUND"\)/);
  // The notes also name the hardware in the part, so only words for the part itself being debound or fired count there.
  const noted = (spec: Record<string, string>, notes: string) => printProcess({ ...keypadBom.lines[0], spec, notes });
  for (const [spec, notes, is] of [[{ material: "PETG" }, "From the CAD (sprue cad).", "FDM"], [{ material: "PETG" }, "Sintered bronze bushing pressed in.", "FDM"],
    [{ material: "PETG", process: "FDM" }, "Lid held with M4 binding screws; the bosses are bound to warp, add a brim.", "FDM"],
    [{ material: "PA12", process: "MJF" }, "Two binding posts on the back; laser-sintered price from Craftcloud.", "MJF/SLS"],
    [{ material: "Grey resin", process: "SLA" }, "M3 metal heat-set inserts, stainless steel screws, copper tape inside.", "SLA"],
    [{ material: "Copper-filled PLA", process: "FFF" }, "Sintered after printing.", undefined], [{ material: "Copper-filled PLA", process: "FFF" }, "Printed, then sintered.", undefined],
    [{ material: "Porcelain PLA" }, "Kiln-fired at 1200 C.", undefined], [{ material: "PLA" }, "Binder burnt out in a furnace.", undefined]] as const)
    assert.equal(noted(spec, notes), is, notes);
  for (const notes of ["Debound.", "Debinding step.", "Entbindert.", "Déliantage.", "Kiln.", "Furnace.", "Fired.", "Firing.", "Burnout.", "Burnt out.", "Gebrannt.", "Cuisson.", "Cocción."])
    assert.equal(noted({ material: "PLA", process: "FFF" }, notes), undefined, notes);
  assert.match(walls({}, () => ({ spec: { material: "PLA, sintered", process: "FFF" } })).walls.detail, /^Top's spec\.material "PLA, sintered" reads as .* \(it says "SINTERED"\)/);
  assert.match(walls({}, () => ({ spec: { material: "PLA, debound" } })).walls.detail, /^Top's spec\.material "PLA, debound" reads as .* \(it says "DEBOUND"\)/);
  assert.match(walls({}, () => ({ spec: { process: "FDM" } })).walls.detail, /^Top's spec\.process "FDM" is FDM, but the line has no spec\.material: give it; bot/);
  assert.notEqual(walls({}, () => ({ spec: { material: "PA12", process: "HP MJF" } })).walls.status, "fail");
  // A case that is machined is not the print checks' to hold.
  const cnc = walls({}, () => ({ process: "cnc" as const }));
  assert.deepEqual([cnc.walls.status, cnc.walls.detail], ["pass", "No line is printed"]);
  assert.deepEqual([cnc.skins.status, cnc.skins.detail], ["pass", "No line with role case-top or case-bottom is printed"]);
  // A printed part of it that isn't the lid or the tray, beside a machined lid and tray, is named for a person: no
  // wall here is its, which is not the same as thick enough.
  const gasket = walls({}, () => ({ process: "cnc" as const }), (ls) => [...ls, { ...ls[0], id: "gasket", role: "case-gasket", process: "print" }]);
  assert.deepEqual([gasket.walls.status, gasket.walls.detail], ["flag", "Gasket (role case-gasket) is printed, but no wall of it is held here: a person checks its walls, or a rule with the id print-walls in the product's rules.ts holds them with walls()"]);
  assert.equal(gasket.skins.status, "pass");
});

test("a process or a plastic added to the tables, as the fails say, is found, a metal or a ceramic one too", () => {
  const as = (material: string, process: string) => printProcess({ ...keypadBom.lines[0], spec: { material, process } });
  const fdm = PROCESSES[0];
  PROCESSES.push(["DMLS", ["DMLS", "DIRECT METAL LASER SINTERING", "METAL LASER SINTERING"]], ["Metal FFF", ["METAL FFF"], /\b(316L|COPPER)\b/i, "fired"], ["Ceramic FFF", ["CERAMIC FFF"], undefined, "fired"],
    ["FGF", ["FGF"], /\b(PLA|PETG)\b/i]);
  PRINT_WALLS.DMLS = { min: 0.4, minFrom: "a test", bySize: [[200, 1.0]] };
  try {
    assert.equal(as("316L", "DMLS"), "DMLS");
    assert.equal(as("316L", "Direct metal laser sintering"), "DMLS");
    // Following the refusals: name the added process in spec.process, and its row holds the line alone.
    assert.equal(as("316L", "Laser sintering"), undefined);
    assert.equal(as("316L", "Metal laser sintering"), "DMLS");
    assert.equal(as("Copper Filamet (PLA binder)", "FFF"), undefined);
    assert.equal(as("Copper Filamet (PLA binder)", "Metal FFF"), "Metal FFF");
    assert.equal(as("Zirconia", "FFF"), undefined);
    assert.equal(as("Zirconia", "Ceramic FFF"), "Ceramic FFF");
    assert.equal(as("316L (POM binder)", "Metal FFF"), "Metal FFF");
    // A process added unmarked is a plastic one: a binder or firing in its material or notes still fails.
    assert.equal(as("PETG pellets", "FGF"), "FGF");
    assert.equal(as("Copper Filamet (PLA binder)", "FGF"), undefined);
    assert.equal(printProcess({ ...keypadBom.lines[0], spec: { material: "PLA", process: "FGF" }, notes: "Kiln-fired." }), undefined);
    assert.equal(as("316L (POM binder)", "DMLS"), undefined);
    assert.equal(as("POM (acetal)", "FDM"), undefined);
    PROCESSES[0] = [fdm[0], fdm[1], new RegExp(`${fdm[2]!.source}|\\bPOM\\b`, "i")];
    assert.equal(as("POM (acetal)", "FDM"), "FDM");
    const thin = walls({ caseWallMm: 0.3 }, () => ({ spec: { material: "316L", process: "DMLS" } })).walls;
    assert.match(`${thin.status} ${thin.detail}`, /^fail Case walls 0\.3 mm \(caseWallMm\) are under the 0\.4 mm a test takes of DMLS/);
    assert.equal(walls({ caseWallMm: 1.2 }, () => ({ spec: { material: "316L", process: "DMLS" } })).walls.status, "pass");
  } finally {
    PROCESSES[0] = fdm;
    PROCESSES.splice(-4);
    delete PRINT_WALLS.DMLS;
  }
});

test("a printed part under other roles is named for a person rather than passing as not printed", () => {
  // One printed shell, called case, with a 0.5 mm wall: caseWallMm, a keypad name, holds only the keypad's lid and
  // tray, so it pulls in no failure here, and the shell is still named.
  const one = walls({ caseWallMm: 0.5 }, () => ({}), (ls) => [{ ...ls[0], role: "case" }]);
  assert.deepEqual([one.walls.status, one.walls.detail], ["flag", "Top (role case) is printed, but no wall of it is held here: a person checks its walls, or a rule with the id print-walls in the product's rules.ts holds them with walls()"]);
  // Whatever the roles are called.
  const lidTray = walls({ caseWallMm: 0.5 }, () => ({}), (ls) => [{ ...ls[0], role: "lid" }, { ...ls[1], role: "tray" }]);
  assert.match(`${lidTray.walls.status} ${lidTray.walls.detail}`, /^flag Top \(role lid\) and bot \(role tray\) are printed, but no wall of them is held here: a person checks their walls/);
  // The keypad's skins are its lid's (the plate and the skins over the controller and the inserts) and its tray's floor:
  // with its lid called otherwise, the plate's param holds nothing and the tray's floor is still held; with neither
  // lid nor tray, the check doesn't hold the product; with both machined, it has nothing printed to hold.
  const enclosure = walls({ plateThicknessMm: 0.4 }, () => ({}), (ls) => [{ ...ls[0], role: "enclosure" }, ls[1]]);
  assert.match(`${enclosure.skins.status} ${enclosure.skins.detail}`, /^pass The tray floor 2 mm \(trayFloorMm\) is thick enough/);
  const shell = walls({ plateThicknessMm: 0.4 }, () => ({}), (ls) => [{ ...ls[0], role: "enclosure" }]);
  assert.deepEqual([shell.skins, shell.all.skipped!.find((x) => x.id === "print-skins")!.why], [undefined, "bom.json has no line with role case-top or case-bottom"]);
  assert.equal(walls({ plateThicknessMm: 0.4 }, () => ({ process: "cnc" })).skins.detail, "No line with role case-top or case-bottom is printed");
  // Beside walls it holds, a printed line none of them is in is named after them, and makes a pass a flag.
  const knob = walls({ caseWallMm: 2, standoffOuterMm: 7.4 }, () => ({}), (ls) => [...ls, { ...ls[0], id: "knob", role: "knob" }]).walls;
  assert.equal(knob.status, "flag");
  assert.match(knob.detail, /are thick enough \(printed FDM; top and bot are 99\.8 mm long\)\. Knob \(role knob\) is printed, but no wall of it is held here: a person checks its walls, or a rule with the id print-walls in the product's rules\.ts holds them with walls\(\)$/);
  const failing = walls({ caseWallMm: 0.8 }, () => ({}), (ls) => [...ls, { ...ls[0], id: "knob", role: "knob" }]).walls;
  assert.match(`${failing.status} ${failing.detail}`, /^fail Case walls 0\.8 mm .*: ask the print shop about standoff walls before ordering\. Knob \(role knob\) is printed/);
});

test("a printed tray with none of the params of its skins is a person's call, not a case that isn't printed", () => {
  const s = walls({ trayFloorMm: undefined }, (l) => (l.role === "case-top" ? { process: "cnc" as const } : {})).skins;
  assert.deepEqual([s.status, s.detail], ["flag", "Bot (role case-bottom) is printed, but design.json has no trayFloorMm, so no skin of it is held here: a person checks its skins, or a rule with the id print-skins in the product's rules.ts holds them with walls()"]);
  // With its param, the floor is held.
  assert.match(walls({}, (l) => (l.role === "case-top" ? { process: "cnc" as const } : {})).skins.detail, /^The tray floor 2 mm \(trayFloorMm\) is thick enough/);
});

test("a wall param or a part's size that isn't a number fails, naming it, rather than passing as thick enough", () => {
  const thin = walls({ caseWallMm: "0.8 mm" }).walls;
  assert.deepEqual([thin.status, thin.detail], ["fail", 'caseWallMm is "0.8 mm", not a number of mm']);
  assert.equal(walls({ insertOuterMm: "4.2 mm", screwClearanceMm: "" }).walls.detail, 'screwClearanceMm is "", insertOuterMm is "4.2 mm", not numbers of mm');
  assert.equal(walls({ insertOuterMm: "4.2 mm" }).walls.status, "fail");
  // The size is each part's own, so the PCB's no longer counts; a part with no size, or one that isn't three sides,
  // fails, naming it and what to copy there.
  assert.equal(walls({ pcbWidthMm: "61 mm" }).walls.detail, walls().walls.detail);
  const none = walls({}, (l) => (l.role === "case-top" ? { spec: { ...l.spec, bboxMm: undefined } } : {})).walls;
  assert.deepEqual([none.status, none.detail], ["fail", 'Top has no spec.bboxMm: copy the size sprue cad prints for it there (as in "66.8 x 99.8 x 6.6"), since JLC3DP\'s figures for a wall go by the part\'s size']);
  for (const bad of ["66.8 x 99.8", "66.8 by 99.8 by 6.6", "66.8 x 0 x 6.6", "big", [66.8, 99.8]]) {
    const odd = walls({}, sized(bad as string)).walls;
    assert.match(`${odd.status} ${odd.detail}`, /^fail Top's spec\.bboxMm .* is not a size in mm \(as in "66\.8 x 99\.8 x 6\.6", which sprue cad prints for it\); bot's/, JSON.stringify(bad));
  }
  // Written as sprue cad prints it, with mm, a times sign or as numbers, it is the same size.
  for (const box of ["66.8 x 99.8 x 6.6", "66.8mm x 99.8mm x 6.6mm", "66.8 \u00d7 99.8 \u00d7 6.6", "66.8X99.8X6.6", [66.8, 99.8, 6.6], ["66.8", "99.8", "6.6"]])
    assert.equal(walls({}, sized(box as string)).walls.detail, walls().walls.detail, JSON.stringify(box));
  assert.deepEqual([walls({ trayFloorMm: "thin" }).skins.status, walls({ trayFloorMm: "thin" }).skins.detail], ["fail", 'trayFloorMm is "thin", not a number of mm']);
  // A number written as a string is still that number.
  assert.equal(walls({ caseWallMm: "2.4" }).walls.detail, walls().walls.detail);
});

test("a wall with some of its params but not all fails, naming the one left out", () => {
  assert.deepEqual([walls({ insertOuterMm: undefined }).walls.status, walls({ insertOuterMm: undefined }).walls.detail],
    ["fail", "Can't hold boss walls: design.json has bossOuterMm but not insertOuterMm"]);
  assert.match(walls({ screwClearanceMm: undefined }).walls.detail, /^Can't hold standoff walls: design\.json has standoffOuterMm but not screwClearanceMm$/);
  assert.match(walls({ insertLengthMm: undefined }).skins.detail, /^Can't hold the skin over the inserts: design\.json has plateTopToPcbTopMm but not insertLengthMm$/);
  // With neither, the wall isn't the design's, and the rest are still held.
  const none = walls({ bossOuterMm: undefined, insertOuterMm: undefined }).walls;
  assert.equal(none.detail, "Standoff walls 1.8 mm (standoffOuterMm, screwClearanceMm) are under the 2 mm JLC3DP asks of FDM up to 100 mm long; case walls 2.4 mm (caseWallMm) are thick enough (printed FDM; top and bot are 99.8 mm long): ask the print shop before ordering");
});

test("a product with none of the keypad's case params skips its skins, and its printed parts are named for a person", () => {
  const ponder = runChecks(read<Design>("ponder", "design.json"), read<Bom>("ponder", "bom.json"));
  assert.deepEqual((ponder.skipped ?? []).filter((s) => s.id.startsWith("print-")).map((s) => s.id), ["print-skins"]);
  const w = ponder.checks.find((c) => c.id === "print-walls")!;
  assert.deepEqual([w.status, w.detail], ["flag", "Basetop (role case-base-top), basebot (role case-base-bottom), headtop (role case-head-top), headbot (role case-head-bottom), shutter (role lens-shutter) and diffuser (role light-diffuser) are printed, but no wall of them is held here: a person checks their walls, or a rule with the id print-walls in the product's rules.ts holds them with walls()"]);
  // A keypad's lid with none of the params of its walls is named with them; its tray is still held by its standoffs.
  const lid = walls({ caseWallMm: undefined, bossOuterMm: undefined, insertOuterMm: undefined }).walls;
  assert.deepEqual([lid.status, lid.detail], ["flag", "Standoff walls 1.8 mm (standoffOuterMm, screwClearanceMm) are under the 2 mm JLC3DP asks of FDM up to 100 mm long (printed FDM; bot is 99.8 mm long): ask the print shop before ordering. Top (role case-top) is printed, but design.json has no caseWallMm, bossOuterMm or insertOuterMm, so no wall of it is held here: a person checks its walls, or a rule with the id print-walls in the product's rules.ts holds them with walls()"]);
});

test("a param named as the keypad names it pulls in no keypad wall where that wall holds no part", () => {
  const ponder = read<Design>("ponder", "design.json"), bom = read<Bom>("ponder", "bom.json");
  const walls = (params: Design["params"], b = bom) => runChecks({ ...ponder, params: { ...ponder.params, ...params } }, b).checks.find((c) => c.id === "print-walls")!;
  // A heat-set insert's outer size, or a screw's clearance hole, without the rest of the keypad's boss or standoff.
  for (const extra of [{ insertOuterMm: 4.6 }, { screwClearanceMm: 3.4 }, { standoffOuterMm: 7, bossOuterMm: 8 }, { caseWallMm: 0.5 }])
    assert.equal(walls(extra).detail, walls({}).detail, JSON.stringify(extra));
  const machined = { ...bom, lines: bom.lines.map((l) => (l.process === "print" ? { ...l, process: "cnc" as const } : l)) };
  assert.deepEqual([walls({ insertOuterMm: 4.6 }, machined).status, walls({ insertOuterMm: 4.6 }, machined).detail], ["pass", "No line is printed"]);
  // On the keypad, where the boss walls hold the lid, the pair left out still fails.
  assert.match(walls_({ insertOuterMm: undefined }).walls.detail, /^Can't hold boss walls: design\.json has bossOuterMm but not insertOuterMm$/);
});

test("each printed part no wall holds is named with the params that would hold it, if any would", () => {
  const knobbed = (ls: Line[]) => [...ls, { ...ls[0], id: "knob", role: "knob" }];
  const w = walls_({ caseWallMm: undefined, bossOuterMm: undefined, insertOuterMm: undefined }, () => ({}), knobbed).walls;
  assert.match(w.detail, /\. Top \(role case-top\) is printed, but design\.json has no caseWallMm, bossOuterMm or insertOuterMm, so no wall of it is held here; knob \(role knob\) is printed, but no wall of it is held here: a person checks their walls, or a rule with the id print-walls in the product's rules\.ts holds them with walls\(\)$/);
});

test("a wall check says which parts its problems are about and which parts it held, for each part's order", () => {
  const k = runChecks(keypad, keypadBom).checks, get = (id: string) => k.find((c) => c.id === id)!;
  // The standoffs are the tray's; the plate and the skins over the controller and the inserts are the lid's.
  assert.deepEqual([get("print-walls").lines, get("print-walls").held], [["bot"], ["top", "bot"]]);
  assert.deepEqual([get("print-skins").lines, get("print-skins").held], [["top"], ["top", "bot"]]);
  // Thick enough everywhere: nothing to be about, both still held.
  const thick = walls_({ standoffOuterMm: 7.4 }).walls;
  assert.deepEqual([thick.status, thick.lines, thick.held], ["pass", undefined, ["top", "bot"]]);
  // A part no wall holds is what the flag is about, and is not held.
  const knob = walls_({ standoffOuterMm: 7.4 }, () => ({}), (ls) => [...ls, { ...ls[0], id: "knob", role: "knob" }]).walls;
  assert.deepEqual([knob.lines, knob.held], [["knob"], ["top", "bot"]]);
  const ponder = runChecks(read<Design>("ponder", "design.json"), read<Bom>("ponder", "bom.json")).checks.find((c) => c.id === "print-walls")!;
  assert.deepEqual([ponder.lines, ponder.held], [["basetop", "basebot", "headtop", "headbot", "shutter", "diffuser"], undefined]);
  // A failure is about the parts its wall is in.
  assert.deepEqual(walls_({ bossOuterMm: 5.8, standoffOuterMm: 7.4 }).walls.lines, ["top"]);
  assert.deepEqual(walls_({ insertOuterMm: undefined }).walls.lines, ["top"]);
});

test("a rule of a product's rules.ts holds its printed walls with the helpers the built-ins use", () => {
  const ponder = read<Design>("ponder", "design.json"), bom = read<Bom>("ponder", "bom.json");
  const rule: LocalRule = {
    id: "print-walls", title: "Printed walls are thick enough to print", scope: "part", needs: ["baseWallMm", "headWallMm", "usbCradleWallMm"],
    run: ({ p, walls: hold, printed }) => hold([
      { name: "base walls", from: ["baseWallMm"], mm: Number(p.baseWallMm), parts: printed("case-base-top"), many: true },
      { name: "head walls", from: ["headWallMm"], mm: Number(p.headWallMm), parts: printed("case-head-top", "case-head-bottom"), many: true },
      { name: "the USB cradle's walls", from: ["usbCradleWallMm"], mm: Number(p.usbCradleWallMm), parts: printed("case-base-bottom"), many: true },
    ]),
  };
  const w = runChecks(ponder, bom, [rule]).checks.find((c) => c.id === "print-walls")!;
  assert.equal(w.status, "flag");
  assert.equal(w.detail, "The USB cradle's walls 1.4 mm (usbCradleWallMm) are under the 2 mm JLC3DP asks of MJF/SLS up to 200 mm long; base walls 2.5 mm (baseWallMm) and head walls 2 mm (headWallMm) are thick enough (printed MJF/SLS; basetop and basebot are 150 mm long, headtop and headbot are 116 mm long): ask the print shop before ordering. Shutter (role lens-shutter) and diffuser (role light-diffuser) are printed, but no wall of them is held here: a person checks their walls, or this rule holds them too");
  // Its tables too, and a wall it works out to no number fails rather than passing every limit.
  const tables: LocalRule = { id: "tables", title: "t", needs: [], run: ({ PRINT_WALLS: t, FASTENER_WALL_MM: f, printProcess: how, bom: b }) => ({ status: "pass", detail: `${t.FDM.min} ${f} ${how(b.lines.find((l) => l.id === "diffuser")!)}` }) };
  assert.equal(runChecks(ponder, bom, [tables]).checks.find((c) => c.id === "tables")!.detail, "1 1.5 FDM");
  const nan: LocalRule = { ...rule, run: ({ walls: hold, printed }) => hold([{ name: "base walls", from: ["baseWallMm"], mm: NaN, parts: printed("case-base-top"), many: true }]) };
  assert.match(runChecks(ponder, bom, [nan]).checks.find((c) => c.id === "print-walls")!.detail, /^Base walls work out to NaN mm from baseWallMm, not a number/);
  // Lines it answers for that aren't printed are named as such, not as no printed line at all.
  const of = (lines: (b: Bom) => Bom["lines"]): LocalRule => ({ id: "knob-walls", title: "k", needs: [], run: ({ walls: hold, bom: b }) => hold([], { of: lines(b) }) });
  const at = (r: LocalRule) => runChecks(keypad, keypadBom, [r]).checks.find((c) => c.id === r.id)!;
  assert.deepEqual([at(of((b) => b.lines.filter((l) => l.id === "ctrl"))).status, at(of((b) => b.lines.filter((l) => l.id === "ctrl"))).detail], ["pass", "ctrl isn't printed"]);
  assert.equal(at(of(() => [])).detail, "No line is given to hold");
  assert.match(at(of((b) => b.lines)).detail, /^Top \(role case-top\) and bot \(role case-bottom\) are printed, but no wall of them is held here: a person checks their walls, or this rule holds them too$/);
});

test("each built-in check holds a part on its own or the parts together, and says which in checks.json", () => {
  const all = runChecks(keypad, keypadBom).checks;
  const scopes = Object.fromEntries(all.map((c) => [c.id, c.scope]));
  assert.deepEqual(scopes, {
    "bom-roles": "part", "key-count": "part", gpio: "part", "usb-power": "assembly", "mx-plate": "part", "keys-on-pcb": "part",
    "controller-zone": "assembly", "usb-reach": "assembly", "lid-headroom": "assembly", "socket-headroom": "assembly",
    "screw-engagement": "assembly", "insert-depth": "assembly", "holes-clear-keys": "assembly", "feet-clear-heads": "assembly",
    "print-walls": "part", "print-skins": "part", standards: "part", "supply-voltage": "assembly",
  });
  // A check that can't run for want of a param keeps its rule's scope, so it stops the gate that holds it.
  const p: Design["params"] = { ...keypad.params };
  delete p.usbMaxRecessMm;
  const usb = runChecks({ ...keypad, params: p }, keypadBom).checks.find((c) => c.id === "usb-reach")!;
  assert.deepEqual([usb.status, usb.scope], ["fail", "assembly"]);
  assert.equal(runChecks(keypad, keypadBom).unscoped, undefined, "no rules.ts, so no rule without a scope");
});

test("a rules.ts rule with no scope is a check of a part and is named in unscoped; a misspelt scope fails", () => {
  const rule = (id: string, scope?: string) => ({ id, title: id, needs: ["keyRows"], ...(scope ? { scope } : {}), run: () => ({ status: "pass", detail: "ok" }) }) as LocalRule;
  const c = runChecks(keypad, keypadBom, [rule("mine"), rule("ours", "assembly"), rule("gpio"), { id: "standards", off: true }, rule("odd", "whole")]);
  const get = (id: string) => c.checks.find((x) => x.id === id);
  assert.equal(get("mine")!.scope, "part");
  assert.equal(get("ours")!.scope, "assembly");
  // A rules.ts rule that replaces a built-in says its own scope, or none.
  assert.equal(get("gpio")!.scope, "part");
  assert.deepEqual(c.unscoped, ["mine", "gpio"]);
  const odd = get("rules:odd:scope")!;
  assert.deepEqual([odd.status, odd.scope], ["fail", "part"]);
  assert.equal(odd.title, 'rules.ts: rule "odd" has scope "whole"');
  assert.equal(get("odd")!.scope, "part");
  // The duplicate-id row is a part's, too.
  const twice = runChecks(keypad, keypadBom, [rule("mine", "assembly"), rule("mine", "assembly")]);
  assert.equal(twice.checks.find((x) => x.id === "rules:mine")!.scope, "part");
  assert.equal(twice.unscoped, undefined);
});

test("every rule of Ponder's rules.ts says its scope", async () => {
  const { rules } = (await import(pathToFileURL(join(examples, "ponder", "rules.ts")).href)) as { rules: LocalRule[] };
  const of = (scope: string) => rules.filter((r) => "scope" in r && r.scope === scope).map((r) => r.id).sort();
  assert.deepEqual(of("part"), ["camera-focus-resolution", "camera-fov", "mic-mute", "pin-map", "print-skins", "print-walls", "small-parts", "standards"]);
  assert.deepEqual(of("assembly"), ["amp-speaker", "arm-mount-stack", "arm-reach", "ballast-fit", "base-headroom", "camera-cable", "camera-light", "drop",
    "gpio-current", "harness-bore", "harness-conductors", "harness-length", "head-voltage", "pi-screws", "shell-screws", "tip-arm-straight",
    "tip-design-pose", "tip-push"]);
  assert.equal(rules.length, 26);
  const c = runChecks(read<Design>("ponder", "design.json"), read<Bom>("ponder", "bom.json"), rules);
  assert.equal(c.unscoped, undefined);
  assert.ok(c.checks.every((x) => x.scope === "part" || x.scope === "assembly"));
});

// The power, standards and parts-list checks, on any product: each line's draw as bom.json gives it, the standards a
// powered product falls under, and the roles design.json says it can't work without.
const design = (params: Design["params"]): Design => ({ slug: "t", summary: "", architecture: [], params });
const line = (id: string, role: string, spec: Line["spec"] = {}, more: Partial<Line> = {}): Line => ({ id, name: id, role, process: "buy", qtyPerUnit: 1, spec, ...more });
/** The CO2 monitor's lines as its blind run wrote them, each current under a name of its own (2026-10-19). */
const co2 = [
  line("pico", "controller", { mcu: "RP2040" }), line("co2", "co2-sensor", { peakMa: 205, averageMa: 18, supplyV: "3.3 or 5", i2cAddress: "0x62" }),
  line("oled", "display", { maxMa: 29, i2cAddress: "0x3C" }), line("led", "status-light", { maxDcMa: 30, vfTypV: "1.95, 2.1" }),
  line("res", "resistor", { ohm: 330, watt: 0.25 }, { qtyPerUnit: 2 }), line("qtcable", "i2c-cable", { connector: "STEMMA QT" }),
  line("wire", "wire", { awg: 26 }, { qtyPerUnit: 0, qtyPerBatch: 1 }), line("usbcable", "usb-cable", { ends: "USB-A to micro-B" }),
  line("shell", "case-front", { material: "PETG", bboxMm: "60 x 40 x 20" }, { process: "print" }),
];
const drawn = (mA: Record<string, number | string>) => co2.map((l) => (l.id in mA ? { ...l, spec: { ...l.spec, currentMa: mA[l.id] } } : l));
const co2mA = { pico: 30, co2: 205, oled: 29, led: 6.6, qtcable: 0 };
const run = (params: Design["params"], lines: Line[], extra: LocalRule[] = []) => {
  const all = runChecks(design(params), { slug: "t", units: 1, lines }, extra);
  return Object.assign((id: string) => all.checks.find((c) => c.id === id), { all });
};

test("the keypad's power is its Pico's own datasheet figure, with the 1.25 margin; its standards and roles are its own", () => {
  const all = runChecks(keypad, keypadBom), get = (id: string) => all.checks.find((c) => c.id === id)!;
  assert.equal(get("usb-power").title, "Power draw fits the supply");
  assert.deepEqual([get("usb-power").status, get("usb-power").detail], ["pass", "ctrl 96 mA: 96 mA, 120 mA with the 1.25 margin, within the 500 mA of design.json's usbBudgetMa. Counted as drawing none, as nothing in their spec says they draw current: sw, sock, cap, ins, scr, feet and cable"]);
  // Its figure is the line's own, cited on the line, and design.json gives none of its own any more.
  const ctrl = keypadBom.lines.find((l) => l.id === "ctrl")!;
  assert.deepEqual([ctrl.spec.currentMa, "controllerCurrentMa" in keypad.params], [96, false]);
  assert.match(ctrl.notes!, /^currentMa 96: the Pico datasheet .* up to 95\.6 mA from VBUS at 5 V/);
  assert.equal(get("standards").detail, "A USB keyboard is an unintentional radiator: selling it in the US needs FCC Part 15B (EU: the CE mark, under the EMC directive, and RoHS). Building one for yourself needs nothing. A pre-certified controller board (ctrl) doesn't cover the finished product.");
  assert.deepEqual([get("bom-roles").status, get("bom-roles").detail], ["pass", "All required roles present"]);
  // The seeded fault role-missing takes the cable out, and the check names it.
  const cableless = runChecks(keypad, { ...keypadBom, lines: keypadBom.lines.filter((l) => l.id !== "cable") }).checks.find((c) => c.id === "bom-roles")!;
  assert.deepEqual([cableless.status, cableless.detail], ["fail", "Missing: cable (a keypad's roles, as design.json gives no requiredRoles: list there the roles of the parts this product can't work without, and they replace a keypad's)"]);
  // Without its keycaps, or its switches, it is still a keypad, and the check names what is missing.
  for (const gone of ["cap", "sw"]) {
    const c = runChecks(keypad, { ...keypadBom, lines: keypadBom.lines.filter((l) => l.id !== gone) }).checks.find((x) => x.id === "bom-roles")!;
    assert.deepEqual([c.status, c.detail.split(" (")[0]], ["fail", `Missing: ${gone === "cap" ? "keycap" : "switch"}`], gone);
  }
  // Without its figure the Pico fails, named, rather than counting as none; the keypad's old param doesn't stand in.
  const bare = keypadBom.lines.map((l) => (l.id === "ctrl" ? { ...l, spec: Object.fromEntries(Object.entries(l.spec).filter(([k]) => k !== "currentMa")) } : l));
  for (const params of [keypad.params, { ...keypad.params, controllerCurrentMa: 25 }]) {
    const c = runChecks({ ...keypad, params }, { ...keypadBom, lines: bare }).checks.find((x) => x.id === "usb-power")!;
    assert.deepEqual([c.status, c.lines], ["fail", ["ctrl"]]);
    assert.match(c.detail, /^ctrl \(role controller\) draws current or is wired in, but gives no spec\.currentMa: /);
    assert.equal(c.detail.endsWith(". design.json's controllerCurrentMa is not read, as a typical figure is not ctrl's peak: take it out"), "controllerCurrentMa" in params);
  }
});

test("every line that draws current says how much, or the power check fails naming it, rather than counting it as none", () => {
  // As the CO2 run wrote it: the controller by its role, the rest by the fields that say they are electric.
  const as = run({ usbBudgetMa: 500 }, co2)("usb-power")!;
  assert.equal(as.status, "fail");
  assert.equal(as.detail, "pico (role controller), co2 (spec.peakMa 205, spec.averageMa 18, spec.supplyV, spec.i2cAddress), oled (spec.maxMa 29, spec.i2cAddress), led (spec.maxDcMa 30, spec.vfTypV) and qtcable (spec.connector) draw current or are wired in, but give no spec.currentMa: give each the most one piece draws, in mA (its datasheet's maximum or peak), or 0 for one that draws nothing of its own; a line that gives the product its power takes role power-supply, power-input or battery");
  assert.deepEqual(as.lines, ["pico", "co2", "oled", "led", "qtcable"]);
  // Each piece's peak, times the pieces in a unit, summed at the supply.
  const ok = run({ usbBudgetMa: 500 }, drawn(co2mA))("usb-power")!;
  assert.deepEqual([ok.status, ok.detail, ok.lines], ["pass", "pico 30 mA, co2 205 mA, oled 29 mA, led 6.6 mA and qtcable 0 mA: 270.6 mA, 338.25 mA with the 1.25 margin, within the 500 mA of design.json's usbBudgetMa. Counted as drawing none, as nothing in their spec says they draw current: res, wire and usbcable", undefined]);
  assert.match(run({ usbBudgetMa: 500 }, drawn({ ...co2mA, led: 3 }).map((l) => (l.id === "led" ? { ...l, qtyPerUnit: 2 } : l)))("usb-power")!.detail, /, led 2 x 3 mA and qtcable 0 mA: 270 mA,/);
  // Within the budget with the margin passes; within it without the margin is a person's call; over it fails.
  const at = (total: number) => run({ usbBudgetMa: 500 }, [line("pico", "controller", { currentMa: total })])("usb-power")!;
  assert.deepEqual([400, 400.1, 500, 500.1].map((t) => at(t).status), ["pass", "flag", "flag", "fail"]);
  assert.equal(at(450).detail, "pico 450 mA: 450 mA, fits the 500 mA of design.json's usbBudgetMa, but not with the 1.25 margin (562.5 mA): measure the first unit at its heaviest use, or design for a port that gives more");
  const over = run({ usbBudgetMa: 100 }, drawn(co2mA))("usb-power")!;
  assert.match(over.detail, /^pico 30 mA, .*: 270\.6 mA, over the 100 mA of design\.json's usbBudgetMa: draw less, or design for a port that gives more and set usbBudgetMa to it\. Counted as drawing none/);
  // The lines it is about are those that draw: qtcable gives 0.
  assert.deepEqual([over.status, over.lines], ["fail", ["pico", "co2", "oled", "led"]]);
  // A figure just off the budget is shown on its side of it, and a part of a piece in a unit is shown as one.
  assert.match(at(400.003).detail, /\(500\.004 mA\)/);
  assert.match(at(500.004).detail, /: 500\.004 mA, over the 500 mA/);
  const half = run({ usbBudgetMa: 500 }, [line("strip", "light", { currentMa: 100 }, { qtyPerUnit: 0.5 })])("usb-power")!;
  assert.match(half.detail, /^strip 0\.5 x 100 mA: 50 mA, 62\.5 mA with the 1\.25 margin/);
  // A count written as text (bom.json isn't typed) is shown as it is, not a crash.
  assert.match(run({ usbBudgetMa: 500 }, [line("pico", "controller", { currentMa: 30 }, { qtyPerUnit: "2" as unknown as number })])("usb-power")!.detail, /^pico 2 x 30 mA: 60 mA,/);
  // A current that isn't a number of mA fails; 0 is one.
  for (const v of ["about 20", -5, ""]) {
    const c = run({ usbBudgetMa: 500 }, drawn({ ...co2mA, led: v }))("usb-power")!;
    assert.equal(c.status, "fail", String(v));
    assert.deepEqual(c.lines, ["led"], String(v));
  }
  assert.match(run({ usbBudgetMa: 500 }, drawn({ ...co2mA, led: "about 20" }))("usb-power")!.detail, /^led's spec\.currentMa "about 20" is not a bare number of mA, 0 or more \(as 205, not "205 mA"\)$/);
});

test("what gives the product its power, a made part and a line bought by the batch draw none of its current", () => {
  // A supply, told by its role, draws none; nor does a wire set bought by the batch, even rated in volts, nor a printed
  // or machined part, whatever its spec says (a case's USB cutout, a heatsink's watts).
  const lines = [...drawn(co2mA).map((l) => (l.id === "wire" ? { ...l, spec: { ...l.spec, ratedV: 300 } } : l)),
    line("psu", "power-supply", { inputV: "100-240", outputV: 5, outputA: 2 }),
    line("case", "case-back", { material: "PETG", bboxMm: "60 x 40 x 20", connector: "USB-C cutout" }, { process: "print" }),
    line("hs", "heatsink", { maxDissipationW: 5 }, { process: "cnc" })];
  const ok = run({ usbBudgetMa: 500 }, lines)("usb-power")!;
  assert.deepEqual([ok.status, ok.detail], ["pass", "pico 30 mA, co2 205 mA, oled 29 mA, led 6.6 mA and qtcable 0 mA: 270.6 mA, 338.25 mA with the 1.25 margin, within the 500 mA of design.json's usbBudgetMa, under the 2000 mA psu gives at its 5 V (spec.outputA 2). Counted as drawing none, as nothing in their spec says they draw current: res, wire and usbcable"]);
  // What a supply puts out, under any other role, is read as a draw: the check asks for its figure or its role.
  const brick = run({ usbBudgetMa: 500 }, [...drawn(co2mA), line("brick", "wall-adapter", { outputV: 5, outputW: 10 })])("usb-power")!;
  assert.deepEqual([brick.status, brick.detail, brick.lines], ["fail", "brick (spec.outputV 5, spec.outputW 10) draws current or is wired in, but gives no spec.currentMa: give it the most one piece draws, in mA (its datasheet's maximum or peak), or 0 for one that draws nothing of its own; a line that gives the product its power takes role power-supply, power-input or battery", ["brick"]]);
  // A line bought by the batch that gives a current, or a controller bought so, can't be counted per unit: it fails.
  const strip = line("strip", "led-strip", { currentMa: 600, supplyV: 5 }, { qtyPerUnit: 0, qtyPerBatch: 1 });
  const batch = run({ usbBudgetMa: 500 }, [line("ctrl", "controller", { currentMa: 100 }), strip])("usb-power")!;
  assert.deepEqual([batch.status, batch.detail, batch.lines], ["fail", "strip (spec.currentMa 600, spec.supplyV 5) is bought by the batch (qtyPerUnit 0), but draws current: give it its qtyPerUnit, the pieces in one unit, so the check can count its draw", ["strip"]]);
  assert.match(run({ usbBudgetMa: 500 }, [line("ctrl", "controller", {}, { qtyPerUnit: 0, qtyPerBatch: 1 })])("usb-power")!.detail, /^ctrl \(role controller\) is bought by the batch/);
  assert.equal(run({}, [strip])("usb-power")!.status, "fail", "a batch line that draws makes the product powered");
  // So does one whose current is given under another name; a rating alone (the wire's 300 V) is not a draw.
  const peak = run({ usbBudgetMa: 500 }, [line("ctrl", "controller", { currentMa: 100 }), line("strip", "led-strip", { peakMa: 3000, supplyV: 5 }, { qtyPerUnit: 0, qtyPerBatch: 1 })])("usb-power")!;
  assert.deepEqual([peak.status, peak.lines], ["fail", ["strip"]]);
  // A current in amps, a load described by what it puts out, and a bare current are read as draws.
  for (const [id, spec] of [["motor", { stallA: 1.2 }], ["amp", { outputW: 2.5 }], ["drv", { outputMa: 700 }], ["co2", { current: "205 mA peak" }],
    ["fan", { peak_mA: 90 }], ["oled", { maxCurrent: "25 mA" }], ["sens", { supplyVoltage: 3.3 }], ["pump", { powerDraw: "1 W" }], ["pi", { inputPower: "5 W" }],
    ["scd", { currentMA: 205 }], ["max", { maxMA: 205 }], ["bare", { mA: 205 }], ["peakA", { peakA: "1.5 A" }]] as const) {
    const c = run({ usbBudgetMa: 500 }, [line("pico", "controller", { currentMa: 30 }), line(id, "load", spec)])("usb-power")!;
    assert.deepEqual([c.status, c.lines], ["fail", [id]], id);
  }
  // A field that only ends in A or names a power that isn't electric is no draw: a cable's ends, a lens's power.
  for (const [id, spec] of [["usb", { endA: "USB-A", endB: "micro-B" }], ["lens", { power: "5x", diameterMm: 75 }]] as const) {
    const c = run({ usbBudgetMa: 500 }, [line("pico", "controller", { currentMa: 30 }), line(id, "part", spec)])("usb-power")!;
    assert.deepEqual([c.status, c.detail.endsWith(`: ${id}`)], ["pass", true], id);
    assert.deepEqual(run({}, [line("stand", "stand", { material: "PETG", bboxMm: "9 x 9 x 9" }, { process: "print" }), line(id, "part", spec)]).all.skipped!.map((x) => x.id).filter((x) => x === "usb-power" || x === "standards"), ["usb-power", "standards"], id);
  }
});

test("the power check says what it lacks: the budget, a number for it, or any line that draws", () => {
  const none = run({}, drawn(co2mA))("usb-power")!;
  assert.equal(none.status, "fail");
  assert.match(none.detail, /^Can't run: pico has role controller, so the product is powered, but design\.json has no usbBudgetMa, the mA its USB port gives \(500 for a USB 2\.0 device such as a Pico once the host configures it, and no more from a USB 3 port; 900 only for a device that connects at USB 3 SuperSpeed; .*\), and no line has role power-supply\. Add usbBudgetMa, or give the line of the supply that powers it role power-supply and spec\.outputA, the amps it puts out; or if one figure doesn't hold its supply \(a battery, several rails\), drop the check in rules\.ts with \{ id: "usb-power", off: true \} and check its supply with a rule of its own$/);
  assert.equal(run({ usbBudgetMa: "500 mA" }, drawn(co2mA))("usb-power")!.detail, `design.json's usbBudgetMa is "500 mA", not a number of mA over 0`);
  // A supply gives power and draws none: what it puts out is not a load. With nothing that draws, nothing is summed.
  const psu = line("psu", "power-supply", { outputV: 5, outputA: 2 }), lamp = line("bulb", "lamp", { lumens: 400 });
  const dark = run({ usbBudgetMa: 500 }, [psu, lamp])("usb-power")!;
  assert.deepEqual([dark.status, dark.detail], ["fail", "The product is powered (psu has role power-supply), but no line says it draws current: give spec.currentMa on each line that draws it"]);
  assert.match(run({ usbBudgetMa: 500 }, [psu, { ...lamp, spec: { ratedW: 4, currentMa: 800 } }])("usb-power")!.detail, /^bulb 800 mA: 800 mA, over the 500 mA/);
});

test("a supply's own output holds the draw where it gives one, the lower of it and the USB port where both are given", () => {
  const led = (mA: number) => line("led", "light", { currentMa: mA }), psu = (spec: Line["spec"], more: Partial<Line> = {}) => ({ ...line("psu", "power-supply", { outputV: 5, ...spec }), ...more });
  const at = (params: Design["params"], spec: Line["spec"], mA = 300, more: Partial<Line> = {}) => run(params, [psu(spec, more), led(mA)])("usb-power")!;
  const side = "(each line's spec.currentMa is read as drawn from psu at its 5 V: give a part behind a regulator the current at its input)";
  // With no USB budget, the supply's output is the budget, in amps or in mA, as it gives it, at the voltage it gives.
  assert.deepEqual([at({}, { outputA: 2 }).status, at({}, { outputA: 2 }).detail], ["pass", "led 300 mA: 300 mA, 375 mA with the 1.25 margin, within the 2000 mA psu gives at its 5 V (spec.outputA 2)"]);
  assert.equal(run({}, [line("psu", "power-supply", { outputMa: 1000 }), led(300)])("usb-power")!.detail, "led 300 mA: 300 mA, 375 mA with the 1.25 margin, within the 1000 mA psu gives (spec.outputMa 1000)");
  assert.match(at({}, { outputA: "0.5", outputV: "5.1" }).detail, /within the 500 mA psu gives at its 5\.1 V \(spec\.outputA 0\.5\)$/);
  // Its own figure in amps, read as mA, is held as it is: 1.1 A is 1100 mA, which 1100 mA fits.
  assert.match(at({}, { outputA: 1.1 }, 1100).detail, /^led 1100 mA: 1100 mA, fits the 1100 mA psu gives at its 5 V \(spec\.outputA 1\.1\), but not with the 1\.25 margin \(1375 mA\)/);
  // Where both are given the lower holds, the other named beside it, and where they are the same, both.
  assert.match(at({ usbBudgetMa: 3000 }, { outputA: 2 }).detail, /within the 2000 mA psu gives at its 5 V \(spec\.outputA 2\), under the 3000 mA of design\.json's usbBudgetMa$/);
  assert.match(at({ usbBudgetMa: 1500 }, { outputA: 2 }).detail, /within the 1500 mA of design\.json's usbBudgetMa, under the 2000 mA psu gives at its 5 V \(spec\.outputA 2\)$/);
  assert.match(at({ usbBudgetMa: 2000 }, { outputA: 2 }).detail, /within the 2000 mA of design\.json's usbBudgetMa, which psu gives too at its 5 V \(spec\.outputA 2\)$/);
  // 1.005 A is 1005 mA, though 1.005 x 1000 is 1004.9999999999999 in floating point: the same as a port of 1005 mA.
  assert.match(at({ usbBudgetMa: 1005 }, { outputA: 1.005 }).detail, /within the 1005 mA of design\.json's usbBudgetMa, which psu gives too at its 5 V \(spec\.outputA 1\.005\)$/);
  // Within the supply with the margin passes, within it without is a person's call, over it fails; each says what to change.
  assert.deepEqual([800, 800.1, 1000, 1000.1].map((mA) => at({}, { outputA: 1 }, mA).status), ["pass", "flag", "flag", "fail"]);
  assert.equal(at({}, { outputA: 1 }, 900).detail, `led 900 mA: 900 mA, fits the 1000 mA psu gives at its 5 V (spec.outputA 1), but not with the 1.25 margin (1125 mA): measure the first unit at its heaviest use, or use a supply that gives more ${side}`);
  const over = at({ usbBudgetMa: 3000 }, { outputA: 1 }, 1200);
  assert.deepEqual([over.status, over.detail, over.lines], ["fail", `led 1200 mA: 1200 mA, over the 1000 mA psu gives at its 5 V (spec.outputA 1), under the 3000 mA of design.json's usbBudgetMa: draw less, or use a supply that gives more and set psu's spec.outputA to it ${side}`, ["led"]]);
  assert.match(run({}, [line("psu", "power-supply", { outputMa: 1000 }), led(1200)])("usb-power")!.detail, /: draw less, or use a supply that gives more and set psu's spec\.outputMa to it \(each line's spec\.currentMa is read as drawn from psu: /);
  // Where the port holds, it is the port that is asked for more; where the draw is over both, both are.
  assert.equal(at({ usbBudgetMa: 500 }, { outputA: 3 }, 600).detail, "led 600 mA: 600 mA, over the 500 mA of design.json's usbBudgetMa, under the 3000 mA psu gives at its 5 V (spec.outputA 3): draw less, or design for a port that gives more and set usbBudgetMa to it");
  assert.match(at({ usbBudgetMa: 500 }, { outputA: 1 }, 1200).detail, /: draw less, or use a supply and a port that give more and set psu's spec\.outputA and usbBudgetMa to them$/);
  // A fail is over what it draws, not what it draws with the margin: 600 mA is over the 500 mA port but not the 700 mA supply.
  assert.match(at({ usbBudgetMa: 500 }, { outputA: 0.7 }, 600).detail, /: draw less, or design for a port that gives more and set usbBudgetMa to it$/);
  assert.match(at({ usbBudgetMa: 500 }, { outputA: 0.55 }, 450).detail, /\(562\.5 mA\): measure the first unit at its heaviest use, or use a supply and a port that give more$/);
  assert.match(at({ usbBudgetMa: 500 }, { outputA: 0.6 }, 450).detail, /\(562\.5 mA\): measure the first unit at its heaviest use, or design for a port that gives more$/);
  assert.match(at({ usbBudgetMa: 1000 }, { outputA: 1 }, 1200).detail, new RegExp(`^led 1200 mA: 1200 mA, over the 1000 mA of design\\.json's usbBudgetMa, which psu gives too at its 5 V \\(spec\\.outputA 1\\): draw less, or use a supply and a port that give more and set psu's spec\\.outputA and usbBudgetMa to them \\(each line's`));
  // A supply that gives no output, or one that isn't a bare number over 0, or both keys, fails, naming it, whatever the port gives.
  for (const params of [{}, { usbBudgetMa: 500 }] as Design["params"][]) for (const spec of [{}, { outputA: "" }] as Line["spec"][]) {
    const bare = at(params, spec);
    assert.deepEqual([bare.status, bare.detail, bare.lines], ["fail", "psu has role power-supply, but gives no spec.outputA: give the most one piece puts out, in A (its rating, as 3 for a 5 V 3 A adapter, or spec.outputMa in mA), so the check can hold the draw to it", ["psu"]]);
  }
  for (const [spec, said] of [[{ outputA: "3 A" }, `psu's spec.outputA "3 A" is not a bare number of A over 0 (as 3, not "3 A")`], [{ outputA: 0 }, `psu's spec.outputA 0 is not a bare number of A over 0 (as 3, not "3 A")`],
    [{ outputMa: -1 }, `psu's spec.outputMa -1 is not a bare number of mA over 0 (as 3000, not "3000 mA")`], [{ outputA: 2, outputMa: 2000 }, "psu gives both spec.outputA and spec.outputMa: give one"]] as const) {
    const c = at({}, spec);
    assert.deepEqual([c.status, c.detail, c.lines], ["fail", said, ["psu"]], JSON.stringify(spec));
  }
  // A port's budget that isn't a number fails beside a good supply too.
  assert.equal(at({ usbBudgetMa: "500 mA" }, { outputA: 2 }).detail, `design.json's usbBudgetMa is "500 mA", not a number of mA over 0`);
  // Two supplies, or a line of two to a unit, are rails the check can't tell apart: it says so and how to hold them.
  const two = run({}, [psu({ outputA: 2 }), { ...psu({ outputA: 1 }), id: "psu2" }, led(300)])("usb-power")!;
  assert.deepEqual([two.status, two.lines], ["fail", ["psu", "psu2"]]);
  assert.equal(two.detail, `Can't run: psu and psu2 have role power-supply, but the check holds the draw to one supply and can't tell which lines each feeds. Give one supply line, qtyPerUnit 1, or hold each rail with a rule of its own and drop the check in rules.ts with { id: "usb-power", off: true }`);
  assert.match(at({}, { outputA: 2 }, 300, { qtyPerUnit: 2 }).detail, /^Can't run: psu \(role power-supply\) is 2 to a unit \(qtyPerUnit\), but the check holds the draw to one supply and can't tell /);
  // A supply that isn't one to a unit, bought by the batch or a part of one, has no unit's draw to hold.
  for (const more of [{ qtyPerUnit: 0, qtyPerBatch: 1 }, { qtyPerUnit: 0.5 }]) {
    const c = at({ usbBudgetMa: 500 }, { outputA: 2 }, 300, more);
    assert.deepEqual([c.status, c.detail, c.lines], ["fail", `Can't run: psu (role power-supply) is ${more.qtyPerUnit} to a unit (qtyPerUnit), but the check holds each unit's draw to a supply of its own: give it qtyPerUnit 1`, ["psu"]], JSON.stringify(more));
  }
  // The USB-C input the supply plugs into is no second supply.
  assert.equal(run({}, [psu({ outputA: 2 }), line("usbc", "power-input", { connector: "USB-C", cc: "Rd", ratingA: 3 }), led(300)])("usb-power")!.detail, "led 300 mA: 300 mA, 375 mA with the 1.25 margin, within the 2000 mA psu gives at its 5 V (spec.outputA 2), under the 3000 mA usbc is rated for (spec.ratingA 3)");
  // Beside a battery the supply is not read, and the port's budget holds, saying so.
  const cell = run({ usbBudgetMa: 500 }, [line("cell", "battery", { mAh: 1000 }), psu({ outputA: 1 }), led(300)])("usb-power")!;
  assert.deepEqual([cell.status, cell.detail], ["pass", "led 300 mA: 300 mA, 375 mA with the 1.25 margin, within the 500 mA of design.json's usbBudgetMa. The output of psu is not read beside cell (role battery), which may give the peaks it doesn't and charges from it"]);
  // What a supply puts out is no draw, and a supply alone, with nothing that draws, still says so.
  assert.equal(run({}, [psu({ outputA: 2 }), line("bulb", "lamp", { lumens: 400 })])("usb-power")!.detail, "The product is powered (psu has role power-supply), but no line says it draws current: give spec.currentMa on each line that draws it");
});

test("the input the power comes in by holds the draw too where it gives its rating, and is a person's call where it gives none", () => {
  const led = (mA: number) => line("led", "light", { currentMa: mA }), psu = (outputA: number) => line("psu", "power-supply", { outputV: 5, outputA });
  const usbc = (spec: Line["spec"], more: Partial<Line> = {}) => ({ ...line("usbc", "power-input", { connector: "USB-C", cc: "Rd", ...spec }), ...more });
  const at = (params: Design["params"], lines: Line[], mA = 300) => run(params, [...lines, led(mA)])("usb-power")!;
  const side = "(each line's spec.currentMa is read as drawn from psu at its 5 V: give a part behind a regulator the current at its input)";
  // On Rd alone (the inputs here), a draw over default USB power is owed only where a source advertises more.
  const owed = (mA: number, adv = "3 A") => `usbc can't tell whether a source advertises 3 A, 1.5 A or default USB power (500 mA once a host configures it, 100 mA before) on its CC pins, as it has only Rd on them, and the parts draw ${mA} mA, which a source owes it only where it advertises ${adv}: a laptop's port or a weaker charger may give less, and makers seldom say what a supply advertises. Load-test the first unit on the supply it ships with and say on the product that it needs it, or give it a power delivery controller (spec.pdV and spec.pdA)`;
  // Its rating, in amps or in mA, holds where it is the lowest, the supply and the port named beside it, lowest first.
  const two = at({}, [psu(3), usbc({ ratingA: 2 })]);
  assert.deepEqual([two.status, two.detail, two.lines], ["pass", "led 300 mA: 300 mA, 375 mA with the 1.25 margin, within the 2000 mA usbc is rated for (spec.ratingA 2), under the 3000 mA psu gives at its 5 V (spec.outputA 3)", undefined]);
  assert.match(at({}, [psu(3), usbc({ ratingMa: 1500 })]).detail, /within the 1500 mA usbc is rated for \(spec\.ratingMa 1500\), under the 3000 mA psu/);
  assert.match(at({ usbBudgetMa: 3000 }, [psu(5), usbc({ ratingA: "2" })]).detail, /within the 2000 mA usbc is rated for \(spec\.ratingA 2\), under the 3000 mA of design\.json's usbBudgetMa and the 5000 mA psu gives at its 5 V \(spec\.outputA 5\)$/);
  assert.match(at({ usbBudgetMa: 1500 }, [usbc({ ratingA: 2 })]).detail, /within the 1500 mA of design\.json's usbBudgetMa, under the 2000 mA usbc is rated for \(spec\.ratingA 2\)$/);
  // Where figures are the same, each holds: the port first, then the supply, then the input.
  assert.match(at({}, [psu(3), usbc({ ratingA: 3 })]).detail, /within the 3000 mA psu gives at its 5 V \(spec\.outputA 3\), which usbc is rated for too \(spec\.ratingA 3\)$/);
  assert.match(at({ usbBudgetMa: 3000 }, [psu(3), usbc({ ratingMa: 3000 })]).detail, /within the 3000 mA of design\.json's usbBudgetMa, which psu gives too at its 5 V \(spec\.outputA 3\) and usbc is rated for too \(spec\.ratingMa 3000\)$/);
  assert.match(at({ usbBudgetMa: 1005 }, [usbc({ ratingA: 1.005 })]).detail, /within the 1005 mA of design\.json's usbBudgetMa, which usbc is rated for too \(spec\.ratingA 1\.005\)$/);
  // Over it, or within it but not the margin, it is the input that is asked for more, and its field to be set.
  const over = at({}, [psu(3), usbc({ ratingA: 2 })], 2500);
  assert.deepEqual([over.status, over.detail, over.lines], ["fail", `led 2500 mA: 2500 mA, over the 2000 mA usbc is rated for (spec.ratingA 2), under the 3000 mA psu gives at its 5 V (spec.outputA 3): draw less, or use an input rated for more and set usbc's spec.ratingA to it ${side}. ${owed(2500)}`, ["led", "usbc"]]);
  assert.match(at({}, [psu(3), usbc({ ratingA: 2 })], 1700).detail, new RegExp(`\\(2125 mA\\): measure the first unit at its heaviest use, or use an input rated for more \\(each line's`));
  // Without a supply the lines are read as drawn through the input.
  assert.match(at({ usbBudgetMa: 3000 }, [usbc({ ratingA: 1.5 })], 1400).detail, /or use an input rated for more \(each line's spec\.currentMa is read as drawn through usbc: give a part behind a regulator the current at its input\)\. usbc can't tell .* where it advertises 1\.5 A or 3 A: /);
  // Over more than one figure, each is asked for more, the supply first, then the input, then the port.
  assert.match(at({}, [psu(3), usbc({ ratingA: 2 })], 3500).detail, /: draw less, or use a supply and an input that give more and set psu's spec\.outputA and usbc's spec\.ratingA to them, and give usbc a power delivery controller that asks for more \(spec\.pdV and spec\.pdA\), as on Rd alone a USB-C source gives usbc at most 3000 mA \(each/);
  assert.match(at({ usbBudgetMa: 2500 }, [psu(3), usbc({ ratingA: 2 })], 3500).detail, /: draw less, or use a supply, an input and a port that give more and set psu's spec\.outputA, usbc's spec\.ratingA and usbBudgetMa to them, and give usbc a power delivery controller that asks for more \(spec\.pdV and spec\.pdA\), as on Rd alone a USB-C source gives usbc at most 3000 mA \(each/);
  assert.match(at({ usbBudgetMa: 2500 }, [usbc({ ratingA: 2 })], 3000).detail, /: draw less, or use an input and a port that give more and set usbc's spec\.ratingA and usbBudgetMa to them \(each line's spec\.currentMa is read as drawn through usbc: /);
  assert.match(at({ usbBudgetMa: 1500 }, [usbc({ ratingA: 2 })], 1600).detail, /: draw less, or design for a port that gives more and set usbBudgetMa to it\. usbc can't tell .* where it advertises 3 A: /);
  // With the margin, by what it draws with it: 2125 mA is over a 2 A input and not a 2.2 A supply, but over a 2.1 A one.
  assert.match(at({}, [psu(2.2), usbc({ ratingA: 2 })], 1700).detail, /or use an input rated for more \(each/);
  assert.match(at({}, [psu(2.1), usbc({ ratingA: 2 })], 1700).detail, /or use a supply and an input that give more \(each/);
  // A figure the draw comes to exactly is not one it is over: 2125 mA with the margin fits a 2.125 A supply.
  assert.match(at({}, [psu(2.125), usbc({ ratingA: 2 })], 1700).detail, /or use an input rated for more \(each/);
  // Nor where floating point puts it a hair over: 0.4 + 0.8 is 1.2000000000000002, which a 1.2 mA supply gives.
  const hair = run({}, [line("psu", "power-supply", { outputMa: 1.2 }), usbc({ ratingMa: 1 }), line("a", "light", { currentMa: 0.4 }), line("b", "light", { currentMa: 0.8 })])("usb-power")!;
  assert.match(hair.detail, /^a 0\.4 mA and b 0\.8 mA: 1\.2 mA, over the 1 mA usbc is rated for \(spec\.ratingMa 1\), under the 1\.2 mA psu gives \(spec\.outputMa 1\.2\): draw less, or use an input rated for more and set usbc's spec\.ratingMa to it \(each line's spec\.currentMa is read as drawn from psu: /);
  // The figures beside the one that holds are named lowest first, whichever they are.
  assert.match(at({ usbBudgetMa: 5000 }, [psu(3), usbc({ ratingA: 2 })]).detail, /within the 2000 mA usbc is rated for \(spec\.ratingA 2\), under the 3000 mA psu gives at its 5 V \(spec\.outputA 3\) and the 5000 mA of design\.json's usbBudgetMa$/);
  // An input that gives no rating is a person's call: the draw is held to the rest, and the input named.
  const ask = "usbc has role power-input, but gives no spec.ratingA, so the draw is not held to what it carries: give the most one piece carries, in A (its maker's rating for it and the board it is on, as 3 for a 3 A USB-C breakout, or spec.ratingMa in mA), or load-test the first unit at its heaviest use";
  // (Its contract, the 3 A a USB-C source gives on Rd alone, still holds the draw.)
  const rdCap = `the 3000 mA a USB-C source gives usbc at most, at 5 V with only Rd on its CC pins (spec.cc "Rd")`;
  for (const spec of [{}, { ratingA: "" }] as Line["spec"][]) {
    const bare = at({}, [psu(2), usbc(spec)]);
    assert.deepEqual([bare.status, bare.detail, bare.lines], ["flag", `led 300 mA: 300 mA, 375 mA with the 1.25 margin, within the 2000 mA psu gives at its 5 V (spec.outputA 2), under ${rdCap}. ${ask}`, ["usbc"]], JSON.stringify(spec));
  }
  const badAndBare = at({ usbBudgetMa: 500 }, [usbc({})], 600);
  assert.deepEqual([badAndBare.status, badAndBare.detail, badAndBare.lines], ["fail", `led 600 mA: 600 mA, over the 500 mA of design.json's usbBudgetMa, under ${rdCap}: draw less, or design for a port that gives more and set usbBudgetMa to it. ${ask}. ${owed(600, "1.5 A or 3 A")}`, ["led", "usbc"]]);
  const flagAndBare = at({ usbBudgetMa: 500 }, [usbc({})], 450);
  assert.deepEqual([flagAndBare.status, flagAndBare.detail, flagAndBare.lines], ["flag", `led 450 mA: 450 mA, fits the 500 mA of design.json's usbBudgetMa, under ${rdCap}, but not with the 1.25 margin (562.5 mA): measure the first unit at its heaviest use, or design for a port that gives more. ${ask}`, ["led", "usbc"]]);
  // A rating that isn't a bare number over 0, or both keys, fails, naming the input, whatever else is given.
  for (const [spec, said] of [[{ ratingA: "3 A" }, `usbc's spec.ratingA "3 A" is not a bare number of A over 0 (as 3, not "3 A")`], [{ ratingA: 0 }, `usbc's spec.ratingA 0 is not a bare number of A over 0 (as 3, not "3 A")`],
    [{ ratingMa: -1 }, `usbc's spec.ratingMa -1 is not a bare number of mA over 0 (as 3000, not "3000 mA")`], [{ ratingA: 3, ratingMa: 3000 }, "usbc gives both spec.ratingA and spec.ratingMa: give one"]] as const) {
    for (const params of [{}, { usbBudgetMa: 500 }] as Design["params"][]) {
      const c = at(params, [psu(2), usbc(spec)]);
      assert.deepEqual([c.status, c.detail, c.lines], ["fail", said, ["usbc"]], JSON.stringify([params, spec]));
    }
  }
  // The supply is read first: where both are wrong, it is the supply that is named.
  assert.match(run({}, [line("psu", "power-supply", {}), usbc({ ratingA: "3 A" }), led(300)])("usb-power")!.detail, /^psu has role power-supply, but gives no spec\.outputA/);
  // The input is read before what the check lacks: a bad rating is named though there is no supply or a bad budget.
  for (const params of [{}, { usbBudgetMa: "500 mA" }] as Design["params"][]) assert.equal(at(params, [usbc({ ratingA: "3 A" })]).detail, `usbc's spec.ratingA "3 A" is not a bare number of A over 0 (as 3, not "3 A")`, JSON.stringify(params));
  // Two inputs, or one of two to a unit, are read as either one powering the product (a USB-C port or a barrel jack):
  // each carries all it draws, so the lowest holds, and the check says how it read them.
  const jack = (spec: Line["spec"], more: Partial<Line> = {}) => ({ ...line("jack", "power-input", { connector: "barrel", ...spec }), ...more });
  const twin = at({}, [psu(3), usbc({ ratingA: 3 }), jack({ ratingA: 2 })]);
  assert.deepEqual([twin.status, twin.detail, twin.lines], ["pass", "led 300 mA: 300 mA, 375 mA with the 1.25 margin, within the 2000 mA jack is rated for (spec.ratingA 2), under the 3000 mA psu gives at its 5 V (spec.outputA 3) and the 3000 mA usbc is rated for (spec.ratingA 3). Each piece of usbc and jack is read as powering the product alone, carrying all it draws", undefined]);
  assert.equal(at({}, [psu(3), usbc({ ratingA: 2 }), jack({ ratingA: 2 })], 2500).detail, `led 2500 mA: 2500 mA, over the 2000 mA usbc is rated for (spec.ratingA 2), which jack is rated for too (spec.ratingA 2), under the 3000 mA psu gives at its 5 V (spec.outputA 3): draw less, or use inputs rated for more and set usbc's spec.ratingA and jack's spec.ratingA to them ${side}. Each piece of usbc and jack is read as powering the product alone, carrying all it draws. ${owed(2500)}`);
  assert.match(at({ usbBudgetMa: 3000 }, [usbc({ ratingA: 2 }), jack({ ratingA: 2.5 })], 1700).detail, /or use an input rated for more \(each line's spec\.currentMa is read as drawn through usbc or jack: /);
  assert.match(at({ usbBudgetMa: 1800 }, [usbc({ ratingA: 2 }), jack({ ratingA: 2 })], 2100).detail, /: draw less, or use inputs and a port that give more and set usbc's spec\.ratingA, jack's spec\.ratingA and usbBudgetMa to them\. Each piece of usbc and jack /);
  assert.match(at({}, [psu(3), usbc({ ratingA: 3 }, { qtyPerUnit: 2 })]).detail, /\(spec\.ratingA 3\)\. Each piece of usbc \(2 to a unit\) is read as powering the product alone, carrying all it draws$/);
  assert.match(at({}, [psu(3), usbc({ ratingA: 3 }), jack({})]).detail, /\(spec\.ratingA 3\)\. Each piece of usbc and jack is read as powering the product alone, carrying all it draws\. jack has role power-input, but gives no spec\.ratingA, /);
  assert.match(at({}, [psu(3), usbc({}), jack({ ratingA: 2 })]).detail, /\. Each piece of usbc and jack is read as powering the product alone/);
  // With no rating or contract to hold, how the inputs are read changes nothing, and isn't said.
  assert.doesNotMatch(at({ usbBudgetMa: 500 }, [jack({}), { ...jack({}), id: "jack2" }]).detail, /Each piece/);
  // Where one gives no rating it is flagged, and the other holds; where neither does, both are, the draw held to the rest.
  const half = at({}, [psu(3), usbc({ ratingA: 2 }), jack({})]);
  assert.deepEqual([half.status, half.lines], ["flag", ["jack"]]);
  assert.match(half.detail, /within the 2000 mA usbc is rated for \(spec\.ratingA 2\), under the 3000 mA psu gives at its 5 V \(spec\.outputA 3\)\. Each piece of usbc and jack is read as powering the product alone, carrying all it draws\. jack has role power-input, but gives no spec\.ratingA, so the draw is not held to what it carries: /);
  const neither = run({ usbBudgetMa: 500 }, [usbc({}), jack({}), line("pico", "controller", { currentMa: 100 })])("usb-power")!;
  assert.deepEqual([neither.status, neither.detail, neither.lines], ["flag", `pico 100 mA: 100 mA, 125 mA with the 1.25 margin, within the 500 mA of design.json's usbBudgetMa, under ${rdCap}. Each piece of usbc and jack is read as powering the product alone, carrying all it draws. usbc and jack have role power-input, but give no spec.ratingA, so the draw is not held to what they carry: give the most one piece of each carries, in A (its maker's rating for it and the board it is on, as 3 for a 3 A USB-C breakout, or spec.ratingMa in mA), or load-test the first unit at its heaviest use`, ["usbc", "jack"]]);
  assert.equal(at({ usbBudgetMa: 500 }, [usbc({}, { qtyPerUnit: 2 })]).status, "flag");
  // A rated input not a whole number of pieces to a unit, bought by the batch or a part of one, can't hold a unit's draw.
  for (const more of [{ qtyPerUnit: 0, qtyPerBatch: 1 }, { qtyPerUnit: 0.5 }, { qtyPerUnit: 1.5 }]) {
    const c = at({ usbBudgetMa: 500 }, [usbc({ ratingA: 3 }, more)]);
    assert.deepEqual([c.status, c.detail, c.lines], ["fail", `Can't run: usbc (role power-input) is ${more.qtyPerUnit} to a unit (qtyPerUnit), but the check holds each unit's draw to the inputs in it: give it the pieces in one unit, 1 or more`, ["usbc"]], JSON.stringify(more));
  }
  // A supply module the input feeds (its inputV DC, not its outputV) draws its own input current through the input,
  // which the check doesn't work out yet: the input is not read, its rating or the lack of one, and the check says so.
  const buck = (inputV: string | number) => line("psu", "power-supply", { inputV, outputV: 5, outputA: 3 });
  for (const spec of [{ ratingA: 2 }, {}, { ratingA: "lots" }] as Line["spec"][]) {
    const c = run({}, [buck(12), jack(spec), led(2200)])("usb-power")!;
    assert.deepEqual([c.status, c.detail, c.lines], ["pass", "led 2200 mA: 2200 mA, 2750 mA with the 1.25 margin, within the 3000 mA psu gives at its 5 V (spec.outputA 3). The rating of jack is not read, as psu takes its power in at 12 V (spec.inputV) and gives it at 5 V: what comes in by jack is what psu draws in, not what it gives, which the check doesn't work out yet", undefined], JSON.stringify(spec));
  }
  assert.match(run({}, [buck("4.5-28"), usbc({ ratingA: 2 }), jack({}), led(300)])("usb-power")!.detail, /\. The rating of usbc and jack is not read, as psu takes its power in at 4\.5-28 V \(spec\.inputV\) and gives it at 5 V: what comes in by usbc or jack is what psu draws in, /);
  // Its input voltage as written, with or without its unit, a range by ~, and words beside it that aren't AC.
  for (const [inputV, said] of [["12V", "12V"], ["12 V DC", "12 V DC"], ["DC 4.5~28V", "DC 4.5~28V"], ["4.5~24", "4.5~24 V"], ["7-24 V DC, barrel jack", "7-24 V DC, barrel jack"], ["7.4 (LiPo pack)", "7.4 (LiPo pack) V"]]) {
    assert.match(run({}, [buck(inputV), jack({ ratingA: 2 }), led(2200)])("usb-power")!.detail, new RegExp(`\\. The rating of jack is not read, as psu takes its power in at ${said.replace(/[.()]/g, "\\$&")} \\(spec\\.inputV\\) and gives it at 5 V: `), inputV);
  }
  // DC is under 60 V, as 48 is; 60 is not read as a module's input.
  assert.match(run({}, [buck(48), jack({ ratingA: 2 }), led(300)])("usb-power")!.detail, /\. The rating of jack is not read, as psu takes its power in at 48 V /);
  assert.match(run({}, [buck(60), jack({ ratingA: 2 }), led(300)])("usb-power")!.detail, /within the 2000 mA jack is rated for/);
  assert.match(run({}, [line("psu", "power-supply", { inputV: "5V", outputV: "5 V", outputA: 3 }), usbc({ ratingA: 1 }), led(1500)])("usb-power")!.detail, /^led 1500 mA: 1500 mA, over the 1000 mA usbc is rated for \(spec\.ratingA 1\), under the 3000 mA psu gives /);
  // A wall adapter takes mains, or says nothing of its input, and plugs into the input: the input is read; as it is
  // where the supply takes in what it gives, written with a unit or not.
  for (const inputV of ["100-240", "100-240 V AC", "AC 24", "24Vac", "AC/DC 12", "5", "5 V", ""]) assert.match(run({}, [buck(inputV), jack({ ratingA: 2 }), led(300)])("usb-power")!.detail, /within the 2000 mA jack is rated for \(spec\.ratingA 2\), under the 3000 mA psu/, inputV);
  // A rating says what the input carries, not what comes into it: without a supply or the port's budget it can't run.
  assert.match(at({}, [usbc({ ratingA: 3 })]).detail, /^Can't run: usbc has role power-input, so the product is powered, but design\.json has no usbBudgetMa, .*, and no line has role power-supply\. Add usbBudgetMa, /);
  // Beside a battery the input is not read, its rating or the lack of one, as the supply isn't, and the check says so.
  const cell = line("cell", "battery", { mAh: 1000 });
  for (const spec of [{ ratingA: 0.1 }, {}, { ratingA: "lots" }] as Line["spec"][]) {
    const c = at({ usbBudgetMa: 500 }, [cell, usbc(spec)]);
    assert.deepEqual([c.status, c.detail], ["pass", "led 300 mA: 300 mA, 375 mA with the 1.25 margin, within the 500 mA of design.json's usbBudgetMa. The rating of usbc is not read beside cell (role battery), which may give the peaks it doesn't and charges from it"], JSON.stringify(spec));
  }
  assert.match(at({ usbBudgetMa: 500 }, [cell, psu(1), usbc({ ratingA: 3 })]).detail, /\. The output of psu and the rating of usbc are not read beside cell \(role battery\), which may give the peaks they don't and charges from them$/);
  assert.match(at({ usbBudgetMa: 500 }, [cell, usbc({ ratingA: 3 }), jack({})]).detail, /\. The rating of usbc and jack is not read beside cell \(role battery\), which may give the peaks they don't and charges from them$/);
  assert.match(at({}, [cell, usbc({ ratingA: 3 })]).detail, /, and the rating of usbc is not read beside cell \(role battery\), which may give the peaks it doesn't and charges from it\. Add usbBudgetMa if a USB port powers it too, or drop the check in rules\.ts with \{ id: "usb-power", off: true \} and hold the battery and its supply with a rule of its own$/);
});

test("a USB-C input is held to its contract: what its CC pins say it gets, or what its power delivery controller asks for", () => {
  const led = (mA: number) => line("led", "light", { currentMa: mA });
  const cin = (spec: Line["spec"], more: Partial<Line> = {}) => ({ ...line("usbc", "power-input", spec), ...more });
  // A USB-C supply, 5 V 5 A unless it says otherwise (undefined takes a field out).
  const csrc = (spec: Record<string, string | number | undefined> = {}, name = "USB-C power supply") =>
    line("psu", "power-supply", Object.fromEntries(Object.entries({ outputV: 5, outputA: 5, ...spec }).filter(([, v]) => v !== undefined)) as Line["spec"], { name });
  const at = (params: Design["params"], lines: Line[], mA = 300) => run(params, [...lines, led(mA)])("usb-power")!;
  const ask = (why: string) => `usbc is a USB-C input (${why}), but gives no spec.cc, so what a USB-C source gives it is not read: give spec.cc "Rd" where its maker's page or schematic shows a 5.1 k from each CC pin to ground, "none" where nothing is on them, or, for a power delivery controller, spec.pdV and spec.pdA, the voltage and current it asks for. A USB-C charger or a C-to-C cable gives no power to a sink with nothing on its CC pins`;
  const rdCap = (cc = "Rd") => `the 3000 mA a USB-C source gives usbc at most, at 5 V with only Rd on its CC pins (spec.cc ${JSON.stringify(cc)})`;
  const owed = (mA: number, adv = "3 A") => `usbc can't tell whether a source advertises 3 A, 1.5 A or default USB power (500 mA once a host configures it, 100 mA before) on its CC pins, as it has only Rd on them, and the parts draw ${mA} mA, which a source owes it only where it advertises ${adv}: a laptop's port or a weaker charger may give less, and makers seldom say what a supply advertises. Load-test the first unit on the supply it ships with and say on the product that it needs it, or give it a power delivery controller (spec.pdV and spec.pdA)`;

  // A USB-C input by its spec.connector, which alone decides where it gives one, or by its name; and asked what its CC
  // pins say where it gives nothing, a person's call.
  for (const connector of ["USB-C", "USB Type-C", "Type-C", "usb c receptacle", "USB_C"]) {
    const c = at({ usbBudgetMa: 500 }, [cin({ connector })]);
    assert.deepEqual([c.status, c.detail, c.lines], ["flag", `led 300 mA: 300 mA, 375 mA with the 1.25 margin, within the 500 mA of design.json's usbBudgetMa. usbc has role power-input, but gives no spec.ratingA, so the draw is not held to what it carries: give the most one piece carries, in A (its maker's rating for it and the board it is on, as 3 for a 3 A USB-C breakout, or spec.ratingMa in mA), or load-test the first unit at its heaviest use. ${ask(`its spec.connector says ${connector === "Type-C" ? "Type-C" : "USB-C"}`)}`, ["usbc"]], connector);
  }
  for (const more of [{ name: "USB Type C breakout" }, { name: "breakout", shortName: "USB-C in" }, { name: "Type-C socket" }] as Partial<Line>[])
    assert.match(at({ usbBudgetMa: 500 }, [cin({ ratingA: 3 }, more)]).detail, new RegExp(`\\. ${ask(`its name says ${more.name === "Type-C socket" ? "Type-C" : "USB-C"}`).replace(/[.()]/g, "\\$&")}$`), JSON.stringify(more));
  // Any dash reads as one, and "C-type USB" as USB-C.
  for (const [connector, why] of [["USB\u2011C", "USB-C"], ["USB\u2013C", "USB-C"], ["USB Type\u2011C", "USB-C"], ["Type\u2011C", "Type-C"], ["C-type USB", "USB-C"],
    ["TypeC", "Type-C"], ["USB\u2212C", "USB-C"], ["USB\uFF0DC", "USB-C"], ["USB\u2014C", "USB-C"], ["USB\u2010C", "USB-C"], ["USB \u2013 C", "USB-C"], ["Ctype USB", "USB-C"], ["Type-C USB", "USB-C"],
    ["Type-C receptacle (IEC 62680-1-3)", "Type-C"]]) {
    const c = at({ usbBudgetMa: 500 }, [cin({ connector, ratingA: 3 })]);
    assert.ok(c.detail.endsWith(`. ${ask(`its spec.connector says ${why}`)}`), connector);
  }
  // With no connector and no USB-C in its name, a field only a USB-C input gives: its CC pins, or what it asks for.
  assert.match(at({}, [csrc(), line("input", "power-input", { cc: "Rd", ratingA: 5 })], 2000).detail, /, within the 3000 mA a USB-C source gives input at most, at 5 V with only Rd on its CC pins \(spec\.cc "Rd"\), under /);
  assert.match(at({ usbBudgetMa: 5000 }, [line("trig", "power-input", { pdV: 9, ratingA: 5 })], 3500).detail, /, over the 3000 mA trig gets at most at 9 V by power delivery over a 3 A cable \(spec\.pdV 9, no spec\.pdA\), under /);
  assert.deepEqual(at({}, [csrc(), line("pin", "power-input", { cc: "none", ratingA: 3 }, { name: "power in" })]).lines, ["psu", "pin"]);
  // A bare "Type C" that says it is a mains plug or cord is a Europlug.
  for (const more of [{ name: "Power cord with EU Type C plug" }, { spec: { connector: "CEE 7/16 (Type C)", ratingA: 3 } }, { spec: { connector: "Type C mains plug", ratingA: 3 } }, { spec: { connector: "Type C (EU)", ratingA: 3 } }, ...["Type C plug", "Type C Europlug", "Type C mains", "Type C cord", "Type C AC inlet", "IEC Type C", "Type C to Schuko"].map((connector) => ({ spec: { connector, ratingA: 3 } }))] as Partial<Line>[])
    assert.equal(at({ usbBudgetMa: 500 }, [cin({ ratingA: 3 }, more)]).status, "pass", JSON.stringify(more));
  // A mains plug has no CC pins: a Type-C plug that says what is on them is USB-C.
  assert.deepEqual(at({}, [csrc(), cin({ connector: "Type-C plug (captive cable)", cc: "none", ratingA: 3 })]).lines, ["psu", "usbc"]);
  // Empty fields are not given.
  for (const connector of ["", null]) assert.ok(at({ usbBudgetMa: 500 }, [cin({ connector, ratingA: 3 } as Line["spec"], { name: "USB-C breakout" })]).detail.endsWith(`. ${ask("its name says USB-C")}`), String(connector));
  assert.ok(at({ usbBudgetMa: 500 }, [cin({ connector: "USB-C", cc: " ", ratingA: 3 })]).detail.endsWith(`. ${ask("its spec.connector says USB-C")}`));
  assert.equal(at({}, [csrc(), cin({ connector: "USB-C", cc: "Rd", pdV: "", ratingA: 5 })]).status, "pass");
  // A barrel jack is none, whatever its name says, and neither is a USB cable or a USB CDC port: the check reads them as
  // it did.
  for (const more of [{ spec: { connector: "barrel", cc: "none", ratingA: 3 }, name: "USB-C or barrel" }, { name: "USB cable" }, { name: "USB CDC port" }] as Partial<Line>[]) {
    const c = at({ usbBudgetMa: 500 }, [cin({ ratingA: 3 }, more)]);
    assert.deepEqual([c.status, c.detail], ["pass", "led 300 mA: 300 mA, 375 mA with the 1.25 margin, within the 500 mA of design.json's usbBudgetMa, under the 3000 mA usbc is rated for (spec.ratingA 3)"], JSON.stringify(more));
  }

  // Rd: "Rd", or its maker's words with the 5.1 k; nothing, by "none" or the like; anything else, or one resistor shared
  // by both pins or on one alone, is not read, and a person is asked.
  for (const cc of ["Rd", "rd", "5.1 k on CC1 and CC2", "5.1K pull-downs on CC1 and CC2", "5k1", "5.1 kΩ", "5.10 k", "5,1 kOhm", "5100 ohm", "two 5.1K resistors on the CC1 pins",
    "5.1 k, one resistor per CC pin", "one resistor per pin, 5.1 k", "a single 5.1 k on each CC pin", "5.11 kΩ on CC1 and CC2", "5.11k", "5110 ohm", "CC pins tied to GND via 5.1k each",
    "CC1 and CC2 each tied to ground through 5.1 kΩ", "Rd, one 5.1 k per CC pin", "5.1k on CC1 and one on CC2", "nominal 5.1 k on each CC pin", "5100 Ω", "5100 \u2126",
    "5.1k per pin (CC1 shown)", "5k1 on each CC pin", "5.1k on both pins (CC1 shown)", "2x 5.1k (CC1 shown)"]) {
    const c = at({}, [csrc(), cin({ connector: "USB-C", cc, ratingA: 5 })]);
    assert.deepEqual([c.status, c.detail], ["pass", `led 300 mA: 300 mA, 375 mA with the 1.25 margin, within ${rdCap(cc)}, under the 5000 mA psu gives at its 5 V (spec.outputA 5) and the 5000 mA usbc is rated for (spec.ratingA 5)`], cc);
  }
  for (const cc of ["pull-downs on CC", "5.1 k shared by CC1 and CC2", "5.1 k on CC1 only", "only on CC2", "one resistor, 5.1 k", "15.1 k", "51 k", "Rp",
    // Not fitted, a pin left open, one resistor for both, one pin alone, or none and the 5.1 k both.
    "without 5.1k resistors", "5.1k DNP", "Rd not fitted", "5.1k pads empty", "5.1k on CC1, CC2 NC", "CC2 left floating, 5.1k on CC1", "CC1 and CC2 share one 5.1k", "1x 5.1k", "single 5.1 k",
    "one resistor 5.1k for both pins", "5.1 k tied together", "5.1 k common to both CC pins", "5.1k on CC1", "Rd only CC2", "no shared resistor: 5.1k on each CC pin", "none on CC2, 5.1k on CC1",
    "not fitted (5.1k pads empty)", "5.1 k per pin, only CC1 fitted", "5.1k on CC1 only, not on CC2",
    // Shared by both pins, in other words.
    "CC1 and CC2 share a 5.1k", "CC1 and CC2 share the 5.1k", "CC1 and CC2 tied to a 5.1k", "CC1 and CC2 connected together through 5.1k", "CC1 and CC2 wired together to a 5.1k",
    "CC1 and CC2 bridged, 5.1k to GND", "CC1+CC2 to GND via 5.1k", "both CC pins through one 5k1", "CC1 and CC2 tied, 5.1k to GND", "CC1 and CC2 tied to each other, 5.1k to GND",
    "5.1k tied to both CC pins", "CC1 and CC2 joined, 5.1k to GND", "CC1 and CC2 shorted, 5.1k to GND", "single Rd", "1 x 5.1k", "single 5.1k resistor; CC1 and CC2 each tied to it",
    // On one pin, in other words; or not said on each.
    "5.1k on CC1, nothing on CC2", "5.1k on CC1, no resistor on CC2", "5.1k on CC1; CC2 not used", "5.1k on CC1 (CC2 unused)", "5.1k on CC1 (CC2 n/c)", "5.1k on CC1, CC2 n.c.",
    "5.1k on CC1 but not CC2", "5.1k on CC1, CC2: none", "5.1 k per pin, only on CC1 fitted", "5.1 k on CC 1", "5.1 k pull-downs",
    // Not fitted, in other words.
    "5.1k missing", "5.1k DNF", "5.1k unpopulated", "5.1k unfitted", "Rd absent", "5.1k omitted", "5.1k removed", "5.1k not populated", "5.1k not installed", "5.1k not mounted",
    "5.1k not placed", "5.1k not present", "5.1k on CC1 and CC2, CC2 is open", "5.1k on CC1 and CC2, CC2 open", "5.1k on CC1 and CC2, CC2 unconnected", "5.1k on CC1 and CC2, CC2 not connected",
    // Words that don't say, and figures that aren't 5.1 k.
    "N/A", "na", "not specified", "no info", "not stated on the product page", "Not shared: separate pull-down on each CC pin", "unknown", "15100 ohm", "15100 ohm on each CC pin", "15.1 k on each CC pin",
    "both CC pins together through 5.1k", "5.1k on both CC pins, bridged", "both CC pins joined to 5.1k", "both CC pins shorted to 5.1k"]) {
    const c = at({ usbBudgetMa: 500 }, [cin({ connector: "USB-C", cc, ratingA: 3 })]);
    assert.deepEqual([c.status, c.detail, c.lines], ["flag", `led 300 mA: 300 mA, 375 mA with the 1.25 margin, within the 500 mA of design.json's usbBudgetMa, under the 3000 mA usbc is rated for (spec.ratingA 3). usbc's spec.cc ${JSON.stringify(cc)} says neither Rd (a 5.1 k from each CC pin to ground, one per pin) nor none, so what a USB-C source gives it is not read: give spec.cc "Rd" where its maker's page or schematic shows a 5.1 k from each CC pin to ground, "none" where nothing is on them, or, for a power delivery controller, spec.pdV and spec.pdA, the voltage and current it asks for. A USB-C charger or a C-to-C cable gives no power to a sink with nothing on its CC pins`, ["usbc"]], cc);
  }
  // Its CC pins are read beside a battery and in front of a module it feeds too, where its contract is not.
  const cell = line("cell", "battery", { mAh: 1000 }), buck = line("psu", "power-supply", { inputV: 12, outputV: 5, outputA: 3 }, { name: "USB-C buck" });
  assert.match(at({ usbBudgetMa: 500 }, [cell, cin({ connector: "USB-C" })]).detail, new RegExp(`\\. ${ask("its spec.connector says USB-C").replace(/[.()]/g, "\\$&")}\\. The rating of usbc is not read beside cell`));
  assert.match(at({}, [buck, cin({ connector: "USB-C" })]).detail, new RegExp(`\\. ${ask("its spec.connector says USB-C").replace(/[.()]/g, "\\$&")}\\. The rating of usbc is not read, as psu takes its power in at 12 V`));
  assert.doesNotMatch(at({ usbBudgetMa: 500 }, [cell, cin({ connector: "USB-C", cc: "Rd" })], 2000).detail, /a USB-C source gives|can't tell/);

  // Nothing on its CC pins: a USB-C supply in the BOM gives it no power, which fails, beside a battery too; with none in
  // the BOM, an A-to-C cable still powers it, a person's call.
  const none = "usbc has nothing on its CC pins (spec.cc \"none\"), so psu, a USB-C supply (its name says USB-C), gives it no power: a USB-C source turns its 5 V on only for a sink it sees by Rd, a 5.1 k from each CC pin to ground. Use a USB-C input with them (spec.cc \"Rd\"), or one with a power delivery controller (spec.pdV and spec.pdA)";
  const dead = at({}, [csrc(), cin({ connector: "USB-C", cc: "none", ratingA: 3 })]);
  assert.deepEqual([dead.status, dead.detail, dead.lines], ["fail", none, ["psu", "usbc"]]);
  assert.deepEqual(at({}, [cin({ connector: "USB-C", cc: "no resistors" }), csrc()]).lines, ["usbc", "psu"]);
  for (const cc of ["none", "nothing", "no", "open", "NC", "not fitted", "no resistors", "No resistors fitted.", "floating", "false", "0", "-", "unconnected"]) assert.equal(at({}, [csrc(), cin({ connector: "USB-C", cc, ratingA: 3 })]).status, "fail", cc);
  assert.equal(at({ usbBudgetMa: 500 }, [cell, csrc(), cin({ connector: "USB-C", cc: "none" })]).detail, none);
  assert.match(at({}, [line("psu", "power-supply", { outputV: 5, outputA: 3, connector: "USB Type-C" }, { name: "wall adapter" }), cin({ connector: "USB-C", cc: "none" })]).detail, /, so psu, a USB-C supply \(its spec\.connector says USB-C\), gives it no power: /);
  // A supply that says USB-C by its short name, or with a non-breaking hyphen, is one too.
  assert.match(at({}, [line("psu", "power-supply", { outputV: 5, outputA: 3 }, { name: "wall adapter", shortName: "USB-C PSU" }), cin({ connector: "USB-C", cc: "none" })]).detail, /, so psu, a USB-C supply \(its name says USB-C\), gives it no power: /);
  assert.equal(at({}, [csrc({}, "Apple 20W USB\u2011C Power Adapter"), cin({ connector: "USB\u2011C", cc: "none" })]).status, "fail");
  for (const [name, connector] of [["5V 3A Type-C USB power adapter"], ["USB C Charger 65W, 2 USB-C + 1 USB-A, up to 65W"], ["65W USB-C charger (2x USB-C, 1x USB-A), up to 65 W"], ["USB-C charger 20W", "Type-C"]])
    assert.deepEqual(at({}, [line("psu", "power-supply", { outputV: 5, outputA: 3, ...(connector ? { connector } : {}) }, { name }), cin({ connector: "USB-C", cc: "none", ratingA: 3 })]).lines, ["psu", "usbc"], name);
  // The second input decides as much as the first.
  assert.deepEqual(at({}, [csrc(), cin({ connector: "USB-C", cc: "Rd", ratingA: 5 }), cin({ connector: "USB-C", cc: "none", ratingA: 5 }, { id: "usbc2" })]).lines, ["psu", "usbc2"]);
  const cable = "usbc has nothing on its CC pins (spec.cc \"not fitted\"), so a USB-C charger or port gives it no power; only a USB-A port or charger does, through an A-to-C cable, at default USB power: ship it with that cable and say so on the product, or use a USB-C input with a 5.1 k from each CC pin to ground (spec.cc \"Rd\")";
  for (const lines of [[cin({ connector: "USB-C", cc: "not fitted", ratingA: 3 })], [buck, cin({ connector: "USB-C", cc: "not fitted", ratingA: 3 })],
    [line("psu", "power-supply", { outputV: 5, outputA: 3 }, { name: "5 V adapter, EU Type C plug" }), cin({ connector: "USB-C", cc: "not fitted", ratingA: 3 })],
    // A USB-A charger shipped with an A-to-C cable, by its name or its spec.connector, which alone decides.
    [line("psu", "power-supply", { outputV: 5, outputA: 2.4 }, { name: "5 V 2.4 A USB-A charger with USB-A to USB-C cable" }), cin({ connector: "USB-C", cc: "not fitted", ratingA: 3 })],
    [line("psu", "power-supply", { outputV: 5, outputA: 2, connector: "USB-A" }, { name: "5 V 2 A charger with USB-C cable" }), cin({ connector: "USB-C", cc: "not fitted", ratingA: 3 })],
    ...["USB-C charger with A-to-C cable", "USB-C charger, AtoC cable", "5 V charger with USB Type-A to USB Type-C cable", "USB-C charger, Type-A to Type-C cable"].map((name) =>
      [line("psu", "power-supply", { outputV: 5, outputA: 2 }, { name }), cin({ connector: "USB-C", cc: "not fitted", ratingA: 3 })]),
    // A bare Type-C connector on a supply says no more than its name.
    [line("psu", "power-supply", { outputV: 5, outputA: 2, connector: "Type-C" }, { name: "wall adapter" }), cin({ connector: "USB-C", cc: "not fitted", ratingA: 3 })],
    // Beside a battery, two supplies: no one of them plugs in.
    [cell, csrc(), line("psu2", "power-supply", { outputV: 5, outputA: 2 }, { name: "5 V adapter" }), cin({ connector: "USB-C", cc: "not fitted", ratingA: 3 })]]) {
    const c = at({ usbBudgetMa: 500 }, lines);
    assert.deepEqual([c.status, c.lines], ["flag", ["usbc"]], JSON.stringify(lines));
    assert.match(c.detail, new RegExp(`\\. ${cable.replace(/[.()]/g, "\\$&")}(\\. The (rating|output)|$)`), JSON.stringify(lines));
  }
  // A power delivery controller shows Rd itself: what its CC pins say is not read.
  assert.equal(at({}, [csrc({ outputV: "5/9" }), cin({ connector: "USB-C", cc: "none", pdV: 9, pdA: 2, ratingA: 3 })]).status, "pass");

  // On Rd alone it gets at most 3 A, at 5 V: that holds an input with no rating, or a rating over it; a rating it ties
  // or is under holds as before.
  const rd = (spec: Line["spec"] = {}) => cin({ connector: "USB-C", cc: "Rd", ratingA: 5, ...spec });
  const r5 = "the 5000 mA usbc is rated for (spec.ratingA 5)";
  const fits = at({}, [csrc(), rd()], 2400);
  assert.deepEqual([fits.status, fits.detail, fits.lines], ["flag", `led 2400 mA: 2400 mA, 3000 mA with the 1.25 margin, within ${rdCap()}, under the 5000 mA psu gives at its 5 V (spec.outputA 5) and the 5000 mA usbc is rated for (spec.ratingA 5). ${owed(2400)}`, ["usbc"]]);
  assert.match(at({}, [csrc(), rd()], 2400.1).detail, new RegExp(`^led 2400\\.1 mA: 2400\\.1 mA, fits ${rdCap().replace(/[.()"]/g, "\\$&")}, under the 5000 mA psu gives at its 5 V \\(spec\\.outputA 5\\) and ${r5.replace(/[.()]/g, "\\$&")}, but not with the 1\\.25 margin \\(3000\\.13 mA\\): measure the first unit at its heaviest use, or give usbc a power delivery controller that asks for more \\(spec\\.pdV and spec\\.pdA\\) \\(each line's spec\\.currentMa is read as drawn from psu at its 5 V: `));
  const tie = at({}, [csrc(), rd()], 3000);
  assert.deepEqual([tie.status, tie.lines], ["flag", ["led", "usbc"]]);
  assert.ok(tie.detail.endsWith(`. ${owed(3000)}`), tie.detail);
  const past = at({}, [csrc(), rd()], 3000.1);
  assert.deepEqual([past.status, past.lines], ["fail", ["led"]]);
  assert.match(past.detail, /, over the 3000 mA a USB-C source gives usbc at most, at 5 V with only Rd on its CC pins \(spec\.cc "Rd"\), under the 5000 mA psu gives at its 5 V \(spec\.outputA 5\) and the 5000 mA usbc is rated for \(spec\.ratingA 5\): draw less, or give usbc a power delivery controller that asks for more \(spec\.pdV and spec\.pdA\) \(each line's spec\.currentMa is read as drawn from psu at its 5 V: give a part behind a regulator the current at its input\)$/);
  assert.doesNotMatch(past.detail, /can't tell/);
  assert.match(at({}, [csrc({ outputA: 2 }), rd()], 3500).detail, /: draw less, or use a supply that gives more and set psu's spec\.outputA to it, and give usbc a power delivery controller that asks for more \(spec\.pdV and spec\.pdA\) \(each/);
  assert.match(at({ usbBudgetMa: 1500 }, [rd({ ratingA: "" })], 1000).detail, /within the 1500 mA of design\.json's usbBudgetMa, under the 3000 mA a USB-C source gives usbc at most, at 5 V with only Rd on its CC pins \(spec\.cc "Rd"\)\. usbc has role power-input, but gives no spec\.ratingA/);
  // Over default USB power, only a source that advertises more owes it a draw, which Rd alone can't read: a person's
  // call, 1.5 A or 3 A by the draw.
  for (const [mA, adv] of [[400, ""], [500, ""], [501, "1.5 A or 3 A"], [1500, "1.5 A or 3 A"], [1501, "3 A"]] as const) {
    const c = at({}, [csrc(), rd({ ratingA: 3 })], mA);
    assert.deepEqual([c.status, c.lines], adv ? ["flag", ["usbc"]] : ["pass", undefined], String(mA));
    assert.equal(c.detail.endsWith(`. ${owed(mA, adv)}`), !!adv, String(mA));
  }

  // A USB-C supply gives an input on Rd alone 5 V: one whose spec.outputV lists no 5 V figure can't be read.
  const v5 = at({}, [csrc({ outputV: 20 }), rd()]);
  assert.deepEqual([v5.status, v5.detail, v5.lines], ["fail", `Can't run: usbc has only Rd on its CC pins (spec.cc "Rd"), so psu, a USB-C supply, gives it 5 V, but psu's spec.outputV 20 has no 5 V figure, which every USB-C source offers, so it lists only some of what psu offers and its spec.outputA is not read as what it gives usbc: give psu's spec.outputV every voltage on its label (as "5/9/15/20") and spec.outputA its current at 5 V, or give usbc a power delivery controller that asks for one it gives (spec.pdV and spec.pdA)`, ["psu", "usbc"]]);
  for (const outputV of [4.5, 5, 5.1, 5.5, "5/9/15/20", "5 V", "", undefined]) assert.equal(at({}, [csrc({ outputV }), rd()]).status, "pass", String(outputV));
  for (const outputV of [4.4, 5.6, "9/20"]) assert.match(at({}, [csrc({ outputV }), rd()]).detail, /^Can't run: usbc has only Rd /, String(outputV));
  // Not a supply that doesn't say USB-C, or a module the input feeds.
  assert.equal(at({}, [line("psu", "power-supply", { outputV: 12, outputA: 2 }, { name: "12 V adapter" }), rd(), { ...line("jack", "power-input", { connector: "barrel", ratingA: 2 }) }]).status, "pass");

  // A power delivery controller: what it asks for holds, at its voltage, which a USB-C supply must list.
  const pd = (spec: Line["spec"] = {}) => cin({ connector: "USB-C", pdV: 9, ratingA: 5, ...spec });
  const ok = at({}, [csrc({ outputV: 9, outputA: 3 }), pd({ pdA: 2 })]);
  assert.deepEqual([ok.status, ok.detail, ok.lines], ["pass", `led 300 mA: 300 mA, 375 mA with the 1.25 margin, within the 2000 mA usbc asks for at 9 V by power delivery (spec.pdV 9, spec.pdA 2), under the 3000 mA psu gives at its 9 V (spec.outputA 3) and ${r5}`, undefined]);
  assert.match(at({}, [csrc({ outputV: "5/9/15/20", outputA: 3 }), pd({ pdMa: 2000 })]).detail, /within the 2000 mA usbc asks for at 9 V by power delivery \(spec\.pdV 9, spec\.pdMa 2000\), under the 3000 mA psu gives \(spec\.outputA 3\) and the 5000 mA usbc is rated for \(spec\.ratingA 5\)$/);
  assert.match(at({}, [csrc({ outputV: 9, outputA: 3 }), pd({ pdA: 2 })], 1700).detail, /\(2125 mA\): measure the first unit at its heaviest use, or ask for more by power delivery \(each line's/);
  assert.match(at({}, [csrc({ outputV: 9, outputA: 3 }), pd({ pdA: 2 })], 2500).detail, /: draw less, or ask for more by power delivery and set usbc's spec\.pdA to it \(each line's/);
  assert.match(at({}, [csrc({ outputV: 9, outputA: 3 }), pd({ pdA: 2, ratingA: 1.5 })]).detail, /within the 1500 mA usbc is rated for \(spec\.ratingA 1\.5\), under the 3000 mA psu gives at its 9 V \(spec\.outputA 3\)$/);
  // Without spec.pdA, the 3 A a standard cable carries.
  assert.match(at({}, [csrc({ outputV: 9 }), pd()]).detail, /within the 3000 mA usbc gets at most at 9 V by power delivery over a 3 A cable \(spec\.pdV 9, no spec\.pdA\), under the 5000 mA psu/);
  // Over 3 A takes a 5 A e-marked cable, a person's call; over 5 A no source gives.
  const five = at({}, [csrc({ outputV: 20 }), pd({ pdV: 20, pdA: 5 })]);
  assert.deepEqual([five.status, five.lines], ["flag", ["usbc"]]);
  assert.match(five.detail, /\. usbc asks for 5 A by power delivery \(spec\.pdA 5\): a USB-C source gives more than 3 A only over a 5 A e-marked cable, and the power delivery rules oblige a charger to give more than 3 A only at 20 V \(rated over 60 W, over a 5 A e-marked cable\), at EPR's 28, 36 and 48 V, and from 15 V up by an EPR charger's adjustable supply \(AVS\), over an EPR cable \(e-marked for 50 V and 5 A\), to a controller that asks for EPR mode and AVS, so many give at most 3 A at other voltages: check that the supply and cable it ships with give it, or load-test the first unit$/);
  assert.equal(at({}, [csrc({ outputV: 20 }), pd({ pdV: 20, pdMa: 3000 })]).status, "pass");
  for (const [spec, said] of [[{ pdA: 6 }, "usbc asks for 6 A by power delivery (spec.pdA 6), more than any USB-C source gives (5 A, over a 5 A e-marked cable): ask for 5 A or less"],
    [{ pdMa: 5000.5 }, "usbc asks for 5.0005 A by power delivery (spec.pdMa 5000.5), more than any USB-C source gives (5 A, over a 5 A e-marked cable): ask for 5 A or less"],
    [{ pdV: "9 V" }, `usbc's spec.pdV "9 V" is not a bare number of V over 0 (as 9, not "9 V")`], [{ pdV: 0 }, "usbc's spec.pdV 0 is not a bare number of V over 0 (as 9, not \"9 V\")"],
    [{ pdA: "2 A" }, `usbc's spec.pdA "2 A" is not a bare number of A over 0 (as 3, not "3 A")`], [{ pdA: 2, pdMa: 2000 }, "usbc gives both spec.pdA and spec.pdMa: give one"],
    [{ pdMa: "2000 mA" }, `usbc's spec.pdMa "2000 mA" is not a bare number of mA over 0 (as 3000, not "3000 mA")`]] as const) {
    const c = at({}, [csrc({ outputV: 9 }), pd(spec)]);
    assert.deepEqual([c.status, c.detail, c.lines], ["fail", said, ["usbc"]], JSON.stringify(spec));
  }
  assert.match(at({}, [csrc({ outputV: 9 }), pd({ pdV: "9 V", ratingA: "3 A" })]).detail, /^usbc's spec\.ratingA "3 A" is not/);
  // A USB-C supply gives only the voltages it lists: one that doesn't list what the controller asks for fails, and one
  // that lists none can't be read past 5 V.
  const v9 = at({}, [csrc({ outputV: 5.1, outputA: 3 }), pd({ pdA: 2 })]);
  assert.deepEqual([v9.status, v9.detail, v9.lines], ["fail", `psu gives 5.1 V (spec.outputV 5.1), not the 9 V usbc asks for by power delivery (spec.pdV 9): a source gives only the voltages it offers, and usbc's controller then gets a lower one it offers (5 V, or the next one down) or no power, by its make. Use a supply that offers 9 V, giving its spec.outputV every voltage on its label (as "5/9/15/20"), or set usbc's spec.pdV to one psu offers`, ["psu", "usbc"]]);
  assert.match(at({}, [csrc({ outputV: "5 V" }), pd()]).detail, /^psu gives 5 V \(spec\.outputV 5 V\), not the 9 V /);
  for (const outputV of [9, 9.4, 8.6, "5/9/15/20", "9V"]) assert.notEqual(at({}, [csrc({ outputV }), pd()]).status, "fail", String(outputV));
  for (const outputV of ["5/9.5", "5/8.5", "5/12", "5/15/20"]) assert.match(at({}, [csrc({ outputV }), pd()]).detail, /^psu gives .* not the 9 V usbc asks for/, String(outputV));
  // Every USB-C source offers 5 V: a list without it is only some of what the supply offers, and can't be read.
  for (const outputV of [9.5, 8.5, 12, "15/20"]) assert.equal(at({}, [csrc({ outputV }), pd()]).detail, `Can't run: usbc asks psu, a USB-C supply, for 9 V by power delivery (spec.pdV 9), but psu's spec.outputV ${outputV} has neither a 9 V figure nor a 5 V one, which every USB-C source offers, so it lists only some of what psu offers: give psu's spec.outputV every voltage on its label (as "5/9/15/20")`, String(outputV));
  assert.match(at({}, [csrc({ outputV: 20 }), pd({ pdV: 5.4 })]).detail, /^Can't run: usbc asks psu, a USB-C supply, for 5\.4 V by power delivery \(spec\.pdV 5\.4\), but psu's spec\.outputV 20 has no 5 V figure/);
  const pd5 = at({}, [csrc({ outputV: 20 }), pd({ pdV: 5, pdA: 2 })]);
  assert.deepEqual([pd5.status, pd5.detail, pd5.lines], ["fail", `Can't run: usbc asks psu, a USB-C supply, for 5 V by power delivery (spec.pdV 5), but psu's spec.outputV 20 has no 5 V figure, which every USB-C source offers, so it lists only some of what psu offers and its spec.outputA is not read as what it gives usbc: give psu's spec.outputV every voltage on its label (as "5/9/15/20") and spec.outputA its current at 5 V`, ["psu", "usbc"]]);
  assert.match(at({}, [line("psu", "power-supply", { outputV: 20, outputMa: 3000 }, { name: "USB-C charger" }), rd()]).detail, /and its spec\.outputMa is not read as what it gives usbc: give psu's spec\.outputV every voltage on its label \(as "5\/9\/15\/20"\) and spec\.outputMa its current at 5 V, or /);
  // A range doesn't say which voltages it offers; a current or a power beside the voltages is not one of them.
  for (const outputV of ["5V-20V", "5 - 20 V", "5~20V", "5 to 20 V", "3.3-21V", "5\u201320 V", "3.3-21.5V", "5-20", "PPS 3.3-21V", "Output 5 - 12"]) {
    const c = at({}, [csrc({ outputV }), pd()]);
    assert.deepEqual([c.status, c.detail, c.lines], ["fail", `Can't run: psu's spec.outputV ${JSON.stringify(outputV)} gives a range and no fixed voltage, which doesn't say which voltages psu, a USB-C supply, offers usbc: give psu's spec.outputV every voltage on its label (as "5/9/15/20")`, ["psu", "usbc"]], outputV);
  }
  for (const outputV of ["9V 5.5A", "9 V / 5 A", "20V 5W", "9V-5A", "20V 5Amps", "20V 5 amps", "20 V, 5 Amp", "65 Watts 20V", "20V, 5 Watts standby", "9V (QC 5.0)"]) assert.match(at({}, [csrc({ outputV }), rd()]).detail, /^Can't run: usbc has only Rd /, outputV);
  for (const outputV of ["5V 3A", "5V/3A, 9V/2A", "5V-3A", "5V-3Amps", "5V-2400mA", "5V-2.4A", "USB 5 V / 9 V"]) assert.equal(at({}, [csrc({ outputV }), rd()]).status, "pass", outputV);
  // A label's fixed voltages beside its programmable range (PPS) are what it offers; a version is not a voltage.
  for (const outputV of ["5V\u23933A / 9V\u23933A / 15V\u23933A / 20V\u23933.25A; PPS: 3.3-21V\u23933A", "5/9/15/20 V, PPS 3.3-11 V", "5V/9V/12V/15V/20V (PD3.0), 3.3-21V (PPS)", "PD 3.0 - 5/9/15/20 V"]) {
    assert.equal(at({}, [csrc({ outputV }), pd({ pdA: 2 })]).status, "pass", outputV);
    assert.equal(at({}, [csrc({ outputV }), rd()]).status, "pass", outputV);
  }
  assert.equal(at({}, [csrc({ outputV: "20V-100W" }), pd({ pdV: 20 })]).status, "pass");
  for (const outputV of ["65W", "USB PD"]) assert.equal(at({}, [csrc({ outputV }), pd()]).detail, `Can't run: usbc asks psu for 9 V by power delivery (spec.pdV 9), but psu's spec.outputV ${JSON.stringify(outputV)} lists no voltage: give every voltage on its label (as 5.1, or "5/9/15/20")`, outputV);
  // A supply that doesn't say USB-C is read the same where every input is USB-C, as only it plugs into them.
  assert.equal(at({}, [line("psu", "power-supply", { inputV: "100-240V AC", outputV: 15, outputA: 3 }, { name: "45W GaN wall charger" }), rd()], 2000).detail, `Can't run: usbc has only Rd on its CC pins (spec.cc "Rd"), so psu, the supply that plugs into usbc, gives it 5 V, but psu's spec.outputV 15 has no 5 V figure, which every USB-C source offers, so it lists only some of what psu offers and its spec.outputA is not read as what it gives usbc: give psu's spec.outputV every voltage on its label (as "5/9/15/20") and spec.outputA its current at 5 V, or give usbc a power delivery controller that asks for one it gives (spec.pdV and spec.pdA)`);
  assert.equal(at({}, [line("psu", "power-supply", { outputV: 9, outputA: 3 }, { name: "Apple 30W adapter" }), pd({ pdV: 20, pdA: 1.5 })], 1000).detail, `Can't run: usbc asks psu, the supply that plugs into it, for 20 V by power delivery (spec.pdV 20), but psu's spec.outputV 9 has neither a 20 V figure nor a 5 V one, which every USB-C source offers, so it lists only some of what psu offers: give psu's spec.outputV every voltage on its label (as "5/9/15/20")`);
  assert.equal(at({}, [line("psu", "power-supply", { outputV: "5-20V", outputA: 3 }, { name: "charger" }), rd()]).detail, `Can't run: psu's spec.outputV "5-20V" gives a range and no fixed voltage, which doesn't say which voltages psu, the supply that plugs into usbc, offers it: give psu's spec.outputV every voltage on its label (as "5/9/15/20")`);
  const gan = at({}, [line("psu", "power-supply", { outputV: "5/9/15/20", outputA: 3 }, { name: "45W GaN wall charger" }), rd()], 2000);
  assert.deepEqual([gan.status, gan.lines], ["flag", ["usbc"]]);
  assert.ok(gan.detail.endsWith(`. ${owed(2000)}`), gan.detail);
  assert.match(at({}, [line("psu", "power-supply", { outputV: 5, outputA: 2.4 }, { name: "USB-A charger with A-to-C cable" }), pd({ pdA: 2 })]).detail, /^psu gives 5 V \(spec\.outputV 5\), not the 9 V usbc asks for /);
  // 5 V is from 4.5 to 5.5, any other within 5%; power delivery gives from 5 V to 48 V, and an ask from 4.5 is read as 5 V.
  assert.equal(at({}, [csrc({ outputV: 4.6 }), pd({ pdV: 5.4 })]).status, "pass");
  assert.match(at({}, [csrc({ outputV: "5/5.5" }), pd({ pdV: 5.8 })]).detail, /^psu gives 5\/5\.5 V \(spec\.outputV 5\/5\.5\), not the 5\.8 V /);
  assert.equal(at({}, [csrc({ outputV: undefined }), pd({ pdV: 5.5 })]).status, "pass");
  assert.match(at({}, [csrc({ outputV: undefined }), pd({ pdV: 5.6 })]).detail, /^Can't run: usbc asks psu for 5\.6 V by power delivery/);
  for (const [pdV, said] of [[3.3, "usbc asks for 3.3 V by power delivery (spec.pdV 3.3), under 5 V, the lowest a USB-C source gives by it: ask for 5 V or more"],
    [4.4, "usbc asks for 4.4 V by power delivery (spec.pdV 4.4), under 5 V, the lowest a USB-C source gives by it: ask for 5 V or more"],
    [48.5, "usbc asks for 48.5 V by power delivery (spec.pdV 48.5), over 48 V, the most a USB-C source gives by it: ask for 48 V or less"]] as const) {
    const c = at({}, [csrc({ outputV: undefined }), pd({ pdV })]);
    assert.deepEqual([c.status, c.detail, c.lines], ["fail", said, ["usbc"]], String(pdV));
  }
  for (const pdV of [4.5, 48]) assert.doesNotMatch(at({}, [csrc({ outputV: undefined }), pd({ pdV })]).detail, /lowest|the most a USB-C source gives by it/, String(pdV));
  assert.equal(at({}, [csrc({ outputV: 5.1 }), pd({ pdV: 5 })]).status, "pass");
  const novolts = at({}, [csrc({ outputV: undefined }), pd()]);
  assert.deepEqual([novolts.status, novolts.detail, novolts.lines], ["fail", `Can't run: usbc asks psu for 9 V by power delivery (spec.pdV 9), but psu gives no spec.outputV: give every voltage on its label (as 5.1, or "5/9/15/20")`, ["psu", "usbc"]]);
  assert.equal(at({}, [csrc({ outputV: undefined }), pd({ pdV: 5 })]).status, "pass");

  // An input held by its contract is pieces in a unit too; and beside another input, the lowest holds.
  const half = at({ usbBudgetMa: 500 }, [{ ...rd({ ratingA: "" }), qtyPerUnit: 0.5 }]);
  assert.deepEqual([half.status, half.detail, half.lines], ["fail", "Can't run: usbc (role power-input) is 0.5 to a unit (qtyPerUnit), but the check holds each unit's draw to the inputs in it: give it the pieces in one unit, 1 or more", ["usbc"]]);
  assert.equal(at({ usbBudgetMa: 500 }, [{ ...cin({ connector: "USB-C", cc: "none" }), qtyPerUnit: 0.5 }]).status, "flag");
  const twin = at({}, [csrc(), rd(), line("jack", "power-input", { connector: "barrel", ratingA: 2 })]);
  assert.match(twin.detail, /within the 2000 mA jack is rated for \(spec\.ratingA 2\), under the 3000 mA a USB-C source gives usbc at most, at 5 V with only Rd on its CC pins \(spec\.cc "Rd"\), the 5000 mA psu gives at its 5 V \(spec\.outputA 5\) and the 5000 mA usbc is rated for \(spec\.ratingA 5\)\. Each piece of usbc and jack is read as powering the product alone, carrying all it draws$/);
  assert.equal(twin.detail.split("Each piece").length, 2);
  // A contract says the most a source gives, not what comes in: without a supply or the port's budget it can't run.
  assert.match(at({}, [rd()]).detail, /^Can't run: usbc has role power-input, so the product is powered, but design\.json has no usbBudgetMa, /);
  assert.match(at({ usbBudgetMa: 3000 }, [rd()], 2500).detail, /\(3125 mA\): measure the first unit at its heaviest use, or design for a port that gives more, and give usbc a power delivery controller that asks for more \(spec\.pdV and spec\.pdA\) \(each line's spec\.currentMa is read as drawn through usbc: give a part behind a regulator/);
  // Through an input held by its contract alone, where no supply is given.
  assert.match(at({ usbBudgetMa: 3500 }, [rd({ ratingA: "" })], 2500).detail, /, or give usbc a power delivery controller that asks for more \(spec\.pdV and spec\.pdA\) \(each line's spec\.currentMa is read as drawn through usbc: give /);

  // A rating at or under 3 A hides the contract only until the draw is over it too: then both are asked for more.
  const side = " (each line's spec.currentMa is read as drawn from psu at its 5 V: give a part behind a regulator the current at its input)";
  const ctl = (why = ", as on Rd alone a USB-C source gives usbc at most 3000 mA") => `give usbc a power delivery controller that asks for more (spec.pdV and spec.pdA)${why}`;
  for (const ratingA of [3, 2]) {
    const c = at({}, [csrc(), rd({ ratingA })], 3500);
    assert.deepEqual([c.status, c.lines], ["fail", ["led"]], String(ratingA));
    assert.ok(c.detail.endsWith(`: draw less, or use an input rated for more and set usbc's spec.ratingA to it, and ${ctl()}${side}`), c.detail);
  }
  assert.ok(at({}, [csrc(), rd({ ratingA: 3 })], 2700).detail.includes(`(3375 mA): measure the first unit at its heaviest use, or use an input rated for more, and ${ctl()}${side}`));
  assert.ok(at({}, [csrc(), rd({ ratingA: 2 })], 1900).detail.includes(`(2375 mA): measure the first unit at its heaviest use, or use an input rated for more${side}`));
  assert.ok(at({}, [csrc(), rd({ ratingA: 3.5 })], 4000).detail.includes(`: draw less, or use an input rated for more and set usbc's spec.ratingA to it, and ${ctl("")}${side}`));
  const pside = side.replace("5 V", "9 V");
  assert.ok(at({}, [csrc({ outputV: 9 }), pd({ ratingA: 3 })], 3500).detail.endsWith(`: draw less, or use an input and a USB-C contract that give more and set usbc's spec.ratingA and usbc's spec.pdA to them${pside}`));
  assert.ok(at({}, [csrc({ outputV: 9 }), pd({ pdA: 3, ratingA: 3.5 })], 4000).detail.endsWith(`: draw less, or use an input and a USB-C contract that give more and set usbc's spec.ratingA and usbc's spec.pdA to them${pside}`));
  // One input on Rd and one asking by power delivery: each its own way to more.
  const mixed = at({}, [csrc(), rd(), cin({ connector: "USB-C", pdV: 5, pdA: 2, ratingA: 5 }, { id: "usbc2" })], 3500);
  assert.ok(mixed.detail.includes(`: draw less, or ask for more by power delivery and set usbc2's spec.pdA to it, and ${ctl("")}${side}. Each piece`), mixed.detail);
  const two = at({}, [csrc({ outputV: 9, outputA: 2 }), pd({ pdA: 2 }), cin({ connector: "USB-C", pdV: 9, pdA: 2, ratingA: 5 }, { id: "usbc2" })], 3500);
  assert.ok(two.detail.includes(`: draw less, or use a supply and USB-C contracts that give more and set psu's spec.outputA, usbc's spec.pdA and usbc2's spec.pdA to them${pside}. Each piece`), two.detail);
  // Two inputs on Rd alone over default USB power.
  const pair = at({}, [csrc(), rd(), cin({ connector: "USB-C", cc: "Rd", ratingA: 5 }, { id: "usbc2" })], 2000);
  assert.deepEqual([pair.status, pair.lines], ["flag", ["usbc", "usbc2"]]);
  assert.ok(pair.detail.endsWith(". usbc and usbc2 can't tell whether a source advertises 3 A, 1.5 A or default USB power (500 mA once a host configures it, 100 mA before) on their CC pins, as they have only Rd on them, and the parts draw 2000 mA, which a source owes each only where it advertises 3 A: a laptop's port or a weaker charger may give less, and makers seldom say what a supply advertises. Load-test the first unit on the supply it ships with and say on the product that it needs it, or give them a power delivery controller (spec.pdV and spec.pdA)"), pair.detail);
  // A power delivery contract says what the source gives: no default-power flag.
  const asked = at({}, [csrc({ outputV: 9, outputA: 3 }), pd({ pdA: 2 })], 1200);
  assert.deepEqual([asked.status, asked.lines], ["pass", undefined]);
  // A figure next to a limit is not rounded onto it.
  assert.match(at({}, [csrc({ outputV: 20 }), pd({ pdV: 20, pdMa: 3000.4 })]).detail, /\. usbc asks for 3\.0004 A by power delivery \(spec\.pdMa 3000\.4\): a USB-C source gives more than 3 A only/);
  assert.match(at({}, [csrc(), rd()], 500.004).detail, /and the parts draw 500\.004 mA, which a source owes it only where it advertises 1\.5 A or 3 A/);
  assert.match(at({}, [csrc(), rd()], 1500.004).detail, /and the parts draw 1500\.004 mA, which a source owes it only where it advertises 3 A/);
  // Where the draw is read at another supply's voltage, a contract is not held to it, and says so.
  const twelve = at({}, [line("psu", "power-supply", { outputV: 12, outputA: 2 }, { name: "12 V 2 A adapter" }), rd(), line("jack", "power-input", { connector: "barrel", ratingA: 5 })], 1500);
  assert.deepEqual([twelve.status, twelve.lines], ["pass", undefined]);
  assert.ok(twelve.detail.endsWith(`. Each piece of usbc and jack is read as powering the product alone, carrying all it draws. usbc's USB-C contract (spec.cc "Rd") is not held to the draw, as each line's spec.currentMa is read as drawn from psu at its 12 V, not at the 5 V usbc gets: the check doesn't work out the current through it yet`), twelve.detail);
  assert.match(at({}, [line("psu", "power-supply", { outputV: "12V", outputA: 4 }, { name: "12 V adapter" }), pd({ pdA: 2 }), line("jack", "power-input", { connector: "barrel", ratingA: 5 })], 2500).detail, /\. usbc's USB-C contract \(spec\.pdV 9, spec\.pdA 2\) is not held to the draw, as each line's spec\.currentMa is read as drawn from psu at its 12 V, not at the 9 V usbc gets: /);
  // A power delivery contract that ties another figure.
  assert.ok(at({}, [csrc({ outputV: 9, outputA: 3 }), pd({ pdA: 3 })]).detail.includes(", within the 3000 mA psu gives at its 9 V (spec.outputA 3), which usbc asks for too at 9 V by power delivery (spec.pdV 9, spec.pdA 3), under the 5000 mA usbc is rated for (spec.ratingA 5)"));
  assert.ok(at({}, [csrc({ outputV: 9, outputA: 3 }), pd()]).detail.includes(", within the 3000 mA psu gives at its 9 V (spec.outputA 3), which usbc gets at most too at 9 V by power delivery over a 3 A cable (spec.pdV 9, no spec.pdA), under the 5000 mA usbc is rated for (spec.ratingA 5)"));
  // The second input decides the voltage and the advice as much as the first.
  assert.deepEqual(at({}, [csrc(), rd(), cin({ connector: "USB-C", pdV: 9, pdA: 2, ratingA: 5 }, { id: "usbc2" })]).lines, ["psu", "usbc2"]);
  const both = at({}, [csrc(), rd({ ratingA: 3 }), cin({ connector: "USB-C", cc: "Rd", ratingA: 3 }, { id: "usbc2" })], 3500).detail;
  assert.ok(both.includes(", and give usbc and usbc2 a power delivery controller that asks for more (spec.pdV and spec.pdA), as on Rd alone a USB-C source gives usbc and usbc2 at most 3000 mA"), both);
  // Another supply's range holds the contract where it takes in its voltage, and not where it doesn't.
  const jack = line("jack", "power-input", { connector: "barrel", ratingA: 5 });
  assert.doesNotMatch(at({}, [line("psu", "power-supply", { outputV: "5-12V", outputA: 3 }, { name: "adapter" }), rd(), jack]).detail, /is not held/);
  // A range is read within 5% at either end, as a single voltage is.
  assert.doesNotMatch(at({}, [line("psu", "power-supply", { outputV: "5.2-12V", outputA: 3 }, { name: "adapter" }), rd(), jack]).detail, /is not held/);
  assert.match(at({}, [line("psu", "power-supply", { outputV: "5.3-12V", outputA: 3 }, { name: "adapter" }), rd(), jack]).detail, /is not held/);
  assert.doesNotMatch(at({}, [line("psu", "power-supply", { outputV: "3.3-4.8V", outputA: 3 }, { name: "adapter" }), rd(), jack]).detail, /is not held/);
  assert.match(at({}, [line("psu", "power-supply", { outputV: "3.3-4.7V", outputA: 3 }, { name: "adapter" }), rd(), jack]).detail, /is not held/);
  assert.match(at({}, [line("psu", "power-supply", { outputV: "12-24V", outputA: 3 }, { name: "adapter" }), rd(), jack]).detail, /\. usbc's USB-C contract \(spec\.cc "Rd"\) is not held to the draw, as each line's spec\.currentMa is read as drawn from psu at its 12-24 V, not at the 5 V usbc gets: /);
  // A contract not held still asks for its charger, and alone doesn't make the inputs each power the product.
  const apartBig = at({}, [line("psu", "power-supply", { outputV: 12, outputA: 4 }, { name: "12 V adapter" }), pd({ pdA: 5 }), jack]);
  assert.deepEqual([apartBig.status, apartBig.lines], ["flag", ["usbc"]]);
  assert.match(apartBig.detail, /\. usbc asks for 9 V at 5 A by power delivery \(spec\.pdV 9, spec\.pdA 5\), and no supply in the BOM plugs into it: the power rules oblige a USB-C charger to give more than 3 A only at 20 V/);
  assert.match(at({}, [line("psu", "power-supply", { outputV: 12, outputA: 4 }, { name: "12 V adapter" }), pd({ pdV: 5, pdA: 5 }), jack]).detail, /\. usbc asks for 5 A by power delivery \(spec\.pdA 5\): a USB-C source gives more than 3 A only over a 5 A e-marked cable/);
  assert.doesNotMatch(at({}, [line("psu", "power-supply", { outputV: 12, outputA: 4 }, { name: "12 V adapter" }), rd({ ratingA: "" }), line("jack", "power-input", { connector: "barrel" })]).detail, /Each piece/);
  // 5 V is any figure from 4.5 to 5.5 for a contract at 5.5 V or less.
  const near = at({}, [line("psu", "power-supply", { outputV: 5.1, outputA: 3 }, { name: "adapter" }), pd({ pdV: 5.4, pdA: 2 }), line("jack", "power-input", { connector: "barrel", ratingA: 5 })], 1000);
  assert.match(near.detail, /, within the 2000 mA usbc asks for at 5\.4 V by power delivery \(spec\.pdV 5\.4, spec\.pdA 2\), /);
  assert.doesNotMatch(near.detail, /is not held/);
  for (const spec of [{ outputV: 5, outputA: 4 }, { outputA: 4 }] as Record<string, number>[]) assert.match(at({}, [line("psu", "power-supply", spec, { name: "adapter" }), rd(), line("jack", "power-input", { connector: "barrel", ratingA: 5 })], 2500).detail, /: 2500 mA, fits the 3000 mA a USB-C source gives usbc at most, /, JSON.stringify(spec));

  // Ponder's own breakout and supply, its 5.1 k on each CC pin read as Rd, under a load of 2086 mA.
  const bom = read<Bom>("ponder", "bom.json"), mine = ["psu", "usbc"].map((id) => bom.lines.find((l) => l.id === id)!);
  const ponder = run({}, [...mine, line("load", "load", { currentMa: 2086 })])("usb-power")!;
  assert.deepEqual([ponder.status, ponder.detail, ponder.lines], ["flag", `load 2086 mA: 2086 mA, 2607.5 mA with the 1.25 margin, within the 3000 mA psu gives at its 5.1 V (spec.outputA 3), which a USB-C source gives usbc at most too, at 5 V with only Rd on its CC pins (spec.cc "5.1 k on CC1 and CC2"). usbc has role power-input, but gives no spec.ratingA, so the draw is not held to what it carries: give the most one piece carries, in A (its maker's rating for it and the board it is on, as 3 for a 3 A USB-C breakout, or spec.ratingMa in mA), or load-test the first unit at its heaviest use. ${owed(2086)}`, ["usbc"]]);
});

test("a power delivery contract over 5.5 V that no supply in the BOM plugs into is held to the charger the power rules oblige to give it", () => {
  const led = (mA: number) => line("led", "light", { currentMa: mA });
  const pd = (spec: Line["spec"] = {}, id = "usbc") => ({ ...line(id, "power-input", { connector: "USB-C", pdV: 9, ratingA: 5, ...spec }), id });
  const csrc = (outputV: string | number) => line("psu", "power-supply", { outputV, outputA: 5 }, { name: "USB-C power supply" });
  const jack = line("jack", "power-input", { connector: "barrel", ratingA: 5 }), twelve = line("psu", "power-supply", { outputV: 12, outputA: 5 }, { name: "12 V adapter" });
  const at = (spec: Line["spec"], more: Line[] = [], mA = 300, params: Design["params"] = { usbBudgetMa: 5000 }) => run(params, [...more, pd(spec), led(mA)])("usb-power")!;
  const ask = "list the charger it ships with in the BOM (role power-supply, spec.connector USB-C, every voltage on its label in spec.outputV), or say on the product which charger it needs";
  const smaller = "; on a smaller one usbc's controller gets a lower voltage or no power, by its make: " + ask;
  const lead = (v: string, a: string, terms: string) => `usbc asks for ${v} V at ${a} A by power delivery (${terms}), and no supply in the BOM plugs into it: `;
  // With no spec.pdA it gets at most 3 A over a cable that isn't e-marked, and is told what giving one does.
  const bare = (v: string) => `usbc asks for ${v} V by power delivery and gets at most 3 A over a 3 A cable (spec.pdV ${v}, no spec.pdA), and no supply in the BOM plugs into it: `;
  const pdA = ", or give spec.pdA, the current its controller asks for, which may take a smaller one";
  const spr = (x: number, over: number, upTo = "3 A at most") => `the power rules oblige a USB-C charger to offer ${x} V only where it is rated over ${over} W, at up to its rating over ${x} V (${upTo}), so usbc needs one `;
  const upTo20 = "3 A, or 5 A above 60 W over a 5 A e-marked cable";
  // The rating it takes: over the one from which a charger must offer the voltage, and enough for the current at it.
  for (const [spec, said] of [
    [{ pdA: 2 }, lead("9", "2", "spec.pdV 9, spec.pdA 2") + spr(9, 15) + "rated 18 W or more" + smaller],
    [{ pdA: 1 }, lead("9", "1", "spec.pdV 9, spec.pdA 1") + spr(9, 15) + "rated over 15 W" + smaller],
    [{ pdV: 9.4, pdMa: 1500 }, lead("9.4", "1.5", "spec.pdV 9.4, spec.pdMa 1500") + spr(9, 15) + "rated over 15 W" + smaller],
    [{}, bare("9") + spr(9, 15) + "rated 27 W or more" + smaller + pdA],
    [{ pdV: 15, pdA: 1.8 }, lead("15", "1.8", "spec.pdV 15, spec.pdA 1.8") + spr(15, 27) + "rated over 27 W" + smaller],
    [{ pdV: 15, pdA: 1.81 }, lead("15", "1.81", "spec.pdV 15, spec.pdA 1.81") + spr(15, 27) + "rated 27.15 W or more" + smaller],
    [{ pdV: 15, pdA: 3 }, lead("15", "3", "spec.pdV 15, spec.pdA 3") + spr(15, 27) + "rated 45 W or more" + smaller],
    [{ pdV: 20, pdA: 2.25 }, lead("20", "2.25", "spec.pdV 20, spec.pdA 2.25") + spr(20, 45, upTo20) + "rated over 45 W" + smaller],
    [{ pdV: 20, pdA: 3 }, lead("20", "3", "spec.pdV 20, spec.pdA 3") + spr(20, 45, upTo20) + "rated 60 W or more" + smaller],
    [{ pdV: 20 }, bare("20") + spr(20, 45, upTo20) + "rated 60 W or more" + smaller + pdA],
    [{ pdV: 20, pdA: 5 }, lead("20", "5", "spec.pdV 20, spec.pdA 5") + spr(20, 45, upTo20) + "rated 100 W or more and a 5 A e-marked cable" + smaller],
    [{ pdV: 20, pdMa: 3000.4 }, lead("20", "3.0004", "spec.pdV 20, spec.pdMa 3000.4") + spr(20, 45, upTo20) + "rated 60.01 W or more and a 5 A e-marked cable" + smaller],
    // Just over the rating it must be over, or 60 W at 20 V over 3 A, the rating reads off it.
    [{ pdV: 20, pdMa: 3000.1 }, lead("20", "3.0001", "spec.pdV 20, spec.pdMa 3000.1") + spr(20, 45, upTo20) + "rated 60.002 W or more and a 5 A e-marked cable" + smaller],
    [{ pdA: 1.667 }, lead("9", "1.67", "spec.pdV 9, spec.pdA 1.667") + spr(9, 15) + "rated 15.003 W or more" + smaller],
    [{ pdV: 15, pdA: 1.8001 }, lead("15", "1.8", "spec.pdV 15, spec.pdA 1.8001") + spr(15, 27) + "rated 27.001 W or more" + smaller],
    [{ pdV: 20, pdMa: 2250.2 }, lead("20", "2.25", "spec.pdV 20, spec.pdMa 2250.2") + spr(20, 45, upTo20) + "rated 45.004 W or more" + smaller],
  ] as const) {
    const c = at(spec);
    assert.deepEqual([c.status, c.detail, c.lines], ["flag", `led 300 mA: 300 mA, 375 mA with the 1.25 margin, within the ${c.detail.match(/within the (\d+(?:\.\d+)?) mA/)![1]} mA ${c.detail.match(/within the [\d.]+ mA (.*?)\. usbc asks/)![1]}. ${said}`, ["usbc"]], JSON.stringify(spec));
    // The cable is said once, in the charger it takes, and nothing comes between the draw and the charger.
    assert.equal(c.detail.split("e-marked cable").length - 1, spec.pdV === 20 ? 1 + (/a 5 A e-marked cable;/.test(said) ? 1 : 0) : 0, JSON.stringify(spec));
    assert.equal(c.detail.split(". ").length, 2, JSON.stringify(spec));
  }
  // EPR: only an EPR charger offers it, over an EPR cable, to a controller that asks for EPR mode.
  const epr = (x: number, over: number) => `${x} V is an EPR voltage, which the power rules oblige only an EPR charger rated over ${over} W to offer, at up to its rating over ${x} V (5 A at most), and only over an EPR cable (e-marked for 50 V and 5 A) to a controller that asks for EPR mode, so usbc needs one `;
  for (const [spec, said] of [
    [{ pdV: 28, pdA: 5 }, lead("28", "5", "spec.pdV 28, spec.pdA 5") + epr(28, 100) + "rated 140 W or more and that cable" + smaller],
    [{ pdV: 28, pdA: 3 }, lead("28", "3", "spec.pdV 28, spec.pdA 3") + epr(28, 100) + "rated over 100 W and that cable" + smaller],
    [{ pdV: 36, pdA: 3 }, lead("36", "3", "spec.pdV 36, spec.pdA 3") + epr(36, 140) + "rated over 140 W and that cable" + smaller],
    [{ pdV: 48, pdA: 5 }, lead("48", "5", "spec.pdV 48, spec.pdA 5") + epr(48, 180) + "rated 240 W or more and that cable" + smaller],
    [{ pdV: 47, pdA: 3 }, lead("47", "3", "spec.pdV 47, spec.pdA 3") + epr(48, 180) + "rated over 180 W and that cable" + smaller],
    [{ pdV: 28, pdMa: 3571.5 }, lead("28", "3.57", "spec.pdV 28, spec.pdMa 3571.5") + epr(28, 100) + "rated 100.002 W or more and that cable" + smaller],
  ] as const) {
    const c = at(spec);
    assert.deepEqual([c.status, c.lines], ["flag", ["usbc"]], JSON.stringify(spec));
    assert.ok(c.detail.endsWith(`. ${said}`), c.detail);
    assert.doesNotMatch(c.detail, /a USB-C source gives more than 3 A only/);
  }
  // With no spec.pdA, read as 3 A, but not over a 3 A cable, which gives nothing over 20 V; and no spec.pdA lowers the
  // rating there, which is over the least one already.
  for (const [pdV, over] of [[28, 100], [36, 140], [48, 180]] as const) {
    const c = at({ pdV });
    assert.ok(c.detail.endsWith(`. usbc asks for ${pdV} V by power delivery (spec.pdV ${pdV}, no spec.pdA, read as 3 A), and no supply in the BOM plugs into it: ${epr(pdV, over)}rated over ${over} W and that cable${smaller}`), c.detail);
    assert.doesNotMatch(c.detail, /3 A cable|give spec\.pdA/);
  }
  assert.ok(at({ pdV: 24 }).detail.includes(". usbc asks for 24 V by power delivery (spec.pdV 24, no spec.pdA, read as 3 A), and no supply in the BOM plugs into it: no USB-C charger offers 24 V"));
  assert.doesNotMatch(at({ pdV: 24 }).detail, /3 A cable/);
  const read28 = at({ pdV: 28 }, [csrc("5/9/15/20/28")], 300, {});
  assert.ok(read28.detail.includes("within the 3000 mA usbc is read as asking for at 28 V by power delivery (spec.pdV 28, no spec.pdA)"), read28.detail);
  assert.doesNotMatch(read28.detail, /3 A cable/);
  assert.ok(at({ pdV: 21 }).detail.includes("usbc asks for 21 V by power delivery and gets at most 3 A over a 3 A cable (spec.pdV 21, no spec.pdA)"));
  // Where the draw is 3 A or more, no spec.pdA that covers it takes a smaller charger.
  for (const [pdV, mA] of [[9, 3200], [20, 3200], [9, 3000]] as const) assert.doesNotMatch(at({ pdV }, [], mA).detail, /give spec\.pdA/, `${pdV} ${mA}`);
  // Where the draw isn't read through it (a module it feeds, a cell beside it), it may all the same.
  const feeds = line("psu", "power-supply", { inputV: 20, outputV: 5, outputA: 5 }, { name: "buck" });
  for (const more of [[feeds], [line("cell", "battery", { mAh: 1000 })]]) assert.match(at({ pdV: 20 }, more, 3200).detail, /, or give spec\.pdA, the current its controller asks for, which may take a smaller one(\. T|$)/, more[0].id);
  assert.match(at({ pdV: 9 }, [], 2300).detail, /, or give spec\.pdA, the current its controller asks for, which may take a smaller one$/);
  // A voltage within 5% of one the rules oblige, as a supply that lists it offers it (5% of the voltage asked), is read
  // as it, and the rating by it.
  assert.ok(at({ pdV: 9.4, pdA: 2 }).detail.endsWith(`. ${lead("9.4", "2", "spec.pdV 9.4, spec.pdA 2")}${spr(9, 15)}rated 18 W or more${smaller}`));
  assert.ok(at({ pdV: 9.46, pdA: 2 }).detail.endsWith(`. ${lead("9.46", "2", "spec.pdV 9.46, spec.pdA 2")}${spr(9, 15)}rated 18 W or more${smaller}`));
  assert.ok(at({ pdV: 14.5, pdA: 2 }).detail.endsWith(`. ${lead("14.5", "2", "spec.pdV 14.5, spec.pdA 2")}${spr(15, 27)}rated 30 W or more${smaller}`));
  assert.ok(at({ pdV: 21, pdA: 3 }).detail.endsWith(`. ${lead("21", "3", "spec.pdV 21, spec.pdA 3")}${spr(20, 45, upTo20)}rated 60 W or more${smaller}`));
  assert.ok(at({ pdV: 21.05, pdA: 3 }).detail.includes(spr(20, 45, upTo20)));
  for (const pdV of [8.56, 19.03]) assert.ok(at({ pdV, pdA: 2 }).detail.includes(`${pdV} V is not one of the fixed voltages`), String(pdV));
  // And so does the supply that plugs into it: what it is read as without one is what it is held to with one.
  assert.equal(at({ pdV: 9.46, pdA: 2 }, [csrc("5/9")], 300, {}).status, "pass");
  assert.match(at({ pdV: 8.56, pdA: 2 }, [csrc("5/9")], 300, {}).detail, /^psu gives 5\/9 V \(spec\.outputV 5\/9\), not the 8\.56 V usbc asks for/);
  // Over 3 A at 9 or 15 V: none is bound to give it.
  assert.ok(at({ pdV: 9, pdMa: 3000.4 }).detail.includes("so none is bound to give 3.0004 A at 9 V: "));
  // From 15 V up only an EPR charger is bound to, by its adjustable supply (its fixed 15 V stays at 3 A); under, none.
  const more3 = "the power rules oblige a USB-C charger to give more than 3 A only at 20 V (rated over 60 W, over a 5 A e-marked cable), at EPR's 28, 36 and 48 V, and from 15 V up by an EPR charger's adjustable supply (AVS), over an EPR cable (e-marked for 50 V and 5 A), to a controller that asks for EPR mode and AVS";
  const bound = (a: number, v: number) => `${more3}, so ${v >= 15 ? "only an EPR charger is bound to give" : "none is bound to give"} ${a} A at ${v} V${v >= 15 ? ", and only that way" : ""}`;
  for (const [v, a] of [[9, 5], [14.5, 3.5], [15, 3.5], [15.5, 4]] as const) {
    const c = at({ pdV: v, pdA: a });
    assert.deepEqual([c.status, c.lines], ["flag", ["usbc"]]);
    assert.ok(c.detail.endsWith(`. ${lead(String(v), String(a), `spec.pdV ${v}, spec.pdA ${a}`)}${bound(a, v)}: ${ask}, or ask for 3 A or less (spec.pdA)`), c.detail);
  }
  // A voltage the rules don't oblige a charger to offer: many don't; and none is bound to give more than 3 A at it.
  for (const pdV of [12, 10, 9.5, 8.5, 6, 14.2]) {
    const c = at({ pdV, pdA: 2 });
    assert.deepEqual([c.status, c.lines], ["flag", ["usbc"]], String(pdV));
    assert.ok(c.detail.endsWith(`. ${lead(String(pdV), "2", `spec.pdV ${pdV}, spec.pdA 2`)}${pdV} V is not one of the fixed voltages the power rules oblige a USB-C charger to offer (5, 9, 15 and 20 V, and 28, 36 and 48 V on an EPR charger), so many don't, and usbc's controller then gets a lower one or no power, by its make: ${ask}, or ask for one they oblige (spec.pdV 9, 15 or 20)`), c.detail);
  }
  // From 15 V, more than 3 A only an EPR charger is bound to give, by its adjustable supply.
  for (const [pdV, pdA] of [[17, 2], [17, 5], [16, 3]] as const) {
    const c = at({ pdV, pdA });
    assert.deepEqual([c.status, c.lines], ["flag", ["usbc"]], String(pdV));
    assert.ok(c.detail.endsWith(`. ${lead(String(pdV), String(pdA), `spec.pdV ${pdV}, spec.pdA ${pdA}`)}${pdV} V is not one of the fixed voltages the power rules oblige a USB-C charger to offer (5, 9, 15 and 20 V, and 28, 36 and 48 V on an EPR charger), so many don't, and usbc's controller then gets a lower one or no power, by its make${pdA > 3 ? `; and ${bound(pdA, pdV)}` : ""}: ${ask}, or ask for one they oblige (spec.pdV 9, 15 or 20${pdA > 3 ? ", 20 for more than 3 A" : ""})`), c.detail);
  }
  const twelve5 = at({ pdV: 12, pdA: 5 });
  assert.deepEqual([twelve5.status, twelve5.lines], ["flag", ["usbc"]]);
  assert.ok(twelve5.detail.endsWith(`. ${lead("12", "5", "spec.pdV 12, spec.pdA 5")}12 V is not one of the fixed voltages the power rules oblige a USB-C charger to offer (5, 9, 15 and 20 V, and 28, 36 and 48 V on an EPR charger), so many don't, and usbc's controller then gets a lower one or no power, by its make; and ${bound(5, 12)}: ${ask}, or ask for one they oblige (spec.pdV 9, 15 or 20, 20 for more than 3 A)`), twelve5.detail);
  // Over 20 V, one EPR doesn't fix comes only from an EPR charger's adjustable supply, over an EPR cable.
  for (const [pdV, pdA] of [[24, 2], [32, 3], [40, 5], [21.5, 2], [21.06, 2]] as const) {
    const c = at({ pdV, pdA });
    assert.deepEqual([c.status, c.lines], ["flag", ["usbc"]], String(pdV));
    assert.ok(c.detail.endsWith(`. ${lead(String(pdV), String(pdA), `spec.pdV ${pdV}, spec.pdA ${pdA}`)}no USB-C charger offers ${pdV} V as a fixed voltage, as the power rules give fixed voltages up to 20 V and EPR's 28, 36 and 48 V: only an EPR charger's adjustable supply (AVS, from 15 V up to its top voltage, 28 V over 100 W, 36 V over 140 W or 48 V over 180 W) gives it, over an EPR cable (e-marked for 50 V and 5 A), to a controller that asks for EPR mode and AVS, and on any other charger usbc's controller gets a lower voltage or no power, by its make: ${ask}, or ask for one they oblige (spec.pdV 9, 15 or 20, or 28, 36 or 48 from an EPR charger)`), c.detail);
    assert.doesNotMatch(c.detail, /a USB-C source gives more than 3 A only/);
  }
  // 5 V, which every source offers, asks nothing of the charger.
  for (const pdV of [4.5, 5, 5.5]) assert.deepEqual([at({ pdV, pdA: 2 }).status, at({ pdV, pdA: 2 }).lines], ["pass", undefined], String(pdV));
  assert.doesNotMatch(at({ pdV: 5.5, pdA: 2 }).detail, /no supply in the BOM plugs into it/);
  // A supply in the BOM that plugs into it is held instead: a USB-C one, or the one supply where every input is USB-C.
  for (const more of [[csrc("5/9")], [line("psu", "power-supply", { outputV: "5/9", outputA: 5 }, { name: "adapter" })]]) {
    const c = at({ pdA: 2 }, more, 300, {});
    assert.deepEqual([c.status, c.lines], ["pass", undefined]);
  }
  // Beside a barrel jack whose adapter gives another voltage, the charger a person brings is still asked for, on the
  // product: the check holds the draw to one supply, so it can't go in the BOM beside the adapter.
  const onProduct = "say on the product which charger it needs (the check holds the draw to one supply, so a second can't go in the BOM)";
  const apart = at({ pdA: 2 }, [twelve, jack], 300, {});
  assert.deepEqual([apart.status, apart.lines], ["flag", ["usbc"]]);
  assert.ok(apart.detail.includes(`. ${lead("9", "2", "spec.pdV 9, spec.pdA 2")}${spr(9, 15)}rated 18 W or more; on a smaller one usbc's controller gets a lower voltage or no power, by its make: ${onProduct}. usbc's USB-C contract (spec.pdV 9, spec.pdA 2) is not held to the draw`), apart.detail);
  assert.doesNotMatch(apart.detail, /list the charger it ships with in the BOM/);
  // Where that supply gives the voltage, it may be the charger, which says USB-C.
  const adapter = line("psu", "power-supply", { outputV: "5/9/15/20", outputA: 3 }, { name: "adapter" });
  const same = at({ pdA: 2 }, [adapter, jack], 300, {});
  assert.deepEqual([same.status, same.lines], ["flag", ["usbc"]]);
  assert.ok(same.detail.endsWith(`rated 18 W or more; on a smaller one usbc's controller gets a lower voltage or no power, by its make: ${onProduct}, or if psu is that charger, give it spec.connector USB-C`), same.detail);
  assert.equal(at({ pdA: 2 }, [{ ...adapter, spec: { ...adapter.spec, connector: "USB-C" } }, jack], 300, {}).status, "pass");
  // Not where it gives less than the controller asks.
  assert.ok(at({ pdA: 2 }, [line("psu", "power-supply", { outputV: 9, outputA: 1 }, { name: "9 V adapter" }), jack], 300, {}).detail.endsWith(`rated 18 W or more; on a smaller one usbc's controller gets a lower voltage or no power, by its make: ${onProduct}`));
  // A draw over the contract still fails, with the charger said too; two inputs each say theirs.
  const over = at({ pdA: 2 }, [], 2500);
  assert.deepEqual([over.status, over.lines], ["fail", ["led", "usbc"]]);
  assert.ok(over.detail.endsWith(`. ${lead("9", "2", "spec.pdV 9, spec.pdA 2")}${spr(9, 15)}rated 18 W or more${smaller}`), over.detail);
  const two = run({ usbBudgetMa: 5000 }, [pd({ pdA: 2 }), pd({ pdV: 20, pdA: 3 }, "usbc2"), led(300)])("usb-power")!;
  assert.deepEqual([two.status, two.lines], ["flag", ["usbc", "usbc2"]]);
  assert.ok(two.detail.includes(`rated 18 W or more${smaller}. usbc2 asks for 20 V at 3 A by power delivery (spec.pdV 20, spec.pdA 3), and no supply in the BOM plugs into it: `), two.detail);
  // An ask over 3 A at 5 V takes its cable, said before the chargers the others take.
  const mixed = run({ usbBudgetMa: 5000 }, [pd({ pdV: 5, pdA: 5 }), pd({ pdA: 2 }, "usbc2"), led(300)])("usb-power")!;
  assert.deepEqual([mixed.status, mixed.lines], ["flag", ["usbc", "usbc2"]]);
  assert.match(mixed.detail, /\. usbc asks for 5 A by power delivery \(spec\.pdA 5\): a USB-C source gives more than 3 A only over a 5 A e-marked cable, .*, or load-test the first unit\. usbc2 asks for 9 V at 2 A by power delivery \(spec\.pdV 9, spec\.pdA 2\), and no supply in the BOM plugs into it: /);
  // Rd alone is held as before. In front of a module the input feeds and beside a battery, where the draw isn't read
  // through the input, the charger it takes is asked for all the same.
  assert.equal(run({ usbBudgetMa: 5000 }, [line("usbc", "power-input", { connector: "USB-C", cc: "Rd", ratingA: 3 }), led(300)])("usb-power")!.status, "pass");
  const buck = line("buck", "power-supply", { inputV: "6-24V", outputV: 5, outputA: 3 }, { name: "buck converter" });
  const fed = run({}, [pd({ pdV: 20, pdA: 2 }), buck, led(300)])("usb-power")!;
  assert.deepEqual([fed.status, fed.lines], ["flag", ["usbc"]]);
  assert.ok(fed.detail.includes(`. ${lead("20", "2", "spec.pdV 20, spec.pdA 2")}${spr(20, 45, upTo20)}rated over 45 W; on a smaller one usbc's controller gets a lower voltage or no power, by its make: ${onProduct}. The rating of usbc is not read, as buck takes its power in at 6-24V`), fed.detail);
  const cell = run({ usbBudgetMa: 5000 }, [pd({ pdA: 2 }), line("cell", "battery", { mAh: 1000 }), led(300)])("usb-power")!;
  assert.deepEqual([cell.status, cell.lines], ["flag", ["usbc"]]);
  assert.ok(cell.detail.includes(`. ${lead("9", "2", "spec.pdV 9, spec.pdA 2")}${spr(9, 15)}rated 18 W or more${smaller}. The rating of usbc is not read beside cell`), cell.detail);
  // There an ask the check can't read as a contract (over 5 A) asks for no charger.
  assert.doesNotMatch(run({}, [pd({ pdV: 20, pdA: 6 }), buck, led(300)])("usb-power")!.detail, /plugs into it/);
  // Beside a battery, a supply in the BOM is read as plugging into it only where it is the one supply line.
  const chg = line("chg", "power-supply", { inputV: "4.5-5.5V", outputV: 4.2, outputA: 1 }, { name: "LiPo charger module" });
  const cellReason = "say on the product which charger it needs (beside a battery the check reads a supply as plugging into it only where it is the one supply line, isn't a module it feeds (spec.inputV), says USB-C and lists 5 V)";
  assert.ok(run({ usbBudgetMa: 5000 }, [pd({ pdA: 2 }), chg, line("cell", "battery", { mAh: 1000 }), led(300)])("usb-power")!.detail.includes(`${cellReason}. `));
  // A charger module there, with no spec.inputV, is the cell's own charger, not one that plugs in: the charger is asked.
  for (const mod of [line("psu", "power-supply", { outputV: 4.2, outputA: 1 }, { name: "charger" }), line("chg", "power-supply", { outputV: 8.4, outputA: 1 }, { name: "USB-C 2S charger" })]) {
    const c = run({ usbBudgetMa: 5000 }, [pd({ pdA: 2 }), mod, line("cell", "battery", { mAh: 1000 }), led(300)])("usb-power")!;
    assert.deepEqual([c.status, c.lines], ["flag", ["usbc"]], mod.id);
    assert.ok(c.detail.includes(`rated 18 W or more; on a smaller one usbc's controller gets a lower voltage or no power, by its make: ${cellReason}. The output of ${mod.id} and the rating of usbc are not read beside cell`), c.detail);
  }
  // Nor one that doesn't say USB-C, where every input is USB-C; and it is held to no EPR cable.
  const plain = run({ usbBudgetMa: 5000 }, [pd({ pdA: 2 }), line("psu", "power-supply", { outputV: "5/9", outputA: 3 }, { name: "adapter" }), line("cell", "battery", { mAh: 1000 }), led(300)])("usb-power")!;
  assert.deepEqual([plain.status, plain.lines], ["flag", ["usbc"]]);
  assert.ok(plain.detail.includes(`${cellReason}. The output of psu`), plain.detail);
  const plain28 = run({ usbBudgetMa: 5000 }, [pd({ pdV: 28, pdA: 3 }), line("psu", "power-supply", { outputV: "5/9/15/20/28", outputA: 5 }, { name: "adapter" }), line("cell", "battery", { mAh: 1000 }), led(300)])("usb-power")!;
  assert.ok(plain28.detail.includes("28 V is an EPR voltage"), plain28.detail);
  assert.doesNotMatch(plain28.detail, /a USB-C source gives a voltage over 20 V only by EPR/);
  // Nor, there, a USB-C module the input feeds.
  assert.ok(run({ usbBudgetMa: 5000 }, [pd({ pdA: 2 }), line("psu", "power-supply", { inputV: 9, outputV: 5, outputA: 3 }, { name: "USB-C PD buck to 5 V" }), line("cell", "battery", { mAh: 1000 }), led(300)])("usb-power")!.detail.includes(`${cellReason}. `));
  // A USB-C charger module there, which lists no 5 V, is not read as powering an input with nothing on its CC pins.
  const deadCell = run({ usbBudgetMa: 5000 }, [line("usbc", "power-input", { connector: "USB-C", cc: "none" }), line("chg", "power-supply", { outputV: 4.2, outputA: 1 }, { name: "USB-C LiPo charger module" }), line("cell", "battery", { mAh: 1000 }), led(300)])("usb-power")!;
  assert.equal(deadCell.status, "flag", deadCell.detail);
  assert.equal(run({ usbBudgetMa: 5000 }, [line("usbc", "power-input", { connector: "USB-C", cc: "none" }), csrc("5"), line("cell", "battery", { mAh: 1000 }), led(300)])("usb-power")!.status, "fail");
  // Nor is the one beside a jack there asked to say USB-C.
  assert.ok(run({ usbBudgetMa: 5000 }, [line("psu", "power-supply", { outputV: "5/9/15/20", outputA: 3 }, { name: "adapter" }), jack, pd({ pdA: 2 }), line("cell", "battery", { mAh: 1000 }), led(300)])("usb-power")!.detail.includes(`${cellReason}. `));
  // There the supply that plugs in is held to the voltage asked, and to EPR's cable; an ask over 3 A takes its cable.
  const lipo = line("cell", "battery", { mAh: 1000 });
  const five = run({ usbBudgetMa: 5000 }, [pd({ pdA: 2 }), csrc("5"), lipo, led(300)])("usb-power")!;
  assert.deepEqual([five.status, five.lines], ["fail", ["usbc", "psu"]]);
  assert.match(five.detail, /^psu gives 5 V \(spec\.outputV 5\), not the 9 V usbc asks for/);
  // On Rd alone nothing but 5 V is asked of it, which every USB-C source gives.
  assert.ok(run({ usbBudgetMa: 5000 }, [line("usbc", "power-input", { connector: "USB-C", cc: "Rd" }), csrc("5"), lipo, led(300)])("usb-power")!.detail.includes(". The output of psu and the rating of usbc are not read beside cell"));
  const nine = run({ usbBudgetMa: 5000 }, [pd({ pdA: 2 }), csrc("5/9"), lipo, led(300)])("usb-power")!;
  assert.deepEqual([nine.status, nine.lines], ["pass", undefined]);
  assert.ok(nine.detail.endsWith(". The current psu gives (its voltage is held) and the rating of usbc are not read beside cell (role battery), which may give the peaks they don't and charges from them"), nine.detail);
  assert.ok(run({ usbBudgetMa: 5000 }, [pd({ pdV: 28, pdA: 3 }), csrc("5/9/15/20/28"), lipo, led(300)])("usb-power")!.detail.includes(". usbc asks for 28 V by power delivery (spec.pdV 28): a USB-C source gives a voltage over 20 V only by EPR"));
  assert.equal(run({ usbBudgetMa: 5000 }, [line("usbc", "power-input", { connector: "USB-C", cc: "Rd" }), line("psu", "power-supply", { outputV: 4.2, outputA: 1 }, { name: "charger" }), lipo, led(300)])("usb-power")!.status, "pass");
  for (const more of [[lipo], [buck]]) assert.ok(run({ usbBudgetMa: 5000 }, [pd({ pdV: 5, pdA: 5 }), ...more, led(300)])("usb-power")!.detail.includes(". usbc asks for 5 A by power delivery (spec.pdA 5): a USB-C source gives more than 3 A only over a 5 A e-marked cable"), more[0].id);
  // Where a supply in the BOM plugs into it, beside a battery, the charger is not asked for.
  assert.doesNotMatch(run({ usbBudgetMa: 5000 }, [pd({ pdA: 2 }), csrc("5/9"), line("cell", "battery", { mAh: 1000 }), led(300)])("usb-power")!.detail, /plugs into it/);

  // A supply in the BOM that offers an EPR voltage gives it only over an EPR cable, to a controller that asks for it.
  const eprCable = (v: number) => `usbc asks for ${v} V by power delivery (spec.pdV ${v}): a USB-C source gives a voltage over 20 V only by EPR, over an EPR cable (e-marked for 50 V and 5 A), to a controller that asks for EPR mode: check that the cable it ships with is one, or load-test the first unit`;
  const listed = at({ pdV: 28, pdA: 3 }, [csrc("5/9/15/20/28")], 300, {});
  assert.deepEqual([listed.status, listed.lines], ["flag", ["usbc"]]);
  assert.ok(listed.detail.endsWith(`. ${eprCable(28)}`), listed.detail);
  assert.doesNotMatch(listed.detail, /no supply in the BOM/);
  assert.ok(at({ pdV: 48, pdA: 5 }, [csrc("5/9/15/20/28/36/48")], 300, {}).detail.endsWith(`a USB-C source gives more than 3 A only over a 5 A e-marked cable, and ${more3.replace("the power rules oblige a USB-C charger", "the power delivery rules oblige a charger")}, so many give at most 3 A at other voltages: check that the supply and cable it ships with give it, or load-test the first unit. ${eprCable(48)}`));
  // Over 20 V by more than 5%, as the supply's 20 V doesn't give it; by any supply that plugs in, USB-C or not.
  for (const pdV of [20, 21, 21.03, 21.05]) assert.deepEqual([at({ pdV, pdA: 3 }, [csrc("5/9/15/20")], 300, {}).status], ["pass"], String(pdV));
  const byAvs = (v: number) => `usbc asks for ${v} V by power delivery (spec.pdV ${v}): a USB-C source gives a voltage over 20 V only by EPR, over an EPR cable (e-marked for 50 V and 5 A), to a controller that asks for EPR mode, and ${v} V, which isn't one of EPR's fixed 28, 36 and 48 V, only by its adjustable supply (AVS), to a controller that asks for AVS too: check that the cable it ships with is one and that usbc's controller asks for AVS, or load-test the first unit`;
  assert.ok(at({ pdV: 21.1, pdA: 3 }, [csrc("5/21.1")], 300, {}).detail.endsWith(`. ${byAvs(21.1)}`));
  assert.ok(at({ pdV: 28, pdA: 3 }, [line("psu", "power-supply", { outputV: "5/9/15/20/28", outputA: 5 }, { name: "adapter" })], 300, {}).detail.endsWith(`. ${eprCable(28)}`));
  for (const pdV of [9, 20]) assert.equal(at({ pdV, pdA: 3 }, [csrc("5/9/15/20/28")], 300, {}).status, "pass", String(pdV));
  // One EPR doesn't fix comes only by its adjustable supply, to a controller that asks for it.
  const by24 = at({ pdV: 24, pdA: 2 }, [csrc("5/9/15/20/24")], 300, {});
  assert.deepEqual([by24.status, by24.lines], ["flag", ["usbc"]]);
  assert.ok(by24.detail.endsWith(`. ${byAvs(24)}`), by24.detail);
  assert.ok(at({ pdV: 47, pdA: 3 }, [csrc("5/9/15/20/28/36/47")], 300, {}).detail.endsWith(`. ${eprCable(47)}`));
});

test("an older design's controllerCurrentMa is read no more: each line gives its own, and the check says to take the old figure out", () => {
  const pico = line("pico", "controller", { mcu: "RP2040" }), led = line("led", "light", { currentMa: 20 });
  const ask = "give it the most one piece draws, in mA (its datasheet's maximum or peak), or 0 for one that draws nothing of its own; a line that gives the product its power takes role power-supply, power-input or battery";
  // Where it once stood for the one controller, doubled, the controller now fails for want of its own figure.
  for (const typ of [40, "lots"]) {
    const c = run({ usbBudgetMa: 500, controllerCurrentMa: typ }, [pico])("usb-power")!;
    assert.deepEqual([c.status, c.detail, c.lines], ["fail", `pico (role controller) draws current or is wired in, but gives no spec.currentMa: ${ask}. design.json's controllerCurrentMa is not read, as a typical figure is not pico's peak: take it out`, ["pico"]], String(typ));
  }
  // A line other than a controller that gives none is asked for its own; the old figure was never its.
  assert.equal(run({ usbBudgetMa: 500, controllerCurrentMa: 40 }, [{ ...led, spec: { vf: 2 } }])("usb-power")!.detail,
    `led (spec.vf 2) draws current or is wired in, but gives no spec.currentMa: ${ask}. design.json's controllerCurrentMa is not read: take it out`);
  // Where every line that draws gives its own, it passes on theirs, whatever the old figure says, and asks for it to go.
  const twin = [{ ...pico, spec: { mcu: "RP2040", currentMa: 90 } }, { ...pico, id: "pico2", spec: { currentMa: 90 } }];
  assert.equal(run({ usbBudgetMa: 500, controllerCurrentMa: 40 }, [led])("usb-power")!.detail,
    "led 20 mA: 20 mA, 25 mA with the 1.25 margin, within the 500 mA of design.json's usbBudgetMa. design.json's controllerCurrentMa is not read, as led gives its own spec.currentMa: take it out");
  assert.equal(run({ usbBudgetMa: 500, controllerCurrentMa: 40 }, twin)("usb-power")!.detail,
    "pico 90 mA and pico2 90 mA: 180 mA, 225 mA with the 1.25 margin, within the 500 mA of design.json's usbBudgetMa. design.json's controllerCurrentMa is not read, as pico and pico2 give their own spec.currentMa: take it out");
  // The keypad as it was, with the old figure beside the Pico's own: the lines that draw none are named apart.
  const was = runChecks({ ...keypad, params: { ...keypad.params, controllerCurrentMa: 25 } }, keypadBom).checks.find((c) => c.id === "usb-power")!;
  assert.deepEqual([was.status, was.detail], ["pass", "ctrl 96 mA: 96 mA, 120 mA with the 1.25 margin, within the 500 mA of design.json's usbBudgetMa. Counted as drawing none, as nothing in their spec says they draw current: sw, sock, cap, ins, scr, feet and cable. design.json's controllerCurrentMa is not read, as ctrl gives its own spec.currentMa: take it out"]);
  assert.doesNotMatch(run({ usbBudgetMa: 500 }, [led])("usb-power")!.detail, /controllerCurrentMa/);
  // Nor does it say the product is powered: alone, the check and the standards are skipped as for any unpowered product.
  const { all } = run({ controllerCurrentMa: 25 }, [line("scr", "fastener-screw", { thread: "M3" })]);
  for (const id of ["usb-power", "standards"]) assert.match(all.skipped!.find((x) => x.id === id)!.why!, /^bom\.json shows nothing that draws power: .*, and design\.json has no usbBudgetMa$/, id);
  // Only usbBudgetMa says so: with no line that draws, the check says so.
  assert.match(run({ usbBudgetMa: 500 }, [line("scr", "fastener-screw", { thread: "M3" })])("usb-power")!.detail, /^The product is powered \(design\.json gives usbBudgetMa\), but no line says it draws current: give spec\.currentMa on each line that draws it, or if nothing in it draws power, take usbBudgetMa out of design\.json$/);
});

test("a product nothing in which draws power skips the power check and the standards, saying why, and a bare board is not one", () => {
  const bracket = [line("br", "bracket", { material: "PETG", bboxMm: "10 x 10 x 10" }, { process: "print" }), line("scr", "fastener-screw", { thread: "M3" }, { qtyPerUnit: 2 })];
  const board = [...bracket, line("pcb", "pcb", { layers: 2 }, { process: "pcb" })];
  for (const lines of [bracket, board, []]) {
    const { all } = run({}, lines);
    for (const id of ["usb-power", "standards", "supply-voltage"]) {
      assert.ok(!all.checks.some((c) => c.id === id), id);
      assert.match(all.skipped!.find((s) => s.id === id)!.why!, /^bom\.json shows nothing that draws power: no line with role controller, power-supply, power-input or battery, and no bought part or board whose spec gives a current/);
    }
    // A keypad's check is skipped for want of keys, saying so, whatever params there are.
    assert.equal(all.skipped!.find((s) => s.id === "mx-plate")!.why, KEYS);
  }
  // Anything that draws, a source of power or a USB budget is enough to hold it.
  for (const lines of [[line("m", "motor", { stallMa: 900 })], [line("b", "battery", { mAh: 2000 })]]) assert.ok(run({}, lines)("standards"), lines[0].id);
  assert.ok(run({ usbBudgetMa: 500 }, bracket)("usb-power"));
  // A battery lamp, with nothing that says a USB port powers it, has no USB budget to be held to: skipped, saying why.
  const lamp = [line("led", "light", { currentMa: 20 }), line("cell", "battery", { mAh: 1000 })];
  const cell = run({}, lamp);
  assert.deepEqual([cell("usb-power"), cell.all.skipped!.find((x) => x.id === "usb-power")!.why], [undefined, "cell has role battery, and nothing says a USB port powers the product: no line with role power-supply or power-input, none that names USB, and design.json has no usbBudgetMa (give it, if a USB port does)"]);
  assert.ok(cell("standards"), "its standards still hold");
  // A USB cable, a USB-C input, a supply or the budget says a port may power it: the check runs, and asks for the budget,
  // or for what the supply puts out.
  for (const more of [[line("lead", "cable", { connector: "USB-C" })], [line("in", "power-input")], [line("cab", "usb-cable")]])
    assert.match(run({}, [...lamp, ...more])("usb-power")!.detail, /^Can't run: /, more[0].id);
  // A supply beside the battery, its charger, is not read: the cell may give the peaks it doesn't, and charges from it.
  for (const psu of [line("psu", "power-supply"), line("psu", "power-supply", { outputA: 1 })])
    assert.match(run({}, [...lamp, psu])("usb-power")!.detail, /, and the output of psu is not read beside cell \(role battery\), which may give the peaks it doesn't and charges from it\. Add usbBudgetMa if a USB port powers it too, or drop the check in rules\.ts with \{ id: "usb-power", off: true \} and hold the battery and its supply with a rule of its own$/);
  assert.equal(run({ usbBudgetMa: 500 }, lamp)("usb-power")!.status, "pass");
});

test("each part that says what it runs from has a rail at that voltage: its supply's, a USB port's, or one another part puts out", () => {
  const sv = (lines: Line[], params: Design["params"] = {}) => run(params, lines)("supply-voltage");
  const psu = line("psu", "power-supply", { outputV: 5.1, outputA: 3 }), reg = line("reg", "regulator", { currentMa: 0, railV: 3.3 });
  const part = (id: string, supplyV: unknown, more: Line["spec"] = {}) => line(id, "sensor", { currentMa: 10, supplyV, ...more } as Line["spec"]);
  const verdict = (c: ReturnType<typeof sv>) => [c!.status, c!.detail, c!.lines];
  const at = (v: number | string) => line("psu", "power-supply", { outputV: v });
  const advice = "Put a regulator that makes it in the BOM, fed from the supply, and give its line spec.railV (for 3.3 V, a board's 3.3 V pin will do within what it can give, which rail-current holds to its spec.railMa: the Pico datasheet recommends under 300 mA on its 3V3 pin, its most depending on the RP2040's load and VSYS)";
  // The keypad's Pico runs from VSYS's 1.8-5.5 V, all of the 4.75-5.5 V a USB port gives; the one line that draws says so.
  const kp = runChecks(keypad, keypadBom).checks.find((c) => c.id === "supply-voltage")!;
  assert.deepEqual([kp.title, kp.scope, kp.status, kp.detail, kp.lines], ["Each part has a rail at its voltage", "assembly", "pass", "ctrl (1.8-5.5 V) can run on the USB port's 4.75-5.5 V (design.json's usbBudgetMa)", undefined]);
  // A bare 3.3 V board (seeded fault volts-3v3) has no rail at its voltage: it fails, naming it and the rail. Its own
  // 3.3 V pin is what it puts out, not what it runs from, so giving it as the board's railV passes nothing.
  const bare = (spec: Line["spec"]) => ({ ...keypadBom, lines: keypadBom.lines.map((l) => (l.id === "ctrl" ? { ...l, spec: { ...l.spec, ...spec } } : l)) });
  const fault = runChecks(keypad, bare({ supplyV: "1.8-3.6" })).checks.find((c) => c.id === "supply-voltage")!;
  assert.deepEqual(verdict(fault), ["fail", `ctrl runs from 1.8-3.6 V (spec.supplyV "1.8-3.6"), but no rail gives that: the one rail is the USB port's 4.75-5.5 V (design.json's usbBudgetMa), which goes up to 5.5 V, 52.78% over its top, 3.6 V. ${advice}`, ["ctrl"]]);
  const own = runChecks(keypad, bare({ supplyV: "1.8-3.6", railV: 3.3 })).checks.find((c) => c.id === "supply-voltage")!;
  assert.deepEqual([own.status, own.lines], ["fail", ["ctrl"]]);
  assert.match(own.detail, /^ctrl runs from 1\.8-3\.6 V .*: the one rail is the USB port's 4\.75-5\.5 V \(design\.json's usbBudgetMa\), which goes up to 5\.5 V, 52\.78% over its top, 3\.6 V; its own spec\.railV is what it puts out, not what it runs from\. Put /);
  // A 5 V part on a 5.1 V adapter: a voltage given alone is held within 5%. A 3.3 V part isn't, until a regulator gives
  // 3.3 V; a part that runs from either of two voltages runs on the adapter's.
  assert.deepEqual(verdict(sv([psu, part("a", 5)])), ["pass", "a (5 V) can run on psu's 5.1 V (spec.outputV)", undefined]);
  assert.deepEqual(verdict(sv([psu, part("a", 5), part("b", 3.3)])), ["fail", `b runs from 3.3 V (spec.supplyV 3.3), but no rail gives that: the one rail is psu's 5.1 V (spec.outputV), which is 47.19% over 3.465 V, 5% over its 3.3 V. ${advice}. a (5 V) can run on psu's 5.1 V (spec.outputV)`, ["b"]]);
  assert.deepEqual(verdict(sv([psu, part("a", 5), part("d", "4.5-5.5 V"), part("b", 3.3), reg])), ["pass", "a (5 V) and d (4.5-5.5 V) can run on psu's 5.1 V (spec.outputV) and b (3.3 V) on reg's 3.3 V (spec.railV). reg gives no spec.supplyV, so the voltage it runs from isn't checked", undefined]);
  assert.equal(sv([psu, part("co2", "3.3 or 5")])!.status, "pass");
  // A rail 5% or less past the end of what a part runs from is a person's call; further, a fail.
  const near = (supplyV: unknown, rail: Line) => verdict(sv([rail, part("c", supplyV)]));
  const tail = ", or put a regulator in front of it that gives what it runs from";
  assert.deepEqual(near("3-5", psu), ["flag", `c runs from 3-5 V (spec.supplyV "3-5"), and the nearest rail, psu's 5.1 V (spec.outputV), is 2% over its top, 5 V: check its datasheet's absolute maximum${tail}`, ["c"]]);
  assert.deepEqual(near("5.3-6", psu), ["flag", `c runs from 5.3-6 V (spec.supplyV "5.3-6"), and the nearest rail, psu's 5.1 V (spec.outputV), is 3.77% under its bottom, 5.3 V: check it still works there${tail}`, ["c"]]);
  assert.deepEqual(near(5, at(5.3)), ["flag", `c runs from 5 V (spec.supplyV 5), and the nearest rail, psu's 5.3 V (spec.outputV), is 0.95% over 5.25 V, 5% over its 5 V: check its datasheet's absolute maximum${tail}`, ["c"]]);
  assert.deepEqual(near(3.3, at(3.5)), ["flag", `c runs from 3.3 V (spec.supplyV 3.3), and the nearest rail, psu's 3.5 V (spec.outputV), is 1.01% over 3.465 V, 5% over its 3.3 V: check its datasheet's absolute maximum${tail}`, ["c"]]);
  assert.deepEqual(near(3.3, at(3.1)), ["flag", `c runs from 3.3 V (spec.supplyV 3.3), and the nearest rail, psu's 3.1 V (spec.outputV), is 1.12% under 3.135 V, 5% under its 3.3 V: check it still works there${tail}`, ["c"]]);
  assert.match(near("1.8-3.3", at(3.3001))[1] as string, /, is 0\.003% over its top, 3\.3 V: /);
  assert.equal(near(3.3, at(3.15))[0], "pass");
  for (const [supplyV, v] of [["3-5", 5.3], [5, 5.6], [4.5, 5.5], [5.5, 4.5], [3.3, 3.7], ["5.3-6", 5]] as const) assert.equal(near(supplyV, at(v))[0], "fail", `${supplyV} on ${v} V`);
  // What a part runs from is read strictly: voltages, 3V3, a tolerance (as the range it gives), and ranges, a range
  // given high end first the same. Anything else in it, a current, a clock, "min", "abs max" or a comma between digits,
  // leaves it unread, so no stray figure is taken for a voltage.
  for (const [supplyV, v] of [["3V3", 3.3], ["3.3 V", 3.3], ["12 VDC", 12], ["3.6-1.8", 3.3], ["1.8 V to 3.6 V", 3.3], ["3.3 V ±10%", 3.6], ["3.3 +/- 0.3 V", 3.0], ["5 V ±5%", 5.25], ["1.8–3.6 V", 3.3]] as const) {
    assert.equal(near(supplyV, at(v))[0], "pass", `${supplyV} on ${v} V`);
    assert.equal(near(supplyV, at(v * 2))[0], "fail", `${supplyV} on ${v * 2} V`);
  }
  assert.deepEqual([near("5 V ±5%", at(5.5))[0], near("4.75-5.25", at(5.5))[0]], ["flag", "flag"], "a tolerance reads as the range it gives");
  assert.deepEqual([near("3.3 V ±1%", at(3.45))[0], near(3.3, at(3.45))[0]], ["flag", "pass"], "a tolerance tighter than 5% holds");
  for (const bad of ["three volts", 0, "-", "1.8-3.6 V, 5 µA sleep", "2.7-3.6 V, 5 MHz", "3.3 V (5 ms start-up)", "3.3 typ, 5.5 abs max", "1.8 V min, 3.6 V max", "1.8 V up to 3.6 V", "3,3 V", "3.3 ±5", "5 ±4", "12 ±10", "12 V ±10", "3.3 V ±0.3", "5 V 500 mA", "0-5"])
    assert.deepEqual(verdict(sv([psu, part("a", bad)])), ["fail", `Can't run: a's spec.supplyV ${JSON.stringify(bad)} gives no voltage the check can read: give the voltage a part runs from, as 3.3, or the range its datasheet gives, as "1.8-3.6", and nothing else`, ["a"]], String(bad));
  // Two supplies each give a rail; a printed line's railV is none.
  assert.equal(sv([psu, line("psu12", "power-supply", { outputV: 12 }), part("m", "9-14")])!.detail, "m (9-14 V) can run on psu12's 12 V (spec.outputV)");
  assert.equal(sv([psu, line("lid", "case-top", { railV: 3.3, bboxMm: "10 x 10 x 2" }, { process: "print" }), part("b", 3.3)])!.status, "fail");
  // A supply that lists several voltages gives the one a USB-C input asks of it, by power delivery or on Rd alone (USB's
  // 4.75-5.5 V); with none, the check can't tell which, and says what to give.
  const charger = line("psu", "power-supply", { outputV: "5/9/12/15/20", outputA: 3 });
  const usbc = (spec: Line["spec"]) => line("usbc", "power-input", { connector: "USB-C", ...spec });
  assert.equal(sv([charger, usbc({ pdV: 9 }), part("m", "7-12")])!.detail, "m (7-12 V) can run on the 9 V usbc gets from psu by power delivery (spec.pdV 9)");
  assert.equal(sv([charger, usbc({ cc: "Rd" }), part("a", "4.5-5.5")])!.detail, "a (4.5-5.5 V) can run on the 4.75-5.5 V usbc gets from psu on the Rd on its CC pins");
  assert.deepEqual(verdict(sv([charger, part("a", 5)])), ["fail", "Can't run: psu (role power-supply) lists 5 V, 9 V, 12 V, 15 V and 20 V (spec.outputV \"5/9/12/15/20\"), so the check can't tell which voltage the parts get: give the voltage it is set to, or the USB-C input it plugs into spec.pdV (or spec.cc \"Rd\" for 5 V)", ["psu"]]);
  // An input that asks for a voltage the supply doesn't list is named, with what to change; so is a module the input
  // feeds that lists several, whose setting the check can't read.
  assert.deepEqual(verdict(sv([charger, usbc({ pdV: 28 }), part("a", 5)])), ["fail", "Can't run: psu (role power-supply) lists 5 V, 9 V, 12 V, 15 V and 20 V (spec.outputV \"5/9/12/15/20\"), not the 28 V usbc asks for (spec.pdV 28), so the check can't tell which voltage the parts get: give the voltage it is set to, or give usbc a spec.pdV it lists", ["psu"]]);
  assert.match(sv([line("psu", "power-supply", { outputV: "9/12" }), usbc({ cc: "Rd" }), part("a", 5)])!.detail, /, not the 5 V usbc takes on the Rd on its CC pins, so /);
  assert.deepEqual(verdict(sv([usbc({ cc: "Rd" }), line("buck", "power-supply", { inputV: "3-6", outputV: "3.3/5" }), part("a", 3.3)])), ["fail", "Can't run: buck (role power-supply) lists 3.3 V and 5 V (spec.outputV \"3.3/5\") and is a module the input feeds (spec.inputV 3-6 V), so the check can't tell which it puts out: give the voltage it is set to", ["buck"]]);
  // A pdV the check can't read stops it with why, rather than asking for a pdV that is there.
  assert.deepEqual(verdict(sv([charger, usbc({ pdV: "9 V" }), part("m", "7-12")])), ["fail", "Can't run: usbc's spec.pdV \"9 V\" is not a bare number of V over 0 (as 9, not \"9 V\")", ["usbc"]]);
  assert.match(sv([usbc({ pdV: "9 V" }), part("m", "7-12")])!.detail, /^Can't run: usbc's spec\.pdV "9 V" is not a bare number/);
  // It does so beside a supply with one voltage and in front of a module the input feeds too.
  assert.match(sv([psu, usbc({ pdV: "9 V" }), part("a", 5)])!.detail, /^Can't run: usbc's spec\.pdV "9 V" is not a bare number/);
  assert.match(sv([usbc({ pdV: "12V", pdA: 3 }), line("buck", "power-supply", { inputV: "7-28", outputV: 5, outputA: 3 }), part("a", 5), part("strip", 12)])!.detail, /^Can't run: usbc's spec\.pdV "12V" is not a bare number/);
  // Where the BOM has a supply, it is the rail: a USB-C input or a USB budget beside it adds none, unless the input
  // feeds the supply, a module (a buck or boost converter), when what comes in is a rail inside the product too.
  assert.match(sv([psu, usbc({ cc: "Rd" }), part("b", 3.3)], { usbBudgetMa: 500 })!.detail, /but no rail gives that: the one rail is psu's 5\.1 V \(spec\.outputV\), read as 4\.75-5\.5 V, what a USB-C source may give at 5 V \(read as plugging into usbc, which takes 5 V on the Rd on its CC pins\), which /);
  // A supply that is a USB-C source (it says USB-C, or plugs into a USB-C input that takes 5 V) and gives one voltage
  // about 5 V gives USB's 4.75-5.5 V, as one that lists several does; any other is read at its figure.
  const c5 = (spec: Line["spec"] = {}) => line("psu", "power-supply", { outputV: 5, outputA: 3, ...spec });
  assert.deepEqual(verdict(sv([c5({ connector: "USB-C" }), part("a", "4.5-5.25")])), ["flag", "a runs from 4.5-5.25 V (spec.supplyV \"4.5-5.25\"), and the nearest rail, psu's 5 V (spec.outputV), read as 4.75-5.5 V, what a USB-C source may give at 5 V (its spec.connector says USB-C), goes up to 5.5 V, 4.76% over its top, 5.25 V: check its datasheet's absolute maximum, or put a regulator in front of it that gives what it runs from", ["a"]]);
  assert.deepEqual([sv([c5(), usbc({ cc: "Rd" }), part("a", "3-5")])!.status, sv([c5(), part("a", "4.5-5.25")])!.status, sv([c5({ connector: "USB-C" }), part("a", "4.5-5.5")])!.status], ["fail", "pass", "pass"]);
  assert.equal(sv([line("psu", "power-supply", { outputV: 12, connector: "USB-C" }), part("m", 12)])!.detail, "m (12 V) can run on psu's 12 V (spec.outputV)");
  assert.equal(sv([line("psu", "power-supply", { outputV: 3.3, connector: "USB-C" }), part("a", 3.3)])!.detail, "a (3.3 V) can run on psu's 3.3 V (spec.outputV)");
  // A module the input feeds puts out its own 5 V, at its figure; what comes in is the USB-C input's, the contract's
  // alone where there is one.
  assert.equal(sv([usbc({ cc: "Rd" }), line("buck", "power-supply", { inputV: "3-6", outputV: 5 }), part("a", "4.5-5.25")])!.detail, "a (4.5-5.25 V) can run on buck's 5 V (spec.outputV)");
  assert.match(sv([usbc({ pdV: 12 }), line("buck", "power-supply", { inputV: "12", outputV: 5 }), part("m", 3.3)])!.detail, /: the rails are buck's 5 V \(spec\.outputV\) and the 12 V a USB-C source gives usbc by power delivery \(spec\.pdV 12\), which feeds buck; the nearest/);
  const buck = line("buck", "power-supply", { inputV: "7-28", outputV: 5, outputA: 3 });
  assert.equal(sv([usbc({ pdV: 12, pdA: 3 }), buck, part("a", 5), part("strip", 12)])!.detail, "a (5 V) can run on buck's 5 V (spec.outputV) and strip (12 V) on the 12 V a USB-C source gives usbc by power delivery (spec.pdV 12), which feeds buck");
  // With no USB-C contract, a module's one fixed spec.inputV is what comes in; a range says no one voltage.
  const jack = line("jack", "power-input", { connector: "barrel 5.5 x 2.1" });
  assert.equal(sv([jack, { ...buck, spec: { ...buck.spec, inputV: "12" } }, part("a", 5), part("fan", 12)])!.detail, "a (5 V) can run on buck's 5 V (spec.outputV) and fan (12 V) on the 12 V buck takes in (spec.inputV)");
  assert.equal(sv([jack, buck, part("fan", 12)])!.status, "fail");
  // A supply's 3V3 is 3.3 V.
  assert.equal(sv([at("3V3"), part("a", 3.3)])!.detail, "a (3.3 V) can run on psu's 3.3 V (spec.outputV)");
  // A supply's one fixed voltage is its rail, whatever range it gives beside it (a charger's PPS).
  assert.equal(sv([at("5 V, PPS 3.3-5.9 V"), part("a", 5)])!.detail, "a (5 V) can run on psu's 5 V (spec.outputV)");
  assert.match(sv([line("psu", "power-supply", { outputA: 3 }), part("a", 5)])!.detail, /^Can't run: psu \(role power-supply\) gives no spec\.outputV, so .*: give the voltage it puts out, as 5\.1$/);
  assert.match(sv([at("4.5-28 V"), part("a", 5)])!.detail, /^Can't run: psu \(role power-supply\) gives no one voltage in spec\.outputV "4\.5-28 V"/);
  // With no supply in the BOM, a USB-C input's contract or a USB port gives the rail: USB's 5 V is the 4.75-5.5 V a port
  // may give, so a part whose range stops at 5 V is a person's call there, and one from 5 V up too. With none of them,
  // nothing says the voltage, and the check can't run.
  assert.equal(sv([usbc({ cc: "Rd" }), part("a", "4.5-5.5")])!.detail, "a (4.5-5.5 V) can run on the 4.75-5.5 V a USB-C source gives usbc on the Rd on its CC pins");
  assert.equal(sv([usbc({ pdV: 12 }), part("m", 12)])!.detail, "m (12 V) can run on the 12 V a USB-C source gives usbc by power delivery (spec.pdV 12)");
  assert.equal(sv([part("a", "1.8-5.5")], { usbBudgetMa: 500 })!.detail, "a (1.8-5.5 V) can run on the USB port's 4.75-5.5 V (design.json's usbBudgetMa)");
  assert.deepEqual(verdict(sv([part("a", "3-5")], { usbBudgetMa: 500 })), ["fail", `a runs from 3-5 V (spec.supplyV "3-5"), but no rail gives that: the one rail is the USB port's 4.75-5.5 V (design.json's usbBudgetMa), which goes up to 5.5 V, 10% over its top, 5 V. ${advice}`, ["a"]]);
  assert.deepEqual(verdict(sv([part("a", "3-5.3")], { usbBudgetMa: 500 })), ["flag", `a runs from 3-5.3 V (spec.supplyV "3-5.3"), and the nearest rail, the USB port's 4.75-5.5 V (design.json's usbBudgetMa), goes up to 5.5 V, 3.77% over its top, 5.3 V: check its datasheet's absolute maximum${tail}`, ["a"]]);
  assert.match(sv([usbc({ cc: "Rd" }), part("a", "5-6")])!.detail, /goes down to 4\.75 V, 5% under its bottom, 5 V: check it still works there/);
  // A rail that goes past both ends of what a part runs from names both, with what to check at each.
  assert.deepEqual(verdict(sv([usbc({ cc: "Rd" }), part("a", "5.0-5.25")])), ["flag", "a runs from 5.0-5.25 V (spec.supplyV \"5.0-5.25\"), and the nearest rail, the 4.75-5.5 V a USB-C source gives usbc on the Rd on its CC pins, goes up to 5.5 V, 4.76% over its top, 5.25 V, and goes down to 4.75 V, 5% under its bottom, 5 V: check its datasheet's absolute maximum and check it still works there, or put a regulator in front of it that gives what it runs from", ["a"]]);
  assert.match(sv([usbc({ cc: "Rd" }), part("b", 3.3)], { usbBudgetMa: 500 })!.detail, /but no rail gives that: the one rail is the 4\.75-5\.5 V a USB-C source gives usbc on the Rd on its CC pins, which /);
  assert.deepEqual(verdict(sv([part("a", 5), line("jack", "power-input", { connector: "barrel 5.5 x 2.1" })])), ["fail", "Can't run: nothing says the voltage the power comes in at: no line with role power-supply, no USB-C power input the check can read (spec.cc or spec.pdV), and design.json has no usbBudgetMa. Give the supply's line role power-supply and spec.outputV, the voltage it puts out", undefined]);
  // A railV the check can't read, or that isn't a fixed voltage, fails, naming it; one with its tolerance is its voltage.
  for (const bad of ["3.0-3.6", "adjustable", 0, "3.3 V (Iq 5 µA)"]) assert.deepEqual(verdict(sv([psu, part("a", 5), { ...reg, spec: { ...reg.spec, railV: bad } }])), ["fail", `Can't run: reg's spec.railV ${JSON.stringify(bad)} gives no fixed voltage the check can read: give each it puts out, as 3.3, or "3.3/1.8"`, ["reg"]], String(bad));
  assert.equal(sv([psu, { ...reg, spec: { ...reg.spec, railV: "3.3 V ±3%" } }, part("b", 3.3)])!.status, "pass");
  // A board of the product's own puts a rail out too, and a regulator with two outputs gives both.
  assert.equal(sv([psu, line("board", "pcb", { currentMa: 0, railV: 3.3 }, { process: "pcb" }), part("b", 3.3)])!.detail, "b (3.3 V) can run on board's 3.3 V (spec.railV). board gives no spec.supplyV, so the voltage it runs from isn't checked");
  assert.equal(sv([psu, { ...reg, spec: { ...reg.spec, railV: "3.3/1.8" } }, part("core", 1.8)])!.detail, "core (1.8 V) can run on reg's 1.8 V (spec.railV). reg gives no spec.supplyV, so the voltage it runs from isn't checked");
  // Where no rail gives a part, each rail is named.
  assert.match(sv([psu, reg, part("m", 12)])!.detail, /^m runs from 12 V \(spec\.supplyV 12\), but no rail gives that: the rails are psu's 5\.1 V \(spec\.outputV\) and reg's 3\.3 V \(spec\.railV\); the nearest, psu's 5\.1 V \(spec\.outputV\), is 55\.26% under 11\.4 V, 5% under its 12 V\. /);
  // What to do is said once, and names a 3.3 V pin only where a part runs from 3.3 V.
  assert.match(sv([psu, part("m", 12)])!.detail, /, 5% under its 12 V\. Put a regulator that makes it in the BOM, fed from the supply, and give its line spec\.railV$/);
  assert.match(sv([psu, part("m", 12), part("n", 1.8)])!.detail, /, 5% under its 12 V\. n runs from 1\.8 V .*, 5% over its 1\.8 V\. Put a regulator for each that makes what it runs from in the BOM, fed from the supply, and give each its spec\.railV$/);
  // A tolerance is shown after its voltage's V.
  assert.match(sv([psu, part("a", "3.3 ±5%")])!.detail, /^a runs from 3\.3 V ±5% \(spec\.supplyV "3\.3 ±5%"\), but /);
  // Skipped where no part says what it runs from, and where a battery alone powers the product, saying why. Beside a
  // supply a battery may give a part no rail gives, as the check doesn't read its voltage: a person's call, not a fail.
  const skip = (lines: Line[], params: Design["params"] = { usbBudgetMa: 500 }) => { const { all } = run(params, lines); return [all.checks.some((c) => c.id === "supply-voltage"), all.skipped!.find((s) => s.id === "supply-voltage")?.why]; };
  assert.deepEqual(skip([psu, line("a", "sensor", { currentMa: 10 })]), [false, "no part gives spec.supplyV, the voltage it runs from"]);
  assert.deepEqual(skip([part("a", 3.3), line("cell", "battery", { mAh: 1000 })], {}), [false, "cell has role battery and nothing else powers the product (no line with role power-supply or power-input, none that names USB, and no usbBudgetMa), and a cell's voltage falls as it drains, which the check doesn't read yet"]);
  const cell = line("cell", "battery", { mAh: 1000 });
  assert.deepEqual(verdict(sv([psu, part("a", 5), part("b", 3.3), cell])), ["flag", `b runs from 3.3 V (spec.supplyV 3.3), but no rail gives that: the one rail is psu's 5.1 V (spec.outputV), which is 47.19% over 3.465 V, 5% over its 3.3 V. cell (role battery) may give it, but its voltage falls as it drains, which the check doesn't read: check it, or put a regulator that makes it in the BOM, fed from the supply, and give its line spec.railV (for 3.3 V, a board's 3.3 V pin will do within what it can give, which rail-current holds to its spec.railMa: the Pico datasheet recommends under 300 mA on its 3V3 pin, its most depending on the RP2040's load and VSYS). a (5 V) can run on psu's 5.1 V (spec.outputV)`, ["b"]]);
  assert.equal(sv([psu, part("a", 5), cell])!.status, "pass");
  // A battery bought by the batch powers no unit, so the fail stands; a cell's railV is not read, so its voltage, which
  // falls as it drains, is not taken for a rail.
  assert.equal(sv([psu, part("m", 12), line("rtc", "battery", { chem: "CR1220" }, { qtyPerUnit: 0 })])!.status, "fail");
  assert.match(sv([psu, part("a", "1.8-3.8"), { ...cell, spec: { ...cell.spec, railV: 3.7 } }])!.detail, /^a runs from 1\.8-3\.8 V .*, but no rail gives that: the one rail is psu's 5\.1 V \(spec\.outputV\), which .*\. cell \(role battery\) may give it, /);
  // A source's own supplyV is not a part's: a supply that gives one alone skips it.
  assert.deepEqual(skip([{ ...psu, spec: { ...psu.spec, supplyV: "100-240" } }]), [false, "no part gives spec.supplyV, the voltage it runs from"]);
});

test("each rail a part puts out gives what the parts on it draw, with the margin, held to the most it says it gives", () => {
  const rc = (lines: Line[], params: Design["params"] = {}) => run(params, lines)("rail-current");
  const verdict = (c: ReturnType<typeof rc>) => [c!.status, c!.detail, c!.lines];
  const psu = line("psu", "power-supply", { outputV: 5.1, outputA: 3 });
  const reg = (spec: Line["spec"] = {}) => line("reg", "regulator", { currentMa: 0, railV: 3.3, railMa: 300, ...spec });
  const part = (id: string, currentMa: unknown, more: Line["spec"] = {}, qtyPerUnit = 1) => line(id, "sensor", { currentMa, supplyV: 3.3, ...more } as Line["spec"], { qtyPerUnit });
  const bare = line("reg", "regulator", { currentMa: 0, railV: 3.3 });
  const ask = "give it from its datasheet, or measure it";
  // The parts that run from what a regulator puts out are summed, every piece in a unit, and held with the 1.25 margin
  // to the most it gives, in mA or in A; at the margin exactly, it fits.
  const r = rc([psu, reg(), part("a", 20), part("b", 5, {}, 2)])!;
  assert.deepEqual([r.title, r.scope, ...verdict(r)], ["Each rail a part puts out gives what its parts draw", "assembly", "pass", "reg's 3.3 V (spec.railV): a 20 mA and b 2 x 5 mA: 30 mA, 37.5 mA with the 1.25 margin, within its 300 mA (spec.railMa)", undefined]);
  assert.equal(rc([psu, reg({ railMa: 100 }), part("a", 80)])!.detail, "reg's 3.3 V (spec.railV): a 80 mA: 80 mA, 100 mA with the 1.25 margin, within its 100 mA (spec.railMa)");
  assert.equal(rc([psu, line("reg", "regulator", { currentMa: 0, railV: 3.3, railA: 0.1 }), part("a", 80)])!.detail, "reg's 3.3 V (spec.railV): a 80 mA: 80 mA, 100 mA with the 1.25 margin, within its 100 mA (spec.railA)");
  // Over what it gives, a fail; over it only with the margin, a person's call.
  assert.deepEqual(verdict(rc([psu, reg({ railMa: 100 }), part("a", 80), part("b", 30)])), ["fail", "reg's 3.3 V (spec.railV): a 80 mA and b 30 mA: 110 mA, 137.5 mA with the 1.25 margin, over its 100 mA (spec.railMa): feed some of them from another rail, or from a regulator of their own (a line with spec.railV and spec.railMa)", ["reg", "a", "b"]]);
  assert.deepEqual(verdict(rc([psu, reg({ railMa: 100 }), part("a", 85)])), ["flag", "reg's 3.3 V (spec.railV): a 85 mA: 85 mA, 106.25 mA with the 1.25 margin, which fits its 100 mA (spec.railMa) but not with the margin: measure the first unit at its heaviest use, or feed it from another rail", ["reg", "a"]]);
  // A rail that doesn't say what it gives is a person's call where a part is on it, and passes with none on it.
  assert.deepEqual(verdict(rc([psu, bare, part("a", 20)])), ["flag", `reg's 3.3 V (spec.railV): a 20 mA: 20 mA, 25 mA with the 1.25 margin; but reg gives no spec.railMa, the most its rail gives other parts: ${ask}`, ["reg", "a"]]);
  assert.deepEqual(verdict(rc([psu, bare, part("a", 20, { supplyV: 5 })])), ["pass", "reg's 3.3 V (spec.railV): no part is counted on it", undefined]);
  // What a Pico's or a Pi's maker says of its 3.3 V is named, by the line's name, short name or part number.
  const board = (more: Partial<Line>) => line("ctrl", "controller", { currentMa: 50, railV: 3.3 }, more);
  assert.match(rc([psu, board({ name: "Raspberry Pi Pico" }), part("a", 20)])!.detail, /gives no spec\.railMa, the most its rail gives other parts: give it from its datasheet \(the Pico datasheet recommends under 300 mA on its 3V3 pin\), or measure it$/);
  assert.match(rc([psu, board({ name: "ctrl", mpn: "SC0721", shortName: "Pi Zero 2 W" }), part("a", 20)])!.detail, /give it from its datasheet \(Raspberry Pi gives no figure for the 3V3 pins of a Pi's 40-pin header\), or measure it$/);
  // What it gives is read as the power check reads a figure: one key, a bare number over 0.
  for (const [spec, why] of [[{ railA: 0.3 }, "reg gives both spec.railA and spec.railMa: give one"], [{ railMa: "300 mA" }, 'reg\'s spec.railMa "300 mA" is not a bare number of mA over 0 (as 300, not "300 mA")'], [{ railMa: 0 }, "reg's spec.railMa 0 is not a bare number of mA over 0 (as 300, not \"300 mA\")"]] as const)
    assert.deepEqual(verdict(rc([psu, reg(spec), part("a", 20)])), ["fail", `Can't run: ${why}`, ["reg"]], JSON.stringify(spec));
  // A part another rail may give too is counted where that changes the verdict, and named with the rail.
  const wide = (id: string, mA: number, more: Line["spec"] = {}) => part(id, mA, { supplyV: "3-5.5", ...more });
  assert.deepEqual(verdict(rc([psu, reg({ railMa: 100 }), part("a", 60), wide("m", 30)])), ["flag", "reg's 3.3 V (spec.railV): a 60 mA: 60 mA, 75 mA with the 1.25 margin, within its 100 mA (spec.railMa), but 112.5 mA with the margin counting m (30 mA), which may run on it or on psu's 5.1 V (spec.outputV), over it: give it spec.fedBy, the line that feeds it", ["reg", "a", "m"]]);
  assert.equal(rc([psu, reg({ railMa: 100 }), part("a", 60), wide("m", 10)])!.detail, "reg's 3.3 V (spec.railV): a 60 mA: 60 mA, 75 mA with the 1.25 margin, and 87.5 mA with the margin counting m (10 mA), which may run on it or on psu's 5.1 V (spec.outputV), within its 100 mA (spec.railMa)");
  assert.deepEqual(verdict(rc([psu, reg({ railMa: 100 }), wide("m", 90)])), ["flag", "reg's 3.3 V (spec.railV): 112.5 mA with the margin counting m (90 mA), which may run on it or on psu's 5.1 V (spec.outputV), over its 100 mA (spec.railMa): give it spec.fedBy, the line that feeds it", ["reg", "m"]]);
  assert.equal(rc([psu, bare, wide("m", 30)])!.detail, `reg's 3.3 V (spec.railV): 37.5 mA with the margin counting m (30 mA), which may run on it or on psu's 5.1 V (spec.outputV); but reg gives no spec.railMa, the most its rail gives other parts: ${ask}`);
  // A rail within 5% of what a part runs from may give it too; two supplies at 3.3 V make a part on either a maybe.
  assert.match(rc([line("psu", "power-supply", { outputV: 3.3, outputA: 3 }), reg({ railMa: 100 }), part("a", 90)])!.detail, /^reg's 3\.3 V \(spec\.railV\): 112\.5 mA with the margin counting a \(90 mA\), which may run on it or on psu's 3\.3 V \(spec\.outputV\), over /);
  assert.equal(rc([psu, reg({ railMa: 100 }), part("a", 60), wide("m", 30, { supplyV: "3.4-5" })])!.status, "flag");
  // spec.fedBy says which: the line it names, whether or not the part says what it runs from.
  assert.equal(rc([psu, reg({ railMa: 100 }), part("a", 60), wide("m", 30, { fedBy: "psu" })])!.detail, "reg's 3.3 V (spec.railV): a 60 mA: 60 mA, 75 mA with the 1.25 margin, within its 100 mA (spec.railMa)");
  assert.match(rc([psu, reg({ railMa: 100 }), part("a", 60), wide("m", 30, { fedBy: " reg " })])!.detail, /^reg's 3\.3 V \(spec\.railV\): a 60 mA and m 30 mA: 90 mA, 112\.5 mA with the 1\.25 margin, which fits /);
  assert.equal(rc([psu, reg(), line("led", "indicator", { currentMa: 5, fedBy: "reg" })])!.detail, "reg's 3.3 V (spec.railV): led 5 mA: 5 mA, 6.25 mA with the 1.25 margin, within its 300 mA (spec.railMa)");
  // A part that says neither is named, unless it draws nothing of its own.
  assert.equal(rc([psu, reg(), line("led", "indicator", { currentMa: 5 }), line("spk", "speaker", { currentMa: 0 })])!.detail, "reg's 3.3 V (spec.railV): no part is counted on it. led gives neither spec.supplyV nor spec.fedBy, so it isn't counted on a rail a part puts out");
  assert.match(rc([psu, reg(), line("led", "indicator", { currentMa: 5 }), line("led2", "indicator", { currentMa: 5 })])!.detail, /\. led and led2 give neither spec\.supplyV nor spec\.fedBy, so none is counted on a rail a part puts out$/);
  // A line that puts out two voltages gives what it says in all, over both; each line is held on its own, and only
  // the ones flagged or failed, with their parts, are named.
  assert.equal(rc([psu, reg({ railV: "3.3/1.8" }), part("core", 50, { supplyV: 1.8 }), part("a", 20)])!.detail, "reg's 3.3 V and 1.8 V (spec.railV): core 50 mA and a 20 mA: 70 mA, 87.5 mA with the 1.25 margin, within its 300 mA (spec.railMa)");
  const ldo = (spec: Line["spec"] = {}) => line("ldo", "regulator", { currentMa: 0, railV: 1.8, ...spec });
  assert.deepEqual(verdict(rc([psu, reg({ railMa: 100, fedBy: "psu" }), ldo({ fedBy: "psu" }), part("a", 20), part("core", 10, { supplyV: 1.8 })])), ["flag", `reg's 3.3 V (spec.railV): a 20 mA: 20 mA, 25 mA with the 1.25 margin, within its 100 mA (spec.railMa). ldo's 1.8 V (spec.railV): core 10 mA: 10 mA, 12.5 mA with the 1.25 margin; but ldo gives no spec.railMa, the most its rail gives other parts: ${ask}`, ["ldo", "core"]]);
  // A regulator that runs on another's rail takes in for its own what the check doesn't read yet: a person's call.
  assert.deepEqual(verdict(rc([psu, reg({ railMa: 100, fedBy: "psu" }), ldo({ currentMa: 1, railMa: 50, supplyV: 3.3 }), part("core", 10, { supplyV: 1.8 })])), ["flag", "reg's 3.3 V (spec.railV): ldo 1 mA: 1 mA, 1.25 mA with the 1.25 margin, within its 100 mA (spec.railMa). ldo puts out a rail of its own, and what it takes in for it depends on what kind of regulator it is, which the check doesn't read yet: check reg's rail gives it that too. ldo's 1.8 V (spec.railV): core 10 mA: 10 mA, 12.5 mA with the 1.25 margin, within its 50 mA (spec.railMa)", ["reg", "ldo"]]);
  // Beside another, a line that puts a rail out and says neither what it runs from nor which feeds it is named, as it
  // may run on the other's rail, whatever it draws of its own; alone, it needn't say.
  assert.equal(rc([psu, reg({ railMa: 400, fedBy: "psu" }), ldo({ railMa: 300, currentMa: 200 }), part("a", 20)])!.detail, "reg's 3.3 V (spec.railV): a 20 mA: 20 mA, 25 mA with the 1.25 margin, within its 400 mA (spec.railMa). ldo's 1.8 V (spec.railV): no part is counted on it. ldo gives neither spec.supplyV nor spec.fedBy, so it isn't counted on a rail a part puts out");
  assert.match(rc([psu, reg(), ldo(), part("a", 20)])!.detail, /\. reg and ldo give neither spec\.supplyV nor spec\.fedBy, so none is counted on a rail a part puts out$/);
  // The lines named are those the verdict's sentence names: a part that may run on another rail isn't, where the
  // parts on it for certain are over already.
  assert.deepEqual(rc([psu, reg({ railMa: 100 }), part("a", 110), wide("m", 30)])!.lines, ["reg", "a"]);
  assert.deepEqual(((c) => [c.status, c.lines])(rc([psu, reg({ railMa: 100 }), part("a", 85), wide("m", 30)])!), ["flag", ["reg", "a"]]);
  // Several parts that may run on the same other rail are named together, with it once.
  assert.equal(rc([psu, reg({ railMa: 100 }), wide("m", 30), wide("n", 30), wide("o", 30)])!.detail, "reg's 3.3 V (spec.railV): 112.5 mA with the margin counting m (30 mA), n (30 mA) and o (30 mA), which may run on it or on psu's 5.1 V (spec.outputV), over its 100 mA (spec.railMa): give them spec.fedBy, the line that feeds each");
  // With no figure, a rail whose parts draw nothing of their own needs none, unless one of them puts a rail out.
  assert.equal(rc([psu, { ...bare, spec: { ...bare.spec, fedBy: "psu" } }, ldo({ supplyV: 3.3, railMa: 50 })])!.status, "flag");
  assert.deepEqual(verdict(rc([psu, bare, line("btn", "switch", { currentMa: 0, fedBy: "reg" })])), ["pass", "reg's 3.3 V (spec.railV): btn 0 mA: 0 mA, 0 mA with the 1.25 margin, which needs no figure for what it gives", undefined]);
  // A line whose spec.fedBy is its one sign of wiring draws current too, so it gives spec.currentMa, or the check stops.
  assert.deepEqual(verdict(rc([psu, reg(), line("led", "indicator", { fedBy: "nope" })])), ["fail", "Can't run: led's spec.fedBy \"nope\" names no line that gives it a rail: name the line whose rail feeds it, other than its own: a supply (role power-supply), a line with spec.railV, or the power input, where no supply is listed or where it feeds a supply module (one with spec.inputV)", ["led"]]);
  assert.match(rc([psu, reg(), line("led", "indicator", { fedBy: "reg" })])!.detail, /^Can't run: led runs on a rail a part puts out, but gives no spec\.currentMa /);
  assert.match(run({}, [psu, reg(), line("led", "indicator", { fedBy: "reg" })])("usb-power")!.detail, /^led \(spec\.fedBy\) draws current or is wired in, but gives no spec\.currentMa/);
  // A part on a rail whose current or count the check can't read stops it, naming the part.
  for (const bad of [part("x", "lots"), part("x", 5, {}, 0), part("x", 5, {}, "2" as unknown as number)])
    assert.deepEqual(verdict(rc([psu, reg(), bad])), ["fail", "Can't run: x runs on a rail a part puts out, but gives no spec.currentMa or qtyPerUnit the check can read, so what the rail carries can't be summed (usb-power says what to give)", ["x"]]);
  // Skipped where nothing a product buys or makes on a board puts a voltage out for others (a battery's isn't read, nor
  // a printed part's), and where a battery alone powers it, saying why.
  const skip = (lines: Line[], params: Design["params"] = {}) => { const { all } = run(params, lines); return [all.checks.some((c) => c.id === "rail-current"), all.skipped!.find((s) => s.id === "rail-current")?.why]; };
  const none = "no bought part or board, other than a battery, gives spec.railV, a voltage it puts out for other parts";
  assert.deepEqual(skip([psu, part("a", 20, { supplyV: 5 }), line("cell", "battery", { mAh: 1000, railV: 3.7 }), line("lid", "case-top", { railV: 3.3, bboxMm: "10 x 10 x 2" }, { process: "print" })]), [false, none]);
  // What a part draws from it needs no voltage the power comes in at, so it runs where a battery alone powers it.
  const cell = line("cell", "battery", { mAh: 1000 });
  assert.deepEqual(skip([reg(), part("a", 20), cell]), [true, undefined]);
  assert.deepEqual(verdict(rc([cell, reg({ railMa: 100 }), part("a", 200, { fedBy: "reg" })])), ["fail", "reg's 3.3 V (spec.railV): a 200 mA: 200 mA, 250 mA with the 1.25 margin, over its 100 mA (spec.railMa): feed it from another rail, or from a regulator of its own (a line with spec.railV and spec.railMa)", ["reg", "a"]]);
  assert.deepEqual(skip([psu, line("board", "pcb", { currentMa: 0, railV: 3.3 }, { process: "pcb" }), part("a", 20)]), [true, undefined]);
  // On a product nothing powers, with the power check's reason.
  const bracket = run({}, [line("lid", "case-top", { bboxMm: "10 x 10 x 2" }, { process: "print" })]).all.skipped!;
  assert.equal(bracket.find((s) => s.id === "rail-current")?.why, bracket.find((s) => s.id === "usb-power")?.why);
});

test("a part's spec.fedBy names the line whose rail feeds it: it is held to that line's rails alone, and a line that gives none stops the checks", () => {
  const at = (lines: Line[], id: string) => run({}, lines)(id)!;
  const psu = line("psu", "power-supply", { outputV: 5.1, outputA: 3 }), reg = line("reg", "regulator", { currentMa: 0, railV: 3.3, railMa: 300 });
  const part = (id: string, supplyV: unknown, fedBy?: string) => line(id, "sensor", { currentMa: 10, supplyV, ...(fedBy === undefined ? {} : { fedBy }) } as Line["spec"]);
  // Held to the rail of the line it names: another rail that gives it is named, as the BOM says it isn't fed from there.
  assert.deepEqual([at([psu, reg, part("b", 3.3, "reg")], "supply-voltage").detail], ["b (3.3 V) can run on reg's 3.3 V (spec.railV). reg gives no spec.supplyV, so the voltage it runs from isn't checked"]);
  const wrong = at([psu, reg, part("b", 3.3, "psu")], "supply-voltage");
  assert.deepEqual([wrong.status, wrong.detail, wrong.lines], ["fail", `b runs from 3.3 V (spec.supplyV 3.3), but no rail gives that: the rail of psu, which feeds it (spec.fedBy), is psu's 5.1 V (spec.outputV), which is 47.19% over 3.465 V, 5% over its 3.3 V; reg's 3.3 V (spec.railV) gives it, but its spec.fedBy says psu feeds it: if reg does, give it spec.fedBy "reg". reg gives no spec.supplyV, so the voltage it runs from isn't checked`, ["b"]]);
  // Beside a part no rail gives at all, what to do is said for that one alone.
  assert.match(at([psu, reg, part("b", 3.3, "psu"), part("m", 12)], "supply-voltage").detail, /give it spec\.fedBy "reg"\. m runs from 12 V .*\. For m, put a regulator that makes it in the BOM, fed from the supply, and give its line spec\.railV\. reg gives/);
  // Beside a battery bought for each unit, a part whose spec.fedBy says what feeds it still fails: the battery doesn't.
  const cell = line("cell", "battery", { mAh: 1000 });
  const both = at([psu, reg, part("b", 3.3, "psu"), part("c", 12), part("m", 12, "psu"), cell], "supply-voltage");
  assert.deepEqual([both.status, both.lines], ["fail", ["b", "c", "m"]]);
  assert.match(both.detail, /\. cell \(role battery\) may give c, but its voltage falls as it drains, which the check doesn't read: check it, or put a regulator that makes it in the BOM, fed from the supply, and give its line spec\.railV\. For m, put a regulator that makes it in the BOM, fed from the supply, and give its line spec\.railV\. /);
  assert.match(at([psu, { ...reg, spec: { ...reg.spec, railV: "3.3/1.8" } }, part("m", 12, "reg")], "supply-voltage").detail, /^m runs from 12 V \(spec\.supplyV 12\), but no rail gives that: the rails of reg, which feeds it \(spec\.fedBy\), are reg's 3\.3 V \(spec\.railV\) and reg's 1\.8 V \(spec\.railV\); the nearest, reg's 3\.3 V \(spec\.railV\), is /);
  // A USB-C input gives a rail of its own where no supply is listed, and where it feeds a supply module.
  const usbc = line("usbc", "power-input", { connector: "USB-C", cc: "Rd" });
  assert.equal(at([usbc, reg, part("a", "4.5-5.5", "usbc")], "supply-voltage").status, "pass");
  assert.equal(at([usbc, line("buck", "power-supply", { inputV: "3-6", outputV: 3.3 }), reg, part("a", "4.5-5.5", "usbc")], "supply-voltage").status, "pass");
  // So does the one power input where what comes into the module it feeds is its one fixed spec.inputV.
  const jack12 = line("jack", "power-input", { connector: "barrel 5.5 x 2.1" }), buck12 = line("buck", "power-supply", { inputV: "12", outputV: 5, outputA: 3 });
  assert.equal(at([jack12, buck12, part("fan", 12, "jack")], "supply-voltage").detail, "fan (12 V) can run on the 12 V buck takes in (spec.inputV)");
  // A rail no line gives (a USB port's) is not one a part's spec.fedBy can name, so the part is told to take it out.
  const port = run({ usbBudgetMa: 500 }, [reg, part("b", "4.5-5.5", "reg")])("supply-voltage")!;
  assert.deepEqual([port.status, /undefined/.test(port.detail)], ["fail", false]);
  assert.match(port.detail, /; the USB port's 4\.75-5\.5 V \(design\.json's usbBudgetMa\) gives it, but its spec\.fedBy says reg feeds it: if that does, take its spec\.fedBy out\. reg gives/);
  // Nor is a part's own rail, nor one that only comes within 5% of what it runs from; and where two inputs may feed
  // the module, what comes in is neither's.
  const own = at([psu, line("board", "pcb", { currentMa: 5, railV: 3.3, supplyV: "1.8-3.6", fedBy: "psu" }, { process: "pcb" })], "supply-voltage").detail;
  assert.deepEqual([/its own spec\.railV is what it puts out/.test(own), /give it spec\.fedBy/.test(own)], [true, false]);
  assert.doesNotMatch(at([psu, { ...reg, spec: { ...reg.spec, railV: 3.5 } }, part("b", 3.3, "psu")], "supply-voltage").detail, /give it spec\.fedBy/);
  assert.match(at([jack12, line("jack2", "power-input", { connector: "barrel 2.5 x 0.7" }), buck12, part("fan", 12, "jack")], "supply-voltage").detail, /^Can't run: fan's spec\.fedBy "jack" names no line/);
  // A line that gives no rail (one that isn't in the BOM, a barrel jack, a USB-C input a supply plugs into, the part
  // itself) stops both checks, naming the part.
  const stop = (why: string, ids: string[]) => ["fail", `Can't run: ${why}, other than its own: a supply (role power-supply), a line with spec.railV, or the power input, where no supply is listed or where it feeds a supply module (one with spec.inputV)`, ids];
  const one = (id: string, fedBy: string) => `${id}'s spec.fedBy ${JSON.stringify(fedBy)} names no line that gives it a rail: name the line whose rail feeds it`;
  const jack = line("jack", "power-input", { connector: "barrel 5.5 x 2.1" });
  for (const [lines, fedBy] of [[[psu, reg], "nope"], [[psu, jack, reg], "jack"], [[psu, usbc, reg], "usbc"], [[psu, reg], "a"]] as const)
    for (const id of ["supply-voltage", "rail-current"]) {
      const c = at([...lines, part("a", 3.3, fedBy)], id);
      assert.deepEqual([c.status, c.detail, c.lines], stop(one("a", fedBy), ["a"]), `${fedBy} in ${id}`);
    }
  assert.deepEqual(((c) => [c.status, c.detail, c.lines])(at([psu, { ...reg, spec: { ...reg.spec, fedBy: "reg" } }, part("b", 3.3, "x")], "rail-current")), stop(`reg's spec.fedBy "reg" and b's spec.fedBy "x" name no line that gives them a rail: name the line whose rail feeds each`, ["reg", "b"]));
  // An empty one says nothing.
  assert.equal(at([psu, reg, part("b", 3.3, " ")], "supply-voltage").status, "pass");
});

test("the standards say what a radio, a keypad, a controller or any powered product needs before it is sold", () => {
  const radio = run({}, [line("pico", "controller", { radio: "CYW43439 2.4 GHz Wi-Fi + BT 5.2, on board" })])("standards")!;
  assert.deepEqual([radio.status, radio.detail], ["flag", "pico gives spec.radio (CYW43439 2.4 GHz Wi-Fi + BT 5.2, on board): selling it in the US needs each transmitter's own FCC ID (a module's grant: Part 15C for 2.4 GHz Wi-Fi, Bluetooth and the like, Part 15E for 5 GHz Wi-Fi, Parts 22, 24 and 27 for cellular), used as that grant allows and shown on the label, and Part 15B for the rest (a receiver above 960 MHz that sends nothing, such as GNSS, needs no grant); in the EU, the CE mark under the radio equipment directive (RED) in place of the EMC directive, and RoHS. Building one for yourself needs nothing."]);
  assert.equal(run({}, co2)("standards")!.detail, "A product with a controller (pico) is a digital device, an unintentional radiator: selling it needs FCC Part 15B in the US and the CE mark in the EU (the EMC directive, and RoHS). Building one for yourself needs nothing, and a certified board inside doesn't cover the finished product. If a part has a radio (a Pico W, an ESP32), give its line spec.radio.");
  assert.match(run({}, [line("m", "motor", { stallMa: 900 })])("standards")!.detail, /^With no controller it may not be a digital device under FCC Part 15B, but in the US it must not cause harmful interference/);
  // A spec.radio that says there is none is no radio; a part that names its processor is a controller, whatever its role.
  for (const v of ["none", "No", "n/a", false, 0, "-", "No radio", "None (wired)", "not fitted"]) assert.match(run({}, [line("pico", "controller", { radio: v })])("standards")!.detail, /^A product with a controller \(pico\)/, String(v));
  assert.match(run({}, [line("board", "pcb", { mcu: "ESP32-C3", currentMa: 350 }, { process: "pcb" })])("standards")!.detail, /^A product with a controller \(board\)/);
  // design.json's USB budget alone doesn't make a bracket electrical: the standards hold what is in the product.
  const bracketOnly = run({ usbBudgetMa: 500 }, [line("br", "bracket", { material: "PETG", bboxMm: "10 x 10 x 10" }, { process: "print" })]);
  assert.deepEqual([bracketOnly("standards"), bracketOnly.all.skipped!.find((x) => x.id === "standards")!.why], [undefined, "bom.json shows nothing that draws power: no line with role controller, power-supply, power-input or battery, and no bought part or board whose spec gives a current, a voltage, a power or how it is wired (currentMa, supplyV, mcu, connector and the like)"]);
  // A lamp's switch doesn't make it a keypad, nor does a set of keycaps sold on its own.
  assert.match(run({}, [line("sw", "switch", { ratedA: 2 }), line("bulb", "lamp", { currentMa: 300 })])("standards")!.detail, /^With no controller/);
  // A keypad with a radio is held as a radio.
  assert.match(runChecks(keypad, { ...keypadBom, lines: keypadBom.lines.map((l) => (l.id === "ctrl" ? { ...l, spec: { ...l.spec, radio: "Pico W" } } : l)) }).checks.find((c) => c.id === "standards")!.detail, /^ctrl gives spec\.radio \(Pico W\)/);
});

test("the parts list holds design.json's requiredRoles on any product, a keypad's own without them, and flags any other without", () => {
  const roles = (params: Design["params"], lines: Line[]) => { const c = run(params, lines)("bom-roles")!; return `${c.status}: ${c.detail}`; };
  assert.equal(roles({ requiredRoles: "controller, co2-sensor,display,wire" }, co2), "pass: All required roles present", "a wire bought by the batch is there");
  assert.equal(roles({ requiredRoles: "controller,co2-sensor,battery" }, co2), "fail: Missing: battery");
  assert.equal(roles({}, co2), `flag: design.json has no requiredRoles, so nothing checks that every part the design needs is in the BOM: list there the roles of the parts it can't work without, separated by commas (as in "controller,co2-sensor,display,usb-cable")`);
  for (const v of [3, "", " , "]) assert.equal(roles({ requiredRoles: v }, co2), `fail: design.json's requiredRoles is ${JSON.stringify(v)}, not roles separated by commas (as in "controller,sensor,display,usb-cable")`);
  // A product with keycaps but no requiredRoles is held to a keypad's roles, and told how to hold it to its own; a lamp
  // with a switch is not a keypad.
  const onekey = [line("xiao", "controller", { currentMa: 50 }), line("sw", "switch"), line("cap", "keycap"), line("usb", "cable")];
  assert.equal(roles({}, onekey), "fail: Missing: pcb, case-top, case-bottom, fastener-screw (a keypad's roles, as design.json gives no requiredRoles: list there the roles of the parts this product can't work without, and they replace a keypad's)");
  assert.equal(roles({ requiredRoles: "controller,switch,keycap,cable" }, onekey), "pass: All required roles present");
  assert.match(roles({}, [line("sw", "switch"), line("bulb", "lamp")]), /^flag: design\.json has no requiredRoles/);
  assert.match(roles({}, [line("caps", "keycap", {}, { qtyPerUnit: 9 }), line("puller", "tool")]), /^flag: design\.json has no requiredRoles/);
  // A keypad, by the key grid's rows, missing its switches or its keycaps is still held to a keypad's roles.
  assert.match(roles({ keyRows: 3 }, [line("ctrl", "controller", { currentMa: 50 }), line("caps", "keycap")]), /^fail: Missing: switch, pcb, /);
  // So is one by its whole key grid, with neither.
  assert.match(roles({ keyRows: 3, keyCols: 3 }, [line("ctrl", "controller", { currentMa: 50 })]), /^fail: Missing: switch, keycap, pcb, /);
  assert.match(roles({ keyCols: 3 }, [line("ctrl", "controller", { currentMa: 50 })]), /^flag: design\.json has no requiredRoles/);
  // A product with nothing powered is held too: a missing part isn't an electrical question.
  assert.match(roles({}, [line("br", "bracket")]), /^flag: design\.json has no requiredRoles/);
});

test("Ponder's own rules leave the built-in parts list to read its requiredRoles, and the built-in USB check its lines' own currents, which its voltage drop reads too", async () => {
  const { rules } = (await import(pathToFileURL(join(examples, "ponder", "rules.ts")).href)) as { rules: LocalRule[] };
  const d = read<Design>("ponder", "design.json"), bom = read<Bom>("ponder", "bom.json");
  const run = (extra: Design["params"] = {}, b: Bom = bom) => runChecks({ ...d, params: { ...d.params, ...extra } }, b, rules);
  const check = (id: string, extra: Design["params"] = {}, b: Bom = bom) => run(extra, b).checks.find((x) => x.id === id);
  const rows = (extra: Design["params"]) => ["bom-roles", "standards", "usb-power", "power-budget"].map((id) => { const c = check(id, extra); return c && `${c.status} ${c.title}`; });
  const own = rows({});
  assert.deepEqual(own, ["pass Every part the design needs is in the BOM", "flag Children's product and radio rules", "flag Power draw fits the supply", undefined]);
  // A param named as the keypad names it pulls none of them in.
  assert.deepEqual(rows({ keyRows: 3 }), own);
  // The USB check sums each line's own current, holds it to the adapter, and flags the breakout for what it can't
  // say: its rating, and what a supply advertises.
  const usb = check("usb-power")!;
  assert.match(usb.detail, /^pi 635 mA, cam 250 mA, bonnet 0 mA, mic 2 x 0\.6 mA, amp 738 mA, spk 0 mA, stick 480 mA, talk 13\.2 mA, ledcam 10 mA and ledmute 6\.6 mA: 2134 mA, 2667\.5 mA with the 1\.25 margin, within the 3000 mA psu gives at its 5\.1 V/);
  assert.match(usb.detail, /usbc has role power-input, but gives no spec\.ratingA/);
  assert.match(usb.detail, /usbc can't tell whether a source advertises 3 A, 1\.5 A or default USB power/);
  // A USB budget holds it too, now that it is on.
  assert.equal(check("usb-power", { usbBudgetMa: 2000 })!.status, "fail");
  // A line's spec with these fields, an undefined one left out.
  const withSpec = (id: string, spec: Record<string, unknown>) => ({
    ...bom,
    lines: bom.lines.map((l) => (l.id === id ? { ...l, spec: Object.fromEntries(Object.entries({ ...l.spec, ...spec }).filter(([, v]) => v !== undefined)) as Bom["lines"][number]["spec"] } : l)),
  });
  // A part that draws and gives no current fails it, as the amp would.
  assert.match(check("usb-power", {}, withSpec("amp", { currentMa: undefined }))!.detail, /^amp \(spec\.outputW, spec\.supplyV, spec\.fedBy\) draws current or is wired in, but gives no spec\.currentMa/);
  // The voltage drop up the arm reads the same lines: what comes in, and what goes up the arm, in typical use and at
  // the worst.
  const drop = (b: Bom) => [...check("head-voltage", {}, b)!.detail.matchAll(/(\d+) mA in, (\d+) mA up the arm, (\d+\.\d+) V/g)].map((m) => m.slice(1).map(Number));
  assert.deepEqual(drop(bom), [[1733, 1479, 4.77], [2872, 2379, 4.3]]);
  // More on the Pi is more in and up the arm, the same at either use.
  assert.deepEqual(drop(withSpec("pi", { currentMa: 1000 })).map((r) => r.slice(0, 2)), [[2098, 1844], [3237, 2744]]);
  // The light bar is in the base: more there comes in but doesn't go up the arm, at half brightness in typical use.
  assert.deepEqual(drop(withSpec("stick", { currentMa: 632 })).map((r) => r.slice(0, 2)), [[1809, 1479], [3024, 2379]]);
  // The amp's full-output figure is scaled by the volume cap in typical use and doubled on its sine peaks.
  assert.deepEqual(drop(withSpec("amp", { currentMa: 1058 })).map((r) => r.slice(0, 2)), [[1983, 1729], [3512, 3019]]);
  // A line it doesn't know is counted, up the arm.
  const more = { ...bom, lines: [...bom.lines, { ...bom.lines.find((l) => l.id === "ledcam")!, id: "fan", role: "fan", spec: { currentMa: 100 } }] };
  assert.deepEqual(drop(more).map((r) => r.slice(0, 2)), [[1833, 1579], [2972, 2479]]);
  // It counts the lines the USB check counts: not a source of power, nor a part that is made rather than bought.
  for (const id of ["psu", "usbc", "diffuser"]) assert.deepEqual(drop(withSpec(id, { currentMa: 100 })), drop(bom), id);
  const cell = { ...bom, lines: [...bom.lines, { ...bom.lines.find((l) => l.id === "ledcam")!, id: "cell", role: "battery", spec: { currentMa: 100 } }] };
  assert.deepEqual(drop(cell), drop(bom));
  // It reads a current as the USB check does: a number, or a string of one.
  assert.deepEqual(drop(withSpec("pi", { currentMa: "635" })), drop(bom));
  // A part the drop needs that gives no current, or a blank one, stops it, as a param it needs would.
  for (const currentMa of [undefined, ""]) {
    assert.equal(check("head-voltage", {}, withSpec("amp", { currentMa }))!.detail, "Can't run: amp draws current but gives no spec.currentMa, which the drop is worked out from");
  }
  for (const id of ["pi", "cam", "mic", "stick", "talk", "ledcam", "ledmute"]) {
    assert.equal(check("head-voltage", {}, withSpec(id, { currentMa: undefined }))!.detail, `Can't run: ${id} draws current but gives no spec.currentMa, which the drop is worked out from`);
  }
  // So does a current that isn't a number of mA, 0 or more, or one drawn by a line bought by the batch.
  assert.equal(check("head-voltage", {}, withSpec("pi", { currentMa: "635 mA" }))!.detail, "Can't run: pi gives a spec.currentMa that isn't a number of mA, 0 or more");
  for (const currentMa of [-1, " "]) {
    assert.equal(check("head-voltage", {}, withSpec("spk", { currentMa }))!.detail, "Can't run: spk gives a spec.currentMa that isn't a number of mA, 0 or more", String(currentMa));
  }
  assert.equal(check("head-voltage", {}, withSpec("wire22", { currentMa: 500 }))!.detail, "Can't run: wire22 draws current but is bought by the batch (qtyPerUnit 0), with no pieces in a unit to count the draw by");
  assert.deepEqual(drop(withSpec("wire22", { currentMa: 0 })), drop(bom));
  // A spare light bought by the batch that gives no current isn't one the drop needs, as the USB check doesn't count it;
  // a controller bought so is one neither can count, whatever current it gives.
  const batched = (id: string, spec: Record<string, unknown>) => ({ ...bom, lines: [...bom.lines, { ...bom.lines.find((l) => l.id === id)!, id: "spare", qtyPerUnit: 0, spec: spec as Bom["lines"][number]["spec"] }] });
  assert.deepEqual(drop(batched("ledmute", {})), drop(bom));
  for (const spec of [{}, { currentMa: 0 }]) {
    assert.equal(check("head-voltage", {}, batched("pi", spec))!.detail, "Can't run: spare draws current but is bought by the batch (qtyPerUnit 0), with no pieces in a unit to count the draw by");
  }
  // The supply's own voltage is the one it starts from.
  assert.match(check("head-voltage", {}, withSpec("psu", { outputV: 5 }))!.detail, /^Typical \(supply 5 V, /);
  assert.match(check("head-voltage", {}, withSpec("psu", { outputV: "5 V" }))!.detail, /^Can't run: the power-supply line gives no spec\.outputV/);
  const without = (id: string) => ({ ...bom, lines: bom.lines.filter((l) => l.id !== id) });
  assert.equal(check("head-voltage", {}, without("psu"))!.detail, "Can't run: no line has role power-supply, the supply the drop starts from");
  // The GPIO check reads the camera light's own current.
  assert.equal(check("gpio-current")!.detail, "Camera light 10 mA from GPIO25 vs 16 mA pad design limit");
  assert.equal(check("gpio-current", {}, withSpec("ledcam", { currentMa: 20 }))!.status, "fail");
  assert.equal(check("gpio-current", {}, withSpec("ledcam", { currentMa: 16 }))!.status, "pass");
  assert.equal(check("gpio-current", {}, withSpec("ledcam", { currentMa: 0 }))!.detail, "Camera light 0 mA from GPIO25 vs 16 mA pad design limit");
  assert.equal(check("gpio-current", {}, withSpec("ledcam", { currentMa: "12" }))!.detail, "Camera light 12 mA from GPIO25 vs 16 mA pad design limit");
  for (const currentMa of [undefined, ""]) {
    assert.equal(check("gpio-current", {}, withSpec("ledcam", { currentMa }))!.detail, "Can't run: the camera-light line gives no spec.currentMa, the mA its GPIO drives it at", String(currentMa));
  }
  for (const currentMa of [null, "10 mA", -5, " "]) {
    assert.equal(check("gpio-current", {}, withSpec("ledcam", { currentMa }))!.detail, "Can't run: the camera-light line gives a spec.currentMa that isn't a number of mA, 0 or more", String(currentMa));
  }
  assert.equal(check("gpio-current", {}, without("ledcam"))!.detail, "Can't run: no line has role camera-light, the LED its GPIO drives");
});

test("Ponder's mics run on its Pi's 3.3 V pins and its amp on its USB-C adapter's 5 V, and its light bar is flagged at the 5.5 V that may give, each from its maker's range", async () => {
  const { rules } = (await import(pathToFileURL(join(examples, "ponder", "rules.ts")).href)) as { rules: LocalRule[] };
  const d = read<Design>("ponder", "design.json"), bom = read<Bom>("ponder", "bom.json");
  const sv = (b: Bom = bom) => runChecks(d, b, rules).checks.find((c) => c.id === "supply-voltage")!;
  // The adapter is a USB-C source, so its 5.1 V is read as the 4.75-5.5 V one may give, past the light bar's 5.3 V
  // absolute maximum: a person's call, as its VDD comes through a diode the check doesn't see.
  const usb = "psu's 5.1 V (spec.outputV), read as 4.75-5.5 V, what a USB-C source may give at 5 V (its name says USB-C)";
  assert.deepEqual([sv().status, sv().detail, sv().lines], ["flag", `stick runs from 4.5-5.3 V (spec.supplyV "4.5-5.3"), and the nearest rail, ${usb}, goes up to 5.5 V, 3.77% over its top, 5.3 V: check its datasheet's absolute maximum, or put a regulator in front of it that gives what it runs from. mic (1.62-3.6 V) can run on pi's 3.3 V (spec.railV) and amp (2.7-5.5 V) on ${usb}. pi, cam, bonnet, spk, talk, ledcam and ledmute give no spec.supplyV, so the voltage they run from isn't checked`, ["stick"]]);
  // Each figure is its line's own, with its source in the line's notes.
  const pi = bom.lines.find((l) => l.id === "pi")!;
  assert.deepEqual([pi.spec.railV, /spec\.railV 3\.3 is the 3\.3 V on its header's 3V3 pins/.test(pi.notes!)], [3.3, true]);
  // Without the Pi's 3.3 V the mics have no rail: they fail, named; and the parts it feeds name a line that gives none.
  const drop = (l: Line, k: string) => ({ ...l, spec: Object.fromEntries(Object.entries(l.spec).filter(([x]) => x !== k)) as Line["spec"] });
  const noRail = { ...bom, lines: bom.lines.map((l) => (l.id === "pi" ? drop(l, "railV") : l.spec.fedBy === "pi" ? drop(l, "fedBy") : l)) };
  assert.deepEqual([sv(noRail).status, sv(noRail).lines], ["fail", ["mic", "stick"]]);
  assert.match(sv(noRail).detail, /^mic runs from 1\.62-3\.6 V \(spec\.supplyV "1\.62-3\.6"\), but no rail gives that: the one rail is psu's 5\.1 V \(spec\.outputV\), read as 4\.75-5\.5 V, .*, which goes up to 5\.5 V, 52\.78% over its top, 3\.6 V\. /);
  const lost = { ...bom, lines: bom.lines.map((l) => (l.id === "pi" ? drop(l, "railV") : l)) };
  assert.deepEqual([sv(lost).status, sv(lost).lines], ["fail", ["cam", "ledcam", "ledmute"]]);
});

test("Ponder's Pi gives its camera, mics and lights 3.3 V, and says no most for it, so the 267.8 mA on it is a person's call", async () => {
  const { rules } = (await import(pathToFileURL(join(examples, "ponder", "rules.ts")).href)) as { rules: LocalRule[] };
  const d = read<Design>("ponder", "design.json"), bom = read<Bom>("ponder", "bom.json");
  const rc = (b: Bom = bom) => runChecks(d, b, rules).checks.find((c) => c.id === "rail-current")!;
  // The camera (by the Pi's camera connector), both mics (which run from 1.62-3.6 V, and only the Pi's 3.3 V gives
  // that) and the two lights are on it; the amp, the light bar and the button's LED are on the adapter's 5 V.
  assert.deepEqual([rc().status, rc().detail, rc().lines], ["flag", "pi's 3.3 V (spec.railV): cam 250 mA, mic 2 x 0.6 mA, ledcam 10 mA and ledmute 6.6 mA: 267.8 mA, 334.75 mA with the 1.25 margin; but pi gives no spec.railMa, the most its rail gives other parts: give it from its datasheet (Raspberry Pi gives no figure for the 3V3 pins of a Pi's 40-pin header), or measure it", ["pi", "cam", "mic", "ledcam", "ledmute"]]);
  // Each line says which feeds it, and why, in its notes.
  for (const [id, fedBy] of [["cam", "pi"], ["ledcam", "pi"], ["ledmute", "pi"], ["amp", "psu"], ["talk", "psu"], ["stick", "psu"]]) {
    const l = bom.lines.find((x) => x.id === id)!;
    assert.deepEqual([l.spec.fedBy, l.notes!.includes(`spec.fedBy ${fedBy}`)], [fedBy, true], id);
  }
  // With a figure for it, the margin decides: under 267.8 mA a fail, between it and 334.75 mA a person's call.
  const given = (railMa: number) => rc({ ...bom, lines: bom.lines.map((l) => (l.id === "pi" ? { ...l, spec: { ...l.spec, railMa } } : l)) }).status;
  assert.deepEqual([given(250), given(300), given(335)], ["fail", "flag", "pass"]);
});

test("Ponder's rules.ts holds every printed part's walls and skins, each worked out from the params its CAD draws it from", async () => {
  const { rules } = (await import(pathToFileURL(join(examples, "ponder", "rules.ts")).href)) as { rules: LocalRule[] };
  const d = read<Design>("ponder", "design.json"), bom = read<Bom>("ponder", "bom.json");
  const rule = (id: string) => rules.find((r) => r.id === id) as Rule;
  // Each rule's walls as it hands them to walls(), by name: the parts they are in, whether each is round a fastener,
  // and its thickness.
  const given = (id: string, params: Design["params"] = d.params) => {
    let got: { list: Wall[]; opts?: WallOpts } | undefined;
    rule(id).run({
      p: params, bom, PRINT_WALLS, FASTENER_WALL_MM, printProcess,
      printed: (...roles) => bom.lines.filter((l) => l.process === "print" && roles.includes(l.role)),
      walls: (list, opts) => { got = { list, opts }; return { status: "pass", detail: "" }; },
    });
    return got!;
  };
  const table = (id: string) => Object.fromEntries(given(id).list.map((w) => [w.name, [w.parts.map((l) => l.id).join(" "), w.fastener ? "fastener" : "", Math.round(w.mm * 100) / 100]]));
  assert.deepEqual(table("print-walls"), {
    "the base's walls": ["basetop", "", 2.5], "the speaker grille's webs": ["basetop", "", 1.2], "the arm coupling's collar": ["basetop", "", 1.6],
    "the wall under the USB-C opening": ["basetop", "", 1.6], "the speaker's ring": ["basetop", "", 1.6], "the light bar's frame": ["basetop", "", 1.6],
    "the roof's web between the talk button and the light bar": ["basetop", "", 6.3], "the base's insert bosses": ["basetop", "fastener", 2.4],
    "the arm's clamp column": ["basetop", "fastener", 3.5],
    "the plate's lip": ["basebot", "", 1.2], "the ballast's ring": ["basebot", "", 1.5], "the ballast's ribs": ["basebot", "", 3],
    "the USB-C cradle's walls": ["basebot", "", 1.4], "the screw pads": ["basebot", "fastener", 2.1],
    "the head's walls": ["headtop headbot", "", 2], "the skirt outside the head's lap groove": ["headtop", "", 0.85],
    "the head's insert bosses": ["headtop", "fastener", 1.7], "the mic pockets' rims": ["headtop", "", 1], "the end wall behind the MUTE label": ["headtop", "", 1.6],
    "the web between the light holes": ["headtop", "", 1.5], "the webs between the back vents": ["headtop", "", 3],
    "the head's lap lip": ["headbot", "", 1], "the shutter's rails": ["headbot", "", 1.4], "the camera's locating pins": ["headbot", "", 1.9],
    "the Pi's insert posts": ["headbot", "fastener", 1.3], "the screw wells round their counterbores": ["headbot", "fastener", 0.8],
    "the screw wells round their holes": ["headbot", "fastener", 2.3], "the floor's web between the shutter's slot and the camera window": ["headbot", "", 1.17],
    "the shutter's nub": ["shutter", "", 2.6], "the diffuser's rib": ["diffuser", "", 8],
  });
  assert.deepEqual(table("print-skins"), {
    "the base's top": ["basetop", "", 2.5], "the base's floor": ["basebot", "", 2.5], "the floor over the feet's pockets": ["basebot", "", 1],
    "the floor under the harness groove": ["basebot", "", 1], "the floor under the label": ["basebot", "", 2.1], "the flanges the screws clamp": ["basebot headbot", "", 3],
    "the head's roof and floor": ["headtop headbot", "", 2], "the mic rims' lower bars where they meet the wall": ["headtop", "", 0.8],
    "the shutter's hold-down lips": ["headbot", "", 0.8], "the camera's ledges": ["headbot", "", 2], "the floor under the Pi's insert holes": ["headbot", "", 1],
    "the shutter's plate": ["shutter", "", 2], "the diffuser's flange": ["diffuser", "", 1],
  });
  assert.deepEqual([given("print-walls").opts, given("print-skins").opts], [undefined, { skins: true }]);
  // Those that are more than one, said as such.
  assert.deepEqual(given("print-walls").list.filter((w) => w.many).map((w) => w.name), ["the base's walls", "the speaker grille's webs", "the base's insert bosses",
    "the ballast's ribs", "the USB-C cradle's walls", "the screw pads", "the head's walls", "the head's insert bosses", "the mic pockets' rims",
    "the webs between the back vents", "the shutter's rails", "the camera's locating pins", "the Pi's insert posts", "the screw wells round their counterbores",
    "the screw wells round their holes"]);
  assert.deepEqual(given("print-skins").list.filter((w) => w.many).map((w) => w.name), ["the flanges the screws clamp", "the head's roof and floor",
    "the mic rims' lower bars where they meet the wall", "the shutter's hold-down lips", "the camera's ledges"]);
  // Each wall moves with each param it is worked out from, one way or the other (a mic rim thicker than the groove
  // leaves it doesn't), and with no other param of design.json; and its rule needs each of them. So none of its walls
  // is a number of its own, and none reads a param it doesn't name.
  for (const id of ["print-walls", "print-skins"]) {
    const base = given(id).list, needs = rule(id).needs;
    for (const k of Object.keys(d.params).filter((k) => typeof d.params[k] === "number")) {
      const moved = [0.37, -0.37].map((by) => given(id, { ...d.params, [k]: Number(d.params[k]) + by }).list);
      for (const [i, w] of base.entries()) {
        const moves = moved.some((l) => l[i].mm !== w.mm);
        assert.equal(moves, w.from.includes(k), `${id}: ${w.name} ${moves ? "moves with" : "doesn't move with"} ${k}`);
      }
    }
    for (const w of base) assert.ok(w.from.length && w.from.every((k) => needs.includes(k)), `${id}: ${w.name} from ${w.from} not all in needs`);
    assert.deepEqual([...needs].sort(), [...new Set(base.flatMap((w) => w.from))].sort(), `${id} needs what its walls are worked out from`);
    // Nor does its code hold a number but the halves and doubles of a diameter or a pair (and 0, a wall's least).
    assert.deepEqual([...new Set(rule(id).run.toString().match(/(?<![\w.])\d+(\.\d+)?(?![\w.])/g))].sort(), id === "print-walls" ? ["0", "2"] : ["2"]);
  }
  const run = (extra: Design["params"] = {}) => {
    const all = runChecks({ ...d, params: { ...d.params, ...extra } }, bom, rules).checks;
    return { walls: all.find((c) => c.id === "print-walls")!, skins: all.find((c) => c.id === "print-skins")! };
  };
  const PRINTED = ["basetop", "basebot", "headtop", "headbot", "shutter", "diffuser"];
  const { walls, skins } = run();
  // Each printed part is held by both, so none is left for a person but the walls the CAD draws from numbers of its
  // own, which each names, and no built-in wall check stands beside them.
  assert.deepEqual([walls.held, skins.held], [PRINTED, PRINTED]);
  assert.doesNotMatch(walls.detail + skins.detail, /is printed, but|are printed, but/);
  assert.match(walls.detail, /\. Not held here, since the CAD draws them from numbers of its own: the head's insert holes beside its lap groove, .* and the webs round the feet's pockets; a person checks them$/);
  assert.match(skins.detail, /\. Not held here, since the CAD draws them from numbers of its own: the shutter's tail; a person checks them$/);
  assert.equal(runChecks(d, bom, rules).skipped?.some((s) => s.id.startsWith("print-")), false);
  // Both are flags: JLC3DP's figures and its 1.5 mm round fasteners, a wall round an insert counted from the insert's
  // knurl. None is under what the print shop takes.
  assert.equal(walls.status, "flag");
  assert.match(walls.detail, /^The speaker grille's webs 1\.2 mm .* and the floor's web between the shutter's slot and the camera window 1\.17 mm \([^)]*\) are under the 2 mm JLC3DP asks of MJF\/SLS up to 200 mm long; the Pi's insert posts 1\.3 mm \(m25InsertHoleMm, insertMinWallMm, m25InsertOuterMm\) and the screw wells round their counterbores 0\.8 mm \(headScrewWellOuterMm, m3HeadDiameterMm, screwHeadClearanceMm\) are not over the 1\.5 mm JLC3DP asks round fasteners; the base's walls 2\.5 mm \(baseWallMm\), .* are thick enough \(/);
  assert.deepEqual(walls.lines, ["basetop", "basebot", "headtop", "headbot"]);
  assert.equal(skins.status, "flag");
  assert.match(skins.detail, /^The floor over the feet's pockets 1 mm \(baseFloorMm, rubberFootPocketDepthMm\), the floor under the harness groove 1 mm \(baseFloorMm, harnessGrooveDepthMm\), .* and the floor under the Pi's insert holes 1 mm \([^)]*\) are under the 2 mm JLC3DP asks of MJF\/SLS up to 200 mm long; the diffuser's flange 1 mm \(diffuserFlangeMm\) is under the 2 mm JLC3DP asks of FDM up to 100 mm long; the base's top 2\.5 mm \(baseTopMm\), .* are thick enough \(/);
  assert.match(skins.detail, /\. JLC3DP doesn't say whether its table holds for a horizontal skin: ask the print shop before ordering\. Not held here/);
  assert.deepEqual(skins.lines, ["basebot", "headtop", "headbot", "shutter", "diffuser"]);
  // The 2 mm pockets the feet had left 0.5 mm of the 2.5 mm floor over them, under what the print shop takes, so the
  // base plate couldn't be printed and Ponder stopped at its Design gate.
  const deep = run({ rubberFootPocketDepthMm: 2 }).skins;
  assert.deepEqual([deep.status, deep.lines], ["fail", ["basebot", "headtop", "headbot", "shutter", "diffuser"]]);
  assert.match(deep.detail, /^The floor over the feet's pockets 0\.5 mm \(baseFloorMm, rubberFootPocketDepthMm\) is under the 0\.8 mm Craftcloud takes of MJF\/SLS; /);
  // With every wall it holds thick enough, the walls the CAD draws from its own numbers still leave the check a
  // person's, on the parts they are in.
  const passing = (id: string) => rule(id).run({
    p: d.params, bom, PRINT_WALLS, FASTENER_WALL_MM, printProcess,
    printed: (...roles) => bom.lines.filter((l) => l.process === "print" && roles.includes(l.role)),
    walls: () => ({ status: "pass", detail: "All thick enough", held: PRINTED }),
  });
  assert.deepEqual([passing("print-walls").status, passing("print-walls").lines], ["flag", ["basetop", "basebot", "headtop", "headbot"]]);
  assert.deepEqual([passing("print-skins").status, passing("print-skins").lines, passing("print-skins").detail],
    ["flag", ["shutter"], "All thick enough. Not held here, since the CAD draws them from numbers of its own: the shutter's tail; a person checks them"]);
  // The talk button's web is to the slot's straight run where the button sits beside it, not to its end.
  assert.match(run({ talkButtonCenterXMm: -20, talkButtonCenterYMm: 25.3 }).walls.detail, /^The roof's web between the talk button and the light bar 0\.5 mm \([^)]*\) is under the 0\.8 mm Craftcloud/);
  // One it needs that design.json lacks stops it.
  const p = { ...d.params };
  delete p.baseFloorMm;
  const lack = runChecks({ ...d, params: p }, bom, rules).checks.find((c) => c.id === "print-skins")!;
  assert.deepEqual([lack.status, /^Can't run/.test(lack.detail), lack.detail.includes("baseFloorMm")], ["fail", true, true]);
});

// The keypad's other checks: each holds a keypad and names the other parts it holds by their BOM roles, and runs on a
// product with them, whatever its params are called, and on no other.
const KEYPAD_CHECKS = ["key-count", "gpio", "mx-plate", "keys-on-pcb", "controller-zone", "usb-reach", "lid-headroom", "socket-headroom",
  "screw-engagement", "insert-depth", "holes-clear-keys", "feet-clear-heads", "print-skins"];
const KEYS = "bom.json has no keys: no lines with role switch and keycap, and design.json gives no key grid (keyRows with keyCols, or one of them with a switch or keycap)";
const NO_RAIL = "no bought part or board, other than a battery, gives spec.railV, a voltage it puts out for other parts";
/** The keypad's params without these. */
const omit = (...keys: string[]) => Object.fromEntries(Object.entries(keypad.params).filter(([k]) => !keys.includes(k)));
const keypadRun = (params: Design["params"] = keypad.params, lines: Line[] = keypadBom.lines) => runChecks({ ...keypad, params }, { ...keypadBom, lines });
/** The keypad's checks skipped, each with why. */
const lacking = (params: Design["params"], lines: Line[]) =>
  Object.fromEntries((keypadRun(params, lines).skipped ?? []).filter((s) => KEYPAD_CHECKS.includes(s.id)).map((s) => [s.id, s.why]));

test("each of the keypad's checks runs on the keypad, and taking out a part skips the checks that hold it, saying so", () => {
  const all = keypadRun();
  // It has no rail of its own for other parts, so only the rail check is skipped.
  assert.deepEqual(all.skipped, [{ id: "rail-current", title: "Each rail a part puts out gives what its parts draw", missing: [], why: NO_RAIL }]);
  for (const id of KEYPAD_CHECKS) assert.ok(all.checks.some((c) => c.id === id), id);
  const without = (...roles: string[]) => lacking(keypad.params, keypadBom.lines.filter((l) => !roles.includes(l.role)));
  const no = (role: string, ...ids: string[]) => Object.fromEntries(ids.map((id) => [id, `bom.json has no line with role ${role}`]));
  assert.deepEqual(without("pcb"), no("pcb or process pcb (but a plate or case)", "keys-on-pcb", "controller-zone", "usb-reach", "screw-engagement", "holes-clear-keys"));
  assert.deepEqual(without("controller"), no("controller", "gpio", "controller-zone", "usb-reach", "lid-headroom"));
  assert.deepEqual(without("case-top"), { ...no("case-top or plate", "mx-plate"), ...no("case-top", "lid-headroom", "insert-depth", "holes-clear-keys") });
  assert.deepEqual(without("case-bottom"), no("case-bottom", "socket-headroom", "screw-engagement", "feet-clear-heads"));
  assert.deepEqual(without("switch-socket"), no("switch-socket", "socket-headroom"));
  assert.deepEqual(without("fastener"), no("fastener", "screw-engagement", "insert-depth"));
  // design.json still places the board's holes, so they are held clear of the keys and the controller.
  assert.deepEqual(without("fastener-screw"), no("fastener-screw", "screw-engagement", "feet-clear-heads"));
  assert.deepEqual(without("feet"), no("feet", "feet-clear-heads"));
  // The USB port and the skins need one case line or the other; a plate of its own stands for the lid's.
  assert.deepEqual(without("case-top", "case-bottom"), { ...no("case-top or case-bottom", "usb-reach", "print-skins"), ...no("case-top or plate", "mx-plate"),
    ...no("case-top", "lid-headroom", "insert-depth", "holes-clear-keys"), ...no("case-bottom", "socket-headroom", "screw-engagement", "feet-clear-heads") });
  const plate = keypadBom.lines.map((l) => (l.role === "case-top" ? { ...l, role: "plate" } : l));
  assert.ok(!("mx-plate" in lacking(keypad.params, plate)));
  // A board is a line with role pcb or, where none has it, one a PCB fab makes, but a plate or case it makes.
  assert.deepEqual(lacking(keypad.params, keypadBom.lines.map((l) => (l.role === "pcb" ? { ...l, role: "main-board" } : l))), {});
  const fr4 = keypadBom.lines.filter((l) => l.role !== "pcb").map((l) => (l.role === "case-top" ? { ...l, role: "plate", process: "pcb" as const } : l));
  // Beside a line with role pcb, a USB board a PCB fab makes is not the board the key grid sits on.
  const daughter = keypadRun(omit("keyCols", "keyPitchMm", "pcbWidthMm", "pcbEdgeToKeyMm"), [...keypadBom.lines, { ...keypadBom.lines[4], id: "usbd", role: "usb-board" }]);
  assert.match(daughter.checks.find((x) => x.id === "keys-on-pcb")!.detail, /^Can't run: design\.json has keyRows but not keyCols, keyPitchMm, pcbWidthMm, pcbEdgeToKeyMm\./);
  const bare = keypadRun(omit("keyRows", "keyCols", "keyPitchMm", "pcbWidthMm", "pcbEdgeToKeyMm"), [...keypadBom.lines, { ...keypadBom.lines[4], id: "usbd", role: "usb-board" }]);
  assert.match(bare.checks.find((x) => x.id === "keys-on-pcb")!.detail, /^Can't run: the parts it holds are there \(sw, cap and pcb\)/);
  assert.deepEqual(lacking(keypad.params, fr4), { ...no("pcb or process pcb (but a plate or case)", "keys-on-pcb", "controller-zone", "usb-reach", "screw-engagement", "holes-clear-keys"),
    ...no("case-top", "lid-headroom", "insert-depth") });
});

test("a keypad is its switches and keycaps, or its key grid: one that loses its keys fails the key count, and its other checks hold its keys", () => {
  const without = (params: Design["params"], ...roles: string[]) => lacking(params, keypadBom.lines.filter((l) => !roles.includes(l.role)));
  const keyless = Object.fromEntries(KEYPAD_CHECKS.map((id) => [id, KEYS]));
  const unkeyed = Object.fromEntries(KEYPAD_CHECKS.filter((id) => id !== "key-count").map((id) => [id, "bom.json has no line with role switch or keycap"]));
  // Its key grid makes it a keypad, so a BOM that lost its switches and keycaps, or calls them otherwise, fails the key
  // count and the parts list; its other checks hold its keys, and are skipped for want of them.
  for (const lines of [keypadBom.lines.filter((l) => l.role !== "switch" && l.role !== "keycap"),
    keypadBom.lines.map((l) => (l.role === "switch" ? { ...l, role: "key-switch" } : l.role === "keycap" ? { ...l, role: "key-cap" } : l))]) {
    const r = keypadRun(keypad.params, lines);
    assert.deepEqual(Object.fromEntries((r.skipped ?? []).map((x) => [x.id, x.why])), { ...unkeyed, "rail-current": NO_RAIL });
    assert.deepEqual(r.checks.filter((c) => c.id === "key-count").map((c) => `${c.status} ${c.detail}`), ["fail 9 keys; switches 0, keycaps 0, sockets 9"]);
    assert.match(r.checks.find((c) => c.id === "bom-roles")!.detail, /^Missing: switch, keycap \(a keypad's roles/);
  }
  // Its switches and keycaps make one without a key grid; one of them with either side of the grid.
  assert.deepEqual(without(omit("keyRows", "keyCols")), {});
  for (const side of ["keyRows", "keyCols"]) for (const role of ["switch", "keycap"]) assert.deepEqual(without(omit(side), role), {}, `${side} ${role}`);
  // A lamp's switch, a set of keycaps sold on its own, or one side of a grid alone, does not.
  for (const role of ["switch", "keycap"]) assert.deepEqual(without(omit("keyRows", "keyCols"), role), keyless, role);
  for (const side of ["keyRows", "keyCols"]) assert.deepEqual(without(omit(side), "switch", "keycap"), keyless, side);
  // Both sides with no keys bought is a keypad: only its key count runs.
  assert.deepEqual(without(keypad.params, "switch", "keycap"), unkeyed);
});

test("a product with every one of the keypad's params but its key grid runs none of its checks, and the CO2 monitor's feet pull none in", () => {
  // The CO2 monitor as its blind run wrote it, with its lid at its back, its screws, inserts and feet (2026-10-19).
  const monitor = [...drawn(co2mA), line("lid", "case-back", { material: "PETG", bboxMm: "60 x 40 x 4" }, { process: "print" }),
    line("ins", "fastener", { thread: "M3" }, { qtyPerUnit: 4 }), line("scr3", "fastener-screw", { thread: "M3" }, { qtyPerUnit: 4 }), line("feet", "feet", { heightMm: 4 }, { qtyPerUnit: 4 })];
  const roles = "controller,co2-sensor,display";
  const own = run({ usbBudgetMa: 500, requiredRoles: roles, footHeightMm: 4, minClearanceMm: 0.3, minThreadEngagementMm: 3, usbOvermoldWidthMm: 11 }, monitor);
  assert.deepEqual([own.all.failed, own.all.checks.map((c) => c.id)], [0, ["bom-roles", "usb-power", "supply-voltage", "print-walls", "standards"]]);
  // Its sensor runs from 3.3 or 5 V, as its run wrote it, which a USB port's 5.5 V top goes past: a person's call.
  assert.deepEqual([own("supply-voltage")!.status, own("supply-voltage")!.detail], ["flag", "co2 runs from 3.3 or 5 V (spec.supplyV \"3.3 or 5\"), and the nearest rail, the USB port's 4.75-5.5 V (design.json's usbBudgetMa), goes up to 5.5 V, 4.76% over 5.25 V, 5% over its 5 V: check its datasheet's absolute maximum, or put a regulator in front of it that gives what it runs from. pico, oled, led and qtcable give no spec.supplyV, so the voltage they run from isn't checked"]);
  assert.equal(own.all.skipped!.find((s) => s.id === "feet-clear-heads")!.why, KEYS);
  // Skipped for want of a part, a check lists no params, whichever the design has.
  assert.deepEqual(own.all.skipped!.find((s) => s.id === "mx-plate"), { id: "mx-plate", title: "Plate matches the MX switch standard", missing: [], why: KEYS });
  // Nor with a board and a tray and lid, as a sensor box screwed shut on feet would have: none of it is a keypad.
  const box = [...monitor.filter((l) => l.id !== "lid"), line("board", "pcb", { layers: 2 }, { process: "pcb" }),
    line("top", "case-top", { material: "PETG", bboxMm: "60 x 40 x 4" }, { process: "print" }), line("bot", "case-bottom", { material: "PETG", bboxMm: "60 x 40 x 20" }, { process: "print" })];
  for (const lines of [monitor, box]) {
    const every = run({ ...omit("keyRows", "keyCols"), requiredRoles: roles }, lines);
    for (const id of KEYPAD_CHECKS) assert.ok(!every(id), id);
    assert.deepEqual(Object.fromEntries(every.all.skipped!.map((s) => [s.id, s.why])), { ...Object.fromEntries(KEYPAD_CHECKS.map((id) => [id, KEYS])), "rail-current": NO_RAIL });
    assert.equal(every.all.failed, 0);
  }
  // A key grid says the product has keys: its key checks run, and the count fails with none bought.
  // Its other checks hold its keys as well, so a grid of buttons that aren't MX keys runs no plate, lid or board check.
  const grid = run({ ...keypad.params, requiredRoles: roles }, monitor);
  assert.equal(`${grid("key-count")!.status} ${grid("key-count")!.detail}`, "fail 9 keys; switches 0, keycaps 0, sockets 0");
  for (const id of KEYPAD_CHECKS.filter((x) => x !== "key-count")) assert.equal(grid.all.skipped!.find((x) => x.id === id)!.why, "bom.json has no line with role switch or keycap", id);
});

test("a keypad check runs where its parts are, so a param left out fails, naming it, where before the check didn't run or read it as NaN", () => {
  // A keypad that gives none of its feet's params: the check runs, as its keys, tray, feet and screws are there.
  const feet = keypadRun(omit("footHeightMm", "screwHeadHeightMm", "counterboreDepthMm")).checks.find((c) => c.id === "feet-clear-heads")!;
  assert.deepEqual([feet.status, feet.detail], ["fail", `Can't run: the parts it holds are there (sw, cap, bot, feet and scr), but design.json has none of its params: footHeightMm, screwHeadHeightMm, counterboreDepthMm. Add them, or if the check doesn't fit this product, drop it in rules.ts with { id: "feet-clear-heads", off: true }`]);
  // Dropping any one of the keypad's params changes nothing in a check that doesn't read it, and fails one that does,
  // naming it, but where the check reads it as optional (a clearance of none, a board with no far edge).
  const base = keypadRun().checks;
  const optional: Record<string, string[]> = { "holes-clear-keys": ["minClearanceMm"], "feet-clear-heads": ["minClearanceMm"], "keys-on-pcb": ["pcbHeightMm"] };
  for (const k of Object.keys(keypad.params)) {
    const now = keypadRun(omit(k)).checks;
    for (const c of now) assert.doesNotMatch(c.detail, /NaN|undefined/, `${k}: ${c.id}`);
    for (const id of KEYPAD_CHECKS.filter((x) => x !== "print-skins")) {
      const was = base.find((c) => c.id === id)!, is = now.find((c) => c.id === id)!;
      if (is.status === was.status && is.detail === was.detail) continue;
      if (optional[id]?.includes(k)) continue;
      assert.equal(is.status, "fail", `${k}: ${id}`);
      assert.match(is.detail, new RegExp(`^Can't run: .*(but not|has no) ${k}(\\.|:)`), `${k}: ${id}`);
    }
  }
  // A port set deeper than usbMaxRecessMm, as the keypad's is, reads the opening's and the overmold's sizes: one left
  // out fails, naming it.
  const deep = (drop: string[]) => {
    const p: Design["params"] = { ...keypad.params, usbMaxRecessMm: 0 };
    for (const k of drop) delete p[k];
    const c = keypadRun(p).checks.find((x) => x.id === "usb-reach")!;
    return `${c.status} ${c.detail}`;
  };
  assert.equal(deep([]), "pass Port 2.9 mm behind the outer wall, so the plug's overmold must enter the opening: opening 12 x 8.5 mm vs overmold 11 x 8 mm");
  assert.equal(deep(["usbOpeningWidthMm", "usbOvermoldHeightMm"]), `fail Can't run: the port is 2.9 mm behind the outer wall, more than usbMaxRecessMm, so the plug's overmold must enter the opening, but design.json has no usbOpeningWidthMm and usbOvermoldHeightMm. Add them, or if the check doesn't fit this product, drop it in rules.ts with { id: "usb-reach", off: true }`);
  assert.match(deep(["usbOvermoldWidthMm"]), /but design\.json has no usbOvermoldWidthMm\. Add it, or if/);
  // The printed lid's plate and skin over the controller are read wherever it is printed.
  const lid = keypadRun(omit("plateThicknessMm")).checks.find((x) => x.id === "print-skins")!;
  assert.deepEqual([lid.status, lid.detail, lid.lines], ["fail", `Can't run: top is a printed lid, whose plate and skin over the controller are held here, but design.json has no plateThicknessMm. Add it, or if the check doesn't fit this product, drop it in rules.ts with { id: "print-skins", off: true }`, ["top"]]);
});

test("the board's screw holes are where screws are or design.json places them, whatever the screws are called", () => {
  const zone = (params: Design["params"], lines = keypadBom.lines) => { const c = keypadRun(params, lines).checks.find((x) => x.id === "controller-zone")!; return `${c.status} ${c.detail}`; };
  // Screws say the board may have holes: the controller can't be placed against them without their params.
  assert.equal(zone(omit("holeKeepoutMm")), `fail Can't run: scr has role fastener-screw, so the board may have screw holes, which the controller keeps clear of, but design.json has no holeKeepoutMm. Add it, or if the board has no holes, drop the check in rules.ts with { id: "controller-zone", off: true } and hold the controller clear of the keys with a rule of its own`);
  assert.match(zone(omit("holeInsetMm", "holeKeepoutMm")), /^fail Can't run: scr has role fastener-screw, so the board may have screw holes, .* but design\.json has no holeInsetMm and holeKeepoutMm\. Add them, or if the board has no holes/);
  // design.json's holes are held with the screws called otherwise, or gone (pcb.mjs drills them from holeInsetMm).
  const over = { ...keypad.params, controllerCenterXMm: -2, controllerCenterYMm: 33 };
  const renamed = keypadBom.lines.map((l) => (l.role === "fastener-screw" ? { ...l, role: "screw" } : l));
  const screwless = keypadBom.lines.filter((l) => l.role !== "fastener-screw");
  for (const lines of [keypadBom.lines, renamed, screwless]) {
    assert.match(zone(over, lines), /^fail Controller .*, holes too close \(keep-out 4 mm\)$/);
    assert.ok(keypadRun(keypad.params, lines).checks.some((x) => x.id === "holes-clear-keys"));
  }
  const inset = { ...keypad.params, holeInsetMm: 3.5 };
  delete inset.holeKeepoutMm;
  assert.equal(zone(inset, screwless), `fail Can't run: design.json gives holeInsetMm, so the board has screw holes, which the controller keeps clear of, but not holeKeepoutMm. Add it, or if the check doesn't fit this product, drop it in rules.ts with { id: "controller-zone", off: true }`);
  // With neither, the board has none: the controller is held clear of the keys alone, and the bosses aren't held.
  const holeless = keypadRun(omit("holeInsetMm", "holeKeepoutMm"), screwless);
  assert.match(zone(omit("holeInsetMm", "holeKeepoutMm"), screwless), /^pass Controller y .*, no screw holes \(no line with role fastener-screw, and design\.json has no holeInsetMm or holeKeepoutMm\)$/);
  assert.equal(holeless.skipped!.find((x) => x.id === "holes-clear-keys")!.why, "the board has no screw holes: bom.json has no line with role fastener-screw, and design.json has no holeInsetMm or holeKeepoutMm");
});

test("a keypad whose lid snaps on, with no screws or inserts, isn't asked for their walls and skins; one with a plate of its own still has its tray floor held", () => {
  // The keypad without its screws and inserts, or any param of theirs, but its lid's depth and its standoffs.
  const gone = ["holeInsetMm", "holeKeepoutMm", "screwLengthMm", "screwHeadHeightMm", "insertLengthMm", "insertOuterMm",
    "minSkinOverInsertMm", "minThreadEngagementMm", "counterboreDepthMm", "counterboreMm", "screwClearanceMm"];
  const fixings = (l: Line) => l.role === "fastener" || l.role === "fastener-screw";
  const snap = keypadRun(omit(...gone), keypadBom.lines.filter((l) => !fixings(l)));
  for (const id of ["print-skins", "print-walls", "controller-zone"]) assert.notEqual(snap.checks.find((x) => x.id === id)!.status, "fail", id);
  assert.doesNotMatch(snap.checks.find((x) => x.id === "print-skins")!.detail, /inserts/);
  assert.doesNotMatch(snap.checks.find((x) => x.id === "print-walls")!.detail, /standoff|boss/);
  // A screw's clearance hole through the standoffs says they have one, so their walls are held.
  const cleared = keypadRun(omit(...gone.filter((k) => k !== "screwClearanceMm")), keypadBom.lines.filter((l) => !fixings(l)));
  assert.match(cleared.checks.find((x) => x.id === "print-walls")!.detail, /^Standoff walls 1\.8 mm \(standoffOuterMm, screwClearanceMm\)/);
  // Its screws and inserts called otherwise, the params that only they have hold their walls and skin.
  const renamed = keypadRun(keypad.params, keypadBom.lines.map((l) => (fixings(l) ? { ...l, role: "hardware" } : l)));
  assert.match(renamed.checks.find((x) => x.id === "print-skins")!.detail, /the skin over the inserts 1 mm/);
  assert.match(renamed.checks.find((x) => x.id === "print-walls")!.detail, /^Standoff walls 1\.8 mm .*boss walls/i);
  // A plate in place of the lid: the plate's skins aren't the lid's, but the printed tray's floor is still held.
  const plate = keypadBom.lines.map((l) => (l.role === "case-top" ? { ...l, role: "plate" } : l));
  const thin = keypadRun({ ...keypad.params, trayFloorMm: 0.4 }, plate).checks.find((x) => x.id === "print-skins")!;
  assert.deepEqual([thin.status, thin.lines], ["fail", ["bot"]]);
  assert.match(thin.detail, /^The tray floor 0\.4 mm \(trayFloorMm\) is under the 1 mm/);

});
