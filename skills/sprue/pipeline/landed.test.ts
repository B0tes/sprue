// The euro figures landed in Italy (landed.ts): fx.json and what it refuses, the carts the quote makes, and each
// cart's low and high figures, worked out here by hand. The words are handoff.ts's, tested in handoff.test.ts.
//   node --test skills/sprue/pipeline/landed.test.ts

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadRates } from "./explore.ts";
import { cartsOf, cents, DUTY_EUR, euCountry, FEE_EUR, FX_OLD_DAYS, fxAge, ITALY, landed, LOW_VALUE_EUR, loadFx, NEAR_EUR, PREFERENTIAL, preferentialCountry, QUOTED, riderRule, sameCountry, sellerIoss, takesThe, toEur, uninverted, USD_PER_EUR, VAT_IT, type Cart, type Fx } from "./landed.ts";
import type { QuoteLine, Quotes } from "./types.ts";

const FX: Fx = { usdPerEur: 1.25, date: "2026-11-06", source: "test", url: "https://example.org/rate", read: "2026-11-09" };
/** To the cent, as landed.ts gives each figure. */
const c2 = (n: number) => Math.round(n * 100) / 100;
const near = (a: number, b: number, what = "") => assert.ok(Math.abs(a - b) < 1e-9, `${what} ${a} is not ${b}`);
const nearAll = (a: [number, number] | undefined, b: [number, number], what = "") => {
  assert.ok(a, `${what} has no figures`);
  near(a[0], c2(b[0]), `${what} low`);
  near(a[1], c2(b[1]), `${what} high`);
};
const q = (lineId: string, supplier: string, orderUsd: number, orderQty = 1): QuoteLine =>
  ({ lineId, supplier, sku: lineId, mode: "estimate", orderQty, orderUsd, leadDays: 1, basis: "test" });
const quotes = (lines: QuoteLine[], phases?: { name: string; lines: QuoteLine[] }[]): Quotes =>
  ({ slug: "rig", units: 1, lines, batchUsd: 0, perUnitUsd: 0, longestLeadDays: 0, unquoted: [],
    ...(phases ? { phases: phases.map((p) => ({ ...p, units: 1, batchUsd: 0, perUnitUsd: 0, longestLeadDays: 0, unquoted: [] })) } : {}) }) as unknown as Quotes;

test("fx.json: the ECB's rate, read on or after its day, and every field Sprue needs", () => {
  const fx = loadFx();
  assert.ok(fx.usdPerEur > 0.5 && fx.usdPerEur < 2, `${fx.usdPerEur} is not a dollar rate to the euro`);
  assert.ok(fx.read >= fx.date);
  assert.match(fx.url, /^https:\/\/www\.ecb\.europa\.eu\//);
  assert.equal(fxAge(fx, fx.read) >= 0, true);
});

test("fx.json Sprue can't use is refused, saying which field", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sprue-fx-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const good = { ...FX };
  const rate = /usdPerEur is not a number of dollars to the euro \(0\.5 to 2\)/;
  const cases: [string, unknown, RegExp][] = [
    ["not JSON", "{", /can't be read/],
    ["null", null, /it is not an object/],
    ["a rate in quotes", { ...good, usdPerEur: "1.1" }, rate],
    ["a rate of 0", { ...good, usdPerEur: 0 }, rate],
    ["a rate below 0", { ...good, usdPerEur: -1.1 }, rate],
    ["euros to the dollar, the rate upside down", { ...good, usdPerEur: 0.4 }, rate],
    ["a rate in cents", { ...good, usdPerEur: 111.65 }, rate],
    ["just under the floor", { ...good, usdPerEur: 0.4999 }, rate],
    ["just over the ceiling", { ...good, usdPerEur: 2.0001 }, rate],
    ["no date", { ...good, date: undefined }, /date is not a day/],
    ["a month 13", { ...good, date: "2026-13-01" }, /date is not a day/],
    ["30 February", { ...good, date: "2026-02-30" }, /date is not a day/],
    ["a date with a time", { ...good, date: "2026-11-06T00:00" }, /date is not a day/],
    ["read not a day", { ...good, read: "9 Nov" }, /read is not a day/],
    ["read before its day", { ...good, read: "2026-11-05" }, /read is before date/],
    ["an http page", { ...good, url: "http://www.ecb.europa.eu/" }, /url is not an https page/],
    ["no source", { ...good, source: " " }, /source is empty/],
  ];
  for (const [name, body, why] of cases) {
    const f = join(dir, `${name}.json`);
    writeFileSync(f, typeof body === "string" ? body : JSON.stringify(body));
    assert.throws(() => loadFx(f), (e: Error) => e.message.startsWith("pipeline/fx.json") && why.test(e.message), name);
  }
  assert.throws(() => loadFx(join(dir, "none.json")), /pipeline\/fx\.json can't be read/);
  // The bounds themselves, and a rate read on its own day, are taken.
  for (const ok of [good, { ...good, usdPerEur: USD_PER_EUR[0] }, { ...good, usdPerEur: USD_PER_EUR[1] }, { ...good, read: good.date }]) {
    writeFileSync(join(dir, "ok.json"), JSON.stringify(ok));
    assert.deepEqual(loadFx(join(dir, "ok.json")), ok);
  }
});

test("fxAge counts whole days from the rate's day, across a month and a clock change", () => {
  assert.equal(fxAge(FX, "2026-11-06"), 0);
  assert.equal(fxAge(FX, "2026-11-09"), 3);
  assert.equal(fxAge(FX, "2026-12-07"), FX_OLD_DAYS);
  assert.equal(fxAge({ ...FX, date: "2026-03-28" }, "2026-03-30"), 2);
  assert.equal(fxAge({ ...FX, date: "2026-10-24" }, "2026-10-26"), 2);
});

test("a rule for each print service rates.json prices, and JLC3DP's US tax as rates.json counts it", () => {
  const print = loadRates().print;
  for (const s of Object.values(print)) assert.ok(ITALY[s.name], `${s.name} (rates.json) has no rule for Italy`);
  // landed.ts divides by the tax rates.json multiplies by: the two must stay the same number.
  const note = (print as Record<string, { _note?: string }>).jlc3dp._note ?? "";
  assert.match(note, /x 1\.40 for the 40% US advance tax/);
  assert.equal(ITALY.JLC3DP.usTax, 1.4);
  assert.equal(ITALY.JLC3DP.from, "outside");
  assert.equal(ITALY.JLC3DP.ddp, true);
  assert.equal(ITALY.Craftcloud.from, "either");
  assert.ok(ITALY.Craftcloud.allIn);
});

test("carts: one a shop, or one a shop and an order, with its shipping and what rides in it; only the parts handed off", () => {
  assert.deepEqual(cartsOf(undefined, new Set(["a"])), []);
  const lines = [q("top", "Craftcloud", 6), q("bot", "Craftcloud", 6), q("ship:Craftcloud", "Craftcloud", 10.25), q("nut", "Craftcloud", 1),
    q("jig", "JLC3DP", 1.4), { ...q("pin", "JLCMC", 3), shipsWith: "JLC3DP" }, { ...q("pin0", "JLCMC", 0, 0), shipsWith: "JLC3DP" },
    q("feet", "home printer", 0.5), q("gone", "JLC3DP", 0, 0)];
  const carts = cartsOf(quotes(lines), new Set(["top", "bot", "jig", "gone"]));
  assert.deepEqual(carts, [
    { shop: "Craftcloud", order: undefined, ids: ["top", "bot"], partsUsd: 12, lines: [{ id: "top", usd: 6 }, { id: "bot", usd: 6 }], shipUsd: 10.25, shipBasis: "test", riders: [] },
    { shop: "JLC3DP", order: undefined, ids: ["jig"], partsUsd: 1.4, lines: [{ id: "jig", usd: 1.4 }], shipUsd: undefined, shipBasis: undefined, riders: [{ id: "pin", supplier: "JLCMC", usd: 3 }] },
  ]);
  // A quote split in two: each order is a parcel of its own, with its own shipping.
  const split = quotes(lines, [{ name: "A", lines: [q("top", "Craftcloud", 6), q("ship:Craftcloud", "Craftcloud", 10.25)] },
    { name: "B", lines: [q("top", "Craftcloud", 30, 5), q("bot", "Craftcloud", 12, 2), q("ship:Craftcloud", "Craftcloud", 11)] }]);
  assert.deepEqual(cartsOf(split, new Set(["top", "bot"])), [
    { shop: "Craftcloud", order: "A", ids: ["top"], partsUsd: 6, lines: [{ id: "top", usd: 6 }], shipUsd: 10.25, shipBasis: "test", riders: [] },
    { shop: "Craftcloud", order: "B", ids: ["top", "bot"], partsUsd: 42, lines: [{ id: "top", usd: 30 }, { id: "bot", usd: 12 }], shipUsd: 11, shipBasis: "test", riders: [] },
  ]);
  // A cart with no shipping line says none.
  assert.equal(cartsOf(quotes([q("top", "Craftcloud", 6)]), new Set(["top"]))[0].shipUsd, undefined);
});

test("Craftcloud: from the EU the parts alone up to parts and shipping with VAT; from outside, the duty and the fee for 1 to n items", () => {
  const c: Cart = { shop: "Craftcloud", ids: ["top", "bot"], partsUsd: 12, shipUsd: 10.25, riders: [] };
  const x = landed(c, FX), parts = 12 / 1.25, ship = 10.25 / 1.25;
  near(x.parts, parts, "parts");
  near(x.ship!, ship, "ship");
  assert.equal(x.small, true);
  assert.equal(x.near, false);
  assert.deepEqual(x.items, [1, 2]);
  nearAll(x.eu, [parts, (parts + ship) * 1.22], "eu");
  nearAll(x.outside, [parts + 3 + 2, (parts + ship + 3 * 2) * 1.22 + 2 * 1.22 * 2], "outside");
  // The keypad's cart at the ECB's rate of 2026-11-06, to the cent, as its README shows it: each $6.00 part is €5.37
  // (5.374), and the cart's parts are the two, €10.74, not $12.00 converted at once (€10.75).
  const k = landed({ ...c, lines: [{ id: "top", usd: 6 }, { id: "bot", usd: 6 }] }, { ...FX, usdPerEur: 1.1165 });
  assert.equal(toEur(6, { ...FX, usdPerEur: 1.1165 }), 5.37);
  assert.deepEqual([k.parts, k.ship!, k.parts + k.ship!, ...k.eu!, ...k.outside!].map((n) => n.toFixed(2)), ["10.74", "9.18", "19.92", "10.74", "24.30", "15.74", "36.50"]);
  // One part: one item, whatever its tariff sub-heading.
  const one = landed({ ...c, ids: ["top"] }, FX);
  assert.deepEqual(one.items, [1, 1]);
  nearAll(one.outside, [parts + DUTY_EUR + FEE_EUR, (parts + ship + DUTY_EUR) * (1 + VAT_IT) + FEE_EUR * (1 + VAT_IT)], "one part");
});

test("every figure is to the cent, so a total shown is the sum of the figures shown", () => {
  // $1.12 twice at 1.1165 is €1.0031 twice, shown €1.00 each: their total shows €2.00, not the €2.01 the raw sum rounds to.
  const x = landed({ shop: "Craftcloud", ids: ["a"], partsUsd: 1.12, shipUsd: 1.12, riders: [] }, { ...FX, usdPerEur: 1.1165 });
  assert.equal(c2(1.12 / 1.1165 * 2).toFixed(2), "2.01");
  assert.equal(x.parts, 1);
  assert.equal(x.ship, 1);
  for (const n of [x.parts, x.ship!, ...x.eu!, ...x.outside!]) assert.equal(Math.round(n * 100) / 100, n, `${n} is not to the cent`);
  assert.equal((x.parts + x.ship!).toFixed(2), "2.00");
  assert.equal(x.eu![1], 2.44);
  // A cart's parts are the sum of its lines' figures as each part's sheet shows them.
  const two = landed({ shop: "Craftcloud", ids: ["a", "b"], partsUsd: 2.24, lines: [{ id: "a", usd: 1.12 }, { id: "b", usd: 1.12 }], riders: [] }, { ...FX, usdPerEur: 1.1165 });
  assert.equal(two.parts, 2);
  assert.equal(landed({ shop: "Craftcloud", ids: ["a", "b"], partsUsd: 2.24, riders: [] }, { ...FX, usdPerEur: 1.1165 }).parts, 2.01, "without lines, the parts as one");
  // Riders too, each to the cent.
  assert.equal(landed({ shop: "JLC3DP", ids: ["a"], partsUsd: 1.4, riders: [{ id: "p", supplier: "JLCMC", usd: 1.12 }, { id: "q", supplier: "JLCMC", usd: 1.12 }] }, { ...FX, usdPerEur: 1.1165 }).riders, 2);
});

test("a half cent rounds up, though binary floats hold it a hair below", () => {
  assert.equal(13.75 * 1.22 * 100 < 1677.5, true, "the float this guards against");
  assert.equal(cents(16.775), 16.78);
  assert.equal(cents(2.135), 2.14);
  assert.equal(cents(1.005), 1.01);
  assert.equal(cents(0.004999), 0);
  const one = { ...FX, usdPerEur: 1 };
  assert.equal(landed({ shop: "Craftcloud", ids: ["a"], partsUsd: 13.75, riders: [] }, one).eu![1], 16.78);
  // JLC3DP parts of €1.75 (with the US tax, $2.45): VAT at checkout €2.135, €2.14, and the duty and fee on top.
  assert.equal(landed({ shop: "JLC3DP", ids: ["a"], partsUsd: 2.45, riders: [] }, one).outside![0], 7.14);
});

test("JLC3DP: the US tax taken off, VAT at its checkout and the duty and fee on top, with VAT at the high; shipping only where the quote counts it", () => {
  const x = landed({ shop: "JLC3DP", ids: ["a", "b", "c"], partsUsd: 14, riders: [] }, FX), parts = 14 / 1.4 / 1.25;
  near(x.parts, parts, "parts");
  assert.equal(x.ship, undefined, "the quote counts no shipping for it");
  assert.equal(x.eu, undefined, "it ships from China");
  assert.deepEqual(x.items, [1, 3]);
  // High: the duty and the fee with 22% VAT, as when JLC charges them at checkout (DDP): €3.66 and €2.44 an item.
  nearAll(x.outside, [parts * 1.22 + 3 + 2, parts * 1.22 + 3 * 1.22 * 3 + 2 * 1.22 * 3], "outside");
  // catalog.json's shipping for it, when the quote counts it, is in the VAT the checkout collects.
  const shipped = landed({ shop: "JLC3DP", ids: ["a"], partsUsd: 14, shipUsd: 5, riders: [] }, FX);
  near(shipped.ship!, 4, "ship");
  nearAll(shipped.outside, [(parts + 4) * 1.22 + 5, (parts + 4) * 1.22 + 3 * 1.22 + 2 * 1.22], "shipped");
});

test("what rides in the parcel counts toward €150 and the items, not toward the figures", () => {
  const c: Cart = { shop: "JLC3DP", ids: ["a", "b"], partsUsd: 14, riders: [{ id: "pin", supplier: "JLCMC", usd: 5 }, { id: "nut", supplier: "JLCMC", usd: 2.5 }] };
  const x = landed(c, FX), alone = landed({ ...c, riders: [] }, FX);
  near(x.riders, 6);
  near(x.value, x.parts + 6);
  assert.deepEqual(x.items, [2, 4]);
  assert.deepEqual(alone.items, [1, 2]);
  near(x.outside![0], c2(x.parts * 1.22 + 2 * 5), "two items at the least: the made parts and what rides with them");
  // Riders worth enough push the parcel over €150: no figure from outside the EU.
  const heavy = landed({ ...c, riders: [{ id: "pin", supplier: "JLCMC", usd: 180 }] }, FX);
  assert.equal(heavy.small, false);
  assert.equal(heavy.outside, undefined);
});

test("€150: up to it the €3 duty and IOSS; over it, no figure from outside the EU, the EU one still; within €20, near", () => {
  const at = (eur: number) => landed({ shop: "Craftcloud", ids: ["a"], partsUsd: eur * FX.usdPerEur, shipUsd: 10, riders: [] }, FX);
  assert.equal(at(LOW_VALUE_EUR).value, 150);
  assert.equal(at(LOW_VALUE_EUR).small, true);
  assert.ok(at(LOW_VALUE_EUR).outside);
  const over = at(LOW_VALUE_EUR + 0.01);
  assert.equal(over.small, false);
  assert.equal(over.outside, undefined);
  assert.ok(over.eu);
  // Within €20 at a reading: at a rate that leaves VAT out (JLC3DP's, without its US tax), the price as it is.
  const jlc = (eur: number) => landed({ shop: "JLC3DP", ids: ["a"], partsUsd: eur * FX.usdPerEur * 1.4, riders: [] }, FX);
  for (const [eur, isNear] of [[129.99, false], [130, true], [150, true], [170, true], [170.01, false]] as const)
    assert.equal(jlc(eur).near, isNear, `€${eur}`);
  assert.equal(NEAR_EUR, 20);
  // At Craftcloud's rate, whose shop's price holds VAT where it applies, a price counts as not saying: first as holding
  // Italy's 22%, then as not, as it does riding in another's parcel. €170.01 is €139.35 at the first, so it is near;
  // €160 is €131.15 at the first and over €150 at the second, so it may be over and gets no figure from outside.
  assert.deepEqual([at(LOW_VALUE_EUR).valueLow, at(170.01).valueLow, at(170.01).near], [122.95, 139.35, true]);
  const straddle = at(160);
  assert.deepEqual([straddle.valueLow, straddle.value, straddle.small, straddle.near, straddle.outside], [131.15, 160, false, true, undefined]);
  // JLC3DP's value is its parts without the US tax: $200 with it is €114.29, under €150.
  assert.equal(landed({ shop: "JLC3DP", ids: ["a"], partsUsd: 200, riders: [] }, FX).small, true);
  assert.equal(landed({ shop: "JLC3DP", ids: ["a"], partsUsd: 270, riders: [] }, FX).small, false);
});

test("a price at Craftcloud's rate counts toward €150 as not saying, in its own cart as riding in another's parcel", () => {
  // $61 is €48.80: first as holding Italy's 22%, €40.00, then as it is, as Craftcloud's own price holds VAT where it applies.
  const own = landed({ shop: "Craftcloud", ids: ["lid"], partsUsd: 61, lines: [{ id: "lid", usd: 61 }], riders: [] }, FX);
  assert.deepEqual([own.valueLow, own.value], [40, 48.8]);
  // The same price riding in JLC3DP's parcel adds the same two readings to it.
  const host = { shop: "JLC3DP", ids: ["jig"], partsUsd: 14, lines: [{ id: "jig", usd: 14 }], riders: [] };
  const alone = landed(host, FX), riding = landed({ ...host, riders: [{ id: "lid", supplier: "Craftcloud", usd: 61 }] }, FX);
  assert.deepEqual([riding.valueLow, riding.value], [alone.value + 40, alone.value + 48.8]);
  // JLC3DP's rate leaves VAT out (its own price adds it at checkout): its cart counts as it is, at one reading.
  assert.deepEqual([alone.valueLow, alone.value], [undefined, 8]);
});

test("a shop with no rule: its figure in euros, and nothing Sprue can't stand behind", () => {
  const x = landed({ shop: "Acme Prints", ids: ["a", "b"], partsUsd: 25, shipUsd: 5, riders: [] }, FX);
  assert.equal(x.rule, undefined);
  near(x.parts, 20);
  near(x.ship!, 4);
  assert.equal(x.eu, undefined);
  assert.equal(x.outside, undefined);
});

test("a made part whose shop rides in another cart's parcel counts there, as its own line has it, and its cart is no parcel of its own", () => {
  const held = { part: "fab/bracket.stl", sha256: "0".repeat(64), vat: "excluded" as const, expires: "2026-12-16", read: "2026-11-16" };
  // The bracket, Weerg's €90 quote, rides in the lid's JLC3DP parcel; the lid's rate holds JLC3DP's 40% US tax.
  const bracket = { ...q("bracket", "Weerg", 100.49, 3), shipsWith: "JLC3DP", shopQuote: { ...held, currency: "EUR" as const, usdPerEur: 1.1165, total: 90 } };
  const [lid, own] = cartsOf(quotes([q("lid", "JLC3DP", 1.4), bracket]), new Set(["lid", "bracket"]));
  assert.deepEqual(lid.riders, [{ id: "bracket", supplier: "Weerg", usd: 100.49, quoted: true, eur: 90, usdPerEur: 1.1165, vat: "excluded" }]);
  const x = landed(lid, FX);
  assert.equal(x.riders, 90);
  assert.deepEqual(x.items, [2, 2]);
  assert.equal(own.ridesWith, "JLC3DP");
  // The other way round, the lid rides in Weerg's parcel at its rate less the US tax, and its own cart is not landed.
  const lidRides = { ...q("lid", "JLC3DP", 1.4), shipsWith: "Weerg" };
  const [w, l] = cartsOf(quotes([{ ...bracket, shipsWith: undefined }, lidRides]), new Set(["lid", "bracket"]));
  assert.deepEqual(w.riders, [{ id: "lid", supplier: "JLC3DP", usd: 1.4, usTax: 1.4 }]);
  assert.equal(landed(w, FX).riders, toEur(1, FX));
  const y = landed(l, FX);
  assert.equal(l.ridesWith, "Weerg");
  assert.ok(y.rule, "JLC3DP's rule");
  assert.deepEqual([y.eu, y.outside], [undefined, undefined]);
  // A made part the quote does not price (not in ids) rides in no cart, as it has none.
  assert.deepEqual(cartsOf(quotes([q("lid", "JLC3DP", 1.4), bracket]), new Set(["lid"]), new Set(["lid", "bracket"]))[0].riders, []);
});

test("a parcel inside another's counts in the one that carries them all, and every line of a riding shop rides", () => {
  // The bracket (JLCCNC) rides in Weerg's parcel, which rides in JLC3DP's: both count in the JLC3DP cart, whose
  // parcel is then over €150, and neither of theirs is landed.
  const chain = cartsOf(quotes([q("lid", "JLC3DP", 1.4), { ...q("bracket", "JLCCNC", 200, 3), shipsWith: "Weerg" }, { ...q("plate", "Weerg", 40), shipsWith: "JLC3DP" }]),
    new Set(["lid", "bracket", "plate"]));
  const at = (carts: Cart[], shop: string) => carts.find((c) => c.shop === shop)!;
  assert.deepEqual(at(chain, "JLC3DP").riders.map((x) => x.id).sort(), ["bracket", "plate"]);
  assert.deepEqual([at(chain, "JLC3DP").ridesWith, at(chain, "Weerg").riders, at(chain, "Weerg").ridesWith, at(chain, "JLCCNC").ridesWith], [undefined, [], "JLC3DP", "JLC3DP"]);
  const x = landed(at(chain, "JLC3DP"), FX);
  assert.deepEqual([x.small, x.outside], [false, undefined]);
  // One line of a shop says it rides (its quote) and one does not (its print at the rate): the shop's cart rides, and
  // the carrier's parcel holds both.
  const mixed = cartsOf(quotes([q("lid", "JLC3DP", 140), { ...q("hook", "JLC3DP", 50), shipsWith: "Craftcloud" }, q("cap", "Craftcloud", 20)]), new Set(["lid", "hook", "cap"]));
  assert.deepEqual([at(mixed, "Craftcloud").riders.map((x) => x.id).sort(), at(mixed, "JLC3DP").ridesWith], [["hook", "lid"], "Craftcloud"]);
  // Round a loop (catalog.json's checks refuse it), each shop is its own parcel, not in none.
  const loop = cartsOf(quotes([{ ...q("lid", "JLC3DP", 1.4), shipsWith: "Weerg" }, { ...q("plate", "Weerg", 40), shipsWith: "JLC3DP" }]), new Set(["lid", "plate"]));
  assert.deepEqual(loop.map((c) => [c.shop, c.ridesWith, c.riders.length]), [["JLC3DP", undefined, 0], ["Weerg", undefined, 0]]);
  // As is a shop riding into a loop.
  const tail = cartsOf(quotes([{ ...q("cap", "Craftcloud", 20), shipsWith: "JLC3DP" }, { ...q("lid", "JLC3DP", 1.4), shipsWith: "Weerg" }, { ...q("plate", "Weerg", 40), shipsWith: "JLC3DP" }]),
    new Set(["cap", "lid", "plate"]));
  assert.deepEqual(tail.map((c) => [c.shop, c.ridesWith, c.riders.length]), [["Craftcloud", undefined, 0], ["JLC3DP", undefined, 0], ["Weerg", undefined, 0]]);
});

test("a part priced from a shop's quote: no print rate's rule but its shop's, no US tax taken off, and a quote in euros is the shop's own total", () => {
  const held = { part: "fab/hook.stl", sha256: "0".repeat(64), vat: "excluded" as const, expires: "2026-12-16", read: "2026-11-16" };
  // Planted: JLC3DP's quote for a 316L print, $125 for 1. JLC3DP's rule (its rate holds a 40% US tax, its parcel comes
  // from outside the EU) is of its print rate, not of what it quoted: €100.00, not $125 / 1.40 converted.
  const usdQuote = { ...q("hook", "JLC3DP", 125), shopQuote: { ...held, currency: "USD" as const, total: 125 } };
  const [c] = cartsOf(quotes([usdQuote]), new Set(["hook"]));
  assert.deepEqual(c.lines, [{ id: "hook", usd: 125, quoted: true, vat: "excluded" }]);
  const x = landed(c, FX);
  assert.equal(x.quoted, true);
  assert.equal(x.rule, undefined);
  assert.equal(x.landing, QUOTED.JLC3DP);
  assert.deepEqual(x.held, ["excluded"]);
  assert.equal(x.parts, 100);
  assert.equal(x.eu, undefined);
  // From China, a €100.00 parcel with no shipping counted: VAT at checkout, the duty and the fee on top.
  nearAll(x.outside, [100 * 1.22 + 3 + 2, 100 * 1.22 + (3 + 2) * 1.22], "outside");
  // Weerg's quote in euros, €90.00 for 3, is $100.49 at the rate recorded with it: in euros it is €90.00 again, not
  // $100.49 at fx.json's rate.
  const eurQuote = { ...q("bracket", "Weerg", 100.49, 3), shopQuote: { ...held, part: "fab/bracket.stl", currency: "EUR" as const, usdPerEur: 1.1165, total: 90 } };
  const [w] = cartsOf(quotes([eurQuote, q("ship:Weerg", "Weerg", 20)]), new Set(["bracket"]));
  assert.deepEqual(w.lines, [{ id: "bracket", usd: 100.49, quoted: true, eur: 90, usdPerEur: 1.1165, vat: "excluded" }]);
  const y = landed(w, FX);
  assert.equal(y.parts, 90);
  // Its shipping, read at Weerg's checkout in euros and recorded in dollars at the quote's rate, goes back at that
  // rate: €17.91, not $20 at fx.json's.
  assert.equal(y.ship, 17.91);
  assert.equal(y.shipRate, 1.1165);
  // From Weerg, in Italy: 22% on the parts, which its quote gives without VAT, and the shipping as recorded up to with
  // 22% on it; nothing from outside the EU.
  nearAll(y.eu, [90 * 1.22 + 17.91, (90 + 17.91) * 1.22], "Weerg");
  assert.equal(y.outside, undefined);
  // Two quotes in euros at two rates: no one rate is the shipping's, so it is fx.json's.
  const other = { ...q("lid", "Weerg", 55.4, 2), shopQuote: { ...held, part: "fab/lid.stl", currency: "EUR" as const, usdPerEur: 1.108, total: 50 } };
  const z = landed(cartsOf(quotes([eurQuote, other, q("ship:Weerg", "Weerg", 20)]), new Set(["bracket", "lid"]))[0], FX);
  assert.equal(z.parts, 140);
  assert.equal(z.ship, 16);
  assert.equal(z.shipRate, undefined);
  nearAll(z.eu, [140 * 1.22 + 16, (140 + 16) * 1.22], "two rates");
  // Where catalog.json records the rate the shipping was converted at (shippingUsdPerEur, on its line as usdPerEur), its
  // euros go back at that rate, whatever the quotes' rates: €17.91 at quotes of two rates, and at quotes of one other.
  const at = (lines: QuoteLine[], rate: number) => landed(cartsOf(quotes([...lines, { ...q(`ship:${lines[0].supplier}`, lines[0].supplier, 20), usdPerEur: rate }]),
    new Set(lines.map((l) => l.lineId)))[0], FX);
  const zr = at([eurQuote, other], 1.1165);
  assert.deepEqual([zr.cart.shipUsdPerEur, zr.ship, zr.shipRate], [1.1165, 17.91, 1.1165]);
  nearAll(zr.eu, [140 * 1.22 + 17.91, (140 + 17.91) * 1.22], "two rates, the shipping's recorded");
  const yr = at([eurQuote], 1.25);
  assert.deepEqual([yr.ship, yr.shipRate], [16, 1.25]);
  // A quote in dollars, with euro shipping: at its recorded rate too.
  assert.deepEqual([at([usdQuote], 1.1).ship, at([usdQuote], 1.1).shipRate], [18.18, 1.1]);
  // A cart at Sprue's rate takes its shipping at fx.json's, as before: only a cart priced from a shop's quote reads it.
  const rated = landed(cartsOf(quotes([q("jig", "JLC3DP", 14), { ...q("ship:JLC3DP", "JLC3DP", 20), usdPerEur: 1.1 }]), new Set(["jig"]))[0], FX);
  assert.deepEqual([rated.quoted, rated.ship, rated.shipRate], [false, 16, undefined]);
  // A cart with a rate-priced print beside a quoted one: the print's US tax still comes off, the quote's never does.
  const both = cartsOf(quotes([usdQuote, q("jig", "JLC3DP", 1.4)]), new Set(["hook", "jig"]))[0];
  near(landed(both, FX).parts, 100 + 0.8, "parts");
  assert.equal(landed(both, FX).rule, undefined);
  // Both leave VAT out (JLC3DP's rate does): the cart lands from China, for 1 to 2 items.
  assert.deepEqual(landed(both, FX).held, ["excluded"]);
  nearAll(landed(both, FX).outside, [100.8 * 1.22 + 5, 100.8 * 1.22 + 5 * 1.22 * 2], "both");
});

/** A line priced from `shop`'s quote in euros, `eur` for 1 at 1.25 USD a euro, whose totals hold VAT as `vat` says. */
const quoteLine = (id: string, shop: string, eur: number, vat: "excluded" | "included" | "not stated", qty = 1): QuoteLine =>
  ({ ...q(id, shop, eur * 1.25, qty), shopQuote: { part: `fab/${id}.stl`, sha256: "0".repeat(64), currency: "EUR", usdPerEur: 1.25, total: eur, vat, expires: "not stated", read: "2026-11-16" } });
const landedQuote = (lines: QuoteLine[], ship?: number) =>
  landed(cartsOf(quotes([...lines, ...(ship === undefined ? [] : [q(`ship:${lines[0].supplier}`, lines[0].supplier, ship * 1.25)])]), new Set(lines.map((x) => x.lineId)))[0], FX);

test("a shop's quote from inside the EU: no customs, VAT as its quote holds it, from the seller's own rate up to Italy's", () => {
  // Weerg sells from Italy: 22% either way. The shipping, €10, may hold VAT or not: as recorded up to with 22% on it.
  nearAll(landedQuote([quoteLine("plate", "Weerg", 100, "excluded")], 10).eu, [122 + 10, 122 + 12.2], "Weerg excluded");
  nearAll(landedQuote([quoteLine("plate", "Weerg", 100, "included")], 10).eu, [100 + 10, 100 + 12.2], "Weerg included");
  nearAll(landedQuote([quoteLine("plate", "Weerg", 100, "not stated")], 10).eu, [100 + 10, 122 + 12.2], "Weerg not stated");
  // Laserboost sells from Spain: a total without VAT takes Spain's 21% below the €10,000 line, Italy's 22% above it.
  nearAll(landedQuote([quoteLine("plate", "Laserboost", 100, "excluded")], 10).eu, [121 + 10, 122 + 12.2], "Laserboost excluded");
  // Xometry Europe sells from Germany: a total with VAT may hold Germany's 19%, which Italy's 22% replaces above it.
  nearAll(landedQuote([quoteLine("plate", "Xometry Europe", 119, "included")], 10).eu, [119 + 10, 122 + 12.2], "Xometry included");
  // A total that holds its shipping: catalog.json records 0, and the figures are the parts'.
  nearAll(landedQuote([quoteLine("plate", "Laserbend3D", 100, "included")], 0).eu, [100, 100], "Laserbend3D, shipping in its total");
  for (const shop of ["Weerg", "Laserboost", "Xometry Europe", "Laserbend3D"]) {
    const x = landedQuote([quoteLine("plate", shop, 400, "excluded")], 10);
    assert.equal(x.outside, undefined, `${shop} ships from inside the EU`);
    assert.equal(x.landing?.from, "eu");
  }
  // Two quotes, one with VAT and one without: each line takes its own.
  const two = landedQuote([quoteLine("plate", "Laserboost", 100, "excluded"), quoteLine("lid", "Laserboost", 50, "included")], 10);
  assert.deepEqual(two.held, ["excluded", "included"]);
  nearAll(two.eu, [121 + 50 + 10, 122 + (50 * 1.22) / 1.21 + 12.2], "two quotes");
  // Its worth without VAT, as a rider's would be: a total with VAT from a seller in another EU country without its own
  // rate, then without Italy's.
  const de = landedQuote([quoteLine("plate", "Xometry Europe", 119, "included")]), es = landedQuote([quoteLine("plate", "Laserboost", 121, "included")]);
  near(de.value, 100, "Xometry's value");
  near(de.valueLow!, c2(119 / 1.22), "Xometry's low value");
  near(es.value, 100, "Laserboost's value");
  near(es.valueLow!, c2(121 / 1.22), "Laserboost's low value");
  near(landedQuote([quoteLine("plate", "Weerg", 122, "included")]).value, 100, "Weerg's value");
  assert.equal(landedQuote([quoteLine("plate", "Weerg", 122, "included")]).valueLow, undefined);
});

test("a shop's quote from outside the EU: VAT as its quote holds it, the duty and the fee, and €150 counted without VAT", () => {
  const x = landedQuote([quoteLine("plate", "JLCCNC", 100, "excluded"), quoteLine("lid", "JLCCNC", 20, "not stated")], 10);
  assert.deepEqual([x.landing?.from, x.eu, x.items], ["outside", undefined, [1, 2]]);
  // Low: VAT at checkout on the total without it, the other as it is, the shipping as recorded, the duty and the fee
  // for 1 item without VAT. High: 22% on both totals, the shipping, the duty and the fee, for 2 items.
  nearAll(x.outside, [122 + 20 + 10 + 5, (100 + 20 + 10) * 1.22 + 5 * 1.22 * 2], "JLCCNC");
  // €150 counts the goods without VAT: a total whose quote does not say counts as it is, and as holding VAT.
  assert.equal(x.value, 120);
  assert.equal(x.valueLow, cents(100 + 20 / 1.22));
  // A total with VAT: 22% of it is VAT, so €170.80 is a €140.00 parcel, up to €150.
  const held = landedQuote([quoteLine("plate", "JLCCNC", 170.8, "included")], 10);
  assert.deepEqual([held.value, held.valueLow, held.small, held.near], [140, undefined, true, true]);
  nearAll(held.outside, [170.8 + 10 + 5, 170.8 + 12.2 + 5 * 1.22], "VAT included");
  // A total whose quote does not say: €160.00 may be a €131.15 parcel or a €160.00 one, on either side of €150. Over
  // it the duty is the parts' own tariff rate, which Sprue can't price, so it gives no figure from outside the EU.
  const unsaid = landedQuote([quoteLine("plate", "JLCCNC", 160, "not stated")], 10);
  assert.deepEqual([unsaid.value, unsaid.valueLow, unsaid.small, unsaid.near, unsaid.outside], [160, 131.15, false, true, undefined]);
  // €150.00 that does not say is up to €150 at both readings.
  const at = landedQuote([quoteLine("plate", "JLCCNC", 150, "not stated")], 10);
  assert.deepEqual([at.value, at.small], [150, true]);
  assert.ok(at.outside);
  // Over €150 without VAT on both readings: no figure from outside the EU.
  const over = landedQuote([quoteLine("plate", "JLCCNC", 190, "not stated")], 10);
  assert.deepEqual([over.small, over.outside], [false, undefined]);
  // A shop Sprue has no rule for: its figure only.
  const other = landedQuote([quoteLine("plate", "Acme Machining", 100, "excluded")], 10);
  assert.deepEqual([other.landing, other.eu, other.outside, other.parts], [undefined, undefined, undefined, 100]);
});

test("Craftcloud's quote: its partner may be on either side of the border, so its word on VAT counts as not saying", () => {
  // Whatever the quote records, each figure counts the price as holding VAT (low) and as not (high), and so does €150.
  for (const vat of ["included", "excluded", "not stated"] as const) {
    const x = landedQuote([quoteLine("hook", "Craftcloud", 100, vat)], 10);
    assert.equal(x.landing?.from, "either");
    assert.deepEqual(x.held, [vat], "the words say what the quote records");
    nearAll(x.eu, [100 + 10, 122 + 12.2], `from inside, ${vat}`);
    nearAll(x.outside, [100 + 10 + 5, 122 + 12.2 + 5 * 1.22], `from outside, ${vat}`);
    assert.deepEqual([x.value, x.valueLow, x.small], [100, cents(100 / 1.22), true], vat);
  }
  // €175 its quote says leaves VAT out may still be €143.44 of goods: up to €150 at one reading, so it may be over.
  const over = landedQuote([quoteLine("hook", "Craftcloud", 175, "excluded")], 10);
  assert.deepEqual([over.value, over.valueLow, over.small, over.near, over.outside], [175, cents(175 / 1.22), false, true, undefined]);
});

/** A quote line of Craftcloud's, its quote saying the country its partner ships from (shopQuote.shipsFrom), or not. */
const fromPartner = (id: string, eur: number, vat: "excluded" | "included" | "not stated", shipsFrom?: string): QuoteLine => {
  const x = quoteLine(id, "Craftcloud", eur, vat);
  return { ...x, shopQuote: { ...x.shopQuote!, ...(shipsFrom === undefined ? {} : { shipsFrom }) } };
};

test("Craftcloud's quotes that say the one country its partner ships from: the cart lands from that side, their word on VAT taken", () => {
  const de = { country: "Germany", vat: 0.19 };
  // A partner in Germany, where All3DP sells from: as Xometry Europe, Germany's 19% (low) up to Italy's 22% (high).
  const g = landedQuote([fromPartner("hook", 100, "excluded", "Germany")], 10);
  assert.deepEqual([g.landing, g.outside], [{ from: "eu", seller: de, partners: ["Germany"] }, undefined]);
  nearAll(g.eu, [119 + 10, 122 + 12.2], "a partner in Germany");
  assert.deepEqual([g.value, g.valueLow], [100, undefined]);
  // A partner in another EU country: Italy's 22% only, as the seller's own rate is for its parcels from Germany. Its
  // name as Sprue spells it, whatever the quote's capitals or "the", and Holland as the Netherlands.
  const nl = landedQuote([fromPartner("hook", 100, "excluded", "the netherlands")], 10);
  assert.deepEqual([nl.landing, nl.outside], [{ from: "eu", seller: de, partners: ["Netherlands"] }, undefined]);
  for (const [name, as] of [["Holland", "Netherlands"], ["Slovak Republic", "Slovakia"], ["the Republic of Ireland", "Ireland"], ["Eire", "Ireland"]])
    assert.deepEqual(landedQuote([fromPartner("hook", 100, "excluded", name)], 10).landing?.partners, [as], name);
  nearAll(nl.eu, [122 + 10, 122 + 12.2], "a partner in the Netherlands");
  near(landedQuote([fromPartner("hook", 122, "included", "Netherlands")]).value, 100, "its worth without Italy's VAT");
  // A partner in Italy: 22% either way, a price with VAT as it is.
  nearAll(landedQuote([fromPartner("hook", 100, "included", "Italy")], 10).eu, [100 + 10, 100 + 12.2], "a partner in Italy");
  // A partner outside the EU: no figure from inside, and the quote's word on VAT taken toward €150 and in the figures.
  const cn = landedQuote([fromPartner("hook", 100, "excluded", "China")], 10);
  assert.deepEqual([cn.landing, cn.eu], [{ from: "outside", seller: de, partners: ["China"] }, undefined]);
  nearAll(cn.outside, [122 + 10 + 5, 122 + 12.2 + 5 * 1.22], "a partner in China");
  // €170.80 its quote says holds VAT is €140.00 of goods: up to €150 (as not saying, it would be €140.00 to €170.80).
  const held = landedQuote([fromPartner("hook", 170.8, "included", "China")], 10);
  assert.deepEqual([held.value, held.valueLow, held.small], [140, undefined, true]);
  nearAll(held.outside, [170.8 + 10 + 5, 170.8 + 12.2 + 5 * 1.22], "with VAT, from China");
  // Its shipping is taken as catalog.json's shippingVat says, as a resolved cart's price is.
  const ship = landedShip([fromPartner("hook", 100, "excluded", "Germany")], 10, "included");
  assert.equal(ship.shipHeld, "included");
  nearAll(ship.eu, [119 + 10, 122 + (10 * 1.22) / 1.19], "shipping with VAT, from Germany");
  // Two quotes naming one country, however spelt: one side. The Czech Republic is Czechia.
  const two = landedQuote([fromPartner("hook", 100, "excluded", "Czech Republic"), fromPartner("lid", 50, "excluded", " czechia ")], 10);
  assert.deepEqual(two.landing, { from: "eu", seller: de, partners: ["Czechia"] });
  nearAll(two.eu, [183 + 10, 183 + 12.2], "two quotes from Czechia");
  // Two countries on one side: that side. Germany and Poland: the hook may take Germany's 19% and the lid Italy's 22%,
  // €180 to €183 of goods; Sprue does not split the cart, so the low figure takes Germany's rate on both, €178.50.
  const dePl = landedQuote([fromPartner("hook", 100, "excluded", "Germany"), fromPartner("lid", 50, "excluded", "Poland")], 10);
  assert.deepEqual([dePl.landing, dePl.outside], [{ from: "eu", seller: de, partners: ["Germany", "Poland"] }, undefined]);
  nearAll(dePl.eu, [178.5 + 10, 183 + 12.2], "partners in Germany and Poland");
  nearAll(landedQuote([fromPartner("hook", 50, "excluded", "Poland"), fromPartner("lid", 100, "excluded", "Germany")], 10).eu, [178.5 + 10, 183 + 12.2], "Poland, then Germany");
  // Neither in Germany: Italy's 22% only.
  nearAll(landedQuote([fromPartner("hook", 100, "excluded", "Spain"), fromPartner("lid", 50, "excluded", "Poland")], 10).eu, [183 + 10, 183 + 12.2], "Spain and Poland");
  // One country outside the EU, however spelt: one partner, as the first quote spells it, trimmed.
  const cnCn = landedQuote([fromPartner("hook", 100, "excluded", " China "), fromPartner("lid", 50, "excluded", "china")], 10);
  assert.deepEqual([cnCn.landing, cnCn.items], [{ from: "outside", seller: de, partners: ["China"] }, [1, 2]]);
  // A region is matched whole: a country with one in its name is a country.
  for (const c of ["South Africa", "United States of America", "USA"])
    assert.deepEqual(landedQuote([fromPartner("hook", 100, "excluded", c)], 10).landing, { from: "outside", seller: de, partners: [c] }, c);
  // Countries on both sides, a quote that does not say, a line at Sprue's rate, a country of no text, or a word for no
  // country: either side, as before. (Two countries outside the EU land from outside it, a parcel from each: below.)
  for (const lines of [
    [fromPartner("hook", 100, "excluded", "Germany"), fromPartner("lid", 50, "excluded", "China")],
    [fromPartner("hook", 60, "excluded", "Germany"), fromPartner("lid", 40, "excluded", "germany"), fromPartner("pin", 10, "excluded", "China")],
    [fromPartner("hook", 100, "excluded", "Germany"), fromPartner("lid", 50, "excluded")],
    [fromPartner("hook", 100, "excluded", "Germany"), q("lid", "Craftcloud", 62.5)],
    [fromPartner("hook", 100, "excluded", "  ")],
    [fromPartner("hook", 100, "excluded", "not stated")],
    [fromPartner("hook", 100, "excluded", "EU")],
    [fromPartner("hook", 100, "excluded", "the European Union")],
    [fromPartner("hook", 100, "excluded", "Not stated.")],
    [fromPartner("hook", 100, "excluded", "E.U.")],
    [fromPartner("hook", 100, "excluded", "n.a.")],
    [fromPartner("hook", 100, "excluded", "Western Europe")],
    [fromPartner("hook", 100, "excluded", "Worldwide")],
    [fromPartner("hook", 100, "excluded", "?")],
    [fromPartner("hook", 100, "excluded", "Benelux")],
    [fromPartner("hook", 100, "excluded", "Asia-Pacific")],
    [fromPartner("hook", 100, "excluded", "North America")],
    [fromPartner("hook", 100, "excluded", "TBD")],
    [fromPartner("hook", 100, "excluded", "various")],
  ]) {
    const x = landedQuote(lines, 10);
    assert.deepEqual([x.landing, x.shipHeld], [{ from: "either", seller: de }, undefined], lines.map((y) => y.shopQuote?.shipsFrom).join());
    assert.ok(x.eu && x.outside);
  }
  // A shop that lands from one side already reads no country: Weerg's partner is itself.
  assert.deepEqual(landedQuote([{ ...quoteLine("plate", "JLCCNC", 100, "excluded"), shopQuote: { ...quoteLine("plate", "JLCCNC", 100, "excluded").shopQuote!, shipsFrom: "Germany" } }], 10).landing,
    { from: "outside", ddp: true });
});

test("Craftcloud's quotes that say partners in two countries outside the EU: a parcel from each, each with its own €150 line", () => {
  const de = { country: "Germany", vat: 0.19 };
  // The hook €100.00 from China, the lid €61.00 with VAT from Japan: as one parcel counted from either side, €161.00 at
  // its higher reading, over €150, so no figure from outside the EU. As a parcel from each country, €100.00 and €50.00
  // (the lid's quote says its price holds VAT, now taken), each up to €150, the duty and the fee for an item each.
  const two = landedQuote([fromPartner("hook", 100, "excluded", "China"), fromPartner("lid", 61, "included", "Japan")], 10);
  assert.deepEqual(two.landing, { from: "outside", seller: de, partners: ["China", "Japan"] });
  assert.deepEqual(two.parcels, [{ country: "China", ids: ["hook"], value: 100, small: true, near: false }, { country: "Japan", ids: ["lid"], value: 50, small: true, near: false }]);
  assert.deepEqual([two.value, two.valueLow, two.small, two.near, two.items, two.eu, two.held], [100, undefined, true, false, [2, 2], undefined, ["excluded", "included"]]);
  nearAll(two.outside, [122 + 61 + 10 + 5 * 2, 122 + 61 + 12.2 + 5 * 1.22 * 2], "China and Japan");
  // Its shipping is taken as catalog.json's shippingVat says, as from one country outside the EU.
  assert.equal(landedShip([fromPartner("hook", 100, "excluded", "China"), fromPartner("lid", 61, "included", "Japan")], 10, "included").shipHeld, "included");
  // Two lines from one country are one parcel, however its name is spelt: 1 item a parcel, up to one a line.
  const three = landedQuote([fromPartner("hook", 60, "excluded", "China"), fromPartner("lid", 40, "excluded", "Japan"), fromPartner("pin", 30, "excluded", " china")], 10);
  assert.deepEqual(three.parcels?.map((p) => [p.country, p.ids, p.value]), [["China", ["hook", "pin"], 90], ["Japan", ["lid"], 40]]);
  assert.deepEqual(three.items, [2, 3]);
  nearAll(three.outside, [130 * 1.22 + 10 + 5 * 2, 130 * 1.22 + 12.2 + 5 * 1.22 * 3], "three lines, two parcels");
  // One parcel over €150 at every reading: no figure from outside the EU, as for one parcel over it; within €20 of it.
  const over = landedQuote([fromPartner("hook", 160, "excluded", "China"), fromPartner("lid", 20, "excluded", "Japan")], 10);
  assert.deepEqual([over.parcels?.map((p) => [p.small, p.near]), over.value, over.valueLow, over.small, over.near, over.outside],
    [[[false, true], [true, false]], 160, undefined, false, true, undefined]);
  // One that may be over (a price that does not say whether it holds VAT, €140.00 to €170.80) beside one well under:
  // the highest readings, €140.00 and €170.80, are the cart's, so it may be over and has no figure either.
  const may = landedQuote([fromPartner("hook", 170.8, "not stated", "China"), fromPartner("lid", 20, "excluded", "Japan")], 10);
  assert.deepEqual([may.parcels?.[0].valueLow, may.parcels?.[0].value, may.parcels?.[1].valueLow, may.parcels?.map((p) => p.small), may.value, may.valueLow, may.small, may.near, may.outside],
    [140, 170.8, undefined, [false, true], 170.8, 140, false, true, undefined]);
  // A parcel whose readings differ beside one worth more at both: the cart's highest readings meet, so it has no lower.
  const unsaid = landedQuote([fromPartner("hook", 100, "not stated", "China"), fromPartner("lid", 120, "excluded", "Japan")], 10);
  assert.deepEqual([unsaid.parcels?.map((p) => [p.valueLow, p.value]), unsaid.value, unsaid.valueLow], [[[cents(100 / 1.22), 100], [undefined, 120]], 120, undefined]);
  // A parcel near €150 makes the cart near, though the parcel worth the most is not: the lid at €135.00 beside the
  // hook over €170.
  assert.deepEqual([landedQuote([fromPartner("hook", 180, "excluded", "China"), fromPartner("lid", 135, "excluded", "Japan")], 10).near], [true]);
  assert.deepEqual([landedQuote([fromPartner("hook", 180, "excluded", "China"), fromPartner("lid", 100, "excluded", "Japan")], 10).near], [false]);
  // A line riding in the cart (catalog.json shipsWith) goes in one of the parcels, Sprue can't say which, so each counts
  // it, €20.00, and the items one more: the hook's €120.00, the lid's €70.00, 3 items.
  const cable = { ...q("cable", "Adafruit", 25), shipsWith: "Craftcloud" };
  const rides = landed(cartsOf(quotes([fromPartner("hook", 100, "excluded", "China"), fromPartner("lid", 50, "excluded", "Japan"), cable, q("ship:Craftcloud", "Craftcloud", 12.5)]), new Set(["hook", "lid"]))[0], FX);
  assert.deepEqual([rides.parcels?.map((p) => p.value), rides.items, rides.riders], [[120, 70], [3, 3], 20]);
  // Each counts it at its higher reading only, as it may go in the other: €100.00 to €120.00 and €50.00 to €70.00.
  assert.deepEqual([rides.parcels?.map((p) => p.valueLow), rides.valueLow, rides.small], [[100, 50], 100, true]);
  // So a parcel over €150 only with it may be over: the hook's €100.00 and a €60.00 rider, €100.00 to €160.00.
  const pushed = landed(cartsOf(quotes([fromPartner("hook", 100, "excluded", "China"), fromPartner("lid", 30, "excluded", "Japan"), { ...q("cable", "Adafruit", 75), shipsWith: "Craftcloud" }, q("ship:Craftcloud", "Craftcloud", 12.5)]), new Set(["hook", "lid"]))[0], FX);
  assert.deepEqual([pushed.parcels?.map((p) => [p.valueLow, p.value, p.small]), pushed.valueLow, pushed.value, pushed.small, pushed.outside], [[[100, 160, false], [30, 90, true]], 100, 160, false, undefined]);
  nearAll(rides.outside, [150 * 1.22 + 10 + 5 * 3, 150 * 1.22 + 12.2 + 5 * 1.22 * 3], "with a rider");
  // A cart riding in another's parcel has no parcels of its own: that parcel's are its.
  const riding = cartsOf(quotes([q("lid", "JLC3DP", 1.4), { ...fromPartner("hook", 100, "excluded", "China"), shipsWith: "JLC3DP" }, { ...fromPartner("cap", 50, "excluded", "Japan"), shipsWith: "JLC3DP" }]),
    new Set(["lid", "hook", "cap"])).map((c) => landed(c, FX)).find((x) => x.cart.shop === "Craftcloud")!;
  assert.deepEqual([riding.cart.ridesWith, riding.parcels], ["JLC3DP", undefined]);
  // Other names of one country outside the EU are that country, so one parcel, its partner as the first quote spells
  // it: here €160.00, over €150, where two parcels would each be up to it.
  for (const [a, b] of [["USA", "the United States"], ["U.S.", "United States of America"], ["UK", "Great Britain"], ["PRC", "China"], ["Türkiye", "Turkey"], ["Republic of Korea", "South Korea"], ["Viet Nam", "Vietnam"],
    ["China", "China."], ["P.R. China", "China"], ["Korea, Republic of", "South Korea"], ["Curaçao", "Curacao"], ["Hong Kong SAR", "Hong-Kong"]]) {
    const one = landedQuote([fromPartner("hook", 100, "excluded", a), fromPartner("lid", 60, "excluded", b)], 10);
    assert.deepEqual([one.landing?.partners, one.parcels, one.value, one.small, one.outside], [[a], undefined, 160, false, undefined], `${a} and ${b}`);
  }
  // A place with its own customs is not another name: Hong Kong and China are two parcels. Nor are two names in no
  // Latin letters one, though neither has a letter Sprue keys by.
  assert.deepEqual(landedQuote([fromPartner("hook", 100, "excluded", "Hong Kong"), fromPartner("lid", 60, "excluded", "China")], 10).parcels?.map((p) => p.country), ["Hong Kong", "China"]);
  assert.deepEqual(landedQuote([fromPartner("hook", 100, "excluded", "中国"), fromPartner("lid", 60, "excluded", "日本")], 10).parcels?.map((p) => p.country), ["中国", "日本"]);
  // A member state's other name, however punctuated or accented, is in the EU: Éire is Ireland.
  assert.deepEqual(landedQuote([fromPartner("hook", 100, "excluded", "Éire"), fromPartner("lid", 60, "excluded", "Czech Republic.")], 10).landing?.partners, ["Ireland", "Czechia"]);
  // One country outside the EU, or partners in the EU: no parcels, as before.
  for (const lines of [[fromPartner("hook", 100, "excluded", "China")], [fromPartner("hook", 100, "excluded", "China"), fromPartner("lid", 50, "excluded", "china")],
    [fromPartner("hook", 100, "excluded", "Germany"), fromPartner("lid", 50, "excluded", "Poland")], [fromPartner("hook", 100, "excluded", "Germany"), fromPartner("lid", 50, "excluded", "China")]])
    assert.equal(landedQuote(lines, 10).parcels, undefined, lines.map((y) => y.shopQuote?.shipsFrom).join());
});

/** As landedQuote, with its shipping line saying whether the €`ship` holds VAT (catalog.json shippingVat), or not saying. */
const landedShip = (lines: QuoteLine[], ship: number, vat?: "included" | "excluded") =>
  landed(cartsOf(quotes([...lines, { ...q(`ship:${lines[0].supplier}`, lines[0].supplier, ship * 1.25), ...(vat ? { vat } : {}) }]),
    new Set(lines.map((x) => x.lineId)))[0], FX);

test("shipping read at a shop's checkout with VAT or without it: each figure takes it so, as a price whose quote says the same", () => {
  // Weerg sells from Italy: €10 with VAT is €10 at both ends; without it, €12.20 at both.
  nearAll(landedShip([quoteLine("plate", "Weerg", 100, "excluded")], 10, "included").eu, [122 + 10, 122 + 10], "Weerg, shipping with VAT");
  nearAll(landedShip([quoteLine("plate", "Weerg", 100, "excluded")], 10, "excluded").eu, [122 + 12.2, 122 + 12.2], "Weerg, shipping without VAT");
  // Laserboost sells from Spain: without VAT, Spain's 21% up to Italy's 22%; with it, as it is up to Italy's rate in
  // place of Spain's. Xometry Europe the same from Germany, at 19%.
  nearAll(landedShip([quoteLine("plate", "Laserboost", 100, "excluded")], 10, "excluded").eu, [121 + 12.1, 122 + 12.2], "Laserboost, without");
  nearAll(landedShip([quoteLine("plate", "Laserboost", 100, "excluded")], 10, "included").eu, [121 + 10, 122 + (10 * 1.22) / 1.21], "Laserboost, with");
  nearAll(landedShip([quoteLine("plate", "Xometry Europe", 119, "included")], 10, "included").eu, [119 + 10, 122 + (10 * 1.22) / 1.19], "Xometry, with");
  // JLCCNC ships from outside the EU, its checkout charging Italy's 22%: with VAT it is as it is at both ends, without
  // it 22% goes on at both. The duty and the fee are as before.
  const out = (vat?: "included" | "excluded") => landedShip([quoteLine("plate", "JLCCNC", 100, "excluded")], 10, vat);
  nearAll(out("included").outside, [122 + 10 + 5, 122 + 10 + 5 * 1.22], "JLCCNC, with");
  nearAll(out("excluded").outside, [122 + 12.2 + 5, 122 + 12.2 + 5 * 1.22], "JLCCNC, without");
  assert.deepEqual([out("included").cart.shipVat, out("included").shipHeld, out("excluded").shipHeld], ["included", "included", "excluded"]);
  // Where it does not say: as it is up to with 22%, as before.
  assert.deepEqual([out().cart.shipVat, out().shipHeld], [undefined, undefined]);
  nearAll(out().outside, [122 + 10 + 5, 122 + 12.2 + 5 * 1.22], "JLCCNC, not said");
  // Craftcloud's partner may be on either side of the border, so its shipping counts as not saying too.
  for (const vat of ["included", "excluded"] as const) {
    const x = landedShip([quoteLine("hook", "Craftcloud", 100, "excluded")], 10, vat);
    assert.deepEqual([x.cart.shipVat, x.shipHeld], [vat, undefined], vat);
    nearAll(x.eu, [100 + 10, 122 + 12.2], `Craftcloud from inside, shipping ${vat}`);
    nearAll(x.outside, [100 + 10 + 5, 122 + 12.2 + 5 * 1.22], `Craftcloud from outside, shipping ${vat}`);
  }
  // A cart priced at Sprue's rate lands by its print service's rule, which says how its shipping is taxed already.
  const rate = (vat?: "included") => landed(cartsOf(quotes([q("lid", "JLC3DP", 10), { ...q("ship:JLC3DP", "JLC3DP", 12.5), ...(vat ? { vat } : {}) }]), new Set(["lid"]))[0], FX);
  assert.equal(rate("included").shipHeld, undefined);
  assert.deepEqual([rate("included").eu, rate("included").outside], [rate().eu, rate().outside]);
});

/** As landedShip, with its shipping line naming the service it goes by (catalog.json shippingVia). */
const landedVia = (lines: QuoteLine[], ship: number, via?: string, more: QuoteLine[] = []) =>
  landed(cartsOf(quotes([...lines, ...more, { ...q(`ship:${lines[0].supplier}`, lines[0].supplier, ship * 1.25), ...(via === undefined ? {} : { via }) }]),
    new Set([...lines, ...more].map((x) => x.lineId)))[0], FX);

test("a JLC3DP parcel by EuroPacket, a DDP line JLCPCB's FAQ says incurs no €2 handling fee: neither figure counts the fee, and the duty stays, with VAT", () => {
  // €20 without VAT and €8 of shipping not said either way. Shipped DDP, JLC charges the duty at checkout, with 22% VAT
  // on it: 20 x 1.22 + 8 + 3 x 1.22, up to (20 + 8 + 3) x 1.22.
  const free = landedVia([quoteLine("jig", "JLC3DP", 20, "excluded")], 8, "EuroPacket");
  assert.deepEqual([free.cart.shipVia, free.feeFree, free.small, free.items], ["EuroPacket", true, true, [1, 1]]);
  nearAll(free.outside, [24.4 + 8 + 3.66, (20 + 8 + 3) * 1.22], "by EuroPacket");
  // Low and high meet where nothing is read two ways: a price without VAT, shipping without it, one item.
  const one = landed(cartsOf(quotes([quoteLine("jig", "JLC3DP", 20, "excluded"), { ...q("ship:JLC3DP", "JLC3DP", 10), vat: "excluded", via: "EuroPacket" }]), new Set(["jig"]))[0], FX);
  nearAll(one.outside, [24.4 + 9.76 + 3.66, 24.4 + 9.76 + 3.66], "low and high meet");
  // By another service, or none named: the fee too, as before.
  for (const via of ["DHL Express", "", "Europacket DDP", undefined]) {
    const x = landedVia([quoteLine("jig", "JLC3DP", 20, "excluded")], 8, via);
    assert.equal(x.feeFree, undefined, String(via));
    nearAll(x.outside, [24.4 + 8 + 5, (20 + 8) * 1.22 + 5 * 1.22], String(via));
  }
  // Spelt as a person may write it: one service, by its letters.
  for (const via of ["Euro Packet", "europacket", " EUROPACKET ", "Euro-Packet"]) assert.equal(landedVia([quoteLine("jig", "JLC3DP", 20, "excluded")], 8, via).feeFree, true, via);
  // A line riding in the parcel is in it, so neither pays the fee: 2 items, 3.66 each.
  const pin = { ...q("pin", "JLCMC", 5), shipsWith: "JLC3DP" };
  const rode = landedVia([quoteLine("jig", "JLC3DP", 20, "excluded")], 8, "EuroPacket", [pin]);
  assert.deepEqual([rode.feeFree, rode.items], [true, [2, 2]]);
  nearAll(rode.outside, [24.4 + 8 + 3.66 * 2, (20 + 8) * 1.22 + 3.66 * 2], "with a rider");
  // Several lines: the fee goes from every item at both ends.
  const two = landedVia([quoteLine("jig", "JLC3DP", 20, "excluded"), quoteLine("cap", "JLC3DP", 10, "included")], 8, "EuroPacket");
  assert.deepEqual(two.items, [1, 2]);
  nearAll(two.outside, [24.4 + 10 + 8 + 3.66, 24.4 + 10 + 8 * 1.22 + 3.66 * 2], "two lines");
  // JLCCNC's own page names no such line, nor points to JLCPCB's FAQ: by EuroPacket, it still counts the fee.
  const cnc = landedVia([quoteLine("plate", "JLCCNC", 20, "excluded")], 8, "EuroPacket");
  assert.deepEqual([cnc.cart.shipVia, cnc.feeFree], ["EuroPacket", undefined]);
  nearAll(cnc.outside, [24.4 + 8 + 5, (20 + 8) * 1.22 + 5 * 1.22], "JLCCNC by EuroPacket");
  // Nor a shop inside the EU, or one on either side of the border, whatever its line is named.
  for (const shop of ["Weerg", "Craftcloud"]) assert.equal(landedVia([quoteLine("plate", shop, 20, "excluded")], 8, "EuroPacket").feeFree, undefined, shop);
  // A cart at JLC3DP's rate lands by its print service's rule, which reads no service.
  const rate = landed(cartsOf(quotes([q("lid", "JLC3DP", 10), { ...q("ship:JLC3DP", "JLC3DP", 12.5), via: "EuroPacket" }]), new Set(["lid"]))[0], FX);
  assert.equal(rate.feeFree, undefined);
  nearAll(rate.outside, landed(cartsOf(quotes([q("lid", "JLC3DP", 10), q("ship:JLC3DP", "JLC3DP", 12.5)]), new Set(["lid"]))[0], FX).outside!, "rate cart");
  // A JLC3DP cart riding in another's parcel has no landing of its own, and so no fee of its own to leave out.
  const riding = { ...quoteLine("jig", "JLC3DP", 20, "excluded"), shipsWith: "JLCCNC" };
  const carts = cartsOf(quotes([quoteLine("plate", "JLCCNC", 100, "excluded"), riding, { ...q("ship:JLC3DP", "JLC3DP", 10), via: "EuroPacket" }, q("ship:JLCCNC", "JLCCNC", 10)]), new Set(["plate", "jig"]));
  const own = carts.find((c) => c.shop === "JLC3DP");
  assert.ok(own?.ridesWith === "JLCCNC", JSON.stringify(carts));
  assert.equal(landed(own!, FX).feeFree, undefined);
  // Over €150, no figure from outside the EU, but the cart still says it pays no fee.
  const over = landedVia([quoteLine("jig", "JLC3DP", 200, "excluded")], 8, "EuroPacket");
  assert.deepEqual([over.small, over.outside, over.feeFree], [false, undefined, true]);
});

test("a cart's shipping is converted at the one rate its quotes in euros were recorded at, beside a line at Sprue's rate", () => {
  // fx.json moved to 1.17 after Craftcloud's quote at 1.25: its $25 of shipping is still €20.00.
  const later = { ...FX, usdPerEur: 1.17 };
  const lines = [quoteLine("hook", "Craftcloud", 40, "excluded"), q("lid", "Craftcloud", 12.5), q("ship:Craftcloud", "Craftcloud", 25)];
  const [c] = cartsOf(quotes(lines), new Set(["hook", "lid"]));
  const x = landed(c, later);
  assert.deepEqual([x.ship, x.shipRate], [20, 1.25]);
  // With a quote in dollars beside it, the shipping may be in dollars: at fx.json's rate.
  const usd = { ...q("arm", "Craftcloud", 30), shopQuote: { ...quoteLine("arm", "Craftcloud", 30, "excluded").shopQuote!, currency: "USD", usdPerEur: undefined, total: 30 } } as QuoteLine;
  const [d] = cartsOf(quotes([...lines, usd]), new Set(["hook", "lid", "arm"]));
  assert.deepEqual([landed(d, later).ship, landed(d, later).shipRate], [21.37, undefined]);
  // Only lines at Sprue's rate: fx.json's.
  const [e] = cartsOf(quotes([q("lid", "Craftcloud", 12.5), q("ship:Craftcloud", "Craftcloud", 25)]), new Set(["lid"]));
  assert.deepEqual([landed(e, later).ship, landed(e, later).shipRate], [21.37, undefined]);
});

test("a line riding in a quoted cart's parcel counts toward €150 without the VAT its quote holds", () => {
  // JLC3DP's €61 print (VAT included, Italy's 22% as a seller outside the EU charges it) rides in JLCCNC's parcel: €50
  // toward €150.
  const rider = { ...quoteLine("hook", "JLC3DP", 61, "included"), shipsWith: "JLCCNC" };
  const [c] = cartsOf(quotes([quoteLine("plate", "JLCCNC", 100, "excluded"), rider, q("ship:JLCCNC", "JLCCNC", 12.5)]), new Set(["plate", "hook"]));
  assert.deepEqual(c.riders.map((r) => [r.id, r.vat]), [["hook", "included"]]);
  const x = landed(c, FX);
  assert.deepEqual([x.riders, x.value, x.valueLow, x.small, x.items], [61, 150, undefined, true, [2, 2]]);
  // Its own price is not in the cart's figures, which are JLCCNC's.
  nearAll(x.outside, [122 + 10 + 5 * 2, (100 + 10) * 1.22 + 5 * 1.22 * 2], "with a rider");
  // From Laserboost, in Spain, the €61 may hold Spain's 21%: €50.00 to €50.41, so the parcel may be over €150.
  const spain = { ...quoteLine("sheet", "Laserboost", 61, "included"), shipsWith: "JLCCNC" };
  const [s] = cartsOf(quotes([quoteLine("plate", "JLCCNC", 100, "excluded"), spain, q("ship:JLCCNC", "JLCCNC", 12.5)]), new Set(["plate", "sheet"]));
  const y = landed(s, FX);
  assert.deepEqual([y.value, y.valueLow, y.small, y.near, y.outside], [cents(100 + 61 / 1.21), 150, false, true, undefined]);
  // Craftcloud's €120, its quote saying it holds VAT, rides in JLC3DP's parcel: as not saying, €98.36 to €120.
  const hook = { ...quoteLine("hook", "Craftcloud", 120, "included"), shipsWith: "JLC3DP" };
  const [t] = cartsOf(quotes([quoteLine("lid", "JLC3DP", 30, "excluded"), hook]), new Set(["lid", "hook"]));
  const z = landed(t, FX);
  assert.deepEqual([z.value, z.valueLow, z.small, z.outside], [150, cents(30 + 120 / 1.22), true, z.outside]);
  const [u] = cartsOf(quotes([quoteLine("lid", "JLC3DP", 31, "excluded"), hook]), new Set(["lid", "hook"]));
  assert.deepEqual([landed(u, FX).small, landed(u, FX).outside], [false, undefined], "€151 at one reading: may be over €150");
  // A shop Sprue has no rule for: its €61 with VAT may hold any rate, so it counts as not saying, €50 to €61, and the
  // parcel may be over €150.
  const acme = { ...quoteLine("arm", "Acme Machining", 61, "included"), shipsWith: "JLCCNC" };
  const [a] = cartsOf(quotes([quoteLine("plate", "JLCCNC", 100, "excluded"), acme, q("ship:JLCCNC", "JLCCNC", 12.5)]), new Set(["plate", "arm"]));
  const w = landed(a, FX);
  assert.deepEqual([w.value, w.valueLow, w.small, w.outside], [161, 150, false, undefined]);
  // A line at Craftcloud's rate counts as not saying too, as its quote's would: €110 is €90.16 to €110.
  const lid = { ...q("lid", "Craftcloud", 137.5), shipsWith: "JLCCNC" };
  const [r] = cartsOf(quotes([quoteLine("plate", "JLCCNC", 32, "excluded"), lid]), new Set(["plate", "lid"]));
  const v = landed(r, FX);
  assert.deepEqual([r.riders[0].vat, v.value, v.valueLow, v.small], [undefined, 142, cents(32 + 110 / 1.22), true]);
  // A bought line from a shop with no rule keeps its price: it has no VAT word.
  const [b] = cartsOf(quotes([quoteLine("plate", "JLCCNC", 32, "excluded"), { ...q("screw", "Misumi", 20), shipsWith: "JLCCNC" }]), new Set(["plate"]));
  assert.deepEqual([landed(b, FX).value, landed(b, FX).valueLow], [48, undefined]);
});

test("a Craftcloud line riding in another shop's parcel is read by its own quote's country, line by line", () => {
  // Craftcloud's €120 rides in JLC3DP's parcel beside its €30 lid; the rider's quote says where its partner ships from.
  const ride = (vat: "excluded" | "included" | "not stated", shipsFrom?: string, id = "hook") => ({ ...fromPartner(id, 120, vat, shipsFrom), shipsWith: "JLC3DP" });
  const parcel = (...riders: QuoteLine[]) => {
    const [c] = cartsOf(quotes([quoteLine("lid", "JLC3DP", 30, "excluded"), ...riders]), new Set(["lid", ...riders.map((r) => r.lineId)]));
    return { c, x: landed(c, FX) };
  };
  // The rider carries its quote's country, as a cart's own line does.
  assert.equal(parcel(ride("included", "Germany")).c.riders[0].shipsFrom, "Germany");
  // From Germany, where Craftcloud sells from, its price with VAT may hold Germany's 19%: €100.84 at most, €98.36 at
  // least, so the parcel is €128.36 to €130.84 where before it was €128.36 to €150.
  const de = parcel(ride("included", "Germany")).x;
  assert.deepEqual([de.value, de.valueLow, de.small], [cents(30 + 120 / 1.19), cents(30 + 120 / 1.22), true]);
  // From Poland or China, Italy's 22% only: €128.36.
  for (const c of ["Poland", "China"]) {
    const y = parcel(ride("included", c)).x;
    assert.deepEqual([y.value, y.valueLow], [cents(30 + 120 / 1.22), undefined], c);
  }
  // Without VAT, as it is: €150 at both readings; its quote not saying, both ways, as before.
  assert.deepEqual([parcel(ride("excluded", "Germany")).x.value, parcel(ride("excluded", "Germany")).x.valueLow], [150, undefined]);
  const unsaid = parcel(ride("not stated", "Germany")).x;
  assert.deepEqual([unsaid.value, unsaid.valueLow], [150, cents(30 + 120 / 1.22)]);
  // A quote naming no country, or a word for none: as not saying, whatever its word, as before.
  for (const c of [undefined, "not stated", "EU"]) {
    const y = parcel(ride("excluded", c)).x;
    assert.deepEqual([y.value, y.valueLow], [150, cents(30 + 120 / 1.22)], String(c));
  }
  // Two riders, each by its own quote: one from Germany without VAT, one naming no country with VAT.
  const two = parcel(ride("excluded", "Germany", "hook"), ride("included", undefined, "arm")).x;
  assert.deepEqual([two.value, two.valueLow, two.small, two.outside], [270, cents(30 + 120 + 120 / 1.22), false, undefined]);
  // riderRule: the shop's rule, on the side its own quote says, where it says.
  const [r] = parcel(ride("included", "Poland")).c.riders, [n] = parcel(ride("included")).c.riders;
  assert.deepEqual([riderRule(r), riderRule(n)], [{ from: "eu", seller: QUOTED.Craftcloud.seller, partners: ["Poland"] }, QUOTED.Craftcloud]);
  assert.deepEqual(riderRule({ id: "x", supplier: "JLCCNC", usd: 1 }), QUOTED.JLCCNC);
  assert.equal(riderRule({ id: "x", supplier: "Acme", usd: 1 }), undefined);
});

test("a quote read for an address in Italy: a total with VAT holds the VAT charged for Italy, so it is as quoted in both figures", () => {
  const at = (x: QuoteLine, readFor: string): QuoteLine => ({ ...x, shopQuote: { ...x.shopQuote!, readFor } });
  // Xometry Europe sells from Germany: without an address its total with VAT may hold Germany's 19%, which Italy's 22%
  // replaces in the high figure; read for an address in Italy, it holds what Xometry charges for Italy, whichever rate.
  const de = quoteLine("plate", "Xometry Europe", 119, "included");
  nearAll(landedQuote([de], 10).eu, [119 + 10, 122 + 12.2], "Xometry, no address");
  nearAll(landedQuote([at(de, "Italy")], 10).eu, [119 + 10, 119 + 12.2], "Xometry, read for Italy");
  // Spelt otherwise, it is still Italy; another country is no address Sprue reads (catalog.ts refuses it).
  for (const it of ["italy", " Italy. ", "the Italy"]) nearAll(landedQuote([at(de, it)], 10).eu, [119 + 10, 119 + 12.2], `read for ${JSON.stringify(it)}`);
  nearAll(landedQuote([at(de, "Germany")], 10).eu, [119 + 10, 122 + 12.2], "read for Germany");
  // Each line by its own quote: one read for Italy, one with no address.
  nearAll(landedQuote([at(de, "Italy"), quoteLine("lid", "Xometry Europe", 59.5, "included")], 10).eu, [119 + 59.5 + 10, 119 + 61 + 12.2], "one of two read for Italy");
  // The address changes nothing for a price without VAT, or one that does not say: Germany's 19% up to Italy's 22% on
  // one without, as it is up to with 22% on one that does not say.
  nearAll(landedQuote([at(quoteLine("plate", "Xometry Europe", 100, "excluded"), "Italy")], 10).eu, [119 + 10, 122 + 12.2], "without VAT, read for Italy");
  nearAll(landedQuote([at(quoteLine("plate", "Xometry Europe", 100, "not stated"), "Italy")], 10).eu, [100 + 10, 122 + 12.2], "not stated, read for Italy");
  // Nor shipping catalog.json records with VAT: its address is shippingBasis's, not the quote's, so Germany's 19% may
  // still be Italy's 22% in the high figure.
  nearAll(landedShip([at(de, "Italy")], 10, "included").eu, [119 + 10, 119 + (10 * 1.22) / 1.19], "read for Italy, shipping with VAT");
  // Nor the worth toward €150, which holds no figure from inside the EU, nor a seller in Italy (22% either way).
  const w = landedQuote([at(de, "Italy")]);
  assert.deepEqual([w.value, w.valueLow], [100, c2(119 / 1.22)]);
  nearAll(landedQuote([at(quoteLine("plate", "Weerg", 100, "included"), "Italy")], 10).eu, [110, 112.2], "Weerg, read for Italy");
  // A Craftcloud cart its quotes land in the EU from a partner in Germany, where All3DP sells from: as Xometry's.
  const cc = (x: QuoteLine): QuoteLine => ({ ...x, shopQuote: { ...x.shopQuote!, shipsFrom: "Germany" } });
  nearAll(landedQuote([cc(quoteLine("plate", "Craftcloud", 119, "included"))]).eu, [119, 122], "Craftcloud from Germany, no address");
  nearAll(landedQuote([at(cc(quoteLine("plate", "Craftcloud", 119, "included")), "Italy")]).eu, [119, 119], "Craftcloud from Germany, read for Italy");
  // Craftcloud's cart from either side counts its price as not saying, read for Italy or not: the same figures.
  const either = landedQuote([at(quoteLine("plate", "Craftcloud", 119, "included"), "Italy")], 10), either0 = landedQuote([quoteLine("plate", "Craftcloud", 119, "included")], 10);
  nearAll(either.eu, [129, (119 + 10) * 1.22], "Craftcloud from either side, read for Italy");
  assert.deepEqual([either.eu, either.outside, either.value, either.valueLow], [either0.eu, either0.outside, either0.value, either0.valueLow]);
  // From outside the EU a total with VAT is already taken as Italy's, the checkout's IOSS charging it: as before.
  const jlc = quoteLine("plate", "JLCCNC", 122, "included");
  assert.deepEqual(landedQuote([at(jlc, "Italy")], 10).outside, landedQuote([jlc], 10).outside);
  // The field reaches the cart line as the quote records it, and a word for no country is left out.
  assert.equal(landedQuote([at(de, "Italy")]).cart.lines![0].readFor, "Italy");
  assert.equal(landedQuote([at(de, "not stated")]).cart.lines![0].readFor, undefined);
});

test("goods that benefit from preferential measures: from a partner in a country with an EU agreement, the low figure is the lower of IOSS's and the reading without it, with no €3 on its parts", () => {
  // DG Trade's table of agreements in place, less the four partnership and cooperation agreements: 80 countries, none
  // in the EU, read by their other names too; none for China, the United States, Hong Kong, India or Australia.
  assert.equal(PREFERENTIAL.length, 80);
  assert.deepEqual(PREFERENTIAL.filter((c) => euCountry(c)), []);
  assert.deepEqual(["UK", "Turkey", "turkiye", "Republic of Korea", "Viet Nam", "japan.", "Cote d'Ivoire"].map(preferentialCountry),
    ["United Kingdom", "Türkiye", "Türkiye", "South Korea", "Vietnam", "Japan", "Côte d'Ivoire"]);
  // DG Trade's own spellings, and other names in use.
  assert.deepEqual(["St Kitts and Nevis", "St Lucia", "St. Vincent and the Grenadines", "Palestinian Authority", "State of Palestine", "Palestine",
    "Ivory Coast", "Swaziland", "Republic of Türkiye", "Republic of Moldova", "Macedonia", "Republic of North Macedonia"].map(preferentialCountry),
    ["Saint Kitts and Nevis", "Saint Lucia", "Saint Vincent and the Grenadines", "Palestinian Authority", "Palestinian Authority", "Palestinian Authority",
      "Côte d'Ivoire", "Eswatini", "Türkiye", "Moldova", "North Macedonia", "North Macedonia"]);
  // "&" for "and", and names written inverted, as some lists write them; "Hong Kong, China" is not China.
  assert.deepEqual(["Trinidad & Tobago", "Bosnia & Herzegovina", "Bosnia-Herzegovina", "Antigua & Barbuda", "St. Kitts & Nevis", "St. Vincent & Grenadines",
    "Korea, South", "Korea (South)", "Korea, Republic of", "Bahamas, The", "Moldova, Republic of", "Palestine, State of", "Palestinian Territories",
    "Korea (Republic of)", "Korea (the Republic of)", "Bahamas (The)", "Moldova (the Republic of)"].map(preferentialCountry),
    ["Trinidad and Tobago", "Bosnia and Herzegovina", "Bosnia and Herzegovina", "Antigua and Barbuda", "Saint Kitts and Nevis", "Saint Vincent and the Grenadines",
      "South Korea", "South Korea", "South Korea", "Bahamas", "Moldova", "Palestinian Authority", "Palestinian Authority",
      "South Korea", "South Korea", "Bahamas", "Moldova"]);
  // In its running order: "China, People's Republic of" is China, "Korea, Democratic People's Republic of" is not South Korea.
  assert.deepEqual([sameCountry("China, People's Republic of", "China"), sameCountry("China (People's Republic of)", "PRC"), preferentialCountry("Korea, Democratic People's Republic of"),
    preferentialCountry("Korea (the Democratic People's Republic of)")], [true, true, undefined, undefined]);
  assert.deepEqual(["Korea (Republic of)", "China, People's Republic of", "Congo (the Democratic Republic of the)", "Micronesia (Federated States of)", "Bahamas (The)", "Hong Kong, China",
    "Virgin Islands (U.S.)"].map(uninverted), ["Republic of Korea", "People's Republic of China", "the Democratic Republic of the Congo", "Federated States of Micronesia",
    "The Bahamas", "Hong Kong, China", "Virgin Islands (U.S.)"]);
  assert.deepEqual([sameCountry("Trinidad & Tobago", "Trinidad and Tobago"), sameCountry("Hong Kong, China", "China"), preferentialCountry("Korea, North")], [true, false, undefined]);
  // England, Scotland and Wales are parts of the United Kingdom, not other names of it: Sprue reads none of them as on
  // the list rather than guess, and `sprue validate` says so.
  for (const c of ["England", "Scotland", "Wales"]) assert.equal(preferentialCountry(c), undefined, c);
  for (const c of ["China", "United States", "USA", "Hong Kong", "Taiwan", "India", "Australia", "Armenia", "Kazakhstan", "Syria", "Germany"]) assert.equal(preferentialCountry(c), undefined, c);
  // A part of €100.00 without VAT from Japan and €10.00 of shipping that does not say: through IOSS, 122 + 10 + 5;
  // without it, every price and the shipping with 22% and the fee with 22%, no duty: 122 + 12.20 + 2.44, lower. The
  // high figure is as before: 122 + 12.20 + 6.10.
  const jp = landedQuote([fromPartner("hook", 100, "excluded", "Japan")], 10);
  assert.deepEqual(jp.preferential, { countries: ["Japan"], items: 1, low: c2(122 + 12.2 + 2.44), ioss: 137 });
  nearAll(jp.outside, [122 + 12.2 + 2.44, 122 + 12.2 + 6.1], "Japan");
  // Shipping without VAT: 122 + 12.20 + 5 through IOSS. With no shipping: 122 + 5, and 122 + 2.44 without IOSS.
  assert.deepEqual([landedShip([fromPartner("hook", 100, "excluded", "Japan")], 10, "excluded").preferential?.ioss, landedQuote([fromPartner("hook", 100, "excluded", "Japan")]).outside],
    [c2(122 + 12.2 + 5), [c2(122 + 2.44), c2(122 + 6.1)]]);
  // A price whose quote does not say: through IOSS as it is, 100 + 10 + 5; without IOSS with 22%, 136.64, not lower.
  const unsaid = landedQuote([fromPartner("hook", 100, "not stated", "Japan")], 10);
  assert.deepEqual([unsaid.preferential, unsaid.outside?.[0]], [{ countries: ["Japan"], items: 1, low: c2(122 + 12.2 + 2.44), ioss: 115 }, 115]);
  // A price, the shipping or the price of a rider from outside the EU with VAT: collected at checkout, so through IOSS,
  // which takes the €3 all the same. The countries are kept for the words.
  const rider = (r: ReturnType<typeof quoteLine>) => landed(cartsOf(quotes([fromPartner("hook", 100, "excluded", "Japan"), { ...r, shipsWith: "Craftcloud" }]), new Set(["hook", r.lineId]))[0], FX);
  // JLC3DP's IOSS collects its VAT at checkout whatever its price says (its notice), so a JLC3DP rider at its rate, or
  // quoted without VAT, does too.
  const held = [landedQuote([fromPartner("hook", 100, "included", "Japan")], 10), landedShip([fromPartner("hook", 100, "excluded", "Japan")], 10, "included"),
    rider(quoteLine("plate", "JLCCNC", 30, "included")), rider(quoteLine("print", "JLC3DP", 30, "excluded")), rider(q("print", "JLC3DP", 30))];
  assert.deepEqual(held.map((x) => [x.preferential, x.outside?.[0]]), [[{ countries: ["Japan"] }, 100 + 10 + 5], [{ countries: ["Japan"] }, 122 + 10 + 5],
    ...[0, 1, 2].map(() => [{ countries: ["Japan"] }, 122 + 10])]);
  // JLCCNC's page says its IOSS collects the VAT on eligible orders, without saying which: quoted without VAT, its
  // rider leaves the reading without IOSS standing, 122 + 2.44 x 2 + 3.66.
  assert.deepEqual(rider(quoteLine("plate", "JLCCNC", 30, "excluded")).preferential, { countries: ["Japan"], items: 1, low: c2(122 + 4.88 + 3.66), ioss: 132 });
  // A rider's VAT from a seller in the EU (Laserboost, in Spain) is that seller's, and one from a shop Sprue has no rule
  // for is not known to be IOSS's: the reading without IOSS stands, 122 + 2.44 x 2 + 3.66.
  for (const r of [quoteLine("panel", "Laserboost", 30, "included"), quoteLine("panel", "Nowhere Fab", 30, "included")])
    assert.deepEqual([rider(r).preferential, rider(r).outside?.[0]], [{ countries: ["Japan"], items: 1, low: c2(122 + 4.88 + 3.66), ioss: 132 }, c2(122 + 4.88 + 3.66)], r.supplier);
  // A rider of unknown origin: its item pays the €3. 122 + 5 x 2 through IOSS; 122 + 2.44 x 2 + 3.66 without, lower.
  const cable = { ...q("cable", "Adafruit", 25), shipsWith: "Craftcloud" };
  const rides = landed(cartsOf(quotes([fromPartner("hook", 100, "excluded", "Japan"), cable]), new Set(["hook"]))[0], FX);
  assert.deepEqual([rides.items, rides.preferential], [[2, 2], { countries: ["Japan"], items: 1, low: c2(122 + 4.88 + 3.66), ioss: 132 }]);
  nearAll(rides.outside, [122 + 4.88 + 3.66, 122 + 6.1 * 2], "Japan with a rider");
  // Partners in China and Japan, a parcel from each: the parcel from China's item pays the €3. 97.60 + 5 x 2 through
  // IOSS; 97.60 + 2.44 x 2 + 3.66 without, lower. The high figure counts 3 items, as before.
  const cnJp = landedQuote([fromPartner("hook", 40, "excluded", "China"), fromPartner("lid", 20, "excluded", "Japan"), fromPartner("pin", 20, "excluded", "Japan")]);
  assert.deepEqual([cnJp.items, cnJp.preferential], [[2, 3], { countries: ["Japan"], items: 1, low: c2(97.6 + 4.88 + 3.66), ioss: 107.6 }]);
  nearAll(cnJp.outside, [97.6 + 4.88 + 3.66, 97.6 + 6.1 * 3], "China and Japan");
  // Japan and the UK: both parcels' items pay no duty, 73.20 + 2.44 x 2.
  const jpUk = landedQuote([fromPartner("hook", 40, "excluded", "Japan"), fromPartner("lid", 20, "excluded", "UK")]);
  assert.deepEqual(jpUk.preferential, { countries: ["Japan", "UK"], items: 2, low: c2(73.2 + 4.88), ioss: c2(73.2 + 10) });
  // None from the United States or China, from the EU, from either side, or for a cart riding in another's parcel; over
  // €150, the countries but no figures.
  for (const x of [landedQuote([fromPartner("hook", 100, "excluded", "United States")], 10), landedQuote([fromPartner("hook", 100, "excluded", "China"), fromPartner("lid", 20, "excluded", "USA")]),
    landedQuote([fromPartner("hook", 100, "excluded", "Germany")], 10), landedQuote([fromPartner("hook", 100, "excluded")], 10), landedQuote([quoteLine("plate", "JLCCNC", 100, "excluded")], 10)])
    assert.equal(x.preferential, undefined, x.cart.lines?.map((y) => y.shipsFrom).join());
  const riding = cartsOf(quotes([q("lid", "JLC3DP", 1.4), { ...fromPartner("hook", 100, "excluded", "Japan"), shipsWith: "JLC3DP" }]), new Set(["lid", "hook"])).map((c) => landed(c, FX));
  assert.deepEqual(riding.map((x) => x.preferential), [undefined, undefined]);
  const over = landedQuote([fromPartner("hook", 160, "excluded", "Japan")], 10);
  assert.deepEqual([over.preferential, over.outside], [{ countries: ["Japan"] }, undefined]);
});

test("a seller another cart shows charging VAT at checkout through IOSS is taken to use it on a cart from a partner country too", () => {
  // €100.00 without VAT from Japan: 122 + 2.44 without IOSS, 122 + 5 through it. Beside another cart of the same shop
  // whose price, up to €150 from outside the EU, holds VAT, the low figure is IOSS's.
  const jp = () => landedQuote([fromPartner("hook", 100, "excluded", "Japan")]);
  const alone = sellerIoss([jp()])[0];
  assert.deepEqual([alone.outside?.[0], alone.iossBy], [c2(122 + 2.44), undefined]);
  const cn = landedQuote([fromPartner("lid", 40, "included", "China")]);
  const [x] = sellerIoss([jp(), cn]);
  assert.deepEqual([x.outside, x.preferential, x.iossBy?.map((e) => [e.x, e.what])], [[127, c2(122 + 6.1)], { countries: ["Japan"] }, [[cn, "price"]]]);
  // Its shipping with VAT, beside a part up to €150: the same.
  const ship = landedShip([fromPartner("lid", 40, "excluded", "China")], 10, "included");
  assert.deepEqual(sellerIoss([jp(), ship])[0].iossBy?.map((e) => e.what), ["shipping"]);
  // Not a price with VAT over €150 (no IOSS there), from inside the EU, or from either side; not another shop's.
  for (const y of [landedQuote([fromPartner("lid", 200, "included", "China")]), landedQuote([fromPartner("lid", 40, "included", "Germany")]),
    landedQuote([fromPartner("lid", 40, "included")]), landedQuote([quoteLine("plate", "JLCCNC", 40, "included")])])
    assert.deepEqual(sellerIoss([jp(), y])[0].outside?.[0], c2(122 + 2.44), y.cart.shop);
  // Nor a cart with no partner country, which keeps what it was.
  assert.deepEqual(sellerIoss([cn, jp()])[0].iossBy, undefined);
  // A line of the shop riding with VAT in a parcel up to €150 from outside the EU, in order A, shows it for order B.
  const a = [q("lid", "JLC3DP", 14), { ...fromPartner("pin", 20, "included", "Japan"), shipsWith: "JLC3DP" }], b = [fromPartner("hook", 100, "excluded", "Japan")];
  const ab = sellerIoss(cartsOf(quotes([...a, ...b], [{ name: "A", lines: a }, { name: "B", lines: b }]), new Set(["lid", "pin", "hook"])).map((c) => landed(c, FX)));
  const hookB = ab.find((y) => y.cart.ids.includes("hook"))!;
  assert.deepEqual([hookB.cart.order, hookB.outside?.[0], hookB.iossBy?.map((e) => [e.x.cart.shop, e.x.cart.order, e.what])], ["B", 127, [["JLC3DP", "A", "rider"]]]);
});

test("country names: a leading Kingdom of, Principality of or Commonwealth of is the country; the ones that take 'the'", () => {
  assert.deepEqual(["Kingdom of Norway", "Norway, Kingdom of", "Principality of Liechtenstein", "Commonwealth of Dominica", "the Kingdom of Morocco"].map(preferentialCountry),
    ["Norway", "Norway", "Liechtenstein", "Dominica", "Morocco"]);
  // Not a Republic of (the Republic of China is not China) or a Federation of (a part of Bosnia and Herzegovina).
  assert.deepEqual([sameCountry("Republic of China", "China"), preferentialCountry("Federation of Bosnia and Herzegovina")], [false, undefined]);
  for (const c of ["Kingdom of Norway", "Norway, Kingdom of", "Russian Federation", "Democratic Republic of the Congo", "Hashemite Kingdom of Jordan", "Federated States of Micronesia",
    "Netherlands", "UK", "Dominican Republic", "Solomon Islands", "Palestinian Authority", "Korea, Republic of", "Occupied Palestinian Territory", "United Arab Emirates",
    "Principality of Liechtenstein", "Commonwealth of Dominica", "Grand Duchy of Luxembourg", "Union of the Comoros", "Sultanate of Oman", "State of Palestine",
    "Korea (Republic of)", "Iran (Islamic Republic of)", "China, People's Republic of", "Bolivia (Plurinational State of)", "Congo, Democratic Republic of the"])
    assert.equal(takesThe(c), true, c);
  // Not a name still with a comma or brackets once uninverted, said as it is written, nor one ending "of".
  for (const c of ["Norway", "Japan", "China", "South Korea", "Saint Lucia", "Türkiye", "Republican Fab", "Hong Kong, China", "Virgin Islands (U.S.)", "Falkland Islands (Malvinas)",
    "Tanzania, United Republic", "Korea Republic of"]) assert.equal(takesThe(c), false, c);
});
