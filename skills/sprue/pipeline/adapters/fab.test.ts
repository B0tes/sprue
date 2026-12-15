// A CNC, sheet-metal or metal-printed part priced from a shop's quote that a person recorded in catalog.json: the
// quote takes it only for the line's own file and spec, from a pinned shop when pinned, and only for a count the shop
// quoted that covers the order; it says why, quote by quote, when none does; a quote's shop with no shipping figure is
// named; and catalog.json's checks catch a quote recorded wrong (euros typed as dollars among them). The file's bytes
// are held at the gates (handoff.cli.test.ts). Run them with
//   node --test skills/sprue/pipeline/adapters/fab.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { catalogProblems } from "../catalog.ts";
import { buildPlan } from "../stages/plan.ts";
import { assign, lapsedQuotes, madeSearch, madeWays, quote, quoteSearch, rideAlong, searchWeight, setSearch, whyUnpriced } from "../stages/quote.ts";
import type { Bom, BomLine, Checks, Design, Offer, QuoteLine, Request, Sourcing } from "../types.ts";
import { fabOptions, quotedFile, quotedPart, type FabRates } from "./fab.ts";

const rates = JSON.parse(readFileSync(join(import.meta.dirname, "..", "rates.json"), "utf8")) as FabRates;
const SHA = "a5707be7fcb55fdd63eac5350d24f23281fdeaa395ea42ee9587ca5b1876b078";
const SPEC = { material: "aluminium 6061-T6", features: "two M4 tapped holes" };
/** bracket: 2 a unit x 20 units + 1 spare = 41. */
const bracket: BomLine = { id: "bracket", name: "Bracket", role: "bracket", process: "cnc", qtyPerUnit: 2, spares: 1, spec: SPEC, file: "fab/bracket.step" } as BomLine;
const bom = (...lines: BomLine[]): Bom => ({ slug: "lid", units: 20, lines });
const none: Sourcing = { slug: "lid", lines: [], unsourced: [] };
/** Weerg's quote for fab/bracket.stl: €120.00 for 4, €444.00 for 37, €471.50 for 41, at $1.1165 a euro. */
const weerg = (over: Partial<Offer> = {}, quoted: Partial<NonNullable<Offer["shopQuote"]>> = {}): Offer => ({
  supplier: "Weerg", sku: "Q-1", url: "https://www.weerg.com/en/global/quotation-tool/upload",
  priceBreaks: [{ qty: 4, shopTotal: 120, unitUsd: 33.495 }, { qty: 37, shopTotal: 444, unitUsd: 13.398 }, { qty: 41, shopTotal: 471.5, unitUsd: 12.83975 }],
  stock: "unknown", leadDays: 9, source: "snapshot", capturedAt: "2026-11-16",
  shopQuote: { part: "fab/bracket.stl", sha256: SHA, spec: { ...SPEC }, currency: "EUR", usdPerEur: 1.1165, vat: "excluded", expires: "2026-12-16", ...quoted }, ...over });
const withQuotes = (...offers: Offer[]): FabRates => ({ ...rates, shopQuotes: { bracket: offers } });
const priced = (q: ReturnType<typeof quote>) => q.lines.find((l) => l.lineId === "bracket");

test("a CNC part is priced from the shop's quote recorded for its file and spec", () => {
  const q = quote(bom(bracket), none, withQuotes(weerg()), { Weerg: 21.33 });
  const l = priced(q)!;
  assert.deepEqual([l.supplier, l.sku, l.mode, l.needQty, l.orderQty, l.orderUsd, l.leadDays], ["Weerg", "Q-1", "snapshot", 41, 41, 526.43, 9]);
  assert.match(l.basis, /^Weerg's quote Q-1 for fab\/bracket\.stl \(sha256 a5707be7fcb5\) and bom\.json's spec, read by a person on 2026-11-16 from https:\/\/www\.weerg\.com\/\S+ and recorded in catalog\.json, holding until 2026-12-16: €471\.50 for 41, VAT excluded, at \$1\.1165 a euro \(catalog\.json shopQuote\.usdPerEur\)$/);
  assert.deepEqual(l.shopQuote, { part: "fab/bracket.stl", sha256: SHA, currency: "EUR", usdPerEur: 1.1165, vat: "excluded", expires: "2026-12-16", total: 471.5, read: "2026-11-16" });
  assert.deepEqual(q.lines.find((x) => x.lineId === "ship:Weerg")?.orderUsd, 21.33);
  assert.deepEqual([q.unquoted, q.noShipping, q.batchUsd], [[], undefined, 547.76]);
  // A quote in dollars needs no rate; one the shop calls a reference is an estimate.
  const usd = priced(quote(bom(bracket), none, withQuotes(weerg({ priceBreaks: [{ qty: 41, shopTotal: 500, unitUsd: 12.195 }], source: "estimate" }, { currency: "USD", usdPerEur: undefined, vat: "not stated" })), { Weerg: 20 }))!;
  assert.deepEqual([usd.orderUsd, usd.mode], [500, "estimate"]);
  assert.match(usd.basis, /^estimate, not a firm quote: Weerg's quote Q-1 .*: \$500\.00 for 41, VAT not stated$/);
  // A quote whose page does not say how long it holds says so.
  const open = priced(quote(bom(bracket), none, withQuotes(weerg({}, { expires: "not stated" })), { Weerg: 20 }))!;
  assert.match(open.basis, / and recorded in catalog\.json, its page not saying how long it holds: €471\.50 for 41,/);
  assert.equal(open.shopQuote?.expires, "not stated");
  // The country a partner ships from, where the quote says, goes with the line for landed.ts to read.
  const from = priced(quote(bom(bracket), none, withQuotes(weerg({ supplier: "Craftcloud" }, { shipsFrom: "Germany" })), { Craftcloud: 20 }))!;
  assert.equal(from.shopQuote?.shipsFrom, "Germany");
  assert.equal(Object.hasOwn(l.shopQuote!, "shipsFrom"), false);
  // So does the country of the address it was read for, which the basis says.
  const read = priced(quote(bom(bracket), none, withQuotes(weerg({}, { vat: "included", readFor: "Italy" })), { Weerg: 20 }))!;
  assert.equal(read.shopQuote?.readFor, "Italy");
  assert.match(read.basis, /: €471\.50 for 41, VAT included, read for an address in Italy, at \$1\.1165 a euro/);
  assert.equal(Object.hasOwn(l.shopQuote!, "readFor"), false);
  // Written otherwise, it is said as Italy.
  for (const it of ["the Italy", "Italy.", " ITALY "])
    assert.match(priced(quote(bom(bracket), none, withQuotes(weerg({}, { vat: "included", readFor: it })), { Weerg: 20 }))!.basis, /, VAT included, read for an address in Italy, at \$/, it);
});

test("each order takes the cheapest count the shop quoted that covers it, and never a count it did not quote", () => {
  const at = (need: number) => fabOptions(bracket, need, withQuotes(weerg()))[0];
  assert.deepEqual([at(4).orderQty, at(4).orderUsd], [4, 133.98]);
  assert.deepEqual([at(37).orderQty, at(37).orderUsd], [37, 495.73]);
  assert.deepEqual([at(3).orderQty, at(3).needQty, at(3).orderUsd], [4, 3, 133.98]);
  assert.match(at(3).basis, /: €120\.00 for 4, more than the 3 this order needs, VAT excluded/);
  // 38 is more than 37: the 41's total covers it, never 37's price a piece times 38.
  assert.deepEqual([at(38).orderQty, at(38).orderUsd], [41, 526.43]);
  // Planted: more than every count the shop quoted has no price.
  assert.deepEqual(fabOptions(bracket, 42, withQuotes(weerg())), []);
  const big = { ...bracket, qtyPerUnit: 3 };
  const q = quote(bom(big), none, withQuotes(weerg()), { Weerg: 20 });
  assert.deepEqual(q.unquoted, ["bracket"]);
  assert.match(whyUnpriced(big, withQuotes(weerg())), /^no shop's quote in catalog\.json prices it as it is now \(Weerg Q-1 prices 4, 37 and 41 pieces, fewer than an order of it buys\): Sprue prices a CNC part only from a shop's quote/);
  // A country for each count the quote gives one for: the order's count's, and none for a count it gives none for.
  const cc = withQuotes(weerg({ supplier: "Craftcloud" }, { shipsFrom: { "4": "Germany", "41": "China" } }));
  const fromAt = (need: number) => fabOptions(bracket, need, cc)[0].shopQuote;
  assert.deepEqual([fromAt(3)?.shipsFrom, fromAt(4)?.shipsFrom, fromAt(38)?.shipsFrom, fromAt(41)?.shipsFrom], ["Germany", "Germany", "China", "China"]);
  assert.equal(Object.hasOwn(fromAt(37)!, "shipsFrom"), false);
  // One country for every total goes with every count.
  const one = withQuotes(weerg({ supplier: "Craftcloud" }, { shipsFrom: "Poland" }));
  assert.deepEqual([4, 37, 41].map((n) => fabOptions(bracket, n, one)[0].shopQuote?.shipsFrom), ["Poland", "Poland", "Poland"]);
  // Of two shops' quotes, the cheaper for the order.
  const jlc = weerg({ supplier: "JLCCNC", sku: "J-9", priceBreaks: [{ qty: 41, shopTotal: 400, unitUsd: 400 * 1.1165 / 41 }] });
  assert.equal(fabOptions(bracket, 41, withQuotes(weerg(), jlc))[0].supplier, "JLCCNC");
});

test("of two shops' quotes, the quote takes the one that makes the order cost less with each shop's shipping counted", () => {
  // JLCCNC's part is $80.85 less ($445.58 against Weerg's $526.43), but its shipping is $120 against Weerg's $20.
  const jlc = weerg({ supplier: "JLCCNC", sku: "J-9", priceBreaks: [{ qty: 41, shopTotal: 399.09, unitUsd: 399.09 * 1.1165 / 41 }] });
  const q = quote(bom(bracket), none, withQuotes(weerg(), jlc), { Weerg: 20, JLCCNC: 120 });
  const l = priced(q)!;
  assert.deepEqual([l.supplier, l.orderUsd, q.batchUsd], ["Weerg", 526.43, 546.43]);
  assert.match(l.basis, /; chosen over JLCCNC \(\$445\.58\) because the order costs less with each shop's shipping counted$/);
  // With shipping the same, the part's own price decides, and no word is added.
  const even = quote(bom(bracket), none, withQuotes(weerg(), jlc), { Weerg: 20, JLCCNC: 20 });
  assert.deepEqual([priced(even)!.supplier, priced(even)!.basis.includes("chosen over")], ["JLCCNC", false]);
  // Two quoted parts each cheapest at another shop, $11.17 apart on the plate: one shop for both saves a $50 shipping
  // charge, and is taken.
  const plate: BomLine = { id: "plate", name: "Plate", role: "plate", process: "sheet", qtyPerUnit: 1, spec: { material: "aluminium 5052", thicknessMm: 1.5 }, file: "fab/plate.step" } as BomLine;
  const on = (shop: string, sku: string, total: number) => weerg({ supplier: shop, sku, priceBreaks: [{ qty: 20, shopTotal: total, unitUsd: total * 1.1165 / 20 }] }, { part: "fab/plate.stl", spec: plate.spec });
  const rates2: FabRates = { ...rates, shopQuotes: { bracket: [weerg(), jlc], plate: [on("Weerg", "Q-2", 80), on("JLCCNC", "J-10", 90)] } };
  const two = quote(bom(bracket, plate), none, rates2, { Weerg: 50, JLCCNC: 50 });
  const by = (id: string) => two.lines.find((x) => x.lineId === id)!;
  assert.deepEqual([by("bracket").supplier, by("plate").supplier, two.lines.filter((x) => x.lineId.startsWith("ship:")).length], ["JLCCNC", "JLCCNC", 1]);
  // Where a part saves more at its own cheapest shop than a shipping charge, it stays there.
  const apart = quote(bom(bracket, plate), none, { ...rates, shopQuotes: { bracket: [weerg(), jlc], plate: [on("Weerg", "Q-2", 10), on("JLCCNC", "J-10", 90)] } }, { Weerg: 50, JLCCNC: 50 });
  assert.deepEqual(["bracket", "plate"].map((id) => apart.lines.find((x) => x.lineId === id)!.supplier), ["JLCCNC", "Weerg"]);
});

test("the quote finds the cheapest set of quoting shops, even where no one move and no one shop for all gets there", () => {
  // p1 and p2 are cheapest at A, each $5 dearer elsewhere (p1 at B, p2 at C); p3 is quoted by B only, p4 by C only.
  // Moving p1 alone or p2 alone keeps A's shipping, and no one shop quoted both: only p1 at B with p2 at C drops A's
  // $50, for $10 more on the parts. $510, not the base's $550.
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 20, shopTotal: usd, unitUsd: usd / 20 }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const shopQuotes = { p1: [at("A", "p1", 100), at("B", "p1", 105)], p2: [at("A", "p2", 100), at("C", "p2", 105)], p3: [at("B", "p3", 100)], p4: [at("C", "p4", 100)] };
  const q = quote(bom(part("p1"), part("p2"), part("p3"), part("p4")), none, { ...rates, shopQuotes }, { A: 50, B: 50, C: 50 });
  const by = (id: string) => q.lines.find((x) => x.lineId === id)!;
  assert.deepEqual([by("p1").supplier, by("p2").supplier, q.batchUsd], ["B", "C", 510]);
  // Each moved part says why, by its own shop: the shipping, as no bought line rides in its parcel.
  assert.match(by("p1").basis, /; chosen over A \(\$100\.00\) because the order costs less with each shop's shipping counted$/);
  assert.match(by("p2").basis, /; chosen over A \(\$100\.00\) because the order costs less with each shop's shipping counted$/);
  assert.ok(!by("p3").basis.includes("chosen over") && !by("p4").basis.includes("chosen over"));
});

test("a shop that carries another's parts (shipsWith) is found for a quoted part, and says why only when they ride because of it", () => {
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const scr = { id: "scr", name: "scr", role: "scr", process: "buy", qtyPerUnit: 1, spec: {}, mpn: "S1" } as unknown as BomLine;
  const from = (supplier: string, unitUsd: number) => ({ supplier, sku: `${supplier}-S1`, mpn: "S1", url: "https://example.com/s1", priceBreaks: [{ qty: 1, unitUsd }],
    stock: 100, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  const sold = (...offers: Offer[]): Sourcing => ({ slug: "lid", unsourced: [], lines: [{ lineId: "scr", offers }] } as Sourcing);
  const one = () => 1;
  // L1 costs $2 more at F than at A, and B's screw rides in F's parcel, saving B's $20. Every set with F has a shop
  // cheaper than F for each part, so only a set that also moves a part to F finds $47: L1 at F, L2 and L3 at A.
  const shopQuotes = { L1: [at("A", "L1", 10), at("F", "L1", 12)], L2: [at("A", "L2", 10), at("C", "L2", 9)], L3: [at("A", "L3", 10), at("D", "L3", 9)] };
  const q = quote(bom(part("L1"), part("L2"), part("L3"), scr), sold(from("B", 5)), { ...rates, shopQuotes }, { A: 5, C: 5, D: 5, F: 5, B: 20 }, one, { shipsWith: { B: "F" } });
  const by = (id: string) => q.lines.find((x) => x.lineId === id)!;
  assert.deepEqual([q.batchUsd, by("L1").supplier, by("L2").supplier, by("L3").supplier, by("scr").shipsWith], [47, "F", "A", "A", "F"]);
  assert.match(by("L1").basis, /; chosen over A \(\$10\.00\) because the order costs less with each shop's shipping counted \(B ships in its parcel\)$/);
  // A screw that rode with that shop already (a plastic print there in the base order) is not why a part moved there:
  // the hinge moves to JLC3DP to save Weerg's shipping.
  const hingeSpec = { material: "stainless steel 316L", process: "SLM" };
  const hinge = { id: "hinge", name: "Hinge", role: "hinge", process: "print", qtyPerUnit: 1, spec: hingeSpec, file: "fab/hinge.stl" } as BomLine;
  const kase = { id: "case", name: "Case", role: "enclosure", process: "print", qtyPerUnit: 1, spec: { volumeCm3: 10, material: "PA12" } } as BomLine;
  const hq = (shop: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-H`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: "fab/hinge.stl", spec: hingeSpec, currency: "USD", usdPerEur: undefined });
  const ride = (lines: BomLine[]) => quote(bom(...lines), sold(from("JLCMC", 1), from("Bolts and Nuts", 1)), { ...rates, shopQuotes: { hinge: [hq("Weerg", 50), hq("JLC3DP", 52)] } },
    { Weerg: 20, JLCMC: 8, "Bolts and Nuts": 8.95, JLC3DP: 0 }, one, { shipsWith: { JLCMC: "JLC3DP" } }).lines.find((x) => x.lineId === "hinge")!;
  const rode = ride([scr, kase, hinge]);
  assert.equal(rode.supplier, "JLC3DP");
  assert.match(rode.basis, /; chosen over Weerg \(\$50\.00\) because the order costs less with each shop's shipping counted$/);
  // With no print there, the screw rides because the hinge moved, and that is why.
  assert.match(ride([scr, hinge]).basis, /; chosen over Weerg \(\$50\.00\) because the order costs less with each shop's shipping counted \(JLCMC ships in its parcel\)$/);
  // A shop that quoted a part rides as one selling a line does, its quote the cheapest or not: A quotes L0 at $0.90,
  // JLCCNC at $1, and JLCCNC rides with JLC3DP. With a third print service, X, cheapest for the PETG lens, the set of
  // Craftcloud and JLC3DP gives JLC3DP the print costing least extra there, the lens ($6 against Craftcloud's $4), and
  // L0 goes to JLCCNC to ride: $16 (with only the shops of the base order riding, the case went there instead, $16.50).
  const svc = (name: string, usdPerCm3: number, materials?: string[]) => ({ name, url: `https://example.com/${name}`, capturedAt: "2026-11-01", verified: false,
    leadDays: 5, usdPerCm3, minPerPartUsd: 0, shippingUsd: 10, ...(materials ? { materials } : {}) });
  const lens = { id: "lens", name: "Lens", role: "lens", process: "print", qtyPerUnit: 1, spec: { volumeCm3: 8, material: "PETG" } } as BomLine;
  const quoting = quote(bom(part("L0"), kase, lens), sold(), { ...rates, shopQuotes: { L0: [at("A", "L0", 0.9), at("JLCCNC", "L0", 1)] },
    print: { c: svc("Craftcloud", 0.5), j: svc("JLC3DP", 0.75), x: svc("X", 0.1, ["PETG"]) } } as FabRates,
  { Craftcloud: 1, JLC3DP: 3, X: 20, A: 20, JLCCNC: 20 }, one, { shipsWith: { JLCCNC: "JLC3DP" } });
  const of = (id: string) => quoting.lines.find((x) => x.lineId === id)!;
  assert.deepEqual([quoting.batchUsd, of("L0").supplier, of("L0").shipsWith, of("case").supplier, of("lens").supplier], [16, "JLCCNC", "JLC3DP", "Craftcloud", "JLC3DP"]);
});

test("two or three carrier shops each take the part that suits them, whatever their order in catalog.json", () => {
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const buy = (id: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
  const sells = (supplier: string, id: string, unitUsd: number) => ({ lineId: id, offers: [{ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 100, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" } as Offer] });
  const run = (quotes: Record<string, [string, number][]>, buys: [string, string, number][], shipping: Record<string, number>, shipsWith: Record<string, string>) => {
    const q = quote(bom(...Object.keys(quotes).map(part), ...buys.map(([, id]) => buy(id))),
      { slug: "lid", unsourced: [], lines: buys.map(([s, id, usd]) => sells(s, id, usd)) } as Sourcing,
      { ...rates, shopQuotes: Object.fromEntries(Object.entries(quotes).map(([id, qs]) => [id, qs.map(([s, usd]) => at(s, id, usd))])) }, shipping, () => 1, { shipsWith });
    return [q.batchUsd, ...Object.keys(quotes).map((id) => q.lines.find((x) => x.lineId === id)!.supplier)];
  };
  // F's cheapest extra part is L1 (+$1), which leaves G only L2 (+$10): taken in turn, the order of catalog.json's
  // shipsWith decided the total. L1 at G and L2 at F, both screws riding, is $49.70.
  const two = { L1: [["A", 10], ["F", 11], ["G", 11.5]], L2: [["A", 10], ["F", 11.2], ["G", 20]], L3: [["A", 10]] } as Record<string, [string, number][]>;
  const buys2: [string, string, number][] = [["B", "scr", 1], ["E", "nut", 1]], ship2 = { A: 5, F: 5, G: 5, B: 20, E: 20 };
  assert.deepEqual(run(two, buys2, ship2, { B: "F", E: "G" }), [49.7, "G", "F", "A"]);
  assert.deepEqual(run(two, buys2, ship2, { E: "G", B: "F" }), [49.7, "G", "F", "A"]);
  // A carrier the set uses (A, for L2) can lose its part to another (C takes L2), and then needs one back (L0): $73.48.
  // Found by comparing the quote with every assignment, on random catalogs with one to three carriers.
  const cascade = { L0: [["A", 20.31], ["D", 16.05], ["F", 18.74]], L1: [["A", 20.53], ["C", 17.24], ["D", 21.22], ["F", 9.95]], L2: [["A", 18.55], ["C", 23.73]] } as Record<string, [string, number][]>;
  assert.deepEqual(run(cascade, [["B0", "p0", 0.18], ["B1", "p1", 3.31]], { A: 6, C: 9, D: 7, F: 1, B0: 9, B1: 23 }, { B0: "A", B1: "C" }), [73.48, "A", "F", "C"]);
  // Three carriers.
  const three = { L0: [["C", 17.96], ["D", 5.07], ["F", 23.52]], L1: [["A", 24.49], ["F", 6.36]], L2: [["A", 7.78], ["C", 7.59], ["F", 8.87]], L3: [["A", 6.6], ["D", 21.52], ["F", 6.18]] } as Record<string, [string, number][]>;
  assert.deepEqual(run(three, [["B0", "p0", 4.64], ["B1", "p1", 4.32], ["B2", "p2", 0.41]], { A: 14, C: 0, D: 7, F: 11, B0: 21, B1: 19, B2: 21 }, { B0: "A", B1: "C", B2: "D" })[0], 66.99);
});

test("up to eight quoting shops, carriers and riders among them and printed parts beside: the quote is the cheapest of every way to give each part to a shop that quoted it", () => {
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const print = ([id, material, volumeCm3, by]: Print) => ({ id, name: id, role: id, process: "print", qtyPerUnit: 1, spec: { material, volumeCm3 }, file: `fab/${id}.stl`,
    ...(by ? { pin: { supplier: by } } : {}) }) as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const buy = (id: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
  // The print services rates.json has printing a material.
  const printers = (material: string) => Object.values(rates.print).filter((s) => !s.materials || s.materials.includes(material)).map((s) => s.name);
  const sells = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 100, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  type Quotes = Record<string, [string, number][]>;
  /** A printed part: its id, material and volume, and the service it is pinned to, if it is. */
  type Print = [string, string, number, string?];
  /** Parts quoted by shops, printed parts priced from print rates, screws, shipping and who rides with whom. */
  type Cat = { quotes: Quotes; prints: Print[]; buys: [string, string, number][]; shipping: Record<string, number>; shipsWith: Record<string, string> };
  const run = (c: Cat, quotes = c.quotes) => {
    const ids = [...new Set(c.buys.map(([, id]) => id))];
    return quote(bom(...Object.keys(quotes).map(part), ...c.prints.map(print), ...ids.map(buy)),
      { slug: "lid", unsourced: [], lines: ids.map((id) => ({ lineId: id, offers: c.buys.filter(([, i]) => i === id).map(([s, i, usd]) => sells(s, i, usd)) })) } as Sourcing,
      { ...rates, shopQuotes: Object.fromEntries(Object.entries(quotes).map(([id, qs]) => [id, qs.map(([s, usd]) => at(s, id, usd))])) }, c.shipping, () => 1, { shipsWith: c.shipsWith });
  };
  const picked = (c: Cat) => {
    const q = run(c);
    return [q.batchUsd, ...[...Object.keys(c.quotes), ...c.prints.map(([id]) => id)].map((id) => q.lines.find((x) => x.lineId === id)!.supplier)];
  };
  // The least of every way: each part given only one of its quotes and each print pinned to one of the services that
  // print it, every way, each such order priced by the quote.
  const everyWay = (c: Cat) => {
    const ids = Object.keys(c.quotes);
    const go = (i: number, one: Quotes, prints: Print[]): number => (i < ids.length
      ? Math.min(...c.quotes[ids[i]].map((x) => go(i + 1, { ...one, [ids[i]]: [x] }, prints)))
      : i - ids.length < c.prints.length ? Math.min(...printers(c.prints[i - ids.length][1]).map((s) => go(i + 1, one, [...prints, [...c.prints[i - ids.length].slice(0, 3), s] as Print])))
        : run({ ...c, prints }, one).batchUsd);
    return go(0, {}, []);
  };
  // Four carriers, each carrying a screw shop. Past three, the search tried only each carrier the set left unused
  // alone and all of them at once, each in turn taking the part that cost it least extra: L2 went to B, $101.72. With
  // L2 at C, R2's screw rides in C's parcel: $100.20.
  const four: Cat = { quotes: { L0: [["B", 26.96], ["D", 6.81]], L1: [["B", 11.14]], L2: [["A", 20.78], ["B", 13.93], ["C", 21.39]], L3: [["A", 13.01], ["B", 20.41], ["C", 16.66], ["D", 15.72]] },
    prints: [], buys: [["R0", "p0", 3.44], ["R1", "p1", 4.42], ["Z1", "p1", 1.68], ["R2", "p2", 0.33], ["R3", "p3", 2.96], ["Z3", "p3", 2.1]],
    shipping: { A: 1.65, B: 20.38, C: 12.75, D: 1.92, R0: 15.06, R1: 10.37, Z1: 15.7, R2: 21.73, R3: 20.46, Z3: 16.5 }, shipsWith: { R0: "A", R1: "B", R2: "C", R3: "D" } };
  assert.deepEqual(picked(four), [100.2, "D", "B", "C", "A"]);
  assert.equal(everyWay(four), 100.2);
  // A printed case beside two quoted parts, JLC3DP carrying JLCMC's screw. The base order has L1 at JLC3DP, so the
  // case was never tried there: $132.25, the case at Craftcloud. With the case at JLC3DP too: $122.22.
  const printed: Cat = { quotes: { L1: [["JLC3DP", 50], ["Weerg", 51]], L2: [["Weerg", 40]] }, prints: [["case", "PA12", 16]],
    buys: [["JLCMC", "scr", 1]], shipping: { JLC3DP: 5, Weerg: 20, JLCMC: 8 }, shipsWith: { JLCMC: "JLC3DP" } };
  assert.deepEqual(picked(printed), [122.22, "JLC3DP", "Weerg", "JLC3DP"]);
  assert.equal(everyWay(printed), 122.22);
  // Of ways that cost the same, one found later that moves more parts is not kept: in the set of B, C and D, D keeps
  // L2 rather than taking L1 from B for nothing, which would say L1 moved for a saving the move does not make.
  const tie: Cat = { quotes: { L0: [["A", 20], ["B", 15], ["D", 25], ["E", 15]], L1: [["B", 10], ["D", 10]], L2: [["A", 20], ["B", 20], ["C", 15], ["D", 10], ["E", 25]],
    L3: [["A", 5], ["B", 20], ["C", 20], ["D", 25], ["E", 20]] }, prints: [],
  buys: [["R0", "p0", 0], ["Z0", "p0", 0], ["R1", "p1", 0], ["Z1", "p1", 0], ["R2", "p2", 0], ["Z2", "p2", 5]],
  shipping: { A: 15, B: 5, C: 15, D: 15, E: 25, R0: 15, Z0: 20, R1: 25, Z1: 20, R2: 20, Z2: 15 }, shipsWith: { R0: "D", R1: "E", R2: "C" } };
  assert.deepEqual(picked(tie), [110, "B", "B", "D", "C"]);
  // And where an earlier carrier would take a part already at a later one: X takes L2 from Q, and L1 stays at Y,
  // rather than X taking L1 and Y then L2, two parts moved for the same $26.
  const stay: Cat = { quotes: { L1: [["Y", 10], ["X", 12]], L2: [["Q", 10], ["Y", 10], ["X", 12]] }, prints: [], buys: [["RX", "px", 1], ["RY", "py", 1]],
    shipping: { X: 1, Y: 1, Q: 1, RX: 20, RY: 20 }, shipsWith: { RX: "X", RY: "Y" } };
  assert.deepEqual(picked(stay), [26, "Y", "X"]);
  // And of ways that cost the same and move as many parts, the first found: F, the first carrier, takes L1 and G takes
  // L2, rather than the other way round for the same $26.
  const first: Cat = { quotes: { L1: [["X", 10], ["F", 11], ["G", 11]], L2: [["X", 10], ["F", 11], ["G", 11]] }, prints: [],
    buys: [["RF", "pf", 1], ["RG", "pg", 1]], shipping: { X: 1, F: 1, G: 1, RF: 20, RG: 20 }, shipsWith: { RF: "F", RG: "G" } };
  assert.deepEqual(picked(first), [26, "F", "G"]);
  // And where no shop carries another's: the set of A and the set of B each cost $26 and move one part, and neither
  // needs a line riding, so A's, found first, is kept.
  const tied: Cat = { quotes: { L0: [["A", 10], ["B", 11]], L1: [["B", 10], ["A", 11]] }, prints: [], buys: [], shipping: { A: 5, B: 5 }, shipsWith: {} };
  assert.deepEqual(picked(tied), [26, "A", "A"]);
  // Counted from the shop cheapest for each, not from the set's picks: in the set of B and Craftcloud, whose picks are
  // L0 and L1 at B, Craftcloud takes L0 (cheapest at A) and L1 stays at B, one part moved for $72, rather than L0 at B
  // and L1 at Craftcloud, two.
  const fewest: Cat = { quotes: { L0: [["JLC3DP", 20], ["Craftcloud", 20], ["A", 16], ["B", 18]], L1: [["JLC3DP", 27], ["Craftcloud", 16], ["B", 14]] }, prints: [],
    buys: [["R0", "p0", 0], ["R1", "p1", 4], ["R2", "p2", 3], ["R3", "p3", 3], ["Z3", "p3", 1]],
    shipping: { JLC3DP: 4, Craftcloud: 8, A: 19, B: 4, R0: 14, R1: 18, R2: 22, R3: 18, Z3: 0 }, shipsWith: { R0: "B", R1: "A", R2: "Craftcloud", R3: "JLC3DP" } };
  assert.deepEqual(picked(fewest), [72, "Craftcloud", "B"]);
  // Fewest moves decide between ways that free the same: C rides with E, so both take a part; E keeps L0, C takes L3
  // and R1's screw rides, $55.50, rather than E taking L1 from D as well for the same, a part more moved.
  const keep: Cat = { quotes: { L0: [["E", 5]], L1: [["D", 10], ["E", 10]], L2: [["B", 10]], L3: [["C", 15], ["B", 10]] }, prints: [["P0", "PA12", 27]],
    buys: [["R1", "p1", 0], ["R3", "p3", 5]], shipping: { JLC3DP: 0, Craftcloud: 0, B: 0, C: 0, D: 0, E: 0, R1: 20, R3: 15 },
    shipsWith: { R1: "C", R3: "JLC3DP", C: "E" } };
  assert.deepEqual(picked(keep), [55.5, "E", "D", "B", "C", "JLC3DP"]);
  // And between two sets' orders: L1 stays at JLC3DP and only L0 moves, rather than both at Craftcloud, the same $94.10.
  const between: Cat = { quotes: { L0: [["Craftcloud", 13], ["F", 10]], L1: [["JLC3DP", 25], ["Craftcloud", 30], ["F", 26]] }, prints: [["P0", "PETG", 43], ["P1", "PA12", 34]],
    buys: [["R0", "p0", 1], ["Z0", "p0", 2], ["R1", "p1", 1], ["Z1", "p1", 2], ["R2", "p2", 2]],
    shipping: { JLC3DP: 14, Craftcloud: 10, F: 21, R0: 9, Z0: 11, R1: 5, Z1: 9, R2: 8 }, shipsWith: { R0: "JLC3DP", R1: "F", R2: "Craftcloud" } };
  assert.deepEqual(picked(between), [94.1, "Craftcloud", "JLC3DP", "Craftcloud", "Craftcloud"]);
  // A quoting shop riding with a print service, as JLCCNC can with JLC3DP: the case costs least at JLC3DP ($6.22 and
  // $3 shipping, against $6 and $10 at Craftcloud), and with L1 at JLCCNC, JLCCNC's parcel rides in JLC3DP's: $29.22,
  // where L1 at A, its cheapest, adds A's shipping: $32.22.
  const rider: Cat = { quotes: { L1: [["JLCCNC", 10], ["A", 8]], L2: [["B", 5]] }, prints: [["P0", "PA12", 16]], buys: [],
    shipping: { A: 5, B: 5, JLC3DP: 3, Craftcloud: 10, JLCCNC: 20 }, shipsWith: { JLCCNC: "JLC3DP" } };
  assert.deepEqual(picked(rider), [29.22, "JLCCNC", "B", "JLC3DP"]);
  assert.equal(everyWay(rider), 29.22);
  // A made line rides there, so the order needs no bought line riding (needsRider).
  assert.equal(run(rider).needsRider, undefined);
  // A print goes where the order costs least with each shop's shipping counted, as a quoted part does, on a set's try
  // that gives another carrier, B, a part too: the case at JLC3DP, $9.73 and $3 shipping, against $7.50 and $13 at
  // Craftcloud, whether R2, riding with JLC3DP, sells p2 or not: $32.73, Z2's p2 the cheaper, with nothing riding there.
  // Before 2026-11-22 a print went to a fab other than the service cheapest for it before shipping only where a line
  // then rode there: where R2 sold nothing, the case stayed at Craftcloud, $40.50; where it sold p2, R2's, $0.50 dearer
  // than Z2's, was bought to ride there and the case went to JLC3DP, $33.23.
  const riding: Cat = { quotes: { L0: [["B", 7], ["C", 5.5]] }, prints: [["P0", "PA12", 25]],
    buys: [["R0", "p0", 1.5], ["Z0", "p0", 1], ["R1", "p1", 4], ["R2", "p2", 3.5], ["Z2", "p2", 3]],
    shipping: { A: 3.5, B: 3.5, C: 14.5, JLC3DP: 3, Craftcloud: 13, R0: 1, Z0: 12, R1: 13.5, R2: 9.5, Z2: 0 }, shipsWith: { R0: "A", R1: "B", R2: "JLC3DP" } };
  assert.deepEqual(picked({ ...riding, buys: riding.buys.filter(([s]) => s !== "R2") }), [32.73, "B", "JLC3DP"]);
  assert.deepEqual(picked(riding), [32.73, "B", "JLC3DP"]);
  assert.deepEqual([run(riding).lines.find((x) => x.lineId === "p2")?.supplier, run(riding).needsRider], ["Z2", undefined]);
  assert.equal(everyWay(riding), 32.73);
  // S's p2, $0.20 dearer than Z2's, rides with JLC3DP too, for $0 of its own shipping, which riding saves none: Z2's
  // is bought still, $32.73.
  const free: Cat = { ...riding, buys: [...riding.buys, ["S", "p2", 3.2]], shipping: { ...riding.shipping, S: 0 }, shipsWith: { ...riding.shipsWith, S: "JLC3DP" } };
  assert.deepEqual(picked(free), [32.73, "B", "JLC3DP"]);
  assert.equal(run(free).lines.find((x) => x.lineId === "p2")?.supplier, "Z2");
  // Where a made line rides with the fab, no bought line need: JLCCNC's L1 rides with JLC3DP, so the screw is Z's, $1
  // with no shipping, not JLCMC's, riding there too at $3.50 ($32.72).
  const madeRides: Cat = { ...rider, buys: [["Z", "b1", 1], ["JLCMC", "b1", 3.5]], shipping: { ...rider.shipping, Z: 0, JLCMC: 8 },
    shipsWith: { ...rider.shipsWith, JLCMC: "JLC3DP" } };
  assert.deepEqual([...picked(madeRides), run(madeRides).lines.find((x) => x.lineId === "b1")?.supplier, run(madeRides).needsRider],
    [30.22, "JLCCNC", "B", "JLC3DP", "Z", undefined]);
  // JLCMC and R2 ride with JLC3DP, where P0 costs least ($9.73 and $3, against $7.50 and $13 at Craftcloud) whatever
  // rides there: A's b1 and B's b2, $1 each with no shipping, $14.73, and with A's shipping at $0.45 still A's and B's,
  // $15.18. Before 2026-11-22 P0 went to JLC3DP only with a line riding there, and the quote bought the mix riding
  // there that cost least with shipping: R2's b2 ($15.23), not JLCMC's b1, the first by line ($16.73); and with A's
  // shipping at $0.45, JLCMC's $1.50 b1 with B's b2 ($15.23), not R2's $1.40 b2 with A's b1 ($15.58).
  const twoMixes: Cat = { quotes: {}, prints: [["P0", "PA12", 25]], buys: [["A", "b1", 1], ["JLCMC", "b1", 3], ["B", "b2", 1], ["R2", "b2", 1.5]],
    shipping: { JLC3DP: 3, Craftcloud: 13, A: 0, B: 0, JLCMC: 20, R2: 20 }, shipsWith: { JLCMC: "JLC3DP", R2: "JLC3DP" } };
  const sellers = (c: Cat) => ["b1", "b2"].map((id) => run(c).lines.find((x) => x.lineId === id)?.supplier);
  assert.deepEqual([run(twoMixes).batchUsd, ...sellers(twoMixes)], [14.73, "A", "B"]);
  const shipped: Cat = { ...twoMixes, buys: [["A", "b1", 1], ["JLCMC", "b1", 1.5], ["B", "b2", 1], ["R2", "b2", 1.4]], shipping: { ...twoMixes.shipping, A: 0.45 } };
  assert.deepEqual([run(shipped).batchUsd, ...sellers(shipped)], [15.18, "A", "B"]);
  // L0 costs less at F, $11 and $1 shipping, than at A, $10 and $10, in a set of no fab as in F's own try, and R's
  // screw, riding with F, is as cheap as Z's: the same order, $30, holds with no line riding, so it needs none (it used
  // to say it did, so a pick of Z's b bought R's $3 b2 to ride there).
  const atFab: Cat = { quotes: { L0: [["A", 10], ["F", 11]], L1: [["B", 10]] }, prints: [], buys: [["R", "b", 1], ["Z", "b", 1], ["R", "b2", 3], ["Y", "b2", 1]],
    shipping: { A: 10, B: 5, F: 1, R: 20, Z: 20, Y: 1 }, shipsWith: { R: "F" } };
  assert.deepEqual([...picked(atFab), run(atFab).needsRider], [30, "F", "B", undefined]);
  // P0 at JLC3DP ($6.22 and $10.78 shipping; L0 at A; R's b riding) and the set of B alone (P0 at Craftcloud, $6 and
  // $10; L0 at B, whose shipping B's b shares) each cost $33 and move one line, and neither needs a line riding (a
  // print's shop is chosen with shipping counted, so P0 at JLC3DP holds whatever rides there): the quote keeps the first
  // it finds, P0 at JLC3DP. Before 2026-11-22 P0 went there only on JLC3DP's try, which needed R's b riding, so the
  // quote kept the order that needed none (twoFabs, below, still has one that does).
  const tieNeeds: Cat = { quotes: { L0: [["A", 10], ["B", 11]] }, prints: [["P0", "PA12", 16]], buys: [["R", "b", 1], ["B", "b", 1]],
    shipping: { A: 5, B: 5, R: 20, JLC3DP: 10.78, Craftcloud: 10 }, shipsWith: { R: "JLC3DP" } };
  assert.deepEqual([...picked(tieNeeds), run(tieNeeds).lines.find((x) => x.lineId === "b")?.supplier, run(tieNeeds).needsRider], [33, "A", "JLC3DP", "R", undefined]);
  // L1 at B or at C, $8, each moves it off A ($7 and $10 shipping) for the same $12: B's comes first. An order with no
  // fab needs no line riding, B's shipping a known $0 or not (counted as needing one, it lost the tie to C's).
  const noFab: Cat = { quotes: { L1: [["A", 7], ["B", 8], ["C", 8]] }, prints: [], buys: [["C", "p", 1], ["Z", "p", 1]],
    shipping: { A: 10, B: 0, C: 3, Z: 3 }, shipsWith: {} };
  assert.deepEqual([...picked(noFab), run(noFab).lines.find((x) => x.lineId === "p")?.supplier, "needsRider" in run(noFab)], [12, "B", "C", false]);
  // S quotes L0 and sells b1: L0 pays S's shipping, so b1 adds none, but S does not ride with JLC3DP. P0 costs least at
  // JLC3DP ($9.73 and $3, against Craftcloud's $7.50 and $13) whatever rides there: Z's $1 b2 and its $5 shipping,
  // $39.73, the cheapest of every way, not R's $7 b2 riding there. (Before 2026-11-22 P0 went there only with a line
  // riding: R's b2, $40.73; counted as riding, S had stopped the search for one at Z's b2, and P0 went to Craftcloud:
  // $47.50.)
  const paidS: Cat = { quotes: { L0: [["S", 10]] }, prints: [["P0", "PA12", 25]], buys: [["S", "b1", 1], ["R", "b2", 7], ["Z", "b2", 1]],
    shipping: { S: 10, R: 20, Z: 5, JLC3DP: 3, Craftcloud: 13 }, shipsWith: { R: "JLC3DP" } };
  assert.deepEqual([...picked(paidS), run(paidS).lines.find((x) => x.lineId === "b2")?.supplier, run(paidS).needsRider], [39.73, "S", "JLC3DP", "Z", undefined]);
  // A's $1 washer rides nowhere; R1's $2 and R2's $1.50 both ride with JLC3DP, where P0 costs least ($9.73 and $3)
  // whatever rides there: A's washer, $13.73, the cheapest of every way (with R2's, $14.23, the quote before
  // 2026-11-22, when P0 went there only with a line riding; with R1's, $14.73; at Craftcloud, $21.50).
  const later: Cat = { quotes: {}, prints: [["P0", "PA12", 25]], buys: [["A", "w", 1], ["R1", "w", 2], ["R2", "w", 1.5]],
    shipping: { A: 0, R1: 8, R2: 8, JLC3DP: 3, Craftcloud: 13 }, shipsWith: { R1: "JLC3DP", R2: "JLC3DP" } };
  assert.deepEqual([...picked(later), run(later).lines.find((x) => x.lineId === "w")?.supplier, run(later).needsRider], [13.73, "JLC3DP", "A", undefined]);
  // A sends b0, b1 and b2 and its shipping counts once, P0 at JLC3DP whatever rides there: $20.53, the cheapest of every
  // way (with R2's b1 riding there, as before 2026-11-22, when P0 went there only with a line riding, $21.33; all three
  // at R2, $22.83).
  const twoAtA: Cat = { quotes: {}, prints: [["P0", "PA12", 25]], buys: [["A", "b0", 3.6], ["R2", "b0", 4.5], ["A", "b1", 1.4], ["B", "b1", 2.1], ["C", "b1", 4.8],
    ["R1", "b1", 3.9], ["R2", "b1", 2.2], ["A", "b2", 0.7], ["R1", "b2", 4.2], ["R2", "b2", 3.4]],
    shipping: { A: 2.1, B: 2, C: 3.6, R1: 8, R2: 8, JLC3DP: 3, Craftcloud: 13 }, shipsWith: { R1: "JLC3DP", R2: "JLC3DP" } };
  assert.deepEqual([...picked(twoAtA), run(twoAtA).lines.filter((x) => x.lineId.startsWith("b")).map((x) => x.supplier).join(" "), run(twoAtA).needsRider],
    [20.53, "JLC3DP", "A A A", undefined]);
  // Ways are compared on their totals with each line rounded to the cent, so the quote is the cheapest to within a cent
  // a line: n1 and n2 at R, riding with JLC3DP, $1.01 each, is $14.75 ($14.7598 before rounding), where at Z with P0 at
  // Craftcloud it is $14.76 ($14.7502).
  const subCent: Cat = { quotes: {}, prints: [["P0", "PA12", 25]], buys: [["Z", "n1", 1.0051], ["R", "n1", 1.0149], ["Z", "n2", 1.0051], ["R", "n2", 1.0149]],
    shipping: { Craftcloud: 0.24, JLC3DP: 3, Z: 5, R: 20 }, shipsWith: { R: "JLC3DP" } };
  const atZ = { ...subCent, buys: subCent.buys.filter(([s]) => s === "Z") };
  assert.deepEqual([...picked(subCent), run(subCent).lines.filter((x) => x.lineId.startsWith("n")).map((x) => x.supplier).join(" "), run(subCent).needsRider, picked(atZ)],
    [14.75, "JLC3DP", "R R", undefined, [14.76, "Craftcloud"]]);
  // P1 at Craftcloud rides with JLC3DP, and rides by itself: catalog.json has no figure for Craftcloud, so its own
  // shipping is rates.json's, not a known 0. The order needs no bought line riding (counted as $0, it named JLC3DP,
  // and the page kept R's c riding on a pick of Z's b, $1 more than `sprue pick`).
  const printRides: Cat = { quotes: {}, prints: [["P0", "PA12", 25], ["P1", "PETG", 30]], buys: [["R", "b", 1.5], ["Z", "b", 1], ["R", "c", 2], ["Z", "c", 1]],
    shipping: { JLC3DP: 3, R: 8, Z: 8 }, shipsWith: { Craftcloud: "JLC3DP", R: "JLC3DP" } };
  assert.deepEqual([...picked(printRides), run(printRides).lines.filter((x) => x.lineId === "b" || x.lineId === "c").map((x) => x.supplier).join(" "), "needsRider" in run(printRides)],
    [25.23, "JLC3DP", "Craftcloud", "R R", false]);
  // R2 rides with Q and R1 with JLC3DP: L0 at Q, L1 and P0 at JLC3DP and Z's p1 and p2, $34.73, the cheapest of every
  // way, P0 at JLC3DP whatever rides there. Before 2026-11-22 P0 went there only on JLC3DP's try, which bought R1's p1
  // to ride in its parcel, $35.23; Q's try, making the lines a try with no fab makes, was that try, priced with nothing
  // riding.
  const alike: Cat = { quotes: { L0: [["A", 10], ["Q", 10.5]], L1: [["A", 10], ["JLC3DP", 10.5]] }, prints: [["P0", "PA12", 25]],
    buys: [["R1", "p1", 1.5], ["Z", "p1", 1], ["R2", "p2", 1.5], ["Z", "p2", 1]],
    shipping: { A: 20, Q: 1, JLC3DP: 1, Craftcloud: 13, R1: 5, R2: 5, Z: 0 }, shipsWith: { R2: "Q", R1: "JLC3DP" } };
  assert.deepEqual([...picked(alike), run(alike).lines.find((x) => x.lineId === "p1")?.supplier, run(alike).needsRider], [34.73, "Q", "JLC3DP", "JLC3DP", "Z", undefined]);
  assert.equal(everyWay(alike), 34.73);
  // JLCCNC quotes L0, rides with JLC3DP and has no figure in catalog.json: as it sends a quoted part, that is no known
  // $0 of its own, so L0 rides there by itself and the order needs no bought line riding (read as a print service's
  // figure, $0, it said it did, and the page, with a pick of Y's b0, bought JLCMC's b1 to ride, $0.50 more than `sprue
  // pick`).
  const quotedRides: Cat = { quotes: { L0: [["JLCCNC", 10]] }, prints: [["P0", "PA12", 23]],
    buys: [["Y", "b0", 0.61], ["JLCMC", "b0", 1.61], ["Y", "b1", 0.5], ["JLCMC", "b1", 1]],
    shipping: { JLC3DP: 5.32, Craftcloud: 10.38, Y: 9.4, JLCMC: 8 }, shipsWith: { JLCCNC: "JLC3DP", JLCMC: "JLC3DP" } };
  assert.deepEqual([...picked(quotedRides), run(quotedRides).lines.find((x) => x.lineId === "L0")?.shipsWith, run(quotedRides).needsRider], [26.88, "JLCCNC", "JLC3DP", "JLC3DP", undefined]);
  // JLCCNC's L0 rides with B, and the case costs least at JLC3DP whatever rides there: Z's b and Y's c, $39.73, nothing
  // riding with JLC3DP and none needed. (Before 2026-11-22 the case went there only for R's c riding, $40.03, an order
  // that needed that line, a made line riding in another fab's parcel being none riding in JLC3DP's.)
  const elsewhere: Cat = { quotes: { L0: [["JLCCNC", 10], ["A", 9]], L1: [["B", 10]] }, prints: [["P0", "PA12", 25]],
    buys: [["Z", "b", 1], ["R", "b", 1.5], ["Y", "c", 1], ["R", "c", 1.3]],
    shipping: { JLCCNC: 20, A: 15, B: 5, JLC3DP: 3, Craftcloud: 13, Z: 0, Y: 0, R: 8 }, shipsWith: { JLCCNC: "B", R: "JLC3DP" } };
  const away = run(elsewhere);
  assert.deepEqual([...picked(elsewhere), ...["b", "c"].map((id) => away.lines.find((x) => x.lineId === id)?.supplier),
    away.lines.find((x) => x.lineId === "L0")?.shipsWith, away.needsRider], [39.73, "JLCCNC", "B", "JLC3DP", "Z", "Y", "B", undefined]);
  // L0 at A, $10 and $5 shipping, with R's b riding with JLC3DP, costs $28.73, as L0 at JLCCNC, $15 and riding there
  // itself, does: of two orders that cost the same, the quote keeps the one that moves fewer lines from the shop
  // cheapest for each before shipping (P0 alone, not P0 and L0).
  const fewer: Cat = { quotes: { L0: [["A", 10], ["JLCCNC", 15]] }, prints: [["P0", "PA12", 25]], buys: [["R", "b", 1], ["Z", "b", 1]],
    shipping: { A: 5, JLCCNC: 20, JLC3DP: 3, Craftcloud: 13, R: 20, Z: 20 }, shipsWith: { JLCCNC: "JLC3DP", R: "JLC3DP" } };
  const kept = run(fewer);
  assert.deepEqual([...picked(fewer), kept.lines.find((x) => x.lineId === "b")?.supplier, kept.needsRider], [28.73, "A", "JLC3DP", "R", undefined]);
  // The lid at JLC3DP ($9.73 and $12.67 shipping, against $7.50 and $1 at Craftcloud) with RJ's b riding there, and the
  // board at JLCPCB ($17, against $3.10 at OSH Park) with RP's b riding there, each cost $26.50 and move one line from
  // the shop cheapest for it: a board moves to a fab only where a line then rides there, so the second needs RP's b
  // riding, and the quote keeps the first, which holds whatever rides there, whichever catalog.json's shipsWith lists
  // first. (Before 2026-11-22 a print moved too only where a line then rode there: both needed one, and the quote kept
  // the first by shipsWith.)
  const pcb = { id: "pcb", name: "PCB", role: "pcb", process: "pcb", qtyPerUnit: 1, spec: { layers: 2, widthMm: 20, heightMm: 20, thicknessMm: 1.6, finish: "HASL" } } as unknown as BomLine;
  const twoFabs = (shipsWith: Record<string, string>) => {
    const q = quote({ slug: "lid", units: 1, lines: [print(["lid", "PA12", 25]), pcb, buy("b")] },
      { slug: "lid", unsourced: [], lines: [{ lineId: "b", offers: ["RJ", "RP", "Z"].map((s) => sells(s, "b", 1)) }] } as Sourcing,
      rates, { JLC3DP: 12.67, Craftcloud: 1, RJ: 20, RP: 20, Z: 20 }, () => 1, { shipsWith });
    return [q.batchUsd, ...["lid", "pcb", "b"].map((id) => q.lines.find((x) => x.lineId === id)?.supplier), q.needsRider];
  };
  assert.deepEqual(twoFabs({ RJ: "JLC3DP", RP: "JLCPCB" }), [26.5, "JLC3DP", "OSH Park", "RJ", undefined]);
  assert.deepEqual(twoFabs({ RP: "JLCPCB", RJ: "JLC3DP" }), [26.5, "JLC3DP", "OSH Park", "RJ", undefined]);
  // RG rides with JLCPCB and RF with JLC3DP, where the lid costs least whatever rides there: L0 at RG ($11 and $2
  // shipping) and Z's b1, $1 with no shipping, $29.83. Before 2026-11-22 the lid went there only with a line riding:
  // JLCPCB's try (the board there, L0 at RF) and JLC3DP's (the lid there, L0 at RG) weighed the bought lines' shops
  // alike, each $0, as each paid the other's rider's shipping, and each bought b1 from the shop riding in its own fab's
  // parcel, RF's on JLC3DP's try, $30.33 (keyed on how many shops ride, not which, JLC3DP's try had taken JLCPCB's mix,
  // RG's b1, with which nothing rode with JLC3DP: $36.83).
  const crossed = quote({ slug: "lid", units: 1, lines: [part("L0"), print(["lid", "PA12", 25]), pcb, buy("b1")] },
    { slug: "lid", unsourced: [], lines: [{ lineId: "b1", offers: [sells("Z", "b1", 1), sells("RF", "b1", 1.5), sells("RG", "b1", 1.5)] }] } as Sourcing,
    { ...rates, shopQuotes: { L0: [at("A", "L0", 10), at("RF", "L0", 20), at("RG", "L0", 11)] } },
    { JLC3DP: 3, Craftcloud: 13, A: 10, RF: 5, RG: 2, Z: 0 }, () => 1, { shipsWith: { RG: "JLCPCB", RF: "JLC3DP" } });
  assert.deepEqual([crossed.batchUsd, ...["L0", "lid", "pcb", "b1"].map((id) => crossed.lines.find((x) => x.lineId === id)?.supplier), crossed.needsRider],
    [29.83, "RG", "JLC3DP", "OSH Park", "Z", undefined]);
  // Random catalogs (seeded, so the same each run): two to eight shops, JLC3DP and Craftcloud among them now and then,
  // each part quoted by some of them; up to two printed parts; one to eight carriers, most of them shops that quote,
  // each carrying a screw shop, and half the screws sold too by a shop that rides with none, now and then cheaper and
  // with no shipping; and now and then a quoting shop riding with a print service or another quoting shop.
  // Seed 14's 40: the search before 2026-11-19 fails 8 of them, each way priced by it, its prints where it put them (7
  // dearer than the cheapest way, 1 cheaper by counting a print at a fab nothing rode with), every set of only seven
  // shops 2, each idle carrier alone and all at once 1, and no try of a print alone at a carrier 3. Against every way
  // of placing the prints too, the quote before 2026-11-22, which put a print at the service cheapest for it before
  // shipping but where a line then rode with a fab, is dearer on 2 of them.
  let seed = 14;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const cents = (x: number) => Math.round(x * 100) / 100;
  const POOL = ["JLC3DP", "Craftcloud", "A", "B", "C", "D", "E", "F"];
  for (let n = 0; n < 40; n++) {
    const pool = [...POOL].sort(() => rnd() - 0.5).slice(0, 2 + Math.floor(rnd() * 7));
    const quotes: Quotes = {};
    for (let i = 0, parts = 2 + Math.floor(rnd() * 3); i < parts; i++) {
      const by = pool.filter(() => rnd() < 0.55);
      quotes[`L${i}`] = (by.length ? by : [pool[i % pool.length]]).map((s) => [s, cents(5 + rnd() * 25)]);
    }
    const prints: Print[] = [];
    for (let i = 0, k = Math.floor(rnd() * 3); i < k; i++) prints.push([`P${i}`, rnd() < 0.7 ? "PA12" : "PETG", Math.round(5 + rnd() * 40)]);
    const quoting = [...new Set(Object.values(quotes).flat().map(([s]) => s))];
    const cands = [...new Set([...quoting, ...(rnd() < 0.3 ? ["JLC3DP", "Craftcloud"] : [])])].sort(() => rnd() - 0.5);
    const carriers = cands.slice(0, Math.min(cands.length, 1 + Math.floor(rnd() * 8)));
    const c: Cat = { quotes, prints, buys: [], shipping: {}, shipsWith: {} };
    carriers.forEach((f, k) => {
      c.shipsWith[`R${k}`] = f;
      c.buys.push([`R${k}`, `p${k}`, cents(rnd() * 5)]);
      if (rnd() < 0.5) c.buys.push([`Z${k}`, `p${k}`, cents(1 + rnd() * 5)]);
    });
    for (const s of POOL) c.shipping[s] = cents(rnd() * 25);
    for (const [s] of c.buys) c.shipping[s] = cents(5 + rnd() * 20);
    for (const x of c.buys) if (x[0].startsWith("Z") && rnd() < 0.3) [x[2], c.shipping[x[0]]] = [cents(rnd() * 2), 0];
    for (const q of quoting) if (rnd() < 0.25) {
      const to = ["JLC3DP", "Craftcloud", ...quoting].filter((f) => f !== q && c.shipsWith[f] !== q);
      c.shipsWith[q] = to[Math.floor(rnd() * to.length)];
    }
    const got = run(c).batchUsd, least = everyWay(c);
    assert.ok(Math.abs(got - least) < 1e-6, `catalog ${n}: the quote is $${got}, the least of every way $${least}`);
  }
  // A shop that quotes a part also sells the nut: the order that sends it the part pays its shipping already, so the
  // nut comes from it at $1 with the bracket, $113.50, where the bracket at Weerg and the nut there or at Bolt come to
  // $122 or $129. Weighing the shops' shipping again for the nut, the quote bought it at Bolt: $121.50.
  const maker: Cat = { quotes: { L0: [["Weerg", 100], ["JLCCNC", 100.5]] }, prints: [], buys: [["JLCCNC", "nut", 1], ["Bolt", "nut", 1], ["Weerg", "nut", 2]],
    shipping: { Weerg: 20, JLCCNC: 12, Bolt: 8 }, shipsWith: {} };
  assert.deepEqual(picked(maker), [113.5, "JLCCNC"]);
  assert.equal(run(maker).lines.find((x) => x.lineId === "nut")?.supplier, "JLCCNC");
  assert.equal(everyWay(maker), 113.5);
  // L0 at Y, its cheapest, and the case at JLC3DP, which sells b3 ($1, against Z's $5) and so is paid whatever: the
  // screws b1 and b2 cost least at Z ($12 with Z's shipping), and nothing rides with JLC3DP: $55.48, the cheapest of
  // every way. Before 2026-11-22 the case went to JLC3DP only where a line then rode there, so the quote bought JLCMC's
  // b1 to ride and X's b2 ($13 with X's shipping): $56.48; and before 2026-11-21, $59.25, the case at Craftcloud and the
  // screws at Z.
  const paidRider: Cat = { quotes: { L0: [["X", 10], ["Y", 9.5]], L1: [["Y", 10]] }, prints: [["P0", "PA12", 25]],
    buys: [["JLCMC", "b1", 5], ["Z", "b1", 1], ["X", "b2", 1], ["Z", "b2", 1], ["JLC3DP", "b3", 1], ["Z", "b3", 5]],
    shipping: { X: 7, Y: 5, Z: 10, JLCMC: 20, JLC3DP: 8.25 }, shipsWith: { JLCMC: "JLC3DP" } };
  assert.deepEqual(picked(paidRider), [55.48, "Y", "Y", "JLC3DP"]);
  assert.deepEqual(["b1", "b2", "b3"].map((id) => run(paidRider).lines.find((x) => x.lineId === id)?.supplier), ["Z", "Z", "JLC3DP"]);
  assert.equal(everyWay(paidRider), 55.48);
  // Random catalogs as above (seed 21), but the shops that quote, and the print services, now and then sell a screw
  // too, and Craftcloud now and then has no figure in catalog.json (its print rates' then counts): the quote is still
  // the least of every way, each way's screws bought as the quote buys them (the catalogs below check that too). The
  // quote before 2026-11-22 is dearer on 4 of them, by up to $19.26.
  seed = 21;
  for (let n = 0; n < 40; n++) {
    const pool = [...POOL].sort(() => rnd() - 0.5).slice(0, 2 + Math.floor(rnd() * 7));
    const quotes: Quotes = {};
    for (let i = 0, parts = 2 + Math.floor(rnd() * 3); i < parts; i++) {
      const by = pool.filter(() => rnd() < 0.55);
      quotes[`L${i}`] = (by.length ? by : [pool[i % pool.length]]).map((s) => [s, cents(5 + rnd() * 25)]);
    }
    const prints: Print[] = [];
    for (let i = 0, k = Math.floor(rnd() * 3); i < k; i++) prints.push([`P${i}`, rnd() < 0.7 ? "PA12" : "PETG", Math.round(5 + rnd() * 40)]);
    const quoting = [...new Set(Object.values(quotes).flat().map(([s]) => s))];
    const cands = [...new Set([...quoting, ...(rnd() < 0.3 ? ["JLC3DP", "Craftcloud"] : [])])].sort(() => rnd() - 0.5);
    const carriers = cands.slice(0, Math.min(cands.length, 1 + Math.floor(rnd() * 8)));
    const c: Cat = { quotes, prints, buys: [], shipping: {}, shipsWith: {} };
    carriers.forEach((f, k) => {
      c.shipsWith[`R${k}`] = f;
      c.buys.push([`R${k}`, `p${k}`, cents(rnd() * 5)]);
      if (rnd() < 0.5) c.buys.push([`Z${k}`, `p${k}`, cents(1 + rnd() * 5)]);
    });
    for (const s of POOL) c.shipping[s] = cents(rnd() * 25);
    for (const [s] of c.buys) c.shipping[s] = cents(5 + rnd() * 20);
    const makers = [...quoting, "JLC3DP", "Craftcloud"];
    carriers.forEach((_, k) => { if (rnd() < 0.6) c.buys.push([makers[Math.floor(rnd() * makers.length)], `p${k}`, cents(rnd() * 6)]); });
    if (rnd() < 0.3) c.shipping = Object.fromEntries(Object.entries(c.shipping).filter(([s]) => s !== "Craftcloud"));
    for (const q of quoting) if (rnd() < 0.25) {
      const to = ["JLC3DP", "Craftcloud", ...quoting].filter((f) => f !== q && c.shipsWith[f] !== q);
      c.shipsWith[q] = to[Math.floor(rnd() * to.length)];
    }
    const got = run(c).batchUsd, least = everyWay(c);
    assert.ok(Math.abs(got - least) < 1e-6, `catalog ${n} (seed 21): the quote is $${got}, the least of every way $${least}`);
  }
  // And against every way to give each part a shop that quoted it, each print a service that prints it and each screw
  // one of its sellers, each priced by the quote with only that one for each: smaller random catalogs (seed 31), a
  // print beside now and then, the shops that quote, JLCMC (riding with JLC3DP), a shop riding with a quoting shop and
  // the print services selling screws, shipping now and then $0, and Craftcloud now and then with no figure. Before
  // 2026-11-21 the quote was dearer on 22 of them, each way's print where the quote put it; before 2026-11-22, on 15 of
  // them against every way of placing the print too.
  const everyOffer = (c: Cat) => {
    const ids = Object.keys(c.quotes), screws = [...new Set(c.buys.map(([, id]) => id))], n = ids.length + c.prints.length;
    const go = (i: number, one: Quotes, prints: Print[], sold: Cat["buys"]): number => (i < ids.length
      ? Math.min(...c.quotes[ids[i]].map((x) => go(i + 1, { ...one, [ids[i]]: [x] }, prints, sold)))
      : i < n ? Math.min(...printers(c.prints[i - ids.length][1]).map((s) => go(i + 1, one, [...prints, [...c.prints[i - ids.length].slice(0, 3), s] as Print], sold)))
        : i - n < screws.length ? Math.min(...c.buys.filter(([, id]) => id === screws[i - n]).map((b) => go(i + 1, one, prints, [...sold, b])))
          : run({ ...c, prints, buys: sold }, one).batchUsd);
    return go(0, {}, [], []);
  };
  seed = 31;
  for (let n = 0; n < 80; n++) {
    const shops = ["X", "Y", "JLCCNC", "JLC3DP", "Craftcloud"].sort(() => rnd() - 0.5).slice(0, 2 + Math.floor(rnd() * 2));
    const quotes: Quotes = {};
    for (let i = 0, parts = 1 + Math.floor(rnd() * 2); i < parts; i++) {
      const by = shops.filter(() => rnd() < 0.6);
      quotes[`L${i}`] = (by.length ? by : [shops[i % shops.length]]).map((s) => [s, cents(5 + rnd() * 25)]);
    }
    const quoting = [...new Set(Object.values(quotes).flat().map(([s]) => s))];
    const prints: Print[] = rnd() < 0.7 ? [["P0", rnd() < 0.7 ? "PA12" : "PETG", Math.round(5 + rnd() * 40)]] : [];
    const sellers = [...quoting, "JLCMC", "R", "Z", "JLC3DP", "Craftcloud"];
    const c: Cat = { quotes, prints, buys: [], shipping: {}, shipsWith: { JLCMC: "JLC3DP", R: quoting[Math.floor(rnd() * quoting.length)] } };
    for (let i = 0, k = 1 + Math.floor(rnd() * 3); i < k; i++)
      for (const s of new Set([sellers[Math.floor(rnd() * sellers.length)], ...(rnd() < 0.6 ? ["Z"] : []), ...(rnd() < 0.4 ? ["JLCMC"] : []), ...(rnd() < 0.4 ? [quoting[Math.floor(rnd() * quoting.length)]] : [])]))
        c.buys.push([s, `b${i}`, cents(rnd() < 0.15 ? 0 : rnd() * 6)]);
    for (const s of ["X", "Y", "JLCCNC", "JLC3DP", "Craftcloud", "JLCMC", "R", "Z"]) c.shipping[s] = rnd() < 0.12 ? 0 : cents(rnd() * 25);
    if (!quoting.includes("Craftcloud") && rnd() < 0.3) c.shipping = Object.fromEntries(Object.entries(c.shipping).filter(([s]) => s !== "Craftcloud"));
    const got = run(c).batchUsd, least = everyOffer(c);
    assert.ok(Math.abs(got - least) < 1e-6, `catalog ${n} (seed 31): the quote is $${got}, the least of every way and every seller $${least}`);
  }
  // And with a board beside several prints (seed 41): every way also makes the board at each of its fabs in turn
  // (rates.pcb with only that one), and shops ride with JLCPCB, a print service or a quoting shop. Before 2026-11-22,
  // each print at the service cheapest for it before shipping unless a line then rode with another, the quote was
  // dearer on 20 of them, by up to $16.46; with the print services' sets giving no service a shop rides with a print
  // of its own, on one, by $1.37.
  const board = { id: "pcb", name: "PCB", role: "pcb", process: "pcb", qtyPerUnit: 1, spec: { layers: 2, widthMm: 50, heightMm: 40, thicknessMm: 1.6, finish: "HASL" } } as unknown as BomLine;
  const onBoard = (c: Cat, fab: string | undefined, quotes = c.quotes) => {
    const ids = [...new Set(c.buys.map(([, id]) => id))];
    return quote(bom(...Object.keys(quotes).map(part), ...c.prints.map(print), board, ...ids.map(buy)),
      { slug: "lid", unsourced: [], lines: ids.map((id) => ({ lineId: id, offers: c.buys.filter(([, i]) => i === id).map(([s, i, usd]) => sells(s, i, usd)) })) } as Sourcing,
      { ...rates, pcb: fab ? { [fab]: rates.pcb[fab] } : rates.pcb, shopQuotes: Object.fromEntries(Object.entries(quotes).map(([id, qs]) => [id, qs.map(([s, usd]) => at(s, id, usd))])) },
      c.shipping, () => 1, { shipsWith: c.shipsWith });
  };
  const everyBoard = (c: Cat) => {
    const ids = Object.keys(c.quotes), screws = [...new Set(c.buys.map(([, id]) => id))], n = ids.length + c.prints.length;
    const go = (i: number, one: Quotes, prints: Print[], sold: Cat["buys"]): number => (i < ids.length
      ? Math.min(...c.quotes[ids[i]].map((x) => go(i + 1, { ...one, [ids[i]]: [x] }, prints, sold)))
      : i < n ? Math.min(...printers(c.prints[i - ids.length][1]).map((s) => go(i + 1, one, [...prints, [...c.prints[i - ids.length].slice(0, 3), s] as Print], sold)))
        : i - n < screws.length ? Math.min(...c.buys.filter(([, id]) => id === screws[i - n]).map((b) => go(i + 1, one, prints, [...sold, b])))
          : Math.min(...Object.keys(rates.pcb).map((f) => onBoard({ ...c, prints, buys: sold }, f, one).batchUsd)));
    return go(0, {}, [], []);
  };
  seed = 41;
  for (let n = 0; n < 60; n++) {
    const quotes: Quotes = rnd() < 0.4 ? { L0: ["X", "JLC3DP", "Craftcloud"].filter(() => rnd() < 0.6).map((s): [string, number] => [s, cents(5 + rnd() * 20)]) } : {};
    if (quotes.L0 && !quotes.L0.length) quotes.L0 = [["X", cents(5 + rnd() * 20)]];
    const quoting = [...new Set(Object.values(quotes).flat().map(([s]) => s))];
    const prints: Print[] = Array.from({ length: 2 + Math.floor(rnd() * 2) }, (_, i) => [`P${i}`, rnd() < 0.8 ? "PA12" : "PETG", Math.round(5 + rnd() * 40)]);
    const fabs = ["JLCPCB", "JLC3DP", "Craftcloud", ...quoting];
    const c: Cat = { quotes, prints, buys: [], shipping: {}, shipsWith: { JLCMC: "JLCPCB" } };
    for (const r of ["R1", "R2"]) if (rnd() < 0.8) c.shipsWith[r] = fabs[Math.floor(rnd() * fabs.length)];
    for (let i = 0, k = 1 + Math.floor(rnd() * 3); i < k; i++)
      for (const s of new Set([["JLCMC", "R1", "R2", "Z", "JLC3DP"][Math.floor(rnd() * 5)], ...(rnd() < 0.6 ? ["Z"] : []), ...(rnd() < 0.4 ? [["R1", "R2"][Math.floor(rnd() * 2)]] : [])]))
        c.buys.push([s, `b${i}`, cents(rnd() < 0.1 ? 0 : rnd() * 5)]);
    for (const s of ["X", "JLC3DP", "Craftcloud", "JLCMC", "R1", "R2", "Z"]) c.shipping[s] = rnd() < 0.12 ? 0 : cents(rnd() * 20);
    if (!quoting.includes("JLC3DP") && rnd() < 0.3) c.shipping = Object.fromEntries(Object.entries(c.shipping).filter(([s]) => s !== "JLC3DP"));
    const got = onBoard(c, undefined).batchUsd, least = everyBoard(c);
    assert.ok(Math.abs(got - least) < 1e-6, `catalog ${n} (seed 41): the quote is $${got}, the least of every way, every board fab and every seller $${least}`);
  }
  // JLCCNC, quoting L0, rides with JLC3DP, as JLCMC does with JLCPCB and R with Craftcloud: the least of every way has
  // the board at JLCPCB, one print at JLC3DP and the other at Craftcloud, $59.23. A shop making a line rides as one
  // selling one does, and Craftcloud holding both prints in a set is no reason to give JLC3DP none (either way, both
  // prints went to JLC3DP and R paid its $10: $61.46).
  const making: Cat = { quotes: { L0: [["JLCCNC", 10]] }, prints: [["P0", "PA12", 25], ["P1", "PA12", 25]],
    buys: [["JLCMC", "nut", 1], ["Z", "nut", 0.5], ["R", "washer", 1]], shipping: { Craftcloud: 10, JLC3DP: 3, JLCCNC: 20, JLCMC: 8, Z: 9, R: 10 },
    shipsWith: { JLCMC: "JLCPCB", JLCCNC: "JLC3DP", R: "Craftcloud" } };
  const made = onBoard(making, undefined), by = (id: string) => made.lines.find((l) => l.lineId === id)?.supplier;
  assert.deepEqual([made.batchUsd, everyBoard(making), by("pcb"), new Set([by("P0"), by("P1")])], [59.23, 59.23, "JLCPCB", new Set(["JLC3DP", "Craftcloud"])]);
  // JLC3DP quotes L0 at $5 and Q1, which R1 rides with, at $6; R rides with JLC3DP and R2 with JLCPCB. The least of
  // every way has the board at JLCPCB, L0 at Q1 and the smaller print at JLC3DP: $112.92. A part priced from shops'
  // quotes at a print service on a try is no reason to give that service no print, as the quoted parts' sets may move
  // it away (it was so: $117.25, L0 at JLC3DP, both prints at Craftcloud and R1 paying its $10).
  const quotedThere: Cat = { quotes: { L0: [["JLC3DP", 5], ["Q1", 6]] }, prints: [["P0", "PA12", 30], ["P1", "PA12", 200]],
    buys: [["R", "b0", 1], ["R1", "b1", 1], ["R2", "b2", 1]], shipping: { JLC3DP: 3, Craftcloud: 10.25, Q1: 2, R: 10, R1: 10, R2: 20 },
    shipsWith: { R: "JLC3DP", R1: "Q1", R2: "JLCPCB" } };
  const there = onBoard(quotedThere, undefined), on = (id: string) => there.lines.find((l) => l.lineId === id)?.supplier;
  assert.deepEqual([there.batchUsd, everyBoard(quotedThere), on("pcb"), on("L0"), on("P0"), on("P1")], [112.92, 112.92, "JLCPCB", "Q1", "JLC3DP", "Craftcloud"]);
});

test("past eight quoting shops, each one and each two of a set's carriers still take a part", () => {
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const buy = (id: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
  const sells = (supplier: string, id: string) => ({ lineId: id, offers: [{ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd: 1 }], stock: 100, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" } as Offer] });
  // Nine quoting shops. The base order has L1 at E and L3 at B; the set of those two and A has three carriers for two
  // parts, so not every one of them can take one, but A and B can: L1 at A and L3 at B, three screws riding, $54.11.
  const F = ["F1", "F2", "F3", "F4", "F5", "F6"];
  const shopQuotes = { L1: [at("E", "L1", 6.34), at("A", "L1", 21.57), ...F.map((f) => at(f, "L1", 50))], L3: [at("B", "L3", 9.36), at("A", "L3", 13.22), at("E", "L3", 23.1)] };
  const q = quote(bom(part("L1"), part("L3"), ...["p0", "p1", "p2", "p4"].map(buy)), { slug: "lid", unsourced: [], lines: [sells("R0", "p0"), sells("R1", "p1"), sells("R2", "p2"), sells("R4", "p4")] } as Sourcing,
    { ...rates, shopQuotes }, { A: 0, B: 0, E: 17.24, ...Object.fromEntries(F.map((f) => [f, 5])), R0: 14.53, R1: 24.35, R2: 19.18, R4: 18.76 }, () => 1,
    { shipsWith: { R0: "A", R4: "A", R1: "B", R2: "E" } });
  assert.deepEqual([q.batchUsd, q.lines.find((x) => x.lineId === "L1")!.supplier, q.lines.find((x) => x.lineId === "L3")!.supplier], [54.11, "A", "B"]);
  // Past eight, a carrier's try still moves a quoted part there too: with L0 and L2 at JLC3DP beside the printed case,
  // R1's screw riding, and L3 at B, $92.39, the least of every set (the sets tried before the search past eight was
  // bounded left L3 at F: $102.39; with only the case and L2 at JLC3DP, $109.39).
  const nine = { L0: [at("JLC3DP", "L0", 22), at("A", "L0", 6)], L1: [at("C", "L1", 16)], L2: [at("JLC3DP", "L2", 13), at("Craftcloud", "L2", 9), at("D", "L2", 6)],
    L3: [at("B", "L3", 17), at("E", "L3", 14), at("F", "L3", 6), at("G", "L3", 16)] };
  const kase = { id: "P0", name: "P0", role: "case", process: "print", qtyPerUnit: 1, spec: { material: "PA12", volumeCm3: 19 }, file: "fab/P0.stl" } as BomLine;
  const r = quote(bom(...Object.keys(nine).map(part), kase, buy("p1")), { slug: "lid", unsourced: [], lines: [sells("R1", "p1")] } as Sourcing, { ...rates, shopQuotes: nine },
    { JLC3DP: 4, Craftcloud: 24, A: 23, B: 2, C: 10, D: 25, E: 11, F: 23, G: 7, R1: 9 }, () => 1, { shipsWith: { R1: "JLC3DP" } });
  assert.deepEqual([r.batchUsd, ...["L0", "L1", "L2", "L3", "P0"].map((id) => r.lines.find((x) => x.lineId === id)!.supplier)], [92.39, "JLC3DP", "C", "JLC3DP", "B", "JLC3DP"]);
  assert.equal(everyTry(() => quote(bom(...Object.keys(nine).map(part), kase, buy("p1")), { slug: "lid", unsourced: [], lines: [sells("R1", "p1")] } as Sourcing,
    { ...rates, shopQuotes: nine }, { JLC3DP: 4, Craftcloud: 24, A: 23, B: 2, C: 10, D: 25, E: 11, F: 23, G: 7, R1: 9 }, () => 1, { shipsWith: { R1: "JLC3DP" } })).batchUsd, 92.39);
  // Ten quoting shops: only JLC3DP alone taking a part, L1, beside the case moved there gives the cheapest, R0's screw
  // riding, $38.39; with L1 at B, $55.39.
  const ten = { L1: [at("B", "L1", 10), at("JLC3DP", "L1", 11), ...[...F, "F7"].map((f) => at(f, "L1", 50))], L3: [at("D", "L3", 10), at("JLC3DP", "L3", 30)] };
  const t = quote(bom(part("L1"), part("L3"), kase, buy("p0"), buy("p1")), { slug: "lid", unsourced: [], lines: [sells("R0", "p0"), sells("R1", "p1")] } as Sourcing,
    { ...rates, shopQuotes: ten }, { JLC3DP: 4, Craftcloud: 24, B: 20, D: 2, F7: 5, ...Object.fromEntries(F.map((f) => [f, 5])), R0: 9, R1: 2 }, () => 1,
    { shipsWith: { R0: "JLC3DP", R1: "B" } });
  assert.deepEqual([t.batchUsd, ...["L1", "L3", "P0"].map((id) => t.lines.find((x) => x.lineId === id)!.supplier)], [38.39, "JLC3DP", "D", "JLC3DP"]);
  // Of ways that cost the same, the one whose other parts' shops ship least: in the set of CC, X and Y, X takes L3 and
  // leaves L4 where it is, which frees CC ($30), rather than keeping L4 and leaving L3 at CC ($49).
  const tied = { L1: [at("CC", "L1", 8), at("Y", "L1", 8)], L3: [at("CC", "L3", 8), at("X", "L3", 8)], L4: [at("X", "L4", 10), ...F.map((f) => at(f, "L4", 50))] };
  const u = quote(bom(part("L1"), part("L3"), part("L4"), buy("px"), buy("py")), { slug: "lid", unsourced: [], lines: [sells("RX", "px"), sells("RY", "py")] } as Sourcing,
    { ...rates, shopQuotes: tied }, { CC: 19, X: 1, Y: 1, RX: 15, RY: 15, ...Object.fromEntries(F.map((f) => [f, 5])) }, () => 1, { shipsWith: { RX: "X", RY: "Y" } });
  assert.deepEqual([u.batchUsd, ...["L1", "L3", "L4"].map((id) => u.lines.find((x) => x.lineId === id)!.supplier)], [30, "Y", "X", "X"]);
  // So too where the carriers and the other shops the parts use come to nine (up to twelve): in the set of all nine
  // shops, S1 takes L3 and S12 takes L6, which frees S0 ($77), rather than S12 taking L4 and L6 staying at S1, a part
  // fewer moved for the same extra but S0's $20 still paid ($97).
  const freed = { L0: [at("S6", "L0", 14)], L1: [at("S8", "L1", 7)], L2: [at("S11", "L2", 9)], L3: [at("S0", "L3", 5), at("S1", "L3", 7)],
    L4: [at("S12", "L4", 12), at("S9", "L4", 8)], L5: [at("S7", "L5", 11)], L6: [at("S12", "L6", 8), at("S1", "L6", 6)], L7: [at("S10", "L7", 8)] };
  const priced = (supplier: string, id: string, unitUsd: number) => {
    const line = sells(supplier, id);
    return { ...line, offers: [{ ...line.offers[0], priceBreaks: [{ qty: 1, unitUsd }] }] };
  };
  const v = quote(bom(...Object.keys(freed).map(part), buy("p0"), buy("p4")), { slug: "lid", unsourced: [], lines: [priced("R0", "p0", 3), priced("R4", "p4", 2)] } as Sourcing,
    { ...rates, shopQuotes: freed }, { S0: 20, S1: 0, S6: 0, S7: 0, S8: 0, S9: 0, S10: 0, S11: 0, S12: 0, R0: 20, R4: 0 }, () => 1, { shipsWith: { R0: "S12", R4: "S1" } });
  assert.deepEqual([v.batchUsd, ...["L3", "L4", "L6"].map((id) => v.lines.find((x) => x.lineId === id)!.supplier)], [77, "S1", "S9", "S12"]);
  // A shop that rides in a parcel the order sends whatever the way frees nothing: P rides with Craftcloud, which prints
  // the PETG case, so in the set of the base's shops and JLC3DP, JLC3DP takes LQ, which frees Q's $10 ($64.25), rather
  // than LP for the same extra, which frees only P's own $20, paid by no one ($74.25).
  const rider = { LQ: [at("Q", "LQ", 10), at("JLC3DP", "LQ", 15)], LP: [at("P", "LP", 10), at("JLC3DP", "LP", 15)],
    L3: [at("G", "L3", 5), ...F.slice(0, 5).map((f) => at(f, "L3", 40))] };
  const pa12 = { ...kase, id: "caseA", spec: { material: "PA12", volumeCm3: 40 }, file: "fab/caseA.stl" } as BomLine;
  const petg = { ...kase, id: "caseB", spec: { material: "PETG", volumeCm3: 20 }, file: "fab/caseB.stl" } as BomLine;
  const w = quote(bom(...Object.keys(rider).map(part), pa12, petg, buy("s")), { slug: "lid", unsourced: [], lines: [sells("RC", "s")] } as Sourcing,
    { ...rates, shopQuotes: rider }, { Q: 10, P: 20, JLC3DP: 5, G: 0, ...Object.fromEntries(F.slice(0, 5).map((f) => [f, 5])), RC: 15 }, () => 1,
    { shipsWith: { RC: "JLC3DP", P: "Craftcloud" } });
  assert.deepEqual([w.batchUsd, ...["LQ", "LP"].map((id) => w.lines.find((x) => x.lineId === id)!.supplier)], [64.25, "JLC3DP", "P"]);
  // So too a shop riding with one of the carriers given a part: B rides with G, so in the set of the base's shops, H
  // and G, G taking L0 and H taking L1, which frees C ($62), beats G taking L2 for the same extra, which frees only B's
  // own $20, paid by no one ($67).
  const withG = { L0: [at("G", "L0", 20), at("H", "L0", 10)], L1: [at("C", "L1", 15), at("H", "L1", 20)],
    L2: [at("D", "L2", 10), at("B", "L2", 5), at("JLC3DP", "L2", 10), at("G", "L2", 20), at("J", "L2", 5)], L3: [at("F", "L3", 10), at("E", "L3", 15)] };
  const y = quote(bom(...Object.keys(withG).map(part), buy("p0"), buy("p2"), buy("p4")),
    { slug: "lid", unsourced: [], lines: [priced("R0", "p0", 1), priced("R2", "p2", 1), priced("R4", "p4", 5)] } as Sourcing, { ...rates, shopQuotes: withG },
    { B: 20, C: 5, D: 0, E: 0, F: 0, G: 0, H: 0, J: 0, JLC3DP: 0, R0: 20, R2: 0, R4: 20 }, () => 1, { shipsWith: { R0: "H", R2: "C", R4: "G", B: "G" } });
  assert.deepEqual([y.batchUsd, ...["L0", "L1", "L2"].map((id) => y.lines.find((x) => x.lineId === id)!.supplier)], [62, "G", "H", "B"]);
  // Yet where the print moves to JLC3DP, which R2 rides with, G no longer rides in Craftcloud's parcel: so on that try
  // the way giving D L2 as well frees G's $20 ($49.78), where the way for the base order's lines leaves L2 at G for
  // nothing, and any order with L2 at G costs $69.78 or more on that try.
  const onTry = { L0: [at("E", "L0", 10), at("B", "L0", 10)], L1: [at("D", "L1", 5), at("J", "L1", 20)],
    L2: [at("G", "L2", 10), at("JLC3DP", "L2", 25), at("D", "L2", 10), at("C", "L2", 15), at("F", "L2", 10), at("I", "L2", 15)] };
  const pa12b = { ...kase, id: "P1", spec: { material: "PA12", volumeCm3: 38 }, file: "fab/P1.stl" } as BomLine;
  const z = quote(bom(...Object.keys(onTry).map(part), pa12b, buy("p0"), buy("p2")),
    { slug: "lid", unsourced: [], lines: [priced("R0", "p0", 1), priced("R2", "p2", 5)] } as Sourcing, { ...rates, shopQuotes: onTry },
    { B: 0, C: 0, D: 0, E: 15, F: 0, G: 20, I: 0, J: 0, JLC3DP: 4, Craftcloud: 24, R0: 0, R2: 10 }, () => 1, { shipsWith: { R0: "D", R2: "JLC3DP", G: "Craftcloud" } });
  assert.deepEqual([z.batchUsd, ...["L2", "P1"].map((id) => z.lines.find((x) => x.lineId === id)!.supplier)], [49.78, "D", "JLC3DP"]);
  // A board fab is no parcel paid whatever the way, its shipping being in the board's price: in the set of A and
  // JLCPCB, A takes L0 as well as L1 for the same, which frees JLCPCB's $8 ($50), rather than L0 staying there ($58).
  const pcb = { id: "pcb", name: "pcb", role: "pcb", process: "pcb", qtyPerUnit: 1, spec: { widthMm: 82, heightMm: 40, layers: 2 } } as BomLine;
  const onBoard = { L0: [at("I", "L0", 10), at("JLCPCB", "L0", 15), at("A", "L0", 15), ...F.map((f) => at(f, "L0", 50))], L1: [at("A", "L1", 5)] };
  const k = quote(bom(part("L0"), part("L1"), pcb, buy("scr")), { slug: "lid", unsourced: [], lines: [sells("R", "scr")] } as Sourcing, { ...rates, shopQuotes: onBoard },
    { I: 20, JLCPCB: 8, A: 12, R: 10, ...Object.fromEntries(F.map((f) => [f, 5])) }, () => 1, { shipsWith: { R: "A" } });
  assert.deepEqual([k.batchUsd, ...["L0", "L1", "pcb"].map((id) => k.lines.find((x) => x.lineId === id)!.supplier)], [50, "A", "A", "JLCPCB"]);
  // Yet a shop riding with a board fab rides whatever the way: with P riding with JLCPCB, which makes the board, JLC3DP
  // takes LQ, which frees Q's $10 ($68.56), rather than LP for the same extra, which frees only P's own $20, paid by no
  // one ($78.56).
  const u2 = quote(bom(...Object.keys(rider).map(part), pa12, pcb, buy("s")), { slug: "lid", unsourced: [], lines: [sells("RC", "s")] } as Sourcing,
    { ...rates, shopQuotes: rider }, { Q: 10, P: 20, JLC3DP: 5, JLCPCB: 8, G: 0, ...Object.fromEntries(F.slice(0, 5).map((f) => [f, 5])), RC: 15 }, () => 1,
    { shipsWith: { RC: "JLC3DP", P: "JLCPCB" } });
  assert.deepEqual([u2.batchUsd, ...["LQ", "LP"].map((id) => u2.lines.find((x) => x.lineId === id)!.supplier)], [68.56, "JLC3DP", "P"]);
  // A set's ways are tie-broken for each try's own lines. The print costs least at JLC3DP ($6.22 with no shipping,
  // against $6 and $15 at Craftcloud) whatever rides there, so H taking L0 with B keeping L2 (B riding with JLC3DP),
  // $15 and $10, and J taking L0 with H taking L2, $9 and $16, cost the same, $46.22, and the quote keeps the first it
  // finds, H taking L2. Before 2026-11-22 the print went to JLC3DP only on a try that counted where a line rode there,
  // which kept B's L2 there: by the base order's lines H took L2, which left nothing riding with JLC3DP on that try,
  // and the cheapest order without the other way was $56.22.
  const keepB = { L0: [at("H", "L0", 15), at("J", "L0", 9)], L1: [at("O", "L1", 16), at("C", "L1", 11)],
    L2: [at("H", "L2", 16), at("B", "L2", 10), at("JLC3DP", "L2", 13), at("G", "L2", 11), at("F", "L2", 15), at("I", "L2", 11)] };
  const pa16 = { ...kase, spec: { material: "PA12", volumeCm3: 16 } } as BomLine;
  const keepIt = (more: BomLine[], sold: ReturnType<typeof priced>[], ship: Record<string, number | undefined>, rides: Record<string, string>) => {
    const r = quote(bom(...Object.keys(keepB).map(part), pa16, buy("p0"), buy("p1"), ...more),
      { slug: "lid", unsourced: [], lines: [priced("R0", "p0", 1), priced("R1", "p1", 3), ...sold] } as Sourcing, { ...rates, shopQuotes: keepB },
      { R0: 16, B: 2, Craftcloud: 15, H: 0, J: 0, O: 0, C: 0, G: 0, F: 0, I: 0, JLC3DP: 0, R1: 0, ...ship } as Record<string, number>, () => 1,
      { shipsWith: { R0: "H", R1: "J", B: "JLC3DP", ...rides } });
    return [r.batchUsd, ...["L0", "L1", "L2", "P0"].map((id) => r.lines.find((x) => x.lineId === id)!.supplier)];
  };
  assert.deepEqual(keepIt([], [], {}, {}), [46.22, "J", "C", "H", "JLC3DP"]);
  // And so whatever else rides with JLC3DP: S, alone selling "s", for $0 of its own shipping ($47.22), H, given a part
  // ($46.22), JLCPCB, which makes the board and has no shipping figure ($63.22), or J, for $0 ($46.22), so too where B
  // has no shipping figure. (Before 2026-11-22, where only such a shop rode there, B still kept L2: riding saves a shop
  // whose own shipping is 0 none, and a board's shipping is in its price.)
  assert.deepEqual(keepIt([buy("s")], [priced("S", "s", 1)], { S: 0 }, { S: "JLC3DP" }), [47.22, "J", "C", "H", "JLC3DP"]);
  assert.deepEqual(keepIt([], [], {}, { H: "JLC3DP" }), [46.22, "J", "C", "H", "JLC3DP"]);
  assert.deepEqual(keepIt([pcb], [], {}, { JLCPCB: "JLC3DP" }), [63.22, "J", "C", "H", "JLC3DP"]);
  assert.deepEqual(keepIt([], [], {}, { J: "JLC3DP" }), [46.22, "J", "C", "H", "JLC3DP"]);
  assert.deepEqual(keepIt([], [], { B: undefined }, { J: "JLC3DP" }), [46.22, "J", "C", "H", "JLC3DP"]);
  // So too where the try moves the print away from the service that holds it in the base order: on the try with the
  // print at JLC3DP, Craftcloud no longer prints, so JLC3DP taking L0 from it frees its $19 ($65.34, L5 at T, the least
  // of every set; before the search past eight was bounded, L5 stayed at JLC3DP: $67.34), where, Craftcloud paid
  // whatever the way as in the base order, JLC3DP keeps only L5 and the cheapest order found is $72.34.
  const freeCC = { L0: [at("Craftcloud", "L0", 10), at("JLC3DP", "L0", 10)], L3: [at("JLC3DP", "L3", 14), at("I", "L3", 9)],
    L4: [at("N", "L4", 12), at("K", "L4", 12), at("F", "L4", 12)], L5: [at("H", "L5", 12), at("T", "L5", 10), at("M", "L5", 8), at("JLC3DP", "L5", 12)], L6: [at("I", "L6", 14)] };
  const pa24 = { ...kase, spec: { material: "PA12", volumeCm3: 24 } } as BomLine;
  const fc = quote(bom(...Object.keys(freeCC).map(part), pa24, buy("p0")), { slug: "lid", unsourced: [], lines: [priced("R0", "p0", 1)] } as Sourcing,
    { ...rates, shopQuotes: freeCC }, { Craftcloud: 19, M: 14, R0: 1, JLC3DP: 0, I: 0, N: 0, K: 0, F: 0, H: 0, T: 0 }, () => 1, { shipsWith: { R0: "JLC3DP" } });
  assert.deepEqual([fc.batchUsd, ...["L0", "L3", "L5", "P0"].map((id) => fc.lines.find((x) => x.lineId === id)!.supplier)], [65.34, "JLC3DP", "I", "T", "JLC3DP"]);
  assert.equal(everyTry(() => quote(bom(...Object.keys(freeCC).map(part), pa24, buy("p0")), { slug: "lid", unsourced: [], lines: [priced("R0", "p0", 1)] } as Sourcing,
    { ...rates, shopQuotes: freeCC }, { Craftcloud: 19, M: 14, R0: 1, JLC3DP: 0, I: 0, N: 0, K: 0, F: 0, H: 0, T: 0 }, () => 1, { shipsWith: { R0: "JLC3DP" } })).batchUsd, 65.34);
  // A shop paid whatever the way on a try frees nothing there: Craftcloud prints the case, so in the set of the base's
  // shops and X, X takes Lb, which frees M's $14 ($52), rather than La from Craftcloud for the same extra, which frees
  // nothing ($66). (JLC3DP's shipping is $30, so the case stays at Craftcloud: at $5, the case there and both parts at
  // X come to $39.22, which the search past eight finds now that it is bounded.)
  const paid = { La: [at("Craftcloud", "La", 10), at("X", "La", 11)], Lb: [at("M", "Lb", 10), at("X", "Lb", 11)],
    L2: [at("G", "L2", 5), at("X", "L2", 50), ...F.slice(0, 5).map((f) => at(f, "L2", 50))] };
  const pd = quote(bom(...Object.keys(paid).map(part), pa16, buy("p0")), { slug: "lid", unsourced: [], lines: [priced("R", "p0", 1)] } as Sourcing,
    { ...rates, shopQuotes: paid }, { Craftcloud: 19, M: 14, X: 0, G: 0, R: 5, JLC3DP: 30, ...Object.fromEntries(F.slice(0, 5).map((f) => [f, 5])) }, () => 1, { shipsWith: { R: "X" } });
  assert.deepEqual([pd.batchUsd, ...["La", "Lb", "L2"].map((id) => pd.lines.find((x) => x.lineId === id)!.supplier)], [52, "Craftcloud", "X", "G"]);
  // So too where it is paid whatever the way on some tries only: with R2 riding with JLC3DP, a try moves the case
  // there, yet on the base order's try X still takes Lb ($56), not La ($70).
  const pd2 = quote(bom(...Object.keys(paid).map(part), pa16, buy("p0"), buy("q2")),
    { slug: "lid", unsourced: [], lines: [priced("R", "p0", 1), priced("R2", "q2", 1)] } as Sourcing, { ...rates, shopQuotes: paid },
    { Craftcloud: 19, M: 14, X: 0, G: 0, R: 5, R2: 3, JLC3DP: 25, ...Object.fromEntries(F.slice(0, 5).map((f) => [f, 5])) }, () => 1, { shipsWith: { R: "X", R2: "JLC3DP" } });
  assert.deepEqual([pd2.batchUsd, ...["La", "Lb", "L2"].map((id) => pd2.lines.find((x) => x.lineId === id)!.supplier)], [56, "Craftcloud", "X", "G"]);
  // And a shop riding with a carrier given a part rides: C rides with B and B with I, so in the set of the base's shops
  // and I, I takes L2 from J and B keeps L3, which leaves C riding with B ($35), rather than I taking L3 and B L1 from
  // C for the same extra, which frees C's $25 that it never pays but leaves J's $15 ($50; the base order is $40).
  const chain = { L1: [at("B", "L1", 20), at("A", "L1", 15), at("C", "L1", 10), at("E", "L1", 30)], L2: [at("I", "L2", 15), at("J", "L2", 5)],
    L3: [at("D", "L3", 15), at("B", "L3", 10), at("G", "L3", 20), at("Craftcloud", "L3", 30), at("I", "L3", 10)] };
  const ch = quote(bom(...Object.keys(chain).map(part)), { slug: "lid", unsourced: [], lines: [] } as unknown as Sourcing, { ...rates, shopQuotes: chain },
    { A: 0, B: 0, C: 25, D: 0, E: 0, G: 0, I: 0, J: 15, Craftcloud: 0 }, () => 1, { shipsWith: { C: "B", B: "I" } });
  assert.deepEqual([ch.batchUsd, ...["L1", "L2", "L3"].map((id) => ch.lines.find((x) => x.lineId === id)!.supplier)], [35, "C", "I", "B"]);
  // A shop alone selling a bought line ships it whatever the way, so it frees nothing: Y alone sells "by", so in the
  // set of the base's shops and JLC3DP, JLC3DP takes L1, which frees X's $5 ($47), rather than L2 for the same extra,
  // which frees none of Y's $8 ($52).
  const sole = { L1: [at("X", "L1", 10), at("JLC3DP", "L1", 13)], L2: [at("Y", "L2", 10), at("JLC3DP", "L2", 13)],
    L3: [at("Z", "L3", 5), ...F.slice(0, 5).map((f) => at(f, "L3", 50))] };
  const pa30 = { ...kase, spec: { material: "PA12", volumeCm3: 30 } } as BomLine;
  const so = quote(bom(...Object.keys(sole).map(part), pa30, buy("scr"), buy("by")), { slug: "lid", unsourced: [], lines: [priced("RJ", "scr", 1), priced("Y", "by", 1)] } as Sourcing,
    { ...rates, shopQuotes: sole }, { X: 5, Y: 8, Z: 0, JLC3DP: 0, Craftcloud: 0, RJ: 20, ...Object.fromEntries(F.slice(0, 5).map((f) => [f, 5])) }, () => 1,
    { shipsWith: { RJ: "JLC3DP" } });
  assert.deepEqual([so.batchUsd, ...["L1", "L2", "L3"].map((id) => so.lines.find((x) => x.lineId === id)!.supplier)], [47, "JLC3DP", "Y", "Z"]);
  // So too where another shop's offer for the line has no price, as choose() leaves it out.
  const byTwo = { lineId: "by", offers: [...priced("Y", "by", 1).offers, ...priced("W", "by", NaN).offers] };
  const so2 = quote(bom(...Object.keys(sole).map(part), pa30, buy("scr"), buy("by")), { slug: "lid", unsourced: [], lines: [priced("RJ", "scr", 1), byTwo] } as Sourcing,
    { ...rates, shopQuotes: sole }, { X: 5, Y: 8, W: 0, Z: 0, JLC3DP: 0, Craftcloud: 0, RJ: 20, ...Object.fromEntries(F.slice(0, 5).map((f) => [f, 5])) }, () => 1,
    { shipsWith: { RJ: "JLC3DP" } });
  assert.deepEqual([so2.batchUsd, ...["L1", "L2", "L3"].map((id) => so2.lines.find((x) => x.lineId === id)!.supplier)], [47, "JLC3DP", "Y", "Z"]);
  // And a shop paid whatever the way on every try is left out of the shops the search keeps track of, up to twelve:
  // with thirteen quoting shops and Craftcloud printing the case, X takes Lb, which frees M's $14 ($139), rather than
  // La from Craftcloud, which frees nothing ($153 where Craftcloud is counted among them, making them thirteen, so
  // that no tie turns on shipping).
  const G = Array.from({ length: 9 }, (_, k) => `G${k + 1}`);
  const many = { Lb: [at("M", "Lb", 10), at("X", "Lb", 11)], La: [at("Craftcloud", "La", 10), at("X", "La", 11)], Ld: [at("Y", "Ld", 10), at("X", "Ld", 10.5)],
    ...Object.fromEntries(G.map((g, k) => [`L${k + 1}`, [at(g, `L${k + 1}`, 10)]])) };
  const petg20 = { ...kase, spec: { material: "PETG", volumeCm3: 20 } } as BomLine;
  const mn = quote(bom(...Object.keys(many).map(part), petg20, buy("p0"), buy("p1")),
    { slug: "lid", unsourced: [], lines: [priced("RX", "p0", 1), priced("RY", "p1", 1)] } as Sourcing, { ...rates, shopQuotes: many },
    { M: 14, Craftcloud: 10, X: 0, Y: 0, RX: 20, RY: 20, ...Object.fromEntries(G.map((g) => [g, 0])) }, () => 1, { shipsWith: { RX: "X", RY: "Y" } });
  assert.deepEqual([mn.batchUsd, ...["Lb", "La", "Ld"].map((id) => mn.lines.find((x) => x.lineId === id)!.supplier)], [139, "X", "Craftcloud", "Y"]);
});

test("past eight quoting shops, a set with many carriers still takes a moment", () => {
  // Twenty-two shops each quoting 24 parts, each the cheapest for some, each carried by the next: with all twenty-one
  // carriers of the set of every shop given a part at once, the search works through every set of them, about twenty
  // seconds and half a gigabyte, twice that with each shop more. Past eight it gives every carrier of a set a part at
  // once in one way, the least in all (assign()), and prices only the sets that could cost no more: about a tenth of a
  // second.
  const shops = Array.from({ length: 22 }, (_, k) => `S${k}`), parts = Array.from({ length: 24 }, (_, i) => `L${i}`);
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const shopQuotes = Object.fromEntries(parts.map((id, i) => [id, shops.map((s, k) => at(s, id, k === i % 22 ? 5 : 10 + ((7 * i + 3 * k) % 21)))]));
  const scr = { id: "scr", name: "scr", role: "scr", process: "buy", qtyPerUnit: 1, spec: {}, mpn: "M-scr" } as unknown as BomLine;
  const z = { supplier: "Z", sku: "Z-scr", mpn: "M-scr", url: "https://example.com/s", priceBreaks: [{ qty: 1, unitUsd: 1 }], stock: 100, leadDays: 3,
    source: "snapshot", capturedAt: "2026-11-16" } as Offer;
  const t = Date.now();
  const q = quote(bom(...parts.map((id) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine), scr),
    { slug: "lid", unsourced: [], lines: [{ lineId: "scr", offers: [z] }] } as Sourcing, { ...rates, shopQuotes },
    Object.fromEntries([...shops.map((s) => [s, 8]), ["Z", 4]]), () => 1, { shipsWith: Object.fromEntries(shops.slice(0, -1).map((s, k) => [s, shops[k + 1]])) });
  assert.equal(q.batchUsd, 133);
  assert.ok(Date.now() - t < 2_000, `${Date.now() - t} ms`);
});

/** The least whole number at which `cut` is false (found by halving), where it is false from there on. */
const leastUncut = (cut: (x: number) => boolean) => {
  if (!cut(0)) return 0;
  let lo = 0, hi = 1;
  for (; cut(hi); hi *= 2) lo = hi;
  while (hi - lo > 1) {
    const m = Math.floor((lo + hi) / 2);
    if (cut(m)) lo = m;
    else hi = m;
  }
  return hi;
};

/** `f` run with the quote pricing every try, the floors set aside. */
const everyTry = <T,>(f: () => T): T => {
  quoteSearch.floors = false;
  try { return f(); } finally { quoteSearch.floors = true; }
};

/** `f` run with the search past eight quoting shops stopping its quicker turn of the shops after `n` sets (0: at once). */
const quickFor = <T,>(n: number, f: () => T): T => {
  quoteSearch.quick = n;
  try { return f(); } finally { quoteSearch.quick = Infinity; }
};

test("past eight quoting shops, every carrier of a set takes a part at once", () => {
  // Nine carriers each quote nine parts at $12, each carrying a shop that alone sells a screw ($1, and $10 of its own
  // shipping), and B quotes each at $10. A carrier taking a part costs $3 more with its own shipping and saves its
  // rider's $10, and with all nine taking one B has none left to ship: each part at a carrier of its own, $126. The
  // sets tried before the search past eight was bounded gave a set's carriers parts one and two at a time: $187. With
  // thirteen carriers and parts, too many to keep track of each set of the shops given a part, they are matched to
  // the parts (matchTo()): $182, where before it was $271.
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const buy = (id: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const offer = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 100, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  const carried = (n: number, unpriced = false) => {
    const C = Array.from({ length: n }, (_, k) => `C${k}`), parts = C.map((_, i) => `L${i}`);
    const go = () => quote(bom(...parts.map(part), ...C.map((_, k) => buy(`b${k}`))),
      { slug: "lid", unsourced: [], lines: C.map((_, k) => ({ lineId: `b${k}`, offers: [offer(`R${k}`, `b${k}`, 1), ...(unpriced ? [offer("W", `b${k}`, NaN)] : [])] })) } as Sourcing,
      { ...rates, shopQuotes: Object.fromEntries(parts.map((id) => [id, [at("B", id, 10), ...C.map((c) => at(c, id, 12))]])) },
      { B: 5, ...Object.fromEntries(C.flatMap((c, k) => [[c, 1], [`R${k}`, 10]])) }, () => 1, { shipsWith: Object.fromEntries(C.map((c, k) => [`R${k}`, c])) });
    const q = go();
    return { go, got: [q.batchUsd, new Set(parts.map((id) => q.lines.find((l) => l.lineId === id)!.supplier)).size] };
  };
  const nine = carried(9);
  assert.deepEqual(nine.got, [126, 9]);
  assert.equal(everyTry(nine.go).batchUsd, 126);
  assert.deepEqual(carried(13).got, [182, 13]);
  // So too where another shop's offer for each screw has no price, as choose() leaves it out.
  assert.deepEqual(carried(9, true).got, [126, 9]);
  // The search visits one set, all the carriers, and counts it as one and one more for each setSearch.steps steps of
  // laying and pricing its ways. With nine carriers moveTo() takes 23,040 steps: each part's step goes through every
  // set of the carriers given a part so far, as each quotes every part (the sets of up to eight of the nine, 2,304 in
  // all, as each set of k carriers is gone through in 9 - k of the steps), each with no carrier given the part or one
  // of the nine. With thirteen, too many to keep track of, matchTo() matches them to the 13 parts: 13 x 13 x 14 steps,
  // as assign() takes them. choose() weighs every set of the shops selling the screws for each screw and once more, a
  // third of a step each: 10 x 2^9 / 3 and 14 x 2^13 / 3, rounded up. Past twenty such shops, with twenty-one carriers,
  // it weighs all of them and then each set without one of them, which none beats, as each alone sells its screw: 22
  // sets, each counting its shops (21, then 20 each) and four for each offer of the screws, one a screw. And
  // setSearch.tried steps for each line for each try laid (37 of 18 lines, 53 of 26 and 85 of 42) and setSearch.priced
  // for each line of the one try priced. With 24 parts or fewer the least limit at which the search is not cut is its
  // bounds: a visit's count is known only once it is done, so the limit is checked before a set is visited, and the one
  // set comes after the last bound.
  const was = { ...setSearch };
  try {
    const counted = [9, 13, 21].map((n) => {
      const { go } = carried(n);
      const run = (with_: Partial<typeof setSearch>) => {
        Object.assign(setSearch, was, with_);
        const count = { bounds: 0, units: 0 }, seen: string[][] = [];
        [quoteSearch.count, quoteSearch.seen] = [count, seen];
        try { go(); } finally { [quoteSearch.count, quoteSearch.seen] = [undefined, undefined]; }
        assert.equal(seen.length, 1, `${n}`);
        return count;
      };
      const bare = run({ steps: 1, tried: 0, priced: 0 }).units, tried = run({ steps: 1, tried: 1, priced: 0 }).units;
      const priced = run({ steps: 1, tried: 0, priced: 1 }).units, { bounds, units } = run({});
      const least = leastUncut((x) => {
        setSearch.most = x;
        try { return go().setsCut === true; } finally { setSearch.most = was.most; }
      });
      return [bare - 1, tried - bare, priced - bare, units, least - bounds];
    });
    const steps = (moved: number, laid: number, lines: number) => 1 + Math.floor((moved + setSearch.tried * laid * lines + setSearch.priced * lines) / setSearch.steps);
    assert.deepEqual(counted, [[23_040 + Math.ceil((10 * 2 ** 9) / 3), 37 * 18, 18, steps(23_040 + Math.ceil((10 * 2 ** 9) / 3), 37, 18), 0],
      [13 * 13 * 14 + Math.ceil((14 * 2 ** 13) / 3), 53 * 26, 26, steps(13 * 13 * 14 + Math.ceil((14 * 2 ** 13) / 3), 53, 26), 0],
      [21 * 21 * 22 + 21 + 4 * 21 + 21 * (20 + 4 * 21), 85 * 42, 42, steps(21 * 21 * 22 + 21 + 4 * 21 + 21 * (20 + 4 * 21), 85, 42), 0]]);
  } finally {
    Object.assign(setSearch, was);
  }
});

test("past eight quoting shops, the quote is the cheapest of every set: on random catalogs, the same total as with every set priced", () => {
  // Seeded catalogs of nine to twelve shops quoting two to five parts, each part by a few of them, its prices on a
  // coarse grid now and then so that orders cost the same; shops selling up to three bought lines (quoting shops
  // among them), most riding with a quoting shop (which carries them) or a print service; now and then a quoting shop
  // riding with a print service or another quoting shop; up to two prints; a shipping figure of 0 or none now and
  // then. With every try priced the quote tries every set of the shops, and past eight it otherwise prices only the
  // sets bounded() finds: the totals are the same (of orders that cost the same, the one kept may not be).
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const buy = (id: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const sells = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  const cents = (x: number) => Math.round(x * 100) / 100;
  const PRINTERS = ["JLC3DP", "Craftcloud"];
  // First thirty of nine to eleven shops with three shops selling bought lines (and a quoting shop), riding with
  // quoting shops or print services.
  let seed = 71;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  for (let n = 0; n < 30; n++) {
    const shops = Array.from({ length: 9 + Math.floor(rnd() * 3) }, (_, k) => `S${k}`), ties = rnd() < 0.5;
    const order = shops.map((s) => [rnd(), s] as const).sort((a, b) => a[0] - b[0]).map(([, s]) => s);
    const shopQuotes: Record<string, Offer[]> = {};
    for (let i = 0, k = 2 + Math.floor(rnd() * 4); i < k; i++) {
      const by = [...order.filter((_, j) => j % k === i), ...order.filter((_, j) => j % k !== i && rnd() < 0.15)];
      shopQuotes[`L${i}`] = by.map((s) => at(s, `L${i}`, ties ? pick([10, 12, 15, 20]) : cents(5 + rnd() * 20)));
    }
    const prints = Array.from({ length: Math.floor(rnd() * 3) }, (_, i) => ({ id: `P${i}`, name: `P${i}`, role: `P${i}`, process: "print", qtyPerUnit: 1,
      spec: { material: rnd() < 0.7 ? "PA12" : "PETG", volumeCm3: ties ? pick([5, 10, 20]) : Math.round(2 + rnd() * 45) }, file: `fab/P${i}.stl` }) as BomLine);
    const shipsWith: Record<string, string> = {};
    for (const r of ["R1", "R2", "R3"]) if (rnd() < 0.8) shipsWith[r] = rnd() < 0.7 ? pick(shops) : pick(PRINTERS);
    for (const s of shops) if (rnd() < 0.2) shipsWith[s] = rnd() < 0.5 ? pick(PRINTERS) : pick(shops.filter((x) => x !== s && shipsWith[x] !== s));
    const sellers = ["Z", "R1", "R2", "R3", pick(shops)];
    const lines = Array.from({ length: Math.floor(rnd() * 4) }, (_, i) => ({ lineId: `b${i}`,
      offers: [...new Set([pick(sellers), ...sellers.filter(() => rnd() < 0.3)])].map((s) => sells(s, `b${i}`, ties ? pick([0.5, 1, 2]) : cents(rnd() * 5))) }));
    const shipping: Record<string, number> = {};
    for (const s of [...shops, ...PRINTERS, ...sellers]) {
      const x = rnd();
      if (x >= 0.08) shipping[s] = x < 0.18 ? 0 : ties ? pick([5, 10, 15]) : cents(rnd() * 25);
    }
    const b: Bom = { slug: "lid", units: 1, lines: [...Object.keys(shopQuotes).map(part), ...prints,
      ...lines.map((l) => ({ id: l.lineId, name: l.lineId, role: l.lineId, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${l.lineId}` }) as unknown as BomLine)] };
    const go = () => quote(b, { slug: "lid", unsourced: [], lines } as Sourcing, { ...rates, shopQuotes }, shipping, () => 1, { shipsWith });
    const q = go();
    assert.equal(q.batchUsd, everyTry(go).batchUsd, `catalog ${n} (seed 71)`);
    assert.equal(q.setsCut, undefined, `catalog ${n} (seed 71)`);
  }
  // Then 180 more (those of nine to twelve shops) of the kinds above, a board, JLCMC and more sellers among them. On
  // these the search past eight takes the shops in its quicker turn (quick()) and visits the same sets as in its first,
  // in the same order: the same quote and the same orders for madeWays() as with the first turn alone, or with the
  // first after one or two sets of the quicker. And rest() keeps for each try only the figures it would work out, and a
  // branch takes from the one before it only the assignment's sum it would work out.
  let checked = 0;
  quoteSearch.checkKept = true;
  try {
    for (let n = 0; n < 180; n++) {
      seed = Math.imul(21, 1000003) ^ Math.imul(n + 1, 2654435761);
      const shuffle = <T,>(xs: T[]) => {
        const a = [...xs];
        for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
        return a;
      };
      const ties = rnd() < 0.4;
      let shops = Array.from({ length: rnd() < 0.15 ? 3 + Math.floor(rnd() * 6) : 9 + Math.floor(rnd() * 5) }, (_, k) => `S${k}`);
      if (rnd() < 0.3) shops[0] = pick(["JLCCNC", "JLC3DP", "Craftcloud"]);
      shops = [...new Set(shops)];
      const nParts = 2 + Math.floor(rnd() * 4), order = shuffle(shops), shopQuotes: Record<string, Offer[]> = {};
      for (let i = 0; i < nParts; i++) {
        const own = order.filter((_, k) => k % nParts === i);
        const by = shuffle([...own, ...shops.filter((s) => !own.includes(s) && rnd() < 0.15)]).slice(0, Math.max(1, Math.floor(Math.pow(400, 1 / nParts))));
        shopQuotes[`L${i}`] = by.map((s) => at(s, `L${i}`, ties ? pick([10, 12, 15, 20]) : cents(5 + rnd() * 20)));
      }
      const quoting = [...new Set(Object.values(shopQuotes).flat().map((o) => o.supplier))];
      const prints = Array.from({ length: Math.floor(rnd() * 3) }, (_, i) => ({ id: `P${i}`, name: `P${i}`, role: `P${i}`, process: "print", qtyPerUnit: 1,
        spec: { material: rnd() < 0.7 ? "PA12" : "PETG", volumeCm3: ties ? pick([5, 10, 20]) : Math.round(2 + rnd() * 45) }, file: `fab/P${i}.stl` }) as BomLine);
      const board = rnd() < 0.3 ? { id: "pcb", name: "PCB", role: "pcb", process: "pcb", qtyPerUnit: 1,
        spec: { layers: 2, widthMm: Math.round(20 + rnd() * 70), heightMm: Math.round(15 + rnd() * 60), thicknessMm: 1.6, finish: "HASL" } } as unknown as BomLine : undefined;
      const pool = ["Z1", "Z2", "Z3", "R1", "R2", "R3", "R4", "JLCMC", ...shuffle(quoting).slice(0, 2)], buys: [string, string, number][] = [];
      for (let i = 0, k = Math.floor(rnd() * 4); i < k; i++)
        for (const s of shuffle(pool).slice(0, 1 + Math.floor(rnd() * 4))) buys.push([s, `b${i}`, ties ? pick([0.5, 1, 2]) : cents(rnd() * 5)]);
      const shipsWith: Record<string, string> = {};
      for (const r of ["R1", "R2", "R3", "R4"]) if (rnd() < 0.8) shipsWith[r] = rnd() < 0.7 ? pick(quoting) : pick(PRINTERS);
      for (const q of quoting) if (!PRINTERS.includes(q) && rnd() < 0.25) shipsWith[q] = rnd() < 0.5 ? pick(PRINTERS) : pick(quoting.filter((x) => x !== q));
      if (rnd() < 0.5) shipsWith.JLCMC = "JLCPCB";
      for (const [s, f] of Object.entries(shipsWith)) if (shipsWith[f] === s) delete shipsWith[s];
      const shipping: Record<string, number> = {};
      for (const s of new Set([...quoting, ...PRINTERS, "JLCPCB", "OSH Park", ...buys.map(([s]) => s)])) {
        const x = rnd();
        if (x >= 0.08) shipping[s] = x < 0.18 ? 0 : ties ? pick([5, 10, 15]) : cents(rnd() * 25);
      }
      // A print service quoting a part with no figure in catalog.json, now and then: its quoted parts add none.
      for (const s of PRINTERS) if (quoting.includes(s) && rnd() < 0.5) delete shipping[s];
      if (quoting.length <= 8 || quoting.length > 12) continue;
      const ids = [...new Set(buys.map(([, id]) => id))];
      const b: Bom = { slug: "lid", units: 1, lines: [...Object.keys(shopQuotes).map(part), ...prints, ...(board ? [board] : []), ...ids.map(buy)] };
      const lines = ids.map((id) => ({ lineId: id, offers: buys.filter(([, i]) => i === id).map(([s, , usd]) => sells(s, id, usd)) }));
      const go = () => quote(b, { slug: "lid", unsourced: [], lines } as Sourcing, { ...rates, shopQuotes }, shipping, () => 1, { shipsWith });
      const q = go();
      assert.equal(q.batchUsd, everyTry(go).batchUsd, `catalog ${n} (seed 21)`);
      assert.equal(q.setsCut, undefined, `catalog ${n} (seed 21)`);
      const made = () => madeWays(b, { slug: "lid", unsourced: [], lines } as Sourcing, { ...rates, shopQuotes }, shipping, () => 1, { shipsWith });
      const m = JSON.stringify(made());
      for (const k of [0, 1, 2]) {
        assert.deepEqual(quickFor(k, go), q, `catalog ${n} (seed 21), the quicker turn stopped after ${k} sets`);
        assert.equal(JSON.stringify(quickFor(k, made)), m, `catalog ${n} (seed 21), madeWays() with the quicker turn stopped after ${k} sets`);
      }
      checked++;
    }
  } finally {
    quoteSearch.checkKept = false;
  }
  assert.ok(checked > 120, `${checked} catalogs past eight`);
});

test("assign() gives each row a column of its own at the least cost, or none where there is no way: against every way on random tables", () => {
  // Whole-dollar costs, so that every sum is exact; gaps (Infinity), ties and rows with one column they may take.
  let seed = 5;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const least = (cost: number[][], r: number, used: boolean[]): number => {
    if (r === cost.length) return 0;
    let best = Infinity;
    for (let c = 0; c < used.length; c++) if (!used[c] && cost[r][c] < Infinity) {
      used[c] = true;
      best = Math.min(best, cost[r][c] + least(cost, r + 1, used));
      used[c] = false;
    }
    return best;
  };
  let none = 0;
  for (let n = 0; n < 3000; n++) {
    const m = 1 + Math.floor(rnd() * 6), rows = 1 + Math.floor(rnd() * m), gaps = rnd() * 0.7, ties = rnd() < 0.5;
    const cell = () => (rnd() < gaps ? Infinity : ties ? [10, 12][Math.floor(rnd() * 2)] : Math.floor(rnd() * 40));
    const cost = Array.from({ length: rows }, () => Array.from({ length: m }, cell));
    if (rnd() < 0.2) cost[0] = cost[0].map((_, c) => (c === 0 ? 7 : Infinity));
    const want = least(cost, 0, new Array<boolean>(m).fill(false)), got = assign(cost);
    if (want === Infinity) {
      assert.equal(got, undefined, `table ${n}`);
      none++;
      continue;
    }
    assert.ok(got && new Set(got).size === rows, `table ${n}`);
    assert.equal(got.reduce((t, c, r) => t + cost[r][c], 0), want, `table ${n}`);
  }
  assert.ok(none > 100 && none < 2900, `${none} tables with no way`);
});

test("past eight quoting shops, a set the quicker turn reaches takes the assignment's sum of the branch before it only with its rows in that turn", () => {
  // Carriers far dearer than the other shops, at prices of many magnitudes: a set's carriers take parts they are not
  // the cheapest for, and the sum of their assignment can round otherwise with its rows in byFirsts' turn, which bound()
  // takes them in for a set quick() reaches. With quoteSearch.checkKept, bound() checks each sum a branch takes.
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const buy = (id: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const cents = (x: number) => Math.round(x * 100) / 100;
  let seed = 17;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const shuffle = <T,>(xs: T[]) => {
    for (let i = xs.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [xs[i], xs[j]] = [xs[j], xs[i]]; }
    return xs;
  };
  let searched = 0;
  quoteSearch.checkKept = true;
  try {
    for (let n = 0; n < 200; n++) {
      const shops = shuffle(Array.from({ length: 9 + Math.floor(rnd() * 4) }, (_, k) => `S${k}`)), nParts = 4 + Math.floor(rnd() * 5);
      const carriers = shops.slice(0, 3 + Math.floor(rnd() * (Math.min(7, shops.length - 2) - 2))), scale = 10 ** Math.floor(rnd() * 5);
      const shopQuotes: Record<string, Offer[]> = {};
      for (let i = 0; i < nParts; i++)
        shopQuotes[`L${i}`] = shuffle(shops.filter((s) => carriers.includes(s) || rnd() < 0.8))
          .map((s) => at(s, `L${i}`, cents(((carriers.includes(s) ? 50 + rnd() * 450 : 1 + rnd()) * scale * (1 + rnd())) / 3)));
      const shipsWith: Record<string, string> = {}, shipping: Record<string, number> = {};
      const lines = carriers.map((f, k) => {
        shipsWith[`R${k}`] = f;
        shipping[`R${k}`] = cents((scale * (1200 + rnd() * 800)) / 7);
        return { lineId: `b${k}`, offers: [{ supplier: `R${k}`, sku: `R${k}-b${k}`, mpn: `M-b${k}`, url: "https://example.com/s",
          priceBreaks: [{ qty: 1, unitUsd: cents(rnd() * 3) }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" } as Offer] };
      });
      for (const s of shops) shipping[s] = cents((scale * rnd()) / 9);
      const b: Bom = { slug: "lid", units: 1, lines: [...Object.keys(shopQuotes).map(part), ...lines.map((l) => buy(l.lineId))] };
      quoteSearch.seen = [];
      quote(b, { slug: "lid", unsourced: [], lines } as Sourcing, { ...rates, shopQuotes }, shipping, () => 1, { shipsWith });
      if (quoteSearch.seen.length) searched++;
    }
  } finally {
    quoteSearch.checkKept = false;
    quoteSearch.seen = undefined;
  }
  assert.ok(searched > 180, `${searched} catalogs searched past eight`);
});

test("past eight quoting shops, the quicker turn of the shops gives way to the first where it cannot be sure, and visits the sets in the first's order", () => {
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const buy = (id: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const sells = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  // Each part's quotes and each bought line's offers as "shop price", in the order catalog.json lists them.
  const pairs = (row: string) => row.split(", ").map((x) => x.split(" ")).map(([s, usd]) => [s, Number(usd)] as const);
  const quoted = (rows: Record<string, string>) => Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, pairs(row).map(([s, usd]) => at(s, id, usd))]));
  const offered = (rows: Record<string, string>) => Object.entries(rows).map(([id, row]) => ({ lineId: id, offers: pairs(row).map(([s, usd]) => sells(s, id, usd)) }));
  const check = (what: string, b: Bom, shopQuotes: Record<string, Offer[]>, lines: { lineId: string; offers: Offer[] }[], shipping: Record<string, number>,
    shipsWith: Record<string, string>) => {
    const go = () => quote(b, { slug: "lid", unsourced: [], lines } as Sourcing, { ...rates, shopQuotes }, shipping, () => 1, { shipsWith });
    const made = () => JSON.stringify(madeWays(b, { slug: "lid", unsourced: [], lines } as Sourcing, { ...rates, shopQuotes }, shipping, () => 1, { shipsWith }));
    const q = go(), m = made();
    for (const k of [0, 1, 2]) {
      assert.deepEqual(quickFor(k, go), q, `${what}: the quicker turn stopped after ${k} sets`);
      assert.equal(quickFor(k, made), m, `${what}: madeWays() with the quicker turn stopped after ${k} sets`);
    }
    return go;
  };
  const one = (...lines: BomLine[]): Bom => ({ slug: "lid", units: 1, lines });
  quoteSearch.checkKept = true;
  try {
    // Nine shops quote two parts: Q0 and Q1 at $10 each (Q1's shipping $0.006 and a hair more, or $0.006), Q2 and Q3
    // at $11 and $9 or $9 and $11 (shipping $1, Q3's a hair more), the rest at $12. The sets of Q1 or Q3 are bound at
    // the margin over the least found or a hair past it: the quicker turn stops there, and the first visits the sets
    // every set priced does.
    for (const hair of [0.006001, 0.006]) {
      const shops: [string, number, number, number][] = [["Q0", 10, 10, 0], ["Q1", 10, 10, hair], ["Q2", 11, 9, 1], ["Q3", 9, 11, 1 + hair],
        ["Q4", 12, 12, 0], ["Q5", 12, 12, 0], ["Q6", 12, 12, 0], ["Q7", 12, 12, 0], ["Q8", 12, 12, 0]];
      const shopQuotes = { L0: shops.map(([s, usd]) => at(s, "L0", usd)), L1: shops.map(([s, , usd]) => at(s, "L1", usd)) };
      const go = check(`shipping $${hair}`, one(part("L0"), part("L1")), shopQuotes, [], Object.fromEntries(shops.map(([s, , , h]) => [s, h])), {});
      assert.deepEqual(go(), everyTry(go), `shipping $${hair}`);
    }
    // Bought lines no shop alone sells that share sellers (V1 sells b1, b2 and b3, and rides with S9): rest() can take
    // first a line a shop sells at less than the set's own, so a branch can be bound above a set it holds, and the
    // quicker turn is not taken. Were it taken, madeWays() would give other orders.
    check("bought lines sharing sellers", one(...["L0", "L1", "L2", "L3"].map(part), ...["b0", "b1", "b2", "b3", "b4"].map(buy)), quoted({
      L0: "S9 12, S4 11, S6 14, S3 10, S0 14, S10 11, S7 12, S8 14, S5 14, S2 11",
      L1: "S9 12, S10 11, S4 12, S2 11, S5 14, S0 14, S7 10.5, S8 10, S6 10.5",
      L2: "S0 12, S4 14, S7 12, S1 10.5, S9 10, S2 11, S8 10, S10 10",
      L3: "S0 14, S3 11, S8 10, S5 10.5, S10 10, S6 10.5, S2 10, S7 10",
    }), offered({ b0: "V3 3, V2 1", b1: "V1 1, S1 1, V0 1", b2: "V1 2, S1 3, V3 3", b3: "V1 3, S10 1, V2 3", b4: "V0 2, S10 3" }),
    { S0: 3, S1: 5, S2: 8, S3: 3, S4: 5, S5: 9, S6: 9, S7: 5, S8: 5, S9: 8, S10: 8, V0: 6, V1: 5, V2: 5, V3: 6 }, { V1: "S9" });
    // Eleven shops quote six parts at one of two prices each ("+" the higher), with a print and a line two of whose
    // offers are Q5's: two sets are bound within a few billionths of a dollar, the later one in the first turn bound
    // lower in the quicker, and the quicker turn visits them in the first's order all the same.
    const two = (low: number, high: number, row: string) => row.split(" ").map((x) => `Q${parseInt(x)} ${x.endsWith("+") ? high : low}`).join(", ");
    const print = { id: "P0", name: "P0", role: "P0", process: "print", qtyPerUnit: 1, spec: { material: "PA12", volumeCm3: 20 }, file: "fab/P0.stl" } as BomLine;
    const go = check("two prices a part", one(...["L0", "L1", "L2", "L3", "L4", "L5"].map(part), print, ...["b0", "b1", "b2"].map(buy)), quoted({
      L0: two(11.76, 16.34, "0 3+ 7 9 1 5 10+ 8+ 2 6+ 4"),
      L1: two(10.8, 18.5, "1+ 3+ 7+ 5+ 2 0 10+ 8 9+ 4+ 6+"),
      L2: two(13.06, 19.82, "6 2+ 3+ 0 5+ 4 1 10+ 7 8+ 9+"),
      L3: two(14.09, 18.71, "5+ 9+ 3 10+ 4 6+ 1+ 2+ 8+ 7+ 0"),
      L4: two(14.28, 19.9, "1+ 10+ 4+ 5 7+ 9+ 8+ 2+ 6+ 3 0+"),
      L5: two(11.35, 19.91, "5 1+ 2+ 7+ 9 6+ 4 3 10 8+ 0+"),
    }), offered({ b0: "V24 0.58", b1: "Q5 2.48, V19 1.84, V13 1.591, Q5 2.06", b2: "V28 2.36, V7 1.41, V14 0.5" }),
    { Q0: 8.83, Q1: 5, Q2: 0, Q3: 13.69, Q4: 5, Q5: 5.12, Q6: 3, Q7: 5, Q8: 5, Q9: 8, Q10: 15.22, V24: 3, V19: 3, V13: 3, V28: 0, V7: 0, V14: 5, JLC3DP: 3, Craftcloud: 10 },
    { V28: "Q2", V14: "Q2", Q6: "Q4", V7: "Q10", Q4: "Q10", Q10: "Q7", Q0: "Craftcloud" });
    const visits = (k: number) => {
      const seen: string[][] = [];
      quoteSearch.seen = seen;
      try { quickFor(k, go); } finally { quoteSearch.seen = undefined; }
      return seen;
    };
    assert.deepEqual(visits(Infinity), visits(0));
  } finally {
    quoteSearch.checkKept = false;
  }
});

/** A catalog of `shops` shops each quoting `parts` CNC parts at random prices from $10 to $30 (with `flat`, each at $10
 * and every shop's shipping $5; with `spread`, at whole dollars from $10 to $10 + spread - 1), the first `carriers` of
 * them each carrying a shop that sells a bought line another shop sells too, and with `sold`, the last `sold` of them
 * each selling one of those lines as well, with its quote and madeWays(). */
const quotedCatalog = (seedArg: number, parts: number, shops: number, { carriers = 7, flat = false, share = false, sold = 0, spread = 0 } = {}) => {
  let seed = seedArg;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const cents = (x: number) => Math.round(x * 100) / 100;
  const S = Array.from({ length: shops }, (_, k) => `S${k}`), ids = Array.from({ length: parts }, (_, i) => `L${i}`);
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const shopQuotes = Object.fromEntries(ids.map((id) => [id, S.map((s) => at(s, id, flat ? 10 : spread ? 10 + Math.floor(rnd() * spread) : cents(10 + rnd() * 20)))]));
  const sells = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  const lines = Array.from({ length: carriers }, (_, k) => ({ lineId: `b${k}`, offers: [`R${k}`, `Z${k}`].map((s) => sells(s, `b${k}`, cents(rnd() * 3))) }));
  // With `share`, Z0 sells b1 too: two bought lines no shop alone sells share a seller, so the quote's search takes the
  // shops in byFirsts' turn alone (no quick()).
  if (share) lines[1].offers.push(sells("Z0", "b1", cents(rnd() * 3)));
  for (let k = 0; k < sold; k++) lines[k % carriers].offers.push(sells(S[shops - 1 - k], `b${k % carriers}`, cents(rnd() * 3)));
  const shipping = Object.fromEntries([...S, ...lines.flatMap((l) => l.offers.map((o) => o.supplier))].map((s) => [s, flat ? 5 : cents(3 + rnd() * 15)]));
  const shipsWith = Object.fromEntries(lines.map((_, k) => [`R${k}`, S[k]]));
  const b: Bom = { slug: "lid", units: 1, lines: [
    ...ids.map((id) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine),
    ...lines.map((l) => ({ id: l.lineId, name: l.lineId, role: l.lineId, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${l.lineId}` }) as unknown as BomLine)] };
  const sourcing = { slug: "lid", unsourced: [], lines } as Sourcing, r = { ...rates, shopQuotes };
  return { bom: b, quote: () => quote(b, sourcing, r, shipping, () => 1, { shipsWith }), made: () => madeWays(b, sourcing, r, shipping, () => 1, { shipsWith }) };
};

/** `f` run with madeSearch's limits `caps` (the rest as they are) and searchWeight's `parts`, both put back after. */
const limited = <T,>(caps: Partial<typeof madeSearch>, parts: number, f: () => T): T => {
  const was = { ...madeSearch }, weighed = { ...searchWeight };
  Object.assign(madeSearch, caps);
  searchWeight.parts = parts;
  try { return f(); } finally { Object.assign(madeSearch, was); Object.assign(searchWeight, weighed); }
};

test("past eight quoting shops, madeWays()' search counts a look for more past 24 quoted parts: its limits stop it where 36 / (12 + parts) of them would count each as one, and up to 24 parts where they always did", () => {
  // A look takes longer with more parts, so past 24 each counts as (12 + parts) / 36 looks (searchWeight), and the
  // limits stop the search after about as long whatever the parts, with no clock read. With 48 parts, a look counts as
  // 60/36 of one: each limit stops it exactly where three fifths of it stops it with each look counted as one (`parts`
  // Infinity), never where the limit itself would, which lists more orders.
  const c48 = quotedCatalog(2, 48, 10);
  const made = (c: typeof c48, caps: Partial<typeof madeSearch>, parts: number) => limited(caps, parts, () => JSON.stringify(c.made()));
  const counts = (m: string) => { const o = JSON.parse(m) as ReturnType<typeof madeWays>; return [o.ways.length, o.cut ?? false]; };
  const caps: Partial<typeof madeSearch>[] = [{ most: 150 }, { looks: 50, pace: 25 }, { looks: 100, pace: 20 }];
  const three = (x: Partial<typeof madeSearch>) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, (v as number) * 3 / 5]));
  assert.deepEqual(caps.map((x) => {
    const weighed = made(c48, x, 24), scaled = made(c48, three(x), Infinity), each = made(c48, x, Infinity);
    assert.equal(weighed, scaled, JSON.stringify(x));
    return [counts(weighed), counts(each)];
  }), [[[15, true], [18, true]], [[12, true], [16, true]], [[14, true], [16, true]]]);
  // With no limit reached, it lists every order whatever the weight.
  assert.equal(made(c48, {}, 24), made(c48, {}, Infinity));
  assert.deepEqual(counts(made(c48, {}, 24)), [23, false]);
  // With 24 parts each look counts as one: the weight changes nothing, where weighing every look (`parts` 0, three
  // looks each) stops it sooner.
  const c24 = quotedCatalog(2, 24, 10);
  assert.deepEqual(caps.map((x) => {
    const weighed = made(c24, x, 24);
    assert.equal(weighed, made(c24, x, Infinity), JSON.stringify(x));
    return [counts(weighed), counts(made(c24, x, 0))];
  }), [[[16, true], [15, true]], [[15, true], [14, true]], [[16, true], [15, true]]]);
});

test("past eight quoting shops, the quote's search for the cheapest set stops at once past setSearch.most bounds and sets visited: the cheapest of the sets it reached, setsCut, and madeWays() cut", () => {
  // Twelve shops each quoting three parts at $10 and shipping for $5: the cheapest order is the three at one shop, and
  // every one of the twelve such sets is bound alike, so the search takes them up together (inTurn()) at its end. Three
  // catalogs of 48 parts at random prices (in the third, `share`, two bought lines share a seller), where a bound
  // counts as 60/36 of one (searchWeight) and the one set visited as hundreds (setSearch). And fifteen shops quoting
  // two parts (found among random catalogs), where the search visits a set after 26 bounds and goes on to another, its
  // last. Past `most` the search stops: the quote is the cheapest order of the tries priced so far, a real order of
  // every line, never less than the search's own, with setsCut, and madeWays() says it stopped short. The sets it
  // visited are those the search visits with no limit up to there, each once: it never started again in its first turn
  // of the shops.
  const was = setSearch.most;
  const visits = <T,>(f: () => T): [T, string[][]] => {
    const seen: string[][] = [];
    quoteSearch.seen = seen;
    try { return [f(), seen]; } finally { quoteSearch.seen = undefined; }
  };
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const sells = (supplier: string, sku: string, id: string, unitUsd: number) => ({ supplier, sku, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  // Each part's quotes and each bought line's offers as "shop price", in the order catalog.json lists them.
  const pairs = (row: string) => row.split(", ").map((x) => x.split(" ")).map(([s, usd]) => [s, Number(usd)] as const);
  const two = { L0: "Q11 24.45, Q13 17.15, Q5 13.56, Q12 19.65, Q7 12.43, Q8 23.92, Q6 18.27, Q4 28", L1: "Q3 20.85, Q0 27.46, Q1 17.2, Q2 14.96, Q9 8.16, Q14 17.66, Q10 13.11" };
  const bought = { b0: "V14 2, V19 1", b1: "V3 1, V3 0.5", b2: "V6 1", b3: "V0 1.64", b4: "V22 2", b5: "V9 0.74, V22 2, V2 2" };
  const twoBom: Bom = { slug: "lid", units: 1, lines: [
    ...Object.keys(two).map((id) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine),
    ...Object.keys(bought).map((id) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine)] };
  const twoArgs = [twoBom, { slug: "lid", unsourced: [], lines: Object.entries(bought).map(([id, row]) => ({ lineId: id,
    offers: pairs(row).map(([s, usd], n) => sells(s, `${s}-${id}-${n}`, id, usd)) })) } as Sourcing,
  { ...rates, shopQuotes: Object.fromEntries(Object.entries(two).map(([id, row]) => [id, pairs(row).map(([s, usd]) => at(s, id, usd))])) },
  { Q0: 5, Q1: 4.4, Q2: 11.47, Q3: 3, Q4: 8.32, Q5: 10.67, Q7: 7.88, Q8: 5.09, Q9: 3, Q10: 0, Q11: 15.38, Q12: 5, V14: 3, V19: 8, V3: 9.28, V6: 3, V0: 8,
    V22: 6.56, V9: 14.72, V2: 8, JLC3DP: 3 }, () => 1, { shipsWith: { V19: "Q1", Q6: "Q3", Q12: "Q14", Q3: "JLC3DP", Q11: "JLC3DP", Q14: "Craftcloud" } }] as const;
  const catalogs = [quotedCatalog(1, 3, 12, { carriers: 0, flat: true }), quotedCatalog(1, 3, 12, { carriers: 2, flat: true }),
    quotedCatalog(1, 48, 10), quotedCatalog(3, 48, 10), { bom: twoBom, quote: () => quote(...twoArgs), made: () => madeWays(...twoArgs) },
    quotedCatalog(2, 48, 10, { share: true })];
  const tally: number[][] = [];
  try {
    for (const [n, c] of catalogs.entries()) {
      setSearch.most = was;
      const [q0, seen0] = visits(c.quote);
      assert.equal(q0.setsCut, undefined, `catalog ${n}`);
      const made0 = JSON.stringify(c.made());
      assert.equal(JSON.parse(made0).cut, undefined, `catalog ${n}`);
      let before: string[][] = [], cut = 0, dearer = 0, after = 0;
      for (const most of [0, 1, 2, 3, 5, 10, 15, 20, 25, 26, 28, 30, 33, 35, 40, 50, 75, 100, 150, 200, 300, 400, 500, 600, 800, 1000]) {
        setSearch.most = most;
        const [q, seen] = visits(c.quote);
        if (!q.setsCut) {
          assert.deepEqual([q, seen], [q0, seen0], `catalog ${n}, ${most} bounds`);
          // Nor does the limit stop madeWays()' own search, whose bounds it does not count.
          assert.equal(JSON.stringify(c.made()), made0, `catalog ${n}, ${most} bounds`);
          after++;
          continue;
        }
        assert.equal(after, 0, `catalog ${n}, ${most} bounds: cut past a limit that was not`);
        cut++;
        // Never less than the quote with no limit, and a real order: every line once, each at a price, and the total theirs.
        assert.ok(q.batchUsd >= q0.batchUsd - 1e-9, `catalog ${n}, ${most} bounds: ${q.batchUsd} against ${q0.batchUsd}`);
        if (q.batchUsd > q0.batchUsd + 1e-9) dearer++;
        const lines = q.lines.filter((l) => !l.lineId.startsWith("ship:"));
        assert.deepEqual(lines.map((l) => l.lineId).sort(), c.bom.lines.map((l) => l.id).sort(), `catalog ${n}, ${most} bounds`);
        assert.ok(q.lines.every((l) => Number.isFinite(l.orderUsd)) && !q.unquoted.length);
        const ships = q.lines.filter((l) => l.lineId.startsWith("ship:")).map((l) => l.supplier);
        assert.equal(new Set(ships).size, ships.length);
        assert.equal(Math.round(q.lines.reduce((s, l) => s + l.orderUsd, 0) * 100) / 100, q.batchUsd);
        // The sets it visited: those it visits with no limit, up to where it stopped, each once and no fewer than at a
        // lower limit.
        assert.deepEqual(seen, seen0.slice(0, seen.length), `catalog ${n}, ${most} bounds`);
        assert.deepEqual(before, seen.slice(0, before.length), `catalog ${n}, ${most} bounds`);
        assert.equal(new Set(seen.map((s) => JSON.stringify(s))).size, seen.length, `catalog ${n}, ${most} bounds`);
        before = seen;
        assert.equal(c.made().cut, true, `catalog ${n}, ${most} bounds`);
      }
      assert.ok(after > 0, `catalog ${n}: cut at every limit`);
      // The twelve sets bound alike are visited one after another with no bound between them (quick() takes them up
      // together and inTurn() puts them in turn): each visit counts as well, and the limit is checked before each, so
      // it can stop the search among them, before each in turn but the first.
      if (n === 0) {
        const among: number[] = [];
        for (let most = 0; most <= 300; most++) {
          setSearch.most = most;
          const [q, seen] = visits(c.quote);
          if (q.setsCut && seen.length) among.push(seen.length);
        }
        assert.deepEqual(among, Array.from({ length: 11 }, (_, i) => i + 1));
      }
      tally.push([cut, dearer, before.length, seen0.length]);
    }
  } finally {
    setSearch.most = was;
  }
  // At how many of the limits each stopped, how many of those quotes cost more than the search's own, how many sets it
  // had visited at the last of them, and how many it visits with no limit: the fifteen shops' after visiting one, and
  // the others' before any. The 48 parts' one set comes after the last of their bounds, which pass every limit up to 40
  // or 50; from there the search visits it and ends uncut, as nothing follows it, however much the visit counts.
  assert.deepEqual(tally, [[19, 0, 0, 12], [7, 0, 0, 1], [16, 16, 0, 1], [15, 15, 0, 1], [14, 0, 1, 2], [16, 16, 0, 1]]);
});

test("past eight quoting shops, each limit stops a search past it, never at it, and past 24 quoted parts at (12 + parts) / 36 of a look or a bound each, a set visited as it counts", () => {
  // The least limit at which a search is not cut (found by halving): madeWays()' `most`, with its other limits off, and
  // setSearch.most. With each look or bound counted as one, it is as many as the search takes, and for the quote's own
  // its bounds and what the sets it visited before it last checked its limit count (quoteSearch.count: it checks before
  // each set, so the last set's count, with nothing after it, is not checked); with 48 parts, where a look or a bound
  // counts as 60/36 of one and a set visited as it is, it is the least whole number no less than 60/36 of the looks, or
  // of the bounds with the sets added as they count; with 12 parts each counts as one either way. Twelve shops quoting
  // 48 parts at $10 visit the twelve sets bound alike, eleven of them before the last check. A search that stopped at
  // its limit rather than past it would be off by one here, which a few limits' outputs, as the tests above compare
  // them, can miss; and one that did so whether weighed or not would keep those ratios, so the limits found are as they
  // are measured here (madeWays()' and the quote's, weighed and not, on each catalog), where such a search would find
  // one more. And madeWays()' own quote, which lays more ways (ties for a pin) but counts as the quote does, stops
  // below the same setSearch.most.
  const off = { ways: Infinity, sets: Infinity, looks: Infinity, pace: Infinity };
  const was = setSearch.most;
  try {
    const counts: { bounds: number; units: number; checked?: number }[] = [];
    const found = [[48, false], [12, false], [48, true], [48, false, true]].map(([parts, share, flat]) => {
      const c = flat ? quotedCatalog(1, 48, 12, { carriers: 0, flat: true }) : quotedCatalog(2, parts as number, 10, { share: share as boolean });
      const count = { bounds: 0, units: 0, checked: 0 };
      quoteSearch.count = count;
      try { assert.equal(c.quote().setsCut, undefined); } finally { quoteSearch.count = undefined; }
      counts.push(count);
      const quoteCut = (x: number, weigh: number, f: () => boolean) => {
        setSearch.most = x;
        try { return limited({ ...off, most: Infinity }, weigh, f); } finally { setSearch.most = was; }
      };
      assert.equal(leastUncut((x) => quoteCut(x, 24, () => c.made().cut === true)), leastUncut((x) => quoteCut(x, 24, () => c.quote().setsCut === true)), `${parts}`);
      return [24, Infinity].flatMap((weigh) => [
        leastUncut((x) => limited({ ...off, most: x }, weigh, () => c.made().cut === true)),
        leastUncut((x) => quoteCut(x, weigh, () => c.quote().setsCut === true))]);
    });
    assert.deepEqual(found, [[374, 49, 224, 29], [484, 89, 484, 89], [210, 55, 126, 33], [302, 311, 181, 191]]);
    // Where quoting shops sell bought lines too, at $10 or $11 a part, madeWays()' own quote lays ties for a pin in the
    // sets it visits (113 of its 321 orders are such ties): it counts none of them, so it ends at the bounds and count
    // the quote does.
    const tied = quotedCatalog(11, 4, 12, { sold: 7, spread: 2 });
    const countOf = (f: () => unknown) => {
      const count = { bounds: 0, units: 0 };
      quoteSearch.count = count;
      try { f(); } finally { quoteSearch.count = undefined; }
      return count;
    };
    const ways = tied.made().ways;
    assert.deepEqual([countOf(tied.made), ways.length, ways.filter((w) => w.when).length], [countOf(tied.quote), 321, 113]);
    for (const [n, [madeW, setsW, made1, sets1]] of found.entries()) {
      const { bounds, units, checked = NaN } = counts[n];
      assert.ok(made1 > 2 && bounds > 2 && units > 2, `${found[n]}`);
      assert.equal(sets1, bounds + checked, `${found[n]}`);
      assert.deepEqual([madeW, setsW], n === 1 ? [made1, sets1] : [Math.ceil(made1 * 60 / 36), checked + Math.ceil(bounds * 60 / 36)], `${found[n]}`);
    }
    assert.deepEqual(counts.map((c) => c.checked), [0, 0, 0, 11]);
  } finally {
    setSearch.most = was;
  }
});

test("past eight quoting shops, a set the quote's search visits again in its first turn, after its quicker turn gave way, counts once", () => {
  // The twelve shops each quoting three parts at $10: the quicker turn takes up the twelve sets bound alike at its end,
  // puts them in turn (inTurn(), binding the old turn's branches to them) and visits them. Made to give way after one
  // to eleven of them (quoteSearch.quick), the search runs its first turn from the start, binding each of its branches
  // and visiting the twelve sets, the first again (to no effect) and those counted once. So the least limit at which it
  // is not cut is the same whichever set the quicker turn gave way after: its bounds, inTurn()'s, the first turn's and
  // the eleven sets before the last (the limit is checked before a set is visited, not after the last). Given way at
  // once, before inTurn(), it is less, and with no first turn less again (the bounds of the quicker turn and inTurn(),
  // and the eleven sets). Each quote is the same.
  const c = quotedCatalog(1, 3, 12, { carriers: 0, flat: true });
  const was = setSearch.most;
  try {
    const found = [0, 1, 2, 3, 5, 8, 11, 12, Infinity].map((n) => {
      const seen: string[][] = [];
      quoteSearch.seen = seen;
      try { assert.equal(quickFor(n, c.quote).batchUsd, 35, `${n}`); } finally { quoteSearch.seen = undefined; }
      // Each set it visits again is listed again.
      assert.equal(seen.length, 12 + (n < 12 ? n : 0), `${n}`);
      return leastUncut((x) => {
        setSearch.most = x;
        try { return quickFor(n, c.quote).setsCut === true; } finally { setSearch.most = was; }
      });
    });
    assert.deepEqual(found, [193, 282, 282, 282, 282, 282, 282, 191, 191]);
    // Given way after some sets (or stopped among them, at the lowest limit) and binding on, it stops where its bounds
    // and the sets it visited together pass `most` (each counts one here): at most + 1 of them, not at bounds alone
    // past it.
    for (const n of [3, 5, 11]) {
      for (const most of [185, 196, 198, 199, 200]) {
        const count = { bounds: 0, units: 0 };
        [setSearch.most, quoteSearch.count] = [most, count];
        try { assert.equal(quickFor(n, c.quote).setsCut, true); } finally { [setSearch.most, quoteSearch.count] = [was, undefined]; }
        assert.ok(count.units > 2, `${n}, ${most}`);
        assert.equal(count.bounds + count.units, most + 1, `${n}, ${most}`);
      }
    }
  } finally {
    setSearch.most = was;
  }
});

test("past eight quoting shops, the search works out no ways giving a part to a shop that rides with a fab no order is tried at", () => {
  // Ten shops quoting three parts (found among random catalogs), R0's screw riding with S0 and R1's with S1, and S9
  // riding with Craftcloud, which prints nothing here, so no order is tried at Craftcloud. A quoting rider's ways are
  // laid only on orders tried at its fab, so S9's would be laid on none, and the search no longer works them out: in
  // the three sets it visits, 721 steps and sets visited (each step counted, as setSearch.steps is 1), where until
  // 2026-12-07 it took 793. The quote is the same as where S9 rides with no one; the search still keeps the sets S9 is
  // in for no part (58 bounds against 45, and three sets visited against two), as a set with S9 can lead to an order
  // the quote keeps of two that cost the same.
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const sells = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  const pairs = (row: string) => row.split(", ").map((x) => x.split(" ")).map(([s, usd]) => [s, Number(usd)] as const);
  const quoted = { L0: "S0 11, S1 10, S4 12, S5 10, S7 11, S8 12, S9 10", L1: "S0 10, S1 10, S2 11, S3 10, S4 11, S5 11, S8 11, S9 12",
    L2: "S0 10, S2 12, S6 11, S7 12, S8 10, S9 10" };
  const bought = { b0: "R0 2.53, Z0 0.11", b1: "R1 0.07, Z1 0.36" };
  const b: Bom = { slug: "lid", units: 1, lines: [
    ...Object.keys(quoted).map((id) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine),
    ...Object.keys(bought).map((id) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine)] };
  const sourcing = { slug: "lid", unsourced: [], lines: Object.entries(bought).map(([id, row]) => ({ lineId: id,
    offers: pairs(row).map(([s, usd]) => sells(s, id, usd)) })) } as Sourcing;
  const r = { ...rates, shopQuotes: Object.fromEntries(Object.entries(quoted).map(([id, row]) => [id, pairs(row).map(([s, usd]) => at(s, id, usd))])) };
  const shipping = { S0: 0, S1: 5, S2: 8, S3: 3, S4: 8, S5: 0, S6: 8, S7: 8, S8: 3, S9: 0, R0: 0, Z0: 0, R1: 8, Z1: 8 };
  const was = setSearch.steps;
  const run = (shipsWith: Record<string, string>) => {
    const count = { bounds: 0, units: 0 }, seen: string[][] = [];
    [setSearch.steps, quoteSearch.count, quoteSearch.seen] = [1, count, seen];
    try {
      return { q: quote(b, sourcing, r, shipping, () => 1, { shipsWith }), count, seen: seen.length };
    } finally {
      [setSearch.steps, quoteSearch.count, quoteSearch.seen] = [was, undefined, undefined];
    }
  };
  const rides = run({ R0: "S0", R1: "S1", S9: "Craftcloud" }), alone = run({ R0: "S0", R1: "S1" });
  assert.deepEqual(rides.q, alone.q);
  assert.deepEqual([rides.q.batchUsd, rides.count, rides.seen, alone.count, alone.seen],
    [35.18, { bounds: 58, units: 721, checked: 50 }, 3, { bounds: 45, units: 696, checked: 25 }, 2]);
  // A fab named "" is none, as lay() reads it, so a shop riding with it has its ways laid on every try: with R riding
  // with "", the orders a pick could make the cheapest still hold the one giving R L0 alone.
  const two = { L0: "A 10, R 11", L1: "A 10, R 12" };
  const twoBom: Bom = { slug: "lid", units: 1, lines: Object.keys(two).map((id) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC,
    file: `fab/${id}.step` }) as BomLine) };
  const twoRates = { ...rates, shopQuotes: Object.fromEntries(Object.entries(two).map(([id, row]) => [id, pairs(row).map(([s, usd]) => at(s, id, usd))])) };
  const made = madeWays(twoBom, { slug: "lid", unsourced: [], lines: [] } as Sourcing, twoRates, { A: 5, R: 5 }, () => 1, { shipsWith: { R: "" } });
  assert.deepEqual(made.ways.map((w) => w.at), [[0, 0], [1, 1], [1, 0]]);
});

test("the set search prices each different set of picks once, and again with a try's fab only where nothing rides there without it", () => {
  // 3 parts, each quoted by 6 shops in the same order of price; three shipsWith carriers among them, none carrying a
  // line here. Before, each set was priced again on top of every shipsWith try: 388 pricings for 9 different picks.
  // A carrier no shop here rides with is never worth a part, so none is tried: 9 pricings. Counted with every try
  // priced, as the floors leave most of them out here.
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const shops = ["A", "B", "C", "D", "E", "F"], parts = ["p1", "p2", "p3"];
  const shopQuotes = Object.fromEntries(parts.map((id, pi) => [id, shops.map((s, k) => weerg({ supplier: s, sku: `${s}-${id}`,
    priceBreaks: [{ qty: 20, shopTotal: 100 + 10 * k + pi, unitUsd: (100 + 10 * k + pi) / 20 }] }, { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined }))]));
  const scr = { id: "scr", name: "scr", role: "scr", process: "buy", qtyPerUnit: 1, spec: {}, mpn: "S1" } as unknown as BomLine;
  const offers = [{ lineId: "scr", offers: [{ supplier: "Bolts", sku: "S1", mpn: "S1", url: "https://example.com", priceBreaks: [{ qty: 1, unitUsd: 0.1 }],
    stock: "in stock", leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" } as Offer] }];
  let reads = 0;
  // priceWith reads sourcing.lines once for each bought line, one read a pricing, and the quote three times more: for
  // the shops that sell them, for a shop that alone sells one, and for the floors.
  const sourcing = { slug: "lid", unsourced: [], get lines() { reads++; return offers; } } as unknown as Sourcing;
  const go = () => quote(bom(...parts.map(part), scr), sourcing, { ...rates, shopQuotes }, { A: 20, B: 20, C: 20, D: 20, E: 20, F: 20, Bolts: 5 },
    undefined, { shipsWith: { X1: "B", X2: "C", X3: "D" } });
  const q = everyTry(go);
  assert.deepEqual([q.batchUsd, ...parts.map((id) => q.lines.find((x) => x.lineId === id)!.supplier)], [330, "A", "A", "A"]);
  assert.equal(reads, 12, `${reads - 3} pricings`);
  assert.deepEqual(go(), q);
  // Where the three carriers carry a screw shop each, each set's carriers are given a part each, and still each
  // different set of picks is priced once with no fab. A try with C's or D's would be priced again where none of X2's
  // or X3's screws rides there priced without it, but each set gives its carriers their parts on a try with no fab too,
  // and made lines a try with no fab has need nothing riding: 19 pricings here, 22 reads (27 pricings on 2026-11-21, 8
  // of them with a fab).
  const carried = [{ lineId: "scr", offers: ["X1", "X2", "X3"].map((s) => ({ ...offers[0].offers[0], supplier: s, sku: `${s}-S1`, priceBreaks: [{ qty: 1, unitUsd: 0.1 }] })) }];
  let n = 0;
  const goAll = () => quote(bom(...parts.map(part), scr), { slug: "lid", unsourced: [], get lines() { n++; return carried; } } as unknown as Sourcing,
    { ...rates, shopQuotes }, { A: 20, B: 20, C: 20, D: 20, E: 20, F: 20, X1: 9, X2: 9, X3: 9 }, undefined, { shipsWith: { X1: "B", X2: "C", X3: "D" } });
  const all = everyTry(goAll);
  // A part at B costs $10 more and B's $20 shipping to save X1's $9: all at A, $334.
  assert.deepEqual([all.batchUsd, ...parts.map((id) => all.lines.find((x) => x.lineId === id)!.supplier)], [334, "A", "A", "A"]);
  assert.equal(n, 22, `${n - 3} pricings`);
  assert.deepEqual(goAll(), all);
  // A board at JLCPCB saves JLC3DP's $5 shipping, as its case rides in the board's parcel. JLCMC rides there too and
  // sells the screw, $3 dearer than Z: the order holds with the case riding, so it is not priced again with the fab,
  // which would buy the screw from JLCMC to have a bought line ride there ($24.89, not $21.89).
  const board = { id: "pcb", name: "PCB", role: "pcb", process: "pcb", qtyPerUnit: 1, spec: { layers: 2, widthMm: 50, heightMm: 40, thicknessMm: 1.6, finish: "HASL" } } as unknown as BomLine;
  const kase = { id: "case", name: "case", role: "case", process: "print", qtyPerUnit: 1, spec: { material: "PA12", volumeCm3: 10 }, file: "fab/case.stl" } as BomLine;
  const sells = (supplier: string, unitUsd: number) => ({ ...offers[0].offers[0], supplier, sku: `${supplier}-S1`, priceBreaks: [{ qty: 1, unitUsd }] });
  const goRides = () => quote({ slug: "lid", units: 1, lines: [board, kase, scr] }, { slug: "lid", unsourced: [], lines: [{ lineId: "scr", offers: [sells("Z", 1), sells("JLCMC", 4)] }] },
    rates, { JLC3DP: 5, Z: 0, JLCMC: 3, Craftcloud: 20 }, () => 1, { shipsWith: { JLC3DP: "JLCPCB", JLCMC: "JLCPCB" } });
  const rides = goRides();
  assert.deepEqual([rides.batchUsd, ...rides.lines.map((l) => `${l.lineId}@${l.supplier}${l.shipsWith ? ` with ${l.shipsWith}` : ""}`)],
    [21.89, "scr@Z", "pcb@JLCPCB", "case@JLC3DP with JLCPCB"]);
  assert.deepEqual(rides, everyTry(goRides));
});

test("a try whose floor is above the total of an order kept already is not priced, and the order kept is the same", () => {
  // Three shops quoting two parts, a case and a lid printed at Craftcloud or JLC3DP, and a screw and a nut, a shop
  // selling the screw riding with each print service and one selling the nut with A. Every different try (each set of
  // the print services on each set of quoting shops, and the moves to a fab a shop rides with) was priced, each set of
  // the print services weighing the bought lines' shops anew. priceWith reads sourcing.lines once for each bought line,
  // and the quote 6 more times (the floors' own read among them): with the floors, 10 reads, 2 pricings, where every
  // try priced makes 42 (18 pricings) in the first catalog and 36 (15) in the second. The first keeps the base order;
  // the second does not, and priced in the tries' own order, stopping at the first floor above, it keeps a dearer one.
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const print = (id: string, volumeCm3: number) => ({ id, name: id, role: id, process: "print", qtyPerUnit: 1, spec: { material: "PA12", volumeCm3 }, file: `fab/${id}.stl` }) as BomLine;
  const buy = (id: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 20, shopTotal: usd, unitUsd: usd / 20 }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const sells = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  type Cat = { p1: number[]; p2: number[]; ship: number[]; vol: number[]; scr: number[]; nut: number[] };
  const run = (c: Cat) => {
    const offers = [{ lineId: "scr", offers: [sells("RJ", "scr", c.scr[0]), sells("RC", "scr", c.scr[1]), sells("Z", "scr", c.scr[2])] },
      { lineId: "nut", offers: [sells("Z", "nut", c.nut[0]), sells("RA", "nut", c.nut[1])] }];
    let reads = 0;
    const sourcing = { slug: "lid", unsourced: [], get lines() { reads++; return offers; } } as unknown as Sourcing;
    const [A, B, C, Z, RJ, RC, RA] = c.ship;
    const q = quote(bom(part("p1"), part("p2"), print("case", c.vol[0]), print("lid", c.vol[1]), buy("scr"), buy("nut")), sourcing,
      { ...rates, shopQuotes: { p1: ["A", "B", "C"].map((s, k) => at(s, "p1", c.p1[k])), p2: ["A", "B", "C"].map((s, k) => at(s, "p2", c.p2[k])) } },
      { A, B, C, Z, RJ, RC, RA, Craftcloud: 10.25 }, undefined, { shipsWith: { RJ: "JLC3DP", RC: "Craftcloud", RA: "A" } });
    return { q, reads, picked: [q.batchUsd, ...["p1", "p2", "case", "lid", "scr", "nut"].map((id) => q.lines.find((x) => x.lineId === id)!.supplier)] };
  };
  const first: Cat = { p1: [210, 230, 250], p2: [260, 240, 225], ship: [12, 9, 11, 8, 6, 7, 5], vol: [40, 15], scr: [0.3, 0.25, 0.1], nut: [0.05, 0.08] };
  const second: Cat = { p1: [233.36, 229.04, 231.5], p2: [238.91, 244.33, 244.66], ship: [12.39, 10.37, 9.1, 6.44, 8.88, 6.08, 3.7], vol: [40, 44],
    scr: [0.17, 0.22, 0.09], nut: [0.11, 0.1] };
  for (const [c, want, every] of [[first, [831.55, "A", "C", "Craftcloud", "JLC3DP", "RC", "RA"], 42], [second, [1005.31, "A", "A", "Craftcloud", "Craftcloud", "RC", "RA"], 36]] as const) {
    const floors = run(c), all = everyTry(() => run(c));
    assert.deepEqual(floors.picked, want);
    assert.deepEqual(floors.q, all.q);
    assert.deepEqual([floors.reads, all.reads], [10, every]);
  }
});

test("the floors change no quote: on random catalogs, the same quote with every try priced", () => {
  // Seeded catalogs, prices and shipping on a coarse grid so that orders often cost the same and the order kept turns
  // on the moves and on which try comes first: up to three parts quoted by up to five shops (the print services among
  // them now and then), up to three prints (some pinned), a board half the time, up to three bought lines sold by shops
  // riding with JLCPCB, a print service or a quoting shop, by quoting shops and print services too, a figure of 0 or
  // none now and then, the board fabs' too, and 1 or 20 units. Now and then a figure is 0.4 of a cent over the grid,
  // so that a total rounded to the cent is below the floor of the sum before it is rounded, and now and then a bought
  // line's price is, which the floors round to the cent as the order does.
  const SHOPS = ["A", "B", "C", "JLC3DP", "Craftcloud"];
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const sells = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  const board = { id: "pcb", name: "PCB", role: "pcb", process: "pcb", qtyPerUnit: 1, spec: { layers: 2, widthMm: 50, heightMm: 40, thicknessMm: 1.6, finish: "HASL" } } as unknown as BomLine;
  let seed = 61;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const grid = (step: number, k: number) => step * Math.floor(rnd() * k);
  const odd = () => (rnd() < 0.2 ? 0.004 : 0);
  let skipped = 0;
  for (let n = 0; n < 300; n++) {
    const pool = SHOPS.filter(() => rnd() < 0.5);
    const shopQuotes: Record<string, Offer[]> = {};
    if (pool.length) for (let i = 0, k = Math.floor(rnd() * 4); i < k; i++)
      shopQuotes[`L${i}`] = [...new Set([pick(pool), ...pool.filter(() => rnd() < 0.5)])].map((s) => at(s, `L${i}`, 5 + grid(1, 4)));
    const quoting = [...new Set(Object.values(shopQuotes).flat().map((o) => o.supplier))];
    const prints = Array.from({ length: Math.floor(rnd() * 4) }, (_, i) => {
      const material = rnd() < 0.7 ? "PA12" : "PETG";
      return { id: `P${i}`, name: `P${i}`, role: `P${i}`, process: "print", qtyPerUnit: 1, spec: { material, volumeCm3: 5 + grid(5, 8) }, file: `fab/P${i}.stl`,
        ...(rnd() < 0.15 ? { pin: { supplier: material === "PA12" ? pick(["JLC3DP", "Craftcloud"]) : "Craftcloud" } } : {}) } as BomLine;
    });
    const fabs = ["JLCPCB", "JLC3DP", "Craftcloud", ...quoting];
    const shipsWith: Record<string, string> = { JLCMC: "JLCPCB" };
    for (const r of ["R1", "R2"]) if (rnd() < 0.8) shipsWith[r] = pick(fabs);
    for (const q of quoting) if (rnd() < 0.2) shipsWith[q] = pick(fabs.filter((f) => f !== q && shipsWith[f] !== q));
    const sellers = ["Z", "JLCMC", "R1", "R2", "JLC3DP", "Craftcloud", ...quoting];
    const lines = Array.from({ length: Math.floor(rnd() * 4) }, (_, i) => ({
      lineId: `b${i}`, offers: [...new Set([pick(sellers), ...sellers.filter(() => rnd() < 0.3)])].map((s) => sells(s, `b${i}`, grid(0.5, 5) + odd())) }));
    const shipping: Record<string, number> = {};
    for (const s of new Set([...SHOPS, ...sellers, "JLCPCB", "OSH Park"])) if (rnd() < 0.9) shipping[s] = rnd() < 0.15 ? 0 : 1 + grid(1, 6) + odd();
    const withBoard = rnd() < 0.5;
    const b: Bom = { slug: "lid", units: rnd() < 0.7 ? 1 : 20, lines: [...Object.keys(shopQuotes).map(part), ...prints, ...(withBoard ? [board] : []),
      ...lines.map((l) => ({ id: l.lineId, name: l.lineId, role: l.lineId, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${l.lineId}` }) as unknown as BomLine)] };
    let reads = 0;
    const sourcing = { slug: "lid", unsourced: [], get lines() { reads++; return lines; } } as unknown as Sourcing;
    const run = () => {
      reads = 0;
      try { return [quote(b, sourcing, { ...rates, shopQuotes }, shipping, undefined, { shipsWith }), reads]; }
      catch (e) { return [(e as Error).message, reads]; }
    };
    const [floors, fewer] = run(), [all, every] = everyTry(run);
    assert.deepEqual(floors, all, `catalog ${n} (seed 61)`);
    if (fewer < every) skipped++;
  }
  // The floors leave out a pricing in 229 of them, and fewer reads of sourcing.lines show it in 164: a pricing reads it
  // once for each bought line, so the 65 with none show nothing.
  assert.ok(skipped > 150, `${skipped} catalogs with pricings left out`);
});

test("where a shop's or a print service's shipping is not a number of 0 or more (as for a shop named valueOf with none), a price is below 0 or a line's id is not its own, every try is priced", () => {
  // quote() prices what it is given, whatever catalog.json's checks would say of it (they refuse most of these, not a
  // shop named so, nor rates.json's figures): on such input a floor could be above the total it bounds, so each try is
  // priced, as it was. Each catalog has a nut bought from N as well, so that each pricing reads sourcing.lines once
  // more: as many reads as with every try priced.
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const sells = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  const buy = (id: string, qtyPerUnit = 1) => ({ id, name: id, role: id, process: "buy", qtyPerUnit, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
  const print = (id: string, volumeCm3: number) => ({ id, name: id, role: id, process: "print", qtyPerUnit: 1, spec: { material: "PA12", volumeCm3 }, file: `fab/${id}.stl` }) as BomLine;
  const board = { id: "pcb", name: "PCB", role: "pcb", process: "pcb", qtyPerUnit: 1, spec: { layers: 2, widthMm: 50, heightMm: 40, thicknessMm: 1.6, finish: "HASL" } } as unknown as BomLine;
  const run = (lines: BomLine[], quotes: Record<string, [string, number][]>, sold: [string, string, number][], shipping: Record<string, unknown>,
    { shipsWith = {}, units = 1, print = rates.print }: { shipsWith?: Record<string, string>; units?: number; print?: unknown } = {}) => {
    const all = [...sold, ["N", "nut", 1] as [string, string, number]], ids = [...new Set(all.map(([, id]) => id))];
    const offers = ids.map((id) => ({ lineId: id, offers: all.filter(([, i]) => i === id).map(([s, i, usd]) => sells(s, i, usd)) }));
    let reads = 0;
    const sourcing = { slug: "lid", unsourced: [], get lines() { reads++; return offers; } } as unknown as Sourcing;
    const go = () => {
      reads = 0;
      try {
        const q = quote({ slug: "lid", units, lines: [...lines, buy("nut")] }, sourcing,
          { ...rates, print, shopQuotes: Object.fromEntries(Object.entries(quotes).map(([id, qs]) => [id, qs.map(([s, usd]) => at(s, id, usd))])) } as FabRates,
          { N: 1, ...shipping } as Record<string, number>, undefined, { shipsWith });
        return { q, reads };
      } catch (e) { return { q: (e as Error).message, reads }; }
    };
    const floors = go(), every = everyTry(go);
    assert.deepEqual(floors.q, every.q);
    assert.equal(floors.reads, every.reads);
    if (typeof floors.q === "string") return [floors.q];
    return [floors.q.batchUsd, ...floors.q.lines.filter((l) => !l.lineId.startsWith("ship:") && l.lineId !== "nut").map((l) => `${l.lineId}@${l.supplier}`)];
  };
  const two = { p1: [["A", 100], ["B", 101], ["C", 150]], p2: [["A", 100], ["B", 101], ["C", 150]] } as Record<string, [string, number][]>;
  // B's shipping is no number: priceWith adds none for it, and the order at B is the cheapest, where its floor is no
  // number.
  assert.deepEqual(run([part("p1"), part("p2"), buy("b0")], two, [["Z", "b0", 1]], { A: 10, B: NaN, C: 5, Z: 4 }), [209, "b0@Z", "p1@B", "p2@B"]);
  // B's shipping is the text "0": priceWith adds no line for it ("0" > 0 is false), so the order at B is cheaper than
  // A's $100 and $10. Added to a floor, the text would be joined to the sum, which would then read as a hundred
  // thousand dollars or more, above A's total: B's try would be left out and A's order kept.
  assert.deepEqual(run([part("p1")], { p1: [["A", 100], ["B", 101]] }, [], { A: 10, B: "0" }), [103, "p1@B"]);
  // A shop's shipping below 0: priceWith adds no line for it.
  assert.deepEqual(run([print("P0", 19), print("P2", 3), buy("b3", 4)], {}, [["RJ", "b3", 3.2439]], { RJ: -5.68 }, { units: 2 }),
    [46.53, "b3@RJ", "P0@JLC3DP", "P2@JLC3DP"]);
  // Craftcloud's shipping in rates.json written as the text "0" (no check reads rates.json's figures), where
  // catalog.json has none for it: a 10 cm³ PA12 lid there, at its $6 minimum, costs less than at JLC3DP with its $10
  // shipping, but its floor would read as text above JLC3DP's total, and the lid would stay at JLC3DP.
  assert.deepEqual(run([print("lid", 10)], {}, [], { JLC3DP: 10 }, { print: { ...rates.print, craftcloud: { ...rates.print.craftcloud, shippingUsd: "0" } } }),
    [8, "lid@Craftcloud"]);
  // The same on JLC3DP, the second print service in rates.json, at $0.40 a cm³: a 20 cm³ PA12 lid there, $8, costs less
  // than at Craftcloud, $6 and its $10 shipping, but its floor would read as text above Craftcloud's total. Each print
  // service's figure is checked, not the first one's alone.
  assert.deepEqual(run([print("lid", 20)], {}, [], { Craftcloud: 10 }, { print: { ...rates.print, jlc3dp: { ...rates.print.jlc3dp, usdPerCm3: 0.4, shippingUsd: "0" } } }),
    [10, "lid@JLC3DP"]);
  // Prices below 0, about minus twenty million dollars (catalog.json's checks refuse a shop's total of 0 or less): the
  // order at B costs a cent less than A's with each shop's shipping counted, but the bar the floors stop at, the least
  // total so far with six tenths of a cent and a billionth of it added, is 1.4 cents below that total, under B's floor.
  assert.deepEqual(run([part("p1")], { p1: [["A", -2e7], ["B", -2e7 + 0.01]] }, [], { A: 0.05, B: 0.03 }), [-19999997.96, "p1@B"]);
  // S sells the screw and nothing else, with its shipping the text "5": a total then reads as text too, with the figure
  // joined on its end, so as about the parts' and the lines' prices alone, and the quote refuses the order it keeps,
  // naming its total. B's order is two cents below A's as such, and its floor, which counts the 5, would be above A's
  // total: B's try would be left out, and the quote would name A's.
  assert.deepEqual(run([part("p1"), buy("b0")], { p1: [["A", 100], ["B", 100.02]] }, [["S", "b0", 1.5]], { A: 10, B: 1, S: "5" }),
    ["the quote came to $102.53: ship:S (S shipping) is priced at 5. Run sprue validate"]);
  // A bought line priced at about minus twenty million dollars: the bar the floors stop at is 1.4 cents below the
  // least total, and the order at B, a cent less than A's with each shop's shipping counted, falls above it.
  assert.deepEqual(run([part("p1"), buy("b0")], { p1: [["A", 100], ["B", 100.01]] }, [["Z", "b0", -2e7]], { A: 0.05, B: 0.03, Z: 0 }), [-19999897.96, "b0@Z", "p1@B"]);
  // A shop named as a property every object has, with no figure in catalog.json: shipping.valueOf is a function.
  assert.deepEqual(run([part("L1"), part("L2")], { L1: [["A", 11.9], ["B", 12.77]], L2: [["B", 20.22], ["valueOf", 19.06]] }, [], { A: 7.35 }),
    [33.83, "L1@B", "L2@valueOf"]);
  // A bought line with the board's id: priceWith charges no shipping for its shop.
  assert.deepEqual(run([board, print("case", 10), buy("pcb")], {}, [["JLC3DP", "pcb", 1]], { JLC3DP: 12, Craftcloud: 1 }),
    [25.5, "pcb@JLC3DP", "pcb@OSH Park", "case@Craftcloud"]);
  // Shipping or rates.print that is no object, or an entry of rates.print that is none (cli.ts passes catalog.json's
  // shipping and rates.json, so only a caller of quote() could): the quote is what it was, where reading the figures
  // would throw.
  const quotes = { p1: [at("A", "p1", 100), at("B", "p1", 101)] };
  const odd: [BomLine[], unknown, unknown][] = [
    [[part("p1")], { ...rates, shopQuotes: quotes, print: { ...rates.print, spare: null } }, { A: 10, B: 1 }],
    [[part("p1")], { ...rates, shopQuotes: quotes, print: undefined }, { A: 10, B: 1 }],
    [[{ ...print("P0", 10), spec: { material: "PETG", volumeCm3: 10 } } as BomLine], rates, undefined],
    // Shipping with no prototype, and a print service named constructor: priceWith reads the figures from a plain copy,
    // where its shipping is a function, and adds none for it, so the print is cheapest there ($4). The floors check the
    // figures in that copy too, and price every try, where the shipping itself has no figure for it.
    [[{ ...print("P0", 10), spec: { material: "PETG", volumeCm3: 10 } } as BomLine], { ...rates, print: {
      a: { ...rates.print.craftcloud, name: "Cheap", usdPerCm3: 0.3, minPerPartUsd: 1, shippingUsd: 10 },
      b: { ...rates.print.craftcloud, name: "Dear", usdPerCm3: 0.35, minPerPartUsd: 1, shippingUsd: 50 },
      c: { ...rates.print.craftcloud, name: "constructor", usdPerCm3: 0.4, minPerPartUsd: 1, shippingUsd: 7 } } }, Object.create(null)]];
  const totals: number[] = [];
  for (const [lines, r, shipping] of odd) {
    const go = () => quote({ slug: "lid", units: 1, lines }, none, r as FabRates, shipping as Record<string, number>);
    assert.deepEqual(go(), everyTry(go));
    totals.push(go().batchUsd);
  }
  assert.deepEqual(totals, [102, 102, 16.25, 4]);
  // No rates table at all: the quote throws as it does with every try priced, where it reads the shops' quotes.
  for (const r of [undefined, null]) {
    const go = () => { try { return quote({ slug: "lid", units: 1, lines: [] }, none, r as unknown as FabRates, {}); } catch (e) { return (e as Error).message; } };
    assert.deepEqual([go(), everyTry(go)], [`Cannot read properties of ${r} (reading 'shopQuotes')`, `Cannot read properties of ${r} (reading 'shopQuotes')`]);
  }
  // No shipping at all, a 20 cm³ PA12 case and a screw only Craftcloud sells: the order with the case at JLC3DP is the
  // dearer, and pricing it reads the shipping, so the quote throws, as with every try priced.
  const noShipping = () => {
    try {
      return quote({ slug: "lid", units: 1, lines: [print("case", 20), buy("b0")] },
        { slug: "lid", unsourced: [], lines: [{ lineId: "b0", offers: [sells("Craftcloud", "b0", 1)] }] } as Sourcing, rates, undefined as unknown as Record<string, number>, () => 1);
    } catch (e) { return (e as Error).message; }
  };
  assert.deepEqual([noShipping(), everyTry(noShipping)], ["Cannot read properties of undefined (reading 'JLC3DP')", "Cannot read properties of undefined (reading 'JLC3DP')"]);
});

test("the floors apply where the figures, prices, ids and names are as they must be: a comment in catalog.json's shipping, a fab named \"\" and totals in the quadrillions change no quote", () => {
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const sells = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  const buy = (id: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
  const run = (lines: BomLine[], quotes: Record<string, [string, number][]>, sold: [string, string, number][], shipping: Record<string, unknown>,
    shipsWith: Record<string, string> = {}) => {
    const ids = [...new Set(sold.map(([, id]) => id))];
    const offers = ids.map((id) => ({ lineId: id, offers: sold.filter(([, i]) => i === id).map(([s, i, usd]) => sells(s, i, usd)) }));
    let reads = 0;
    const sourcing = { slug: "lid", unsourced: [], get lines() { reads++; return offers; } } as unknown as Sourcing;
    const go = () => {
      reads = 0;
      const q = quote({ slug: "lid", units: 1, lines }, sourcing,
        { ...rates, shopQuotes: Object.fromEntries(Object.entries(quotes).map(([id, qs]) => [id, qs.map(([s, usd]) => at(s, id, usd))])) },
        shipping as Record<string, number>, undefined, { shipsWith });
      return { q, reads };
    };
    const floors = go(), every = everyTry(go);
    assert.deepEqual(floors.q, every.q);
    return { picked: [floors.q.batchUsd, ...floors.q.lines.filter((l) => !l.lineId.startsWith("ship:")).map((l) => `${l.lineId}@${l.supplier}`)], reads: [floors.reads, every.reads] };
  };
  // A key starting with "_" in catalog.json's shipping is a comment the commands skip, and no shop here is named so:
  // the floors leave out as many pricings as without it.
  const three = { p1: [["A", 100], ["B", 101], ["C", 103]], p2: [["A", 100], ["B", 99], ["C", 98]] } as Record<string, [string, number][]>;
  const plain = run([part("p1"), part("p2"), buy("b0")], three, [["Z", "b0", 1], ["A", "b0", 1.2]], { A: 10, B: 12, C: 9, Z: 4 });
  const noted = run([part("p1"), part("p2"), buy("b0")], three, [["Z", "b0", 1], ["A", "b0", 1.2]], { A: 10, B: 12, C: 9, Z: 4, _note: "B's from its rates" });
  assert.deepEqual([noted.picked, noted.reads, plain.reads], [plain.picked, [5, 9], [5, 9]]);
  // A fab named "" (catalog.json refuses an empty shop name): a try moving a part there is kept as an order with no
  // fab, as it was, though nothing rides there (past eight quoting shops, no set rebuilds it).
  const nine = ["D", "E", "F", "G", "H", "I"];
  assert.deepEqual(run([part("L0"), part("L1"), part("L2")], { L0: [["A", 10], ["", 10.5]], L1: [["B", 10], ["", 20]], L2: [["C", 5], ...nine.map((s): [string, number] => [s, 30])] },
    [], { A: 30, B: 1, C: 1, "": 2, ...Object.fromEntries(nine.map((s) => [s, 1])) }, { Z: "" }).picked, [29.5, "L0@", "L1@B", "L2@C"]);
  // Totals of two quadrillion dollars, where adding them up loses more than a cent: two orders cost the same, and the
  // one moving fewer lines is kept, as the bar the floors stop at rises with the total (a billionth of it).
  assert.deepEqual(run([part("L0"), part("L1")], { L0: [["B", 1e15], ["D", 1e15]], L1: [["C", 1e15], ["D", 1e15]] }, [], { B: 0.1, C: 0.3, D: 0.07 }).picked,
    [2e15, "L0@B", "L1@D"]);
});

test("a shop quoting a part with no shipping figure in catalog.json adds none, print service or not, and its floor counts none", () => {
  // Craftcloud's quote for the bracket comes to a dollar more than A's, and its total holds its shipping: with A's $5,
  // the order at Craftcloud is the cheaper. Its floor counts no shipping for it, not rates.json's $10.25 for its
  // prints, or it would be above the total of A's order and never priced.
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const go = () => quote(bom(part("p1")), none, { ...rates, shopQuotes: { p1: [at("A", "p1", 100), at("Craftcloud", "p1", 101)] } }, { A: 5 }, () => 1);
  const q = go();
  assert.deepEqual([q.batchUsd, q.lines.find((l) => l.lineId === "p1")!.supplier], [101, "Craftcloud"]);
  assert.deepEqual(q, everyTry(go));
});

test("a print service with no shipping figure in catalog.json: the floors count rates.json's, as priceWith does", () => {
  // P0 (10 cm³) is cheapest at JLC3DP before shipping and P1 (40 cm³) at Craftcloud, and catalog.json has no figure for
  // either service: rates.json's, $0 and $10.25. Both at JLC3DP come to $21.45 with the nut and N's shipping; both at
  // Craftcloud to $30.25, so that order's floor is above $21.45 and it is not priced: 2 pricings, against 3 (one read of
  // sourcing.lines each, and the quote's 3). Counting no shipping for Craftcloud, its floor would be $20, and it would be.
  const print = (id: string, volumeCm3: number) => ({ id, name: id, role: id, process: "print", qtyPerUnit: 1, spec: { material: "PA12", volumeCm3 }, file: `fab/${id}.stl` }) as BomLine;
  const nut = { id: "nut", name: "nut", role: "nut", process: "buy", qtyPerUnit: 1, spec: {}, mpn: "M-nut" } as unknown as BomLine;
  const offers = [{ lineId: "nut", offers: [{ supplier: "N", sku: "N-nut", mpn: "M-nut", url: "https://example.com/s", priceBreaks: [{ qty: 1, unitUsd: 1 }],
    stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" } as Offer] }];
  let reads = 0;
  const sourcing = { slug: "lid", unsourced: [], get lines() { reads++; return offers; } } as unknown as Sourcing;
  const go = () => {
    reads = 0;
    return { q: quote({ slug: "lid", units: 1, lines: [print("P0", 10), print("P1", 40), nut] }, sourcing, rates, { N: 1 }, () => 1), reads };
  };
  const floors = go(), every = everyTry(go);
  assert.deepEqual(floors.q, every.q);
  assert.deepEqual([floors.q.batchUsd, ...["P0", "P1"].map((id) => floors.q.lines.find((l) => l.lineId === id)!.supplier), floors.reads, every.reads],
    [21.45, "JLC3DP", "JLC3DP", 5, 6]);
});

test("a try with a fab nothing rides with is no order, and sets no least total for the floors", () => {
  // Nine shops quote the two parts, so the quote first tries each one with the base's shops and each with the base's
  // for the parts it did not quote, not every set of them (QUOTE_SHOPS). R2 rides with C, but sells and makes nothing
  // here: the try that moves p1 to C holds with nothing riding in C's parcel, so it is no order, though it is the
  // cheapest try of those ($101 + $50 + C's $1 + Y's $1 = $153), and sets no least total. The search past eight then
  // finds the set of C and Y, whose order holds those same lines with nothing riding: $153 (before it, the order kept
  // moved both parts to C, $162).
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const dear = ["D1", "D2", "D3", "D4", "D5", "D6"].map((s): [string, number] => [s, 500]);
  const quotes: Record<string, [string, number][]> = { p1: [["X", 100], ["C", 101], ...dear], p2: [["Y", 50], ["C", 60]] };
  const go = () => quote(bom(part("p1"), part("p2")), none,
    { ...rates, shopQuotes: Object.fromEntries(Object.entries(quotes).map(([id, qs]) => [id, qs.map(([s, usd]) => at(s, id, usd))])) },
    { X: 20, Y: 1, C: 1 }, () => 1, { shipsWith: { R2: "C" } });
  const q = go();
  assert.deepEqual([q.batchUsd, ...["p1", "p2"].map((id) => q.lines.find((l) => l.lineId === id)!.supplier)], [153, "C", "Y"]);
  assert.deepEqual(q, everyTry(go));
});

test("the floors count each bought line's cheapest offer rounded to the cent, as the order rounds it", () => {
  // Three bought lines at $0.0049 each, which the order rounds to $0.00 apiece: unrounded they would add $0.0147 to
  // every floor. The base (p at A: $10 and A's $0.5051, B's $0.00499) is priced first and comes to $10.51; p at B
  // ($10.50 and B's $0.00499) comes to $10.50, a cent less. Its floor, $10.50499, is within six tenths of a cent of the
  // base's total, so it is priced; with the three lines counted unrounded the floor would be $10.51969, above it, and
  // the cheaper order would never be priced.
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const buy = (id: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const sells = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  const ids = ["b0", "b1", "b2"];
  const go = () => quote(bom(part("p"), ...ids.map(buy)),
    { slug: "lid", unsourced: [], lines: ids.map((id) => ({ lineId: id, offers: [sells("B", id, 0.0049)] })) } as Sourcing,
    { ...rates, shopQuotes: { p: [at("A", "p", 10), at("B", "p", 10.5)] } }, { A: 0.5051, B: 0.00499 }, () => 1);
  const q = go();
  assert.deepEqual([q.batchUsd, q.lines.find((l) => l.lineId === "p")!.supplier, ...ids.map((id) => q.lines.find((l) => l.lineId === id)!.orderUsd)],
    [10.5, "B", 0, 0, 0]);
  assert.deepEqual(q, everyTry(go));
});

test("where orders cost the same to the cent, the floors keep the one every try priced keeps, and count no line the order does not buy", () => {
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const buy = (id: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const sells = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  const run = (quotes: Record<string, [string, number][]>, shipping: Record<string, number>, sold: [string, string, number][] = [], need: (l: BomLine) => number = () => 1) => {
    const ids = [...new Set(sold.map(([, id]) => id))];
    const sourcing = { slug: "lid", unsourced: [], lines: ids.map((id) => ({ lineId: id, offers: sold.filter(([, i]) => i === id).map(([s, i, usd]) => sells(s, i, usd)) })) } as unknown as Sourcing;
    const go = () => quote(bom(...Object.keys(quotes).map(part), ...ids.map(buy)), sourcing,
      { ...rates, shopQuotes: Object.fromEntries(Object.entries(quotes).map(([id, qs]) => [id, qs.map(([s, usd]) => at(s, id, usd))])) }, shipping, need);
    const q = go();
    assert.deepEqual(q, everyTry(go));
    return [q.batchUsd, ...q.lines.filter((l) => !l.lineId.startsWith("ship:")).map((l) => `${l.lineId}@${l.supplier}`)];
  };
  // All at B comes to $203.004 and all at C to $203.00, the same to the cent, each moving both parts: B's set comes
  // first among the tries and is kept, as with every try priced. C's floor is the lower, so C's is priced first: the
  // tries priced are compared in their own order, not in the order priced.
  const p = (a: number, b: number, c: number): [string, number][] => [["A", a], ["B", b], ["C", c]];
  assert.deepEqual(run({ p1: p(100, 101, 101), p2: p(100, 101, 101) }, { A: 50, B: 1.004, C: 1 }), [203, "p1@B", "p2@B"]);
  // All at C, $202.00, moves both parts; all at B, $202.00498, rounds to $202.00 and moves one, so it is kept. Its floor
  // is half a cent above C's total, under the bar six tenths of a cent above it: a total less than half a cent above
  // the least rounds to it, so the bar must not be below half a cent.
  const tie = { p1: [["A", 100], ["C", 100.5], ["B", 101]], p2: [["B", 100], ["C", 100.5]] } as Record<string, [string, number][]>;
  assert.deepEqual(run(tie, { A: 50, B: 1.00498, C: 1 }), [202, "p1@B", "p2@B"]);
  // With C shipping for $0.996, all at C comes to $201.996, still $202.00 once rounded: the bar is six tenths of a cent
  // above the least total as the order has it, rounded, so B's floor is under it. Six tenths of a cent above $201.996,
  // it would not be.
  assert.deepEqual(run(tie, { A: 50, B: 1.00498, C: 0.996 }), [202, "p1@B", "p2@B"]);
  // The same tie, B shipping for $1, with three bought lines at $0.004 from B or C: each is $0.00 in the order, so the
  // floors count each rounded to the cent, as the order does. Rounded once in all, they would add a cent to both floors
  // and leave B's above the bar.
  assert.deepEqual(run(tie, { A: 50, B: 1, C: 1 }, ["b0", "b1", "b2"].flatMap((id): [string, string, number][] => [["B", id, 0.004], ["C", id, 0.004]])),
    [202, "b0@B", "b1@B", "b2@B", "p1@B", "p2@B"]);
  // The same tie, with a screw only JLC3DP sells, which catalog.json has no figure for: every order pays rates.json's
  // $0 for it, and both floors count that, no more, so B's, $203, is not above the bar.
  assert.deepEqual(run(tie, { A: 50, B: 1, C: 1 }, [["JLC3DP", "b0", 1]]), [203, "b0@JLC3DP", "p1@B", "p2@B"]);
  // A bought line the order does not buy (cli.ts's orders A and B need none of a line the other one buys), sold only by Z
  // with its $20 shipping, and a nut Z and W sell, W with $1 shipping: Z is no shop every order buys from, and no floor
  // counts the line or Z's shipping, or the order at B ($101, $5, the nut and W's $1) would be left out for A's ($100,
  // $10, $1 and $1).
  assert.deepEqual(run({ p1: [["A", 100], ["B", 101]] }, { A: 10, B: 5, Z: 20, W: 1 }, [["Z", "b0", 1], ["Z", "b1", 1], ["W", "b1", 1]], (l) => (l.id === "b0" ? 0 : 1)),
    [108, "b1@W", "p1@B"]);
  // A bought line no shop sells (sourcing.json has no offer for it): every order leaves it unquoted, and no floor counts
  // it. The least of no offers would be no finite sum, every floor but the base's above its total, and the order at B
  // ($101 and B's $1) left out for A's ($100 and A's $10).
  const unsold = () => quote(bom(part("p1"), buy("b0")), { slug: "lid", unsourced: ["b0"], lines: [] },
    { ...rates, shopQuotes: { p1: [at("A", "p1", 100), at("B", "p1", 101)] } }, { A: 10, B: 1 }, () => 1);
  const q = unsold();
  assert.deepEqual([q.batchUsd, q.unquoted, q.lines.find((l) => l.lineId === "p1")!.supplier], [102, ["b0"], "B"]);
  assert.deepEqual(q, everyTry(unsold));
});

test("a floor that is no number is priced first, and the floors after it stay in order", () => {
  // N's quote for p1 is no number (catalog.json's checks refuse it), so the floors of the tries with p1 at N are none.
  // Sorted among the others as they are, they would leave the order at B ($73) before the one with p2 at D ($71), and
  // the loop would stop there.
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const quotes: Record<string, [string, number][]> = { p0: [["A", 10], ["B", 12], ["C", 12]], p1: [["A", 28], ["B", 28], ["N", NaN]], p2: [["C", 16], ["D", 21]] };
  const go = () => quote(bom(...Object.keys(quotes).map(part)), none,
    { ...rates, shopQuotes: Object.fromEntries(Object.entries(quotes).map(([id, qs]) => [id, qs.map(([s, usd]) => at(s, id, usd))])) },
    { A: 2, B: 1, C: 16, D: 10, N: 15 }, () => 1);
  const q = go();
  assert.deepEqual(q, everyTry(go));
  assert.deepEqual([q.batchUsd, ...q.lines.filter((l) => !l.lineId.startsWith("ship:")).map((l) => `${l.lineId}@${l.supplier}`)], [71, "p0@A", "p1@A", "p2@D"]);
});

test("a shop that alone sells a bought line is in every order: the floors count its shipping, but none for a line it sells another way, nor where a made line pays it or it rides", () => {
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const buy = (id: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const sells = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  const run = (quotes: [string, number][], shipping: Record<string, number>, sold: [string, string, number][], shipsWith: Record<string, string> = {}) => {
    const ids = [...new Set(sold.map(([, id]) => id))];
    const offers = ids.map((id) => ({ lineId: id, offers: sold.filter(([, i]) => i === id).map(([s, i, usd]) => sells(s, i, usd)) }));
    let reads = 0;
    const sourcing = { slug: "lid", unsourced: [], get lines() { reads++; return offers; } } as unknown as Sourcing;
    const go = () => {
      reads = 0;
      return { q: quote(bom(part("p1"), ...ids.map(buy)), sourcing, { ...rates, shopQuotes: { p1: quotes.map(([s, usd]) => at(s, "p1", usd)) } }, shipping, () => 1, { shipsWith }), reads };
    };
    const floors = go(), every = everyTry(go);
    assert.deepEqual(floors.q, every.q);
    return { picked: [floors.q.batchUsd, ...floors.q.lines.filter((l) => !l.lineId.startsWith("ship:")).map((l) => `${l.lineId}@${l.supplier}`)], reads: [floors.reads, every.reads] };
  };
  // Z and Y each alone sell a screw and ship for $30, and every order pays both: the floors of the orders at B and C
  // count $60 of their shipping and are above A's total, $172, so neither is priced. Counting only the dearest one,
  // $30, both would be. A pricing reads sourcing.lines once for each bought line, and the quote 6 times more: 1
  // pricing, against 3.
  const both = run([["A", 100], ["B", 101], ["C", 102]], { A: 10, B: 10, C: 10, Z: 30, Y: 30 }, [["Z", "b0", 1], ["Y", "b1", 1]]);
  assert.deepEqual(both, { picked: [172, "b0@Z", "b1@Y", "p1@A"], reads: [8, 12] });
  // Z alone sells the screw and sells the nut too, as W does, with $3 shipping: an order may buy the nut from Z, its
  // shipping paid for the screw, so the floors count Z's $30 once and nothing for the nut. Counting Z's again, or W's
  // $3, for the nut, the order at B ($101, B's $1, $2 of lines and Z's $30) would have a floor above A's total ($100,
  // A's $3, $2 and $30) and be left out.
  assert.deepEqual(run([["A", 100], ["B", 101]], { A: 3, B: 1, Z: 30, W: 3 }, [["Z", "b0", 1], ["Z", "b1", 1], ["W", "b1", 0.5]]).picked,
    [134, "b0@Z", "b1@Z", "p1@B"]);
  // Craftcloud alone sells the screw, and catalog.json has its shipping, $2: the floors count that, not rates.json's
  // $10.25 for its prints, or the order at B ($101, B's $5, the screw and $2) would have a floor above A's total.
  assert.deepEqual(run([["A", 100], ["B", 101]], { A: 10, B: 5, Craftcloud: 2 }, [["Craftcloud", "b0", 1]]).picked, [109, "b0@Craftcloud", "p1@B"]);
  // B alone sells the screw and quotes the part: at B, the order pays B's $12 shipping once. Counted again for the screw,
  // its floor would be above A's total ($100, A's $10, the screw and B's $12).
  assert.deepEqual(run([["A", 100], ["B", 101]], { A: 10, B: 12 }, [["B", "b0", 1]]).picked, [114, "b0@B", "p1@B"]);
  // Z alone sells the screw and rides with B: at B, the order pays no shipping for Z. Counted, B's floor would be above
  // A's total ($100, A's $9, the screw and Z's $30).
  assert.deepEqual(run([["A", 100], ["B", 105]], { A: 9, B: 5, Z: 30 }, [["Z", "b0", 1]], { Z: "B" }).picked, [111, "b0@Z", "p1@B"]);
});

test("shop names with a line break or a comma share no search: each set of quoting shops, and each search for the bought lines' shops, is its own", () => {
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const sells = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }) as Offer;
  const picked = (q: ReturnType<typeof quote>) => [q.batchUsd, ...q.lines.filter((l) => !l.lineId.startsWith("ship:")).map((l) => `${l.lineId}@${l.supplier}`)];
  // Each case is run with a shop named "a\nb" and again with one named "a,b" (catalog.json takes any text for a name).
  for (const AB of ["a\nb", "a,b"]) {
    // a, b and "a\nb" quote three parts: p0 is cheapest at "a\nb", then a; p1 at "a\nb", then b; p2 at a, then b. "a\nb"
    // ships for $30, a and b for $1: the cheapest order has p0 and p2 at a and p1 at b ($32), the set of a and b. Each set
    // of quoting shops is worked out once: known by its shops' names joined by line breaks, that set was the set of "a\nb"
    // alone, worked out first, and the quote kept p0 and p1 at "a\nb" ($59).
    const quotes: Record<string, [string, number][]> = { p0: [[AB, 9], ["a", 10]], p1: [[AB, 9], ["b", 10]], p2: [["a", 10], ["b", 10.5]] };
    const sets = () => quote(bom(...Object.keys(quotes).map(part)), none,
      { ...rates, shopQuotes: Object.fromEntries(Object.entries(quotes).map(([id, qs]) => [id, qs.map(([s, usd]) => at(s, id, usd))])) }, { [AB]: 30, a: 1, b: 1 }, () => 1);
    assert.deepEqual(picked(sets()), [32, "p0@a", "p1@b", "p2@a"]);
    assert.deepEqual(sets(), everyTry(sets));
    // "a\nb" rides with JLCPCB, and a and b with X2, a print service here: a try with each fab is priced again with a line
    // riding there, and the bought lines' shops are searched once for each weighing of them and set of shops riding.
    // Past twenty shops selling the bought lines (25 here), that search drops one shop at a time and keeps c1 for the
    // screw, where one pinned to a riding shop's offer finds the cheaper mix: the screw from a, riding with X2 ($42.70).
    // Known by the riding shops' names joined by line breaks, JLCPCB's set and X2's were one, and the fab whose try was
    // priced first set both: with every try priced JLCPCB's ($43.10), with the floors X2's.
    const svc = (name: string, usdPerCm3: number, minPerPartUsd: number) => ({ ...rates.print.craftcloud, name, usdPerCm3, minPerPartUsd, materials: undefined });
    const board = { id: "pcb", name: "PCB", role: "pcb", process: "pcb", qtyPerUnit: 1, spec: { layers: 2, widthMm: 50, heightMm: 40, thicknessMm: 1.6, finish: "HASL" } } as unknown as BomLine;
    const print = (id: string, volumeCm3: number) => ({ id, name: id, role: id, process: "print", qtyPerUnit: 1, spec: { material: "PLA", volumeCm3 }, file: `fab/${id}.stl` }) as BomLine;
    const buy = (id: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
    const D = Array.from({ length: 20 }, (_, i) => `D${i + 1}`);
    const riding = () => quote({ slug: "lid", units: 1, lines: [board, print("M", 10), print("N", 9), buy("scr"), buy("nut")] },
      { slug: "lid", unsourced: [], lines: [{ lineId: "scr", offers: [sells("c1", "scr", 1), sells("c2", "scr", 1.5), sells(AB, "scr", 2.5), sells("a", "scr", 3), sells("b", "scr", 3.5)] },
        { lineId: "nut", offers: D.map((s) => sells(s, "nut", 1)) }] },
      { ...rates, print: { x: svc("X", 0.1, 10), y: svc("Y", 1.1, 10.6), f: svc("X2", 1.15, 11.2) } },
      { X: 20, Y: 0, X2: 0, c1: 5, c2: 5, ...Object.fromEntries(D.map((s) => [s, 1])) }, () => 1, { shipsWith: { [AB]: "JLCPCB", a: "X2", b: "X2" } });
    const q = riding();
    assert.deepEqual([q.needsRider, ...picked(q)], ["X2", 42.7, "scr@a", "nut@D1", "pcb@OSH Park", "M@Y", "N@X2"]);
    assert.deepEqual(q, everyTry(riding));
  }
});

test("print services whose names hold a comma each break the ties of the quoting shops' ways for themselves", () => {
  // Each try's shops paid whatever the way (byTry) break the ties between a carrier's ways for that try. Known by the
  // names joined with commas, prints at "a" and "b" were the print at "a,b", and only the first of the two was kept.
  const part = (id: string) => ({ id, name: id, role: id, process: "cnc", qtyPerUnit: 1, spec: SPEC, file: `fab/${id}.step` }) as BomLine;
  const at = (shop: string, id: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-${id}`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: `fab/${id}.stl`, currency: "USD", usdPerEur: undefined });
  const print = (id: string, material: string) => ({ id, name: id, role: id, process: "print", qtyPerUnit: 1, spec: { material, volumeCm3: 10 }, file: `fab/${id}.stl` }) as BomLine;
  const buy = (id: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}` }) as unknown as BomLine;
  const svc = (name: string, usdPerCm3: number, materials?: string[]) => ({ name, url: "https://example.com/p", capturedAt: "2026-11-01", verified: false,
    leadDays: 5, usdPerCm3, minPerPartUsd: 0, shippingUsd: 0, ...(materials ? { materials } : {}) });
  const screw = { slug: "lid", unsourced: [], lines: [{ lineId: "b0", offers: [{ supplier: "r", sku: "r-b0", mpn: "M-b0", url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd: 1 }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" } as Offer] }] } as Sourcing;
  const of = (q: ReturnType<typeof quote>) => [q.batchUsd, ...q.lines.filter((l) => !l.lineId.startsWith("ship:")).map((l) => `${l.lineId}@${l.supplier}`)];
  // Print services "a" (PA12), "b" (PETG) and "a,b" (any plastic); r alone sells the screw and rides with C, which quotes
  // L1 and L2. Nine shops quote L2 at $5 (past eight, not every set of them is tried). With the prints at "a" and "b",
  // "a,b" ships nothing unless L2 stays there: only the ways worked out for that try give L2 to C, and save its $3 ($26).
  const D = ["d1", "d2", "d3", "d4", "d5", "d6", "d7"];
  const nine = () => quote(bom(part("L1"), part("L2"), print("P0", "PA12"), print("P1", "PETG"), buy("b0")), screw,
    { ...rates, print: { s0: svc("a", 0.5, ["PA12"]), s1: svc("b", 0.7, ["PETG"]), s2: svc("a,b", 0.6) },
      shopQuotes: { L1: [at("C", "L1", 5)], L2: [at("a,b", "L2", 5), at("C", "L2", 5), ...D.map((d) => at(d, "L2", 5))] } } as FabRates,
    { a: 1, b: 1, "a,b": 3, C: 1, r: 5, ...Object.fromEntries(D.map((d) => [d, 1])) }, () => 1, { shipsWith: { r: "C" } });
  assert.deepEqual(of(nine()), [26, "b0@r", "L1@C", "L2@C", "P0@a", "P1@b"]);
  assert.deepEqual(nine(), everyTry(nine));
  // Four quoting shops: C must take L1 or L2, $1 extra either way. With the prints at "a" and "b", "a" is paid whatever
  // the way, so the way moving one part, L2, is kept there: $30, as moving L1 does too, and of two orders that cost the
  // same the quote keeps the one moving fewer lines (two, not three).
  const four = () => quote(bom(part("L0"), part("L1"), part("L2"), print("P0", "PA12"), print("P2", "PETG"), buy("b0")), screw,
    { ...rates, print: { s0: svc("a", 0.6, ["PA12"]), s1: svc("b", 0.5, ["PETG"]), s2: svc("a,b", 0.5) },
      shopQuotes: { L0: [at("b", "L0", 5)], L1: [at("a", "L1", 6), at("C", "L1", 7)], L2: [at("C", "L2", 6), at("a,b", "L2", 5), at("b", "L2", 5)] } } as FabRates,
    { a: 1, b: 0, "a,b": 3, C: 0, r: 2 }, () => 1, { shipsWith: { r: "C" } });
  assert.deepEqual(of(four()), [30, "b0@r", "L0@b", "L1@a", "L2@C", "P0@a", "P2@b"]);
  assert.deepEqual(four(), everyTry(four));
});

test("a quoting shop whose total holds shipping keeps its $0 shipping line, with where it comes from", () => {
  const q = quote(bom(bracket), none, withQuotes(weerg()), { Weerg: 0 });
  const ship = q.lines.find((l) => l.lineId === "ship:Weerg");
  assert.ok(ship, "a ship:Weerg line");
  assert.equal(ship.orderUsd, 0);
  assert.match(ship.basis, /catalog\.json has no shippingBasis for this shop/);
  assert.equal(q.batchUsd, 526.43);

  // A 0 from riding in a fab's parcel (shipsWith) is not catalog.json's figure, so no line says it is, with or without
  // a figure of its own.
  const board = { id: "board", name: "Board", role: "pcb", process: "pcb", qtyPerUnit: 1, spec: { widthMm: 61, heightMm: 94, layers: 2 } } as BomLine;
  const notes = { shipsWith: { Weerg: "JLCPCB" }, read: ["Weerg"], basis: { Weerg: "€17.91 at Weerg's checkout" } };
  for (const shipping of [{ Weerg: 20 }, {}] as Record<string, number>[]) {
    const rode = quote(bom(bracket, board), none, withQuotes(weerg()), shipping, undefined, notes);
    assert.equal(rode.lines.find((l) => l.lineId === "board")?.supplier, "JLCPCB");
    assert.equal(rode.lines.find((l) => l.lineId === "ship:Weerg"), undefined, JSON.stringify(shipping));
    // The part says it rides, as a bought line does, and the build plan says to check out with the fab.
    const b = priced(rode)!;
    assert.equal(b.shipsWith, "JLCPCB");
    assert.match(b.basis, /; rides in the JLCPCB order's parcel, counted as no shipping of its own \(catalog\.json shipsWith, an estimate\)$/);
    assert.match(buildPlan({ product: "lid", brief: "a lid", units: 20 } as Request, { summary: "a lid" } as Design, bom(bracket, board),
      { checks: [], failed: 0, flagged: 0 } as unknown as Checks, rode, []),
      /Weerg ships in the JLCPCB parcel: order the Bracket in the same checkout as the JLCPCB order\./);
  }
  // A shop whose catalog.json shipping is 0 does not ride: its 0 is its own.
  assert.equal(priced(quote(bom(bracket, board), none, withQuotes(weerg()), { Weerg: 0 }, undefined, notes))!.shipsWith, undefined);
  // Nor does a print service whose rates.json shipping is 0 (JLC3DP): the bracket moved to JLCCNC for its own
  // shipping, not for the lid's.
  const at = (shop: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-B`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] }, { currency: "USD", usdPerEur: undefined });
  const lid = (material: string) => ({ id: "lid", name: "Lid", role: "case", process: "print", qtyPerUnit: 1, spec: { volumeCm3: 1, material }, file: "fab/lid.stl" }) as BomLine;
  const free = quote(bom(lid("PA12"), bracket), none, withQuotes(at("Weerg", 50), at("JLCCNC", 50.5)), { Weerg: 20, JLCCNC: 5 }, () => 1, { shipsWith: { JLC3DP: "JLCCNC" } });
  const l = free.lines.find((x) => x.lineId === "lid")!;
  assert.deepEqual([free.batchUsd, l.supplier, l.shipsWith, priced(free)!.supplier], [56.9, "JLC3DP", undefined, "JLCCNC"]);
  assert.doesNotMatch(l.basis, /rides in/);
  assert.match(priced(free)!.basis, /; chosen over Weerg \(\$50\.00\) because the order costs less with each shop's shipping counted$/);
  // Craftcloud's rates.json shipping is not 0: its print rides.
  const paid = quote(bom(lid("PETG"), bracket), none, withQuotes(at("Weerg", 50), at("JLCCNC", 50.5)), { Weerg: 20, JLCCNC: 5 }, () => 1, { shipsWith: { Craftcloud: "JLCCNC" } });
  assert.deepEqual(["Craftcloud", "JLCCNC"], [paid.lines.find((x) => x.lineId === "lid")!.supplier, paid.lines.find((x) => x.lineId === "lid")!.shipsWith]);
  // A shop rides whole: with JLC3DP's quote for the bracket in its order, its print at the rate rides too, though
  // rates.json's shipping for a print alone is 0, so the parcel holds every line of the shop.
  const whole = quote(bom(lid("PA12"), bracket, board), none, withQuotes(at("JLC3DP", 50)), {}, () => 1, { shipsWith: { JLC3DP: "JLCPCB" } });
  assert.deepEqual(["lid", "bracket"].map((id) => whole.lines.find((x) => x.lineId === id)).map((x) => [x!.supplier, x!.shipsWith]),
    [["JLC3DP", "JLCPCB"], ["JLC3DP", "JLCPCB"]]);
  // A shop riding with itself (catalog.json's checks refuse it) keeps its own shipping.
  assert.deepEqual(rideAlong({ JLC3DP: 8 }, { JLC3DP: "JLC3DP" }, new Set(["JLC3DP"])), { JLC3DP: 8 });
});

test("orders A and B each take their own count, as sprue quote splits a first-article run", () => {
  // As cli.ts quoteStage asks: order A the first 2 units' 4, order B what A did not buy.
  const a = quote(bom(bracket), none, withQuotes(weerg()), { Weerg: 20 }, () => 4);
  const got = priced(a)!.orderQty;
  const b = quote(bom(bracket), none, withQuotes(weerg()), { Weerg: 20 }, () => 41 - got);
  assert.deepEqual([priced(a)!.orderQty, priced(a)!.orderUsd, priced(b)!.orderQty, priced(b)!.orderUsd], [4, 133.98, 37, 495.73]);
  // A quote for the whole batch only: order A buys it all, and order B needs none.
  const only = withQuotes(weerg({ priceBreaks: [{ qty: 41, shopTotal: 471.5, unitUsd: 12.83975 }] }));
  const a1 = priced(quote(bom(bracket), none, only, { Weerg: 20 }, () => 4))!;
  assert.deepEqual([a1.needQty, a1.orderQty], [4, 41]);
  assert.equal(priced(quote(bom(bracket), none, only, { Weerg: 20 }, () => 41 - a1.orderQty)), undefined);
});

test("a shop's quote prices only its own part as it is now: another file, an earlier spec or another shop than the pin is no price", () => {
  const unpriced = (l: BomLine, ...offers: Offer[]) => {
    assert.deepEqual(quote(bom(l), none, withQuotes(...offers), { Weerg: 20 }).unquoted, ["bracket"], l.id);
    return whyUnpriced(l, withQuotes(...offers));
  };
  // Planted: the quote of another part.
  assert.match(unpriced(bracket, weerg({}, { part: "fab/lid.stl" })), /\(Weerg Q-1 is a quote for fab\/lid\.stl, not bracket's fab\/bracket\.stl\)/);
  // Planted: the spec changed since the shop quoted it, by key, then and now; the order of the keys is no change.
  const harder = { ...bracket, spec: { ...SPEC, material: "aluminium 7075-T6" } };
  assert.match(unpriced(harder, weerg()), /\(Weerg Q-1 was quoted for bom\.json's spec as it was \(material "aluminium 6061-T6", now "aluminium 7075-T6"\)\)/);
  const finished = { ...bracket, spec: { ...SPEC, finish: "anodised" } };
  assert.match(unpriced(finished, weerg()), /finish none, now "anodised"/);
  assert.equal(priced(quote(bom({ ...bracket, spec: { features: SPEC.features, material: SPEC.material } }), none, withQuotes(weerg()), { Weerg: 20 }))?.supplier, "Weerg");
  // Planted: a pin keeps only its shop's quotes, with nothing to fall back on.
  const jlc = weerg({ supplier: "JLCCNC", sku: "J-9" });
  assert.match(unpriced({ ...bracket, pin: { supplier: "Weerg" } }, jlc), /^bom\.json pins it to Weerg, and catalog\.json holds no quote from it that prices it: Sprue prices a CNC part/);
  assert.equal(priced(quote(bom({ ...bracket, pin: { supplier: "JLCCNC" } }), none, withQuotes(weerg(), jlc), { Weerg: 20, JLCCNC: 20 }))?.supplier, "JLCCNC");
  // A file sprue cad does not export can't be held to a quote.
  assert.match(unpriced({ ...bracket, file: "parts/bracket.step" }, weerg()), /^its file \(parts\/bracket\.step\) is not written in bom\.json as fab\/<part>\.step or \.stl, the path a shop's quote is held to/);
  assert.deepEqual([quotedFile(bracket), quotedFile({ file: "fab/top.stl" }), quotedFile({ file: "parts/x.step" })], ["fab/bracket.stl", "fab/top.stl", undefined]);
  // bom.json's path made regular, never looked up on disk: ./fab/x.step and fab//x.step are fab/x.step; a path out of
  // the product, or one only the disk resolves, is no file a quote can be held to.
  assert.deepEqual(["./fab/bracket.step", "fab//bracket.step", "fab/./bracket.stl", "fab/../fab/bracket.step", "fab\\bracket.step"].map((file) => quotedFile({ file })),
    Array(5).fill("fab/bracket.stl"));
  assert.deepEqual(["/home/x/fab/bracket.step", "../fab/bracket.step", "fab/sub/bracket.step", "fab/bracket.stp"].map((file) => quotedFile({ file })), Array(4).fill(undefined));
  assert.equal(priced(quote(bom({ ...bracket, file: "./fab/bracket.step" }), none, withQuotes(weerg()), { Weerg: 20 }))?.supplier, "Weerg");
});

test("an offer with no shopQuote prices no CNC part, and a shop's quote prices no plastic print", () => {
  // Planted: the offer the old hand-off had a person write, as a bought line, left on the made one.
  const plain: Offer = { supplier: "Weerg", sku: "Q-1", url: "https://www.weerg.com/x", priceBreaks: [{ qty: 41, unitUsd: 12.84 }], stock: "unknown", leadDays: 9, source: "snapshot", capturedAt: "2026-11-16" };
  assert.deepEqual(quote(bom(bracket), none, withQuotes(plain), {}).unquoted, ["bracket"]);
  assert.match(whyUnpriced(bracket, withQuotes(plain)), /^catalog\.json's offers for it \(offers\.bracket\) hold no shop's quote Sprue can read: .*, with the "shopQuote" its ORDER\.md gives$/);
  assert.match(whyUnpriced(bracket, rates), /^catalog\.json holds no shop's quote for it: Sprue prices a CNC part only from a shop's quote/);
  // A PETG print stays priced from rates.json, whatever catalog.json holds for it.
  const shell: BomLine = { id: "shell", name: "Shell", role: "case", process: "print", qtyPerUnit: 1, spec: { material: "PETG", volumeCm3: 5 }, file: "fab/shell.stl" } as BomLine;
  const opts = fabOptions(shell, 1, { ...rates, shopQuotes: { shell: [weerg({}, { part: "fab/shell.stl", spec: shell.spec })] } });
  assert.ok(opts.length && opts.every((o) => o.mode === "estimate" && !o.shopQuote), JSON.stringify(opts));
  // Which lines are priced from a shop's quote: CNC, sheet metal and a print in metal not made at home.
  const kinds: [Partial<BomLine>, boolean][] = [[{ process: "cnc" }, true], [{ process: "sheet" }, true], [{ process: "print", spec: { material: "AlSi10Mg" } }, true],
    [{ process: "print", spec: { material: "AlSi10Mg" }, pin: { supplier: "home" } }, false], [{ process: "print", spec: { material: "PETG" } }, false], [{ process: "pcb" }, false], [{ process: "buy" }, false]];
  for (const [l, want] of kinds) assert.equal(quotedPart({ ...bracket, spec: {}, ...l } as BomLine), want, JSON.stringify(l));
});

test("a shop's quote's shop with no shipping figure is named, print service or not", () => {
  // Planted: Weerg with no figure in catalog.json, which would count its shipping as $0 without a word.
  const q = quote(bom(bracket), none, withQuotes(weerg()), {});
  assert.deepEqual(q.noShipping, ["Weerg"]);
  assert.equal(q.lines.some((l) => l.lineId === "ship:Weerg"), false);
  // Planted: a print in metal quoted at JLC3DP, whose rates.json shipping ($0) is for its plastic prints.
  const hinge: BomLine = { id: "hinge", name: "Hinge", role: "hinge", process: "print", qtyPerUnit: 1, spec: { material: "AlSi10Mg", process: "SLM" }, file: "fab/hinge.stl" } as BomLine;
  const jlc = weerg({ supplier: "JLC3DP", sku: "M-1", priceBreaks: [{ qty: 20, shopTotal: 300, unitUsd: 16.7475 }] }, { part: "fab/hinge.stl", spec: hinge.spec });
  const m = quote(bom(hinge), none, { ...rates, shopQuotes: { hinge: [jlc] } }, {});
  assert.deepEqual([m.lines[0].supplier, m.noShipping], ["JLC3DP", ["JLC3DP"]]);
  // Craftcloud's rates.json shipping is for its plastic prints too: none is added for a quoted part.
  const cc = weerg({ supplier: "Craftcloud", sku: "C-1", priceBreaks: [{ qty: 20, shopTotal: 300, unitUsd: 16.7475 }] }, { part: "fab/hinge.stl", spec: hinge.spec });
  const c = quote(bom(hinge), none, { ...rates, shopQuotes: { hinge: [cc] } }, {});
  assert.deepEqual([c.noShipping, c.lines.some((l) => l.lineId === "ship:Craftcloud")], [["Craftcloud"], false]);
});

test("catalog.json says how a shop's quote is recorded wrong, each in its own words", () => {
  const problems = (o: Offer | Record<string, unknown>) => catalogProblems({ shipping: { Weerg: 20 }, offers: { bracket: [o] } }).problems;
  const at = "offers.bracket[0] (Weerg Q-1)";
  assert.deepEqual(problems(weerg()), []);
  // Planted: euros typed as dollars, the shop's €471.50 written as $11.50 a piece.
  assert.deepEqual(problems(weerg({ priceBreaks: [{ qty: 41, shopTotal: 471.5, unitUsd: 11.5 }] })),
    [`${at}: priceBreaks[0] is 41 at $11.50 a piece, $471.50, but the shop's €471.50 for 41 at $1.1165 a euro (shopQuote.usdPerEur) is $526.43. If €471.50 is the shop's total for 41, write "unitUsd": 12.83975; if $11.50 a piece is right, the shop's total for 41 is €422.30: write "shopTotal": 422.30`]);
  // Planted: one sum written twice. Either the shop's €11.50 a piece went in as its total for 41 (and the unitUsd the
  // other message asks for would price the order at a 41st of what it costs), or the whole order went in as unitUsd:
  // only the shop's quote tells which, so both are named.
  assert.deepEqual(problems(weerg({ priceBreaks: [{ qty: 41, shopTotal: 11.5, unitUsd: 12.83975 }] })),
    [`${at}: priceBreaks[0] gives one sum twice, €11.50 as shopTotal and $12.83975 as the price a piece: look at the shop's quote. If €11.50 is its total for 41, unitUsd was written as the whole order in dollars: write "unitUsd": 0.313165; if €11.50 is its price a piece, shopTotal must be its total for 41, before shipping: write "shopTotal": 471.50`]);
  assert.deepEqual(problems(weerg({ priceBreaks: [{ qty: 41, shopTotal: 471.5, unitUsd: 526.43 }] })),
    [`${at}: priceBreaks[0] gives one sum twice, €471.50 as shopTotal and $526.43 as the price a piece: look at the shop's quote. If €471.50 is its total for 41, unitUsd was written as the whole order in dollars: write "unitUsd": 12.83975; if €471.50 is its price a piece, shopTotal must be its total for 41, before shipping: write "shopTotal": 19331.50`]);
  // At 1.1165 a euro and 1 piece no euro total comes to $10.01, so the message names no shopTotal it would refuse.
  assert.deepEqual(problems(weerg({ priceBreaks: [{ qty: 1, shopTotal: 89.7, unitUsd: 10.01 }] })),
    [`${at}: priceBreaks[0] is 1 at $10.01 a piece, $10.01, but the shop's €89.70 for 1 at $1.1165 a euro (shopQuote.usdPerEur) is $100.15. If €89.70 is the shop's total for 1, write "unitUsd": 100.15005; no total in euros comes to $10.01 a piece, so the unitUsd is the one to change`]);
  assert.deepEqual(problems(weerg({ priceBreaks: [{ qty: 1, shopTotal: 8.97, unitUsd: 10.01 }] })).length, 1);
  // A price a piece is shown as written, not rounded to the cent away from the figures beside it.
  assert.match(problems(weerg({ priceBreaks: [{ qty: 1, shopTotal: 50, unitUsd: 100.485 }] }))[0], /is 1 at \$100\.485 a piece, \$100\.49, but/);
  // Planted: the shop's total filled in and unitUsd left a placeholder 0: no shopTotal over 0 comes to $0.00 a piece,
  // so the message names none (it would be refused too).
  assert.deepEqual(problems(weerg({ priceBreaks: [{ qty: 3, shopTotal: 90, unitUsd: 0 }] })),
    [`${at}: priceBreaks[0] is 3 at $0.00 a piece, $0.00, but the shop's €90.00 for 3 at $1.1165 a euro (shopQuote.usdPerEur) is $100.49. If €90.00 is the shop's total for 3, write "unitUsd": 33.495; no total in euros over 0 comes to $0.00 a piece, so the unitUsd is the one to change`]);
  assert.doesNotMatch(problems(weerg({ priceBreaks: [{ qty: 1, shopTotal: 90, unitUsd: 0.001 }] }, { currency: "USD", usdPerEur: undefined }))[0], /"shopTotal": 0\.00/);
  // Planted: a placeholder 0 before the shop has quoted would price the part free.
  assert.deepEqual(problems(weerg({ priceBreaks: [{ qty: 41, shopTotal: 0, unitUsd: 0 }] })),
    [`${at}: priceBreaks[0].shopTotal must be the shop's total for 41 pieces, over 0, before shipping, as its page showed it, not 0: leave the offer out until the shop has quoted`]);
  // A unit price rounded to the cent passes where the exact one ends in half a cent, either way and in binary floats:
  // €90 for 3 at 1.1165 is $33.495 a piece, $250.10 for 4 is $62.525.
  for (const unitUsd of [33.5, 33.49]) assert.deepEqual(problems(weerg({ priceBreaks: [{ qty: 3, shopTotal: 90, unitUsd }] })), [], `${unitUsd}`);
  for (const unitUsd of [62.53, 62.52]) assert.deepEqual(problems(weerg({ priceBreaks: [{ qty: 4, shopTotal: 250.1, unitUsd }] }, { currency: "USD", usdPerEur: undefined })), [], `${unitUsd}`);
  // A unit price rounded to the cent passes; the order's total typed as a unit price does not.
  assert.deepEqual(problems(weerg({ priceBreaks: [{ qty: 41, shopTotal: 471.5, unitUsd: 12.84 }] })), []);
  assert.deepEqual(problems(weerg({ priceBreaks: [{ qty: 41, shopTotal: 500, unitUsd: 12.3 }] }, { currency: "USD", usdPerEur: undefined })),
    [`${at}: priceBreaks[0] is 41 at $12.30 a piece, $504.30, but the shop's $500.00 for 41 is $12.195122 a piece. If $500.00 is the shop's total for 41, write "unitUsd": 12.195122; if $12.30 a piece is right, the shop's total for 41 is $504.30: write "shopTotal": 504.30`]);
  const one = (o: Offer | Record<string, unknown>) => { const p = problems(o); assert.equal(p.length, 1, p.join("\n")); return p[0]; };
  const q = (quoted: Record<string, unknown>) => weerg({}, quoted as never);
  assert.equal(one(weerg({ shopQuote: "x" as never })), `${at}: shopQuote must be { part, sha256, spec, currency, usdPerEur, vat, expires, shipsFrom, readFor }, as the part's ORDER.md gives it, not "x"`);
  assert.match(one(q({ quoteNo: 1 })), /shopQuote has a field nothing reads \("quoteNo"; the fields are part, sha256, spec, currency, usdPerEur, vat, expires, shipsFrom, readFor\)$/);
  // The country its partner ships from, where the quote says: text, or left out.
  assert.deepEqual([problems(q({ shipsFrom: "Germany" })), problems(q({ shipsFrom: "the Netherlands" }))], [[], []]);
  for (const shipsFrom of ["", "  ", 49, null, ["Germany"], {}])
    assert.equal(one(q({ shipsFrom })), `${at}: shopQuote.shipsFrom must be the country the shop's quote says the part ships from, in English ("Germany", "China"), or where its totals are from partners in different countries, one for each count ({"1": "Germany", "10": "China"}), not ${JSON.stringify(shipsFrom)}: leave it out where the quote does not say`, JSON.stringify(shipsFrom));
  // Or one for each count it gives one for, keyed by a count priceBreaks quotes (4, 37 and 41), each a country.
  assert.deepEqual(problems(q({ shipsFrom: { "4": "Germany", "41": "China" } })), []);
  // A key starting with "_" is a comment, as anywhere in catalog.json: skipped, so a map of comments alone gives no count.
  assert.deepEqual(problems(q({ shipsFrom: { _note: "per count, from the quote's page", "4": "Germany" } })), []);
  assert.equal(one(q({ shipsFrom: { _note: "Germany" } })), `${at}: shopQuote.shipsFrom must be the country the shop's quote says the part ships from, in English ("Germany", "China"), or where its totals are from partners in different countries, one for each count ({"1": "Germany", "10": "China"}), not {"_note":"Germany"}: leave it out where the quote does not say`);
  for (const k of ["country", "5", "04", "4.0", " 4", "1"])
    assert.equal(one(q({ shipsFrom: { [k]: "Germany" } })), `${at}: shopQuote.shipsFrom is keyed by ${JSON.stringify(k)}, which is not a count priceBreaks quotes (4, 37, 41): key each country by the count it is for`, k);
  // A key that is no count and a value that is no country: each said, so one pass shows both.
  assert.deepEqual(problems(q({ shipsFrom: { "5": "not stated" } })), [
    `${at}: shopQuote.shipsFrom is keyed by "5", which is not a count priceBreaks quotes (4, 37, 41): key each country by the count it is for`,
    `${at}: shopQuote.shipsFrom["5"] must be the country the shop's quote says the part ships from, in English ("Germany", "China") for 5, not "not stated": leave the count out where the quote does not say`]);
  // A break whose qty is no whole count is no count to key by, whatever else is said of it.
  const half = problems(weerg({ priceBreaks: [{ qty: 4.5, shopTotal: 45, unitUsd: 10 }] }, { shipsFrom: { "4.5": "Germany" } }));
  assert.ok(half.includes(`${at}: shopQuote.shipsFrom is keyed by "4.5", which is not a count priceBreaks quotes (none): key each country by the count it is for`), half.join("\n"));
  for (const c of ["", "not stated", "EU", 7, null, { "4": "Germany" }])
    assert.equal(one(q({ shipsFrom: { "4": "Germany", "37": c } })), `${at}: shopQuote.shipsFrom["37"] must be the country the shop's quote says the part ships from, in English ("Germany", "China") for 37, not ${JSON.stringify(c)}: leave the count out where the quote does not say`, JSON.stringify(c));
  // The day it was read and the last day it holds: each a day on the calendar, the last not before the first.
  for (const expires of [undefined, "", "16/12/2026", "2026-12-32", "2026-02-29", "2026-12-16T00:00:00Z", 20261216, "not given"])
    assert.match(one(q({ expires })), /shopQuote\.expires must be the last day the shop's quote holds, as its page says \(YYYY-MM-DD\), or "not stated", not /, String(expires));
  assert.equal(one(q({ expires: "2026-11-15" })), `${at}: shopQuote.expires, 2026-11-15, is before capturedAt, 2026-11-16, the day the quote was read: write the last day the shop's quote says it holds`);
  for (const expires of ["2026-11-16", "2028-02-29", "not stated"]) assert.deepEqual(problems(q({ expires })), [], expires);
  for (const capturedAt of ["16 Nov 2026", "2026-11-31", "2026-11-16T09:00"])
    assert.equal(one(weerg({ capturedAt })), `${at}: a shop's quote's capturedAt must be the day you read it (YYYY-MM-DD), not ${JSON.stringify(capturedAt)}`);
  // A capturedAt that is no text at all is said once, as any offer's is, and the last day is not held to it.
  assert.deepEqual(problems(weerg({ capturedAt: "" })), [`${at}: capturedAt must be text, not ""`]);
  assert.match(one(q({ part: "fab/bracket.step" })), /shopQuote\.part must be the part's STL in fab\/ \(fab\/<part>\.stl\), as its ORDER\.md gives it, not "fab\/bracket\.step"$/);
  assert.match(one(q({ sha256: "a5707be7fcb5" })), /shopQuote\.sha256 must be the 64 hex digits its ORDER\.md gives for the part's STL, not "a5707be7fcb5"$/);
  assert.match(one(q({ spec: "6061" })), /shopQuote\.spec must be bom\.json's spec for the line as the shop priced it/);
  assert.match(one(q({ currency: "eur" })), /shopQuote\.currency must be "EUR" or "USD", the currency of the shop's totals, not "eur"$/);
  assert.match(one(q({ usdPerEur: undefined })), /a quote in euros needs shopQuote\.usdPerEur, .* between 0\.5 and 2, not nothing$/);
  assert.match(one(q({ usdPerEur: 11.165 })), /a quote in euros needs shopQuote\.usdPerEur/);
  assert.match(one(weerg({ priceBreaks: [{ qty: 41, shopTotal: 500, unitUsd: 500 / 41 }] }, { currency: "USD" })), /a quote in dollars takes no shopQuote\.usdPerEur: drop it$/);
  assert.match(one(q({ vat: "maybe" })), /shopQuote\.vat must be "excluded", "included" or "not stated", as the shop's quote shows its totals, not "maybe"$/);
  assert.match(one(weerg({ source: "api" })), /a shop's quote is read by a person, so its source is "snapshot" .* or "estimate" .*, not "api"$/);
  assert.match(one(weerg({ packSize: 10 })), /a shop's quote prices the pieces it was asked for, so it takes no packSize: drop it$/);
  // One mistake, one problem: not also the plain offer's own words for its source or packSize.
  assert.match(one(weerg({ source: undefined })), /a shop's quote is read by a person, so its source is "snapshot" .* or "estimate" .*, not nothing$/);
  assert.match(one(weerg({ packSize: 0 })), /so it takes no packSize: drop it$/);
  assert.match(one(weerg({ priceBreaks: [] })), /priceBreaks must list at least one \{ qty, unitUsd, shopTotal \}, not \[\]$/);
  assert.match(one(weerg({ priceBreaks: [{ qty: 37, unitUsd: 13.398 }] })), /priceBreaks\[0\]\.shopTotal must be the shop's total for 37 pieces, over 0, before shipping, as its page showed it, not nothing: leave the offer out until the shop has quoted$/);
  assert.match(one(weerg({ priceBreaks: [{ qty: 4, shopTotal: 120, unitUsd: 33.495 }, { qty: 4, shopTotal: 120, unitUsd: 33.495 }] })), /priceBreaks give two prices for 4: keep the one the shop's quote shows$/);
  const bare: Offer = { ...weerg(), shopQuote: undefined, priceBreaks: [{ qty: 41, shopTotal: 471.5, unitUsd: 12.84 }] };
  assert.match(one(bare), /priceBreaks\[0\] has shopTotal, which only a shop's quote for a made part \(an offer with its "shopQuote"\) reads: drop it, or add the shopQuote$/);
});

test("catalog.json's notes: a CNC part's quote is read, an offer with no shopQuote on it and a shopQuote on a bought line are not", () => {
  const screw = { id: "scr", name: "Screw", role: "fastener", process: "buy", qtyPerUnit: 4, spec: {} } as BomLine;
  const lid = { id: "lid", name: "Lid", role: "case", process: "print", qtyPerUnit: 1, spec: { material: "PETG" }, file: "fab/lid.stl" } as BomLine;
  const plain = { ...weerg(), shopQuote: undefined, priceBreaks: [{ qty: 41, unitUsd: 12.84 }] };
  const notes = (offers: Record<string, unknown[]>) => catalogProblems({ shipping: {}, offers }, "catalog.json", bom(bracket, screw, lid)).notes;
  assert.deepEqual(notes({ bracket: [weerg()] }), []);
  assert.deepEqual(notes({ bracket: [plain] }), ["catalog.json: offers.bracket[0] (Weerg Q-1) has no shopQuote, so the quote prices nothing from it: bracket is made (cnc), and Sprue prices it only from a shop's quote recorded as fab/order/bracket/ORDER.md shows"]);
  assert.deepEqual(notes({ scr: [{ ...weerg(), priceBreaks: [{ qty: 4, shopTotal: 1, unitUsd: 0.279125 }] }] }), ["catalog.json: offers.scr[0] (Weerg Q-1) has a shopQuote, which only a CNC, sheet-metal or metal-printed part's quote carries, and scr is bought: the quote reads it as a plain offer, held to no file"]);
  assert.deepEqual(notes({ lid: [plain] }), ["catalog.json: offers for lid, which is made (print), not bought, so nothing reads them"]);
});

test("a shop's quote held until a day before today has lapsed, once each, from the one order or order A or B", () => {
  const line = (lineId: string, supplier: string, sku: string, expires?: string): QuoteLine => ({ lineId, supplier, sku, mode: "snapshot",
    orderQty: 1, orderUsd: 10, leadDays: 9, basis: "",
    ...(expires === undefined ? {} : { shopQuote: { part: `fab/${lineId}.stl`, sha256: SHA, currency: "USD" as const, vat: "excluded" as const, expires, total: 10, read: "2026-11-01" } }) });
  const quotes = {
    lines: [line("bracket", "Weerg", "Q-1", "2026-11-16"), line("plate", "JLCCNC", "J-1", "not stated"), line("cap", "Mouser", "M-1")],
    phases: [{ lines: [line("bracket", "Weerg", "Q-1", "2026-11-16"), line("bracket", "Weerg", "Q-0", "2026-11-10"), line("plate", "Laserboost", "L-1", "2026-11-17")] }],
  };
  // The last day it holds is the day itself: lapsed only from the day after.
  assert.deepEqual(lapsedQuotes(quotes, "2026-11-16"), [{ supplier: "Weerg", sku: "Q-0", lineId: "bracket", expires: "2026-11-10" }]);
  assert.deepEqual(lapsedQuotes(quotes, "2026-11-17"), [{ supplier: "Weerg", sku: "Q-1", lineId: "bracket", expires: "2026-11-16" },
    { supplier: "Weerg", sku: "Q-0", lineId: "bracket", expires: "2026-11-10" }]);
  assert.equal(lapsedQuotes(quotes, "2026-11-18").length, 3);
  // One quote number for two parts, as a shop quotes a cart at once, has lapsed for each.
  assert.deepEqual(lapsedQuotes({ lines: [line("bracket", "JLCCNC", "J-1", "2020-01-31"), line("plate", "JLCCNC", "J-1", "2020-01-31")] }, "2026-11-17")
    .map((x) => x.lineId), ["bracket", "plate"]);
  // No clock: the hand-off's page view, written on no day, has none.
  assert.deepEqual(lapsedQuotes(quotes, ""), []);
  // A quotes.json edited by hand, with no day there, is not read as one.
  assert.deepEqual(lapsedQuotes({ lines: [line("bracket", "Weerg", "Q-1", 20261110 as never), line("plate", "JLCCNC", "J-1", "2026-11-1")] }, "2026-11-18"), []);
});

test("a read shipping figure is said to be a checkout's only for a shop with a shop's quote in catalog.json, picked here or not", () => {
  const screw = { id: "scr", name: "Screw", role: "fastener", process: "buy", qtyPerUnit: 4, spec: {} } as BomLine;
  const sold = (supplier: string): Sourcing => ({ slug: "lid", unsourced: [], lines: [{ lineId: "scr", offers: [{ supplier, sku: "B-1",
    url: "https://example.com/b", priceBreaks: [{ qty: 1, unitUsd: 0.1 }], stock: 1000, leadDays: 3, source: "snapshot", capturedAt: "2026-11-16" }] }] });
  const basis = (q: ReturnType<typeof quote>, shop: string) => q.lines.find((l) => l.lineId === `ship:${shop}`)?.basis;
  const ship = { Bolts: 8.95, Weerg: 20 }, said = { Bolts: "flat $8.95 on its shipping page", Weerg: "€17.91 at the checkout to Milan" };
  const read = quote(bom(bracket, screw), sold("Bolts"), withQuotes(weerg()), ship, undefined, { read: ["Bolts", "Weerg"], basis: said });
  assert.equal(basis(read, "Bolts"), "flat order shipping read from the shop's published rates (catalog.json shippingRead): flat $8.95 on its shipping page");
  assert.equal(basis(read, "Weerg"), "shipping read at the shop's checkout or from its published rates (catalog.json shippingRead): €17.91 at the checkout to Milan");
  const est = quote(bom(bracket, screw), sold("Bolts"), withQuotes(weerg()), ship, undefined, { basis: said });
  assert.equal(basis(est, "Bolts"), "estimate, not read from the shop's rates: flat $8.95 on its shipping page");
  assert.equal(basis(est, "Weerg"), "estimate, not read from the shop's checkout or its rates: €17.91 at the checkout to Milan");
  // Planted: JLCCNC's quote takes the bracket and Weerg sells only the screw. Weerg's figure, read at its checkout for
  // its quote, is worded so all the same: the one order and orders A and B word one figure one way.
  const jlccnc = weerg({ supplier: "JLCCNC", sku: "J-1", priceBreaks: [{ qty: 41, shopTotal: 100, unitUsd: 100 / 41 }] }, { currency: "USD", usdPerEur: undefined });
  const other = quote(bom(bracket, screw), sold("Weerg"), withQuotes(weerg(), jlccnc), { Weerg: 20, JLCCNC: 20 }, undefined, { read: ["Weerg"], basis: said });
  assert.deepEqual(["bracket", "scr"].map((id) => other.lines.find((l) => l.lineId === id)?.supplier), ["JLCCNC", "Weerg"]);
  assert.equal(basis(other, "Weerg"), "shipping read at the shop's checkout or from its published rates (catalog.json shippingRead): €17.91 at the checkout to Milan");
});

test("past twenty shops selling the bought lines, made lines a try with no fab has need no line riding: a pick prices as on the page", () => {
  // qp is quoted by A at $10 and JLCCNC at $11, and R's offers ride in JLCCNC's parcel. Twenty-one shops sell l1 and
  // l2, so each search drops one shop at a time. With qp at JLCCNC it keeps X's l1 and Y's l2, $38; the search for a
  // line riding (R's l1 pinned) finds $33. But a try with no fab has qp at JLCCNC too, and needs nothing riding: the
  // quote is $38 and needs no line riding, so the page searches a pick as sprue pick does (with one, it kept a line
  // riding on every pick: $34 for Z's l1, where sprue pick quotes $30, Z's l2 too).
  const qp = { id: "qp", name: "qp", role: "qp", process: "cnc", qtyPerUnit: 1, spec: SPEC, file: "fab/qp.step" } as BomLine;
  const buy = (id: string, pin?: string) => ({ id, name: id, role: id, process: "buy", qtyPerUnit: 1, spec: {}, mpn: `M-${id}`, ...(pin ? { pin: { supplier: pin } } : {}) }) as unknown as BomLine;
  const sells = (supplier: string, id: string, unitUsd: number) => ({ supplier, sku: `${supplier}-${id}`, mpn: `M-${id}`, url: "https://example.com/s",
    priceBreaks: [{ qty: 1, unitUsd }], stock: 100, leadDays: 3, source: "snapshot", capturedAt: "2026-11-22" }) as Offer;
  const at = (shop: string, usd: number) => weerg({ supplier: shop, sku: `${shop}-qp`, priceBreaks: [{ qty: 1, shopTotal: usd, unitUsd: usd }] },
    { part: "fab/qp.stl", currency: "USD", usdPerEur: undefined });
  const far = Array.from({ length: 17 }, (_, k) => `F${k + 1}`);
  const sourcing = { slug: "lid", unsourced: [], lines: [
    { lineId: "l1", offers: [sells("X", "l1", 1), sells("Z", "l1", 2), sells("R", "l1", 6)] },
    { lineId: "l2", offers: [sells("Y", "l2", 1), sells("Z", "l2", 2), sells("R", "l2", 6), ...far.map((s) => sells(s, "l2", 50))] }] } as Sourcing;
  const shipping = { A: 7, JLCCNC: 5, X: 10, Y: 10, Z: 10, R: 5, ...Object.fromEntries(far.map((s) => [s, 1])) };
  const run = (pin?: string) => {
    const q = quote({ slug: "lid", units: 1, lines: [qp, buy("l1", pin), buy("l2")] }, sourcing, { ...rates, shopQuotes: { qp: [at("A", 10), at("JLCCNC", 11)] } },
      shipping, () => 1, { shipsWith: { R: "JLCCNC" } });
    return [q.batchUsd, ...["qp", "l1", "l2"].map((id) => q.lines.find((x) => x.lineId === id)?.supplier), q.needsRider];
  };
  assert.deepEqual(run(), [38, "JLCCNC", "X", "Y", undefined]);
  assert.deepEqual(run("Z"), [30, "JLCCNC", "Z", "Z", undefined]);
});
