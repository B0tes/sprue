// The source stage's quote: price every line for the batch. Bought parts take the cheapest mix of offers for the
// quantity actually ordered (packs round up, price breaks are bought up to when that costs less), with one
// shipping charge per shop. Made parts use the fab adapters: a PCB or plastic print by rule, a CNC, sheet-metal or
// metal-printed part from a shop's quote recorded in catalog.json (adapters/fab.ts).

import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Bom, BomLine, Offer, QuoteLine, Quotes, ShopQuote, Sourcing } from "../types.ts";
import { fabOptions, heldQuotes, homePinned, pinnedTo, printShipping, quotedFile, quotedPart, shopQuotesOf, type FabRates } from "../adapters/fab.ts";
import { batchNeed, isDay, usd } from "../io.ts";
import { partOf } from "./source.ts";
import { handoffBlock } from "../handoff-line.ts";

/** Why a parsed quotes.json can't be read as a quote (what package and the page read of it), or undefined. */
export function quoteShapeProblem(q: unknown): string | undefined {
  const list = (x: unknown) => Array.isArray(x) && x.every((y) => !!y && typeof y === "object");
  const names = (x: unknown) => x === undefined || (Array.isArray(x) && x.every((y) => typeof y === "string"));
  if (!q || typeof q !== "object" || Array.isArray(q)) return "it is not an object";
  const o = q as Record<string, unknown>;
  if (!list(o.lines)) return "its lines are not a list";
  if (o.phases !== undefined && (!list(o.phases) || (o.phases as Record<string, unknown>[]).some((p) => typeof p.name !== "string" || !list(p.lines) || !names(p.unquoted))))
    return "its phases are not a list of named orders";
  if (!names(o.unquoted)) return "its unquoted is not a list of line ids";
  if (!names(o.noShipping)) return "its noShipping is not a list of shops";
  if (o.needsRider !== undefined && typeof o.needsRider !== "string") return "its needsRider is not a shop's name";
  // Each order is a list of its own in production/ (order-<name>.csv), so its name is a file name of its own.
  const phases = (o.phases ?? []) as Record<string, unknown>[];
  const lists = phases.map((p) => String(p.name).toLowerCase());
  if (lists.some((n, i) => !/^[a-z0-9_-]+$/.test(n) || n === "list" || lists.indexOf(n) !== i))
    return "its orders' names are not each a name of their own (letters, digits, - or _, and not List)";
  // What the order lists, the plan and the page read from each line.
  const fields = { lineId: "string", supplier: "string", sku: "string", orderQty: "number", orderUsd: "number", leadDays: "number", basis: "string" };
  for (const [where, lines] of [["", o.lines], ...phases.map((p) => [` in order ${p.name}`, p.lines])] as [string, Record<string, unknown>[]][])
    for (const [i, l] of lines.entries()) {
      const bad = Object.entries(fields).find(([k, t]) => typeof l[k] !== t || (t === "number" && !Number.isFinite(l[k])));
      if (bad) return `its line ${i + 1}${where} has ${bad[0]} ${JSON.stringify(l[bad[0]]) ?? "missing"}, not a ${bad[1] === "number" ? "number" : "text"}`;
    }
  return undefined;
}

/** quotes.json as the page reads it, or undefined when it is not there, not readable JSON or not a quote Sprue wrote:
 * the page then shows no prices rather than stopping, so `sprue all` goes on to write the quote again (the gates and
 * `sprue status` say why it is wanted). */
export function readQuotes(dir: string): Quotes | undefined {
  try {
    const q: unknown = JSON.parse(readFileSync(join(dir, "quotes.json"), "utf8"));
    return quoteShapeProblem(q) ? undefined : (q as Quotes);
  } catch {
    return undefined;
  }
}

function unitPrice(o: Offer, qty: number) {
  const sorted = [...o.priceBreaks].sort((a, b) => a.qty - b.qty);
  let price = sorted[0].unitUsd;
  for (const b of sorted) if (qty >= b.qty) price = b.unitUsd;
  return price;
}

export type Option = { o: Offer; orderQty: number; orderUsd: number };

/** Every way to buy `need` pieces of one line. A pinned line keeps only the pinned offers. */
export function options(line: BomLine, need: number, offers: Offer[]): Option[] {
  const pinned = line.pin
    ? offers.filter((o) => o.supplier === line.pin!.supplier && (!line.pin!.sku || o.sku === line.pin!.sku))
    : [];
  return (pinned.length ? pinned : offers).map((o) => {
    const pack = o.packSize ?? 1;
    const up = (q: number) => Math.ceil(q / pack) * pack;
    // Round up to whole packs; buy up to a higher price break when that costs less in total.
    const qtys = [up(need), ...o.priceBreaks.map((b) => up(b.qty)).filter((q) => q > need)]
      .filter((q, i) => i === 0 || typeof o.stock !== "number" || q <= o.stock);
    const best = qtys.map((q) => ({ q, usd: unitPrice(o, q) * q })).sort((a, b) => a.usd - b.usd || a.q - b.q)[0];
    return { o, orderQty: best.q, orderUsd: best.usd };
  });
}

/** The steps choose() has taken: a third of one for each set of shops it weighs for each line and once more (a pass of
 * that loop takes about a third as long as a step elsewhere), each set it weighs again from `sets`, and past twenty
 * shops, for each set it tries, its shops and four for each offer of the lines, as it takes each line's offers from the
 * set's shops and sorts them. quote() counts them towards setSearch. */
let chooseSteps = 0;

/** Picks one offer per line so that parts plus one shipping charge per shop is lowest.
 * Searches over sets of shops rather than combinations of offers: for a given set of shops each
 * line simply takes its cheapest offer from those shops, so the search is 2^shops, not offers^lines. An offer priced
 * at no number is left out where its line has one with a price, so it is picked only where nothing else prices its
 * line. Past twenty shops (`many`, by default where these lines' shops are more than twenty) it drops one shop at a time
 * while that helps instead. With `sets` (explore.ts's requoteWays(), pricing a pick with each order of the made lines:
 * the same offers, other shipping), up to twenty shops, it keeps there the sets of shops a mix buys from every one of
 * and what their offers come to, and on the same offers again weighs only those: a set with a shop it buys nothing
 * from mixes as the set without it does, which comes first at the same usd, so it is never the one kept. */
export function choose(perLine: Option[][], shipping: Record<string, number>, many?: boolean, sets?: Map<string, { masks: Int32Array; usd: Float64Array }>): Option[] {
  // An offer priced at no number (a field catalog.json's checks missed) is left out where its line has one with a
  // price, its shop with it, so the picks are those without it. Where nothing else prices its line it is picked, for
  // the quote to stop and say which line it is, and it adds its shop's shipping but no price.
  const nan = (x: Option) => Number.isNaN(x.orderUsd);
  const lines = perLine.map((opts) => (opts.every(nan) ? opts : opts.filter((x) => !nan(x))));
  const shops = [...new Set(lines.flat().map((x) => x.o.supplier))];
  const price = (x: Option) => (nan(x) ? 0 : x.orderUsd);
  const better = (a: { usd: number }, b?: { usd: number }) => !b || a.usd < b.usd - 1e-9;
  const cheapest = (opts: Option[], allowed: Set<string>) =>
    opts.filter((x) => allowed.has(x.o.supplier)).sort((a, b) => price(a) - price(b))[0];
  const offered = lines.reduce((n, opts) => n + opts.length, 0);
  const evaluate = (allowed: Set<string>) => {
    chooseSteps += allowed.size + 4 * offered;
    const pick = lines.map((opts) => cheapest(opts, allowed));
    if (pick.some((x) => !x)) return undefined;
    const used = new Set(pick.map((x) => x.o.supplier));
    const usd = pick.reduce((sum, x) => sum + price(x), 0) + [...used].reduce((sum, x) => sum + (shipping[x] ?? 0), 0);
    return { pick, usd };
  };
  if (many ?? shops.length > 20) {
    // Too many shops to search every set: start from all shops and drop one at a time while it helps.
    let allowed = new Set(shops);
    let best = evaluate(allowed)!;
    for (let improved = true; improved; ) {
      improved = false;
      for (const shop of [...allowed]) {
        const trial = new Set([...allowed].filter((x) => x !== shop));
        const r = evaluate(trial);
        if (r && better(r, best)) [best, allowed, improved] = [r, trial, true];
      }
    }
    return best.pick;
  }
  // Each set of shops as a bitmask over `shops`, and each line's options cheapest first (on a tie, in their order), so
  // that a set's pick for a line is its first option from a shop in the set, as evaluate() picks it. For each line,
  // the pick of every set at once: the better of its lowest shop's first option and the pick of the set without that
  // shop. Its price and its shop's shipping, the first time the set uses the shop, add up as evaluate() adds them.
  const sorted = lines.map((opts) => [...opts].sort((a, b) => price(a) - price(b)));
  const bit = (x: Option) => 1 << shops.indexOf(x.o.supplier);
  const key = sets && JSON.stringify([shops, sorted.map((opts) => opts.map((x) => [x.o.supplier, price(x)]))]);
  const tight = key === undefined ? undefined : sets!.get(key);
  if (tight) {
    chooseSteps += tight.masks.length;
    const ship = shops.map((s) => shipping[s] ?? 0);
    let best: { mask: number; usd: number } | undefined;
    for (let t = 0; t < tight.masks.length; t++) {
      let usd = tight.usd[t];
      for (let m = tight.masks[t], k = 0; m; m >>>= 1, k++) if (m & 1) usd += ship[k];
      if (better({ usd }, best)) best = { mask: tight.masks[t], usd };
    }
    return best ? sorted.map((opts) => opts.find((x) => best!.mask & bit(x))!) : [];
  }
  const n = 1 << shops.length, cost = new Float64Array(n), fee = new Float64Array(n), used = new Int32Array(n);
  const none = new Uint8Array(n), at = new Int32Array(n);
  chooseSteps += Math.ceil(((sorted.length + 1) * n) / 3);
  const low = (m: number) => 31 - Math.clz32(m & -m);
  for (const opts of sorted) {
    const firstAt = shops.map((s) => { const k = opts.findIndex((x) => x.o.supplier === s); return k < 0 ? opts.length : k; });
    const usd = opts.map(price), bit = opts.map((x) => 1 << shops.indexOf(x.o.supplier)), ship = opts.map((x) => shipping[x.o.supplier] ?? 0);
    at[0] = opts.length;
    for (let m = 1; m < n; m++) {
      const k = (at[m] = Math.min(at[m & (m - 1)], firstAt[low(m)]));
      if (k === opts.length) { none[m] = 1; continue; }
      cost[m] += usd[k];
      if (!(used[m] & bit[k])) { used[m] |= bit[k]; fee[m] += ship[k]; }
    }
  }
  let best: { mask: number; usd: number } | undefined;
  for (let mask = 1; mask < n; mask++) {
    if (none[mask]) continue;
    const set = { mask, usd: cost[mask] + fee[mask] };
    if (better(set, best)) best = set;
  }
  if (key !== undefined) {
    const masks: number[] = [];
    for (let m = 1; m < n; m++) if (!none[m] && used[m] === m) masks.push(m);
    sets!.set(key, { masks: Int32Array.from(masks), usd: Float64Array.from(masks, (m) => cost[m]) });
  }
  return best ? sorted.map((opts) => opts.find((x) => best!.mask & bit(x))!) : [];
}

/** choose(), but for an order that holds only with a line riding in a fab's parcel: where `riders`, the shops riding
 * there, sell a line and the cheapest mix buys from none of them, the cheapest mix that buys a line from one of them
 * (of equal ones the first, by line and then offer). Each such search pins a line to a rider's offer, which can leave
 * twenty shops or fewer where the lines have more: it searches as choose() does for all the lines, dropping one shop at
 * a time past twenty (it searched every set of the twenty, a million, once for each rider offer). */
export function chooseRiding(perLine: Option[][], shipping: Record<string, number>, riders: string[], sets?: Map<string, { masks: Int32Array; usd: Float64Array }>): Option[] {
  const nan = (x: Option) => Number.isNaN(x.orderUsd);
  const many = new Set(perLine.flatMap((opts) => (opts.every(nan) ? opts : opts.filter((x) => !nan(x)))).map((x) => x.o.supplier)).size > 20;
  const picks = choose(perLine, shipping, many, sets);
  if (!riders.length || picks.some((x) => riders.includes(x.o.supplier))) return picks;
  const cost = (xs: Option[]) => xs.reduce((t, x) => t + (nan(x) ? 0 : x.orderUsd), 0)
    + [...new Set(xs.map((x) => x.o.supplier))].reduce((t, s) => t + (shipping[s] ?? 0), 0);
  let least: Option[] | undefined;
  perLine.forEach((opts, i) => opts.forEach((x) => {
    if (!riders.includes(x.o.supplier) || (nan(x) && opts.some((y) => !nan(y)))) return;
    const got = choose(perLine.map((o, k) => (k === i ? [x] : o)), shipping, many, sets);
    if (got.length && (!least || cost(got) < cost(least) - 1e-9)) least = got;
  }));
  return least ?? picks;
}

function toLine(line: BomLine, b: Option, need: number): QuoteLine {
  const pack = b.o.packSize && b.o.packSize > 1 ? b.o.packSize : undefined;
  return {
    lineId: line.id,
    supplier: b.o.supplier,
    sku: b.o.sku,
    mode: b.o.source === "api" ? "api" : b.o.source === "formula" ? "scripted" : b.o.source,
    needQty: need,
    orderQty: b.orderQty,
    ...(pack ? { packSize: pack, packs: Math.round(b.orderQty / pack) } : {}),
    orderUsd: round(b.orderUsd),
    leadDays: b.o.leadDays,
    basis: (b.o.source === "estimate" ? `estimate, not a price read from ${b.o.url}` : `${b.o.source} price from ${b.o.url}`)
      + ` (${b.o.capturedAt})` + (b.o.packSize ? `, pack of ${b.o.packSize}` : ""),
  };
}

/** The cheapest way to give each row a different column (`cost[r][c]`, Infinity where it may not), by the Hungarian
 * method: each row's column, or undefined where there is no such way. */
export function assign(cost: number[][]): number[] | undefined {
  const n = cost.length, m = n ? cost[0].length : 0;
  if (n > m) return undefined;
  const flat = new Float64Array(n * m), col = new Int32Array(n);
  for (let r = 0; r < n; r++) for (let c = 0; c < m; c++) flat[r * m + c] = cost[r][c];
  return assignFlat(flat, n, m, col) ? Array.from(col) : undefined;
}

/** assign() on `cost` laid row by row (n rows of m, n <= m), each row's column put in `col`: false where there is no
 * such way. Its buffers are kept between calls (bounded() calls it for each branch). With `numbers`, the caller knows
 * every cost is a number (it does not look). */
function assignFlat(cost: Float64Array, n: number, m: number, col: Int32Array, numbers = false): boolean {
  if (hung.v.length < m + 1) hung = { ...hung, v: new Float64Array(m + 1), p: new Int32Array(m + 1), way: new Int32Array(m + 1),
    minv: new Float64Array(m + 1), used: new Uint8Array(m + 1), seen: new Int32Array(m + 1) };
  if (hung.u.length < n + 1) hung.u = new Float64Array(n + 1);
  // A cost no way giving each row a column it may take comes to, for those it may not (`a`: the costs with it).
  let a = cost;
  if (!numbers) for (let i = 0; i < n * m; i++) if (!Number.isFinite(cost[i])) {
    let total = 0;
    for (let i = 0; i < n * m; i++) if (Number.isFinite(cost[i])) total += Math.abs(cost[i]);
    const big = (total + 1) * (n + 1);
    if (hung.big.length < n * m) hung.big = new Float64Array(n * m);
    a = hung.big;
    for (let i = 0; i < n * m; i++) a[i] = Number.isFinite(cost[i]) ? cost[i] : big;
    break;
  }
  const { u, v, p, way, minv, used, seen } = hung;
  u.fill(0, 0, n + 1);
  v.fill(0, 0, m + 1);
  p.fill(0, 0, m + 1);
  way.fill(0, 0, m + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    // `seen`: the columns taken, in turn (`taken` of them), each step's delta added to their rows' u and taken off
    // their v. Each step reads every column not taken, so each takes the last step's delta (`owed`) off its minv as it
    // is read: the same figure as taking it off every such column after the step, in one pass over the columns less.
    let j0 = 0, taken = 0, owed = 0;
    for (let j = 0; j <= m; j++) {
      minv[j] = Infinity;
      used[j] = 0;
    }
    do {
      // Column 0 comes again only where no column's figure was below Infinity (costs past the range of numbers).
      if (!used[j0]) {
        used[j0] = 1;
        seen[taken++] = j0;
      }
      const i0 = p[j0], row = (i0 - 1) * m - 1, ui = u[i0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= m; j++) if (!used[j]) {
        let least = minv[j] - owed;
        const cur = a[row + j] - ui - v[j];
        if (cur < least) { least = cur; way[j] = j0; }
        minv[j] = least;
        if (least < delta) { delta = least; j1 = j; }
      }
      for (let h = 0; h < taken; h++) { const j = seen[h]; u[p[j]] += delta; v[j] -= delta; }
      owed = delta;
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  for (let j = 1; j <= m; j++) if (p[j]) col[p[j] - 1] = j - 1;
  for (let r = 0; r < n; r++) if (!Number.isFinite(cost[r * m + col[r]])) return false;
  return true;
}
let hung = { u: new Float64Array(0), v: new Float64Array(0), p: new Int32Array(0), way: new Int32Array(0), minv: new Float64Array(0), used: new Uint8Array(0),
  seen: new Int32Array(0), big: new Float64Array(0) };

const round = (x: number) => Math.round(x * 100) / 100;
/** The words for a shipping figure read at the checkout of a shop that quoted a made part (catalog.json shippingRead),
 * which `sprue quote` tells from a figure read from published rates by them. */
export const CHECKOUT_READ = "shipping read at the shop's checkout or from its published rates";

/** The shops with a shop's quote for a made part anywhere in catalog.json, picked in this order or not: a figure read
 * for them may have been read at their checkout. */
export const quotingShops = (rates: FabRates) =>
  new Set(Object.values(rates.shopQuotes ?? {}).flat().filter((o) => o?.shopQuote).map((o) => o.supplier));

/** The most shops that quoted made parts the quote tries every set of: 2^8 - 1 sets, each set's picks and its carriers'
 * parts worked out once and laid on each shipsWith try, each different order priced at most once (a priceWith, which
 * takes the bought lines' shops from chooseRiding(), run once for each different way of weighing the shops that sell
 * them, as riding in a parcel or paid by a made line, and of the shops among them riding in a try's fab's parcel where
 * the order needs a line there: where the cheapest mix buys none of theirs, choose() runs again for each offer of
 * theirs), and none whose floor shows it cannot be the order kept (in quote(), below). The hand-off knows seven shops
 * (handoff.ts SHOPS). Measured on 2026-11-23: eight that all quote every one of 12 or 24 parts and all carry a shop
 * take under a twentieth of a second, two printed parts beside or not. With fifteen shops selling eight bought lines as
 * well, choose() searches 2^15 sets of them for each such weighing, but most orders are not priced: about a ninth to a
 * fifth of a second, beside two printed parts and two of the fifteen riding with print services or not (the quote of
 * 2026-11-22 took about three quarters of a second to nine tenths, and two to two and a third with the prints); on 33
 * catalogs of 12 and 24 parts with two printed parts, fourteen or fifteen shops selling ten bought lines and every
 * shop's shipping drawn at random, about a fifteenth to a third of a second, beside a 50 by 40 mm board or not (the
 * quote of 2026-11-22: seven tenths of a second to three, and one and two fifths to eleven and a quarter beside the
 * board). With the eight among the fifteen, a ninth to a sixth; where each of the eight sells a bought line too,
 * twenty-three shops, under an eighth, as each search past twenty, pinned to a rider's offer or not, drops one shop at
 * a time (pinned, it searched every set of twenty, half a minute on one catalog). Where fifteen shops sell fifteen
 * bought lines for 24 parts, eight of them each riding with a quoting shop, two with print services and seven each
 * alone selling a line, whose shipping every order pays, under a sixteenth, and under a sixth with two printed parts (a
 * second, and three and a half, on 2026-11-22). Past eight, where quote() then searches for every set whose orders
 * could cost no more than the cheapest found (bounded()), forty quoting shops that all quote 24 parts, seven carrying a
 * shop and the other thirty-three riding with a print service, take (measured on 2026-11-24, beside the quote of
 * 2026-11-23 on the same machine) about a third of a second to a second and a third where the prices are random (a
 * quarter to a third before), and about three quarters of a second to a second and two thirds where the parts are
 * cheapest at eleven or twelve of them, the carriers among them (as long as before); with 96 parts, about two thirds
 * of a second to two seconds, and four and a half (a half to one and a quarter, and four and a half, before). Of those
 * 24 catalogs, all but one cost less than before, by $2 to $36. madeWays(), which past eight also lays the orders a
 * pick could make the cheapest until madeSearch stops it, takes (measured on 2026-12-02, beside that of 2026-12-01 on
 * the same machine) a seventh of a second to under two on the twelve with 24 parts where the prices are random (to
 * three and a half before), a half to one and a quarter where they are cheapest at twelve shops (to one and a third),
 * and two fifths of a second to under one with 96 parts (three fifths to one and a half before); quote() itself a
 * tenth of a second to a quarter on the twelve at random (to two fifths before), and about as long as before on the
 * others. With sixty or eighty quoting shops quoting 24 parts at random prices, where that search takes the shops in
 * its quicker turn (bounded()'s quick()), quote() takes (measured on 2026-12-03, beside that of 2026-12-02 on the same
 * machine) a third of a second to seven tenths with sixty (to two and two fifths before) and a third of a second to
 * six with eighty, on thirty catalogs (on ten of them, half a second to three and a half minutes before), in two
 * fifths of the memory or less; madeWays() three to nine and a half seconds on eight of those (six to 84 before);
 * about as long as before, or less, on the others; and where nearly every quote costs the same to the cent and ships
 * free, so that thousands of sets cost the same, up to twice as long (four and a half seconds with eighty shops quoting
 * three parts at $10 each, to three before). Since 2026-12-04, where it puts each group of sets that cost the same in
 * the old turn's order in one walk and a branch without the next shop takes its parent's assignment (measured beside
 * the code of 2026-12-03 and of 2026-12-02 on the same machine), madeWays() takes four fifths of the time with eighty
 * quoting shops (three to five and a quarter seconds on six catalogs, three and a half to six and a fifth before) and
 * three quarters with sixty, quote() about as long; and where thousands of sets cost the same, two thirds to nine
 * tenths of the time of 2026-12-03 where it took over a second, and up to two fifths longer than on 2026-12-02 (eighty
 * shops quoting three parts at $10 each: three and a half to four and three quarters seconds, five to seven on
 * 2026-12-03 and three to three and a half on 2026-12-02). */
const QUOTE_SHOPS = 8;

/** How far madeWays() looks, past QUOTE_SHOPS quoting shops, for the orders a pick could make the cheapest (quote()'s
 * second search): it stops after `ways` more orders it could not rule out, `sets` sets of quoting shops laid, `most`
 * looks at a branch or an order, or past `looks` looks at the first with no order kept in the last `pace` (each look
 * weighed by the parts quoted, searchWeight below: past 24 parts, each counts as more than one), whichever comes
 * first, and says so (`cut`, explorer.json `waysCut`), not knowing whether any was left. Where each carrier is cheap
 * and the shop riding with it ships dear on its own and sells a line another shop sells too, nearly every set of
 * carriers, of no more of them than there are parts, is the cheapest order for some pick: with sixteen quoting shops
 * quoting as many parts as there are carriers, twelve of them took a quarter of a minute and 4 MB of explorer.json,
 * and fourteen three and a half minutes and 20 MB, where the cap leaves under a second and under half a megabyte (each
 * order adds where its made lines are and its shops' shipping, 2 to 4 KB with forty quoting shops). With many quoting
 * shops, the orders can come far apart: of forty catalogs of forty shops quoting 24 parts at random prices (those
 * above, seeds 1 to 40), one lists its 30 more orders over 1.6 million looks, as many as 162,000 apart, where a limit
 * of 600,000 looks in all stops it after 15, in under four seconds (eight on 2026-12-01); it lists all 30 in eight and
 * a half to nine and a half (measured on 2026-12-02, where the whole search took 22 on 2026-12-01). Where no order
 * comes for 250,000 looks, it stops there, and no sooner than 600,000: of six catalogs as those but of eighty quoting
 * shops, four at 600,000 with none past the quote's own (the first comes at 640,000 to 1.1 million looks, or none in
 * 2.5 million), and of six of sixty, two whose orders come up to 350,000 and 440,000 looks apart, at 600,000 with
 * those found before. A look takes about 4 to 6 microseconds with 24 parts (measured on 2026-12-05 on long searches),
 * and longer as the orders it is checked against grow (those found and not beaten by another: 7 to 9 on average where
 * about sixty were, on the longest search, of 1.6 million looks, and 10 or 11 by its end), so `most` stops it within
 * about a quarter of a minute where few are (12 to 14 seconds on one that reached it), and later where many are; with
 * more parts a look takes longer, and counts for more (searchWeight), so that it stops within about as long. The page
 * then prices a pick with the orders found, which can come to more than `sprue pick` finds, never more than with only
 * those the quote weighs unpinned. Tests lower them. */
export const madeSearch = { ways: 256, sets: 1024, looks: 600_000, pace: 250_000, most: 2_400_000 };

/** What a look of madeWays()' search (madeSearch) and a bound of quote()'s own (setSearch), past QUOTE_SHOPS quoting
 * shops, count towards their limits: one where `parts` parts or fewer are priced from shops' quotes, and past that
 * (`base` + the parts) / (`base` + `parts`), as each takes longer with more parts. Measured on 2026-12-05 on long
 * searches on one machine, a look took about 4 to 6 microseconds with 12 or 24 quoted parts (forty to eighty quoting
 * shops: their number made little difference; 7 to 9 where many orders found stay unbeaten, as a look is checked
 * against each), 8 to 10 with 48 and about 20 with 96, about in proportion to 12 more than the parts. So with 48 parts
 * a look counts as 60/36 of one, with 96 as three, and the limits stop a search after about as long whatever the
 * parts. No clock is read: the same inputs give the same quote and orders on any machine, however fast. With 24 parts
 * or fewer, as on both example products, each counts as one: madeWays()' search stops where it did before 2026-12-05,
 * and quote()'s own counts its bounds as they are. A set quote()'s search visits counts by its steps, not weighed
 * (setSearch). Tests set `parts` to Infinity to count each as one. */
export const searchWeight = { parts: 24, base: 12 };

/** searchWeight for `parts` quoted parts as [n, d]: a look or a bound counts n / d of one, n and d whole numbers. */
const weightOf = (parts: number): [number, number] =>
  parts > searchWeight.parts ? [searchWeight.base + parts, searchWeight.base + searchWeight.parts] : [1, 1];

/** How far quote()'s own search goes past QUOTE_SHOPS quoting shops (bounded() without `over`), for every set whose
 * orders could cost no more than the cheapest found: past `most` of its bounds of a branch or a set, each weighed as
 * searchWeight has it, and the sets it visited, each counted by the work of its visit (in its quicker turn of the
 * shops, in inTurn() and in its first turn alike), it stops at once, visiting no more sets and not starting again in
 * its first turn. It checks at each bound and before each set it visits, as a visit's count is known only once it is
 * done: a visit that takes it past the limit with nothing after it ends it as it would end with no limit. Stopped, the
 * quote is the cheapest order of the sets it visited, and says so (quotes.json `setsCut`): another set may cost less.
 * The limit is new on 2026-12-05, at any number of parts. Measured that day on one machine, with eighty quoting shops
 * quoting 48 parts at random prices (seven carrying a shop, the others riding with a print service), the search bound
 * 0.92 and 3.7 million branches on two catalogs, in 12 and 31 seconds (1.5 and 6.2 million weighed), and with 24 parts
 * at most 0.12 million, in about a second: a bound took about 6 to 9 microseconds with 24 parts, 8 to 13 with 48 and 20
 * to 28 with 96, or 5 to 9.5 weighed. With thirty-two to sixty-four quoting shops quoting at whole-dollar prices, most
 * of them shipping free, a bound took about 6 microseconds with 24 parts, 13 to 18 with 48 and about 31 with 96 (up to
 * 11 weighed), and the search reached the limit in 45 to 88 seconds, where before it ran on for minutes (past 21
 * million bounds in two minutes with 24 parts, and over seven minutes with 48 and 96). So 8,000,000 stopped those
 * catalogs' bounds within about a minute and a half at any number of parts, past where any of the random catalogs
 * stops; at 3,000,000 the second of those stopped after about 16 seconds, at the same total. Until 2026-12-06 it
 * counted the branches bound alone, not the sets visited: where thousands of sets cost the same, visiting them took far
 * longer. Thirty-two quoting shops quoting 26 parts at whole-dollar prices, most of them shipping free, bound 2.4
 * million branches in about 25 seconds, then held 211,521 sets bound alike and visited them at about a hundred a second
 * (about 9 milliseconds each, nine tenths of that in moveTo()), still going after five minutes. So a set visited counts
 * too, once (not again where the first turn replays a set its quicker turn visited), as one and one more for each
 * `steps` steps of laying and pricing its ways: each state moveTo() weighs for a part times one more than the shops it
 * may give it, each shop matchTo() weighs times the parts times one more than the shops, `tried` for each line of the
 * bom for each try laid, `priced` for each line for each try priced, and choose()'s (a third of one for each set of
 * shops it weighs for each line and once more, as such a pass takes about a third as long, each set it weighs again
 * from `sets`, or past twenty shops, for each set it tries, its shops and four for each offer of the lines). A tie laid
 * for madeWays() alone is neither counted nor priced, so madeWays() stops its quote where quote() does. A visit is not
 * weighed: its steps grow with the parts already. Measured that day on one machine, on eighteen catalogs of 12 to 96
 * parts and twenty to forty quoting shops, a step took about 25 to 51 nanoseconds, and a visit about 8 to 15
 * microseconds for each one it counted (12 to 13 on three whose sets weigh past twenty shops selling the bought lines),
 * where a bound took 5 to 17 weighed: a visit stops the search after about as long as as many bounds, or two to three
 * times as long with 12 parts, whose bounds are quicker, and the limit comes within about two and a quarter minutes on
 * those catalogs. The catalog above then stopped after 6,840 visits, in about a minute and a half, at $293.17. Since
 * 2026-12-07 a quoting shop riding with a fab no try is at has no ways of its own worked out (they would be laid on no
 * try), which took two fifths of a visit's steps there (its shops ride with the print services, and no try is at the
 * one the base prints at): it stops after 11,389 visits in about the same time, at the same total. Tests lower it. */
export const setSearch = { most: 8_000_000, steps: 320, tried: 4, priced: 128 };

/** What `sprue quote`, `sprue pick` and the page's build say where that search stopped at its limit (quotes.json
 * `setsCut`): a flag, not a fault, as the quote is still an order of real prices. */
export const SETS_CUT = "past eight quoting shops, the search for the cheapest set of shops stopped at its limit, so the quote's total is the "
  + "cheapest of the sets it reached and another set may cost less";
/** The same for order A or B of a first-article run (quotes.json phases[].setsCut): that order's total alone. */
export const phaseSetsCut = (name: string) => `past eight quoting shops, the search for the cheapest set of shops for order ${name} stopped `
  + `at its limit, so order ${name}'s total is the cheapest of the sets it reached and another set may cost less`;
/** Whether quote() may search for the cheapest set of quoting shops up to setSearch's limit with these rates: more
 * than QUOTE_SHOPS shops quote made parts in rates.shopQuotes. It counts every quoting shop there, not only those
 * quoting this bom's parts, so it can be true where the search does not run, never false where it does. */
export const setsSearched = (rates: FabRates) => quotingShops(rates).size > QUOTE_SHOPS;

/** Whether quote() leaves out a try whose floor is above the total of an order it keeps: tests set `floors` to false to
 * price every try, and past QUOTE_SHOPS quoting shops to try every set of them, to check that the floors change no
 * quote and that the search past QUOTE_SHOPS (bounded()) changes no total. And how many sets that search may visit
 * taking the shops in its quicker turn (quick()) before it stops and takes them in its first: tests set `quick` to 0
 * and to a few, to check that either turn, and the first after a few sets of the quicker, give the same quote. Tests
 * set `checkKept` to have rest() check each figure it keeps for a try against those it works out afresh, and bound()
 * each assignment's sum a branch takes from the one before it, `seen` to a list to have that search add each set it
 * visits to it, its shops' names in order, and `count` to an object to have it set there, as it ends, the bounds it
 * worked out, what the sets it visited counted, and what they counted when it last checked its limit (`checked`). */
export const quoteSearch: { floors: boolean; quick: number; checkKept: boolean; seen?: string[][]; count?: { bounds: number; units: number; checked?: number } } = { floors: true, quick: Infinity, checkKept: false };

/** While madeWays() runs quote(), where quote() leaves the made lines' options and each order of them it weighs. */
let collecting: { lines: string[]; fabs: QuoteLine[][]; ways: MadeWay[]; cut?: true } | undefined;

/** An order of made lines quote() weighs: each made line's option (its place in `fabs`), and for a try that counts only
 * where a line rides in a fab's parcel, that fab. With `when`, an order quote() weighs only with a bought line pinned
 * (one of moveTo()'s ties that way() keeps only where a pin makes a shop alone sell a line): it may weigh it where a
 * line is pinned to one of these shops, and, as the moveTo() call that gave it does, never where none is. A pin can
 * also make quote() weigh another order of the same cost as one listed, or one listed in another place (the pinned
 * shop sells alone, so states of a call that differed only in it merge), so with pins the order of the made lines it
 * keeps can be one listed here at another place or none listed, at the same total wherever this was fuzzed. */
export type MadeWay = { at: number[]; fab?: string; when?: string[] };

/** Every order of the made lines that quote() weighs with these inputs, in the order it weighs them, each once; and
 * the made lines (those it prices, in bom.json's order) with their options. quote() with a bought line pinned to an
 * offer weighs the same orders but where two cost as much (moveTo()'s ties, turning on the shops alone selling a
 * bought line), so each of those is here too, with the shops a pin to which could make quote() weigh it (`when`: an
 * order also weighed unpinned has none); past QUOTE_SHOPS quoting shops, those it weighs unpinned and every other that
 * could be the cheapest with some lines pinned (quote() below), until madeSearch stops it (with `cut` where it stopped short).
 * The page prices a pick with each of them (explorer.json ways), as `sprue pick` would, but where `sprue pick`'s own
 * search with the pins stops at setSearch.most (its setsCut). */
export function madeWays(bom: Bom, sourcing: Sourcing, rates: FabRates, shipping: Record<string, number>,
  need: (l: BomLine) => number = (l) => batchNeed(l, bom.units), notes: ShippingNotes = {}): { lines: string[]; fabs: QuoteLine[][]; ways: MadeWay[]; cut?: true } {
  const was = collecting;
  collecting = { lines: [], fabs: [], ways: [] };
  try {
    quote(bom, sourcing, rates, shipping, need, notes);
    const seen = new Set<string>();
    // Each once: weighed unpinned where any of its tries is, else where a pin to a shop of any of them could be.
    const byKey = new Map<string, MadeWay>();
    for (const w of collecting.ways) {
      const key = JSON.stringify([w.at, w.fab ?? null]), was = byKey.get(key);
      if (!was) byKey.set(key, { ...w, ...(w.when ? { when: [...w.when] } : {}) });
      else if (!w.when) delete was.when;
      else if (was.when) was.when = [...new Set([...was.when, ...w.when])];
    }
    return { lines: collecting.lines, fabs: collecting.fabs, ways: [...byKey.values()], ...(collecting.cut ? { cut: true as const } : {}) };
  } finally {
    collecting = was;
  }
}

/** Where each shop's shipping figure came from (catalog.json): `shippingRead` lists the shops whose figure was read
 * from their published rates, or for a shop that quoted a made part at its checkout; every other figure is an
 * estimate, with its `shippingBasis` note when there is one. `shippingVat` says whether a figure read holds VAT
 * ("included" or "excluded"; "not stated", or nothing, where the checkout did not say), `shippingUsdPerEur` the
 * dollars to the euro a figure read in euros was converted at, and `shippingVia` the service a figure read goes by,
 * as the checkout names it, for a shop whose quote prices a made part in the order.
 * `shipsWith` maps a shop to the fab whose parcel carries its parts (JLCMC's in a JLCPCB board order). */
export type ShippingNotes = { read?: string[]; basis?: Record<string, string>; vat?: Record<string, ShopQuote["vat"]>; usdPerEur?: Record<string, number>; via?: Record<string, string>; shipsWith?: Record<string, string> };

/** The shipping each shop adds to this order: a shop in `shipsWith` adds none when the order already has a made
 * line from the fab that carries its parts, and its own `shipping` otherwise. */
export function rideAlong(shipping: Record<string, number>, shipsWith: Record<string, string> | undefined,
  madeBy: Set<string>): Record<string, number> {
  const out = { ...shipping };
  for (const [shop, fab] of Object.entries(shipsWith ?? {})) if (shop !== fab && madeBy.has(fab)) out[shop] = 0;
  return out;
}

/** shipping: flat order shipping per distributor, from the catalog. need: pieces to buy per line
 * (default: the whole batch with spares); a line that needs 0 is left out of this order. */
export function quote(bom: Bom, sourcing: Sourcing, rates: FabRates, shipping: Record<string, number>,
  need: (l: BomLine) => number = (l) => batchNeed(l, bom.units), notes: ShippingNotes = {}): Quotes {
  const madeLines = bom.lines.filter((l) => l.process !== "buy" && need(l) > 0);
  const madeOpts = madeLines.map((l) => fabOptions(l, need(l), rates));
  const unmade = madeLines.filter((_, i) => !madeOpts[i].length).map((l) => l.id);
  const fabs = madeOpts.filter((o) => o.length);
  const base = fabs.map((o) => o[0]);
  // A fab that carries another shop's parts (shipsWith) can be worth using even where it isn't the cheapest for its
  // line: also try moving to it the one made line that costs least extra there, and every line it can make. Such a try
  // counts only when some line then rides with that fab; keep whichever order totals least (on a tie, the one that
  // moves fewest lines from the fab cheapest for each, then one that holds with no bought line riding in a fab's parcel,
  // then the first). The sets below place each part priced from shops' quotes, and one of them may take such a part away
  // from the fab: so where the order has such parts, the other lines alone are tried at the fab too, wherever the base
  // has none of them there.
  const tries: { made: QuoteLine[]; fab?: string; when?: string[] }[] = [{ made: base }];
  for (const fab of new Set(Object.values(notes.shipsWith ?? {}))) for (const others of base.some((q) => q.shopQuote) ? [false, true] : [false]) {
    if (base.some((q) => (!others || !q.shopQuote) && q.supplier === fab)) continue;
    const at = fabs.map((o, i) => (others && base[i].shopQuote ? undefined : o.find((q) => q.supplier === fab)));
    const extra = at.map((q, i) => (q ? q.orderUsd - base[i].orderUsd : Infinity));
    const one = extra.indexOf(Math.min(...extra));
    if (!at[one]) continue;
    tries.push({ made: base.map((q, i) => (i === one ? at[i]! : q)), fab });
    if (at.filter(Boolean).length > 1) tries.push({ made: base.map((q, i) => at[i] ?? q), fab });
  }
  // A shop rides with a carrier only if it sells a bought line here or makes a made one.
  const boughtSellers = new Set(bom.lines.filter((l) => l.process === "buy" && need(l) > 0)
    .flatMap((l) => (sourcing.lines.find((s) => s.lineId === l.id)?.offers ?? []).map((o) => o.supplier)));
  const sellers = new Set([...boughtSellers, ...fabs.flat().map((q) => q.supplier)]);
  // A plastic print goes where the order costs least with each shop's shipping counted, as a part priced from shops'
  // quotes does (below), not to the print service cheapest for it before shipping. On top of each try above, for each
  // set of the print services, each print more than one of them makes takes its cheapest option from those services,
  // but where the try moved it to its fab, which it stays at (2^services tries, not services^prints); and where a
  // service of the set that a shop selling or making a line here rides with (shipsWith) is left with no print, also
  // the way that gives each such service of the set a print of its own, a different one each, the prints costing
  // least extra in all (then moving fewest from the service cheapest for each), but not a service a line the try
  // keeps is at already (a print at the try's fab or at the one service making it; a part priced from shops' quotes
  // does not count, as the sets below may move it away). A way that puts the prints at some services costs no less
  // than one of that set's ways on the try placing its other lines: those use no service it doesn't, and each it uses
  // that a shop rides with, and their prints cost no more in all (each at the cheapest of the set for it, but those
  // given to such a service, which cost least extra of every way to give them).
  const fabLines = madeLines.filter((_, i) => madeOpts[i].length);
  const printAt = fabs.map((o, i) => (!base[i].shopQuote && fabLines[i].process === "print" && o.length > 1 ? o : []));
  const printShops = [...new Set(printAt.flat().map((q) => q.supplier))];
  const carried = new Set(Object.entries(notes.shipsWith ?? {}).filter(([s, f]) => s !== f && sellers.has(s)).map(([, f]) => f));
  if (printShops.length > 1) for (const t of [...tries]) for (let m = 1; m < 1 << printShops.length; m++) {
    const inSet = (s: string) => (m & (1 << printShops.indexOf(s))) !== 0;
    const moves = (i: number) => printAt[i].length > 0 && t.made[i].supplier !== t.fab;
    const made = t.made.map((q, i) => (moves(i) ? printAt[i].find((x) => inSet(x.supplier)) : q));
    if (!made.every(Boolean)) continue;
    if (made.some((q, i) => q !== t.made[i])) tries.push({ made: made as QuoteLine[], fab: t.fab });
    const held = new Set(made.flatMap((q, i) => (moves(i) || base[i].shopQuote ? [] : [q!.supplier])));
    const want = printShops.filter((s) => inSet(s) && carried.has(s) && !held.has(s));
    if (want.every((s) => made.some((q, i) => moves(i) && q!.supplier === s))) continue;
    let way: QuoteLine[] | undefined, least = Infinity, fewest = Infinity;
    // Each service of `want` in turn takes a print not yet given one, as every way of doing so is tried. A way already
    // dearer than the least found so far is dropped, so one moving fewer lines wins only at the same cost.
    const give = (k: number, w: QuoteLine[], given: number[], extra: number) => {
      if (extra > least + 1e-9) return;
      if (k === want.length) {
        const n = w.filter((q, i) => q.supplier !== base[i].supplier).length;
        if (extra < least - 1e-9 || n < fewest) [way, least, fewest] = [w, extra, n];
        return;
      }
      w.forEach((q, i) => {
        const x = moves(i) && !given.includes(i) ? printAt[i].find((y) => y.supplier === want[k]) : undefined;
        if (x) give(k + 1, w.map((y, j) => (j === i ? x : y)), [...given, i], extra + x.orderUsd - q.orderUsd);
      });
    };
    give(0, made as QuoteLine[], [], 0);
    if (way) tries.push({ made: way, fab: t.fab });
  }
  // A part priced from shops' quotes can come from any shop that quoted it, and each shop's shipping is counted once
  // whatever it sends, so the shop cheapest for the part alone may not be the cheapest order. As choose() does for
  // bought lines: on top of each try above, for each set of the shops that quoted, each such part takes its cheapest
  // quote from those shops (2^shops tries, not shops^parts); where only shipping depends on the shops used, the
  // cheapest order is one of them. A shop that carries another's parts (shipsWith), where a shop riding with it sells
  // or makes a line here, is worth a part even where the set has a cheaper shop for each: so in each set, every such
  // shop also takes a part of its own, the parts costing least extra in all, of every way. And a shop that quoted and
  // rides with a fab puts a line in that fab's parcel only with a part of its own: on a try that moves a line to the
  // fab, each such shop of the set takes a part as well, one at a time. Of every way to give each such part to a shop
  // that quoted it, each priced as here with only that shop's quote for the part, take the cheapest: its other lines
  // are where one of the tries above puts them (its prints as one of the print services' sets does, as above), and its
  // parts go to some set of shops, each with a part; that set's
  // picks on that try, with every carrier there given a part this way (and the shop of the set riding with the try's
  // fab, where that is what rides there), cost no more (the parts no more, the shops no more, every carrier there for
  // its riders, and the bought lines' shops, chosen again for that order by priceWith, no more than that way's there).
  // So up to QUOTE_SHOPS shops, where every set is tried, and up to twenty selling the bought lines, where choose()
  // tries every set of those, the quote is the cheapest of every way (to within a cent a line: ways are compared on totals of lines rounded to the cent,
  // the bought lines' shops chosen on prices before rounding), each
  // bought line's offer chosen of its offers and each plastic print's service of those that print it as well
  // (adapters/fab.test.ts checks it against every way on random catalogs, against every way of the bought lines'
  // offers too, and of a board's fabs beside several prints), where each shop that quoted has a shipping figure in
  // catalog.json: one with none counts as $0 where it sends a quoted part and at its print rates' figure
  // where it only prints, so a part sent there can cost less than none (such an order names the shop in noShipping,
  // which the gates refuse). Past QUOTE_SHOPS shops, first each shop added to the base's, and each shop with only the
  // base's for the parts it did not quote, each with each one and each two of its carriers given a part as well as
  // all of them (where they are up to QUOTE_SHOPS); then every set whose ways could cost no more than the cheapest
  // order found, each with all its carriers given a part at once (bounded(), below), so the quote is the cheapest of
  // every way there too (of orders that cost the same, not always the one trying every set keeps), where every price
  // is a number, the floors hold (floored, below) and the search ends within its limit (setSearch, else `setsCut`);
  // elsewhere only the first sets, not always the cheapest. A set's try on a shipsWith try counts as that one does,
  // only where a line rides with its fab.
  const quotedAt = fabs.map((o, i) => (base[i].shopQuote ? o : []));
  // What a look of madeWays()' search past QUOTE_SHOPS, and a bound of the quote's own, counts towards their limits:
  // `weight[0] / weight[1]` of one, by the number of parts priced from quotes (searchWeight). A count is past a limit
  // where the count times the first is more than the limit times the second, so with whole numbers the comparison is
  // exact, and with a weight of 1 (24 parts or fewer) it is the count against the limit as it is.
  const weight = weightOf(quotedAt.filter((o) => o.length).length);
  const past = (count: number, limit: number) => count * weight[0] > limit * weight[1];
  // The quote's own search past QUOTE_SHOPS counts its bounds so weighed and the sets it visits as setSearch counts
  // them, not weighed (their steps grow with the parts already): it is past setSearch.most where the two together are.
  const setsPast = (bounds: number, units: number) => bounds * weight[0] + units * weight[1] > setSearch.most * weight[1];
  const quoteShops = [...new Set(quotedAt.flat().map((q) => q.supplier))];
  const baseShops = quotedAt.flatMap((o, i) => (o.length ? [base[i].supplier] : []));
  // Every set up to QUOTE_SHOPS shops, and past it where a test prices every try (quoteSearch.floors off, on catalogs
  // of a few more shops); else first the few sets below, then those bounded() finds.
  const everySet = quoteShops.length <= QUOTE_SHOPS || !quoteSearch.floors;
  const sets = everySet
    ? Array.from({ length: 2 ** quoteShops.length - 1 }, (_, m) => new Set(quoteShops.filter((_, k) => Math.floor((m + 1) / 2 ** k) % 2)))
    : quoteShops.flatMap((s) => [new Set([...baseShops, s]), new Set([s, ...quotedAt.flatMap((o, i) => (o.some((q) => q.supplier === s) ? [] : [base[i].supplier]))])]);
  const carriers = [...new Set(Object.values(notes.shipsWith ?? {}))]
    .filter((f) => quoteShops.includes(f) && Object.entries(notes.shipsWith ?? {}).some(([s, g]) => g === f && s !== f && sellers.has(s)));
  // A board's shipping is in its price (priceWith).
  const boards = new Set(bom.lines.filter((l) => l.process === "pcb").map((l) => l.id));
  // A shop that alone sells a bought line here (of its offers with a price, as choose() reads them) ships it whatever
  // the way.
  const soleSellers = new Set(bom.lines.filter((l) => l.process === "buy" && need(l) > 0).flatMap((l) => {
    const opts = options(l, need(l), sourcing.lines.find((s) => s.lineId === l.id)?.offers ?? []);
    const priced = opts.some((x) => !Number.isNaN(x.orderUsd)) ? opts.filter((x) => !Number.isNaN(x.orderUsd)) : opts;
    const shops = new Set(priced.map((x) => x.o.supplier));
    return shops.size === 1 ? [...shops] : [];
  }));
  // For each try above, the shops of its lines not priced from quotes: a set's way laid on that try leaves each of them
  // its shipping to pay whatever the way (`fixed`, but for a board fab, whose shipping is in the board's price, and with
  // each shop alone selling a bought line), and a shop riding with one of them (`held`, a board fab included) rides
  // whatever the way; and the try's fab. Each different one, once (keyed as JSON, as a shop's name may hold any text).
  const triedSeen = new Set<string>();
  const byTry = tries.flatMap(({ made, fab }) => {
    const held = new Set(made.flatMap((q, i) => (quotedAt[i].length ? [] : [q.supplier])));
    const fixed = new Set([...made.flatMap((q, i) => (quotedAt[i].length || boards.has(q.lineId) ? [] : [q.supplier])), ...soleSellers]);
    const key = JSON.stringify([[...held].sort(), [...fixed].sort(), fab ?? null]);
    if (triedSeen.has(key)) return [];
    triedSeen.add(key);
    return [{ held, fixed, fab }];
  });
  // The shops paid whatever the way on every try: no tie turns on them.
  const paidAlways = new Set([...byTry[0].fixed].filter((s) => byTry.every((t) => t.fixed.has(s))));
  // priceWith puts a shop's lines in a fab's parcel only where its own shipping is not a known 0, as riding then saves
  // it none: catalog.json's figure, or with none, for a shop sending only made lines not priced from quotes, its print
  // rates' (a board fab's being 0). So a shop holding a quoted part or a bought line rides where its figure is not 0,
  // and any other surely rides only where its figure, or with none its print rates', is not 0.
  const sends = (s: string) => (shipping[s] ?? printShipping(rates, s)) !== 0;
  /** `picks` with each shop of `fs` given a part it quoted, a different part each, costing least extra in all, of every
   * way (a part already at its shop costs none, so a shop the set uses keeps a part of its own when another moves
   * away). Of ways that cost the same, for each try above with its lines not priced from quotes (byTry), the one whose
   * other parts' shops ship least on that try (so a part moves where that frees a shop), each paid whatever the way
   * there counting none, as does each riding with one of `fs` or with a shop of such a line, as it rides in that parcel
   * whatever the way; and on a try with a fab that none of those lines' shops, no shop of `fs` and no shop alone
   * selling a bought line surely rides with (`sends`), also the one of those that keeps a part at a shop riding with
   * the fab whose own shipping is not 0, as the try counts only where a line does; each then the one that leaves most
   * parts at the shop cheapest for each (so no part moves for nothing), then the first. None where there is no such
   * way. Worked out part by part, keeping the best way for each set of the shops of `fs` given a part so far and of the
   * other shops the quoted parts use so far (but those paid whatever the way on every try), those other shops kept
   * track of only where they and `fs` are up to 12, as they always are with up to QUOTE_SHOPS quoting shops; past that,
   * of ways that cost the same, the one that moves fewest, or with `exact`, matchTo()'s way. */
  // For madeWays(): each way moveTo() gives only as a tie (below), with the shops a pin to which could make it weighed.
  const tiedWhen = new WeakMap<QuoteLine[], string[]>();
  // The steps taken to lay and price the tries, as setSearch counts a set's visit: moveTo()'s (each state of a part's
  // step times one more than the shops of `fs`), matchTo()'s (each shop of `fs` times the parts times one more than the
  // shops, as assign() takes them), setSearch.tried for each line of the bom for each try laid (but a tie laid for
  // madeWays() alone), setSearch.priced for each line for each try priced, and choose()'s.
  let stepsTaken = 0;
  const moveTo = (picks: QuoteLine[], fs: string[], exact = false): QuoteLine[][] => {
    const others = [...new Set(picks.flatMap((q, i) => (quotedAt[i].length && !fs.includes(q.supplier) && !paidAlways.has(q.supplier) ? [q.supplier] : [])))];
    const track = fs.length + others.length <= 12;
    if (!track && exact) return matchTo(picks, fs);
    // A state is a number: the shops of `fs` given a part so far, times `width`, plus (where tracked) the other shops
    // used so far. Each part's step keeps, for each state reached, its cost, its moves, the state it came from and the
    // shop of `fs` given this part (-1 for none); the states in the order first reached, as the first way found is kept.
    const width = track ? 2 ** others.length : 1, size = 2 ** fs.length * width, all = 2 ** fs.length - 1;
    let usd = new Float64Array(size), moves = new Int32Array(size), seen = new Uint8Array(size), list = [0];
    let nUsd = new Float64Array(size), nMoves = new Int32Array(size), nSeen = new Uint8Array(size);
    seen[0] = 1;
    const steps = picks.map((p, i) => {
      const from = new Int32Array(size), gave = new Int8Array(size), next: number[] = [];
      const keep = (st: number, u: number, m: number, prev: number, k: number) => {
        if (!nSeen[st]) { nSeen[st] = 1; next.push(st); }
        else if (!(u < nUsd[st] - 1e-9 || (u <= nUsd[st] + 1e-9 && m < nMoves[st]))) return;
        nUsd[st] = u; nMoves[st] = m; from[st] = prev; gave[st] = k;
      };
      const o = track && quotedAt[i].length ? others.indexOf(p.supplier) : -1, stays = Number(p.supplier !== base[i].supplier);
      // Each shop of `fs` with its quote for this part, if it quoted it.
      const to = fs.map((f) => quotedAt[i].find((x) => x.supplier === f));
      const extra = to.map((q) => (q ? q.orderUsd - p.orderUsd : 0)), moved = to.map((q) => Number(q?.supplier !== base[i].supplier));
      stepsTaken += list.length * (1 + fs.length);
      for (const st of list) {
        const got = Math.floor(st / width), used = st % width;
        keep(got * width + (o < 0 ? used : used | (1 << o)), usd[st], moves[st] + stays, st, -1);
        for (let k = 0; k < fs.length; k++) {
          if (to[k] && !(got & (1 << k))) keep((got | (1 << k)) * width + used, usd[st] + extra[k], moves[st] + moved[k], st, k);
        }
      }
      for (const st of list) seen[st] = 0;
      [usd, nUsd, moves, nMoves, seen, nSeen, list] = [nUsd, usd, nMoves, moves, nSeen, seen, next];
      return { from, gave, to };
    });
    const done = list.filter((st) => Math.floor(st / width) === all);
    if (!done.length) return [];
    const least = Math.min(...done.map((st) => usd[st]));
    const tied = done.filter((x) => usd[x] <= least + 1e-9);
    const ridesWith = (s: string, f?: string) => f !== undefined && s !== f && notes.shipsWith?.[s] === f;
    const way = ({ held, fixed, fab }: (typeof byTry)[number], keep: boolean) => {
      const rides = others.map((s) => [...held, ...fs].some((f) => ridesWith(s, f)));
      const ship = (st: number) => others.reduce((t, x, k) => t + ((st % width) & (1 << k) && !fixed.has(x) && !rides[k] ? shipping[x] ?? 0 : 0), 0);
      const kept = (st: number) => !keep || others.some((x, k) => (st % width) & (1 << k) && ridesWith(x, fab) && shipping[x] !== 0);
      let best = -1;
      for (const st of tied) if (kept(st) && (best < 0 || ship(st) < ship(best) - 1e-9 || (ship(st) <= ship(best) + 1e-9 && moves[st] < moves[best]))) best = st;
      return best;
    };
    const states = [...new Set(byTry.flatMap((t) => {
      // A try with a fab counts only where a line rides with it: where none of its other lines, no shop of `fs` and no
      // shop alone selling a bought line surely does, also the way that keeps a part at a shop riding with it.
      const surely = [...[...t.held].filter(sends), ...[...fs, ...soleSellers].filter((s) => shipping[s] !== 0)];
      const keep = track && t.fab !== undefined && !surely.some((s) => ridesWith(s, t.fab));
      return [way(t, false), ...(keep ? [way(t, true)] : [])];
    }))].filter((st) => st >= 0);
    const path = (best: number) => {
      const moved = [...picks];
      for (let i = picks.length - 1, st = best; i >= 0; st = steps[i].from[st], i--) if (steps[i].gave[st] >= 0) moved[i] = steps[i].to[steps[i].gave[st]]!;
      return moved;
    };
    if (!collecting || !track) return states.map(path);
    // For madeWays(), after those, every other way that costs as little: which of them way() keeps turns on the shops
    // alone selling a bought line, and a pin makes its shop one. Of this call's states as they are with no pin, a pin
    // can make way() keep one only by taking the shipping off a shop it uses that a way kept does not (each other way's
    // shipping can only fall, and a shop both use comes off both), so each says which of its shops, not used by every
    // way kept, a pin could make alone sell a line (one selling a bought line), and one with none is never kept. (A pin
    // to one of them is needed, not always enough: it must take off as much as the way kept costs less in shipping.
    // With a pin, the pinned shop leaves `others`, so states that differed only in it merge, and the path kept for
    // them can be another of the same cost: see MadeWay.)
    return [...states.map(path), ...tied.filter((st) => !states.includes(st)).flatMap((st) => {
      const when = others.filter((x, k) => (st % width) & (1 << k) && boughtSellers.has(x) && states.some((s) => !((s % width) & (1 << k))));
      if (!when.length) return [];
      const moved = path(st);
      tiedWhen.set(moved, when);
      return [moved];
    })];
  };
  /** moveTo() where the shops are too many to keep track of, as past QUOTE_SHOPS quoting shops they can be: `picks`
   * with each shop of `fs` given a part it quoted, a different part each, costing least extra in all, of every way (a
   * part already at its shop costs none): the shops and parts matched by assign(). None where there is no such way. Of
   * ways that cost the same, the one assign() finds. */
  const matchTo = (picks: QuoteLine[], fs: string[]): QuoteLine[][] => {
    const parts = picks.flatMap((_, i) => (quotedAt[i].length ? [i] : []));
    const to = fs.map((f) => parts.map((i) => quotedAt[i].find((x) => x.supplier === f)));
    stepsTaken += fs.length * parts.length * (1 + fs.length);
    const got = assign(to.map((qs) => qs.map((q, j) => (q ? q.orderUsd - picks[parts[j]].orderUsd : Infinity))));
    if (!got) return [];
    const moved = [...picks];
    got.forEach((j, k) => { moved[parts[j]] = to[k][j]!; });
    return [moved];
  };
  // Each one of `xs` and each two of them, in order.
  const upToTwo = (xs: string[]) => xs.flatMap((a, i) => [[a], ...xs.slice(i + 1).map((b) => [a, b])]);
  // The shops that quoted a part and ride with a fab (shipsWith), each with its fab.
  const quotedRiders = Object.entries(notes.shipsWith ?? {}).filter(([s, f]) => s !== f && quoteShops.includes(s));
  // A set's picks and its carriers' parts depend on the set alone, but for the ties broken for each try (laid on a
  // try, they take the place of every part priced from quotes): each is worked out once (past QUOTE_SHOPS shops, two
  // ways of making a set can make the same one; a set is keyed by its shops' places in quoteShops, as a name may hold
  // any text), and every way of it laid on every try (a quoting rider's ways only on tries with its fab, so they are
  // worked out only when a try has that fab, as moveTo() would otherwise weigh them for nothing; lay() reads a fab
  // named "" as none and lays that rider's ways on every try).
  const setsSeen = new Set<string>();
  // The tries so far, which each set's ways are laid on, and their fabs.
  const plain = [...tries], triedAt = new Set(plain.map((t) => t.fab));
  const ways = (allowed: Set<string>, exact: boolean) => {
    const key = `${Number(exact)} ${quoteShops.flatMap((s, k) => (allowed.has(s) ? [k] : [])).join(",")}`;
    if (setsSeen.has(key)) return [];
    setsSeen.add(key);
    const picks = base.map((b, i) => (quotedAt[i].length ? quotedAt[i].find((q) => allowed.has(q.supplier)) : b));
    if (!picks.every(Boolean)) return [];
    // Every carrier of the set with a part of its own (one the set uses can lose its part to another and need one back).
    const inSet = carriers.filter((f) => allowed.has(f));
    // But for the few sets tried first past QUOTE_SHOPS shops, all of them at once: for those, as many at once as the
    // search works through every set of, and no more (its ways grow with every set of the shops given a part).
    const groups: { fs: string[]; at?: string }[] = [
      ...(!inSet.length ? [] : exact ? [inSet] : [...upToTwo(inSet).filter((g) => g.length < inSet.length), ...(inSet.length <= QUOTE_SHOPS ? [inSet] : [])])
        .map((fs) => ({ fs })),
      ...quotedRiders.filter(([r, at]) => (!at || triedAt.has(at)) && allowed.has(r) && !inSet.includes(r))
        .flatMap(([r, at]) => (exact || !inSet.length ? [[...inSet, r]] : [[r], ...(inSet.length < QUOTE_SHOPS ? [[...inSet, r]] : [])]).map((fs) => ({ fs, at }))),
    ];
    return [{
      picks: picks as QuoteLine[],
      moves: groups.flatMap(({ fs, at }) => moveTo(picks as QuoteLine[], fs, exact).filter((m) => m.some((q, i) => q !== picks[i])).map((m) => ({ m, at }))),
    }];
  };
  const lay = (bySet: ReturnType<typeof ways>) => {
    for (const t of plain) for (const { picks, moves } of bySet) {
      const on = (m: QuoteLine[]) => t.made.map((b, i) => (quotedAt[i].length ? m[i] : b));
      const made = on(picks);
      if (made.some((q, i) => q !== t.made[i])) {
        tries.push({ made, fab: t.fab });
        stepsTaken += setSearch.tried * bom.lines.length;
      }
      for (const { m, at } of moves) {
        if (at && at !== t.fab) continue;
        tries.push({ made: on(m), fab: t.fab, ...(tiedWhen.has(m) ? { when: tiedWhen.get(m) } : {}) });
        if (!tiedWhen.has(m)) stepsTaken += setSearch.tried * bom.lines.length;
      }
    }
  };
  if (quoteShops.length >= 2) lay(sets.flatMap((allowed) => ways(allowed, everySet)));
  // Many tries share their picks (a shipsWith try's quoted parts are set again by each set, and often one shop's quote
  // is the cheapest of a set for every part): price each set of picks at most once (none whose floor leaves it out,
  // below). Every pick is one of its line's options (fabs), so its place there keys it.
  const pricedWith = new Map<string, ReturnType<typeof priceWith>>();
  // And choose() reads an order's made lines only for the weight it gives each shop selling a bought line (none where it
  // rides in a fab's parcel or a made line pays its shipping): search once for each different weighing and set of shops
  // riding in the try's fab's parcel (chooseRiding()), keeping each line's pick by its place among the line's options.
  // Each riding shop is keyed by its place among the shops selling the bought lines, not its name, which may hold any
  // text (joined by line breaks, the names of riders "a\nb" and of "a" and "b" would be one key).
  const chosenFor = new Map<string, number[]>();
  // A try with a fab is priced again with its fab (priceWith then buys a line riding in its parcel where it can) only
  // where it has a line from the fab, no line rides there as priced without it, and a shop selling a bought line rides
  // with it.
  const boughtRide = new Set(Object.entries(notes.shipsWith ?? {}).filter(([s, f]) => s !== f && boughtSellers.has(s)).map(([, f]) => f));
  const keyOf = (made: QuoteLine[]) => made.map((q, i) => fabs[i].indexOf(q)).join(",");
  // Made lines a try with no fab has hold with nothing riding: a try with a fab and the same made lines is that try.
  // (Past twenty shops selling the bought lines, its search for a line riding could find a mix that the search for
  // every line, dropping one shop at a time, missed: the order would then need a line riding where its made lines need
  // none, and the page would keep one on every pick that `sprue pick` quotes without.)
  const plainMade = new Set(tries.filter((t) => t.fab === undefined && !t.when).map((t) => keyOf(t.made)));
  const candidates = tries.filter((t) => t.fab === undefined || !plainMade.has(keyOf(t.made)));
  // Where many shops sell the bought lines, searching their shops is most of a quote's time, and each set of the print
  // services weighs them anew. So each try first gets a floor under its total (floor()), and the tries are priced from the lowest floor up, the
  // base order first. Once a floor is more than six tenths of a cent above the least total of a try kept so far, and a
  // billionth of that total more (for the error of adding such sums up in floating point), that try comes to a cent or
  // more above it once rounded to the cent, as does every try after it: none of them could be the order kept, so none
  // is priced. A try with a fab and no line riding there is not kept, and sets no least total. The tries priced are
  // compared in their own order, as all of them were, so the order kept is the one it was. A floor that is no number (a
  // price that is none) is priced first. The floors hold where the shipping of each shop selling or making a line here,
  // as priceWith reads it, is none or a number of 0 or more (for a shop named as a property every object has, such as
  // valueOf, with no figure in catalog.json, it is that property), and each print service's in rates.json too, every
  // price a number of 0 or more or none and each line's id its own: elsewhere every try is priced, as before. (A
  // comment in catalog.json's shipping, a key starting with "_" that no shop here is named, is no figure the quote
  // reads.) On input of other types than quote()'s, which catalog.json's checks refuse, a try left out is not priced,
  // so it does not throw where pricing it would (a notes.read that is no list, say). And the check reads each print
  // service's shipping in rates.json and each shop's here before any try is priced: a getter there that throws, which
  // no JSON file has, throws then, where pricing might not read it.
  const boughtOpts = bom.lines.filter((l) => l.process === "buy" && need(l) > 0)
    .map((l) => options(l, need(l), sourcing.lines.find((s) => s.lineId === l.id)?.offers ?? [])).filter((o) => o.length);
  const sellerShops = [...new Set(boughtOpts.flat().map((x) => x.o.supplier))];
  const figure = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x >= 0;
  const price = (x: unknown) => typeof x === "number" && !(x < 0);
  const object = (x: unknown): x is object => typeof x === "object" && x !== null;
  // The shipping figures as priceWith reads them, in rideAlong()'s copy: a plain object's own figures.
  const figures: Record<string, unknown> = object(shipping) ? { ...shipping } : {};
  const floored = quoteSearch.floors && object(shipping) && object(rates) && object(rates.print)
    && [...sellerShops, ...fabs.flat().map((q) => q.supplier)].every((s) => figures[s] === undefined || figure(figures[s]))
    && Object.values(rates.print).every((p) => object(p) && (p.shippingUsd === undefined || figure(p.shippingUsd)))
    && boughtOpts.flat().every((x) => price(x.orderUsd)) && fabs.flat().every((q) => price(q.orderUsd))
    && new Set(bom.lines.map((l) => l.id)).size === bom.lines.length;
  // Each bought line at its cheapest offer, rounded as toLine() rounds it; and the bought lines that no shop selling a
  // line alone (soleSellers, which every order buys from) sells.
  const boughtLeast = boughtOpts.reduce((t, o) => t + round(o.reduce((m, x) => Math.min(m, x.orderUsd), Infinity)), 0);
  const open = boughtOpts.filter((o) => !o.some((x) => soleSellers.has(x.o.supplier)));
  const floorOf = new Map<string, number>();
  /** An order's made lines as priceWith prices them, their shops' shipping as it charges them (`usd`), and the shipping
   * it weighs each shop selling a bought line at (`weigh`, in sellerShops' order: none for a shop a made line pays
   * already or riding in a fab's parcel), as floor() below reads them: what any mix of bought lines adds to the order is
   * their prices and the shipping of their shops so weighed. */
  const fixedOf = (made: QuoteLine[]) => {
    const madeBy = new Set(made.map((q) => q.supplier));
    const paid = new Set(made.filter((q) => !boards.has(q.lineId)).map((q) => q.supplier));
    const quotedFrom = new Set(made.filter((q) => q.shopQuote).map((q) => q.supplier));
    // As rideAlong() has it: none for a shop riding with a shop making a line here, else its own figure.
    const charge = (s: string) => {
      const f = notes.shipsWith?.[s];
      return (f !== undefined && f !== s && Object.hasOwn(notes.shipsWith!, s) && madeBy.has(f) ? 0 : (figures[s] as number | undefined))
        ?? (quotedFrom.has(s) ? 0 : printShipping(rates, s));
    };
    return { usd: made.reduce((t, q) => t + q.orderUsd, 0) + [...paid].reduce((t, s) => t + charge(s), 0),
      weigh: Float64Array.from(sellerShops, (s) => (paid.has(s) ? 0 : charge(s))) };
  };
  /** No more than priceWith's total for these made lines before it is rounded to the cent, with or without a fab: the
   * made lines, the shipping of their shops as priceWith charges it, each bought line at its cheapest offer, and the
   * shipping of the shops the bought lines come from, none for one a made line pays already: that of each shop selling
   * a line alone, as every order buys from it, and of the lines no such shop sells, the most that the shop selling one
   * that priceWith would charge least is charged, as one of those shops is. */
  const floor = (made: QuoteLine[]) => {
    const key = keyOf(made);
    let f = floorOf.get(key);
    if (f === undefined) {
      const ship = rideAlong(shipping, notes.shipsWith, new Set(made.map((q) => q.supplier)));
      const paid = new Set(made.filter((q) => !boards.has(q.lineId)).map((q) => q.supplier));
      const quotedFrom = new Set(made.filter((q) => q.shopQuote).map((q) => q.supplier));
      const charge = (s: string) => ship[s] ?? (quotedFrom.has(s) ? 0 : printShipping(rates, s));
      const weigh = new Map(sellerShops.map((s) => [s, paid.has(s) ? 0 : charge(s)]));
      f = made.reduce((t, q) => t + q.orderUsd, boughtLeast) + [...paid].reduce((t, s) => t + charge(s), 0)
        + [...soleSellers].reduce((t, s) => t + weigh.get(s)!, 0)
        + open.reduce((most, o) => Math.max(most, o.reduce((m, x) => Math.min(m, weigh.get(x.o.supplier)!), Infinity)), 0);
      floorOf.set(key, f);
    }
    return f;
  };
  // Each bought line's offers as priceWith chooses from them (those with a price, where any has one) and the cheapest,
  // rounded as toLine() rounds it; and the lines no shop selling a line alone sells.
  const offered = boughtOpts.map((o) => (o.some((x) => !Number.isNaN(x.orderUsd)) ? o.filter((x) => !Number.isNaN(x.orderUsd)) : o));
  const cheapest = offered.map((o) => round(o.reduce((m, x) => Math.min(m, x.orderUsd), Infinity)));
  const free = offered.flatMap((o, l) => (o.some((x) => soleSellers.has(x.o.supplier)) ? [] : [l]));
  const apart = free.every((l, i) => free.every((m, h) => h <= i || offered[l].every((x) => offered[m].every((y) => x.o.supplier !== y.o.supplier))));
  /** Past QUOTE_SHOPS quoting shops, each set of them (`visit`) whose ways could cost `most` or less, by branch and
   * bound: each shop in turn put in the set or left out, the branch with the lowest bound taken up first, and a branch
   * left once its bound is above `most`. Any way giving each quoted part to a shop costs no less than the bound of a
   * branch that holds its set (the shops given a part, each with one): the least, over the tries above, of their made
   * lines not priced from quotes, each bought line at its cheapest, and the shipping (each shop of the set and of those
   * lines, but one riding where its fab may be in the set; of the bought lines no shop alone sells, lines no two of
   * which share a seller, each at least the least of its sellers' offer and shipping); plus the quoted parts, each at
   * least its cheapest from a shop that may be in the set, and that sum raised either by giving each shop in the set a
   * part of its own (the least extra, by assign()) or by the shipping of shops not yet decided (by dual ascent, as a
   * facility location search bounds its branches), whichever raises it more. A set with a shop that is the first of
   * the set for no part is left out, but for a carrier and one shop riding with a fab: the way with that shop's parts
   * at their first shops costs no more, as nothing else rides with it. So the set of a cheapest way is visited, and
   * its ways (every carrier, and that shop, given a part at once: moveTo() with `exact`) cost no more than that way.
   * With `over`, the bound is of a way's fixedOf() alone (its made lines and their shipping, nothing bought), with the
   * least each shop selling a bought line could be weighed at by a way of the branch, and a branch is left
   * where `over` says so of those (bound above its clear(), with a look() counted for each branch made and each taken
   * up), not by `most`. Without `over`, it stops at once where its bounds, weighed as a look is (searchWeight), and
   * the sets it visited, each counted as `visit` returns (setSearch, not weighed), pass setSearch.most (checked at each
   * bound and before each set), visiting no more sets, and returns true (else false): the sets it visited may then not
   * be every set whose ways could cost `most` or less. */
  const bounded = (most: () => number, visit: (allowed: Set<string>) => number | void,
    over?: { look: () => boolean; clear: (at: number, low: Float64Array, since?: number) => number; found: () => number }): boolean => {
    const rideTo = new Map(Object.entries(notes.shipsWith ?? {}).filter(([s, f]) => s !== f));
    const printed = new Map<string, number>();
    const fromRates = (s: string) => {
      if (!printed.has(s)) printed.set(s, printShipping(rates, s));
      return printed.get(s)!;
    };
    // For each try above, its made lines not priced from quotes (and the bought lines at their cheapest): their price,
    // their shops and the shops they pay. And each shop rest() charges or weighs, as the try has it (`shop`): its place
    // among quoteShops and that of the fab it rides with (-1 for none), whether that fab makes a line of the try,
    // whether the try pays it, and its own figure; those of the shops the try pays, of each quoting shop and of each
    // shop selling a bought line.
    const quoteIndex = new Map(quoteShops.map((s, k) => [s, k]));
    type Shop = { s: string; q: number; fq: number; rides: boolean; paid: boolean; figure: number | undefined };
    const seen = new Set<string>();
    const per = plain.flatMap((t) => {
      const nq = t.made.filter((_, i) => !quotedAt[i].length);
      const key = t.made.map((q, i) => (quotedAt[i].length ? -1 : fabs[i].indexOf(q))).join(",");
      if (seen.has(key)) return [];
      seen.add(key);
      const by = new Set(nq.map((q) => q.supplier)), paid = new Set(nq.filter((q) => !boards.has(q.lineId)).map((q) => q.supplier));
      const shops = new Map<string, Shop>();
      const shop = (s: string) => {
        let x = shops.get(s);
        if (!x) {
          const f = rideTo.get(s);
          x = { s, q: quoteIndex.get(s) ?? -1, fq: f === undefined ? -1 : quoteIndex.get(f) ?? -1, rides: f !== undefined && by.has(f),
            paid: paid.has(s), figure: figures[s] as number | undefined };
          shops.set(s, x);
        }
        return x;
      };
      return [{ usd: nq.reduce((x, q) => x + q.orderUsd, cheapest.reduce((x, y) => x + y, 0)), own: nq.reduce((x, q) => x + q.orderUsd, 0), by, paid,
        shop, paying: [...paid].map(shop), quoting: quoteShops.map(shop), selling: sellerShops.map(shop) }];
    });
    // The least, over those tries, of an order's total but for the quoted parts' prices, as low as any set within `may`
    // (1 for each quoting shop that may be in it) could make it, the shops `chosen` paid: each shop riding where its fab
    // may be in the order and paid where it may be. And of the bought lines no shop alone sells, lines no two of which
    // share a seller (taken greedily, the most first): each buys from a shop of its own, so each adds at least the
    // least, over its sellers, of the offer's price above the line's cheapest and the seller's shipping. With `over`,
    // the made lines and their shops' shipping alone, and in `fresh` the least each shop selling a bought line is
    // weighed at (`weighed` once bound() has a bound from it; as it was where bound() has none).
    let weighed = new Float64Array(sellerShops.length), fresh = new Float64Array(sellerShops.length);
    const may = new Uint8Array(quoteShops.length);
    // The shipping as rideAlong() makes it with the shops of the try and of `may`.
    const charge = (x: Shop) => (x.rides || (x.fq >= 0 && may[x.fq] === 1) ? 0 : x.figure) ?? (x.q >= 0 && may[x.q] === 1 ? 0 : fromRates(x.s));
    const weigh = (x: Shop) => (x.paid || (x.q >= 0 && may[x.q] === 1) ? 0 : charge(x));
    // What a try's bought lines add, in the order rest() adds them: each sole seller's shipping, then the lines no shop
    // alone sells, taken greedily. It turns on `may` only at the places of their sellers and of the fabs those ride
    // with (`places`), so without `over` rest() keeps it for each try and state of those places it meets (where they
    // are 30 or fewer, up to 2^16 in all; else it works it out each time) and adds the same figures in turn.
    const boughtFrom = [...soleSellers, ...free.flatMap((l) => offered[l].map((x) => x.o.supplier))];
    const places = [...new Set(per.flatMap((t) => boughtFrom.map(t.shop)).flatMap((x) => [x.q, x.fq]).filter((k) => k >= 0))];
    const keep = places.length <= 30, bought = per.map(() => new Map<number, Float64Array>());
    let keptBought = 0;
    const adds = (t: (typeof per)[number]) => {
      const add: number[] = [];
      for (const s of soleSellers) add.push(weigh(t.shop(s)));
      const taken = new Set<string>();
      for (const [w, l] of free.map((l) => [offered[l].reduce((m, x) => Math.min(m, round(x.orderUsd) + weigh(t.shop(x.o.supplier))), Infinity) - cheapest[l], l] as const).sort((x, y) => y[0] - x[0]))
        if (offered[l].every((x) => !taken.has(x.o.supplier))) { add.push(w); for (const x of offered[l]) taken.add(x.o.supplier); }
      return Float64Array.from(add);
    };
    const rest = (chosen: number[]) => {
      let least = Infinity;
      if (over) fresh.fill(Infinity);
      let state = 0;
      if (!over && keep) for (let i = 0; i < places.length; i++) state |= may[places[i]] << i;
      for (let i = 0; i < per.length; i++) {
        const t = per[i];
        let sum = over ? t.own : t.usd;
        for (const x of t.paying) sum += charge(x);
        for (const k of chosen) if (!t.quoting[k].paid) sum += charge(t.quoting[k]);
        if (over) {
          for (let k = 0; k < fresh.length; k++) fresh[k] = Math.min(fresh[k], weigh(t.selling[k]));
          if (sum < least) least = sum;
          continue;
        }
        let add = keep ? bought[i].get(state) : undefined;
        if (add && quoteSearch.checkKept) {
          const anew = adds(t);
          if (anew.length !== add.length || anew.some((x, j) => !Object.is(x, add![j]))) throw new Error(`rest(): try ${i}'s kept figures are not those it adds`);
        }
        if (!add) {
          add = adds(t);
          if (keep && keptBought < 65536) { bought[i].set(state, add); keptBought++; }
        }
        for (let j = 0; j < add.length; j++) sum += add[j];
        if (sum < least) least = sum;
      }
      return least;
    };
    // Each quoting shop's shipping, as low as any set could make it on any try.
    const ship = quoteShops.map((s) => Math.min(...per.map((t) => {
      const sent = rideAlong(shipping, notes.shipsWith, new Set([...t.by, ...quoteShops]));
      return t.paid.has(s) ? 0 : sent[s] ?? 0;
    })));
    const parts = quotedAt.flatMap((o, i) => (o.length ? [i] : []));
    // Each shop's quote for each part: its price, and its place among the part's quotes (cheapest first).
    const usd = quoteShops.map((s) => parts.map((i) => quotedAt[i].find((q) => q.supplier === s)?.orderUsd ?? Infinity));
    const place = quoteShops.map((s) => parts.map((i) => { const k = quotedAt[i].findIndex((q) => q.supplier === s); return k < 0 ? Infinity : k; }));
    const carrier = quoteShops.map((s) => carriers.includes(s)), rider = quoteShops.map((s) => quotedRiders.some(([r]) => r === s));
    // The shops whose row of bound()'s costs (each quote less the part's least) is all numbers, for assignFlat()'s
    // `numbers`: those quoting every part, where every quote is a number no more than 2^1022 either way or none
    // (Infinity), so that each part's least is such a number too and one of them less another is a number.
    const tame = usd.every((row) => row.every((x) => x === Infinity || Math.abs(x) <= 2 ** 1022));
    const whole = usd.map((row) => tame && row.every(Number.isFinite));
    // The shops in turn: the carriers, then those cheapest for most parts, then those with the least shipping.
    const byFirsts = quoteShops.map((_, k) => k).sort((a, b) => Number(carrier[b]) - Number(carrier[a]) || place[b].filter((x) => x === 0).length - place[a].filter((x) => x === 0).length || ship[a] - ship[b] || a - b);
    // And for quick() below: the carriers, then those cheapest for most parts, of those the second cheapest for most,
    // and so on, then those with the least shipping. Where many shops quote parts at near the same prices, it makes far
    // fewer branches (on six catalogs of eighty quoting shops quoting 24 parts at random prices, a twentieth as many;
    // of sixty, a quarter).
    const tally = place.map((p) => { const c = new Array<number>(quoteShops.length).fill(0); for (const x of p) if (x < c.length) c[x]++; return c; });
    const byPlaces = quoteShops.map((_, k) => k).sort((a, b) => {
      const i = tally[a].findIndex((x, h) => x !== tally[b][h]);
      return Number(carrier[b]) - Number(carrier[a]) || (i < 0 ? 0 : tally[b][i] - tally[a][i]) || ship[a] - ship[b] || a - b;
    });
    const rankOf = new Int32Array(quoteShops.length);
    byFirsts.forEach((k, i) => { rankOf[k] = i; });
    let order = byFirsts;
    // Whether a set is kept: each shop of it the first of the set for some part (its place among the part's quotes the
    // lowest), but carriers, and of the shops riding with a fab and carrying none, one at most (a way with two such
    // shops first for no part costs no less with one of them, its parts moved to their first shops). `firsts`: each
    // part's first shop of the set (the first chosen of those that tie, -1 for none).
    const first = new Uint8Array(quoteShops.length);
    const kept = (chosen: number[], firsts: Int32Array) => {
      for (const k of chosen) first[k] = 0;
      for (const f of firsts) if (f >= 0) first[f] = 1;
      let idle = 0;
      for (const k of chosen) {
        if (first[k] || carrier[k]) continue;
        if (!rider[k] || ++idle > 1) return false;
      }
      return true;
    };
    // A bound on the quoted parts and the shipping of the shops not yet decided, the more of two: each part's cheapest
    // quote from a shop that may be in the set, plus the least extra of giving each shop in the set a part of its own;
    // and by dual ascent (as a facility location search bounds its branches), each part's figure starting at that
    // cheapest quote and rising, while no shop quoting it that cheaply has its shipping used up, towards the next
    // quote (a shop in the set has none to use). The figures' sum is no more than any set's parts and those shops'
    // shipping, so no more than its order's.
    const lift = new Float64Array(quoteShops.length), v = new Float64Array(parts.length), low = new Float64Array(parts.length);
    const P = parts.length, K = quoteShops.length, cost = new Float64Array(K * P), col = new Int32Array(K);
    // Each part's quotes, a shop to a place (usd[k][j] at j * K + k), for the loops over the shops for a part.
    const byPart = new Float64Array(P * K);
    for (let k = 0; k < K; k++) for (let j = 0; j < P; j++) byPart[j * K + k] = usd[k][j];
    // Each part's cheapest quote from the shops from the i-th in `order` on, at i * P + j (the least of a branch's `may`
    // with its cheapest from the shops `chosen`, which bound() gets as `mins`); and each part's quoting shops, cheapest
    // first (those quoting it alike by place among quoteShops), which the dual ascent goes through up to the next quote.
    const afterOf = (order: number[]) => {
      const after = new Float64Array((K + 1) * P).fill(Infinity);
      for (let i = K - 1; i >= 0; i--) for (let j = 0; j < P; j++) {
        const x = byPart[j * K + order[i]], y = after[(i + 1) * P + j];
        after[i * P + j] = x <= y ? x : y;
      }
      return after;
    };
    const firstsAfter = afterOf(byFirsts);
    let after = firstsAfter;
    const byPrice = Array.from({ length: P }, (_, j) => Int32Array.from(quoteShops.map((_, k) => k)
      .sort((a, b) => (byPart[j * K + a] < byPart[j * K + b] ? -1 : byPart[j * K + a] > byPart[j * K + b] ? 1 : a - b))));
    // Whether a branch is left at `at` (by `over`, with no look counted, its `low` in `fresh`, and what it found clear
    // kept in `safe` for the branch's bound), and whether bound() last found its branch left so.
    let safe = -Infinity, left = false;
    const gone = (at: number) => (over ? at > (safe = over.clear(at, fresh)) : at > limit());
    // The assignment's sum bound() last came to (`alt`), undefined where it came to none.
    let summed: number | undefined;
    // Without `over`, the bounds worked out so far and the sets visited (as `visit` counts each, once), in either turn
    // of the shops and in inTurn() alike, and whether they passed setSearch.most. That is checked at each bound,
    // counted first, and before each set is visited, as a visit's count is known only once it is done: past the limit,
    // each branch is left at once (bound Infinity) and no more sets are visited, and the search stops. A visit that
    // takes it past the limit, with nothing after it, ends it where it would end with no limit. `checked` is what the
    // sets visited counted when it last checked.
    let bounds = 0, units = 0, checked = 0, stopped = false;
    const passed = () => setsPast(bounds, (checked = units));
    const told = () => {
      if (!over && quoteSearch.count) Object.assign(quoteSearch.count, { bounds, units, checked });
      return stopped;
    };
    const bound = (chosen: number[], d: number, mins: Float64Array, given?: number) => {
      left = false;
      summed = undefined;
      safe = -Infinity;
      if (!over && !stopped) {
        bounds++;
        if (passed()) stopped = true;
      }
      if (stopped) {
        left = true;
        return Infinity;
      }
      for (let i = 0; i < K; i++) may[order[i]] = i < d ? 0 : 1;
      for (const k of chosen) may[k] = 1;
      for (const k of chosen) lift[k] = 0;
      for (let i = d; i < order.length; i++) lift[order[i]] = ship[order[i]];
      for (let j = 0; j < P; j++) {
        const m = after[d * P + j] < mins[j] ? after[d * P + j] : mins[j];
        if (m === Infinity) return Infinity;
        v[j] = low[j] = m;
      }
      if (chosen.length > P) return Infinity;
      // The rest and each part at its cheapest are no more than the bound, in floating point too (each figure of the
      // dual ascent starts at the part's cheapest and rises, and assign()'s sum adds those cheapest, in the same order,
      // to what is no less than 0), and a branch left at a bound is left at any higher one: so a branch left at them is
      // left without the two.
      const fixed = rest(chosen);
      let sum = 0;
      for (let j = 0; j < P; j++) sum += low[j];
      if (gone(fixed + sum)) {
        const w = weighed;
        weighed = fresh;
        fresh = w;
        left = true;
        return fixed + sum;
      }
      // `given`: the sum of the assignment of these rows at these costs, as push() has it from the branch taken up (with
      // quoteSearch.checkKept, worked out afresh all the same, and checked).
      let alt = -Infinity;
      if (given !== undefined && !quoteSearch.checkKept) alt = given;
      else if (chosen.length) {
        let numbers = true;
        for (let r = 0; r < chosen.length; r++) {
          const row = usd[chosen[r]];
          for (let j = 0; j < P; j++) cost[r * P + j] = row[j] - low[j];
          numbers &&= whole[chosen[r]];
        }
        if (!assignFlat(cost, chosen.length, P, col, numbers)) {
          if (given !== undefined) throw new Error("bound(): a branch takes an assignment's sum where it has none");
          safe = -Infinity;
          return Infinity;
        }
        alt = 0;
        for (let r = 0; r < chosen.length; r++) alt += cost[r * P + col[r]];
        for (let j = 0; j < P; j++) alt += low[j];
      }
      if (given !== undefined && !Object.is(alt, given)) throw new Error(`bound(): a branch takes an assignment's sum of ${given}, not its own ${alt}`);
      for (let pass = 0, rose = true; rose && pass < 4; pass++) {
        rose = false;
        for (let j = 0; j < P; j++) {
          // The shops that may be in the set, cheapest first: those quoting the part at its figure or less (the first
          // `i`), and the next quote.
          let next = Infinity, room = Infinity, i = 0;
          const at = j * K, top = v[j] + 1e-12, shops = byPrice[j];
          for (; i < K; i++) {
            const k = shops[i];
            if (may[k] === 0) continue;
            const x = byPart[at + k];
            if (x > top) {
              next = x;
              break;
            }
            room = Math.min(room, lift[k]);
          }
          const by = Math.min(next - v[j], room);
          if (!(by > 1e-12) || by === Infinity) continue;
          for (let h = 0; h < i; h++) if (may[shops[h]] === 1) lift[shops[h]] -= by;
          v[j] += by;
          rose = true;
        }
      }
      sum = 0;
      for (let j = 0; j < parts.length; j++) sum += v[j];
      const w = weighed;
      weighed = fresh;
      fresh = w;
      summed = alt;
      return fixed + Math.max(sum, alt);
    };
    // Best first: the branch with the lowest bound (the first made of those that tie) is taken up next, each shop in
    // the set or out of it, and each set reached is visited, until every branch left is bound above `most`. Each branch
    // keeps its assignment's sum (`alt`) for the branch without the next shop, which takes it where it can (grow()). On
    // six catalogs of eighty quoting shops quoting 24 parts at random prices (measured on 2026-12-04), that spares 0.8
    // million of the 2.1 million assignments of madeWays() and 19,000 of the 185,000 of quote(); on two such catalogs
    // it took about a twenty-fifth more memory at a search's peak, or less.
    type Branch = { at: number; n: number; d: number; chosen: number[]; low?: Float64Array; since: number; alt: number | undefined };
    const heap: Branch[] = [];
    const less = (x: Branch, y: Branch) => x.at < y.at || (x.at === y.at && x.n < y.n);
    let made = 0;
    // The branch taken up: each part's cheapest quote from its shops (bound()'s `mins`) and kept()'s `firsts`, made from
    // its shops in the order they were chosen, as each branch was made (kept with each branch, they took two and a half
    // times the memory of a search of 700,000 branches); and those of the branch with one more shop.
    const mins = new Float64Array(P), firsts = new Int32Array(P), more = new Float64Array(P), moreFirsts = new Int32Array(P);
    const push = (chosen: number[], d: number, minsOf: Float64Array, given?: number) => {
      // A set quick() reaches is bound with its shops in byFirsts' turn, and the sum `given` holds for its rows only in
      // the turn they had (the assignment's sum can differ in its last bits with the turn of its rows).
      const rows = d === K && quickly ? [...chosen].sort((a, b) => rankOf[a] - rankOf[b]) : chosen;
      const at = bound(rows, d, minsOf, rows === chosen || rows.every((k, r) => k === chosen[r]) ? given : undefined);
      if (left) {
        if (quickly && !(at > limit() + eps)) stray = true;
        over?.look();
        return;
      }
      if (over ? over.look() || (at > safe && at > over.clear(at, weighed)) : at > limit()) {
        if (quickly && !(at > limit() + eps)) stray = true;
        return;
      }
      const b: Branch = { at, n: made++, d, chosen, low: over ? weighed.slice() : undefined, since: over ? over.found() : 0, alt: summed };
      let i = heap.length;
      heap.push(b);
      for (; i > 0; ) {
        const up = (i - 1) >> 1;
        if (!less(b, heap[up])) break;
        heap[i] = heap[up];
        i = up;
      }
      heap[i] = b;
    };
    const pop = () => {
      const top = heap[0], last = heap.pop()!;
      if (heap.length) {
        let i = 0;
        for (;;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < heap.length && less(heap[l], last)) m = l;
          if (r < heap.length && less(heap[r], m === i ? last : heap[m])) m = r;
          if (m === i) break;
          heap[i] = heap[m];
          i = m;
        }
        heap[i] = last;
      }
      return top;
    };
    // The branch with one more shop decided, in it (where the set is kept) and out of it.
    const grow = (chosen: number[], d: number, alt: number | undefined) => {
      mins.fill(Infinity);
      firsts.fill(-1);
      for (const c of chosen) {
        const placed = place[c];
        for (let j = 0; j < P; j++) {
          if (byPart[j * K + c] < mins[j]) mins[j] = byPart[j * K + c];
          if (firsts[j] < 0 || placed[j] < place[firsts[j]][j]) firsts[j] = c;
        }
      }
      const k = order[d], withK = [...chosen, k];
      for (let j = 0; j < P; j++) moreFirsts[j] = firsts[j] < 0 || place[k][j] < place[firsts[j]][j] ? k : firsts[j];
      if (kept(withK, moreFirsts)) {
        for (let j = 0; j < P; j++) more[j] = byPart[j * K + k] < mins[j] ? byPart[j * K + k] : mins[j];
        push(withK, d + 1, more);
      }
      // The branch without the shop has this one's rows, and where each part's least is as this one had it (the less
      // of its shops' cheapest and that of the shops from the d-th in `order` on), their costs and so the sum of their
      // assignment.
      let same = alt !== undefined;
      for (let j = 0; same && j < P; j++)
        same = Object.is(after[(d + 1) * P + j] < mins[j] ? after[(d + 1) * P + j] : mins[j], after[d * P + j] < mins[j] ? after[d * P + j] : mins[j]);
      push(chosen, d + 1, mins, same ? alt : undefined);
    };
    // The first search (no `over`) can take the shops in byPlaces' turn (quick()) and visit the same sets, in the same
    // order, with limit() as it was at each, as in byFirsts' turn, where no two of the bought lines no shop alone sells
    // share a seller (`apart`). Then a branch's bound is no more than that of each set it holds: the set's rest() is no
    // less than the branch's with each shop added at its `ship` (each charge no lower, and rest() takes each of those
    // lines, each costing no less; where two share a seller, the one it takes first can cost less), each part's cheapest
    // no lower, the dual ascent's sum no more than those cheapest and the added shops' `ship`, the least extra of giving
    // each shop a part of its own no less. So in either turn the heap takes up the sets from the lowest bound up (to
    // within `eps`, far more than the floating point loses), each set bound alike in both (its shops in byFirsts' turn),
    // and visits each whose bound is no more than limit() as the sets before it leave it. Only the turn of sets bound
    // within a few eps of each other can differ: quick() visits a set once every branch bound within 3 eps of it is
    // taken up, and those of them that are sets in the turn byFirsts' heap takes them up (inTurn()). Where it cannot
    // be sure (a set or a branch left near limit(), or inTurn() unsure), it stops and says so, and the search in
    // byFirsts' turn runs from the start (but not where it stopped at setSearch.most, which stops the whole search),
    // as without it, visiting again each set quick() visited (to no effect, as ways() lays each set once) with
    // limit() as it was then (`heard`). eps is a ten-millionth of the limit and no more than a tenth of a cent, so a
    // set bound at the least found stays within the limit's margin of 0.006 (above about $20,000 the ten-millionth
    // would pass it, and quick() would stop at the first set); quick() runs only where the limit is under
    // $100,000,000, where the floating point loses far less than that.
    const heard: number[] = [];
    const eps = Math.min(1e-7 * (1 + Math.abs(most())), 1e-3);
    let quickly = false, stray = false, replay: number[] = [], again = 0;
    const limit = () => (again < replay.length ? replay[again] : most());
    // Sets bound within a few eps of each other, in the turn byFirsts' heap takes them up. From the deepest branch in its
    // turn that holds them all, the branches leading to the sets are taken up as in its heap (the lowest bound first, the
    // first made of those bound alike), each making those of its two that hold one of the sets, the one holding the next
    // shop first. That heap makes each of them when it takes up the one above it, and takes up the least of those it
    // holds, so it takes up these in the same turn, whatever else it holds. Each is bound once, as that heap bounds it
    // (limit() holds while they are sorted), and the sets share most of them, so thousands of sets bound alike sort in
    // about the time that heap takes to reach them. Undefined where a branch below the first is left or bound above the
    // least of its sets and eps (and so might not be made), or a set's own branch is bound other than the set.
    type Step = { at: number; n: number; d: number; lo: number; hi: number; chosen: number[]; cheap: Float64Array };
    const inTurn = (held: Branch[]) => {
      const N = held.length, has = new Uint8Array(N * K), ids = Int32Array.from(held, (_, i) => i), steps: Step[] = [], sorted: Branch[] = [];
      held.forEach((b, i) => { for (const k of b.chosen) has[i * K + k] = 1; });
      const before = (x: Step, y: Step) => x.at < y.at || (x.at === y.at && x.n < y.n);
      let nth = 0;
      // The branch at depth `d` holding the sets ids[lo] to ids[hi - 1], put in the heap: false where it leaves the turn unsure.
      const make = (chosen: number[], d: number, cheap: Float64Array, lo: number, hi: number) => {
        let least = Infinity;
        for (let i = lo; i < hi; i++) if (held[ids[i]].at < least) least = held[ids[i]].at;
        const at = bound(chosen, d, cheap);
        if (left || !(at <= least + eps) || (d === K && at !== least)) return false;
        const x: Step = { at, n: nth++, d, lo, hi, chosen, cheap };
        let i = steps.length;
        steps.push(x);
        for (; i > 0; ) {
          const up = (i - 1) >> 1;
          if (!before(x, steps[up])) break;
          steps[i] = steps[up];
          i = up;
        }
        steps[i] = x;
        return true;
      };
      // Those of the two below a branch at depth `d` that hold a set, the one holding byFirsts[d] first.
      const split = (chosen: number[], d: number, cheap: Float64Array, lo: number, hi: number) => {
        const k = byFirsts[d];
        let m = lo;
        for (let i = lo; i < hi; i++) if (has[ids[i] * K + k]) { const x = ids[i]; ids[i] = ids[m]; ids[m++] = x; }
        if (m > lo) {
          const withK = cheap.slice();
          for (let j = 0; j < P; j++) if (byPart[j * K + k] < withK[j]) withK[j] = byPart[j * K + k];
          if (!make([...chosen, k], d + 1, withK, lo, m)) return false;
        }
        return m === hi || make(chosen, d + 1, cheap, m, hi);
      };
      // The deepest branch holding every set: the shops in byFirsts' turn on which they all agree.
      const chosen: number[] = [], cheap = new Float64Array(P).fill(Infinity);
      let d = 0;
      for (; d < K; d++) {
        const k = byFirsts[d], h = has[k];
        let i = 1;
        while (i < N && has[i * K + k] === h) i++;
        if (i < N) break;
        if (h) {
          chosen.push(k);
          for (let j = 0; j < P; j++) if (byPart[j * K + k] < cheap[j]) cheap[j] = byPart[j * K + k];
        }
      }
      if (d === K || !split(chosen, d, cheap, 0, N)) return undefined;
      while (steps.length) {
        const x = steps[0], last = steps.pop()!;
        if (steps.length) {
          let i = 0;
          for (;;) {
            const l = 2 * i + 1, r = l + 1;
            let m = i;
            if (l < steps.length && before(steps[l], last)) m = l;
            if (r < steps.length && before(steps[r], m === i ? last : steps[m])) m = r;
            if (m === i) break;
            steps[i] = steps[m];
            i = m;
          }
          steps[i] = last;
        }
        if (x.d === K) sorted.push(held[ids[x.lo]]);
        else if (!split(x.chosen, x.d, x.cheap, x.lo, x.hi)) return undefined;
      }
      return sorted;
    };
    const quick = () => {
      [order, after, quickly] = [byPlaces, placesAfter, true];
      push([], 0, mins.fill(Infinity));
      for (let held: Branch[] = [], top = -Infinity; !stray && !stopped; ) {
        if (held.length && !(heap.length && heap[0].at <= top + 3 * eps)) {
          if (heard.length >= quoteSearch.quick) return false;
          [order, after] = [byFirsts, firstsAfter];
          const sorted = held.length > 1 ? inTurn(held) : held;
          [order, after] = [byPlaces, placesAfter];
          if (!sorted) return false;
          for (const b of sorted) {
            if (passed()) {
              stopped = true;
              return false;
            }
            if (!(b.at + 3 * eps <= most()) || heard.length >= quoteSearch.quick) return false;
            heard.push(most());
            units += visit(new Set(b.chosen.map((k) => quoteShops[k]))) ?? 0;
          }
          [held, top] = [[], -Infinity];
          continue;
        }
        if (!heap.length) return true;
        const b = pop();
        if (b.at > most()) return !held.length && b.at > most() + eps;
        if (b.d < K) grow(b.chosen, b.d, b.alt);
        else if (b.chosen.length) {
          if (!(b.at + 3 * eps <= most())) return false;
          held.push(b);
          top = Math.max(top, b.at);
        }
      }
      return false;
    };
    const placesAfter = !over && apart && most() < 1e8 ? afterOf(byPlaces) : firstsAfter;
    if (!over && apart && most() < 1e8) {
      // Stopped at setSearch.most, it does not run again in the first turn.
      if (quick() || stopped) return told();
      [order, after, quickly, heap.length, made, replay] = [byFirsts, firstsAfter, false, 0, 0, heard];
    }
    push([], 0, mins.fill(Infinity));
    while (heap.length && !stopped) {
      // A branch made is clear of every O found before it (at the same bound and low): only those found since can leave
      // it.
      const { at, d, chosen, low: lows, since, alt } = pop();
      if (over ? over.look() || at > over.clear(at, lows!, since) : at > limit()) {
        if (over) continue;
        break;
      }
      if (d === order.length) {
        if (chosen.length) {
          const replayed = again < replay.length;
          if (!over && !replayed && passed()) {
            stopped = true;
            break;
          }
          const spent = visit(new Set(chosen.map((k) => quoteShops[k])));
          again++;
          if (!over && !replayed) units += spent ?? 0;
        }
        continue;
      }
      grow(chosen, d, alt);
    }
    return told();
  };
  const floors = candidates.map((t) => (floored ? floor(t.made) : -Infinity));
  const rank = (i: number) => (Number.isNaN(floors[i]) ? -Infinity : floors[i]);
  const priced: (ReturnType<typeof priceWith> & { fab?: string })[] = [];
  let least = Infinity;
  // The tries from `from` on, from the lowest floor up (the base order first).
  const search = (from: number) => {
    const first = from || 1;
    const ids = Array.from({ length: Math.max(0, candidates.length - first) }, (_, i) => first + i).sort((a, b) => rank(a) - rank(b) || a - b);
    for (const i of from ? ids : [0, ...ids]) {
      if (floors[i] > least + 0.006 + least * 1e-9) break;
      const t = candidates[i], key = keyOf(t.made);
      // A tie madeWays() lists for a pin is not priced: the quote weighs what it weighs unpinned.
      if (t.when) continue;
      if (!pricedWith.has(key)) pricedWith.set(key, priceWith(t.made));
      let p = { ...pricedWith.get(key)!, fab: t.fab };
      if (t.fab !== undefined && boughtRide.has(t.fab) && t.made.some((q) => q.supplier === t.fab) && !p.lines.some((l) => l.shipsWith === t.fab)) {
        const at = `${t.fab}\0${key}`;
        if (!pricedWith.has(at)) pricedWith.set(at, priceWith(t.made, t.fab));
        p = { ...pricedWith.get(at)!, fab: t.fab };
      }
      if (p.fab && !p.lines.some((l) => l.shipsWith === p.fab)) continue;
      priced[i] = p;
      if (p.batchUsd < least) least = p.batchUsd;
    }
  };
  search(0);
  // Past QUOTE_SHOPS quoting shops, every set whose ways could come to no more than the least total found: bounded()
  // finds them, and each set's ways (every carrier given a part at once) are laid on every try and priced as above.
  // Where its bounds and visits pass setSearch.most (each visit counted as one and one more for each setSearch.steps
  // steps of laying and pricing its ways, stepsTaken), it stops there (`setsCut`), and the quote is the cheapest order
  // of the sets it visited: madeWays() then says it stopped short too (`cut`), as the orders a pick could make the
  // cheapest may be more than those it lists.
  let setsCut = false;
  if (!everySet && floored && fabs.flat().every((q) => Number.isFinite(q.orderUsd)) && cheapest.every(Number.isFinite) && Number.isFinite(least)) {
    setsCut = bounded(() => least + 0.006 + least * 1e-9, (allowed) => {
      quoteSearch.seen?.push([...allowed].sort());
      const before = stepsTaken;
      const from = tries.length;
      lay(ways(allowed, true));
      const added = tries.slice(from);
      for (const t of added) if (t.fab === undefined && !t.when) plainMade.add(keyOf(t.made));
      const start = candidates.length;
      for (const t of added) if (t.fab === undefined || !plainMade.has(keyOf(t.made))) { candidates.push(t); floors.push(floor(t.made)); }
      if (candidates.length > start) search(start);
      return 1 + Math.floor((stepsTaken - before) / setSearch.steps);
    });
    if (setsCut && collecting) collecting.cut = true;
  }
  // For madeWays(), past QUOTE_SHOPS quoting shops, also every way that could be the cheapest with some bought lines
  // pinned, as `sprue pick` pins them, for the page to price a pick on each as `sprue pick` would. With any pins, a way
  // W comes to its fixedOf() usd and a mix of its bought lines, at their prices and its shops' shipping as W weighs it;
  // an order O with no fab buys the mix cheapest as O weighs it, so no dearer than W's mix would be with O (a fab only
  // narrows the mixes W weighs); past twenty shops selling the bought lines, where choose() drops one shop at a time
  // from all of them and can stop short of that mix, no dearer than the first it weighs, each line at its cheapest. So
  // W costs no less than O but for what O weighs the shops of W's mix at above W (past twenty, those of that first mix
  // at all): each shop selling a line alone, which every mix buys from, counted above or below; of the others, no more
  // than the most of each bought line's sellers (a mix buys each line from one shop), nor than all of them; and the
  // rounding of each bought line (a cent for each with an offer that is no whole number of cents) and of the total (a
  // cent and a tenth): where W's usd is above O's by more, W is never the cheapest. Nor where O is not weighed with the
  // pins: the quote then bounds O's set above the order it keeps. bounded() with `over` visits every set that could
  // hold a way not so beaten by an O found so far (the orders with no fab laid above, then those of each set laid),
  // each set once, and its ways not so beaten are kept, each once, but not priced: the page prices them; until
  // madeSearch stops it. Of two Os, one no dearer with the shops selling a line alone and weighed no more for any other
  // beats every way the other does, and the other is not kept.
  if (collecting && !everySet && floored && fabs.flat().every((q) => Number.isFinite(q.orderUsd)) && cheapest.every(Number.isFinite)) {
    // The shops selling a bought line alone, whose shipping is in every mix, and the others; and of each bought line,
    // those others selling it (a mix buys each line from one shop, so it buys from no more of them than the lines).
    const sole = sellerShops.flatMap((s, k) => (soleSellers.has(s) ? [k] : []));
    const others = sellerShops.flatMap((s, k) => (soleSellers.has(s) ? [] : [k]));
    const sellersOf = offered.map((o) => [...new Set(o.map((x) => sellerShops.indexOf(x.o.supplier)))].filter((k) => !soleSellers.has(sellerShops[k])))
      .filter((ks) => ks.length);
    // Each O as over() weighs it: its usd with the shipping of the shops selling a line alone (`u`), and its weigh.
    const front: { u: number; weigh: Float64Array; n: number }[] = [];
    const beat = (f: ReturnType<typeof fixedOf>) => ({ u: sole.reduce((t, k) => t + f.weigh[k], f.usd), weigh: f.weigh });
    const slack = 0.011 + 0.01 * boughtOpts.filter((o) => o.some((x) => Math.abs(round(x.orderUsd) - x.orderUsd) > 1e-9)).length;
    const gap = new Float64Array(sellerShops.length);
    // Past twenty shops selling the bought lines (as choose() counts them), each shop O weighs counts in full.
    const many = new Set(offered.flat().map((x) => x.o.supplier)).size > 20;
    // `lastKept`: the look at which the last order was kept (0 before any).
    let sets = 0, kept = 0, looks = 0, lastKept = 0;
    // A look, counted, and weighed against the limits by the parts quoted (past()): true (the search cut) once
    // madeSearch stops it, and from then on, so the search drains (sets, kept and looks only grow, and `lastKept` moves
    // only with an order kept, which a look that is true keeps from happening). And for a branch bound at `at` whose
    // ways weigh each shop selling a bought line at `low` or more, a figure the Os found so far (from the `since`-th on)
    // leave its bound clear up to: below `at` where one of them beats every way of it, as over() has it, else no less
    // than `at` and no more than a bound one of them would beat it at (none beats it at `limit` or less).
    const look = () => (sets >= madeSearch.sets || kept >= madeSearch.ways || past(++looks, madeSearch.most)
      || (past(looks, madeSearch.looks) && past(looks - lastKept, madeSearch.pace)) ? (collecting!.cut = true) : false);
    const clear = (at: number, low: Float64Array, since = 0) => {
      let soleLow = 0, upTo = Infinity;
      for (const k of sole) soleLow += low[k];
      for (let i = front.length - 1; i >= 0 && front[i].n >= since; i--) {
        const o = front[i];
        const limit = o.u + slack + 1e-9 * o.u - soleLow;
        if (!(at > limit)) {
          if (limit < upTo) upTo = limit;
          continue;
        }
        let any = 0;
        for (const k of others) any += (gap[k] = many ? o.weigh[k] : Math.max(0, o.weigh[k] - low[k]));
        if (at > limit + any) return limit + any;
        let each = 0;
        for (const ks of sellersOf) {
          let m = 0;
          for (const k of ks) if (gap[k] > m) m = gap[k];
          each += m;
        }
        if (at > limit + each) return limit + each;
        if (limit + any < upTo) upTo = limit + any;
        if (limit + each < upTo) upTo = limit + each;
      }
      return upTo;
    };
    const over = (at: number, low: Float64Array) => look() || at > clear(at, low);
    let found = 0;
    const add = (o: { u: number; weigh: Float64Array }) => {
      const under = (f: { u: number; weigh: Float64Array }, g: { u: number; weigh: Float64Array }) => f.u <= g.u && others.every((k) => f.weigh[k] <= g.weigh[k]);
      if (front.some((f) => under(f, o))) return;
      for (let i = front.length - 1; i >= 0; i--) if (under(o, front[i])) front.splice(i, 1);
      front.push({ ...o, n: found++ });
    };
    const wayOf = (t: (typeof tries)[number]) => JSON.stringify([keyOf(t.made), t.fab ?? null, t.when ?? null]), listed = new Set(candidates.map(wayOf));
    for (const t of candidates) if (t.fab === undefined && !t.when) add(beat(fixedOf(t.made)));
    if (front.length) bounded(() => Infinity, (allowed) => {
      const from = tries.length;
      lay(ways(allowed, true));
      const added = tries.slice(from).filter((t) => !listed.has(wayOf(t))).map((t) => ({ t, f: fixedOf(t.made) }));
      for (const { t, f } of added) if (t.fab === undefined && !t.when) { plainMade.add(keyOf(t.made)); add(beat(f)); }
      for (const { t, f } of added) if ((t.fab === undefined || !plainMade.has(keyOf(t.made))) && !listed.has(wayOf(t)) && !over(f.usd, f.weigh)) {
        listed.add(wayOf(t));
        candidates.push(t);
        floors.push(floor(t.made));
        kept++;
        lastKept = looks;
      }
      sets++;
    }, { look, clear, found: () => found });
  }
  if (collecting) {
    collecting.lines = fabLines.map((l) => l.id);
    collecting.fabs = fabs;
    collecting.ways = candidates.map((t) => ({ at: t.made.map((q, i) => fabs[i].indexOf(q)), ...(t.fab === undefined ? {} : { fab: t.fab }),
      ...(t.when ? { when: t.when } : {}) }));
  }
  const best = priced.filter(Boolean)
    // An order that holds only with a bought line riding in its fab's parcel needs one (needsRider): no made line rides
    // there by itself, its shop's own shipping, as its made lines alone have it, a known 0 (a board fab with no figure
    // in catalog.json is labelled riding only for a bought line it sells there). Of two that cost the same and move as
    // many lines, the one that holds without one.
    .map((p) => ({ ...p, moves: p.made.filter((q, i) => q.supplier !== base[i].supplier).length,
      needs: p.fab !== undefined && !p.made.some((q) => q.shipsWith === p.fab
        && (shipping[q.supplier] ?? (p.made.every((l) => l.supplier !== q.supplier || !l.shopQuote) ? printShipping(rates, q.supplier) : undefined)) !== 0) }))
    .reduce((a, b) => (b.batchUsd < a.batchUsd - 1e-9 || (b.batchUsd <= a.batchUsd + 1e-9
      && (b.moves < a.moves || (b.moves === a.moves && a.needs && !b.needs))) ? b : a));
  best.made.forEach((q, i) => {
    if (q.supplier === base[i].supplier) return;
    // Why by the line's own shop: a board, whose shipping is in its price, moves only for a line riding in its parcel;
    // any other line where the order costs less with each shop's shipping counted, a line riding in its parcel or not
    // (named where one does). Riders that rode with that shop in the base order already are not why it moved.
    const riders = base.some((b) => b.supplier === q.supplier) ? []
      : [...new Set(best.lines.filter((l) => l.shipsWith === q.supplier).map((l) => l.supplier))];
    const ride = `${riders.join(", ")} ${riders.length === 1 ? "ships" : "ship"} in its parcel`;
    q.basis += `; chosen over ${base[i].supplier} (${usd(base[i].orderUsd)}) because `
      + (riders.length && boards.has(q.lineId) ? ride : `the order costs less with each shop's shipping counted${riders.length ? ` (${ride})` : ""}`);
  });
  // A price that is not a number (a misspelt field catalog.json's checks missed, a volume that isn't one) would make
  // the total $NaN: say which line, rather than write it.
  const bad = best.lines.filter((l) => !Number.isFinite(l.orderUsd));
  if (bad.length) throw new Error(`the quote came to ${usd(best.batchUsd)}: ${bad.map((l) => `${l.lineId} (${l.supplier} ${l.sku}) is priced at ${l.orderUsd}`).join("; ")}. Run sprue validate`);
  return {
    slug: bom.slug,
    units: bom.units,
    lines: best.lines,
    batchUsd: best.batchUsd,
    perUnitUsd: round(best.batchUsd / bom.units),
    longestLeadDays: Math.max(0, ...best.lines.map((l) => l.leadDays)),
    unquoted: [...best.unquoted, ...unmade],
    ...(best.noShipping.length ? { noShipping: best.noShipping } : {}),
    ...(best.needs ? { needsRider: best.fab } : {}),
    ...(setsCut ? { setsCut: true as const } : {}),
  };

  /** The order with these made-line picks: the cheapest mix of shops for the bought lines, and one shipping charge
   * per shop (none for a shop whose parts ride in the parcel of a fab picked here). With a try's fab, which counts only
   * where a line rides in its parcel (passed only where no line rides there priced without it): the cheapest mix with
   * a bought line riding there, where some shop riding there sells one. */
  function priceWith(pickedMade: QuoteLine[], fab?: string) {
    const made = pickedMade.map((q) => ({ ...q }));
    const pcbLines = new Set(bom.lines.filter((l) => l.process === "pcb").map((l) => l.id));
    const lines: QuoteLine[] = [];
    const ship = rideAlong(shipping, notes.shipsWith, new Set(made.map((l) => l.supplier)));
    const bought = bom.lines.filter((l) => l.process === "buy" && need(l) > 0);
    const perLine = bought.map((l) => options(l, need(l), sourcing.lines.find((s) => s.lineId === l.id)?.offers ?? []));
    const priced = bought.filter((_, i) => perLine[i].length), lists = perLine.filter((o) => o.length);
    // The bought lines' shops are chosen with each shop's shipping weighed as the total below counts it: none for a
    // shop a made line here already pays it to (not a board fab, whose shipping is in the board's price) or riding in a
    // fab's parcel, and for a shop catalog.json has no figure for, a print service's from rates.json.
    const paid = new Set(made.filter((l) => !pcbLines.has(l.lineId)).map((l) => l.supplier));
    const sellerShops = [...new Set(lists.flat().map((x) => x.o.supplier))];
    const weigh = sellerShops.map((s) => (paid.has(s) ? 0 : ship[s] ?? printShipping(rates, s)));
    // With a try's fab (passed only where the fab makes a line and none rides there priced without it): the shops
    // whose bought lines ride in its parcel, as labelled below (riding with it, their own shipping not a known 0).
    const riders = fab === undefined ? [] : sellerShops.filter((s) => s !== fab && notes.shipsWith?.[s] === fab && shipping[s] !== 0);
    const key = `${weigh.join(",")} ${riders.map((s) => sellerShops.indexOf(s)).join(",")}`;
    stepsTaken += setSearch.priced * bom.lines.length;
    if (!chosenFor.has(key)) {
      const chosen = chooseSteps;
      chosenFor.set(key, chooseRiding(lists, Object.fromEntries(sellerShops.map((s, k) => [s, weigh[k]])), riders).map((x, i) => lists[i].indexOf(x)));
      stepsTaken += chooseSteps - chosen;
    }
    const chosen = chosenFor.get(key)!.map((k, i) => lists[i][k]);
    priced.forEach((l, i) => {
      const q = toLine(l, chosen[i], need(l));
      // An offer of an alternate is bought only with a word: the design and its checks describe the line's own mpn.
      // Read from bom.json as it is now, not from sourcing.json, which may be of an earlier one.
      const alt = partOf(l, chosen[i].o.mpn);
      if (alt.as === "alternate") {
        q.alternate = alt.alternate;
        q.basis += `; the alternate ${alt.alternate}, not ${l.mpn} (bom.json)`;
      }
      lines.push(q);
    });
    const unquoted = bought.filter((_, i) => !perLine[i].length).map((l) => l.id);
    lines.push(...made);
    // A shop that rides in a fab's parcel says so on each of its lines, bought or made, so the plan says how to order it
    // and its parcel holds them all; not a shop whose own shipping is a known 0 (catalog.json's, or rates.json's for a
    // shop whose lines are all print-service rates), which riding saves none.
    for (const sup of new Set(lines.map((l) => l.supplier))) {
      const fab = notes.shipsWith?.[sup], at = lines.filter((l) => l.supplier === sup);
      if (!fab || fab === sup || ship[sup] !== 0) continue;
      const own = shipping[sup] ?? (at.every((l) => made.includes(l) && !l.shopQuote) ? printShipping(rates, sup) : undefined);
      if (own === 0) continue;
      for (const q of at) {
        q.basis += `; rides in the ${fab} order's parcel, counted as no shipping of its own (catalog.json shipsWith, an estimate)`;
        q.shipsWith = fab;
      }
    }
    // One shipping charge per supplier we order from (PCB fab shipping is already in its price).
    const suppliers = new Set(lines.filter((l) => !pcbLines.has(l.lineId)).map((l) => l.supplier));
    const boughtFrom = new Set(lines.filter((l) => bought.some((b) => b.id === l.lineId)).map((l) => l.supplier));
    // A shop whose quote for a made part prices it: rates.json's print shipping is for plastic prints, not its parcel.
    const quotedFrom = new Set(made.filter((l) => l.shopQuote).map((l) => l.supplier)), quoting = quotingShops(rates);
    const noShipping: string[] = [];
    for (const sup of suppliers) {
      const fromRates = ship[sup] === undefined;
      // A shop a bought line, or a shop's quote, comes from with no shipping figure in catalog.json is counted as $0:
      // say so.
      if (fromRates && (quotedFrom.has(sup) || (boughtFrom.has(sup) && !Object.values(rates.print).some((p) => p.name === sup)))) noShipping.push(sup);
      const usd = ship[sup] ?? (quotedFrom.has(sup) ? 0 : printShipping(rates, sup));
      const read = !fromRates && (notes.read ?? []).includes(sup);
      const note = notes.basis?.[sup];
      // Whether a figure read holds VAT, where catalog.json says (shippingVat): the hand-off's figures into Italy take
      // it so, not both ways.
      const vat = read && Object.hasOwn(notes.vat ?? {}, sup) ? notes.vat![sup] : undefined, held = vat === "included" || vat === "excluded" ? vat : undefined;
      // The rate a figure read in euros was converted to its dollars at, where catalog.json says (shippingUsdPerEur): the
      // hand-off takes the euros back at it, whatever rate the shop's quotes were recorded at.
      const rate = read && Object.hasOwn(notes.usdPerEur ?? {}, sup) && typeof notes.usdPerEur![sup] === "number" ? notes.usdPerEur![sup] : undefined;
      // The service a figure read goes by, as its checkout names it, where catalog.json says (shippingVia), for a shop
      // whose quote prices a made part in this order, as a cart at a print service's rate is not landed by it: the
      // hand-off counts no €2 handling fee on a parcel by one the FAQ its shop's notice points to says pays none
      // (landed.ts feeFreeVia).
      const via = read && quotedFrom.has(sup) && Object.hasOwn(notes.via ?? {}, sup) && typeof notes.via![sup] === "string" && notes.via![sup].trim() ? notes.via![sup].trim() : undefined;
      // A quoting shop's 0 from catalog.json (its total holds shipping) is kept as a line, so its basis is said; a 0
      // from riding in a fab's parcel (shipsWith) is not catalog.json's figure, and gets no line.
      if (usd > 0 || (shipping[sup] === 0 && quotedFrom.has(sup)))
        lines.push({ lineId: `ship:${sup}`, supplier: sup, sku: "shipping", mode: read ? "snapshot" : "estimate", orderQty: 1,
          orderUsd: usd, leadDays: 0, ...(held ? { vat: held } : {}), ...(rate ? { usdPerEur: rate } : {}), ...(via ? { via } : {}),
          basis: fromRates ? `the print service's shipping in pipeline/rates.json (an estimate)`
            : read ? `${quoting.has(sup) ? CHECKOUT_READ : "flat order shipping read from the shop's published rates"} (catalog.json shippingRead)${held ? `, ${held === "included" ? "holding VAT" : "without VAT"} (catalog.json shippingVat)` : ""}${via ? `, by ${via} (catalog.json shippingVia)` : ""}${note ? `: ${note}` : ""}`
            : `estimate, not read from the shop's ${quoting.has(sup) ? "checkout or its " : ""}rates${note ? `: ${note}` : " (catalog.json has no shippingBasis for this shop)"}` });
    }
    return { lines, made, unquoted, noShipping, batchUsd: round(lines.reduce((s, l) => s + l.orderUsd, 0)) };
  }
}

/** A shop's quote the order prices from whose last day (catalog.json shopQuote.expires) is before `day`. */
export type Lapsed = { supplier: string; sku: string; lineId: string; expires: string };

/** Each shop's quote the quote prices a part from, in the one order or in order A or B, that holds no longer than the
 * day before `day` (YYYY-MM-DD), once each: the shop may price it otherwise now. A quote whose page did not say how
 * long it holds is not one, nor one `held` refuses (a quote held to an earlier part file, which the gates say to take
 * out). Read with the clock by the commands that print it, never written into a file. */
export function lapsedQuotes(quotes: { lines: QuoteLine[]; phases?: { lines: QuoteLine[] }[] }, day: string,
  held: (x: QuoteLine) => boolean = () => true): Lapsed[] {
  const out = new Map<string, Lapsed>();
  for (const x of [...quotes.lines, ...(quotes.phases ?? []).flatMap((ph) => ph.lines)]) {
    const e = x.shopQuote?.expires;
    if (!isDay(e) || !(e < day) || !held(x)) continue;
    out.set(`${x.supplier}\0${x.sku}\0${x.lineId}`, { supplier: x.supplier, sku: x.sku, lineId: x.lineId, expires: e });
  }
  return [...out.values()];
}

/** A lapsed quote as `sprue quote`, `sprue status`, `sprue accept` and `sprue handoff` say it. */
export const lapsedText = (x: Lapsed) =>
  `${x.supplier}'s quote ${x.sku} for ${x.lineId} held until ${x.expires} (catalog.json shopQuote.expires), so the shop may price it otherwise now: ask ${x.supplier} to quote it again and record its new totals, as ${x.lineId}'s ORDER.md from sprue handoff says, before you order`;

/** Why the quote has no price for a line, and what to do: a bought line with no offer left, a made line that no fab
 * rate in rates.json takes (and for a print, why), or a CNC, sheet-metal or metal-printed part with no shop's quote in
 * catalog.json that prices it as it is now (and why each recorded one does not). With the
 * product (its folder and bom.json), a part a shop makes (not one for the home printer, nor the board, whose is
 * pcb/order/) also gets where to ask a shop for its price by hand: `sprue handoff` writes what to send and where; or,
 * while the BOM is one it can't take as written (handoff-line.ts), what to fix first. An ORDER.md, which
 * `sprue handoff` writes, gives none, as it is that page. */
export function whyUnpriced(line: BomLine, rates: FabRates, product?: { dir: string; bom: Bom }): string {
  const why = reason(line, rates);
  const shop = (line.process === "print" && !homePinned(line)) || line.process === "cnc" || line.process === "sheet";
  if (!product || !shop) return why;
  const { dir, bom } = product, block = handoffBlock(dir, line, bom);
  return block ? `${why}. sprue handoff, which writes what to send a shop for its price by hand, can't take it yet: ${block}`
    : `${why}. To get a shop's price by hand: sprue handoff ${basename(dir)} writes fab/order/${line.id}/ORDER.md, with the file to upload and the shops that make it`;
}

function reason(line: BomLine, rates: FabRates): string {
  if (line.process === "buy") return "no offer is left to buy it from: add one to catalog.json (sprue source says why the ones it has are left out)";
  if (quotedPart(line)) return quotedReason(line, rates);
  if (line.process === "pcb") return "no board fab in rates.json takes it: check its spec.widthMm, heightMm and layers (both fabs' rates are for 2 layers)";
  const material = String(line.spec.material ?? "");
  if (homePinned(line)) return `it is pinned to the home printer, and catalog.json has no filament entry for ${material || "its material"} (usdPerKg and gPerCm3) to price it from`;
  const services = Object.values(rates.print);
  if (line.pin) {
    const s = services.find((x) => x.name === line.pin!.supplier);
    return s ? `it is pinned to ${s.name}, whose rates.json rate is for ${s.materials?.join(", ") ?? "other materials"}, not ${material || "an empty spec.material"}`
      : `it is pinned to ${line.pin.supplier}, which is no print service in rates.json (${services.map((x) => x.name).join(", ")}), nor "home"`;
  }
  return `no print service in rates.json prints ${material || "it: spec.material is empty"}`;
}

/** Why no shop's quote in catalog.json prices a CNC, sheet-metal or metal-printed part: none recorded, none Sprue can
 * read (an offer with no shopQuote), none from the shop it is pinned to, or each one of another file, of an earlier
 * spec, or for fewer pieces than an order buys. */
function quotedReason(line: BomLine, rates: FabRates): string {
  const kind = line.process === "cnc" ? "a CNC part" : line.process === "sheet" ? "a sheet-metal part" : "a part printed in metal";
  const how = `Sprue prices ${kind} only from a shop's quote for its file and spec, for at least as many pieces as an order buys, which a person reads at the shop and records in catalog.json under offers.${line.id}`;
  const offers = shopQuotesOf(rates, line.id), quotes = offers.filter((o) => o.shopQuote);
  if (!quotes.length) {
    if (line.process === "print") return `no print service in rates.json prints in metal (${String(line.spec.material ?? line.spec.process)}), and catalog.json holds no shop's quote for it: ${how}. Or print it in plastic`;
    return offers.length ? `catalog.json's offers for it (offers.${line.id}) hold no shop's quote Sprue can read: ${how}, with the "shopQuote" its ORDER.md gives`
      : `catalog.json holds no shop's quote for it: ${how}`;
  }
  if (!quotedFile(line))
    return `its file (${line.file ?? "none in bom.json"}) is not written in bom.json as fab/<part>.step or .stl, the path a shop's quote is held to, so no shop's quote can be held to it`;
  if (line.pin && !pinnedTo(line, quotes).length)
    return `bom.json pins it to ${line.pin.supplier}${line.pin.sku ? ` ${line.pin.sku}` : ""}, and catalog.json holds no quote from it that prices it: ${how}`;
  const { held, why } = heldQuotes(line, quotes);
  const counts = (o: (typeof held)[number]) => o.priceBreaks.map((b) => b.qty).sort((a, b) => a - b);
  const list = (n: number[]) => (n.length === 1 ? `${n[0]}` : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`);
  const short = held.map((o) => `${o.supplier} ${o.sku} prices ${list(counts(o))} ${counts(o).length === 1 && counts(o)[0] === 1 ? "piece" : "pieces"}, fewer than an order of it buys`);
  return `no shop's quote in catalog.json prices it as it is now (${[...why, ...short].join("; ")}): ${how}`;
}
