// The engineer checks. Each check reads design params and BOM lines and either passes, fails (the thing won't work
// or won't fit) or flags (needs a human decision), and has a scope: a part on its own, which Design's gate holds, or
// the parts together, which Inspect's holds.
// A check that names the parts it holds by their BOM roles (`holds`: the keypad's, each a keypad, its keys and its
// board, controller, case, screws or feet) runs only on a product that has them, and is skipped on any other whatever
// its params are called, so no param that shares a keypad name pulls one in but design.json's key grid, which makes a
// keypad (its key count then runs, though the BOM lost its keys); where it runs, a param it needs that the design lacks
// fails it. One that names none is skipped where the design has none of its params. Either is listed in
// checks.json `skipped`, and so is one whose own reading of the BOM says it doesn't apply (the power and standards
// checks on a product nothing says is powered), so the same list grows across products on the reference ladder; one
// with some of its params but not all fails, since that is most often a param left out, and a check that quietly
// doesn't run is how a fault gets through. A product can add its own rules in
// products/<slug>/rules.ts (export const rules: Rule[]), which run after these; a rule there with the id of
// one of these replaces it, and { id, off: true } drops it.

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
const WIRED = ["currentMa", "vf", "mcu", "soc", "gpio", "i2cAddress", "connector", "header"];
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
/** The inputs the power comes in by (role power-input): each one's rating, in mA, as its line gives it in
 * spec.ratingA or spec.ratingMa, read as powering the product alone (a USB-C port or a barrel jack, either one), so
 * each piece carries all it draws and the lowest holds; the inputs that give none (`unsaid`), which leave the draw to
 * the rest and a person to check what they carry, since a breakout's maker often rates nothing; or why a rating can't
 * be read: both keys, a figure that isn't a bare number over 0, or a line not a whole number of pieces to a unit.
 * Nothing where no line has role power-input, or where a battery is beside them, as for a supply. */
function inputRatings(c: Ctx): { rated: Figure[]; unsaid: BomLine[] } | { fail: string; lines: string[] } | undefined {
  const own = c.bom.lines.filter((l) => l.role === "power-input");
  if (!own.length || c.bom.lines.some((l) => l.role === "battery")) return undefined;
  const rated: Figure[] = [], unsaid: BomLine[] = [];
  for (const l of own) {
    const f = figureOf(l, RATING_KEYS);
    if (!f) { unsaid.push(l); continue; }
    if ("fail" in f) return f;
    const q = l.qtyPerUnit;
    if (!(Number.isInteger(q) && q >= 1)) return {
      fail: `Can't run: ${l.id} (role power-input) is ${JSON.stringify(q)} to a unit (qtyPerUnit), but the check holds each unit's draw to the inputs in it: give it the pieces in one unit, 1 or more`,
      lines: [l.id],
    };
    rated.push(f);
  }
  return { rated, unsaid };
}
const UNRATED = (ls: BomLine[]) => {
  const one = ls.length === 1;
  return `${list(ls.map((l) => l.id))} ${one ? "has" : "have"} role power-input, but ${one ? "gives" : "give"} no spec.ratingA, so the draw is not held to what ${one ? "it carries" : "they carry"}: give the most one piece ${one ? "" : "of each "}carries, in A (its maker's rating for it and the board it is on, as 3 for a 3 A USB-C breakout, or spec.ratingMa in mA), or load-test the first unit at its heaviest use`;
};

/** The peak draw of every line that draws current, summed at the supply, held to what powers the product: its supply's
 * output (spec.outputA of the line with role power-supply), the rating of the inputs it comes in by (spec.ratingA of
 * the lines with role power-input, either one powering it), design.json's usbBudgetMa, or the lowest of those given.
 * Each
 * line says its own draw in spec.currentMa (per piece, its datasheet's maximum or peak); a line that draws current by
 * its role or its spec but doesn't say how much fails, rather than counting as none. design.json's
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
  const rated = inputs?.rated ?? [], unrated = inputs?.unsaid ?? [];
  const fed = fedAt && supply ? `the rating of ${list(ins)} is not read, as ${supply.l.id} takes its power in at ${fedAt} (spec.inputV)${num(supply.l.spec.outputV) > 0 ? ` and gives it at ${String(supply.l.spec.outputV).trim()} V` : ""}: what comes in by ${list(ins, "or")} is what ${supply.l.id} draws in, not what it gives, which the check doesn't work out yet` : "";
  // A supply or an input beside a battery is not read: the cell may give the peaks they don't, and charges from them.
  const what = [psus.length ? `the output of ${list(psus)}` : "", ins.length ? `the rating of ${list(ins)}` : ""].filter(Boolean);
  const unread = cell && what.length ? `${list(what)} ${what.length > 1 ? "are" : "is"} not read beside ${cell.id} (role battery), which may give the peaks ${many ? "they don't" : "it doesn't"} and charges from ${many ? "them" : "it"}` : "";
  if (!supply && !("usbBudgetMa" in c.p)) return {
    status: "fail",
    detail: `Can't run: ${poweredBy(c)}, so the product is powered, but design.json has no usbBudgetMa, the mA its USB port gives (${USB_BUDGETS}), and ${unread ? `${unread}. Add usbBudgetMa if a USB port powers it too, or drop the check in rules.ts with { id: "usb-power", off: true } and hold the battery and its supply with a rule of its own` : `no line has role power-supply. Add usbBudgetMa, or give the line of the supply that powers it role power-supply and spec.outputA, the amps it puts out; or if one figure doesn't hold its supply (a battery, a USB-C power delivery contract, several rails), drop the check in rules.ts with { id: "usb-power", off: true } and check its supply with a rule of its own, as Ponder's power-budget holds its 5.1 V 3 A adapter and its USB-C input`}`,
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
  // What holds the draw: the lowest of the figures given, the port's budget, the supply's output and the input's rating;
  // where two or more are the same, each of them. The others are named beside it.
  const volts = supply ? num(supply.l.spec.outputV) : NaN, at = volts > 0 ? ` at its ${String(supply!.l.spec.outputV).trim()} V` : "";
  const given = (f: Figure) => `spec.${f.key} ${String(f.l.spec[f.key]).trim()}`;
  type Held = { kind: "supply" | "input" | "usb"; mA: number; full: string; too: string; field: string };
  const figures: Held[] = [
    ...(usb !== undefined ? [{ kind: "usb" as const, mA: usb, full: `the ${fmt(usb)} mA of design.json's usbBudgetMa`, too: "", field: "usbBudgetMa" }] : []),
    ...(supply ? [{ kind: "supply" as const, mA: supply.mA, full: `the ${fmt(supply.mA)} mA ${supply.l.id} gives${at} (${given(supply)})`, too: `${supply.l.id} gives too${at} (${given(supply)})`, field: `${supply.l.id}'s spec.${supply.key}` }] : []),
    ...rated.map((r) => ({ kind: "input" as const, mA: r.mA, full: `the ${fmt(r.mA)} mA ${r.l.id} is rated for (${given(r)})`, too: `${r.l.id} is rated for too (${given(r)})`, field: `${r.l.id}'s spec.${r.key}` })),
  ];
  const budget = Math.min(...figures.map((x) => x.mA)), holds = figures.filter((x) => x.mA === budget);
  const others = figures.filter((x) => x.mA !== budget).sort((a, b) => a.mA - b.mA);
  const of = holds[0].full + (holds.length > 1 ? `, which ${list(holds.slice(1).map((x) => x.too))}` : "") + (others.length ? `, under ${list(others.map((x) => x.full))}` : "");
  // What to change: each figure the draw is over, the supply, the input or the port; the lines read as drawn at the
  // supply's side, or through the input.
  const ORDER = ["supply", "input", "usb"];
  const over = (x: number) => figures.filter((f) => x > f.mA + 1e-9).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const more = (x: number) => {
    const o = over(x), kinds = ORDER.filter((k) => o.some((f) => f.kind === k));
    const n = (k: string) => o.filter((f) => f.kind === k).length;
    if (kinds.length === 1 && kinds[0] === "usb") return "design for a port that gives more";
    if (kinds.length === 1 && kinds[0] === "input") return `use ${n("input") > 1 ? "inputs" : "an input"} rated for more`;
    if (kinds.length === 1) return "use a supply that gives more";
    return `use ${list(kinds.map((k) => (k === "supply" ? "a supply" : k === "usb" ? "a port" : n("input") > 1 ? "inputs" : "an input")))} that give more`;
  };
  const set = (x: number) => `set ${list(over(x).map((f) => f.field))} to ${over(x).length > 1 ? "them" : "it"}`;
  const from = supply ? `from ${supply.l.id}${at}` : `through ${list(rated.map((r) => r.l.id), "or")}`;
  const side = holds.some((x) => x.kind !== "usb") ? ` (each line's spec.currentMa is read as drawn ${from}: give a part behind a regulator the current at its input)` : "";
  const verdict = need <= budget + 1e-9 ? { status: "pass" as const, said: `${fmt(need, budget)} mA with the ${POWER_MARGIN} margin, within ${of}` }
    : total <= budget + 1e-9 ? { status: "flag" as const, said: `fits ${of}, but not with the ${POWER_MARGIN} margin (${fmt(need, budget)} mA): measure the first unit at its heaviest use, or ${more(need)}${side}` }
    : { status: "fail" as const, said: `over ${of}: draw less, or ${more(total)} and ${set(total)}${side}` };
  // An input that gives no rating leaves the draw held to the rest, and a person to check what it carries.
  const status = verdict.status === "pass" && unrated.length ? "flag" as const : verdict.status;
  // More pieces of input than one, where a rating holds, are read as each powering the product alone, carrying all it
  // draws.
  const inLines = [...rated.map((r) => r.l), ...unrated].sort((a, b) => c.bom.lines.indexOf(a) - c.bom.lines.indexOf(b));
  const pieces = inLines.reduce((n, l) => n + (l.qtyPerUnit > 0 ? l.qtyPerUnit : 0), 0);
  const alone = rated.length && pieces > 1 ? `Each piece of ${list(inLines.map((l) => (l.qtyPerUnit > 1 ? `${l.id} (${l.qtyPerUnit} to a unit)` : l.id)))} is read as powering the product alone, carrying all it draws` : "";
  // The bought lines that give no current: nothing electric in their spec, or, bought by the batch, a rating alone.
  const none = c.bom.lines.filter((l) => l.process === "buy" && !SOURCE_ROLES.includes(l.role) && !all.some((x) => x.l === l)).map((l) => l.id);
  return {
    status,
    detail: `${items}: ${fmt(total, budget)} mA, ${verdict.said}` +
      (none.length ? `. Counted as drawing none, as nothing in ${none.length > 1 ? "their" : "its"} spec says ${none.length > 1 ? "they draw" : "it draws"} current: ${list(none)}` : "") +
      (stale ? `. design.json's controllerCurrentMa is not read, as ${list(each.map((x) => x.l.id))} ${each.length > 1 ? "give their" : "gives its"} own spec.currentMa: take it out` : "") +
      (alone ? `. ${alone}` : "") +
      (unrated.length ? `. ${UNRATED(unrated)}` : "") +
      (fed ? `. T${fed.slice(1)}` : "") +
      (unread ? `. T${unread.slice(1)}` : ""),
    // What the problem is about: on a flag or a fail by the draw, the lines that draw (not one that gives 0); and an
    // input that gives no rating, alone where the draw fits.
    ...(status === "pass" ? {} : { lines: [...(verdict.status === "pass" ? [] : each.filter((x) => x.mA > 0).map((x) => x.l.id)), ...unrated.map((l) => l.id)] }),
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
