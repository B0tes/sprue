// Tests of what catalog.json must hold before anything prices from it: the CO2 run's misspelt price break
// ({ qty, unitPrice }) gave a $NaN total with exit 0. Run them with
//   node --test skills/sprue/pipeline/catalog.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { catalogError, catalogProblems } from "./catalog.ts";
import { QUOTED } from "./landed.ts";
import type { Bom } from "./types.ts";

const examples = join(import.meta.dirname, "..", "examples");
const offer = (more: Record<string, unknown> = {}) => ({ supplier: "Adafruit", sku: "4997", mpn: "Adafruit 4997", url: "https://example.com",
  priceBreaks: [{ qty: 1, unitUsd: 2.5 }], stock: "in stock", leadDays: 5, source: "snapshot", capturedAt: "2026-10-21", ...more });
const problems = (raw: unknown, file?: string) => catalogProblems(raw, file).problems;

test("the examples' catalogs hold nothing the quote can't read", () => {
  for (const slug of ["macropad", "ponder"]) {
    const raw = JSON.parse(readFileSync(join(examples, slug, "catalog.json"), "utf8"));
    const bom = JSON.parse(readFileSync(join(examples, slug, "bom.json"), "utf8")) as Bom;
    assert.deepEqual(catalogProblems(raw, "catalog.json", bom), { problems: [], notes: [] }, slug);
  }
});

test("a misspelt price break is named, field and offer, instead of pricing at NaN", () => {
  const raw = { shipping: { Adafruit: 9 }, offers: { cap: [offer({ priceBreaks: [{ qty: 1, unitPrice: 2.5 }] })] } };
  assert.deepEqual(problems(raw), [
    'offers.cap[0] (Adafruit 4997): priceBreaks[0] has a field nothing reads ("unitPrice"; the fields are qty, unitUsd)',
    "offers.cap[0] (Adafruit 4997): priceBreaks[0].unitUsd must be a number of USD per piece, 0 or more, not nothing",
  ]);
  assert.equal(catalogError("catalog.json", problems(raw)),
    'catalog.json can\'t be priced from: offers.cap[0] (Adafruit 4997): priceBreaks[0] has a field nothing reads ("unitPrice"; the fields are qty, unitUsd) (and 1 more: run sprue validate)');
});

test("fields nothing reads, at the top, in an offer or a filament, are problems; _comments and an offer's note are not", () => {
  assert.deepEqual(problems({ shiping: {}, offers: {} }),
    ['its top level has a field nothing reads ("shiping"; the fields are shipping, shippingFirstArticle, shippingRead, shippingBasis, shippingVat, shippingUsdPerEur, shippingVia, shipsWith, filament, offers)']);
  assert.deepEqual(problems({ offers: { cap: [offer({ price: 3 })] } }),
    ['offers.cap[0] (Adafruit 4997) has a field nothing reads ("price"; the fields are supplier, sku, mpn, url, packSize, priceBreaks, stock, leadDays, source, capturedAt, note, shopQuote)']);
  assert.deepEqual(problems({ filament: { PETG: { usdPerKg: 20, gPerCm3: 1.27, url: "u", capturedAt: "d", density: 1 } }, offers: {} }),
    ['filament.PETG has a field nothing reads ("density"; the fields are usdPerKg, gPerCm3, url, capturedAt, densityUrl, leadDays)']);
  const commented = { _why: "prices read 2026-10-21", shipping: { _note: "EU", Adafruit: 9 },
    offers: { _comment: "x", cap: [offer({ _seen: "page", note: "sold in tens" })] } };
  assert.deepEqual(problems(commented), []);
  // offers.digikey.json has its own top level.
  assert.deepEqual(problems({ fetchedAt: "2026-10-21", offers: {} }, "offers.digikey.json"), []);
  assert.deepEqual(problems({ shipping: {}, offers: {} }, "offers.digikey.json"),
    ['its top level has a field nothing reads ("shipping"; the fields are fetchedAt, offers)']);
});

test("each number, stock and source is checked for what the quote does with it", () => {
  const bad = offer({ priceBreaks: [{ qty: 0.5, unitUsd: -1 }], stock: "plenty", leadDays: "5", source: "web", packSize: 0 });
  assert.deepEqual(problems({ shipping: { Adafruit: "9" }, offers: { cap: [bad] } }), [
    'shipping.Adafruit must be a number of USD, 0 or more, not "9"',
    "offers.cap[0] (Adafruit 4997): packSize must be a whole number of pieces, 1 or more, not 0",
    'offers.cap[0] (Adafruit 4997): leadDays must be a number of days, not "5"',
    'offers.cap[0] (Adafruit 4997): source must be one of api, snapshot, formula, estimate, not "web"',
    'offers.cap[0] (Adafruit 4997): stock must be a whole number of pieces, "in stock" or "unknown", not "plenty"',
    "offers.cap[0] (Adafruit 4997): priceBreaks[0].qty must be a whole number of pieces, 1 or more, not 0.5",
    "offers.cap[0] (Adafruit 4997): priceBreaks[0].unitUsd must be a number of USD per piece, 0 or more, not -1",
  ]);
  for (const stock of [0, 120, "in stock", "unknown"]) assert.deepEqual(problems({ offers: { cap: [offer({ stock })] } }), [], String(stock));
  // The small order's shipping, where a figure came from, which fab's parcel a shop rides in, filament and part numbers.
  assert.deepEqual(problems({ shippingFirstArticle: { X: "5" }, shipsWith: { X: 3 }, shippingBasis: { X: 1 },
    filament: { PETG: { usdPerKg: "20", gPerCm3: 0, url: "u", capturedAt: "d", leadDays: "2" } }, offers: { cap: [offer({ mpn: 5187 })] } }), [
    'shippingFirstArticle.X must be a number of USD, 0 or more, not "5"',
    'shippingBasis must map each shop to a sentence, not {"X":1}',
    'shipsWith must map each shop to the fab whose parcel carries it, not {"X":3}',
    'filament.PETG.usdPerKg must be a number over 0, not "20"',
    "filament.PETG.gPerCm3 must be a number over 0, not 0",
    'filament.PETG.leadDays must be a number of days, not "2"',
    "offers.cap[0] (Adafruit 4997): mpn must be text, not 5187",
  ]);
  // A shop riding with itself, or round a loop, has no parcel; a chain ends at a fab that rides in none.
  assert.deepEqual(problems({ shipsWith: { JLC3DP: "JLC3DP" }, offers: {} }), ["shipsWith.JLC3DP rides with itself: name the fab whose parcel carries it, or leave it out"]);
  assert.deepEqual(problems({ shipsWith: { C: "A", A: "B", B: "A" }, offers: {} }),
    ["shipsWith goes round a loop (A rides with B rides with A): one of them must carry the parcel, riding in no other's"]);
  assert.deepEqual(problems({ shipsWith: { JLCMC: "JLCCNC", JLCCNC: "JLC3DP", _note: "x" }, offers: {} }), []);
  assert.deepEqual(problems({ offers: { cap: [offer({ priceBreaks: [] })] } }),
    ["offers.cap[0] (Adafruit 4997): priceBreaks must list at least one { qty, unitUsd }, not []"]);
  assert.deepEqual(problems({ offers: { cap: offer() } }), ["offers.cap must be a list of offers, not " + JSON.stringify(offer())]);
  assert.deepEqual(problems([]), ["the file is not a JSON object"]);
});

test("a quote for a made part from a shop handoff.ts does not list is a note: the hand-off lands its cart in Italy by no rule", () => {
  const bom = { slug: "t", units: 1, lines: [{ id: "bracket", name: "Bracket", role: "bracket", process: "cnc", qtyPerUnit: 1, spec: {}, file: "fab/bracket.step" }] } as Bom;
  const quote = (supplier: string) => ({ supplier, sku: "Q-1", url: "https://example.com/q", stock: "unknown", leadDays: 9, source: "snapshot",
    capturedAt: "2026-11-16", priceBreaks: [{ qty: 1, unitUsd: 90, shopTotal: 90 }],
    shopQuote: { part: "fab/bracket.stl", sha256: "0".repeat(64), spec: {}, currency: "USD", vat: "excluded", expires: "not stated" } });
  assert.deepEqual(catalogProblems({ offers: { bracket: [quote("Weerg"), quote("Acme Machining")] } }, "catalog.json", bom), { problems: [], notes: [
    "catalog.json: offers.bracket[1] (Acme Machining Q-1) is a quote from Acme Machining, which handoff.ts's SHOPS does not list, so Sprue has no rule " +
      "for the charges into Italy from it: `sprue handoff` gives a cart of it Sprue's figure and no landed figure of its own",
  ] });
  // Every shop with a rule, whether it ships from inside the EU, from outside or from either: no note.
  assert.deepEqual(catalogProblems({ offers: { bracket: Object.keys(QUOTED).map(quote) } }, "catalog.json", bom).notes, []);
  assert.ok(["JLCCNC", "Craftcloud", "Weerg"].every((s) => Object.hasOwn(QUOTED, s)));
  // The hand-off looks a shop's rule up by its name as written, so a name in other capitals has none: a note.
  for (const name of ["weerg", "JLCcnc"])
    assert.equal(catalogProblems({ offers: { bracket: [quote(name)] } }, "catalog.json", bom).notes.filter((n) => n.includes(`a quote from ${name}, which handoff.ts's SHOPS does not list`)).length, 1, name);
  // An offer that names no shop is refused for that, and is a quote from no shop the note could name.
  for (const supplier of [undefined, ""]) {
    const { problems, notes } = catalogProblems({ offers: { bracket: [quote(supplier as unknown as string)] } }, "catalog.json", bom);
    assert.deepEqual([problems.some((x) => /supplier must be text/.test(x)), notes.some((n) => /SHOPS/.test(n))], [true, false], String(supplier));
  }
  // A sheet-metal part's quote too, and a print's in metal: each is priced from a shop's quote (quotedPart).
  for (const l of [{ process: "sheet" }, { process: "print", spec: { material: "316L stainless steel", volumeCm3: 1 } }]) {
    const made = { ...bom, lines: [{ ...bom.lines[0], ...l }] } as Bom;
    assert.equal(catalogProblems({ offers: { bracket: [quote("Acme Machining")] } }, "catalog.json", made).notes.filter((n) => /SHOPS/.test(n)).length, 1, l.process);
  }
  // An offer with no shopQuote prices nothing, so only that is said of it.
  const plain = { ...quote("Acme Machining"), shopQuote: undefined, priceBreaks: [{ qty: 1, unitUsd: 90 }] };
  assert.deepEqual(catalogProblems({ offers: { bracket: [plain] } }, "catalog.json", bom).notes, [
    "catalog.json: offers.bracket[0] (Acme Machining Q-1) has no shopQuote, so the quote prices nothing from it: bracket is made (cnc), and Sprue prices it only from a shop's quote recorded as fab/order/bracket/ORDER.md shows",
  ]);
  // A bought line's offer with a shopQuote is read as a plain offer, and a plastic print's is read by nothing (it is
  // priced from rates.json): no cart of either lands as a quote's.
  for (const l of [{ process: "buy" }, { process: "print", spec: { material: "PETG", volumeCm3: 1 } }]) {
    const other = { ...bom, lines: [{ ...bom.lines[0], ...l }] } as Bom;
    assert.equal(catalogProblems({ offers: { bracket: [quote("Acme Machining")] } }, "catalog.json", other).notes.some((n) => /SHOPS/.test(n)), false, l.process);
  }
});

test("shopQuote.shipsFrom is read for Craftcloud's quotes only, and a country not on the EU's list is said, so a misspelt member state is caught", () => {
  const bom = { slug: "t", units: 1, lines: [{ id: "hinge", name: "Hinge", role: "hinge", process: "print", qtyPerUnit: 1, spec: { material: "316L stainless steel", volumeCm3: 1 }, file: "fab/hinge.stl" }] } as Bom;
  const quote = (supplier: string, shipsFrom?: unknown) => ({ supplier, sku: "Q-1", url: "https://example.com/q", stock: "unknown", leadDays: 9, source: "snapshot",
    capturedAt: "2026-11-16", priceBreaks: [{ qty: 1, unitUsd: 90, shopTotal: 90 }],
    shopQuote: { part: "fab/hinge.stl", sha256: "0".repeat(64), spec: {}, currency: "USD", vat: "excluded", expires: "not stated", ...(shipsFrom === undefined ? {} : { shipsFrom }) } });
  const check = (...offers: unknown[]) => catalogProblems({ offers: { hinge: offers } }, "catalog.json", bom);
  // A member state, in any capitals, with "the", as the Czech Republic or as Holland: nothing to say.
  for (const c of ["Germany", "the Netherlands", "ITALY", "Czech Republic", "Holland", "Slovak Republic", "Eire"]) assert.deepEqual(check(quote("Craftcloud", c)), { problems: [], notes: [] }, c);
  // Any other name counts as outside the EU, which is right for China and wrong for a misspelt Germany; and the note
  // says whether it is read as a country with a preferential arrangement with the EU, as South Africa and St Lucia are.
  const notOn = "It is none of the countries with a trade agreement or customs union with the EU as Sprue spells them (landed.ts PREFERENTIAL), so Sprue counts the €3 duty on its parts";
  // England is a part of the United Kingdom, not another name of it; "UK" is read as the United Kingdom, with "the".
  for (const [c, pref] of [["China", notOn], ["Germnay", notOn], ["Deutschland", notOn], ["USA", notOn], ["England", notOn],
    ["UK", "Sprue reads it as the United Kingdom, which has a trade agreement or customs union with the EU (landed.ts PREFERENTIAL), so its parts may skip the €3 duty without IOSS"],
    ["South Africa", "Sprue reads it as South Africa, which has a trade agreement or customs union with the EU (landed.ts PREFERENTIAL), so its parts may skip the €3 duty without IOSS"],
    ["St Lucia", "Sprue reads it as Saint Lucia, which has a trade agreement or customs union with the EU (landed.ts PREFERENTIAL), so its parts may skip the €3 duty without IOSS"]])
    assert.deepEqual(check(quote("Craftcloud", c)), { problems: [], notes: [
      `catalog.json: offers.hinge[0] (Craftcloud Q-1): shopQuote.shipsFrom ${JSON.stringify(c)} is not one of the EU's member states as Sprue spells them (landed.ts EU_COUNTRIES), so Sprue counts it as outside the EU, and a Craftcloud cart whose every part is priced from quotes naming countries outside it lands from outside, as a parcel from each country they name (landed.ts OUTSIDE_ALIASES reads a few other names as one), so spell one country one way: if the partner is in the EU, spell its country as that list does, and if this names no one country, leave shipsFrom out. ${pref}`,
    ] }, c);
  // A shop that lands from one side reads no country: said, as nothing reads it.
  assert.deepEqual(check(quote("Weerg", "Germany"), quote("JLCCNC", "China")).notes, [
    "catalog.json: offers.hinge[0] (Weerg Q-1): shopQuote.shipsFrom is read only for a shop whose partner may ship from either side of the EU's border (Craftcloud), and Sprue lands Weerg's quotes from inside the EU, so nothing reads it",
    "catalog.json: offers.hinge[1] (JLCCNC Q-1): shopQuote.shipsFrom is read only for a shop whose partner may ship from either side of the EU's border (Craftcloud), and Sprue lands JLCCNC's quotes from outside the EU, so nothing reads it",
  ]);
  // A country for each count: each said by its count, a member state's not at all, a shop on one side's once.
  const counts = (supplier: string, shipsFrom: Record<string, string>) => {
    const o = quote(supplier, shipsFrom);
    return { ...o, priceBreaks: [{ qty: 1, unitUsd: 90, shopTotal: 90 }, { qty: 10, unitUsd: 80, shopTotal: 800 }, { qty: 50, unitUsd: 70, shopTotal: 3500 }] };
  };
  assert.deepEqual(check(counts("Craftcloud", { "1": "Germany", "10": "Holland" })), { problems: [], notes: [] });
  assert.deepEqual(check(counts("Craftcloud", { _note: "from the quote's page", "1": "Germany" })), { problems: [], notes: [] });
  assert.deepEqual(check(counts("Craftcloud", { "1": "Germany", "10": "Chnia", "50": "USA" })).notes, ["10", "50"].map((k) =>
    `catalog.json: offers.hinge[0] (Craftcloud Q-1): shopQuote.shipsFrom["${k}"] ${JSON.stringify(k === "10" ? "Chnia" : "USA")} is not one of the EU's member states as Sprue spells them (landed.ts EU_COUNTRIES), so Sprue counts it as outside the EU, and a Craftcloud cart whose every part is priced from quotes naming countries outside it lands from outside, as a parcel from each country they name (landed.ts OUTSIDE_ALIASES reads a few other names as one), so spell one country one way: if the partner is in the EU, spell its country as that list does, and if this names no one country, leave that count out. It is none of the countries with a trade agreement or customs union with the EU as Sprue spells them (landed.ts PREFERENTIAL), so Sprue counts the €3 duty on its parts`));
  assert.deepEqual(check(counts("Weerg", { "1": "Germany", "10": "China" })).notes, [
    "catalog.json: offers.hinge[0] (Weerg Q-1): shopQuote.shipsFrom is read only for a shop whose partner may ship from either side of the EU's border (Craftcloud), and Sprue lands Weerg's quotes from inside the EU, so nothing reads it",
  ]);
  // A count refused for its word is refused, not noted.
  const refused = check(counts("Craftcloud", { "1": "Germany", "10": "not stated" }));
  assert.match(refused.problems.join("\n"), /shopQuote\.shipsFrom\["10"\] must be the country/);
  assert.deepEqual(refused.notes, []);
  // A shop with no rule gets the SHOPS note alone; a line priced from no quote (a plastic print) none of these.
  for (const c of ["Germany", "China"]) assert.equal(check(quote("Acme Machining", c)).notes.filter((n) => /shipsFrom/.test(n)).length, 0, c);
  const plastic = { ...bom, lines: [{ ...bom.lines[0], spec: { material: "PETG", volumeCm3: 1 } }] } as Bom;
  assert.deepEqual(catalogProblems({ offers: { hinge: [quote("Craftcloud", "Germnay")] } }, "catalog.json", plastic).notes.filter((n) => /shipsFrom/.test(n)), []);
  // A country it must name, where it is there at all: not blank, not text, nor a word for none or for the EU as a
  // whole, which would land the cart from outside it. Refused, and no note besides.
  for (const bad of ["", "  ", 7, null, "not stated", "Not Stated", "Not stated.", "not specified", "unknown", "n.a.", "N/A", "EU", "E.U.", "the European Union", "Europe", "Western Europe", "worldwide", "?", "TBD", "various", "Benelux", "Scandinavia", "Asia-Pacific", "North America", "Middle East"])
    for (const shop of ["Craftcloud", "Weerg"]) {
      const { problems, notes } = check(quote(shop, bad));
      assert.match(problems.join("\n"), /shopQuote\.shipsFrom must be the country the shop's quote says the part ships from/, `${shop} ${JSON.stringify(bad)}`);
      assert.deepEqual(notes.filter((n) => /shipsFrom/.test(n)), [], `${shop} ${JSON.stringify(bad)}`);
    }
  assert.doesNotThrow(() => check({ ...quote("Craftcloud"), shopQuote: null }));
});

test("shopQuote.readFor names the country of the address the quote was read for, and only Italy is taken", () => {
  const bom = { slug: "t", units: 1, lines: [{ id: "hinge", name: "Hinge", role: "hinge", process: "print", qtyPerUnit: 1, spec: { material: "316L stainless steel", volumeCm3: 1 }, file: "fab/hinge.stl" }] } as Bom;
  const quote = (supplier: string, readFor?: unknown, vat = "included") => ({ supplier, sku: "Q-1", url: "https://example.com/q", stock: "unknown", leadDays: 9, source: "snapshot",
    capturedAt: "2026-11-16", priceBreaks: [{ qty: 1, unitUsd: 90, shopTotal: 90 }],
    shopQuote: { part: "fab/hinge.stl", sha256: "0".repeat(64), spec: {}, currency: "USD", vat, expires: "not stated", ...(readFor === undefined ? {} : { readFor }) } });
  const check = (...offers: unknown[]) => catalogProblems({ offers: { hinge: offers } }, "catalog.json", bom);
  // Italy, however spelt, or no address: nothing to say, from any shop and whatever the quote's word on VAT.
  for (const it of [undefined, "Italy", "ITALY", "the Italy", "Italy."])
    for (const shop of ["Weerg", "Xometry Europe", "JLCCNC", "Craftcloud"]) for (const vat of ["included", "excluded", "not stated"])
      assert.deepEqual(check(quote(shop, it, vat)), { problems: [], notes: [] }, `${shop} ${vat} ${JSON.stringify(it)}`);
  // Another country, in the EU or outside it, or Italy's name in another language, is refused, whatever the VAT:
  // written again in English, or the quote read again for Italy.
  for (const c of ["Germany", "Spain", "China", "United States", "Italia"]) for (const vat of ["included", "excluded"])
    assert.deepEqual(check(quote("Xometry Europe", c, vat)).problems, [
      `offers.hinge[0] (Xometry Europe Q-1): shopQuote.readFor is ${JSON.stringify(c)}, which Sprue does not read as Italy: if the quote was read for an address in Italy, write "Italy", in English; if it was read for another country, read it again for an address in Italy, as the hand-off lands the part there and a total with VAT holds the VAT charged for the country it is read for (a shop may choose its partner and shipping by the address too)`,
    ], `${c} ${vat}`);
  // A word for no country, or no text: refused as no country.
  for (const bad of ["", "  ", 7, null, "not stated", "EU", "Europe", "worldwide"])
    assert.deepEqual(check(quote("Weerg", bad)).problems, [
      `offers.hinge[0] (Weerg Q-1): shopQuote.readFor must be the country of the address the quote was read for, in English ("Italy"), not ${JSON.stringify(bad)}: leave it out where you don't know it`,
    ], JSON.stringify(bad));
});

test("shippingVat says, for a shop whose shipping was read at its checkout and that quoted a part, whether it holds VAT", () => {
  const quote = (supplier: string) => ({ supplier, sku: "Q-1", url: "https://example.com/q", stock: "unknown", leadDays: 9, source: "snapshot",
    capturedAt: "2026-11-16", priceBreaks: [{ qty: 1, unitUsd: 90, shopTotal: 90 }],
    shopQuote: { part: "fab/bracket.stl", sha256: "0".repeat(64), spec: {}, currency: "USD", vat: "excluded", expires: "not stated" } });
  const raw = (shippingVat: unknown, more: Record<string, unknown> = {}) =>
    ({ shipping: { Weerg: 12, Laserboost: 30, JLCCNC: 20 }, shippingRead: ["Weerg", "JLCCNC"], shippingVat,
      offers: { bracket: [quote("Weerg"), quote("JLCCNC")], cap: [offer()] }, ...more });
  // Each of the three words, and a comment, is read.
  assert.deepEqual(problems(raw({ Weerg: "included", JLCCNC: "excluded", _note: "read at checkout 2026-12-08" })), []);
  assert.deepEqual(problems(raw({ Weerg: "not stated" })), []);
  // Anything else is named, whole.
  for (const bad of [{ Weerg: "yes" }, { Weerg: true }, ["Weerg"], "included"])
    assert.deepEqual(problems(raw(bad)), [
      `shippingVat must map each shop to "excluded", "included" or "not stated" (whether the shipping its checkout showed holds VAT), not ${JSON.stringify(bad)}`,
    ], JSON.stringify(bad));
  // A shop whose shipping is an estimate, or that quoted nothing (as once a quote for a changed part is taken out), has
  // no checkout figure a cart of its quote takes: nothing reads what is said of it, so it is a note, and prices go on.
  assert.deepEqual(catalogProblems(raw({ Laserboost: "included" })), { problems: [], notes: [
    "catalog.json: shippingVat.Laserboost says whether Laserboost's shipping holds VAT, but Laserboost is not in shippingRead, so its figure is an estimate and nothing reads it: say it only of a figure read at the shop's checkout",
  ] });
  assert.deepEqual(catalogProblems(raw({ Adafruit: "excluded" }, { shippingRead: ["Adafruit"] })), { problems: [], notes: [
    "catalog.json: shippingVat.Adafruit says whether Adafruit's shipping holds VAT, but no offer from Adafruit holds a shopQuote, so nothing reads it: only a cart priced from a shop's quote takes its shipping with or without VAT",
  ] });
  assert.deepEqual(catalogProblems(raw({ Weerg: "included" }, { offers: { cap: [offer()] } })).notes.length, 1);
  // A shop so named as a property every object has is refused as in every other map of shops.
  assert.match(problems(raw({ toString: "included" }))[0], /^"toString" \(shippingVat\.toString\) is a name every object/);
});

test("shippingVia names, for a shop whose shipping was read at its checkout and that quoted a part, the service its parcel goes by", () => {
  const quote = (supplier: string) => ({ supplier, sku: "Q-1", url: "https://example.com/q", stock: "unknown", leadDays: 9, source: "snapshot",
    capturedAt: "2026-11-16", priceBreaks: [{ qty: 1, unitUsd: 90, shopTotal: 90 }],
    shopQuote: { part: "fab/bracket.stl", sha256: "0".repeat(64), spec: {}, currency: "USD", vat: "excluded", expires: "not stated" } });
  const raw = (shippingVia: unknown, more: Record<string, unknown> = {}) =>
    ({ shipping: { Weerg: 12, Laserboost: 30, JLC3DP: 20, JLCCNC: 20 }, shippingRead: ["Weerg", "JLC3DP", "JLCCNC"], shippingVia,
      offers: { bracket: [quote("Weerg"), quote("JLC3DP"), quote("JLCCNC")], cap: [offer()] }, ...more });
  // A service for each shop, as its checkout names it, and a comment, are read: JLC3DP's EuroPacket however spelt, and
  // any service of a shop whose rule reads none (JLCCNC's page names no line that pays no fee), with no note.
  assert.deepEqual(catalogProblems(raw({ JLC3DP: "EuroPacket", Weerg: "BRT", JLCCNC: "EuroPacket", _note: "read 2026-12-16" })), { problems: [], notes: [] });
  assert.deepEqual(catalogProblems(raw({ JLC3DP: "Euro Packet" })), { problems: [], notes: [] });
  // Anything else is named, whole: no text, empty text, or no map.
  for (const bad of [{ JLC3DP: true }, { JLC3DP: "" }, { JLC3DP: "  " }, { JLC3DP: null }, ["EuroPacket"], "EuroPacket"])
    assert.deepEqual(problems(raw(bad)), [
      `shippingVia must map each shop to the shipping service its checkout ships the order by, as it names it ("EuroPacket"), not ${JSON.stringify(bad)}`,
    ], JSON.stringify(bad));
  // A shop whose shipping is an estimate, or that quoted nothing, has no checkout figure a cart of its quote takes: a
  // note, and prices go on.
  assert.deepEqual(catalogProblems(raw({ Laserboost: "UPS" })), { problems: [], notes: [
    "catalog.json: shippingVia.Laserboost names the service Laserboost's parcel goes by, but Laserboost is not in shippingRead, so its figure is an estimate and nothing reads it: name it only for a figure read at the shop's checkout",
  ] });
  assert.deepEqual(catalogProblems(raw({ Adafruit: "UPS" }, { shippingRead: ["Adafruit"] })), { problems: [], notes: [
    "catalog.json: shippingVia.Adafruit names the service Adafruit's parcel goes by, but no offer from Adafruit holds a shopQuote, so nothing reads it: only a cart priced from a shop's quote takes its service",
  ] });
  // JLC3DP by another service: the figures count the fee, which a misspelt EuroPacket would leave in unseen.
  for (const via of ["DHL Express", "Euro Pakket"])
    assert.deepEqual(catalogProblems(raw({ JLC3DP: via })), { problems: [], notes: [
      `catalog.json: shippingVia.JLC3DP is ${JSON.stringify(via)}, so the figures into Italy count the €2 handling fee on JLC3DP's parcel: only EuroPacket leaves it out, as JLCPCB's FAQ, which JLC3DP's notice points to, says that line pays none. Where the checkout ships it by EuroPacket, write just EuroPacket: Sprue reads that name alone, whatever its case or spaces`,
    ] }, via);
  // Beside shippingVat, each is noted on its own.
  assert.deepEqual(catalogProblems(raw({ Laserboost: "UPS" }, { shippingVat: { Laserboost: "included" } })).notes.length, 2);
  assert.match(problems(raw({ toString: "EuroPacket" }))[0], /^"toString" \(shippingVia\.toString\) is a name every object/);
});

test("shippingUsdPerEur gives, for a shop whose shipping was read at its checkout in euros and that quoted a part, the rate it was converted at", () => {
  const quote = (supplier: string) => ({ supplier, sku: "Q-1", url: "https://example.com/q", stock: "unknown", leadDays: 9, source: "snapshot",
    capturedAt: "2026-11-16", priceBreaks: [{ qty: 1, unitUsd: 90, shopTotal: 90 }],
    shopQuote: { part: "fab/bracket.stl", sha256: "0".repeat(64), spec: {}, currency: "USD", vat: "excluded", expires: "not stated" } });
  const raw = (shippingUsdPerEur: unknown, more: Record<string, unknown> = {}) =>
    ({ shipping: { Weerg: 12, Laserboost: 30, JLCCNC: 20 }, shippingRead: ["Weerg", "JLCCNC"], shippingUsdPerEur,
      offers: { bracket: [quote("Weerg"), quote("JLCCNC")], cap: [offer()] }, ...more });
  // A rate for each shop, either end of the range, and a comment, are read.
  assert.deepEqual(problems(raw({ Weerg: 1.1165, JLCCNC: 0.5, _note: "fx.json's of 2026-12-12" })), []);
  assert.deepEqual(problems(raw({ Weerg: 2 })), []);
  // Anything else is named, whole: a rate past the range, one as text, none, or no map.
  for (const bad of [{ Weerg: 2.01 }, { Weerg: 0.49 }, { Weerg: "1.17" }, { Weerg: null }, { Weerg: -1 }, [1.17], 1.17])
    assert.deepEqual(problems(raw(bad)), [
      `shippingUsdPerEur must map each shop to the dollars to the euro you converted the euros its checkout showed at, between 0.5 and 2, not ${JSON.stringify(bad)}`,
    ], JSON.stringify(bad));
  // A shop whose shipping is an estimate, or that quoted nothing, has no checkout figure a cart of its quote takes back
  // into euros: a note, and prices go on.
  assert.deepEqual(catalogProblems(raw({ Laserboost: 1.17 })), { problems: [], notes: [
    "catalog.json: shippingUsdPerEur.Laserboost gives the rate Laserboost's shipping was converted at, but Laserboost is not in shippingRead, so its figure is an estimate and nothing reads it: give it only for a figure read at the shop's checkout in euros",
  ] });
  assert.deepEqual(catalogProblems(raw({ Adafruit: 1.17 }, { shippingRead: ["Adafruit"] })), { problems: [], notes: [
    "catalog.json: shippingUsdPerEur.Adafruit gives the rate Adafruit's shipping was converted at, but no offer from Adafruit holds a shopQuote, so nothing reads it: only a cart priced from a shop's quote takes its shipping back into euros at it",
  ] });
  // Beside shippingVat, each is noted on its own.
  assert.deepEqual(catalogProblems(raw({ Laserboost: 1.17 }, { shippingVat: { Laserboost: "included" } })).notes.length, 2);
  assert.match(problems(raw({ toString: 1.17 }))[0], /^"toString" \(shippingUsdPerEur\.toString\) is a name every object/);
});

test("offers for a line bom.json lacks, or makes, are notes: they change no price", () => {
  const bom = { slug: "t", units: 1, lines: [{ id: "lid", name: "Lid", role: "case", process: "print", qtyPerUnit: 1, spec: {} }] } as Bom;
  assert.deepEqual(catalogProblems({ offers: { lid: [offer()], gone: [offer()] } }, "catalog.json", bom), { problems: [], notes: [
    "catalog.json: offers for lid, which is made (print), not bought, so nothing reads them",
    'catalog.json: offers for "gone", which bom.json has no line for, so nothing reads them',
  ] });
});

test("a shop named as a property every object has is a problem, so no command prices from it", () => {
  // Where a map of shops has no entry for "toString", a lookup by it finds Object.prototype's function, so the page
  // summed a shop so named as no number and said it rode in a "function Object()" parcel. A key starting with _ is a
  // comment. A line's offers and a material's filament are found by their own keys, so those can be any name.
  const raw = JSON.parse(JSON.stringify({ shipping: { toString: 2, Adafruit: 1, _note: "x" }, shippingRead: ["valueOf"],
    shipsWith: { toString: "constructor", R: "JLCPCB" }, filament: { constructor: { usdPerKg: 20, gPerCm3: 1.24, url: "https://example.com/pla", capturedAt: "2026-11-26" }, _note: "x" },
    offers: { cap: [offer({ supplier: "toString" }), offer()], hasOwnProperty: [offer()] } }));
  raw.shippingBasis = JSON.parse('{"__proto__": "a comment, as it starts with _"}');
  const said = (name: string, where: string) => `"${name}" (${where}) is a name every object in JavaScript has as a property: where Sprue `
    + "has no figure for it, it would read that property as one, so name it another way (with a capital or a word added)";
  assert.deepEqual(problems(raw), [
    said("toString", "shipping.toString, shipsWith.toString, offers.cap[0].supplier"),
    said("constructor", "shipsWith.toString's fab"),
    said("valueOf", "shippingRead[0]"),
  ]);
  assert.match(catalogError("catalog.json", problems(raw)), /^catalog\.json can't be priced from: "toString" \(shipping\.toString/);
  // With a capital, a shop is a name like any other.
  assert.deepEqual(problems({ shipping: { ToString: 2 }, shipsWith: { ToString: "JLCPCB" }, offers: { cap: [offer({ supplier: "ToString" })] } }), []);
});
