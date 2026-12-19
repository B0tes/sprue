import { existsSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { BomLine } from "./types.ts";

export const productDir = (slug: string) => join(process.cwd(), "products", slug);

export function readJson<T>(slug: string, file: string): T {
  return JSON.parse(readFileSync(join(productDir(slug), file), "utf8")) as T;
}

export function writeJson(slug: string, file: string, data: unknown) {
  writeFileSync(join(productDir(slug), file), JSON.stringify(data, null, 2) + "\n");
}

export function writeText(slug: string, file: string, text: string) {
  writeFileSync(join(productDir(slug), file), text);
}

export function exists(slug: string, file: string) {
  return existsSync(join(productDir(slug), file));
}

export const usd = (n: number) => `$${n.toFixed(2)}`;
/** Today in UTC, YYYY-MM-DD: the day a command that reads the clock writes or compares. */
export const today = () => new Date().toISOString().slice(0, 10);
/** A day written YYYY-MM-DD that is on the calendar: "2026-02-30" is not one. */
export const isDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
  && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
/** Two orders against one, to the cent: "$12.40 more than one", "$40.00 less than one" (a shop's quote can price the
 * count one order needs dearer than the two orders' counts), "the same as one". As explorer.js vsOne. */
export const vsOne = (both: number, one: number) => {
  const d = Math.round(both * 100) - Math.round(one * 100);
  return d === 0 ? "the same as one" : `${usd(Math.abs(d) / 100)} ${d < 0 ? "less" : "more"} than one`;
};

/** Pieces of one line the batch needs: qtyPerBatch, or qtyPerUnit x units, plus spares. */
export const batchNeed = (l: BomLine, units: number) => (l.qtyPerBatch ?? l.qtyPerUnit * units) + (l.spares ?? 0);

/** design.json's words for people: the costs the quote leaves out (`costNotes`, under the build plan's total) and the
 * numbers that are still estimates (`estimates`, shown before the design is accepted). The build plan and the page show
 * them and no check reads them: product code is handed design.json without them (designForCode), and each copy sprue
 * faults runs holds it without them while each is a list of text (score.ts withoutWords). */
export const DESIGN_WORDS: readonly string[] = ["costNotes", "estimates"];

/** design.json as product code (figure.mjs, cad/pcb.mjs) is handed it: without its words for people, so it draws the
 * same with them or without, as in each copy sprue faults runs. Anything but a plain object as it is. */
export function designForCode<T>(design: T): T {
  if (!design || typeof design !== "object" || Array.isArray(design)) return design;
  const out: Record<string, unknown> = { ...(design as Record<string, unknown>) };
  for (const k of DESIGN_WORDS) delete out[k];
  return out as T;
}

/** A path as the file system finds it, through every link on the way; the part that does not exist, as written. */
export function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const up = dirname(path);
    return up === path ? path : join(realPath(up), basename(path));
  }
}

/** A BOM line's file as the path in the product folder it is, with / between its parts, through links:
 * "./pcb/x.zip", "pcb/rev1/../x.zip", its absolute path and "board/x.zip" with board/ a link to pcb/ are all
 * "pcb/x.zip". */
export const inProduct = (dir: string, file: string) => relative(realPath(resolve(dir)), realPath(resolve(dir, file))).split(sep).join("/");

/** Where the link at `file` lands, by its path in the product at `dir`, read from the link's own text against the
 * folder it is in: a link to what a run has not made yet (board/ to pcb/) lands where that will be, and one that leaves
 * the product lands at "../..." (or "..", or an absolute path on another drive). */
export function linkInProduct(dir: string, file: string): string {
  const at = resolve(dir, file);
  return linkFrom(realPath(resolve(dir)), realPath(dirname(at)), basename(at));
}

/** Where the link `name` in the real folder `folder` leads, by its path from the real folder `root` (linkInProduct):
 * read from the folder's real path, the system follows the link's own text and no other link on the way. */
export const linkFrom = (root: string, folder: string, name: string) =>
  relative(root, realPath(resolve(folder, readlinkSync(join(folder, name))))).split(sep).join("/");

/** Whether a path linkInProduct or inProduct gave is outside the product. */
export const outsideProduct = (rel: string) => rel === ".." || rel.startsWith("../") || isAbsolute(rel);

/** An exception as one line, with its class when the engine threw it (TypeError: x is not a function), so a reader can
 * tell code that broke from a check that refused the design (a plain Error, worded by the kit). */
export const errorText = (error: unknown) =>
  !(error instanceof Error) ? String(error) : error.name && error.name !== "Error" && !error.message.startsWith(error.name) ? `${error.name}: ${error.message}` : error.message;

/** The line to warn with when a variable of Distinta, Sprue's name before the rename, is set: only SPRUE_* is read,
 * so DISTINTA_OFFLINE=1 would no longer stop a fetch, and DISTINTA_PYTHON no longer picks the Python, without a word. */
export function renamedEnv(env: Record<string, string | undefined> = process.env): string | undefined {
  const old = Object.keys(env).filter((k) => k.startsWith("DISTINTA_") && env[k] !== undefined).sort();
  const and = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0]);
  if (old.length) return `⚑ ${and(old)} ${old.length > 1 ? "are" : "is"} set, and Sprue (Distinta before the rename) reads only SPRUE_*: set ${and(old.map((k) => k.replace(/^DISTINTA_/, "SPRUE_")))} instead`;
}
