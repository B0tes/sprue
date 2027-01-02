// The engineer checks. Each check reads design params and BOM lines and either passes, fails (the thing won't work
// or won't fit) or flags (needs a human decision), and has a scope: a part on its own, which Design's gate holds, or
// the parts together, which Inspect's holds.
// A check that names the parts it holds by their BOM roles (`holds`: the keypad's, each a keypad, its keys and its
// board, controller, case, screws or feet) runs only on a product that has them, and is skipped on any other whatever
// its params are called, so no param that shares a keypad name pulls one in but design.json's key grid, which makes a
// keypad (its key count then runs, though the BOM lost its keys); where it runs, a param it needs that the design lacks
// fails it. One that names none is skipped where the design has none of its params. Either is listed in checks.json
// `skipped`, and so is one whose own reading of the BOM says it doesn't apply (the power and standards checks on a
// product nothing says is powered, the voltage check on one whose parts give no voltage or a battery alone powers), so
// the same list grows across products on the reference ladder; one with some of its params but not all fails, since
// that is most often a param left out, and a check that quietly doesn't run is how a fault gets through. A product can
// add its own rules in products/<slug>/rules.ts (export const rules: Rule[]), which run after these; a rule there with
// the id of one of these replaces it, and { id, off: true } drops it.

import type { Bom, BomLine, Check, Checks, CheckScope, Design, SkippedCheck } from "../types.ts";

/** What a rule reads: design.json's params, the BOM, and for a rules.ts rule the wall checks' own helpers (`walls`, the
 * hold `print-walls` and `print-skins` make, `printed`, the printed lines with one of these roles, and the tables they
 * read), so a product's rule holds its printed walls as the built-ins do. */
export type Ctx = {
  p: Record<string, number | string>; bom: Bom;
  walls: (list: Wall[], opts?: WallOpts) => Omit<Check, "id" | "title">;
  printed: (...roles: string[]) => BomLine[];
  PRINT_WALLS: typeof PRINT_WALLS; FASTENER_WALL_MM: number; printProcess: (line: BomLine) => string | undefined;
};
/** `scope`: "part" for a check of one part on its own (Design's gate), "assembly" for the parts together (Inspect's);
 * a rule with none is read as part. */
export type Rule = {
  id: string; title: string; needs: string[]; scope?: CheckScope; run: (c: Ctx) => Omit<Check, "id" | "title" | "scope">;
  /** Why the rule doesn't apply to this product, read from bom.json (nothing in it draws power, say), or nothing: a rule
   * skipped so is listed in checks.json `skipped` with this reason, never read as a pass. */
  skip?: (c: Ctx) => string | undefined;
  /** The parts it holds, each by its BOM role or a list of roles any one of which will do (and for a built-in, a
   * keypad): it runs only on a product that has each, and is skipped on any other, saying the first it has none of,
   * whatever params design.json has; where it runs, any of its needs design.json lacks fails it ("Can't run"). A rule
   * that names none is skipped where design.json has none of its needs. */
  holds?: Part[];
};

const n = (c: Ctx, k: string) => Number(c.p[k]);
const qty = (c: Ctx, role: string) =>
  c.bom.lines.filter((l) => l.role === role).reduce((s, l) => s + l.qtyPerUnit, 0);
const ok = (cond: boolean, detail: string): Omit<Check, "id" | "title"> => ({
  status: cond ? "pass" : "fail",
  detail,
});

/** What print shops ask of a printed wall, by process, read 2026-10-18. `min` is the least the shop that prices the
 * print takes: Craftcloud's material guide gives one figure a material with no condition on size or on which wall
 * ("Min. wall thickness: 1 mm" for PETG, PLA, ABS, ASA and FDM TPU, 0.8 mm for HP MJF PA12 and PA11 and SLS PA12;
 * craftcloud3d.com/en/material-guide/petg, /pla, /abs, /asa, /fdm-tpu, /hp-mjf-nylon-pa12; PC, HIPS and PCTG are held
 * to FDM's figure unread). JLC3DP prints MJF PA12 too, and its blog lets a wall be at most 0.2 mm under its 1.0 mm,
 * which is the same 0.8 mm. `bySize` is JLC3DP's guideline (jlc3dp.com/help/article/3D-Printing-Design-Guideline),
 * keyed to the part's size: the column is the smallest its longest side fits in (the page says neither what size
 * means nor whether a horizontal skin counts as a wall), and past its last column it asks only for thicker walls, so a
 * wall under it, or any wall on a larger part, is a person's call. JLC3DP prints no PETG, and its own FDM pages give
 * 1.2 mm (What is FDM, its wall-thickness blog) to more than 1.6 mm (jlc3dp.com/help/article/pla-plastic), none keyed
 * to size, so it is a reference, not the shop's limit. */
export const PRINT_WALLS: Record<string, { min: number; minFrom: string; bySize: [number, number][] }> = {
  FDM: { min: 1.0, minFrom: "Craftcloud", bySize: [[50, 1.6], [100, 2.0], [200, 2.5]] },
  "MJF/SLS": { min: 0.8, minFrom: "Craftcloud", bySize: [[5, 1.0], [10, 1.2], [50, 1.5], [100, 2.0], [200, 2.0]] },
};
/** JLC3DP: "The recommended minimum wall thickness for structures such as protrusion, positioning, snaps and fasteners
 * is more than 1.5mm", whatever the process or size. */
export const FASTENER_WALL_MM = 1.5;
/** The words of plastics, as makers and shops write them: a word on its own, or run into a maker's prefix ("ePLA",
 * "rPLA", "HTPLA") or a grade ("TPU95", "PA12CF"), never inside another word ("Versatile Plastic" is not PLA). */
const plastics = (...words: string[]) => new RegExp(`(?<![A-Z0-9])(?:E|R|HT|ECO)?(?:${words.join("|")})(?![A-Z])`, "i");
/** The print processes a spec.process can name, each by the names it goes by (spec.process is one of them, or names
 * of the same process as in "Fused deposition modeling (FDM)" or "SLS/MJF", and nothing else: what else there is to
 * say of the print goes in the line's notes), and the words of the materials it prints, one of which its line's
 * spec.material must name ("Prusament PETG", "Glass-filled PA12", "Versatile Plastic", "Grey resin"): an alloy, a
 * ceramic or sand names none. No metal process has a row yet; one added without materials takes any, and one whose
 * prints are debound, sintered or fired (a metal or a ceramic) is marked "fired", so a binder is its own. */
export const PROCESSES: [string, string[], RegExp?, "fired"?][] = [
  ["FDM", ["FDM", "FFF", "FLM", "FUSED DEPOSITION", "FUSED DEPOSITION MODELING", "FUSED DEPOSITION MODELLING", "FUSED FILAMENT FABRICATION",
    "FUSED LAYER MODELING", "FUSED LAYER MODELLING", "FUSED LAYER MANUFACTURING"],
    plastics("PETG", "PET", "PCTG", "PLA", "ABSPLUS", "ABS", "ASA", "TPU", "TPE", "CPE", "COPE", "CO[- ]?POLYESTER", "NGEN", "COLORFABB[ _]?(?:XT|HT)", "HDGLASS",
      "APOLLOX", "HIPS", "PC", "PPS", "PP", "PVB", "PEEK", "PEI", "PEKK", "ULTEM", "PAHT", "P?PA\\d*", "COPA", "NYLON[XG]?", "POL[YI]AM+ID[EA]?",
      "POL[YI]CARBONAT[EO]?", "POL[YI]PROP[YI]LEN[EO]?", "ONYX", "ANTERO", "POLYSMOOTH")],
  ["MJF/SLS", ["MJF", "HP MJF", "MULTI JET FUSION", "MULTIJET FUSION", "HP MULTI JET FUSION", "HP MULTIJET FUSION", "SLS", "SELECTIVE LASER SINTERING", "LASER SINTERING"],
    plastics("PAHT", "P?PA\\d*", "NYLON", "POL[YI]AM+ID[EA]?", "TPU", "TPE", "TPA", "PP", "POL[YI]PROP[YI]LEN[EO]?", "PEBA", "PEEK",
      "VERSATILE PLASTIC", "STRONG (?:&|AND) FLEXIBLE", "DURAFORM", "ALUMIDE", "CARBONMIDE", "PRIMEPART", "WINDFORM")],
  ["SLA", ["SLA", "MSLA", "DLP", "LCD", "STEREOLITHOGRAPHY", "RESIN"], /RESIN|PHOTOPOLYMER|\w[- ]LIKE\b/i],
];
/** Words, in the spec.material of a line whose process isn't marked "fired", that make the part not a plastic used as
 * printed: a metal or ceramic held in a plastic binder that is burnt out ("Copper Filamet (PLA binder)", "PLA-bound
 * bronze"), or a part debound and fired after printing. No plastic row's least wall holds one. An oven is one for a
 * filament or a powder, not for a resin (which is cured in a UV oven); sintering is SLS's own, and after FFF it is one
 * of these; a resin of ceramic, metal or sand is fired. */
const FIRED = /\b(BINDERS?|BINDING|BINDEMITTEL|LIANT|LEGANTE|LIGANTE|AGLUTINANTE|FILAMET|BOUND|DEBOUND|DE ?BIND\w*|ENTBINDER\w*|DELIANT\w*|KILN\w*|FURNACE|FIRED|FIRING|BURN ?OUT|BURNT OUT|GEBRANNT|CUIT|CUISSON|COCID\w*|COCCION)\b/;
const OVEN = /\w*OFEN\b|\b(FORNO|AU FOUR|HORNO)\b/;
const SINTERED = /SINTER\w*|\bFRITT\w*/;
const FIRED_RESIN = /\b(CERAMIC\w*|KERAMIK\w*|PORCEL\w*|ZIRCONI\w*|ALUMINA|SILICA|SAND|METAL\w*|STEEL|STAINLESS|\d{3}L|COPPER|BRONZE|TITANIUM)\b/;
const fired = (k: string, text: string) =>
  [FIRED, ...(k === "SLA" ? [FIRED_RESIN] : [OVEN]), ...(k === "FDM" ? [SINTERED] : [])].map((re) => re.exec(text)?.[0]).find(Boolean);
/** The same in the line's notes, which also name the hardware in the part ("metal heat-set inserts", "binding screws",
 * "a sintered bronze bushing"): only words for the part itself being debound or fired after printing. */
const FIRED_NOTES = /\b(DEBOUND|DE ?BIND\w*|ENTBINDER\w*|DELIANT\w*|KILN\w*|FURNACE|FIRED|FIRING|BURN ?OUT|BURNT OUT|GEBRANNT|CUISSON|COCCION)\b|\bSINTER\w* (AFTER|IN)\b|\b(THEN|AND) SINTER\w*/;
/** A spec field as its words: accents off, upper case, hyphens and runs of spaces as one space. */
const words = (v: unknown) => String(v ?? "").normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();
/** The row whose name, or whose names, a spec.process is. */
const named = (process: unknown) => {
  const parts = words(process).split(/\s*[/()]\s*/).filter(Boolean);
  return PROCESSES.find(([, names]) => parts.length > 0 && parts.every((n) => names.includes(n)));
};

/** How a printed line is made, or why that can't be told: its spec.process is not a process's name, or names a
 * process its spec.material names no material of, or a plastic one its material or notes say is a metal or ceramic in
 * a binder or fired after printing; or, with no spec.process, its material is printed more than one way (a nylon with
 * anything after its grade but the word nylon, such as PA12-CF, PA12+CF15 or PA12 CCF, is FDM at one shop, SLS at
 * another and continuous fibre at a third) or isn't a plastic Sprue knows. */
function readProcess(l: BomLine): { process?: string; why?: string } {
  const m = String(l.spec.material ?? "").trim(), said = JSON.stringify(l.spec.process);
  const add = 'add its process, with its names and its shop\'s page, to PROCESSES (marked "fired" if its prints are debound, sintered or fired) and PRINT_WALLS in pipeline/stages/check.ts, and write one of those names in spec.process';
  let k: string, prints: RegExp | undefined, kind: string | undefined;
  if (!String(l.spec.process ?? "").trim()) {
    const p = byMaterial(m);
    if (!p) return { why: `can't tell how ${l.id} is printed: give its spec.process (FDM, FFF, MJF, SLS or SLA)` };
    [k, , prints, kind] = PROCESSES.find(([key]) => key === p)!;
  } else {
    const row = named(l.spec.process);
    if (!row) return { why: `${l.id}'s spec.process ${said} is not the name of a process Sprue reads: if it is FDM, MJF, SLS or SLA, write just the name there (as in FDM, FFF, MJF, SLS, SLA or "Fused deposition modeling (FDM)") and the rest in the line's notes; if it is a print in metal, ceramic or sand, one fired, sintered or debound after printing, or another process, ${add}` };
    [k, , prints, kind] = row;
    const was = `${l.id}'s spec.process ${said} is ${k}`;
    if (!m) return { why: `${was}, but the line has no spec.material: give it` };
    if (prints && !prints.test(m)) return {
      why: `${was}, but its spec.material ${JSON.stringify(m)} names no material Sprue knows ${k} prints: if it is one, write its plastic there (as in "PETG", "Onyx (nylon)" or "Grey resin"); if it is a plastic Sprue doesn't list, add it, with its shop's page for its least wall, to ${k}'s materials in PROCESSES in pipeline/stages/check.ts; if it is a metal, ceramic or sand, ${add}`,
    };
  }
  if (kind !== "fired") for (const [field, text] of [["spec.material", m], ["notes", l.notes]] as const) {
    const w = field === "notes" ? FIRED_NOTES.exec(words(text))?.[0] : fired(k, words(text));
    if (w) return { why: `${l.id}'s ${field} ${JSON.stringify(text)} reads as a metal, ceramic or sand held in a plastic binder, or a part debound, sintered or fired after printing (it says "${w}"), which no ${k} least wall holds: if it is a plastic part used as printed, leave that word out; if not, ${add}` };
  }
  return { process: k };
}
export const printProcess = (line: BomLine): string | undefined => readProcess(line).process;

/** What a material with no spec.process is printed by, when only one process prints it. */
function byMaterial(m: string): string | undefined {
  // Resin before the FDM plastics, whose names the resins borrow ("ABS-like resin", "PC-Like Clear", "Tough 2000
  // (ABS-like)"). A filament can be like something too ("PLA (wood-like)", "TPU (rubber-like)"): a plastic-like word
  // is a resin's when the name starts with it, or when nothing else in the name is a plastic or a filament.
  const like = /(ABS|PC|PP|PE|PA|nylon|PETG?|TPU|rubber)[- ]like\b/gi;
  const rest = /\b(r?PETG|PCTG|PLA|ABS|ASA|TPU|TPE|CPE|HIPS|PC|PP|P?PA ?\d*|nylon|filament)\b/i;
  if (/resin/i.test(m) || /^(ABS|PC|PP|PE|PA|nylon|PETG?|TPU|rubber)[- ]like\b/i.test(m) || (like.test(m) && !rest.test(m.replace(like, "")))) return "SLA";
  if (/^PA ?1[12](\s+nylon)?$/i.test(m)) return "MJF/SLS";
  if (/^P?PA ?\d/i.test(m)) return undefined;
  if (/^(r?PETG|PCTG|PLA|ABS|ASA|TPU|HIPS|PC)\b/i.test(m)) return "FDM";
  return undefined;
}

/** A param as a number, or NaN when it isn't one ("0.8 mm", "", "unpublished"). */
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN);
/** x to 2 decimals, or to as many more as it takes not to read as one of these limits when it isn't on it. */
const fmt = (x: number, ...limits: number[]) => {
  for (let d = 2; d <= 10; d++) {
    const r = Number(x.toFixed(d));
    if (!limits.some((l) => Math.abs(x - l) > 1e-9 && r === Number(l.toFixed(d)))) return r.toString();
  }
  return x.toString();
};
const list = (xs: string[], and = "and") => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${and} ${xs[xs.length - 1]}`);

/** A part's size, from the `spec.bboxMm` its BOM line copies from what `sprue cad` prints for it ("66.8 x 99.8 x 6.6",
 * or [66.8, 99.8, 6.6]), in mm along x, y and z; or nothing when that isn't three sides over 0. */
export function readBox(v: unknown): [number, number, number] | undefined {
  const sides = Array.isArray(v) ? v.map(num) : typeof v === "string" ? v.replace(/mm/gi, "").split(/[x\u00d7*]/i).map(num) : [];
  return sides.length === 3 && sides.every((x) => Number.isFinite(x) && x > 0) ? (sides as [number, number, number]) : undefined;
}
const SIZE_LIKE = '"66.8 x 99.8 x 6.6"';

/** A printed wall, skin or wall round a fastener, held to the print processes of the parts it is in: under the shop's
 * least wall fails; not over 1.5 mm round a fastener, under JLC3DP's figure for the size of the parts it is in (the
 * longest side of each, from its `spec.bboxMm`), or on a part past JLC3DP's table is flagged. `from`: the params it is
 * worked out from, so the problem names what to change; `optional`: left out when the design has none of them (it
 * fails with some but not all); `many`: the name is plural ("case walls"). */
export type Wall = { name: string; from: string[]; mm: number; parts: BomLine[]; fastener?: boolean; optional?: boolean; many?: boolean };
/** `skins`: the walls are skins (JLC3DP doesn't say whether its table holds for one). `of`: the lines the check answers
 * for (every line, unless it says), each printed one that no wall held here is in named for a person; `none`: what
 * it says when none of them is printed; `id`: the built-in check the walls are held for, which a rule of rules.ts
 * with its id replaces. */
export type WallOpts = { skins?: boolean; of?: BomLine[]; none?: string; id?: string };
function printWalls(c: Pick<Ctx, "p" | "bom">, all: Wall[], { skins = false, of, none, id }: WallOpts = {}): Omit<Check, "id" | "title"> {
  const ids = (ls: BomLine[]) => [...new Set(ls.map((l) => l.id))];
  // A wall with some of its params fails only where it holds a part: a product that names a param as the keypad does
  // (insertOuterMm, say) without its pair and without the keypad's lid and tray isn't pulled into the keypad's walls.
  const partial = all.filter((x) => x.optional && x.parts.length && x.from.some((k) => k in c.p) && !x.from.every((k) => k in c.p));
  if (partial.length) return {
    status: "fail",
    detail: partial.map((x) => `Can't hold ${x.name}: design.json has ${list(x.from.filter((k) => k in c.p))} but not ${list(x.from.filter((k) => !(k in c.p)))}`).join("; "),
    lines: ids(partial.flatMap((x) => x.parts)),
  };
  const walls = all.filter((x) => !x.optional || x.from.every((k) => k in c.p));
  const held = walls.filter((x) => x.parts.length);
  // Every printed line the check answers for is held here or named: one no wall here is in is a person's to check,
  // not a part that passes. Each is named with the params that would hold it here, if any would.
  const kind = skins ? "skin" : "wall";
  const unheld = (of ?? c.bom.lines).filter((l) => l.process === "print" && !held.some((x) => x.parts.some((q) => q.id === l.id)));
  const lackOf = (l: BomLine) => [...new Set(all.filter((x) => !walls.includes(x) && x.parts.some((q) => q.id === l.id)).flatMap((x) => x.from))];
  const byLack = new Map<string, BomLine[]>();
  for (const l of unheld) { const k = lackOf(l).join(" "); byLack.set(k, [...(byLack.get(k) ?? []), l]); }
  const rest = unheld.length
    ? `${[...byLack].map(([k, ls]) => {
      const lack = k ? k.split(" ") : [], one = ls.length === 1;
      return `${list(ls.map((l) => `${l.id} (role ${l.role})`))} ${one ? "is" : "are"} printed, but ${lack.length ? `design.json has no ${list(lack, "or")}, so ` : ""}no ${kind} of ${one ? "it" : "them"} is held here`;
    }).join("; ")}: a person checks ${unheld.length === 1 ? "its" : "their"} ${kind}s, or ${id ? `a rule with the id ${id} in the product's rules.ts holds them with walls()` : "this rule holds them too"}`
    : "";
  const nothing = none ?? (!of ? "No line is printed" : of.length ? `${list(ids(of))} ${ids(of).length > 1 ? "aren't" : "isn't"} printed` : "No line is given to hold");
  if (!held.length) return unheld.length ? { status: "flag", detail: cap(rest), lines: ids(unheld) } : ok(true, nothing);
  const nan = [...new Set(held.flatMap((x) => x.from))].filter((k) => !Number.isFinite(num(c.p[k])));
  if (nan.length) return {
    status: "fail",
    detail: `${nan.map((k) => `${k} is ${JSON.stringify(c.p[k])}`).join(", ")}, not ${nan.length > 1 ? "numbers" : "a number"} of mm`,
    lines: ids(held.filter((x) => x.from.some((k) => nan.includes(k))).flatMap((x) => x.parts)),
  };
  // A wall a rules.ts rule works out to no number would pass every limit below.
  const odd = held.filter((x) => !Number.isFinite(x.mm));
  if (odd.length) return { status: "fail", detail: odd.map((x) => `${cap(x.name)} work${x.many ? "" : "s"} out to ${x.mm} mm from ${list(x.from)}, not a number`).join("; "), lines: ids(odd.flatMap((x) => x.parts)) };
  // In the BOM's order, whichever wall names them first.
  const at = (l: BomLine) => { const i = c.bom.lines.findIndex((q) => q.id === l.id); return i < 0 ? Infinity : i; };
  const lines = [...new Map(held.flatMap((x) => x.parts).map((l) => [l.id, l])).values()].sort((a, b) => at(a) - at(b));
  const unknown = [...new Set(lines.map((l) => {
    const { process: p, why } = readProcess(l);
    if (p === undefined) return why!;
    return PRINT_WALLS[p] ? "" : `Sprue has no print shop's least wall for ${p} yet: add one, with its page, to PRINT_WALLS in pipeline/stages/check.ts`;
  }).filter(Boolean))];
  if (unknown.length) return { status: "fail", detail: cap(unknown.join("; ")), lines: ids(lines.filter((l) => !PRINT_WALLS[readProcess(l).process ?? ""])) };
  // JLC3DP's figures go by a part's size, so each part's is read from its line: what sprue cad measured, which the
  // score holds to the part's mesh.
  const unsized = lines.filter((l) => !readBox(l.spec.bboxMm)).map((l) => l.spec.bboxMm === undefined || l.spec.bboxMm === ""
    ? `${l.id} has no spec.bboxMm: copy the size sprue cad prints for it there (as in ${SIZE_LIKE}), since JLC3DP's figures for a wall go by the part's size`
    : `${l.id}'s spec.bboxMm ${JSON.stringify(l.spec.bboxMm)} is not a size in mm (as in ${SIZE_LIKE}, which sprue cad prints for it)`);
  if (unsized.length) return { status: "fail", detail: cap(unsized.join("; ")), lines: ids(lines.filter((l) => !readBox(l.spec.bboxMm))) };
  const how = (l: BomLine) => printProcess(l)!;
  const long = (l: BomLine) => Math.max(...readBox(l.spec.bboxMm)!);
  // Each wall's limits: the strictest of its parts', each by its own process, and JLC3DP's for the longest of them.
  // Walls under the same limit are said together, failures first and those thick enough last.
  const groups = new Map<string, { x: Wall; shown: string }[]>(), rank = new Map<string, number>(), concerns: BomLine[] = [];
  let worst: Check["status"] = "pass";
  for (const x of held) {
    // Named by the processes whose limit it is.
    const procs = [...new Set(x.parts.map(how))], longest = Math.max(...x.parts.map(long));
    const min = Math.max(...procs.map((p) => PRINT_WALLS[p].min)), least = procs.filter((p) => PRINT_WALLS[p].min === min);
    const ends = procs.map((p) => PRINT_WALLS[p].bySize[PRINT_WALLS[p].bySize.length - 1]);
    const past = procs.filter((_, i) => longest > ends[i][0] + 1e-9);
    const cols = procs.map((p, i) => PRINT_WALLS[p].bySize.find(([s]) => longest <= s + 1e-9) ?? ends[i]);
    const col = cols.reduce((a, b) => (b[1] > a[1] ? b : a)), asks = procs.filter((_, i) => cols[i][1] === col[1]);
    let key: string;
    if (x.mm < min - 1e-9) { key = `under the ${fmt(min)} mm ${PRINT_WALLS[least[0]].minFrom} takes of ${least.join(" and ")}`; worst = "fail"; }
    else {
      if (x.fastener && x.mm <= FASTENER_WALL_MM + 1e-9) key = `not over the ${fmt(FASTENER_WALL_MM)} mm JLC3DP asks round fasteners`;
      else if (past.length) {
        const end = ends.filter((_, i) => past.includes(procs[i])).reduce((a, b) => (b[1] > a[1] ? b : a));
        const its = past.filter((p) => ends[procs.indexOf(p)][1] === end[1]);
        key = `on a part longer than JLC3DP's ${its.join(" and ")} table goes (${fmt(end[1])} mm up to ${end[0]} mm, and thicker past that, it says)`;
      } else if (x.mm < col[1] - 1e-9) key = `under the ${fmt(col[1])} mm JLC3DP asks of ${asks.join(" and ")} up to ${col[0]} mm long`;
      else key = "thick enough";
      if (key !== "thick enough" && worst === "pass") worst = "flag";
    }
    rank.set(key, key === "thick enough" ? 2 : x.mm < min - 1e-9 ? 0 : 1);
    if (key !== "thick enough") concerns.push(...x.parts);
    const shown = fmt(x.mm, min, col[1], ...(x.fastener ? [FASTENER_WALL_MM] : []));
    groups.set(key, [...(groups.get(key) ?? []), { x, shown }]);
  }
  const order = [...groups.keys()].sort((a, b) => rank.get(a)! - rank.get(b)!);
  const said = order.map((k) => {
    const xs = groups.get(k)!;
    return `${list(xs.map(({ x, shown }) => `${x.name} ${shown} mm (${x.from.join(", ")})`))} ${xs.length > 1 || xs[0].x.many ? "are" : "is"} ${k}`;
  });
  const edges = [...new Set(lines.map(how))].flatMap((p) => PRINT_WALLS[p].bySize.map(([s]) => s));
  // The parts by their longest side, as JLC3DP's columns read them.
  const lengths = new Map<string, string[]>();
  for (const l of lines) { const mm = fmt(long(l), ...edges); lengths.set(mm, [...(lengths.get(mm) ?? []), l.id]); }
  const made = `printed ${list([...new Set(lines.map(how))])}; ${[...lengths].map(([mm, ids]) => `${list(ids)} ${ids.length > 1 ? "are" : "is"} ${mm} mm long`).join(", ")}`;
  // Beside a failure, the flagged walls are named, so they don't read as failures too.
  const flagged = order.filter((k) => rank.get(k) === 1).flatMap((k) => groups.get(k)!.map(({ x }) => x.name));
  const ask = worst === "fail" ? `ask the print shop about ${list(flagged)} before ordering` : "ask the print shop before ordering";
  const call = flagged.length ? (skins ? `. JLC3DP doesn't say whether its table holds for a horizontal skin: ${ask}` : `: ${ask}`) : "";
  const detail = `${cap(said.join("; "))} (${made})${call}`;
  // `lines`: the parts a problem here is about, so the hand-off puts it in their orders only; `held`: the parts a wall
  // here is in, held to their processes' limits.
  const about = ids([...concerns, ...unheld]), out = { held: ids(lines), ...(about.length ? { lines: about } : {}) };
  return unheld.length ? { status: worst === "pass" ? "flag" : worst, detail: `${detail}. ${cap(rest)}`, ...out } : { status: worst, detail, ...out };
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The printed BOM lines with one of these roles. */
const printed = (c: Pick<Ctx, "bom">, ...roles: string[]) => c.bom.lines.filter((l) => l.process === "print" && roles.includes(l.role));

// What draws power, read from bom.json. A line's spec field is electric when it is a current, a voltage or a power by
// its unit (peakMa, maxMA, peak_mA, supplyV, outputW, ledVf, a bare mA or mW), a current in amps that gives a figure
// in amps (stallA 1.2, not endA "USB-C"), named for one (maxCurrent, supplyVoltage, powerDraw, inputPower), or a field
// of how the part is wired in. What gives the product its power is told by its role, not by its fields.
const UNIT = /^[a-z][A-Za-z0-9_]*[a-z0-9_](Ma|V|W|Vf)$|^[a-z][A-Za-z0-9_]*(MA|mA)$|^(mA|mW)$/;
const AMPS = /^[a-z][A-Za-z0-9_]*[a-z0-9_]A$/;
const NAMED = /current|voltage|power(draw|consumption)|(input|supply)power/i;
const WIRED = ["currentMa", "vf", "mcu", "soc", "gpio", "i2cAddress", "connector", "header", "fedBy"];
const inAmps = (v: unknown) => typeof v === "number" || /\d\s*m?A\b/.test(String(v));
const electricKey = (l: BomLine, k: string) => WIRED.includes(k) || UNIT.test(k) || NAMED.test(k) || (AMPS.test(k) && inAmps(l.spec[k]));
const electric = (l: BomLine) => Object.keys(l.spec).filter((k) => electricKey(l, k));
/** A field that gives a current: spec.currentMa other than 0, or a key for one (in mA or A, or named current). */
const givesCurrent = (l: BomLine) => Object.keys(l.spec).some((k) => k === "currentMa" ? num(l.spec[k]) !== 0
  : electricKey(l, k) && (/(Ma|MA|mA)$/.test(k) || (AMPS.test(k) && inAmps(l.spec[k])) || /current/i.test(k)));
/** The roles of a line that gives the product its power rather than drawing it. */
export const SOURCE_ROLES = ["power-supply", "power-input", "battery"];
/** The lines that draw current from the product's supply, each with what says so: its role controller, or its spec's
 * electric fields. Only a bought part or a board draws (a printed, machined or sheet part doesn't, whatever its spec
 * says, as a case's USB cutout), and not a source of power. A line with no pieces in a unit (a wire set bought by the
 * batch) is one only when it is a controller or gives a current (a voltage rating alone doesn't make one), which the
 * check then can't count. */
function loads(bom: Bom): { l: BomLine; why: string }[] {
  const said = (l: BomLine) => electric(l).map((k) => `spec.${k}${typeof l.spec[k] === "number" ? ` ${l.spec[k]}` : ""}`).join(", ");
  return bom.lines.filter((l) => (l.process === "buy" || l.process === "pcb") && !SOURCE_ROLES.includes(l.role) &&
      (l.qtyPerUnit > 0 || l.role === "controller" || givesCurrent(l)))
    .map((l) => ({ l, why: l.role === "controller" ? "role controller" : said(l) })).filter((x) => x.why);
}
/** What says the product is powered, or nothing: a controller, a source of power, a line that draws current, or
 * design.json's usbBudgetMa. A bare board (process pcb) is not, since nothing on it is said to draw. */
function poweredBy(c: Pick<Ctx, "p" | "bom">): string | undefined {
  const line = c.bom.lines.find((l) => l.role === "controller") ?? c.bom.lines.find((l) => SOURCE_ROLES.includes(l.role));
  if (line) return `${line.id} has role ${line.role}`;
  const load = loads(c.bom)[0];
  if (load) return `${load.l.id}'s spec gives ${list(electric(load.l))}`;
  return "usbBudgetMa" in c.p ? "design.json gives usbBudgetMa" : undefined;
}
const NOTHING = "bom.json shows nothing that draws power: no line with role controller, power-supply, power-input or battery, and no bought part or board whose spec gives a current, a voltage, a power or how it is wired (currentMa, supplyV, mcu, connector and the like)";
const unpowered = (c: Pick<Ctx, "p" | "bom">) => poweredBy(c) ? undefined : `${NOTHING}, and design.json has no usbBudgetMa`;
/** A product a battery powers, where nothing says a USB port does: no power supply or input, no line that names USB, and
 * no usbBudgetMa in design.json. The USB check has nothing to hold it to (a battery's own checks are out of reach). */
function batteryOnly(c: Pick<Ctx, "p" | "bom">): string | undefined {
  const cell = c.bom.lines.find((l) => l.role === "battery");
  const usb = (l: BomLine) => ["power-supply", "power-input"].includes(l.role) || [l.role, l.name, l.spec.connector].some((x) => /usb/i.test(String(x ?? "")));
  if (!cell || "usbBudgetMa" in c.p || c.bom.lines.some(usb)) return undefined;
  return `${cell.id} has role battery, and nothing says a USB port powers the product: no line with role power-supply or power-input, none that names USB, and design.json has no usbBudgetMa (give it, if a USB port does)`;
}
/** The standards hold what is in the product: design.json's usbBudgetMa alone doesn't make a bracket electrical. */
const unpoweredBom = (c: Pick<Ctx, "p" | "bom">) => poweredBy({ p: {}, bom: c.bom }) ? undefined : unpowered(c) ?? NOTHING;
/** A keypad: it has switches and keycaps, or design.json gives its key grid (keyRows with keyCols, or one of them with
 * a switch or keycap line). A lamp's switch, or a set of keycaps sold on its own, doesn't make one; a key grid does,
 * though the BOM has lost its keys or calls them otherwise, so its key count runs and says so. */
const isKeypad = (c: Pick<Ctx, "p" | "bom">) => {
  const has = (r: string) => c.bom.lines.some((l) => l.role === r);
  const grid = ["keyRows", "keyCols"].filter((k) => k in c.p).length;
  return (has("switch") && has("keycap")) || grid === 2 || (grid === 1 && (has("switch") || has("keycap")));
};
const KEYPAD_ROLES = ["controller", "switch", "keycap", "pcb", "case-top", "case-bottom", "fastener-screw", "cable"];
/** A part a rule holds (`holds`): a BOM role, a list of roles any one of which will do (`pcb` is also, where no line has
 * that role, a line a PCB fab makes that isn't a plate or case, as the scorer reads a board), or KEYPAD, a keypad
 * (isKeypad), which only a built-in names. */
const KEYPAD = Symbol("keypad");
export type Part = string | string[] | typeof KEYPAD;
const CASE = ["case-top", "case-bottom"];
/** A keypad with its keys in the BOM: what the keypad's checks hold but its key count, which a key grid alone runs. */
const KEYS: Part[] = [KEYPAD, ["switch", "keycap"]];
/** Parts of their own, though a PCB fab may make them (an FR4 plate), not a board. */
const NOT_BOARD = ["plate", "case-top", "case-bottom"];
const rolesOf = (part: string | string[]) => (typeof part === "string" ? [part] : part);
/** The lines of a part: those with its role (or one of its roles), or a keypad's switches and keycaps. */
const partLines = (c: Pick<Ctx, "p" | "bom">, part: Part): BomLine[] => {
  if (part === KEYPAD) return c.bom.lines.filter((l) => l.role === "switch" || l.role === "keycap");
  const roles = rolesOf(part), own = c.bom.lines.filter((l) => roles.includes(l.role));
  if (!roles.includes("pcb") || c.bom.lines.some((l) => l.role === "pcb")) return own;
  return [...own, ...c.bom.lines.filter((l) => l.process === "pcb" && !roles.includes(l.role) && !NOT_BOARD.includes(l.role))];
};
/** Whether the product has a part: a keypad by isKeypad (its key grid makes one with no key lines), any other by a line. */
const hasPart = (c: Pick<Ctx, "p" | "bom">, part: Part) => (part === KEYPAD ? isKeypad(c) : partLines(c, part).length > 0);
/** Why a rule doesn't hold this product: the first of the parts it holds that it has none of, or nothing. */
function lacks(c: Pick<Ctx, "p" | "bom">, holds: Part[]): string | undefined {
  const part = holds.find((x) => !hasPart(c, x));
  if (part === undefined) return undefined;
  if (part === KEYPAD) return "bom.json has no keys: no lines with role switch and keycap, and design.json gives no key grid (keyRows with keyCols, or one of them with a switch or keycap)";
  return `bom.json has no line with role ${list(rolesOf(part), "or")}${rolesOf(part).includes("pcb") ? " or process pcb (but a plate or case)" : ""}`;
}
/** What a rule holds, as the product has them: each part's lines. */
const heldParts = (c: Pick<Ctx, "p" | "bom">, holds: Part[]) => [...new Set(holds.flatMap((x) => partLines(c, x).map((l) => l.id)))];
/** A rules.ts rule's holds as check.ts reads it (rules.ts is not type-checked): a list, not empty, of roles and lists of
 * roles. */
const goodHolds = (h: unknown): h is Part[] => Array.isArray(h) && h.length > 0 && h.every((x) => (typeof x === "string" && x !== "") ||
  (Array.isArray(x) && x.length > 0 && x.every((y) => typeof y === "string" && y !== "")));
/** The board's screw holes: where a line has role fastener-screw, or design.json places them (holeInsetMm, by which the
 * board's code drills them, or holeKeepoutMm), whatever the BOM calls its screws. */
const HOLE_PARAMS = ["holeInsetMm", "holeKeepoutMm"];
const screwHoles = (c: Pick<Ctx, "p" | "bom">) => partLines(c, "fastener-screw").length > 0 || HOLE_PARAMS.some((k) => k in c.p);
const NO_HOLES = "the board has no screw holes: bom.json has no line with role fastener-screw, and design.json has no holeInsetMm or holeKeepoutMm";
/** Heat-set inserts: a line with role fastener, or design.json's insertLengthMm or insertOuterMm. */
const inserts = (c: Pick<Ctx, "p" | "bom">) => partLines(c, "fastener").length > 0 || ["insertLengthMm", "insertOuterMm"].some((k) => k in c.p);
/** The margin the power check holds a product's peak draw to: the supply runs at no more than 80% of what it gives. */
const POWER_MARGIN = 1.25;
const USB_BUDGETS = "500 for a USB 2.0 device such as a Pico once the host configures it, and no more from a USB 3 port; 900 only for a device that connects at USB 3 SuperSpeed; 1500 or 3000 from a USB-C port only where the source advertises it";

/** The keys a source of power gives its figure by, per piece: in amps, or in mA, with how a figure is written. */
type Keys = readonly (readonly [string, number, string, string])[];
/** What a supply puts out, and what an input (a USB-C receptacle or breakout, a barrel jack) is rated to carry. */
const OUTPUT_KEYS: Keys = [["outputA", 1000, "A", "3"], ["outputMa", 1, "mA", "3000"]];
const RATING_KEYS: Keys = [["ratingA", 1000, "A", "3"], ["ratingMa", 1, "mA", "3000"]];
type Figure = { mA: number; l: BomLine; key: string };
/** A line's figure, in mA, by one of its keys: nothing where it gives none, or why it can't be read (both keys, or a
 * figure that isn't a bare number over 0). */
function figureOf(l: BomLine, keys: Keys): Figure | { fail: string; lines: string[] } | undefined {
  const given = keys.filter(([k]) => l.spec[k] !== undefined && l.spec[k] !== "");
  if (!given.length) return undefined;
  if (given.length > 1) return { fail: `${l.id} gives both spec.${keys[0][0]} and spec.${keys[1][0]}: give one`, lines: [l.id] };
  const [key, scale, unit, eg] = given[0], v = num(l.spec[key]);
  if (!(v > 0)) return { fail: `${l.id}'s spec.${key} ${JSON.stringify(l.spec[key])} is not a bare number of ${unit} over 0 (as ${eg}, not "${eg} ${unit}")`, lines: [l.id] };
  return { mA: Number((v * scale).toFixed(6)), l, key };
}
/** What the product's supply puts out, in mA, as its line (role power-supply) gives it in spec.outputA or
 * spec.outputMa, or why that can't be read: no figure (the supply is what holds the draw), a figure the check can't
 * read, more supplies than one, which the check can't tell the rails of, or a line that isn't one supply to a unit.
 * Nothing where no line has role power-supply, or where a battery is beside it, which may give the peaks the supply
 * doesn't and charges from it. */
function supplyOutput(c: Ctx): Figure | { fail: string; lines: string[] } | undefined {
  const psus = c.bom.lines.filter((l) => l.role === "power-supply");
  if (!psus.length || c.bom.lines.some((l) => l.role === "battery")) return undefined;
  const ids = psus.map((l) => l.id), q = psus[0].qtyPerUnit;
  if (psus.length > 1 || (typeof q === "number" && q > 1)) return {
    fail: `Can't run: ${psus.length > 1 ? `${list(ids)} have role power-supply` : `${ids[0]} (role power-supply) is ${q} to a unit (qtyPerUnit)`}, but the check holds the draw to one supply and can't tell which lines each feeds. Give one supply line, qtyPerUnit 1, or hold each rail with a rule of its own and drop the check in rules.ts with { id: "usb-power", off: true }`,
    lines: ids,
  };
  if (q !== 1) return {
    fail: `Can't run: ${ids[0]} (role power-supply) is ${JSON.stringify(q)} to a unit (qtyPerUnit), but the check holds each unit's draw to a supply of its own: give it qtyPerUnit 1`,
    lines: ids,
  };
  return figureOf(psus[0], OUTPUT_KEYS) ?? {
    fail: `${ids[0]} has role power-supply, but gives no spec.outputA: give the most one piece puts out, in A (its rating, as 3 for a 5 V 3 A adapter, or spec.outputMa in mA), so the check can hold the draw to it`,
    lines: ids,
  };
}
/** The figures in a field's text, as 4.5 and 28 in "4.5-28 V DC" or "DC 4.5~28V". */
const figures = (v: unknown) => (String(v ?? "").match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
/** Where the supply is a module the input feeds (a buck or boost converter), what it takes its power in at: its
 * spec.inputV, read as DC where it doesn't say AC (as a word, "AC", "VAC" or "AC/DC", not the letters in "jack"),
 * every figure in it is under 60 V and not all of them are its outputV's. Through the input comes what such a module
 * draws in, not what it gives, which the check doesn't work out yet. A wall adapter's inputV is mains (100-240) or
 * not given; it plugs into the input, which carries what it gives. */
function fedSupply(l: BomLine): string | undefined {
  const said = String(l.spec.inputV ?? "").trim(), xs = figures(said), out = figures(l.spec.outputV);
  if (!xs.length || /(?<![a-z])v?ac(?![a-z])/i.test(said) || xs.some((x) => x >= 60) || xs.every((x) => out.includes(x))) return undefined;
  // Its text as given, with V after it where it has none.
  return /\d\s*v/i.test(said) ? said : `${said} V`;
}
/** USB Type-C, as the check reads a power input's contract (the Type-C spec's tables as ST's AN5225 and Microchip's
 * AN1953 copy them; USB-IF's Type-C system overview; TI's SLVAE65 and SLYY228): a sink shows Rd, a 5.1 k from each CC
 * pin to ground, one per pin; a source turns its 5 V on only once it sees Rd, and without power delivery gives at most
 * 3 A, at 5 V (Type-C Current 3.0 A); a sink with only Rd can't read whether a source advertises 3 A, 1.5 A or default
 * USB power (500 mA for USB 2.0 once a host configures it, 100 mA before), so is owed no more than that; power
 * delivery gives the voltage and current a controller asks for and the source offers, from 5 V (every source offers
 * it) up to 48 V and 5 A, over 3 A only on a 5 A e-marked cable. The 100 mA before configuring is not held: a draw of
 * 500 mA or less on Rd alone is not flagged. */
const USBC_RD_MA = 3000, DEFAULT_USB_MA = 500, PD_CABLE_MA = 3000, PD_MAX_MA = 5000, PD_MIN_V = 4.5, PD_MAX_V = 48;
/** What a power delivery controller asks for, in A or mA. */
const PD_KEYS: Keys = [["pdA", 1000, "A", "3"], ["pdMa", 1, "mA", "3000"]];
/** The fixed voltages the power delivery power rules oblige a USB-C charger to offer, each with the rating (its PDP, in
 * W) over which it must: 9 V over 15 W, 15 V over 27 W and 20 V over 45 W (TI's SSZTB41), besides the 5 V every source
 * offers; and on an EPR charger, 28 V over 100 W, 36 V over 140 W and 48 V over 180 W (USB-IF's PD 3.1 announcement),
 * over an EPR cable (e-marked for 50 V and 5 A) and to a controller that asks for EPR mode (GRL's PD 3.1 notes). Each at
 * up to the charger's rating over the voltage: 3 A at most, and up to 5 A at 20 V (above 60 W, over a 5 A e-marked
 * cable; ST's AN5225, Table 8) and at EPR's voltages (TI's SLYP853). 12 V is optional, so many chargers don't offer it;
 * EPR allows no optional fixed voltage, and an EPR charger must give any from 15 V up to its top one by its adjustable
 * supply, AVS, at up to its rating over the voltage, 5 A at most, to a controller that asks for it (TI's SLYP853). */
const PD_SPR: [number, number][] = [[9, 15], [15, 27], [20, 45]], PD_EPR: [number, number][] = [[28, 100], [36, 140], [48, 180]];
/** Where the power rules oblige more than 3 A (TI's SLYP853): fixed 20 V above 60 W, EPR's fixed 28, 36 and 48 V, and
 * from 15 V up an EPR charger's adjustable supply; its fixed 15 V stays at 3 A. */
const MORE_3A = "the power rules oblige a USB-C charger to give more than 3 A only at 20 V (rated over 60 W, over a 5 A e-marked cable), at EPR's 28, 36 and 48 V, and from 15 V up by an EPR charger's adjustable supply (AVS), over an EPR cable (e-marked for 50 V and 5 A), to a controller that asks for EPR mode and AVS";
/** A field's words with every dash read as a space, so "USB\u2011C" (a non-breaking hyphen, as Apple writes it) reads as
 * "USB-C" does. */
const cWords = (v: unknown) => words(v).replace(/[\u2010-\u2015\u2212\uFE63\uFF0D]/g, " ").replace(/\s+/g, " ").trim();
/** USB-C in a field's words, so "USB-C", "USB Type C", "usbc", "Type-C USB" and "C-type USB" read alike and "USB CDC"
 * doesn't; for an input, a bare "Type-C" too, where nothing says it is a mains plug or cord (a Europlug is IEC Type C;
 * IEC 62680 is USB's own standard) or the line gives what only a USB-C input gives (spec.cc, spec.pdV). */
const USB_C = /\bUSB ?(TYPE ?)?C\b|\bTYPE ?C ?USB\b|\bC ?TYPE ?USB\b/, TYPE_C = /\bTYPE ?C\b/;
const MAINS = /\b(PLUG|EUROPLUG|CEE|MAINS|CORD|AC|EU|IEC(?! ?62680)|SCHUKO)\b/;
const filled = (v: unknown) => v !== undefined && v !== null && String(v).trim() !== "";
/** Why a line with role power-input is read as a USB-C port: its spec.connector, which alone decides where given (a
 * barrel jack is none, whatever its name), its name, or a field only a USB-C input gives (spec.cc, spec.pdV). Nothing
 * for any other. */
function usbC(l: BomLine): string | undefined {
  const own = filled(l.spec.cc) || filled(l.spec.pdV);
  const c = (v: unknown) => { const w = cWords(v); return USB_C.test(w) ? "USB-C" : TYPE_C.test(w) && (!MAINS.test(w) || own) ? "Type-C" : undefined; };
  if (filled(l.spec.connector)) { const k = c(l.spec.connector); return k && `its spec.connector says ${k}`; }
  const k = c(`${l.name} ${l.shortName ?? ""}`);
  if (k) return `its name says ${k}`;
  if (filled(l.spec.pdV)) return "it gives spec.pdV";
  return filled(l.spec.cc) ? "it gives spec.cc" : undefined;
}
/** A USB-A port at one end and USB-C at the other: a cable, not a USB-C source. */
const A_TO_C = /\bUSB ?(TYPE ?)?A ?TO ?(USB ?)?(TYPE ?)?C\b|\b(TYPE ?)?A ?TO ?(TYPE ?)?C\b/;
/** Why a supply is read as a USB-C source: its spec.connector says USB-C, which decides where given (a bare "Type C"
 * says no more than its name: on a supply it may be a mains plug), or its name does, where it isn't an A-to-C cable's,
 * whose plug powers a sink with nothing on its CC pins. */
function cSource(l: BomLine): string | undefined {
  const conn = cWords(l.spec.connector);
  if (filled(l.spec.connector) && !(TYPE_C.test(conn) && !USB_C.test(conn))) return USB_C.test(conn) ? "its spec.connector says USB-C" : undefined;
  return [l.name, l.shortName].some((v) => { const w = cWords(v); return USB_C.test(w) && !A_TO_C.test(w); }) ? "its name says USB-C" : undefined;
}
/** What a USB-C input's CC pins say: Rd ("Rd" or a 5.1 k figure alone, or its maker's words with the 5.1 k that say it
 * is on each pin, as "5.1 k on CC1 and CC2" or "5k1 on each CC pin"), none (the whole field "none", "no resistors",
 * "nothing", "open"), not said, or not read: anything else, as words that doubt it ("not stated", "n/a"), say it isn't
 * fitted, leave a pin empty, or share one resistor between both pins, which an e-marked cable or a flipped plug gets
 * no power through. A wrong flag costs a person a look; a wrong Rd, a product that doesn't power up. */
const RD = /\bRd\b|(?<![\d.,])5(?:[.,]1\d?0*\s*k|k1)|(?<![\d.,])51\d0\s*(?:\u03a9|\u2126|ohm)/i;
const RD_ALONE = /^\s*(?:Rd|5(?:[.,]1\d?0*\s*k(?:\u03a9|\u2126|ohms?)?|k1)|51\d0\s*(?:\u03a9|\u2126|ohms?))\s*$/i;
const CC_NONE = /^\s*(?:none|nothing|no|no (?:cc )?(?:resistors?|pull-?downs?|rd)(?: fitted)?|not (?:fitted|populated)|false|0|-|open|floating|nc|unconnected)\s*\.?\s*$/i;
const NOT_FITTED = /\b(without|missing|DNP|DNF|not (fitted|populated|installed|mounted|placed|present)|unpopulated|unfitted|absent|omitted|removed|empty)\b|\bCC ?[12] (is |are |left )?(open|floating|NC|unconnected|not connected)\b/i;
const DOUBT = /\b(?:no|not|none|nothing|unused|unknown)\b|\bn\.?\/?[ac]\b|\bshar(?:e|es|ed|ing)\b|\btogether\b|\bbridged?\b|\bcommon (?:to|for) both\b|\bin common\b|\bjoined\b|\bshorted\b|\btied to (?:a|one|the same|both|each other)\b|\bCC ?1 ?[+&] ?CC ?2\b|\bCC ?1 (?:and|&) CC ?2 (?:are |both )?(?:tied|connected|wired|joined|shorted|bridged)\b/i;
const ONE_RES = /\b(single|one|1 ?x) (5[.,]1\S*|5k1|resistor|Rd)(?![^,;]*\b(per|each)\b)/i;
const ONE_PIN = /\bCC ?[12] only\b|\bonly (on )?CC ?[12]\b/i;
const PER_PIN = /\b(each|per|both|two|2 ?x|separate)\b/i;
function ccOf(l: BomLine): "rd" | "none" | "unsaid" | "unread" {
  const v = String(l.spec.cc ?? "").trim();
  if (!v) return "unsaid";
  if (CC_NONE.test(v)) return "none";
  if (!RD.test(v) || DOUBT.test(v) || NOT_FITTED.test(v) || ONE_RES.test(v) || ONE_PIN.test(v)) return "unread";
  // On each pin: the figure alone, words that say each or both, or both pins named.
  const pins = new Set((v.match(/\bCC ?[12]\b/gi) ?? []).map((x) => x.slice(-1)));
  return RD_ALONE.test(v) || PER_PIN.test(v) || pins.size === 2 ? "rd" : "unread";
}
type Contract = { mA: number; v: number; l: BomLine; pd: boolean; key?: string };
/** The most a USB-C input gets: 3 A at 5 V on Rd alone, or what its power delivery controller asks for (spec.pdV, and
 * spec.pdA or 3 A, the most over a cable that isn't e-marked). A pdV that isn't a voltage power delivery gives, and an
 * ask over 5 A, fail. */
function contractOf(l: BomLine): Contract | { fail: string; lines: string[] } | undefined {
  if (!usbC(l)) return undefined;
  if (!filled(l.spec.pdV)) return ccOf(l) === "rd" ? { mA: USBC_RD_MA, v: 5, l, pd: false } : undefined;
  const v = num(l.spec.pdV), said = String(l.spec.pdV).trim();
  if (!(v > 0)) return { fail: `${l.id}'s spec.pdV ${JSON.stringify(l.spec.pdV)} is not a bare number of V over 0 (as 9, not "9 V")`, lines: [l.id] };
  if (v < PD_MIN_V) return { fail: `${l.id} asks for ${said} V by power delivery (spec.pdV ${said}), under 5 V, the lowest a USB-C source gives by it: ask for 5 V or more`, lines: [l.id] };
  if (v > PD_MAX_V) return { fail: `${l.id} asks for ${said} V by power delivery (spec.pdV ${said}), over 48 V, the most a USB-C source gives by it: ask for 48 V or less`, lines: [l.id] };
  const f = figureOf(l, PD_KEYS);
  if (f && "fail" in f) return f;
  if (f && f.mA > PD_MAX_MA + 1e-9) return {
    fail: `${l.id} asks for ${fmt(f.mA / 1000, PD_MAX_MA / 1000)} A by power delivery (spec.${f.key} ${String(l.spec[f.key]).trim()}), more than any USB-C source gives (5 A, over a 5 A e-marked cable): ask for 5 A or less`,
    lines: [l.id],
  };
  return f ? { mA: f.mA, v, l, pd: true, key: f.key } : { mA: PD_CABLE_MA, v, l, pd: true };
}
/** The voltages a supply lists in spec.outputV ("5/9/15/20", "5.1"), not a current or a power beside them, nor a
 * version ("PD 3.0"); and the ranges it gives apart from them ("PPS 3.3-21 V", "5-20"), which don't say which fixed
 * voltages it offers. */
const outputVolts = (l: BomLine) => voltsIn(l.spec.outputV);
/** The voltages a supply's outputV lists, and the ranges it gives apart from them (label text, read loosely). */
function voltsIn(v: unknown): { volts: number[]; ranges: [number, number][] } {
  // A figure in amps, watts or % is not a voltage, nor one after ± or +/- (a tolerance: "5.1 V ±5%" reads as 5.1 V).
  const NOT_V = "(?!\\s*(?:m?A(?:mps?)?|amperes?|W(?:atts?)?)\\b|\\s*%|[\\d.])";
  let s = String(v ?? "").replace(/\b(?:PD|QC|USB)\s?\d(?:\.\d)?\b(?!\s*V)/gi, " ").replace(/(?:±|\+\/-)\s*\d+(?:\.\d+)?\s*%?/g, " ");
  const ranges: [number, number][] = [];
  s = s.replace(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*V?\\s*(?:[-\u2013\u2014~]|\\bto\\b)\\s*(\\d+(?:\\.\\d+)?)\\s*V?${NOT_V}`, "gi"), (m, a, b) => {
    ranges.push([Number(a), Number(b)]);
    return " ";
  });
  return { volts: [...s.matchAll(new RegExp(`(\\d+(?:\\.\\d+)?)${NOT_V}`, "gi"))].map((m) => Number(m[1])), ranges };
}
/** Whether a supply offers a voltage: 5 V (asked for as 5.5 or less, and power delivery asks for 4.5 or more) where it
 * lists one from 4.5 to 5.5 V, any other within 5%. */
const offers = (out: number[], v: number) => out.some((x) => (v <= 5.5 ? x >= 4.5 && x <= 5.5 : Math.abs(x - v) <= 0.05 * v));
/** A voltage a USB-C source gives only by EPR: over 20 V, where a 20 V figure doesn't offer it (past about 21.05 V). */
const byEpr = (v: number) => v > 20 && !offers([20], v);

function inputRatings(c: Ctx): { rated: Figure[]; unsaid: BomLine[]; contracts: Contract[] } | { fail: string; lines: string[] } | undefined {
  const own = c.bom.lines.filter((l) => l.role === "power-input");
  if (!own.length || c.bom.lines.some((l) => l.role === "battery")) return undefined;
  const rated: Figure[] = [], unsaid: BomLine[] = [], contracts: Contract[] = [];
  for (const l of own) {
    const f = figureOf(l, RATING_KEYS);
    if (f && "fail" in f) return f;
    const k = contractOf(l);
    if (k && "fail" in k) return k;
    if (!f) unsaid.push(l);
    if (!f && !k) continue;
    const q = l.qtyPerUnit;
    if (!(Number.isInteger(q) && q >= 1)) return {
      fail: `Can't run: ${l.id} (role power-input) is ${JSON.stringify(q)} to a unit (qtyPerUnit), but the check holds each unit's draw to the inputs in it: give it the pieces in one unit, 1 or more`,
      lines: [l.id],
    };
    if (f) rated.push(f);
    if (k) contracts.push(k);
  }
  return { rated, unsaid, contracts };
}
/** What a USB-C input's CC pins leave for a person: nothing said, words the check can't read, or nothing on them where
 * no USB-C supply in the BOM plugs into it (an A-to-C cable, whose plug pulls CC up, still powers it). A power delivery
 * controller shows Rd itself. Read beside a battery and in front of a module too. */
const CC_ASK = `give spec.cc "Rd" where its maker's page or schematic shows a 5.1 k from each CC pin to ground, "none" where nothing is on them, or, for a power delivery controller, spec.pdV and spec.pdA, the voltage and current it asks for. A USB-C charger or a C-to-C cable gives no power to a sink with nothing on its CC pins`;
function ccCall(l: BomLine): string | undefined {
  if (filled(l.spec.pdV)) return undefined;
  const cc = ccOf(l);
  if (cc === "unsaid") return `${l.id} is a USB-C input (${usbC(l)}), but gives no spec.cc, so what a USB-C source gives it is not read: ${CC_ASK}`;
  if (cc === "unread") return `${l.id}'s spec.cc ${JSON.stringify(String(l.spec.cc).trim())} says neither Rd (a 5.1 k from each CC pin to ground, one per pin) nor none, so what a USB-C source gives it is not read: ${CC_ASK}`;
  if (cc === "none") return `${l.id} has nothing on its CC pins (spec.cc ${JSON.stringify(String(l.spec.cc).trim())}), so a USB-C charger or port gives it no power; only a USB-A port or charger does, through an A-to-C cable, at default USB power: ship it with that cable and say so on the product, or use a USB-C input with a 5.1 k from each CC pin to ground (spec.cc "Rd")`;
  return undefined;
}
const UNRATED = (ls: BomLine[]) => {
  const one = ls.length === 1;
  return `${list(ls.map((l) => l.id))} ${one ? "has" : "have"} role power-input, but ${one ? "gives" : "give"} no spec.ratingA, so the draw is not held to what ${one ? "it carries" : "they carry"}: give the most one piece ${one ? "" : "of each "}carries, in A (its maker's rating for it and the board it is on, as 3 for a 3 A USB-C breakout, or spec.ratingMa in mA), or load-test the first unit at its heaviest use`;
};

/** The peak draw of every line that draws current, summed at the supply, held to what powers the product: its supply's
 * output (spec.outputA of the line with role power-supply), the rating of the inputs it comes in by (spec.ratingA of
 * the lines with role power-input, either one powering it) and a USB-C input's contract (3 A at 5 V on Rd alone, or
 * what its power delivery controller asks for), design.json's usbBudgetMa, or the lowest of those given. A USB-C
 * input's CC pins, a draw over default USB power on Rd alone and a power delivery contract over 3 A are a person's
 * call; so is a power delivery contract over 5.5 V that no supply in the BOM plugs into, held to the charger the power
 * rules oblige to give it (in front of a module the input feeds and beside a battery too), and one over 20 V (by more
 * than 5%) that a supply in the BOM gives, only by EPR. A USB-C supply in the BOM must give it power (Rd), and the
 * supply that plugs into it list the voltage it gets. Each line says its own draw in spec.currentMa (per piece, its
 * datasheet's maximum or peak); a line that draws current by its role or its spec but doesn't say how much fails,
 * rather than counting as none. design.json's
 * controllerCurrentMa, a typical figure an older keypad gave for its controller, is not read: the check says where
 * its figure goes. */
function usbPower(c: Ctx): Omit<Check, "id" | "title" | "scope"> {
  const supply = supplyOutput(c);
  if (supply && "fail" in supply) return { status: "fail", detail: supply.fail, lines: supply.lines };
  // A supply module the input feeds draws its own input current through it, which the check doesn't work out yet.
  const ids = (role: string) => c.bom.lines.filter((l) => l.role === role).map((l) => l.id), cell = c.bom.lines.find((l) => l.role === "battery");
  const psus = ids("power-supply"), ins = ids("power-input"), many = psus.length + ins.length > 1;
  const fedAt = supply && ins.length ? fedSupply(supply.l) : undefined;
  const inputs = fedAt ? undefined : inputRatings(c);
  if (inputs && "fail" in inputs) return { status: "fail", detail: inputs.fail, lines: inputs.lines };
  const rated = inputs?.rated ?? [], unrated = inputs?.unsaid ?? [], contracts = inputs?.contracts ?? [];
  const order = (ls: BomLine[]) => [...new Set(ls)].sort((a, b) => c.bom.lines.indexOf(a) - c.bom.lines.indexOf(b)).map((l) => l.id);
  // The USB-C inputs, and the supply that plugs into them: the one supply line, where it isn't a module they feed and
  // says USB-C, or every input is USB-C. A USB-C source gives a USB-C input with nothing on its CC pins no power (a
  // USB-A charger, through an A-to-C cable, does), and a supply gives only the voltages it lists.
  const own = c.bom.lines.filter((l) => l.role === "power-input"), cIns = own.filter((l) => usbC(l)), psuLines = c.bom.lines.filter((l) => l.role === "power-supply");
  const lone = psuLines.length === 1 && !fedSupply(psuLines[0]) ? psuLines[0] : undefined;
  const plug = lone && (cSource(lone) || cIns.length === own.length) ? lone : undefined, src = plug && cSource(plug) ? plug : undefined;
  // The contracts the USB-C inputs ask for: those the draw is read through, or, in front of a module an input feeds and
  // beside a battery, where it isn't, each input's all the same, as what it asks of the supply that plugs in is not the
  // draw (the voltage, the charger it takes, the cable).
  const asked = inputs ? contracts : own.map(contractOf).filter((k): k is Contract => !!k && !("fail" in k));
  // Every USB-C source offers 5 V: a supply that lists no 5 V figure lists only some of what it offers.
  const read = plug ? outputVolts(plug) : { volts: [], ranges: [] }, outV = read.volts, shownV = plug ? String(plug.spec.outputV ?? "").trim() : "";
  // Beside a battery the one supply line is read as plugging into the inputs only where it is a USB-C source, saying
  // USB-C and listing the 5 V every one offers (another, as a charger module, is the cell's own charger); it is held
  // to the voltage a power delivery controller asks for (over 5.5 V), though not to the draw.
  const into = plug && (!cell || (src && offers(outV, 5))) ? plug : undefined;
  const dead = cIns.find((l) => !filled(l.spec.pdV) && ccOf(l) === "none");
  if (src && into && dead) return {
    status: "fail",
    detail: `${dead.id} has nothing on its CC pins (spec.cc ${JSON.stringify(String(dead.spec.cc).trim())}), so ${src.id}, a USB-C supply (${cSource(src)}), gives it no power: a USB-C source turns its 5 V on only for a sink it sees by Rd, a 5.1 k from each CC pin to ground. Use a USB-C input with them (spec.cc "Rd"), or one with a power delivery controller (spec.pdV and spec.pdA)`,
    lines: order([src, dead]),
  };
  const srcV = /\d\s*v/i.test(shownV) ? shownV : `${shownV} V`, cur = `spec.${supply?.key ?? "outputA"}`;
  const volted = into ? (cell ? asked.filter((k) => k.v > 5.5) : contracts) : [];
  for (const k of volted) {
    const ls = order([plug!, k.l]), p = plug!.id, id = k.l.id, asks = `${fmt(k.v)} V by power delivery (spec.pdV ${String(k.l.spec.pdV).trim()})`;
    // What the supply is to the input: a USB-C supply, or the one that plugs into it.
    const is = (it: boolean) => (src ? ", a USB-C supply," : `, the supply that plugs into ${it ? "it" : id},`);
    const label = `give ${p}'s spec.outputV every voltage on its label (as "5/9/15/20")`;
    if (!outV.length && read.ranges.length) return {
      status: "fail",
      detail: `Can't run: ${p}'s spec.outputV ${JSON.stringify(shownV)} gives a range and no fixed voltage, which doesn't say which voltages ${p}${is(false)} offers ${src ? id : "it"}: ${label}`,
      lines: ls,
    };
    if (outV.length && k.v <= 5.5 && !offers(outV, 5)) return {
      status: "fail",
      detail: `Can't run: ${k.pd ? `${id} asks ${p}${is(true)} for ${asks}` : `${id} has only Rd on its CC pins (spec.cc ${JSON.stringify(String(k.l.spec.cc).trim())}), so ${p}${is(false)} gives it 5 V`}, but ${p}'s spec.outputV ${shownV} has no 5 V figure, which every USB-C source offers, so it lists only some of what ${p} offers and its ${cur} is not read as what it gives ${id}: ${label} and ${cur} its current at 5 V` +
        (k.pd ? "" : `, or give ${id} a power delivery controller that asks for one it gives (spec.pdV and spec.pdA)`),
      lines: ls,
    };
    if (outV.length && k.v > 5.5 && !offers(outV, k.v)) return offers(outV, 5) ? {
      status: "fail",
      detail: `${p} gives ${srcV} (spec.outputV ${shownV}), not the ${fmt(k.v)} V ${id} asks for by power delivery (spec.pdV ${String(k.l.spec.pdV).trim()}): a source gives only the voltages it offers, and ${id}'s controller then gets a lower one it offers (5 V, or the next one down) or no power, by its make. Use a supply that offers ${fmt(k.v)} V, giving its spec.outputV every voltage on its label (as "5/9/15/20"), or set ${id}'s spec.pdV to one ${p} offers`,
      lines: ls,
    } : {
      status: "fail",
      detail: `Can't run: ${id} asks ${p}${is(true)} for ${asks}, but ${p}'s spec.outputV ${shownV} has neither a ${fmt(k.v)} V figure nor a 5 V one, which every USB-C source offers, so it lists only some of what ${p} offers: ${label}`,
      lines: ls,
    };
    if (k.pd && k.v > 5.5 && !outV.length) return {
      status: "fail",
      detail: `Can't run: ${id} asks ${p} for ${asks}, but ${shownV ? `${p}'s spec.outputV ${JSON.stringify(shownV)} lists no voltage` : `${p} gives no spec.outputV`}: give every voltage on its label (as 5.1, or "5/9/15/20")`,
      lines: ls,
    };
  }
  const fed = fedAt && supply ? `the rating of ${list(ins)} is not read, as ${supply.l.id} takes its power in at ${fedAt} (spec.inputV)${num(supply.l.spec.outputV) > 0 ? ` and gives it at ${String(supply.l.spec.outputV).trim()} V` : ""}: what comes in by ${list(ins, "or")} is what ${supply.l.id} draws in, not what it gives, which the check doesn't work out yet` : "";
  // A supply or an input beside a battery is not read: the cell may give the peaks they don't, and charges from them.
  const what = [psus.length ? (volted.length ? `the current ${list(psus)} gives (its voltage is held)` : `the output of ${list(psus)}`) : "", ins.length ? `the rating of ${list(ins)}` : ""].filter(Boolean);
  const unread = cell && what.length ? `${list(what)} ${what.length > 1 ? "are" : "is"} not read beside ${cell.id} (role battery), which may give the peaks ${many ? "they don't" : "it doesn't"} and charges from ${many ? "them" : "it"}` : "";
  if (!supply && !("usbBudgetMa" in c.p)) return {
    status: "fail",
    detail: `Can't run: ${poweredBy(c)}, so the product is powered, but design.json has no usbBudgetMa, the mA its USB port gives (${USB_BUDGETS}), and ${unread ? `${unread}. Add usbBudgetMa if a USB port powers it too, or drop the check in rules.ts with { id: "usb-power", off: true } and hold the battery and its supply with a rule of its own` : `no line has role power-supply. Add usbBudgetMa, or give the line of the supply that powers it role power-supply and spec.outputA, the amps it puts out; or if one figure doesn't hold its supply (a battery, several rails), drop the check in rules.ts with { id: "usb-power", off: true } and check its supply with a rule of its own`}`,
  };
  const usb = "usbBudgetMa" in c.p ? num(c.p.usbBudgetMa) : undefined;
  if (usb !== undefined && !(usb > 0)) return { status: "fail", detail: `design.json's usbBudgetMa is ${JSON.stringify(c.p.usbBudgetMa)}, not a number of mA over 0` };
  const all = loads(c.bom);
  const says = (l: BomLine) => l.spec.currentMa !== undefined && l.spec.currentMa !== "";
  // An older keypad's typical figure for its controller, which the check once doubled for its peak, is read no more.
  const stale = "controllerCurrentMa" in c.p;
  // A line bought by the batch has no pieces in a unit to count its draw by.
  const batch = all.filter((x) => !(x.l.qtyPerUnit > 0));
  if (batch.length) return {
    status: "fail",
    detail: `${list(batch.map((x) => `${x.l.id} (${x.why})`))} ${batch.length > 1 ? "are" : "is"} bought by the batch (qtyPerUnit 0), but ${batch.length > 1 ? "draw" : "draws"} current: give ${batch.length > 1 ? "each its" : "it its"} qtyPerUnit, the pieces in one unit, so the check can count ${batch.length > 1 ? "their" : "its"} draw`,
    lines: batch.map((x) => x.l.id),
  };
  const unsaid = all.filter((x) => !says(x.l));
  const ctrl = unsaid.find((x) => x.l.role === "controller");
  if (unsaid.length) return {
    status: "fail",
    detail: `${list(unsaid.map((x) => `${x.l.id} (${x.why})`))} ${unsaid.length > 1 ? "draw" : "draws"} current or ${unsaid.length > 1 ? "are" : "is"} wired in, but ${unsaid.length > 1 ? "give" : "gives"} no spec.currentMa: give ${unsaid.length > 1 ? "each" : "it"} the most one piece draws, in mA (its datasheet's maximum or peak), or 0 for one that draws nothing of its own; a line that gives the product its power takes role power-supply, power-input or battery` +
      (stale ? `. design.json's controllerCurrentMa is not read${ctrl ? `, as a typical figure is not ${ctrl.l.id}'s peak` : ""}: take it out` : ""),
    lines: unsaid.map((x) => x.l.id),
  };
  const bad = all.filter((x) => !(num(x.l.spec.currentMa) >= 0));
  if (bad.length) return {
    status: "fail",
    detail: `${list(bad.map((x) => `${x.l.id}'s spec.currentMa ${JSON.stringify(x.l.spec.currentMa)}`))} ${bad.length > 1 ? "are not bare numbers" : "is not a bare number"} of mA, 0 or more (as 205, not "205 mA")`,
    lines: bad.map((x) => x.l.id),
  };
  const by = poweredBy(c)!;
  if (!all.length) return { status: "fail", detail: `The product is powered (${by}), but no line says it draws current: give spec.currentMa on each line that draws it` +
    (by.startsWith("design.json") ? `, or if nothing in it draws power, take ${by.slice("design.json gives ".length)} out of design.json` : "") };
  const each = all.map(({ l }) => ({ l, mA: num(l.spec.currentMa) }));
  const total = each.reduce((s, x) => s + x.mA * x.l.qtyPerUnit, 0), need = total * POWER_MARGIN;
  const items = list(each.map(({ l, mA }) => `${l.id} ${l.qtyPerUnit !== 1 ? `${typeof l.qtyPerUnit === "number" ? fmt(l.qtyPerUnit) : l.qtyPerUnit} x ` : ""}${fmt(mA)} mA`));
  // What holds the draw: the lowest of the figures given, the port's budget, the supply's output, the input's rating and
  // a USB-C input's contract, where it is under its rating; where two or more are the same, each of them. The others
  // are named beside it.
  const volts = supply ? num(supply.l.spec.outputV) : NaN, at = volts > 0 ? ` at its ${String(supply!.l.spec.outputV).trim()} V` : "";
  const given = (f: Figure) => `spec.${f.key} ${String(f.l.spec[f.key]).trim()}`;
  const terms = (k: Contract) => k.pd ? `spec.pdV ${String(k.l.spec.pdV).trim()}, ${k.key ? `spec.${k.key} ${String(k.l.spec[k.key]).trim()}` : "no spec.pdA"}` : `spec.cc ${JSON.stringify(String(k.l.spec.cc).trim())}`;
  // A USB-C contract is held where the draw is read at its voltage: not where the supply lists voltages, none the
  // contract's (a 12 V adapter into a barrel jack beside it; a supply that plugs into the USB-C input and doesn't list
  // it has failed above).
  const other = supply ? outputVolts(supply.l) : undefined;
  const gives = (k: Contract) => !other || offers(other.volts, k.v) || other.ranges.some(([lo, hi]) => k.v >= lo * 0.95 && k.v <= hi * 1.05) || !(other.volts.length || other.ranges.length);
  const apart = contracts.filter((k) => !gives(k)), compared = contracts.filter(gives);
  const shownAt = other ? [...other.volts.map((x) => fmt(x)), ...other.ranges.map(([lo, hi]) => `${fmt(lo)}-${fmt(hi)}`)].join("/") : "";
  const notHeld = apart.map((k) => `${k.l.id}'s USB-C contract (${terms(k)}) is not held to the draw, as each line's spec.currentMa is read as drawn from ${supply!.l.id} at its ${shownAt} V, not at the ${fmt(k.v)} V ${k.l.id} gets: the check doesn't work out the current through it yet`);
  // A contract under its input's rating holds the draw with the figures; one at or over it is named only where the draw
  // is over it too.
  const under = (k: Contract) => { const r = rated.find((x) => x.l === k.l); return !r || k.mA < r.mA - 1e-9; };
  const held = compared.filter(under);
  type Held = { kind: "supply" | "input" | "contract" | "usb"; mA: number; full: string; too: string; field: string; rd?: BomLine; named?: boolean };
  const mk = (k: Contract): Held => {
    const id = k.l.id, v = fmt(k.v);
    if (!k.pd) return { kind: "contract", mA: k.mA, full: `the ${fmt(k.mA)} mA a USB-C source gives ${id} at most, at 5 V with only Rd on its CC pins (${terms(k)})`, too: `a USB-C source gives ${id} at most too, at 5 V with only Rd on its CC pins (${terms(k)})`, field: "", rd: k.l };
    return k.key ? { kind: "contract", mA: k.mA, full: `the ${fmt(k.mA)} mA ${id} asks for at ${v} V by power delivery (${terms(k)})`, too: `${id} asks for too at ${v} V by power delivery (${terms(k)})`, field: `${id}'s spec.${k.key}` }
      : byEpr(k.v) ? { kind: "contract", mA: k.mA, full: `the ${fmt(k.mA)} mA ${id} is read as asking for at ${v} V by power delivery (${terms(k)})`, too: `${id} is read as asking for too at ${v} V by power delivery (${terms(k)})`, field: `${id}'s spec.pdA` }
      : { kind: "contract", mA: k.mA, full: `the ${fmt(k.mA)} mA ${id} gets at most at ${v} V by power delivery over a 3 A cable (${terms(k)})`, too: `${id} gets at most too at ${v} V by power delivery over a 3 A cable (${terms(k)})`, field: `${id}'s spec.pdA` };
  };
  const figures: Held[] = [
    ...(usb !== undefined ? [{ kind: "usb" as const, mA: usb, full: `the ${fmt(usb)} mA of design.json's usbBudgetMa`, too: "", field: "usbBudgetMa" }] : []),
    ...(supply ? [{ kind: "supply" as const, mA: supply.mA, full: `the ${fmt(supply.mA)} mA ${supply.l.id} gives${at} (${given(supply)})`, too: `${supply.l.id} gives too${at} (${given(supply)})`, field: `${supply.l.id}'s spec.${supply.key}` }] : []),
    ...rated.map((r) => ({ kind: "input" as const, mA: r.mA, full: `the ${fmt(r.mA)} mA ${r.l.id} is rated for (${given(r)})`, too: `${r.l.id} is rated for too (${given(r)})`, field: `${r.l.id}'s spec.${r.key}` })),
    ...held.map((k) => ({ ...mk(k), named: true })),
  ];
  const every = [...figures, ...compared.filter((k) => !under(k)).map(mk)];
  const budget = Math.min(...figures.map((x) => x.mA)), holds = figures.filter((x) => x.mA === budget);
  const others = figures.filter((x) => x.mA !== budget).sort((a, b) => a.mA - b.mA);
  const of = holds[0].full + (holds.length > 1 ? `, which ${list(holds.slice(1).map((x) => x.too))}` : "") + (others.length ? `, under ${list(others.map((x) => x.full))}` : "");
  // What to change: each figure the draw is over, the supply, the input, the USB-C contract or the port, and the fields
  // to set; an input on Rd alone has none until it asks by power delivery, which it takes a controller to. The lines
  // read as drawn at the supply's side, or through the input.
  const ORDER = ["supply", "input", "contract", "usb"];
  const over = (x: number) => every.filter((f) => x > f.mA + 1e-9).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const more = (x: number, fields: boolean) => {
    const o = over(x), rest = o.filter((f) => !f.rd), rd = o.filter((f) => f.rd);
    const kinds = ORDER.filter((k) => rest.some((f) => f.kind === k)), n = (k: string) => rest.filter((f) => f.kind === k).length;
    const use = !kinds.length ? "" : kinds.length === 1 && kinds[0] === "usb" ? "design for a port that gives more"
      : kinds.length === 1 && kinds[0] === "input" ? `use ${n("input") > 1 ? "inputs" : "an input"} rated for more`
      : kinds.length === 1 && kinds[0] === "contract" ? "ask for more by power delivery"
      : kinds.length === 1 ? "use a supply that gives more"
      : `use ${list(kinds.map((k) => (k === "supply" ? "a supply" : k === "usb" ? "a port" : k === "contract" ? (n(k) > 1 ? "USB-C contracts" : "a USB-C contract") : n(k) > 1 ? "inputs" : "an input")))} that give more`;
    const set = use && fields ? ` and set ${list(rest.map((f) => f.field))} to ${rest.length > 1 ? "them" : "it"}` : "";
    // On Rd alone a USB-C input gets no more than 3 A: more takes a power delivery controller that asks for it.
    const unnamed = rd.filter((f) => !f.named);
    const pd = rd.length ? `give ${list(rd.map((f) => f.rd!.id))} a power delivery controller that asks for more (spec.pdV and spec.pdA)` +
      (unnamed.length ? `, as on Rd alone a USB-C source gives ${list(unnamed.map((f) => f.rd!.id))} at most ${fmt(USBC_RD_MA)} mA` : "") : "";
    return [use + set, pd].filter(Boolean).join(", and ");
  };
  const through = order([...rated.map((r) => r.l), ...held.map((k) => k.l)]);
  const from = supply ? `from ${supply.l.id}${at}` : `through ${list(through, "or")}`;
  const side = holds.some((x) => x.kind !== "usb") ? ` (each line's spec.currentMa is read as drawn ${from}: give a part behind a regulator the current at its input)` : "";
  const verdict = need <= budget + 1e-9 ? { status: "pass" as const, said: `${fmt(need, budget)} mA with the ${POWER_MARGIN} margin, within ${of}` }
    : total <= budget + 1e-9 ? { status: "flag" as const, said: `fits ${of}, but not with the ${POWER_MARGIN} margin (${fmt(need, budget)} mA): measure the first unit at its heaviest use, or ${more(need, false)}${side}` }
    : { status: "fail" as const, said: `over ${of}: draw less, or ${more(total, true)}${side}` };
  // What a USB-C input leaves a person: its CC pins, where they say nothing the check can read; on Rd alone, a draw over
  // default USB power that only a source advertising more owes it (up to the 3 A over which it fails); and a power
  // delivery contract over 3 A, which takes a 5 A e-marked cable.
  const calls = cIns.map((l) => [l, ccCall(l)] as const).filter((x): x is readonly [BomLine, string] => !!x[1]);
  const rd = compared.filter((k) => !k.pd).map((k) => k.l), one = rd.length === 1;
  const owed = rd.length && total > DEFAULT_USB_MA + 1e-9 && total <= USBC_RD_MA + 1e-9 ? `${list(rd.map((l) => l.id))} can't tell whether a source advertises 3 A, 1.5 A or default USB power (500 mA once a host configures it, 100 mA before) on ${one ? "its" : "their"} CC pins, as ${one ? "it has" : "they have"} only Rd on them, and the parts draw ${fmt(total, DEFAULT_USB_MA, 1500, USBC_RD_MA)} mA, which a source owes ${one ? "it" : "each"} only where it advertises ${total > 1500 + 1e-9 ? "3 A" : "1.5 A or 3 A"}: a laptop's port or a weaker charger may give less, and makers seldom say what a supply advertises. Load-test the first unit on the supply it ships with and say on the product that it needs it, or give ${one ? "it" : "them"} a power delivery controller (spec.pdV and spec.pdA)` : "";
  // A power delivery contract over 5.5 V that no supply in the BOM plugs into gets what the charger a person brings
  // offers: the power rules oblige a charger to offer its voltage, and give its current, only from a rating (its PDP).
  // It is held so in front of a module the input feeds and beside a battery too, where the draw isn't read through it.
  // Where a supply is in the BOM already, a charger can't go in beside it (the check holds the draw to one supply;
  // beside a battery it reads a supply as plugging in only where it is the one supply line, says USB-C and lists 5 V);
  // the one there may be it, where it says it gives the voltage and the current asked.
  const ask = (k: Contract) => !psuLines.length ? "list the charger it ships with in the BOM (role power-supply, spec.connector USB-C, every voltage on its label in spec.outputV), or say on the product which charger it needs"
    : `say on the product which charger it needs (${cell ? "beside a battery the check reads a supply as plugging into it only where it is the one supply line, isn't a module it feeds (spec.inputV), says USB-C and lists 5 V" : "the check holds the draw to one supply, so a second can't go in the BOM"})` +
      (lone && (supply?.mA ?? 0) >= k.mA - 1e-9 && offers(outputVolts(lone).volts, k.v) ? `, or if ${lone.id} is that charger, give it spec.connector USB-C` : "");
  const charger = (k: Contract): string | undefined => {
    if (into || k.v <= 5.5) return undefined;
    const id = k.l.id, a = k.mA / 1000, v = fmt(k.v), more = k.mA > PD_CABLE_MA + 1e-9, near = ([x]: [number, number]) => offers([x], k.v);
    // With no spec.pdA it is read as asking 3 A, the most over a cable that isn't e-marked, which gives nothing that only
    // EPR gives (past about 21.05 V; SPR's programmable supply reaches 21 V over one).
    const lead = `${id} asks for ${v} V ${k.key ? `at ${fmt(a, PD_CABLE_MA / 1000)} A by power delivery (${terms(k)})` : byEpr(k.v) ? `by power delivery (${terms(k)}, read as 3 A)` : `by power delivery and gets at most 3 A over a 3 A cable (${terms(k)})`}, and no supply in the BOM plugs into it`;
    // More than 3 A at the voltage asked: from 15 V up only an EPR charger is bound to give it, by its adjustable supply.
    const none = `${MORE_3A}, so ${k.v >= 15 ? "only an EPR charger is bound to give" : "none is bound to give"} ${fmt(a, PD_CABLE_MA / 1000)} A at ${v} V${k.v >= 15 ? ", and only that way" : ""}`;
    const spr = PD_SPR.find(near), epr = PD_EPR.find(near);
    // A voltage the rules don't fix: over 20 V, only an EPR charger's adjustable supply gives it; under, many don't.
    if (!spr && !epr) return `${lead}: ` + (k.v > 20 ? `no USB-C charger offers ${v} V as a fixed voltage, as the power rules give fixed voltages up to 20 V and EPR's 28, 36 and 48 V: only an EPR charger's adjustable supply (AVS, from 15 V up to its top voltage, 28 V over 100 W, 36 V over 140 W or 48 V over 180 W) gives it, over an EPR cable (e-marked for 50 V and 5 A), to a controller that asks for EPR mode and AVS, and on any other charger ${id}'s controller gets a lower voltage or no power, by its make: ${ask(k)}, or ask for one they oblige (spec.pdV 9, 15 or 20, or 28, 36 or 48 from an EPR charger)`
      : `${v} V is not one of the fixed voltages the power rules oblige a USB-C charger to offer (5, 9, 15 and 20 V, and 28, 36 and 48 V on an EPR charger), so many don't, and ${id}'s controller then gets a lower one or no power, by its make${more ? `; and ${none}` : ""}: ${ask(k)}, or ask for one they oblige (spec.pdV 9, 15 or 20${more ? ", 20 for more than 3 A" : ""})`);
    const [x, over] = (spr ?? epr)!;
    if (x < 20 && more) return `${lead}: ${none}: ${ask(k)}, or ask for 3 A or less (spec.${k.key})`;
    // The rating it takes, read to as many decimals as keep it off the rating it must be over and 60 W (5 A at 20 V).
    const w = x * a, rating = w > over + 1e-9 ? `rated ${fmt(w, over, 60)} W or more` : `rated over ${fmt(over)} W`;
    const wire = epr ? " and that cable" : more ? " and a 5 A e-marked cable" : "";
    return `${lead}: ${epr ? `${fmt(x)} V is an EPR voltage, which the power rules oblige only an EPR charger rated over ${fmt(over)} W to offer, at up to its rating over ${fmt(x)} V (5 A at most), and only over an EPR cable (e-marked for 50 V and 5 A) to a controller that asks for EPR mode`
      : `the power rules oblige a USB-C charger to offer ${fmt(x)} V only where it is rated over ${fmt(over)} W, at up to its rating over ${fmt(x)} V (${x === 20 ? "3 A, or 5 A above 60 W over a 5 A e-marked cable" : "3 A at most"})`}, so ${id} needs one ${rating}${wire}; on a smaller one ${id}'s controller gets a lower voltage or no power, by its make: ${ask(k)}` +
      (k.key || !(w > over + 1e-9) || (compared.includes(k) && total >= PD_CABLE_MA - 1e-9) ? "" : ", or give spec.pdA, the current its controller asks for, which may take a smaller one");
  };
  const rules = asked.map((k) => [k, charger(k)] as const).filter((x): x is readonly [Contract, string] => !!x[1]);
  // A supply in the BOM gives a voltage over 20 V (by more than 5%) only by EPR, over an EPR cable, to a controller that
  // asks for EPR mode.
  // A voltage that isn't one of EPR's fixed ones comes only by its adjustable supply, to a controller that asks for it.
  const epr = into ? asked.filter((k) => byEpr(k.v)) : [];
  const eprCable = epr.map((k) => {
    const fixed = PD_EPR.some(([x]) => offers([x], k.v)), v = fmt(k.v);
    return `${k.l.id} asks for ${v} V by power delivery (spec.pdV ${String(k.l.spec.pdV).trim()}): a USB-C source gives a voltage over 20 V only by EPR, over an EPR cable (e-marked for 50 V and 5 A), to a controller that asks for EPR mode` +
      (fixed ? ": check that the cable it ships with is one" : `, and ${v} V, which isn't one of EPR's fixed 28, 36 and 48 V, only by its adjustable supply (AVS), to a controller that asks for AVS too: check that the cable it ships with is one and that ${k.l.id}'s controller asks for AVS`) + ", or load-test the first unit";
  });
  const big = asked.filter((k) => k.pd && k.mA > PD_CABLE_MA + 1e-9 && !rules.some(([r]) => r === k));
  const cable = big.map((k) => `${k.l.id} asks for ${fmt(k.mA / 1000, PD_CABLE_MA / 1000)} A by power delivery (spec.${k.key} ${String(k.l.spec[k.key!]).trim()}): a USB-C source gives more than 3 A only over a 5 A e-marked cable, and ${MORE_3A.replace("the power rules oblige a USB-C charger", "the power delivery rules oblige a charger")}, so many give at most 3 A at other voltages: check that the supply and cable it ships with give it, or load-test the first unit`);
  // An input that gives no rating leaves the draw held to the rest, and a person to check what it carries; so does
  // each of these.
  const status = verdict.status === "pass" && (unrated.length || calls.length || owed || big.length || rules.length || epr.length) ? "flag" as const : verdict.status;
  // More pieces of input than one, where a rating or a contract holds, are read as each powering the product alone,
  // carrying all it draws.
  const inLines = [...new Set([...rated.map((r) => r.l), ...compared.map((k) => k.l), ...unrated])].sort((a, b) => c.bom.lines.indexOf(a) - c.bom.lines.indexOf(b));
  const pieces = inLines.reduce((n, l) => n + (l.qtyPerUnit > 0 ? l.qtyPerUnit : 0), 0);
  const alone = (rated.length || compared.length) && pieces > 1 ? `Each piece of ${list(inLines.map((l) => (l.qtyPerUnit > 1 ? `${l.id} (${l.qtyPerUnit} to a unit)` : l.id)))} is read as powering the product alone, carrying all it draws` : "";
  // The bought lines that give no current: nothing electric in their spec, or, bought by the batch, a rating alone.
  const none = c.bom.lines.filter((l) => l.process === "buy" && !SOURCE_ROLES.includes(l.role) && !all.some((x) => x.l === l)).map((l) => l.id);
  return {
    status,
    detail: `${items}: ${fmt(total, budget)} mA, ${verdict.said}` +
      (none.length ? `. Counted as drawing none, as nothing in ${none.length > 1 ? "their" : "its"} spec says ${none.length > 1 ? "they draw" : "it draws"} current: ${list(none)}` : "") +
      (stale ? `. design.json's controllerCurrentMa is not read, as ${list(each.map((x) => x.l.id))} ${each.length > 1 ? "give their" : "gives its"} own spec.currentMa: take it out` : "") +
      (alone ? `. ${alone}` : "") +
      (unrated.length ? `. ${UNRATED(unrated)}` : "") +
      calls.map(([, x]) => `. ${x}`).join("") +
      (owed ? `. ${owed}` : "") +
      cable.map((x) => `. ${x}`).join("") +
      rules.map(([, x]) => `. ${x}`).join("") +
      eprCable.map((x) => `. ${x}`).join("") +
      notHeld.map((x) => `. ${x}`).join("") +
      (fed ? `. T${fed.slice(1)}` : "") +
      (unread ? `. T${unread.slice(1)}` : ""),
    // What the problem is about: on a flag or a fail by the draw, the lines that draw (not one that gives 0); an input
    // that gives no rating, and a USB-C input a person is asked about, alone where the draw fits.
    ...(status === "pass" ? {} : { lines: [...new Set([...(verdict.status === "pass" ? [] : each.filter((x) => x.mA > 0).map((x) => x.l.id)),
      ...order([...unrated, ...calls.map(([l]) => l), ...(owed ? rd : []), ...big.map((k) => k.l), ...rules.map(([k]) => k.l), ...epr.map((k) => k.l)])])] }),
  };
}

/** What a USB port gives on VBUS: 4.75-5.5 V, since USB-IF's VBUS Max Limit ECNs (USB 3.1's gives a host's or hub's
 * source as 4.75 V to 5.50 V in Section 11.4.2, where it was 4.75 V to 5.25 V, and sets Table 11-2's port maximum to
 * 5.50 V; USB 2.0 has one of the same name), and read as the same for a USB-C source's 5 V. A device may get less at
 * the end of its cable, and a low-power port (a bus-powered hub's) may give as little as 4.40 V (USB 2.0, Table 7-7),
 * neither of which the check takes off. */
const USB_V: [number, number] = [4.75, 5.5];
/** A voltage the parts can run from: lo to hi (the same for one fixed voltage), what gives it, the line that puts it
 * out where a part does (spec.railV), whose own rail is not its supply, and the line a part's spec.fedBy names to say
 * it runs on it (a supply, a USB-C input's contract, a line with railV, or the one power input where what comes into a
 * module is its one fixed spec.inputV; none for a USB port). */
type Rail = { lo: number; hi: number; by: string; from?: string; line?: string };
/** One item of a supplyV or a railV: a voltage, a voltage with its tolerance, or a range. */
type Said = { kind: "fixed" | "tol" | "range"; v?: number; lo: number; hi: number };
/** A supplyV or a railV read strictly: voltages ("3.3", "5 V", "12 VDC", 3V3 for 3.3 V), each with a tolerance in % or
 * V or none ("3.3 V ±5%", "3.3 +/- 0.3 V"), and ranges ("1.8-5.5", "4.5 to 5.5 V"), separated by "/", ";", "or" or a
 * comma and a space. Anything else (a current, a clock, "min", "abs max", a comma between digits, a tolerance with no
 * unit, as "12 ±10", a voltage at or under 0) leaves it unread, so a stray figure is never taken for a voltage. */
function voltsOf(x: unknown): Said[] | undefined {
  if (typeof x === "number") return x > 0 && Number.isFinite(x) ? [{ kind: "fixed", v: x, lo: x, hi: x }] : undefined;
  if (typeof x !== "string" || !x.trim()) return undefined;
  const N = "(\\d+(?:\\.\\d+)?)", U = "\\s*(?:V(?:\\s*DC)?|volts?)?";
  const range = new RegExp(`^${N}${U}\\s*(?:-|to)\\s*${N}${U}$`, "i"), tol = new RegExp(`^${N}${U}\\s*±\\s*${N}\\s*(%|V)$`, "i");
  const out: Said[] = [];
  for (const it of x.trim().replace(/[\u2013\u2014~]/g, "-").replace(/\+\/-/g, "±").split(/\s*(?:\/|;|,\s+|\s+or\s+)\s*/i)) {
    let m: RegExpMatchArray | null;
    if ((m = it.match(range))) out.push({ kind: "range", lo: Math.min(+m[1], +m[2]), hi: Math.max(+m[1], +m[2]) });
    else if ((m = it.match(tol))) {
      const v = +m[1], d = m[3] === "%" ? (v * +m[2]) / 100 : +m[2];
      out.push({ kind: "tol", v, lo: v - d, hi: v + d });
    } else if ((m = it.match(/^(\d)V(\d+)$/i))) { const v = Number(`${m[1]}.${m[2]}`); out.push({ kind: "fixed", v, lo: v, hi: v }); }
    else if ((m = it.match(new RegExp(`^${N}${U}$`, "i")))) out.push({ kind: "fixed", v: +m[1], lo: +m[1], hi: +m[1] });
    else return undefined;
  }
  return out.every((s) => s.lo > 0 && Number.isFinite(s.hi)) ? out : undefined;
}
/** What a part runs from, as bands: a range or a tolerance as given, and a voltage given alone within 5% of it. */
type Band = { lo: number; hi: number; v?: number };
const bandsOf = (said: Said[]): Band[] => said.map((s) => (s.kind === "fixed" ? { lo: 0.95 * s.v!, hi: 1.05 * s.v!, v: s.v } : { lo: s.lo, hi: s.hi }));
/** Where a rail goes past one end of a band: by what share of that end, to what voltage, and the end. */
type End = { by: number; at: number; end: number };
/** How far a rail goes past the nearest band a part runs from (0 where the whole rail is inside one): the further of
 * the two ends it goes past, and each it does, over its top (up) and under its bottom (down). */
function offBy(bands: Band[], r: Rail): { by: number; up?: End; down?: End; band: Band } {
  return bands
    .map((band) => {
      const up = r.hi > band.hi + 1e-9 ? { by: (r.hi - band.hi) / band.hi, at: r.hi, end: band.hi } : undefined;
      const down = r.lo < band.lo - 1e-9 ? { by: (band.lo - r.lo) / band.lo, at: r.lo, end: band.lo } : undefined;
      return { by: Math.max(up?.by ?? 0, down?.by ?? 0), up, down, band };
    })
    .reduce((m, x) => (x.by < m.by ? x : m));
}
/** A voltage to the mV, so 5% over 3.3 V reads 3.465, not 3.46. */
const mv = (v: number) => String(Number(v.toFixed(3)));
/** The end of a band a rail goes past, as a person reads it. */
const endOf = (over: boolean, e: End, band: Band) =>
  band.v === undefined ? `its ${over ? "top" : "bottom"}, ${mv(e.end)} V` : `${mv(e.end)} V, 5% ${over ? "over" : "under"} its ${mv(band.v)} V`;
/** A voltage as it is written, with V after it where it has none: after the voltage where a tolerance follows it. */
const volts = (v: unknown) => {
  const s = String(v ?? "").trim(), m = s.match(/^(\d+(?:\.\d+)?)(\s*(?:±|\+\/-).*)$/);
  return /\d\s*v/i.test(s) ? s : m ? `${m[1]} V${m[2]}` : `${s} V`;
};
/** A rail's voltage as a person reads it: one voltage, or lo-hi. */
const railV = (r: { lo: number; hi: number }) => (r.lo === r.hi ? `${fmt(r.lo)} V` : `${mv(r.lo)}-${mv(r.hi)} V`);
/** The rails the parts run from: each supply's one fixed voltage (a range beside it, as a charger's PPS, aside; where
 * it lists several, the one a USB-C input's contract asks of it), what comes into a supply module the input feeds (a
 * buck or boost converter: a USB-C input's contract, or the module's one fixed spec.inputV), a USB-C input's contract
 * where no supply is listed, a USB port's where design.json gives usbBudgetMa and nothing before gives one, and each
 * voltage a bought part or a board puts out for others (spec.railV: a regulator, or a Pi's or Pico's 3.3 V pin; a
 * battery's isn't read). 5 V from USB is USB_V: at a port, on a USB-C input by Rd or by power delivery at 5 V, and from
 * a supply that is a USB-C source (it says USB-C, or plugs into such an input) and gives one voltage from 4.5 to 5.5 V.
 * Power delivery's other voltages and any other supply's are read as fixed, their tolerance not read. With input
 * false, as rail-current reads them, nothing need say the voltage the power comes in at (a battery alone). */
function railsOf(c: Ctx, input = true): Rail[] | { fail: string; lines: string[] } {
  const rails: Rail[] = [];
  const all = c.bom.lines.filter((l) => l.role === "power-input").map(contractOf);
  // A contract the check can't read stops it, with why, as what that input gets isn't known.
  const unread = all.find((k): k is { fail: string; lines: string[] } => !!k && "fail" in k);
  if (unread) return { fail: `Can't run: ${unread.fail}`, lines: unread.lines };
  const asks = all.filter((k): k is Contract => !!k && !("fail" in k));
  const gets = (k: Contract) => (k.pd ? `by power delivery (spec.pdV ${String(k.l.spec.pdV).trim()})` : "on the Rd on its CC pins");
  const range = (v: number): [number, number] => (v <= 5.5 ? USB_V : [v, v]);
  const of = (k: Contract, by: (v: string) => string): Rail => { const [lo, hi] = range(k.v); return { lo, hi, by: by(railV({ lo, hi })) }; };
  const five = asks.find((k) => k.v <= 5.5);
  for (const l of c.bom.lines.filter((x) => x.role === "power-supply")) {
    // Its voltages read strictly first, so 3V3 is 3.3 V, then as label text.
    const strict = voltsOf(l.spec.outputV), shown = String(l.spec.outputV ?? "").trim(), fed = fedSupply(l);
    const out = strict?.every((s) => s.kind === "fixed") ? strict.map((s) => s.v!) : outputVolts(l).volts;
    const lists = `${l.id} (role power-supply) lists ${list(out.map((x) => `${fmt(x)} V`))} (spec.outputV ${JSON.stringify(shown)})`;
    if (out.length === 1) {
      const v = out[0], src = !fed && v >= 4.5 && v <= 5.5 ? (cSource(l) ?? (five && `read as plugging into ${five.l.id}, which takes 5 V ${gets(five)}`)) : undefined;
      rails.push(src ? { lo: USB_V[0], hi: USB_V[1], by: `${l.id}'s ${fmt(v)} V (spec.outputV), read as ${railV({ lo: USB_V[0], hi: USB_V[1] })}, what a USB-C source may give at 5 V (${src})`, line: l.id }
        : { lo: v, hi: v, by: `${l.id}'s ${fmt(v)} V (spec.outputV)`, line: l.id });
    } else if (out.length > 1 && fed) return {
      fail: `Can't run: ${lists} and is a module the input feeds (spec.inputV ${fed}), so the check can't tell which it puts out: give the voltage it is set to`,
      lines: [l.id],
    };
    else {
      const k = out.length > 1 ? asks.find((x) => offers(out, x.v)) : undefined;
      if (!k) {
        const ask = (x: Contract) => (x.pd ? `the ${fmt(x.v)} V ${x.l.id} asks for (spec.pdV ${String(x.l.spec.pdV).trim()})` : `the 5 V ${x.l.id} takes on the Rd on its CC pins`);
        const why = !shown ? `${l.id} (role power-supply) gives no spec.outputV` : !out.length ? `${l.id} (role power-supply) gives no one voltage in spec.outputV ${JSON.stringify(shown)}` : asks.length ? `${lists}, not ${list(asks.map(ask))}` : lists;
        const give = !out.length ? "the voltage it puts out, as 5.1" : asks.length ? `the voltage it is set to, or give ${list([...new Set(asks.map((x) => x.l.id))])} a spec.pdV it lists` : "the voltage it is set to, or the USB-C input it plugs into spec.pdV (or spec.cc \"Rd\" for 5 V)";
        return { fail: `Can't run: ${why}, so the check can't tell which voltage the parts get: give ${give}`, lines: [l.id] };
      }
      rails.push({ ...of(k, (v) => `the ${v} ${k.l.id} gets from ${l.id} ${gets(k)}`), line: l.id });
    }
    // A module the input feeds: what comes in is a rail inside the product too, beside what the module puts out: a
    // USB-C input's contract, or with none, the module's spec.inputV where it is one fixed voltage.
    if (fed) {
      for (const k of asks) rails.push({ ...of(k, (v) => `the ${v} a USB-C source gives ${k.l.id} ${gets(k)}, which feeds ${l.id}`), line: k.l.id });
      // Its line, for a part's spec.fedBy, is the power input where there is one.
      const inV = voltsOf(l.spec.inputV), ins = c.bom.lines.filter((x) => x.role === "power-input");
      if (!asks.length && inV?.length === 1 && inV[0].kind === "fixed") rails.push({ lo: inV[0].v!, hi: inV[0].v!, by: `the ${fmt(inV[0].v!)} V ${l.id} takes in (spec.inputV)`, ...(ins.length === 1 ? { line: ins[0].id } : {}) });
    }
  }
  if (!rails.length) for (const k of asks) rails.push({ ...of(k, (v) => `the ${v} a USB-C source gives ${k.l.id} ${gets(k)}`), line: k.l.id });
  if (!rails.length && "usbBudgetMa" in c.p) rails.push({ lo: USB_V[0], hi: USB_V[1], by: `the USB port's ${USB_V[0]}-${USB_V[1]} V (design.json's usbBudgetMa)` });
  if (!rails.length && input) return {
    fail: "Can't run: nothing says the voltage the power comes in at: no line with role power-supply, no USB-C power input the check can read (spec.cc or spec.pdV), and design.json has no usbBudgetMa. Give the supply's line role power-supply and spec.outputV, the voltage it puts out",
    lines: [],
  };
  for (const l of c.bom.lines.filter((x) => (x.process === "buy" || x.process === "pcb") && x.role !== "battery" && filled(x.spec.railV))) {
    const said = voltsOf(l.spec.railV);
    if (!said || said.some((s) => s.kind === "range")) return {
      fail: `Can't run: ${l.id}'s spec.railV ${JSON.stringify(typeof l.spec.railV === "string" ? l.spec.railV.trim() : l.spec.railV)} gives no fixed voltage the check can read: give each it puts out, as 3.3, or "3.3/1.8"`,
      lines: [l.id],
    };
    for (const s of said) rails.push({ lo: s.v!, hi: s.v!, by: `${l.id}'s ${fmt(s.v!)} V (spec.railV)`, from: l.id, line: l.id });
  }
  return rails;
}
/** What the voltage checks read of the parts: the rails (railsOf), the lines that draw (loads, what usb-power counts:
 * the supplyV of a source, a printed part or a line bought by the batch is not read), those that say what they run
 * from and the bands they run from, the line a part's spec.fedBy names, and the rails each may run on: that line's, or
 * where it names none, any but its own railV, as the BOM doesn't say which rail a part is wired to. Or why the check
 * can't run: a rail, a supplyV or a spec.fedBy it can't read. */
type Placed = { rails: Rail[]; all: BomLine[]; said: BomLine[]; bands: Map<BomLine, Band[]>; fed: (l: BomLine) => string | undefined; theirs: (l: BomLine) => Rail[] };
function placed(c: Ctx, input = true): Placed | { fail: string; lines: string[] } {
  const rails = railsOf(c, input);
  if ("fail" in rails) return rails;
  const all = loads(c.bom).map((x) => x.l), said = all.filter((l) => filled(l.spec.supplyV));
  const bad = said.filter((l) => !voltsOf(l.spec.supplyV));
  if (bad.length) return {
    fail: `Can't run: ${list(bad.map((l) => `${l.id}'s spec.supplyV ${JSON.stringify(l.spec.supplyV)}`))} ${bad.length > 1 ? "give" : "gives"} no voltage the check can read: give the voltage a part runs from, as 3.3, or the range its datasheet gives, as "1.8-3.6", and nothing else`,
    lines: bad.map((l) => l.id),
  };
  // A part's spec.fedBy names the line whose rail feeds it, not its own: a supply, a line with spec.railV, or a power
  // input that gives a rail of its own (where no supply is listed, or where it feeds a supply module).
  const fed = (l: BomLine) => (filled(l.spec.fedBy) ? String(l.spec.fedBy).trim() : undefined);
  const lost = all.filter((l) => { const f = fed(l); return f !== undefined && (f === l.id || !rails.some((r) => r.line === f)); });
  if (lost.length) return {
    fail: `Can't run: ${list(lost.map((l) => `${l.id}'s spec.fedBy ${JSON.stringify(l.spec.fedBy)}`))} ${lost.length > 1 ? "name" : "names"} no line that gives ${lost.length > 1 ? "them" : "it"} a rail: name the line whose rail feeds ${lost.length > 1 ? "each" : "it"}, other than its own: a supply (role power-supply), a line with spec.railV, or the power input, where no supply is listed or where it feeds a supply module (one with spec.inputV)`,
    lines: lost.map((l) => l.id),
  };
  const theirs = (l: BomLine) => { const f = fed(l); return rails.filter((r) => (f ? r.line === f : r.from !== l.id)); };
  return { rails, all, said, bands: new Map(said.map((l) => [l, bandsOf(voltsOf(l.spec.supplyV)!)])), fed, theirs };
}
/** Each part that says what it runs from (spec.supplyV) on a rail that gives it (placed): the rails of the line its
 * spec.fedBy names, or any rail but its own railV. Beside a battery bought for each unit, whose voltage the check
 * doesn't read, a part no rail gives is a person's call rather than a fail. */
function supplyVoltage(c: Ctx): Omit<Check, "id" | "title" | "scope"> {
  const p = placed(c);
  if ("fail" in p) return { status: "fail", detail: p.fail, ...(p.lines.length ? { lines: p.lines } : {}) };
  const { rails, all, said, bands: bands0, fed, theirs } = p;
  const shown = (l: BomLine) => `${volts(l.spec.supplyV)} (spec.supplyV ${JSON.stringify(typeof l.spec.supplyV === "string" ? l.spec.supplyV.trim() : l.spec.supplyV)})`;
  const cell = c.bom.lines.find((l) => l.role === "battery" && l.qtyPerUnit > 0);
  type Off = { l: BomLine; r: Rail } & ReturnType<typeof offBy>;
  // How far the nearest rail goes past what a part runs from, at each end it goes past, as a person reads it.
  const howFar = (x: Off) => {
    const one = (over: boolean, e: End) => `${x.r.lo === x.r.hi ? "is " : `goes ${over ? "up" : "down"} to ${mv(e.at)} V, `}${fmt(e.by * 100, 0)}% ${over ? "over" : "under"} ${endOf(over, e, x.band)}`;
    return [x.up && one(true, x.up), x.down && one(false, x.down)].filter(Boolean).join(", and ");
  };
  const railList = (x: Off) => {
    const rs = theirs(x.l), f = fed(x.l), of = f ? ` of ${f}, which feeds it (spec.fedBy),` : "";
    return rs.length > 1 ? `the rails${of} are ${list(rs.map((r) => r.by))}; the nearest, ${x.r.by}, ${howFar(x)}` : `the ${f ? `rail${of}` : "one rail"} is ${rs[0].by}, which ${howFar(x)}`;
  };
  const on = new Map<Rail, BomLine[]>(), near: Off[] = [], none: Off[] = [];
  for (const l of said) {
    const bands = bands0.get(l)!, rs = theirs(l);
    const fit = rs.find((r) => offBy(bands, r).by <= 0);
    if (fit) { on.set(fit, [...(on.get(fit) ?? []), l]); continue; }
    const best = rs.map((r) => ({ r, ...offBy(bands, r) })).reduce((m, x) => (x.by < m.by ? x : m));
    (best.by <= 0.05 + 1e-9 ? near : none).push({ l, ...best });
  }
  const unsaid = all.filter((l) => !said.includes(l)).map((l) => l.id);
  const own = (l: BomLine) => (rails.some((r) => r.from === l.id) ? `; its own spec.railV is what it puts out, not what it runs from` : "");
  // A part whose spec.fedBy names a line none of whose rails gives it, where another rail does: that line's, to name
  // instead, or one no line gives (a USB port's), for which it takes its spec.fedBy out.
  const other = (l: BomLine) => {
    const r = fed(l) && rails.find((x) => x.line !== fed(l) && x.from !== l.id && offBy(bands0.get(l)!, x).by <= 0);
    return !r ? "" : `; ${r.by} gives it, but its spec.fedBy says ${fed(l)} feeds it: ${r.line ? `if ${r.line} does, give it spec.fedBy "${r.line}"` : "if that does, take its spec.fedBy out"}`;
  };
  // What to do for the parts no rail gives, once: a 3.3 V pin only where one of them runs from 3.3 V. A part another
  // rail gives, but whose spec.fedBy names one that doesn't, is told what to give instead. A battery bought for each
  // unit may give a part, unless its spec.fedBy says what does.
  const fixOf = (xs: Off[]) => `${xs.length > 1 ? "a regulator for each that makes what it runs from in the BOM, fed from the supply, and give each its spec.railV" : "a regulator that makes it in the BOM, fed from the supply, and give its line spec.railV"}` +
    (xs.some((x) => bands0.get(x.l)!.some((b) => b.lo <= 3.3 + 1e-9 && b.hi >= 3.3 - 1e-9)) ? " (for 3.3 V, a board's 3.3 V pin will do within what it can give, which rail-current holds to its spec.railMa: the Pico datasheet recommends under 300 mA on its 3V3 pin, its most depending on the RP2040's load and VSYS)" : "");
  const celled = cell ? none.filter((x) => !fed(x.l)) : [], firm = none.filter((x) => !celled.includes(x)), lone = firm.filter((x) => !other(x.l));
  const who = (xs: Off[]) => (xs.length === none.length ? (xs.length > 1 ? "them" : "it") : list(xs.map((x) => x.l.id)));
  const parts = [
    ...none.map((x) => `${x.l.id} runs from ${shown(x.l)}, but no rail gives that: ${railList(x)}${own(x.l)}${other(x.l)}`),
    ...(celled.length ? [`${cell!.id} (role battery) may give ${who(celled)}, but its voltage falls as it drains, which the check doesn't read: check ${celled.length > 1 ? "them" : "it"}, or put ${fixOf(celled)}`] : []),
    ...(lone.length ? [`${lone.length === none.length ? "Put" : `For ${list(lone.map((x) => x.l.id))}, put`} ${fixOf(lone)}`] : []),
    ...near.map((x) => `${x.l.id} runs from ${shown(x.l)}, and the nearest rail, ${x.r.by}, ${howFar(x)}: ${[x.up && "check its datasheet's absolute maximum", x.down && "check it still works there"].filter(Boolean).join(" and ")}, or put a regulator in front of it that gives what it runs from`),
    ...(on.size ? [list([...on].map(([r, ls], i) => `${list(ls.map((l) => `${l.id} (${volts(l.spec.supplyV)})`))} ${i ? "" : "can run "}on ${r.by}`))] : []),
    ...(unsaid.length ? [`${list(unsaid)} ${unsaid.length > 1 ? "give" : "gives"} no spec.supplyV, so the voltage ${unsaid.length > 1 ? "they run" : "it runs"} from isn't checked`] : []),
  ];
  const status = firm.length ? "fail" : none.length || near.length ? "flag" : "pass";
  return {
    status,
    detail: parts.join(". "),
    ...(status === "pass" ? {} : { lines: [...none, ...near].map((x) => x.l.id) }),
  };
}

/** The most a line that puts a voltage out for other parts (spec.railV) gives them, in all, over every voltage it
 * puts out: in amps or in mA. */
const RAIL_KEYS: Keys = [["railA", 1000, "A", "0.3"], ["railMa", 1, "mA", "300"]];
/** What its maker says of a Pico's or a Pi's 3.3 V, by the line's name, short name or part number: the Pico datasheet
 * (section 2.1) recommends under 300 mA on its 3V3 pin, and Raspberry Pi gives no figure for the 3V3 pins of a Pi's
 * 40-pin header. Nothing for any other line. */
const hint = (l: BomLine) => {
  const said = [l.name, l.shortName, l.mpn].filter(Boolean).join(" ");
  return /\bpico\b/i.test(said) ? " (the Pico datasheet recommends under 300 mA on its 3V3 pin)"
    : /\braspberry pi\b|\bpi (zero|[1-5])\b/i.test(said) ? " (Raspberry Pi gives no figure for the 3V3 pins of a Pi's 40-pin header)" : "";
};
/** The current each line that puts a voltage out for other parts gives them, held to the most it gives (RAIL_KEYS)
 * with the power check's margin. A part is counted on a line where its spec.fedBy names the line, or where every rail
 * that gives what it runs from, or comes within 5% of it, is that line's. One that another rail may give too is
 * counted where that changes the verdict, and named. A line that gives no figure is flagged where a part is on it,
 * and so is one that feeds another line that puts a rail out, as what that takes in depends on what kind of regulator
 * it is, which the check doesn't read yet. */
function railCurrent(c: Ctx): Omit<Check, "id" | "title" | "scope"> {
  // What each part draws from a rail a part puts out needs no voltage the power comes in at, so a battery alone will do.
  const p = placed(c, false);
  if ("fail" in p) return { status: "fail", detail: p.fail, ...(p.lines.length ? { lines: p.lines } : {}) };
  const { rails, all, bands, fed, theirs } = p;
  const makers = [...new Set(rails.flatMap((r) => (r.from ? [r.from] : [])))].map((id) => c.bom.lines.find((l) => l.id === id)!);
  const makes = (l: BomLine) => makers.includes(l);
  const add = <T>(m: Map<string, T[]>, k: string, v: T) => m.set(k, [...(m.get(k) ?? []), v]);
  // Where each part runs: the line its spec.fedBy names, or the one line all the rails near what it runs from are.
  // A part that draws nothing of its own (spec.currentMa 0) loads no rail, so it needn't say which; a line that puts a
  // rail out needs to where another does, as it may run on that one, whatever it draws of its own.
  const on = new Map<string, BomLine[]>(), maybe = new Map<string, { l: BomLine; others: Rail[] }[]>(), unplaced: BomLine[] = [];
  for (const l of all) {
    const f = fed(l), b = bands.get(l);
    if (f) { if (makers.some((m) => m.id === f)) add(on, f, l); continue; }
    if (!b) { if (makes(l) ? makers.length > 1 : num(l.spec.currentMa) !== 0) unplaced.push(l); continue; }
    const near = theirs(l).filter((r) => offBy(b, r).by <= 0.05 + 1e-9), from = [...new Set(near.map((r) => r.from))];
    if (from.length === 1 && from[0]) add(on, from[0], l);
    else for (const id of from) if (id) add(maybe, id, { l, others: near.filter((r) => r.from !== id) });
  }
  // What each counted part draws, every piece in a unit: usb-power fails a current it can't read.
  const counted = [...new Set([...[...on.values()].flat(), ...[...maybe.values()].flat().map((x) => x.l)])];
  const unread = counted.filter((l) => !(num(l.spec.currentMa) >= 0) || typeof l.qtyPerUnit !== "number" || !(l.qtyPerUnit > 0));
  if (unread.length) return {
    status: "fail",
    detail: `Can't run: ${list(unread.map((l) => l.id))} ${unread.length > 1 ? "run" : "runs"} on a rail a part puts out, but ${unread.length > 1 ? "give" : "gives"} no spec.currentMa or qtyPerUnit the check can read, so what the rail carries can't be summed (usb-power says what to give)`,
    lines: unread.map((l) => l.id),
  };
  const mA = (l: BomLine) => num(l.spec.currentMa) * l.qtyPerUnit;
  const sum = (ls: BomLine[]) => ls.reduce((s, l) => s + mA(l), 0);
  const out: { status: "pass" | "flag" | "fail"; said: string; lines: string[] }[] = [];
  for (const m of makers) {
    const f = figureOf(m, RAIL_KEYS);
    if (f && "fail" in f) return { status: "fail", detail: `Can't run: ${f.fail}`, lines: f.lines };
    const ps = on.get(m.id) ?? [], mb = maybe.get(m.id) ?? [], head = `${m.id}'s ${list(rails.filter((r) => r.from === m.id).map((r) => railV(r)))} (spec.railV)`;
    if (!ps.length && !mb.length) { out.push({ status: "pass", said: `${head}: no part is counted on it`, lines: [] }); continue; }
    const lim = f ? f.mA : Infinity, total = sum(ps), need = total * POWER_MARGIN, need2 = (total + sum(mb.map((x) => x.l))) * POWER_MARGIN;
    // What is on it for certain, and with the margin counting what may be.
    const items = `${list(ps.map((l) => `${l.id} ${l.qtyPerUnit !== 1 ? `${fmt(l.qtyPerUnit)} x ` : ""}${fmt(num(l.spec.currentMa))} mA`))}: ${fmt(total, lim)} mA, ${fmt(need, lim)} mA with the ${POWER_MARGIN} margin`;
    // The parts that may run on it, those another same rail may give together, each group with that rail.
    const groups = [...mb.reduce((g, x) => { const k = x.others.map((r) => r.by).join("\n"); return g.set(k, [...(g.get(k) ?? []), x]); }, new Map<string, typeof mb>()).values()];
    const may = `${fmt(need2, lim)} mA with the margin counting ${groups.map((g) => `${list(g.map((x) => `${x.l.id} (${fmt(mA(x.l))} mA)`))}, which may run on it or on ${list(g[0].others.map((r) => r.by), "or")}`).join("; and ")}`;
    const what = [ps.length ? items : "", mb.length ? may : ""].filter(Boolean).join(", and ");
    // A line on it that puts out a rail of its own takes in for that what the check doesn't read yet.
    const chain = [...ps, ...mb.map((x) => x.l)].filter(makes).map((l) => l.id);
    const also = chain.length ? `. ${list(chain)} ${chain.length > 1 ? "put" : "puts"} out a rail of ${chain.length > 1 ? "their" : "its"} own, and what ${chain.length > 1 ? "they take" : "it takes"} in for it depends on what kind of regulator ${chain.length > 1 ? "each is" : "it is"}, which the check doesn't read yet: check ${m.id}'s rail gives ${chain.length > 1 ? "them" : "it"} that too` : "";
    const its = f ? `its ${fmt(f.mA)} mA (spec.${f.key})` : "";
    const them = mb.length > 1 ? "them" : "it", some = ps.length > 1 ? "some of them" : "it", their = ps.length > 1 ? "their" : "its";
    // The lines each verdict names: the ones its sentence does.
    const sure = [m.id, ...ps.map((l) => l.id), ...chain.filter((id) => ps.some((l) => l.id === id))], all3 = [m.id, ...ps.map((l) => l.id), ...mb.map((x) => x.l.id)];
    // With no figure, a rail whose parts draw nothing of their own, and that feeds no other rail, needs none.
    if (!f && (need2 > 0 || chain.length)) out.push({ status: "flag", lines: all3, said: `${head}: ${what}; but ${m.id} gives no spec.railMa, the most its rail gives other parts: give it from its datasheet${hint(m)}, or measure it${also}` });
    else if (!f) out.push({ status: "pass", lines: [], said: `${head}: ${what}, which needs no figure for what it gives` });
    else if (total > lim + 1e-9) out.push({ status: "fail", lines: sure, said: `${head}: ${items}, over ${its}: feed ${some} from another rail, or from a regulator of ${their} own (a line with spec.railV and spec.railMa)${also}` });
    else if (need > lim + 1e-9) out.push({ status: "flag", lines: sure, said: `${head}: ${items}, which fits ${its} but not with the margin: measure the first unit at its heaviest use, or feed ${some} from another rail${also}` });
    else if (need2 > lim + 1e-9) out.push({ status: "flag", lines: all3, said: `${head}: ${ps.length ? `${items}, within ${its}, but ${may}, over it` : `${may}, over ${its}`}: give ${them} spec.fedBy, the line that feeds ${mb.length > 1 ? "each" : "it"}${also}` });
    else out.push({ status: chain.length ? "flag" : "pass", lines: chain.length ? [m.id, ...chain] : [], said: `${head}: ${what}, within ${its}${also}` });
  }
  const status = out.some((x) => x.status === "fail") ? "fail" : out.some((x) => x.status === "flag") ? "flag" : "pass";
  return {
    status,
    detail: out.map((x) => x.said).join(". ") +
      (unplaced.length ? `. ${list(unplaced.map((l) => l.id))} ${unplaced.length > 1 ? "give" : "gives"} neither spec.supplyV nor spec.fedBy, so ${unplaced.length > 1 ? "none is" : "it isn't"} counted on a rail a part puts out` : ""),
    ...(status === "pass" ? {} : { lines: [...new Set(out.filter((x) => x.status !== "pass").flatMap((x) => x.lines))] }),
  };
}

/** What spec.radio says when a part has none. */
const NO_RADIO = /^\s*$|^\s*(none|no|not|n\/a|na|false|0|-)(?![a-z0-9.])/i;
/** The standards a powered product falls under, for a person to act on before selling it: a radio's, a keypad's, a
 * digital device's (one with a controller), or any electrical product's. 47 CFR 15.101 (a digital device, Part 15B)
 * and 15.212 (a modular transmitter's grant); the EU's EMC directive 2014/30/EU, radio equipment directive 2014/53/EU
 * (which takes the EMC directive's place for a radio product) and RoHS 2011/65/EU. */
function standards(c: Ctx): string {
  const given = (v: unknown) => v !== undefined && v !== null && !NO_RADIO.test(String(v).trim());
  const radio = c.bom.lines.filter((l) => given(l.spec.radio));
  // A controller by its role, or a part whose spec names its processor.
  const ctrl = c.bom.lines.filter((l) => l.role === "controller" || ["mcu", "soc"].some((k) => given(l.spec[k])));
  if (radio.length) return `${list(radio.map((l) => `${l.id} gives spec.radio (${l.spec.radio})`))}: selling it in the US needs each transmitter's own FCC ID (a module's grant: Part 15C for 2.4 GHz Wi-Fi, Bluetooth and the like, Part 15E for 5 GHz Wi-Fi, Parts 22, 24 and 27 for cellular), used as that grant allows and shown on the label, and Part 15B for the rest (a receiver above 960 MHz that sends nothing, such as GNSS, needs no grant); in the EU, the CE mark under the radio equipment directive (RED) in place of the EMC directive, and RoHS. Building one for yourself needs nothing.`;
  if (isKeypad(c)) return "A USB keyboard is an unintentional radiator: selling it in the US needs FCC Part 15B (EU: the CE mark, under the EMC directive, and RoHS). " +
    `Building one for yourself needs nothing. A pre-certified controller board${ctrl.length ? ` (${list(ctrl.map((l) => l.id))})` : ""} doesn't cover the finished product.`;
  if (ctrl.length) return `A product with a controller (${list(ctrl.map((l) => l.id))}) is a digital device, an unintentional radiator: selling it needs FCC Part 15B in the US and the CE mark in the EU (the EMC directive, and RoHS). Building one for yourself needs nothing, and a certified board inside doesn't cover the finished product. If a part has a radio (a Pico W, an ESP32), give its line spec.radio.`;
  return "With no controller it may not be a digital device under FCC Part 15B, but in the US it must not cause harmful interference (Part 15), and selling it in the EU needs the CE mark (the EMC directive, and RoHS). Building one for yourself needs nothing.";
}

// Each says its scope: "part", one part on its own, held at Design's gate, or "assembly", the parts together, held at
// Inspect's (a mating stack-up, a fit, a clearance, the power one part draws from another). The keypad's say the parts
// they hold (`holds`), so they run on a product with those parts, whatever its params are called, and on no other.
const rules: Rule[] = [
  {
    id: "bom-roles",
    title: "Every part the design needs is in the BOM",
    scope: "part",
    // Every product: design.json's requiredRoles, or a keypad's own list; any other product without one is flagged.
    needs: [],
    run: (c) => {
      const given = c.p.requiredRoles;
      const roles = typeof given === "string" ? given.split(",").map((r) => r.trim()).filter(Boolean) : [];
      if (given !== undefined && !roles.length)
        return { status: "fail", detail: `design.json's requiredRoles is ${JSON.stringify(given)}, not roles separated by commas (as in "controller,sensor,display,usb-cable")` };
      if (given === undefined && !isKeypad(c)) return {
        status: "flag",
        detail: `design.json has no requiredRoles, so nothing checks that every part the design needs is in the BOM: list there the roles of the parts it can't work without, separated by commas (as in "controller,co2-sensor,display,usb-cable")`,
      };
      // A line bought by the batch (a wire set) is there too.
      const missing = (roles.length ? roles : KEYPAD_ROLES).filter((r) => qty(c, r) === 0 && !c.bom.lines.some((l) => l.role === r && (l.qtyPerBatch ?? 0) > 0));
      // Held to a keypad's roles, it says so, and how to hold it to its own.
      const whose = roles.length ? "" : " (a keypad's roles, as design.json gives no requiredRoles: list there the roles of the parts this product can't work without, and they replace a keypad's)";
      return ok(missing.length === 0, missing.length ? `Missing: ${missing.join(", ")}${whose}` : "All required roles present");
    },
  },
  {
    id: "key-count",
    title: "Switches, sockets and keycaps match the key grid",
    scope: "part",
    holds: [KEYPAD],
    needs: ["keyRows", "keyCols"],
    run: (c) => {
      const keys = n(c, "keyRows") * n(c, "keyCols");
      const got = { switch: qty(c, "switch"), keycap: qty(c, "keycap"), socket: qty(c, "switch-socket") };
      const bad = Object.entries(got).filter(([r, q]) => q !== keys && !(r === "socket" && q === 0));
      return ok(bad.length === 0, `${keys} keys; switches ${got.switch}, keycaps ${got.keycap}, sockets ${got.socket}`);
    },
  },
  {
    id: "gpio",
    title: "Controller has a free GPIO for every directly wired key",
    scope: "part",
    holds: [...KEYS, "controller"],
    needs: ["keyRows", "keyCols", "controllerFreeGpio"],
    run: (c) => {
      const keys = n(c, "keyRows") * n(c, "keyCols");
      return ok(keys <= n(c, "controllerFreeGpio"), `${keys} keys need ${keys} GPIO; ${n(c, "controllerFreeGpio")} available`);
    },
  },
  {
    id: "usb-power",
    title: "Power draw fits the supply",
    scope: "assembly",
    // Any powered product, whatever its params are named: every line's draw, as bom.json gives it.
    needs: [],
    skip: (c) => unpowered(c) ?? batteryOnly(c),
    run: usbPower,
  },
  {
    id: "supply-voltage",
    title: "Each part has a rail at its voltage",
    scope: "assembly",
    // Any product whose parts say what they run from: each on a rail that gives it, a supply's, a USB input's or port's,
    // or one another part puts out (never its own railV).
    needs: [],
    skip: (c) => {
      // Skipped as the power check is on a product nothing powers, so the two are said together.
      if (!loads(c.bom).some((x) => filled(x.l.spec.supplyV))) return unpowered(c) ?? "no part gives spec.supplyV, the voltage it runs from";
      // A battery alone: nothing else says the voltage the power comes in at. Beside a supply, the check runs.
      const cell = batteryOnly(c) && c.bom.lines.find((l) => l.role === "battery");
      return cell ? `${cell.id} has role battery and nothing else powers the product (no line with role power-supply or power-input, none that names USB, and no usbBudgetMa), and a cell's voltage falls as it drains, which the check doesn't read yet` : undefined;
    },
    run: supplyVoltage,
  },
  {
    id: "rail-current",
    title: "Each rail a part puts out gives what its parts draw",
    scope: "assembly",
    // Any product where a bought part or a board puts a voltage out for other parts (spec.railV): a regulator, or a
    // board's 3.3 V pin.
    needs: [],
    // What a part draws from it needs no voltage the power comes in at, so it runs on a battery alone too.
    skip: (c) => (c.bom.lines.some((l) => (l.process === "buy" || l.process === "pcb") && l.role !== "battery" && filled(l.spec.railV)) ? undefined
      : unpowered(c) ?? "no bought part or board, other than a battery, gives spec.railV, a voltage it puts out for other parts"),
    run: railCurrent,
  },
  {
    id: "mx-plate",
    title: "Plate matches the MX switch standard",
    scope: "part",
    holds: [...KEYS, ["case-top", "plate"]],
    needs: ["plateCutoutMm", "plateThicknessMm", "plateTopToPcbTopMm"],
    run: (c) => {
      const cut = n(c, "plateCutoutMm"), t = n(c, "plateThicknessMm"), drop = n(c, "plateTopToPcbTopMm");
      const good = Math.abs(cut - 14.0) <= 0.05 && Math.abs(t - 1.5) <= 0.1 && Math.abs(drop - 5.0) <= 0.1;
      return ok(good, `Cutout ${cut} mm (14.0), plate ${t} mm (1.5), plate top to PCB top ${drop} mm (5.0)`);
    },
  },
  {
    id: "keys-on-pcb",
    title: "Key grid fits on the PCB",
    scope: "part",
    holds: [...KEYS, "pcb"],
    needs: ["keyCols", "keyRows", "keyPitchMm", "pcbWidthMm", "pcbEdgeToKeyMm"],
    run: (c) => {
      // The grid is centred across the board and starts pcbEdgeToKeyMm from its near edge (cad/_params.py).
      const w = n(c, "keyCols") * n(c, "keyPitchMm"), d = n(c, "keyRows") * n(c, "keyPitchMm");
      const side = (n(c, "pcbWidthMm") - w) / 2;
      const far = "pcbHeightMm" in c.p ? n(c, "pcbHeightMm") - n(c, "pcbEdgeToKeyMm") - d : Infinity;
      return ok(side >= -0.01 && far >= -0.01,
        `Grid ${w.toFixed(2)} x ${d.toFixed(2)} mm: ${side.toFixed(2)} mm to each side edge, ${n(c, "pcbEdgeToKeyMm")} mm to the near edge` +
        (Number.isFinite(far) ? `, ${far.toFixed(2)} mm left beyond it` : ""));
    },
  },
  {
    id: "controller-zone",
    title: "Controller fits beside the keys and clear of screw holes",
    scope: "assembly",
    holds: [...KEYS, "controller", "pcb"],
    needs: ["controllerLengthMm", "controllerWidthMm", "controllerCenterXMm", "controllerCenterYMm", "pcbHeightMm", "pcbWidthMm",
      "keyRows", "keyPitchMm", "pcbEdgeToKeyMm"],
    run: (c) => {
      // The controller keeps clear of the board's screw holes, where it has any.
      const holes = screwHoles(c), unsaid = HOLE_PARAMS.filter((k) => !(k in c.p));
      if (holes && unsaid.length) {
        const screws = partLines(c, "fastener-screw").map((l) => l.id), them = unsaid.length > 1 ? "them" : "it";
        return { status: "fail", detail: screws.length
          ? `Can't run: ${list(screws)} ${screws.length > 1 ? "have" : "has"} role fastener-screw, so the board may have screw holes, which the controller keeps clear of, but design.json has no ${list(unsaid)}. Add ${them}, or if the board has no holes, drop the check in rules.ts with { id: "controller-zone", off: true } and hold the controller clear of the keys with a rule of its own`
          : `Can't run: design.json gives ${list(HOLE_PARAMS.filter((k) => k in c.p))}, so the board has screw holes, which the controller keeps clear of, but not ${list(unsaid)}. Add ${them}, or if the check doesn't fit this product, drop it in rules.ts with { id: "controller-zone", off: true }` };
      }
      const pitch = n(c, "keyPitchMm"), H = n(c, "pcbHeightMm"), W = n(c, "pcbWidthMm");
      const keysTop = -H / 2 + n(c, "pcbEdgeToKeyMm") + n(c, "keyRows") * pitch;
      const y0 = n(c, "controllerCenterYMm") - n(c, "controllerWidthMm") / 2;
      const y1 = n(c, "controllerCenterYMm") + n(c, "controllerWidthMm") / 2;
      const x0 = n(c, "controllerCenterXMm") - n(c, "controllerLengthMm") / 2;
      const x1 = n(c, "controllerCenterXMm") + n(c, "controllerLengthMm") / 2;
      const holeY = H / 2 - n(c, "holeInsetMm"), holeX = W / 2 - n(c, "holeInsetMm");
      const keep = n(c, "holeKeepoutMm");
      const clearKeys = y0 >= keysTop;
      const clearHoles = !holes || [-holeX, holeX].every((hx) => {
        const dx = Math.max(x0 - hx, 0, hx - x1), dy = Math.max(y0 - holeY, 0, holeY - y1);
        return Math.hypot(dx, dy) >= keep;
      });
      const onBoard = x0 >= -W / 2 - 0.01 && x1 <= W / 2 + 0.01 && y1 <= H / 2;
      return ok(clearKeys && clearHoles && onBoard,
        `Controller y ${y0.toFixed(1)}..${y1.toFixed(1)} (keys end at ${keysTop.toFixed(2)}), x ${x0}..${x1}, ` +
        (holes ? `holes ${clearHoles ? "clear" : "too close"} (keep-out ${keep} mm)` : "no screw holes (no line with role fastener-screw, and design.json has no holeInsetMm or holeKeepoutMm)"));
    },
  },
  {
    id: "usb-reach",
    title: "USB plug can seat through the case wall",
    scope: "assembly",
    holds: [...KEYS, "pcb", "controller", CASE],
    needs: ["controllerCenterXMm", "controllerLengthMm", "caseClearanceMm", "caseWallMm", "usbMaxRecessMm", "pcbWidthMm"],
    run: (c) => {
      const edge = n(c, "pcbWidthMm") / 2 - (n(c, "controllerCenterXMm") + n(c, "controllerLengthMm") / 2);
      const recess = edge + n(c, "caseClearanceMm") + n(c, "caseWallMm");
      if (recess <= n(c, "usbMaxRecessMm")) return ok(true, `Port ${recess.toFixed(1)} mm behind the outer wall`);
      // Deeper than that, the plug's overmold goes into the opening, and the check reads their sizes.
      const sizes = ["usbOpeningWidthMm", "usbOpeningHeightMm", "usbOvermoldWidthMm", "usbOvermoldHeightMm"].filter((k) => !(k in c.p));
      if (sizes.length) return { status: "fail", detail: `Can't run: the port is ${recess.toFixed(1)} mm behind the outer wall, more than usbMaxRecessMm, so the plug's overmold must enter the opening, but design.json has no ${list(sizes)}. Add ${sizes.length > 1 ? "them" : "it"}, or if the check doesn't fit this product, drop it in rules.ts with { id: "usb-reach", off: true }` };
      const fits = n(c, "usbOpeningWidthMm") >= n(c, "usbOvermoldWidthMm") && n(c, "usbOpeningHeightMm") >= n(c, "usbOvermoldHeightMm");
      return ok(fits,
        `Port ${recess.toFixed(1)} mm behind the outer wall, so the plug's overmold must enter the opening: ` +
        `opening ${n(c, "usbOpeningWidthMm")} x ${n(c, "usbOpeningHeightMm")} mm vs overmold ${n(c, "usbOvermoldWidthMm")} x ${n(c, "usbOvermoldHeightMm")} mm`);
    },
  },
  {
    id: "lid-headroom",
    title: "Lid clears the controller and its USB connector",
    scope: "assembly",
    holds: [...KEYS, "controller", "case-top"],
    needs: ["plateTopToPcbTopMm", "lidSkinOverControllerMm", "controllerHeightAbovePcbMm", "minClearanceMm"],
    run: (c) => {
      const cavity = n(c, "plateTopToPcbTopMm") - n(c, "lidSkinOverControllerMm");
      const gap = cavity - n(c, "controllerHeightAbovePcbMm");
      return ok(gap >= n(c, "minClearanceMm"), `Cavity ${cavity.toFixed(1)} mm over a ${n(c, "controllerHeightAbovePcbMm")} mm tall controller: ${gap.toFixed(2)} mm clear`);
    },
  },
  {
    id: "socket-headroom",
    title: "Hot-swap sockets clear the tray floor",
    scope: "assembly",
    holds: [...KEYS, "switch-socket", "case-bottom"],
    needs: ["standoffHeightMm", "socketHeightMm", "minClearanceMm"],
    run: (c) => {
      const gap = n(c, "standoffHeightMm") - n(c, "socketHeightMm");
      return ok(gap >= n(c, "minClearanceMm"), `${n(c, "standoffHeightMm")} mm standoffs, ${n(c, "socketHeightMm")} mm sockets: ${gap.toFixed(2)} mm clear`);
    },
  },
  {
    id: "screw-engagement",
    title: "Screws reach the inserts without bottoming out",
    scope: "assembly",
    holds: [...KEYS, "pcb", "case-bottom", "fastener-screw", "fastener"],
    needs: ["screwLengthMm", "trayFloorMm", "standoffHeightMm", "pcbThicknessMm", "insertLengthMm", "screwHeadHeightMm", "minThreadEngagementMm"],
    run: (c) => {
      const through = n(c, "trayFloorMm") - n(c, "screwHeadHeightMm") + n(c, "standoffHeightMm") + n(c, "pcbThicknessMm");
      const engage = n(c, "screwLengthMm") - through;
      const good = engage >= n(c, "minThreadEngagementMm") && engage <= n(c, "insertLengthMm");
      return ok(good, `Counterbored head, ${through.toFixed(2)} mm to the insert, ${engage.toFixed(2)} mm of thread engaged (insert ${n(c, "insertLengthMm")} mm)`);
    },
  },
  {
    id: "insert-depth",
    title: "Heat-set inserts fit inside the bosses with a closed top",
    scope: "assembly",
    holds: [...KEYS, "fastener", "case-top"],
    needs: ["insertLengthMm", "plateTopToPcbTopMm", "minSkinOverInsertMm"],
    run: (c) => {
      const skin = n(c, "plateTopToPcbTopMm") - n(c, "insertLengthMm");
      return ok(skin >= n(c, "minSkinOverInsertMm"), `${n(c, "insertLengthMm")} mm insert in a ${n(c, "plateTopToPcbTopMm")} mm boss leaves ${skin.toFixed(1)} mm on top`);
    },
  },
  {
    id: "holes-clear-keys",
    title: "Screw bosses clear the switch housings",
    scope: "assembly",
    holds: [...KEYS, "pcb", "case-top"],
    skip: (c) => (screwHoles(c) ? undefined : NO_HOLES),
    needs: ["keyRows", "keyCols", "keyPitchMm", "pcbWidthMm", "pcbHeightMm", "pcbEdgeToKeyMm", "holeInsetMm", "plateCutoutMm", "bossOuterMm"],
    run: (c) => {
      // Each boss runs from the PCB up to the plate, beside the switches' lower housings (the plate cutout square).
      const W = n(c, "pcbWidthMm"), H = n(c, "pcbHeightMm"), pitch = n(c, "keyPitchMm"), half = n(c, "plateCutoutMm") / 2;
      const need = n(c, "bossOuterMm") / 2 + (Number(c.p.minClearanceMm) || 0);
      const keys: [number, number][] = [];
      for (let r = 0; r < n(c, "keyRows"); r++)
        for (let k = 0; k < n(c, "keyCols"); k++)
          keys.push([(k - (n(c, "keyCols") - 1) / 2) * pitch, -H / 2 + n(c, "pcbEdgeToKeyMm") + pitch * (r + 0.5)]);
      const hx = W / 2 - n(c, "holeInsetMm"), hy = H / 2 - n(c, "holeInsetMm");
      let least = Infinity;
      for (const [x, y] of [[-hx, -hy], [-hx, hy], [hx, -hy], [hx, hy]])
        for (const [kx, ky] of keys)
          least = Math.min(least, Math.hypot(Math.max(Math.abs(x - kx) - half, 0), Math.max(Math.abs(y - ky) - half, 0)));
      return ok(least >= need - 1e-6,
        `Nearest hole centre ${least.toFixed(2)} mm from a switch housing; the ${n(c, "bossOuterMm")} mm boss needs ${need.toFixed(2)} mm`);
    },
  },
  {
    id: "feet-clear-heads",
    title: "Rubber feet keep screw heads off the desk",
    scope: "assembly",
    holds: [...KEYS, "case-bottom", "feet", "fastener-screw"],
    needs: ["footHeightMm", "screwHeadHeightMm", "counterboreDepthMm"],
    run: (c) => {
      const proud = Math.max(0, n(c, "screwHeadHeightMm") - n(c, "counterboreDepthMm"));
      const gap = n(c, "footHeightMm") - proud;
      return ok(gap >= (Number(c.p.minClearanceMm) || 0),
        `Heads ${proud.toFixed(2)} mm proud of the floor (${n(c, "screwHeadHeightMm")} mm heads in ${n(c, "counterboreDepthMm")} mm counterbores); ` +
        `${n(c, "footHeightMm")} mm feet leave ${gap.toFixed(2)} mm to the desk`);
    },
  },
  {
    id: "print-walls",
    title: "Printed walls are thick enough to print",
    scope: "part",
    // Any product's: the keypad's walls where design.json gives their params, and every other printed line named for
    // a person (or for a rule of the product's rules.ts with its id, which holds its walls with walls()).
    needs: [],
    run: (c) => printWalls(c, [
      { name: "case walls", from: ["caseWallMm"], mm: n(c, "caseWallMm"), parts: printed(c, "case-top", "case-bottom"), optional: true, many: true },
      // The walls round each screw's hole in the tray's standoffs and round each insert in the lid's bosses.
      { name: "standoff walls", from: ["standoffOuterMm", "screwClearanceMm"], mm: (n(c, "standoffOuterMm") - n(c, "screwClearanceMm")) / 2, parts: screwHoles(c) || "screwClearanceMm" in c.p ? printed(c, "case-bottom") : [], fastener: true, optional: true, many: true },
      { name: "boss walls", from: ["bossOuterMm", "insertOuterMm"], mm: (n(c, "bossOuterMm") - n(c, "insertOuterMm")) / 2, parts: inserts(c) ? printed(c, "case-top") : [], fastener: true, optional: true, many: true },
    ], { id: "print-walls" }),
  },
  {
    id: "print-skins",
    title: "Printed skins are thick enough to print",
    scope: "part",
    holds: [...KEYS, CASE],
    needs: [],
    run: (c) => {
      // A printed lid's plate and skin over the controller, and over its inserts where it has them; the tray's floor
      // where design.json gives it.
      const lid = printed(c, "case-top"), unsaid = ["plateThicknessMm", "lidSkinOverControllerMm"].filter((k) => !(k in c.p));
      if (lid.length && unsaid.length) return {
        status: "fail", lines: lid.map((l) => l.id),
        detail: `Can't run: ${list(lid.map((l) => l.id))} ${lid.length > 1 ? "are" : "is"} a printed lid, whose plate and skin over the controller are held here, but design.json has no ${list(unsaid)}. Add ${unsaid.length > 1 ? "them" : "it"}, or if the check doesn't fit this product, drop it in rules.ts with { id: "print-skins", off: true }`,
      };
      return printWalls(c, [
        { name: "the plate", from: ["plateThicknessMm"], mm: n(c, "plateThicknessMm"), parts: lid },
        { name: "the skin over the controller", from: ["lidSkinOverControllerMm"], mm: n(c, "lidSkinOverControllerMm"), parts: lid },
        { name: "the skin over the inserts", from: ["plateTopToPcbTopMm", "insertLengthMm"], mm: n(c, "plateTopToPcbTopMm") - n(c, "insertLengthMm"), parts: inserts(c) ? lid : [], optional: true },
        { name: "the tray floor", from: ["trayFloorMm"], mm: n(c, "trayFloorMm"), parts: printed(c, "case-bottom"), optional: true },
      ], { skins: true, of: c.bom.lines.filter((l) => l.role === "case-top" || l.role === "case-bottom"), none: "No line with role case-top or case-bottom is printed", id: "print-skins" });
    },
  },
  {
    id: "standards",
    title: "Regulatory standards",
    scope: "part",
    needs: [],
    skip: unpoweredBom,
    run: (c) => ({ status: "flag", detail: standards(c) }),
  },
];

/** A rule in products/<slug>/rules.ts. One with the id of a built-in replaces it; `{ id, off: true }` drops it. */
export type LocalRule = Rule | { id: string; off: true };

export function runChecks(design: Design, bom: Bom, extra: LocalRule[] = []): Checks {
  const c: Ctx = {
    p: design.params, bom,
    walls: (walls, opts) => printWalls(c, walls, opts), printed: (...roles) => printed(c, ...roles),
    PRINT_WALLS, FASTENER_WALL_MM, printProcess,
  };
  const problems: Check[] = [];
  const seen = new Set<string>();
  for (const r of extra) {
    if (seen.has(r.id)) problems.push({ id: `rules:${r.id}`, title: `rules.ts: rule id "${r.id}" is used twice`, status: "fail", detail: "Give each rule its own id; a rule with a built-in's id replaces that built-in.", scope: "part" });
    seen.add(r.id);
    // rules.ts is not type-checked: a misspelt scope fails here, not read as part without a word.
    const scope = "scope" in r ? r.scope : undefined;
    if (scope !== undefined && scope !== "part" && scope !== "assembly")
      problems.push({ id: `rules:${r.id}:scope`, title: `rules.ts: rule "${r.id}" has scope ${JSON.stringify(scope)}`, status: "fail", detail: 'Give it scope "part" (one part on its own, held at Design\'s gate) or "assembly" (the parts together, held at Inspect\'s).', scope: "part" });
    // Nor is its holds: one that isn't roles fails, and the rule is held as one that names no parts.
    const holds = "holds" in r ? r.holds : undefined;
    if (holds !== undefined && !goodHolds(holds))
      problems.push({ id: `rules:${r.id}:holds`, title: `rules.ts: rule "${r.id}" has holds ${JSON.stringify(holds)}`, status: "fail", detail: 'Give it holds as a list of the BOM roles of the parts it holds, each a role or a list of roles any one of which will do (as ["lamp", ["battery", "power-supply"]]).', scope: "part" });
  }
  const local = new Map(extra.map((r) => [r.id, r]));
  const active = [...rules.map((r) => local.get(r.id) ?? r), ...extra.filter((r) => !rules.some((b) => b.id === r.id))]
    .filter((r): r is Rule => !("off" in r && r.off));
  const missing = (r: Rule) => r.needs.filter((k) => !(k in c.p));
  // A built-in's holds are its own; a rules.ts rule's only where they are roles (a bad one fails above).
  const holdsOf = (r: Rule) => (!local.has(r.id) || goodHolds(r.holds) ? r.holds : undefined);
  // A rule doesn't apply where the BOM lacks a part it holds, whatever the params; one that names no parts, where
  // design.json has none of its params; and neither where its own reading of the BOM says so (`skip`).
  const skipped: SkippedCheck[] = active.flatMap((r) => {
    const holds = holdsOf(r);
    const gone = holds && lacks(c, holds);
    if (gone) return [{ id: r.id, title: r.title, missing: [], why: gone }];
    if (!holds && r.needs.length && missing(r).length === r.needs.length) return [{ id: r.id, title: r.title, missing: missing(r) }];
    const why = r.skip?.(c);
    return why ? [{ id: r.id, title: r.title, missing: [], why }] : [];
  });
  const checks: Check[] = [
    ...problems,
    ...active.filter((r) => !skipped.some((x) => x.id === r.id)).map((r): Check => {
      const lack = missing(r);
      // A rule that says no scope (or one misspelt, which fails above) holds one part: Design's gate holds it.
      const scope: CheckScope = r.scope === "assembly" ? "assembly" : "part";
      if (!lack.length) return { id: r.id, title: r.title, ...r.run(c), scope };
      const has = r.needs.filter((k) => !lack.includes(k));
      // A built-in is dropped with { id, off: true }; a rule of rules.ts by deleting it there.
      const drop = local.has(r.id) ? "delete it from rules.ts" : `drop it in rules.ts with { id: "${r.id}", off: true }`;
      // With none of its params, it runs for the parts it holds, and says which they are.
      const what = has.length ? `design.json has ${has.join(", ")} but not ${lack.join(", ")}`
        : `the parts it holds are there (${list(heldParts(c, holdsOf(r) ?? []))}), but design.json has none of its params: ${lack.join(", ")}`;
      return {
        id: r.id, title: r.title, status: "fail",
        detail: `Can't run: ${what}. Add ${lack.length === 1 ? "it" : "them"}, or if the check doesn't fit this product, ${drop}`,
        scope,
      };
    }),
  ];
  // The rules.ts rules that say no scope, read as part: `sprue check` names them, so each gets one.
  const unscoped = [...new Set(extra.filter((r): r is Rule => !("off" in r && r.off)).filter((r) => !r.scope).map((r) => r.id))];
  return {
    slug: bom.slug,
    checks,
    failed: checks.filter((x) => x.status === "fail").length,
    flagged: checks.filter((x) => x.status === "flag").length,
    skipped,
    ...(unscoped.length ? { unscoped } : {}),
  };
}
