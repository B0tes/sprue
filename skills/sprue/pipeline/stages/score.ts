// Scores a pipeline run against the reference product's answer key (docs/pipeline.md).

import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { batchNeed, DESIGN_WORDS, errorText, inProduct, linkFrom, outsideProduct, realPath } from "../io.ts";
import { inputsHash, type Reads } from "../pcb/fresh.ts";
import { ORDER_DIR, orderStaleness, specProblems, type BoardJson } from "../pcb/order.ts";
import type { Bom, Checks, FaultsReport, Quotes, Reference, Score, SystemCheck } from "../types.ts";
import { readBox } from "./check.ts";

/** A printed part's mesh (a binary STL), read the way trimesh's `split(only_watertight=False, repair=False)` and its
 * signed volume see it: every edge is shared by exactly two faces that run it in opposite directions (the surface is
 * closed and wound one way), and the faces joined through their edges make one body of positive volume. Counting
 * edges alone passes a part with a sealed void inside: the void is a second closed shell, wound the other way, so its
 * volume is negative. Vertices are welded on a 1 µm grid, and a face with two of its vertices welded together (the
 * slivers OpenCascade writes at a sphere's pole or a cone's tip) is dropped first, where trimesh keeps it and calls
 * the mesh open. */
/** A mesh's audit: one closed body or why not, and once its surface is closed, its bodies, volume and size (the
 * extent of its vertices along x, y and z, in mm: what a shop's viewer shows). */
export type MeshAudit = { ok: boolean; detail: string; bodies?: number; volumeCm3?: number; bboxMm?: [number, number, number] };
// One audit per file as it is: status asks it of each STL twice (its row and the gate).
const audited = new Map<string, MeshAudit>();

export function meshAudit(path: string): MeshAudit {
  const st = statSync(path), key = `${resolve(path)}:${st.mtimeMs}:${st.size}`;
  const was = audited.get(key);
  if (was) return was;
  const a = auditMesh(path);
  audited.set(key, a);
  return a;
}

function auditMesh(path: string): MeshAudit {
  const buf = readFileSync(path);
  const tris = buf.length >= 84 ? buf.readUInt32LE(80) : -1;
  if (tris < 0 || buf.length !== 84 + tris * 50) return { ok: false, detail: "not a binary STL (its size does not match its triangle count)" };
  const ids = new Map<string, number>(), pts: number[][] = [];
  const vertex = (o: number) => {
    const p = [0, 4, 8].map((d) => buf.readFloatLE(o + d));
    const key = p.map((x) => Math.round(x * 1e3)).join(",");
    let i = ids.get(key);
    if (i === undefined) ids.set(key, (i = pts.push(p) - 1));
    return i;
  };
  const faces: number[][] = [];
  for (let t = 0; t < tris; t++) {
    const base = 84 + t * 50 + 12;
    const v = [vertex(base), vertex(base + 12), vertex(base + 24)];
    if (v[0] !== v[1] && v[1] !== v[2] && v[0] !== v[2]) faces.push(v); // a sliver with two vertices welded has no edges
  }
  if (!faces.length) return { ok: false, detail: "the mesh has no faces" };
  // Each edge (keyed by its two vertices, low one first): the faces that use it, and how many run it low to high.
  const nv = pts.length, edges = new Map<number, { faces: number[]; up: number }>();
  faces.forEach((v, f) => {
    for (let i = 0; i < 3; i++) {
      const a = v[i], b = v[(i + 1) % 3];
      const key = a < b ? a * nv + b : b * nv + a;
      const e = edges.get(key);
      if (e) e.faces.push(f);
      else edges.set(key, { faces: [f], up: 0 });
      if (a < b) edges.get(key)!.up++;
    }
  });
  // The shells: faces joined through shared edges (union-find, iterative, so a long mesh can't overflow the stack).
  const parent = Int32Array.from(faces, (_, i) => i), size = new Int32Array(faces.length).fill(1);
  const root = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const join = (a: number, b: number) => {
    let [x, y] = [root(a), root(b)];
    if (x === y) return;
    if (size[x] < size[y]) [x, y] = [y, x];
    parent[y] = x;
    size[x] += size[y];
  };
  let open = 0, crowded = 0, turned = 0;
  for (const e of edges.values()) {
    if (e.faces.length === 1) open++;
    else if (e.faces.length > 2) crowded++;
    else if (e.up !== 1) turned++;
    for (const f of e.faces.slice(1)) join(f, e.faces[0]);
  }
  const s = (n: number) => (n === 1 ? "" : "s");
  const problems = [
    open && `${open} open edge${s(open)}, so the surface has a hole`,
    crowded && `${crowded} edge${s(crowded)} shared by more than two faces, where surfaces touch or cross`,
    turned && `${turned} edge${s(turned)} run the same way by both of ${turned === 1 ? "its" : "their"} faces, so some faces are turned inside out`,
  ].filter(Boolean);
  if (problems.length) return { ok: false, detail: `the mesh is not one closed surface: ${problems.join("; ")}` };
  // Signed volume of each shell (the sum of the tetrahedra from the origin to each face), in cm3.
  const vol = new Map<number, number>();
  faces.forEach(([a, b, c], f) => {
    const [p, q, r] = [pts[a], pts[b], pts[c]];
    const v = (p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6000;
    vol.set(root(f), (vol.get(root(f)) ?? 0) + v);
  });
  const shells = [...vol.values()], total = shells.reduce((x, y) => x + y, 0);
  const bodies = shells.filter((v) => v > 0).length, inward = shells.length - bodies;
  const cm3 = (v: number) => `${Math.abs(v) < 0.1 ? Math.abs(v).toPrecision(2) : Math.abs(v).toFixed(1)} cm3`;
  // A loop, not Math.max(...), which a large mesh's vertices would overflow the stack with.
  const span = (k: number) => {
    let lo = Infinity, hi = -Infinity;
    for (const p of pts) { if (p[k] < lo) lo = p[k]; if (p[k] > hi) hi = p[k]; }
    return Math.round((hi - lo) * 1000) / 1000;
  };
  const at = { bodies, volumeCm3: Math.round(total * 1000) / 1000, bboxMm: [span(0), span(1), span(2)] as [number, number, number] };
  if (!bodies) return { ok: false, detail: `the mesh is inside out: its faces point inwards (${cm3(total)} enclosed)`, ...at };
  if (inward) return { ok: false, detail: `${inward} closed shell${s(inward)} inside the part face${inward === 1 ? "s" : ""} inwards: a sealed void (${shells.filter((v) => v <= 0).map(cm3).join(", ")}), which traps resin or powder and is usually a modelling mistake`, ...at };
  if (bodies > 1) return { ok: false, detail: `${bodies} separate bodies in one part file (${shells.map(cm3).join(", ")}): print them as separate parts, or join them`, ...at };
  return { ok: true, detail: `one closed body of ${cm3(total)}, each edge shared by two faces`, ...at };
}

/** Why a print's mesh and the volume its price is worked out from (the BOM line's `spec.volumeCm3`, typed from the
 * same `sprue cad` run) do not describe one part, or nothing if they agree within 1% or 0.05 cm3, whichever is more.
 * The mesh is OpenCascade's tessellation of the solid whose exact volume `sprue cad` prints, so they differ by a few
 * thousandths of a cm3 on curved parts; an edit to the CAD that was exported but never copied into the BOM differs
 * by far more. */
export function volumeMismatch(meshCm3: number | undefined, specCm3: unknown): string | undefined {
  // A line with no volume (none, "", 0) is the checks' to report: it can't be quoted.
  if (meshCm3 === undefined || !specCm3) return undefined;
  // Read as the quote reads it (adapters/fab.ts: Number(spec.volumeCm3)), so "5" is checked as the 5 it is priced at,
  // and "  " as the 0 it would be.
  const spec = Number(specCm3);
  if (!Number.isFinite(spec)) return `spec.volumeCm3 (${JSON.stringify(specCm3)}) is not a number`;
  if (Math.abs(meshCm3 - spec) <= Math.max(0.05, Math.abs(spec) * 0.01)) return undefined;
  const cm3 = (v: number) => `${v.toFixed(2)} cm3`;
  return `the mesh holds ${cm3(meshCm3)} but bom.json prices ${cm3(spec)} (spec.volumeCm3)`;
}

/** Why a print's mesh and the size its BOM line gives (`spec.bboxMm`, copied from the same `sprue cad` run, which the
 * wall checks read JLC3DP's figures by) are not one part's, or nothing if each side agrees within 0.1 mm (`sprue cad`
 * prints them to 0.1 mm). A line with no size is the wall checks' to report. */
export function sizeMismatch(meshMm: [number, number, number] | undefined, specMm: unknown): string | undefined {
  if (meshMm === undefined || specMm === undefined || specMm === "") return undefined;
  const box = readBox(specMm);
  if (!box) return `spec.bboxMm (${JSON.stringify(specMm)}) is not a size in mm (as in "66.8 x 99.8 x 6.6")`;
  if (box.every((x, i) => Math.abs(x - meshMm[i]) <= 0.1 + 1e-9)) return undefined;
  return `the mesh is ${meshMm.map((x) => x.toFixed(1)).join(" x ")} mm but bom.json gives ${box.join(" x ")} mm (spec.bboxMm)`;
}

/** The board's own audit (pcb/drc.json, written with the zip) is ok if it found no errors, every net is joined, and it
 * is of the board as it is now (the board code, the params, what it read of design.json and bom.json, the PCB kit and
 * the read-back have not changed since). */
export function drcAudit(dir: string): { ok: boolean; detail: string } {
  const path = join(dir, "pcb", "drc.json");
  if (!existsSync(path)) return { ok: false, detail: "no pcb/drc.json: run sprue pcb" };
  try {
    const drc = JSON.parse(readFileSync(path, "utf8")) as { inputs?: string; reads?: Reads; errors?: string[]; nets?: Record<string, { connected?: boolean }> };
    const errors = drc.errors ?? ["pcb/drc.json lists no errors field"];
    const open = Object.entries(drc.nets ?? {}).filter(([, n]) => !n.connected).map(([name]) => name);
    if (errors.length) return { ok: false, detail: `our DRC found ${errors.length} error${errors.length === 1 ? "" : "s"}: ${errors[0]}` };
    if (open.length) return { ok: false, detail: `net${open.length === 1 ? "" : "s"} not connected: ${open.join(", ")}` };
    if (drc.inputs !== inputsHash(dir, drc.reads)) return { ok: false, detail: "pcb/drc.json is of an earlier board (the board code, what it reads of design.json or bom.json, or the PCB kit changed): run sprue pcb" };
    return { ok: true, detail: "our DRC, at least as strict as JLCPCB's, PCBWay's, OSH Park's and Aisler's 2-layer limits: 0 errors, every net connected" };
  } catch {
    return { ok: false, detail: "pcb/drc.json is not readable: run sprue pcb" };
  }
}

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

export { inProduct };

const stat = (path: string) => {
  try {
    return statSync(path);
  } catch {
    return undefined;
  }
};

/** Whether a BOM line is the board: a PCB line (by its process or its role), any line whose file is in pcb/, however
 * its path is written and through any link, or one whose file is a copy of a file there, such as the zip. Its file
 * goes only through the board's gates (gerbersAudit), which pass nothing but the zip the read-back read. */
export function isBoardLine(dir: string, l: { process?: string; role?: string; file?: string }): boolean {
  if (!l.file) return false;
  if (l.process === "pcb" || l.role === "pcb" || inProduct(dir, l.file).startsWith("pcb/")) return true;
  const file = resolve(dir, l.file), pcb = join(dir, "pcb"), size = stat(file)?.isFile() ? stat(file)!.size : -1;
  if (size < 0 || !existsSync(pcb)) return false;
  return readdirSync(pcb).some((f) => stat(join(pcb, f))?.isFile() && stat(join(pcb, f))!.size === size && sha256(join(pcb, f)) === sha256(file));
}

/** The read-back (pcb/readback.json, written by pipeline/pcb/readback.py) is ok if it passed, read the zip and the
 * netlist that are in pcb/ now (by their sha256), and carries the audit's fingerprint. `zip` is the zip a BOM line
 * names, when there is one, which must be the one read back. With `selfTest` (what `sprue score` and `package` ask) its
 * self-test must have run and passed too: `sprue cad` reads the zip back without one. */
export function readbackAudit(dir: string, zip?: string, { selfTest = false } = {}): { ok: boolean; detail: string } {
  const path = join(dir, "pcb", "readback.json");
  const again = "run sprue verify";
  if (!existsSync(path)) return { ok: false, detail: `no pcb/readback.json, so nothing but our own code has read the files: ${again} (it needs gerbonara and shapely)` };
  try {
    const rb = JSON.parse(readFileSync(path, "utf8")) as {
      inputs?: string; ok?: boolean; errors?: string[]; selfTest?: { ok?: boolean; ran?: boolean };
      files?: { zip?: { name?: string; sha256?: string }; netlist?: { name?: string; sha256?: string } };
    };
    const drc = existsSync(join(dir, "pcb", "drc.json")) ? (JSON.parse(readFileSync(join(dir, "pcb", "drc.json"), "utf8")) as { inputs?: string }) : {};
    const errors = rb.errors ?? ["pcb/readback.json lists no errors field"];
    if (errors.length) return { ok: false, detail: `the read-back found ${errors.length} error${errors.length === 1 ? "" : "s"}: ${errors[0]}` };
    if (rb.selfTest?.ran === false) return { ok: false, detail: `the read-back's self-test could put no fault into this board, so its pass is not shown to mean anything here: report it` };
    if (rb.selfTest && !rb.selfTest.ok) return { ok: false, detail: `the read-back's self-test failed, so its pass proves nothing: see pcb/readback.json` };
    if (!rb.ok) return { ok: false, detail: "pcb/readback.json does not say it passed" };
    if (rb.inputs !== drc.inputs) return { ok: false, detail: `pcb/readback.json is of an earlier board than pcb/drc.json: ${again}` };
    for (const f of [rb.files?.zip, rb.files?.netlist]) {
      const file = f?.name ? join(dir, "pcb", f.name) : "";
      if (!file || !existsSync(file) || sha256(file) !== f!.sha256) return { ok: false, detail: `pcb/${f?.name ?? "?"} is not the file the read-back read: ${again}` };
    }
    // The very file a BOM line names, not one of the same name elsewhere (an old revision, another board's).
    const read = `pcb/${rb.files!.zip!.name}`;
    if (zip && inProduct(dir, zip) !== read) return { ok: false, detail: `bom.json names ${zip}, and the read-back read ${read}, the board's zip: name ${read} in bom.json` };
    if (selfTest && !rb.selfTest) return { ok: false, detail: `the read-back's self-test has not run on this zip, so its pass is not shown to mean anything here: ${again}` };
    return { ok: true, detail: `the read-back (gerbonara and shapely on the zip and the netlist) finds the nets design.json means${rb.selfTest ? ", and its self-test catches each fault put in" : ""}` };
  } catch {
    return { ok: false, detail: `pcb/readback.json is not readable: ${again}` };
  }
}

/** The firmware in the loop (firmware/fil.json, written by `sprue verify`): a run of the board's own firmware (the
 * code.py sprue pcb wrote for its keys, board.json `firmwareCode`) that failed on this zip (by their sha256)
 * refuses the zip, since the copper does not give the keys their codes, until either changes; rebuilding the same
 * board does not clear it, and neither does a code.py of the user's own, whose run (fil.json `yours`) is the code's
 * and refuses nothing here. One that passed on them, for this board's fingerprint, says so. None, or one of other
 * files, refuses nothing (it needs the emulator, fetched once), and the detail says to run it; with `required` (what
 * `sprue score` and `package` ask) it refuses the zip, since a keypad's board is not verified until its firmware has
 * run on it, and fil.json's `ok` holds only when the run's self-test caught each wiring fault too. A board with no keys (board.json `firmware`) has no firmware to check. */
export function firmwareAudit(dir: string, { required = false } = {}): { ok: boolean; detail: string } {
  const path = join(dir, "firmware", "fil.json"), board = join(dir, "pcb", "board.json");
  let own: string | undefined;
  try {
    const b = existsSync(board) ? (JSON.parse(readFileSync(board, "utf8")) as { firmware?: unknown; firmwareCode?: { sha256?: string } | null }) : {};
    if (!Array.isArray(b.firmware) || !b.firmware.length || !b.firmwareCode?.sha256) return { ok: true, detail: "" };
    own = b.firmwareCode.sha256;
  } catch {
    return { ok: false, detail: "pcb/board.json is not readable: run sprue pcb" };
  }
  const notRun = (detail: string) => (required ? { ok: false, detail: `${detail}: run sprue verify, which runs it, until it ends VERIFIED` } : { ok: true, detail: `${detail} (sprue verify runs it)` });
  if (!existsSync(path)) return notRun("the board's firmware has not been run on that copper yet");
  try {
    const fil = JSON.parse(readFileSync(path, "utf8")) as { inputs?: string; ok?: boolean; errors?: string[]; firmware?: { sha256?: string }; netlist?: { zip?: string; zipSha256?: string }; selfTest?: { ok?: boolean } };
    const drc = existsSync(join(dir, "pcb", "drc.json")) ? (JSON.parse(readFileSync(join(dir, "pcb", "drc.json"), "utf8")) as { inputs?: string }) : {};
    const zip = fil.netlist?.zip ? join(dir, "pcb", fil.netlist.zip) : "";
    const same = fil.firmware?.sha256 === own && !!zip && existsSync(zip) && fil.netlist?.zipSha256 === sha256(zip);
    if (same && !fil.ok) return { ok: false, detail: `the board's firmware, run on the copper read back, ${fil.errors?.length ? `found: ${fil.errors[0]}` : "failed: see firmware/fil.json"}` };
    if (!same || fil.inputs !== drc.inputs) return notRun("firmware/fil.json is of an earlier board, zip or firmware, so the board's firmware has not been run on this zip's copper");
    return { ok: true, detail: `the board's firmware, run on that copper, types each key's code${fil.selfTest?.ok ? ", and its self-test catches each wiring fault put in" : ""}` };
  } catch {
    return { ok: false, detail: "firmware/fil.json is not readable: run sprue verify" };
  }
}

/** Whether `sprue package` ships firmware/code.py with the board: only the code.py `sprue pcb` wrote for this
 * board (board.json `firmwareCode`, by its sha256), or one of the user's own whose run on this very zip's copper passed
 * (fil.json `yours`). An edited or older code.py, or one whose run failed, stays out, and `detail` says why. `ok` is
 * false with no detail for a board with no keys. */
export function firmwareShips(dir: string): { ok: boolean; detail: string } {
  const code = join(dir, "firmware", "code.py"), board = join(dir, "pcb", "board.json"), path = join(dir, "firmware", "fil.json");
  try {
    const b = existsSync(board) ? (JSON.parse(readFileSync(board, "utf8")) as { firmware?: unknown; firmwareCode?: { file?: string; sha256?: string } | null }) : {};
    if (!Array.isArray(b.firmware) || !b.firmware.length) return { ok: false, detail: "" };
    if (!existsSync(code)) return { ok: false, detail: "there is no firmware/code.py: run sprue pcb, which writes it" };
    const have = sha256(code);
    if (b.firmwareCode?.sha256 === have) return { ok: true, detail: "the firmware sprue pcb wrote for this board" };
    const fil = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { ok?: boolean; yours?: { ok?: boolean; sha256?: string }; netlist?: { zip?: string; zipSha256?: string } }) : {};
    const zip = fil.netlist?.zip ? join(dir, "pcb", fil.netlist.zip) : "";
    if (fil.ok && fil.yours?.ok && fil.yours.sha256 === have && zip && existsSync(zip) && fil.netlist?.zipSha256 === sha256(zip))
      return { ok: true, detail: "your firmware/code.py, which the firmware run passed on this zip" };
    // One that still says sprue pcb wrote it, for this product, is the board's to write again: sprue verify and sprue
    // pcb put theirs over it (pcb.ts's ours()). One that names another product is the user's, and is kept.
    const text = readFileSync(code, "utf8"), slug = basename(resolve(dir));
    if (["sprue", "distinta"].some((cli) => text.includes(`\`${cli} pcb ${slug}\` wrote it`)))
      return { ok: false, detail: "firmware/code.py was edited but still says sprue pcb wrote it, so sprue verify and sprue pcb write the board's over it and the edit is lost: take that line out to keep it as yours (sprue verify then tests it), or run sprue pcb to put the board's back" };
    return {
      ok: false,
      detail: `firmware/code.py is not the one sprue pcb wrote for this board (it was edited, or is of an earlier board), and no firmware run passed it on this zip: run sprue verify to test yours${b.firmwareCode?.file === "firmware/code.sprue.py" ? ", or copy firmware/code.sprue.py over it" : ", or sprue pcb to write the board's again"}`,
    };
  } catch {
    return { ok: false, detail: "pcb/board.json or firmware/fil.json is not readable: run sprue verify" };
  }
}

/** A Gerber package is ok if the board's own audit passed and is current, the read-back of the very files in the
 * zip passed too, no run of the firmware on that copper failed, and bom.json and design.json give one board to order
 * from it (specProblems, which fails `sprue verify`'s order layer). With `selfTest` (what `sprue score` and `package` ask) the
 * read-back's self-test must have passed on this zip, and for a keypad its firmware's run too. */
export function gerbersAudit(dir: string, zip?: string, { selfTest = false } = {}): { ok: boolean; detail: string } {
  const a = drcAudit(dir);
  if (!a.ok) return a;
  const r = readbackAudit(dir, zip, { selfTest });
  if (!r.ok) return r;
  const f = firmwareAudit(dir, { required: selfTest });
  if (!f.ok) return f;
  const boardPath = join(dir, "pcb", "board.json");
  try {
    const spec = existsSync(boardPath) ? specProblems(dir, JSON.parse(readFileSync(boardPath, "utf8")) as BoardJson) : [];
    if (spec.length) return { ok: false, detail: `bom.json and design.json do not give one board to order, so sprue verify does not pass it: ${spec.join("; ")}` };
  } catch {
    return { ok: false, detail: "pcb/board.json, bom.json or design.json is not readable: run sprue pcb" };
  }
  return { ok: true, detail: `Gerbers and drill files; ${a.detail}, and ${r.detail}${f.detail ? `; ${f.detail}` : ""} (not a fab's own check)` };
}

/** What pcb/verify.json says of the board in pcb/ now: its status ("verified", "failed" or "unverified") while it is
 * of this board (its inputs are drc.json's, which are still the board's), and "verified" only while package would
 * take the zip it passed (gerbersAudit, with the self-tests, the firmware's run and the board bom.json orders) and the
 * order folder it wrote is there and of this board and order (orderStaleness); else "stale". Undefined with none. */
export function verifyState(dir: string): string | undefined {
  const path = join(dir, "pcb", "verify.json"), drcPath = join(dir, "pcb", "drc.json");
  if (!existsSync(path)) return undefined;
  try {
    const v = JSON.parse(readFileSync(path, "utf8")) as { status?: string; inputs?: string; zip?: { name?: string } | null; order?: unknown };
    const drc = existsSync(drcPath) ? (JSON.parse(readFileSync(drcPath, "utf8")) as { inputs?: string; reads?: Reads }) : undefined;
    if (!drc || v.inputs !== drc.inputs || inputsHash(dir, drc.reads) !== drc.inputs) return "stale";
    if (v.status === "verified" && !(v.zip?.name && gerbersAudit(dir, `pcb/${v.zip.name}`, { selfTest: true }).ok)) return "stale";
    if (v.status === "verified" && v.order && (!existsSync(join(dir, "pcb", ORDER_DIR)) || orderStaleness(dir))) return "stale";
    return v.status ?? "unreadable";
  } catch {
    return "unreadable";
  }
}

/** A product with parts that are made, not bought (printed, machined, sheet metal), is assembled from them: it needs
 * the whole-product check (cad/_system.py, `sprue system`). */
export const isMade = (bom: Bom) => bom.lines.some((l) => l.process === "print" || l.process === "cnc" || l.process === "sheet");

const CHECKER = fileURLToPath(new URL("../../cad/system.py", import.meta.url));

/** The key design.json goes by in system.json's inputs: the digest of its params alone (designParams). */
export const DESIGN_PARAMS = "design.json params";
/** The key bom.json goes by in system.json's inputs: its digest without the batch's and the shops' fields (bomForOneUnit). */
export const BOM_FOR_ONE_UNIT = "bom.json for one unit";

/** The fields of a bom.json line that are about buying it, not about the part: a pick (`pin`), `spares`,
 * `qtyPerBatch`, the part numbers it is bought by (`mpn`, `alternates`) and its `notes`. Neither cad/system.py nor a
 * product's _system.py reads them (bom_lines hands _system.py its lines without them, and fails the check naming one
 * it asks for), so bomForOneUnit leaves them out. cad/system.py's UNREAD_LINE_FIELDS is this list. */
export const UNREAD_LINE_FIELDS = ["pin", "spares", "qtyPerBatch", "mpn", "alternates", "notes"] as const;

/** The sha256 of a JSON file after `keep` has taken out what the whole-product check never reads (JSON.stringify of
 * what is left, no indent), or undefined with no file. One that doesn't parse is hashed as it is. */
function digestOf(path: string, keep: (json: unknown) => unknown): string | undefined {
  if (!isFile(path)) return undefined;
  const text = readFileSync(path, "utf8");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return createHash("sha256").update(text).digest("hex");
  }
  return createHash("sha256").update(JSON.stringify(keep(json) ?? null)).digest("hex");
}

/** The sha256 of design.json's params, the only part of it the CAD and the whole-product check read (cad/build.py
 * records design.json the same way), so a costNote, an estimate or an assembly step leaves system.json current. A
 * param that changes only the order (firstArticleUnits) still makes it stale. */
export const designParams = (dir: string) =>
  digestOf(join(dir, "design.json"), (d) => (d && typeof d === "object" ? (d as { params?: unknown }).params : undefined));

/** The sha256 of bom.json for one unit: without the batch's size (`units`) and each line's fields for buying it
 * (UNREAD_LINE_FIELDS: a pick, spares, `qtyPerBatch`, `mpn`, `alternates`, `notes`), which neither cad/system.py nor a
 * product's _system.py reads. So sourcing a line leaves system.json current, and any other edit, of a line's name, its
 * spec, a quantity per unit or a line added or taken out, makes it stale. */
export const bomForOneUnit = (dir: string) => digestOf(join(dir, "bom.json"), (bom) => {
  const b = bom as { units?: unknown; lines?: unknown } | null;
  if (b && typeof b === "object") delete b.units;
  if (Array.isArray(b?.lines)) for (const l of b.lines) {
    if (l && typeof l === "object") for (const k of UNREAD_LINE_FIELDS) delete (l as Record<string, unknown>)[k];
  }
  return b;
});

/** The files system.json's result depends on, by their sha256 (cad/system.py `digest`): every file under cad/ (but
 * __pycache__) and pcb/*-gerbers.zip, plus `also` (the other files the run read, as system.json lists them), by their
 * paths in the product; design.json as DESIGN_PARAMS (designParams) and bom.json as BOM_FOR_ONE_UNIT (bomForOneUnit),
 * which `sprue system` passes to cad/system.py; and the checker itself as sprue:cad/system.py. So a system.json with
 * design.json's or bom.json's own hash in it (cad/system.py run by hand) reads as of an earlier design. */
export function systemInputs(dir: string, also: string[] = []): Record<string, string> {
  const files = cadFiles(dir);
  const pcb = join(dir, "pcb");
  if (existsSync(pcb)) files.push(...readdirSync(pcb).filter((f) => f.endsWith("-gerbers.zip")).sort().map((f) => `pcb/${f}`));
  files.push(...also.filter((k) => !k.startsWith("sprue:") && !["design.json", "bom.json", DESIGN_PARAMS, BOM_FOR_ONE_UNIT].includes(k)));
  const out: Record<string, string> = {};
  for (const f of files) if (isFile(join(dir, f))) out[f] = sha256(join(dir, f));
  const design = designParams(dir), bom = bomForOneUnit(dir);
  if (design) out[DESIGN_PARAMS] = design;
  if (bom) out[BOM_FOR_ONE_UNIT] = bom;
  out["sprue:cad/system.py"] = sha256(CHECKER);
  return out;
}
const SKIP_DIRS = new Set(["__pycache__", "node_modules"]);

/** Whether two paths are one folder by the disk's own id for it, as a path's spelling can't tell on a disk that ignores
 * case (FAB/ for fab/ on a Mac, C: for c: on Windows). */
function sameFolder(a: string, b: string): boolean {
  try {
    const x = statSync(a, { bigint: true }), y = statSync(b, { bigint: true });
    return x.isDirectory() && x.dev === y.dev && x.ino === y.ino;
  } catch {
    return false;
  }
}

/** Whether a path is a file, as Python's Path.is_file has it: not for a link no one can follow, a loop of links too. */
function isFile(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ELOOP") return false;
    throw error;
  }
}

/** Every file under cad/ that a result can depend on, as system.py's digest() walks it: not the caches, and not an
 * editor's dotfiles and backups (.case.py.swp, case.py~). */
function cadFiles(dir: string): string[] {
  const files: string[] = [];
  const skip = (name: string) => name.startsWith(".") || name.endsWith("~") || name.endsWith(".swp");
  const walk = (rel: string) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (skip(e.name)) continue;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(`${rel}/${e.name}`); }
      else if (e.isFile() || (e.isSymbolicLink() && isFile(join(dir, rel, e.name)))) files.push(`${rel}/${e.name}`);
    }
  };
  if (existsSync(join(dir, "cad"))) walk("cad");
  return files;
}

/** The cad/ files cad/build.py exports from: every one but _system.py (the whole-product check, which builds the parts
 * afresh) and the board's code (.mjs, .js, .ts: sprue pcb's, with its own record in pcb/), so an edit to the board
 * leaves the case's export current. */
const exportFile = (f: string) => f !== "cad/_system.py" && !/\.(mjs|js|ts)$/.test(f);

/** What design.json's params a part is built from: every param but those that change only the order. */
const ORDER_ONLY = ["firstArticleUnits"];
function shapeParams(params: unknown): string {
  const sorted = (x: unknown): unknown => Array.isArray(x) ? x.map(sorted)
    : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted((x as Record<string, unknown>)[k])])) : x;
  const p = params && typeof params === "object" ? { ...(params as Record<string, unknown>) } : params;
  if (p && typeof p === "object") for (const k of ORDER_ONLY) delete (p as Record<string, unknown>)[k];
  return JSON.stringify(sorted(p) ?? null);
}

/** fab/build.json as cad/build.py writes it: the sha256 of each cad/ file it exports from, and design.json's params as
 * they were (the parts read only those, through cad/_params.py; a costNote or an estimate changes no part). */
export function exportRecord(dir: string): { inputs: Record<string, string>; params: unknown } {
  const inputs: Record<string, string> = {};
  for (const f of cadFiles(dir).filter(exportFile)) if (isFile(join(dir, f))) inputs[f] = sha256(join(dir, f));
  let params: unknown = null;
  try { params = (JSON.parse(readFileSync(join(dir, "design.json"), "utf8")) as { params?: unknown }).params ?? null; } catch { /* none */ }
  return { inputs, params };
}

/** The files cad/build.py writes for each part it exports (cad/<stem>.py): its STEP and STL, and its preview. */
export const exportFiles = (stem: string) => [`fab/${stem}.step`, `fab/${stem}.stl`, `previews/${stem}.svg`];

/** fab/build.json as cad/build.py writes it once every part is out: exportRecord, and in `outputs` the sha256 of each
 * file it wrote (exportFiles of every cad/<stem>.py but the _ ones) that is there now, by its path in the product. */
export function buildRecord(dir: string): { inputs: Record<string, string>; params: unknown; outputs: Record<string, string> } {
  const outputs: Record<string, string> = {};
  const stems = existsSync(join(dir, "cad")) ? readdirSync(join(dir, "cad")).filter((f) => f.endsWith(".py") && !f.startsWith("_")).map((f) => f.slice(0, -3)) : [];
  for (const f of stems.sort().flatMap(exportFiles)) if (isFile(join(dir, f))) outputs[f] = sha256(join(dir, f));
  return { ...exportRecord(dir), outputs };
}

/** Why fab/<part>.stl or .step is not the export of the cad/ and design.json params there are now, or not the bytes
 * `sprue cad` wrote, or undefined when it is. A part file edited after the export makes the STL and STEP in fab/
 * stale, though the whole-product check, which builds the parts afresh, passes on the edit. And a part's STL or STEP
 * replaced or edited since the export (the base's copied over the lid's, a mesh "repaired" in a slicer) is not the
 * part the checks and the whole product passed, so every gate that reads fab/ holds both of the part's files to the
 * sha256 in fab/build.json's outputs: its STEP goes into production/ and to a shop beside its STL. The problem names
 * the part's cad/ file, as a score line is read without the file it starts with (faults.ts). */
export function exportStale(dir: string, file: string): string | undefined {
  // The part is found from the folder the file is really in, so fab/./top.stl, its absolute path and a folder linked to
  // fab/ are held as fab/top.stl is; a link on the file itself is not followed (a fab/top.stl that links to the base's
  // bottom.stl is still top's, and is held to top's bytes).
  const at = resolve(dir, file);
  if (realPath(dirname(at)) !== realPath(join(dir, "fab")) && !sameFolder(dirname(at), join(dir, "fab"))) return undefined;
  const m = /^(.+)\.(stl|step)$/i.exec(basename(at));
  // build.py exports every cad/<stem>.py but the _ ones (buildRecord's stems): a _ file has no export to hold.
  const names = m && existsSync(join(dir, "cad")) ? readdirSync(join(dir, "cad")).filter((f) => !f.startsWith("_")).sort() : [];
  // On a disk that ignores case, fab/Top.stl and fab/top.STL open cad/top.py's export, but build.json lists it as
  // fab/top.stl, and package takes a STEP beside an STL only by its .stl.
  const py = m && (names.find((f) => f === `${m[1]}.py`) ?? names.find((f) => f.toLowerCase() === `${m[1]}.py`.toLowerCase()));
  if (!m || !py) return undefined;
  const stem = py.slice(0, -3), ext = m[2].toLowerCase();
  if (stem !== m[1] || m[2] !== ext) return `sprue cad writes this part as fab/${stem}.${ext}, in that case: name it so in bom.json`;
  const path = join(dir, "fab", "build.json");
  if (!existsSync(path)) return "no fab/build.json to say which cad/ it was exported from: run sprue cad";
  try {
    const record = JSON.parse(readFileSync(path, "utf8")) as { inputs?: Record<string, string>; params?: unknown; outputs?: unknown };
    if (!("params" in record)) return "fab/build.json is of an earlier Sprue, which did not record design.json's params: run sprue cad";
    const was = record.inputs ?? {}, now = exportRecord(dir);
    const changed = [...new Set([...Object.keys(now.inputs), ...Object.keys(was)])].filter((k) => now.inputs[k] !== was[k]);
    if (shapeParams(record.params) !== shapeParams(now.params)) changed.push("design.json's params");
    if (changed.length) return `exported from an earlier design (${changed.slice(0, 3).join(", ")}${changed.length > 3 ? ", ..." : ""} changed since): run sprue cad`;
    const outputs = record.outputs;
    if (!outputs || typeof outputs !== "object" || Array.isArray(outputs))
      return "fab/build.json is of an earlier Sprue, which did not record the files it wrote: run sprue cad";
    // build.py writes .stl and .step, which is how outputs names them.
    const asked = `fab/${stem}.${ext}`, from = `cad/${py}`;
    // The file asked of first, then its twin (the STL's STEP, the STEP's STL), each when it is there: one not made is
    // the caller's to say.
    for (const f of [asked, `fab/${stem}.${ext === "stl" ? "step" : "stl"}`]) {
      if (!existsSync(join(dir, f))) continue;
      const want = (outputs as Record<string, unknown>)[f];
      // The asked file is the one a problem's line names already; its twin is named here.
      const twin = f === asked ? "" : `${f} `;
      if (typeof want !== "string") return `${twin ? `${twin}is ` : ""}not a file sprue cad exported from ${from} (fab/build.json does not list it): run sprue cad`;
      if (!isFile(join(dir, f)) || sha256(join(dir, f)) !== want) return `${twin}changed since sprue cad exported it from ${from} (its sha256 is not the one fab/build.json records): run sprue cad`;
    }
    return undefined;
  } catch {
    return "fab/build.json is not readable: run sprue cad";
  }
}

/** What system.json says of the product as it is now: every gate passed and the self-test caught each fault it put in,
 * on the CAD, design.json's params, bom.json for one unit and board zip there are now. A risk the design accepts is a
 * flag in its gate, not a failure: the detail counts them, and claims nothing of them. A made product without
 * cad/_system.py fails: nothing else checks that its parts go together, stand up and do their physical job. */
export function systemAudit(dir: string, bom: Bom): Score["system"] {
  // A product of bought parts alone is not assembled by us, unless it has a whole-product check: then it counts.
  if (!isMade(bom) && !existsSync(join(dir, "cad", "_system.py"))) return { ok: true, detail: "nothing made, so nothing to assemble", failed: [] };
  const run = "run sprue system";
  if (!existsSync(join(dir, "cad", "_system.py")))
    return { ok: false, detail: "no cad/_system.py, so nothing checks the parts as one product: write it (reference/formats.md), then run sprue system", failed: [] };
  const path = join(dir, "system.json");
  if (!existsSync(path)) return { ok: false, detail: `no system.json: ${run}`, failed: [] };
  try {
    const s = JSON.parse(readFileSync(path, "utf8")) as SystemCheck;
    const was = s.inputs ?? {}, now = systemInputs(dir, Object.keys(was));
    const changed = [...new Set([...Object.keys(now), ...Object.keys(was)])].filter((k) => now[k] !== was[k]);
    if (changed.length) return { ok: false, detail: `system.json is of an earlier design (${changed.slice(0, 3).join(", ")}${changed.length > 3 ? ", ..." : ""} changed): ${run}`, failed: [] };
    const failed = (s.gates ?? []).filter((g) => g.status !== "pass");
    // "inputs": a line, field or file cad/_system.py needs is not there, or it stopped on an error of its own, so no
    // gate ran (cad/system.py main).
    if (failed.length === 1 && failed[0].id === "inputs") return { ok: false, detail: `the whole product can't be checked: ${failed[0].detail}`, failed: ["inputs"] };
    if (failed.length) return { ok: false, detail: `the whole product fails ${failed.map((g) => g.id).join(", ")}: ${failed[0].detail}`, failed: failed.map((g) => g.id) };
    if (!s.selfTest?.ok) {
      const missed = (s.selfTest?.faults ?? []).filter((f) => !f.caught).map((f) => `${f.gate} (${f.fault})`);
      return { ok: false, detail: `its self-test ${missed.length ? `missed ${missed.join(", ")}` : `had no fault for ${(s.selfTest?.untested ?? []).join(", ") || "a gate"}`}, so its pass proves nothing: see system.json`, failed: [] };
    }
    if (!s.ok) return { ok: false, detail: "system.json does not say it passed", failed: [] };
    const tilt = Math.min(...(s.stability ?? []).map((p) => p.tiltDeg));
    const flags = (s.gates ?? []).reduce((n, g) => n + (g.flags?.length ?? 0), 0);
    const flagged = (id: string) => (s.gates ?? []).find((g) => g.id === id)?.flags ?? [];
    // A probe the design accepts falling short has passed nothing: its flags (each "<probe id>: ...") say which.
    const probes = s.probes ?? [], short = probes.filter((p) => flagged("function").some((f) => f.startsWith(`${p.id}: `))).length;
    const probed = short ? `${probes.length - short} of ${probes.length} function probes pass`
      : `${probes.length} function probe${probes.length === 1 ? " passes" : "s pass"}`;
    return {
      ok: true,
      detail: `${s.parts} parts in one frame: none overlap, the contacts touch, the rest keep their gap${flagged("clearance").length ? " or one the design accepts" : ""}, ` +
        `${Number.isFinite(tilt) ? `it tips at ${tilt} deg at worst, ` : ""}${probed}, and its self-test catches each fault put in` +
        (flags ? `; ${flags} risk${flags === 1 ? "" : "s"} the design accepts (system.json)` : ""),
      failed: [],
    };
  } catch {
    return { ok: false, detail: `system.json is not readable: ${run}`, failed: [] };
  }
}

/** What a run writes in a product folder, by path in it; the rest is the product's own. `sprue faults` copies the
 * product without them, so a fault is found by the gates run on the copy and not read from the clean run's results. */
export const RUN_OUTPUTS = new Set(["fab", "pcb", "previews", "history", "production", "shots", "view.html", "checks.json",
  "sourcing.json", "quotes.json", "score.json", "system.json", "faults.json", "explorer.json", "figure.json", "figure.svg",
  "build-plan.md", "state.json", "firmware/fil.json", "firmware/code.sprue.py"]);

/** How a copy's stand-in for a link out of its product that no one can follow fails (copyProduct), by its folder. */
export const STAND_IN: Record<string, string> = { new: "ENOENT", gone: "ENOENT, no folder", notdir: "ENOTDIR" };

/** A product's own files, its folders, and the names in it that lead to another of its files or folders, by their
 * paths in it: not RUN_OUTPUTS, caches or an editor's dotfiles and backups. A link within the product (`board/` to
 * `pcb/`) is a name for where it leads; a link out of it counts as the files it reaches, by the shortest name that
 * reaches them, and any longer name for a folder or file already counted (a second link to the same folder) is a name
 * for that one. So each real folder is walked once, however links cross, and a copy made of these keeps every name. A
 * link to a folder the product is in counts as nothing; one out of it that no one can follow (to nothing, through a
 * file, or a loop) is a name for itself, and `broken` says how it fails (ENOENT, ENOTDIR or ELOOP), so a copy's fails
 * the same way. `real` is where each file really is, to read it from: its name can pass through more links than the
 * system follows in one path. */
export function walkProduct(dir: string): {
  files: string[]; folders: string[]; links: Map<string, string>; real: Map<string, string>; broken: Map<string, string>;
} {
  const files: string[] = [], folders: string[] = [], links = new Map<string, string>(), real = new Map<string, string>();
  const broken = new Map<string, string>();
  const skip = (name: string) => name.startsWith(".") || name.endsWith("~") || name.endsWith(".swp") || SKIP_DIRS.has(name);
  // A name can be gone by now (an editor's save file), or lead nowhere the system can follow: undefined.
  const quiet = <T>(f: () => T): T | undefined => {
    try {
      return f();
    } catch (error) {
      if (["ENOENT", "ELOOP", "ENOTDIR", "EINVAL"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined;
      throw error;
    }
  };
  // How a link no one can follow fails, as the system says; one to nothing either in a folder that is there, so a
  // write through it makes the file (ENOENT), or with no folder (ENOENT, no folder).
  const failing = (at: string) => {
    try {
      statSync(at);
      realpathSync.native(at);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "ENOENT", to = quiet(() => resolve(dirname(at), readlinkSync(at)));
      return code !== "ENOENT" || (to && quiet(() => statSync(dirname(to)))?.isDirectory()) ? code : "ENOENT, no folder";
    }
    return "ENOENT";
  };
  // Where each folder and file counted really is, as the system resolves it, and the name it was counted by. Breadth
  // first, so that name is the shortest, and each entry read from its folder's real path, so the system follows the
  // entry's own link and never a chain of them.
  const root = realpathSync.native(dir), first = new Map<string, string>([[root, ""]]);
  const queue = [{ rel: "", here: root }];
  for (let i = 0; i < queue.length; i++) {
    const { rel, here } = queue[i];
    for (const e of (quiet(() => readdirSync(here, { withFileTypes: true })) ?? []).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = rel ? `${rel}/${e.name}` : e.name, at = join(here, e.name);
      if (skip(e.name) || RUN_OUTPUTS.has(path)) continue;
      const ls = quiet(() => lstatSync(at));
      if (!ls) continue;
      if (ls.isSymbolicLink()) {
        // Gone by now, or no longer a link: skip it.
        const to = quiet(() => linkFrom(root, here, e.name));
        if (to === undefined) continue;
        // A copy's stand-in for a link out of its product that no one could follow (copyProduct): one again.
        const stand = /^\.sprue-(new|gone|notdir)\//.exec(to);
        if (stand) { links.set(path, path); broken.set(path, STAND_IN[stand[1]]); continue; }
        if (!outsideProduct(to)) { links.set(path, to); continue; }
        // A link to a folder the product is in (up -> ..) would walk it, and the product again.
        if (/^\.\.(\/\.\.)*$/.test(to)) continue;
      }
      const st = quiet(() => statSync(at)), is = st && quiet(() => realpathSync.native(at));
      if (!st || !is) {
        if (ls.isSymbolicLink()) { links.set(path, path); broken.set(path, failing(at)); }
        continue;
      }
      if (!st.isDirectory() && !st.isFile()) continue;
      const was = first.get(is);
      if (was !== undefined) { links.set(path, was); continue; }
      first.set(is, path);
      if (st.isFile()) { files.push(path); real.set(path, is); }
      else { folders.push(path); queue.push({ rel: path, here: is }); }
    }
  }
  // In the order a walk of each folder's names in turn gives (cad/lib/k.py before cad/top.py before design.json).
  const order = (a: string, b: string) => {
    const x = a.split("/"), y = b.split("/");
    for (let k = 0; k < Math.min(x.length, y.length); k++) if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1;
    return x.length - y.length;
  };
  return { files: files.sort(order), folders: folders.sort(order), links, real, broken };
}

/** A product's own files (walkProduct), by their paths in it. */
export const productFiles = (dir: string) => walkProduct(dir).files;
/** A product's own folders, those out of it it reaches included, which a copy makes even when they hold nothing. */
export const productFolders = (dir: string) => walkProduct(dir).folders;
/** The names in a product that lead to another of its files or folders, each with the path it leads to, which a copy
 * keeps as links. */
export const productLinks = (dir: string) => walkProduct(dir).links;

const SKILL = fileURLToPath(new URL("../../", import.meta.url));

/** Whether a file of the skill (its path in it) is code of Sprue's gates: not a test, and not pipeline/fx.json, the
 * euro rate only sprue handoff's words read, which no gate's verdict turns on. */
export const gateCode = (rel: string) => !rel.endsWith(".test.ts") && rel !== "pipeline/fx.json";

/** One sha256 over the code of Sprue's gates (gateCode) in pipeline/, cad/, bin/ and kit/ (the drawing kit the figure
 * and its checks in `sprue all` run on) of the skill at `root`. */
export function gatesDigest(root = SKILL): string {
  const h = createHash("sha256");
  const walk = (rel: string) => {
    for (const e of readdirSync(join(root, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
      if (e.isDirectory()) walk(`${rel}/${e.name}`);
      else if (e.isFile() && gateCode(`${rel}/${e.name}`)) h.update(`${rel}/${e.name}\0`).update(readFileSync(join(root, rel, e.name))).update("\0");
    }
  };
  for (const d of ["pipeline", "cad", "bin", "kit"]) if (existsSync(join(root, d))) walk(d);
  return h.digest("hex");
}

/** design.json's bytes without its words for people (io.ts DESIGN_WORDS) when each is a list of text, as the build plan
 * and the page read them: every top-level member of either name taken out, however often it is there, with the comma
 * that joined it to the rest and the spaces around that comma; every other byte as it is, so a param written 2.0 for 2,
 * which Python's json reads as a float, stays another design. What is left parses as the same object less those
 * members. A file that is not strict UTF-8 (Python's json reads the whole file and stops on such a byte), that does not
 * parse as an object, or that has a word that is not a list of text (the build plan stops on a costNotes it can't map)
 * comes back as it is, so the copies meet what the product meets. */
export function withoutWords(raw: Buffer): Buffer {
  if (!isUtf8(raw)) return raw;
  let json: unknown;
  try {
    json = JSON.parse(raw.toString("utf8"));
  } catch {
    return raw;
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) return raw;
  const { members, end } = topMembers(raw);
  const words = members.filter((m) => DESIGN_WORDS.includes(m.key));
  if (!words.length || !words.every((m) => listOfText(raw.subarray(m.value, m.end)))) return raw;
  const kept = members.filter((m) => !words.includes(m));
  // Up to the first member; each member kept with what followed it up to the next member there was (a comma and
  // spaces), but the last one kept; and from the last member's end.
  const parts = [raw.subarray(0, members[0]?.start ?? end)];
  kept.forEach((m, j) => {
    parts.push(raw.subarray(m.start, m.end));
    if (j < kept.length - 1) parts.push(raw.subarray(m.end, members[members.indexOf(m) + 1].start));
  });
  parts.push(raw.subarray(members.at(-1)?.end ?? end));
  return Buffer.concat(parts);
}

/** Whether JSON text is a list of strings. */
function listOfText(value: Buffer): boolean {
  const v: unknown = JSON.parse(value.toString("utf8"));
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

/** The product as sprue faults copies it to each case (faults.ts copyProduct) and as faults.json's inputs hash it
 * (faultsInputs), from one walk so the two agree: walkProduct's, with `bytes`, what each file is in the copy: the file
 * design.json is (itself, or the one it is a link to) without its words for people (withoutWords), `stripped`; design.md,
 * which no check reads, empty, `emptied`, when it is a file no other name in the product leads to (it is still read, so
 * one that can't be read fails here as the explorer would, and the copy has one as the product does); any other file
 * as it is. So a cost note, an estimate or design.md's text leaves faults.json current, and still no case runs on bytes
 * it does not hash. */
export function faultsProduct(dir: string): ReturnType<typeof walkProduct> & { stripped?: string; emptied?: string; bytes: (f: string) => Buffer } {
  const walk = walkProduct(dir), named = new Set(walk.links.values());
  const at = walk.links.get("design.json") ?? "design.json", stripped = walk.files.includes(at) ? at : undefined;
  const emptied = walk.files.includes("design.md") && !named.has("design.md") ? "design.md" : undefined;
  const bytes = (f: string) => {
    const real = walk.real.get(f) as string;
    if (f === emptied) {
      readFileSync(real, "utf8");
      return Buffer.alloc(0);
    }
    return f === stripped ? withoutWords(readFileSync(real)) : readFileSync(real);
  };
  return { ...walk, stripped, emptied, bytes };
}

/** The top-level members of JSON text that parses as an object, by their bytes: each one's name as JSON.parse reads it
 * (escapes and all), [start, end) from its name's opening quote to its value's end, and where its value starts; and
 * where the object's closing brace is. */
function topMembers(raw: Buffer): { members: { key: string; start: number; value: number; end: number }[]; end: number } {
  const members: { key: string; start: number; value: number; end: number }[] = [];
  let i = 0;
  const ws = () => {
    while (raw[i] === 0x20 || raw[i] === 0x09 || raw[i] === 0x0a || raw[i] === 0x0d) i++;
  };
  // A string from its opening quote, as JSON text; the bytes it skips can be anything but a quote or a backslash.
  const str = () => {
    const a = i++;
    while (raw[i] !== 0x22) i += raw[i] === 0x5c ? 2 : 1;
    return raw.subarray(a, ++i).toString("utf8");
  };
  const value = () => {
    if (raw[i] === 0x22) return void str();
    if (raw[i] === 0x7b || raw[i] === 0x5b) {
      let depth = 0;
      do {
        if (raw[i] === 0x22) { str(); continue; }
        if (raw[i] === 0x7b || raw[i] === 0x5b) depth++;
        else if (raw[i] === 0x7d || raw[i] === 0x5d) depth--;
        i++;
      } while (depth > 0);
      return;
    }
    // A number, true, false or null runs to the next comma, brace, bracket or space.
    while (i < raw.length && ![0x2c, 0x7d, 0x5d, 0x20, 0x09, 0x0a, 0x0d].includes(raw[i])) i++;
  };
  ws();
  i++; // {
  ws();
  while (raw[i] === 0x22) {
    const start = i, key = JSON.parse(str()) as string;
    ws();
    i++; // :
    ws();
    const at = i;
    value();
    members.push({ key, start, value: at, end: i });
    ws();
    if (raw[i] !== 0x2c) break;
    i++;
    ws();
  }
  return { members, end: i };
}

/** The firmware `sprue pcb` wrote (it says so), which each copy's run writes again from its board. */
const OWN_FIRMWARE = /`(sprue|distinta) pcb [\w-]+` wrote it/;

/** The files faults.json's result depends on, by their sha256: every file of the product as sprue faults copies it
 * (faultsProduct: design.json without its words for people, design.md empty), which is what each copy starts from,
 * reference/faults.json among them, but the firmware `sprue pcb` wrote (a user's own code.py counts); each name for
 * another of them (productLinks), by where it leads; and the code of the gates as sprue:gates. */
export function faultsInputs(dir: string): Record<string, string> {
  // No prototype, so a file or link named __proto__ is a key like any other.
  const out: Record<string, string> = Object.create(null);
  const { files, folders, links, broken, bytes } = faultsProduct(dir);
  for (const f of files) {
    const b = bytes(f);
    if ((f === "firmware/code.py" || f === "firmware/README.md") && OWN_FIRMWARE.test(b.toString("utf8"))) continue;
    out[f] = createHash("sha256").update(b).digest("hex");
  }
  for (const [name, to] of links) out[name] = broken.has(name) ? `-> ${to} (${broken.get(name)})` : `-> ${to}`;
  // A folder that holds nothing counted too, since a copy makes it even so and a gate can run or not by whether it is
  // there (sprue cad by cad/); one that holds something is there by its files. But not firmware/, which sprue pcb makes.
  const holds = new Set<string>();
  for (const p of [...files, ...links.keys(), ...folders]) for (let k = p.lastIndexOf("/"); k > 0; k = p.lastIndexOf("/", k - 1)) holds.add(p.slice(0, k));
  for (const f of folders) if (!holds.has(f) && f !== "firmware") out[`${f}/`] = "folder";
  out["sprue:gates"] = gatesDigest();
  return out;
}

/** What faults.json says of the product as it is now, when reference/faults.json lists faults to seed: every fault
 * caught, none of the clean design's problems unknown, on the files and the gates there are now. */
export function faultsAudit(dir: string): Score["faults"] {
  if (!existsSync(join(dir, "reference", "faults.json"))) return undefined;
  const none = { ran: 0, caught: 0, pct: 0, missed: [], falseAlarms: 0 };
  const path = join(dir, "faults.json"), run = "run sprue faults";
  if (!existsSync(path)) return { ok: false, detail: `no faults.json: ${run}`, ...none };
  try {
    const r = JSON.parse(readFileSync(path, "utf8")) as FaultsReport;
    const n = { ran: r.ran, caught: r.caught, pct: r.pct, missed: r.missed ?? [], falseAlarms: r.falseAlarms };
    const was = r.inputs ?? {};
    let now: Record<string, string>;
    try {
      now = faultsInputs(dir);
    } catch (error) {
      return { ok: false, detail: `faults.json could not be checked: the product could not be read (${errorText(error)})`, ...n };
    }
    const changed = [...new Set([...Object.keys(now), ...Object.keys(was)])].filter((k) => now[k] !== was[k]);
    const then = Number.isFinite(r.caught) && Number.isFinite(r.ran) ? `; it caught ${r.caught} of ${r.ran} then` : "";
    if (changed.length === 1 && changed[0] === "sprue:gates") return { ok: false, detail: `faults.json was measured on earlier code of Sprue's gates${then ? ` (${then.slice(2)})` : ""}: ${run}`, ...n };
    if (changed.length) return { ok: false, detail: `faults.json is of an earlier design (${changed.filter((k) => k !== "sprue:gates").slice(0, 3).join(", ")}${changed.length > 3 ? ", ..." : ""} changed${then}): ${run}`, ...n };
    const alarms = `${r.falseAlarms} false alarm${r.falseAlarms === 1 ? "" : "s"} on the clean design`;
    const skipped = r.cases.filter((c) => !c.ran).length;
    return {
      ok: r.ok,
      detail: `${r.caught} of ${r.ran} seeded faults caught (${r.pct}%)${r.missed.length ? `, missed ${r.missed.join(", ")}` : ""}, ${alarms}` +
        (skipped ? `; ${skipped} could not be put in` : "") + (r.control?.stale?.length ? `; the clean copy's run skipped a stage (faults.json)` : ""),
      ...n,
    };
  } catch {
    return { ok: false, detail: `faults.json is not readable: ${run}`, ...none };
  }
}

export function score(dir: string, bom: Bom, checks: Checks, quotes: Quotes, ref: Reference): Score {
  const have = new Set(bom.lines.map((l) => l.role));
  const want = ref.roles.map((r) => r.role);
  const matched = want.filter((r) => have.has(r));
  const missing = want.filter((r) => !have.has(r));
  const extra = [...have].filter((r) => !want.includes(r));

  const mid = (ref.batchUsd.low + ref.batchUsd.high) / 2;
  const deltaPct = Math.round(((quotes.batchUsd - mid) / mid) * 1000) / 10;

  const files = bom.lines
    .filter((l) => l.file)
    .map((l) => {
      const p = resolve(dir, l.file!);
      // A board whose build failed has no zip but does have a drc.json that says why.
      if (isBoardLine(dir, l) && (existsSync(p) || existsSync(join(dir, "pcb", "drc.json")))) {
        // The read-back's and the firmware's self-tests too: a pass that was never shown to catch a fault counts for nothing.
        const a = gerbersAudit(dir, l.file, { selfTest: true });
        return existsSync(p) ? { name: l.file!, ok: a.ok, detail: a.detail } : { name: l.file!, ok: false, detail: a.ok ? "not generated yet" : a.detail };
      }
      if (!existsSync(p)) return { name: l.file!, ok: false, detail: "not generated yet" };
      const stale = exportStale(dir, l.file!);
      if (stale) return { name: l.file!, ok: false, detail: stale };
      if (p.toLowerCase().endsWith(".stl")) {
        const m = meshAudit(p);
        const priced = volumeMismatch(m.volumeCm3, l.spec.volumeCm3);
        if (m.ok && priced) return { name: l.file!, ok: false, detail: `${priced}: copy the volume sprue cad prints for it (or the mesh's, for a part not built from cad/) into ${l.id}'s spec.volumeCm3, then run sprue all so the quote prices it` };
        const sized = sizeMismatch(m.bboxMm, l.spec.bboxMm);
        if (m.ok && sized) return { name: l.file!, ok: false, detail: `${sized}: copy the size sprue cad prints for it (or the mesh's, for a part not built from cad/) into ${l.id}'s spec.bboxMm, which the wall checks read the print shop's figures by, then run sprue all` };
        return { name: l.file!, ok: m.ok, detail: m.detail };
      }
      return { name: l.file!, ok: true, detail: "present" };
    });

  // Every line the batch needs must carry a price: one the quote could not price (a CNC, sheet-metal or metal-printed
  // part with no shop's quote recorded, a bought part with no offer) or that is missing from an older quotes.json would
  // count as $0.
  const priced = new Set((quotes.lines ?? []).map((q) => q.lineId));
  const unpriced = bom.lines.filter((l) => batchNeed(l, bom.units) > 0 && !priced.has(l.id)).map((l) => l.id);

  const coveragePct = Math.round((matched.length / want.length) * 1000) / 10;
  const withinBand = Math.abs(deltaPct) <= 25;
  const system = systemAudit(dir, bom);
  const faults = faultsAudit(dir);
  return {
    slug: bom.slug,
    coverage: { matched, missing, extra, pct: coveragePct },
    checks: { failed: checks.failed, flagged: checks.flagged, ran: checks.checks?.length ?? 0, skipped: (checks.skipped ?? []).map((c) => c.id) },
    cost: { batchUsd: quotes.batchUsd, referenceMidUsd: mid, deltaPct, withinBand, unpriced },
    files,
    system,
    ...(faults ? { faults } : {}),
    // A product that lists seeded faults (reference/faults.json) passes only with every one caught and no false alarm,
    // on its files and the gates' code as they are now (Tobias, 2026-10-18).
    pass: coveragePct >= 90 && checks.failed === 0 && withinBand && !unpriced.length && files.every((f) => f.ok) && system.ok && (faults?.ok ?? true),
  };
}

/** score.json with its whole-product check and seeded faults as system.json, faults.json and the files say now, and
 * its pass with them:
 * `sprue system`, `sprue cad` and `sprue faults` rewrite them without scoring again, and the page must not show the
 * pass of an earlier check. */
export function withSystem(s: Score, dir: string, bom: Bom): Score {
  const system = systemAudit(dir, bom);
  const others = s.coverage.pct >= 90 && s.checks.failed === 0 && s.cost.withinBand && !s.cost.unpriced?.length && s.files.every((f) => f.ok);
  // faults is undefined, so left out of the JSON, for a product with no reference/faults.json.
  const faults = faultsAudit(dir);
  return { ...s, system, faults, pass: others && system.ok && (faults?.ok ?? true) };
}
