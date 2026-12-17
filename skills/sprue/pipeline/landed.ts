// Sprue's price of the made parts in euros, landed in Italy: the numbers behind the hand-off's "In Italy, in euros"
// (handoff.ts writes the words). The quote is in USD for request.json's region; a person in Italy pays in euros, and a
// parcel from outside the EU pays the EU's charges on the way in. Each was read by hand, on the page handoff.ts cites:
//   the rate      fx.json: the ECB's reference rate of a date, for information only (a shop and a card use their own)
//   VAT           22% in Italy, on a parcel of any value: collected at the checkout by a seller in IOSS (a parcel up to
//                 €150), else on import by the courier, who usually adds a clearance fee of its own
//   the €3 duty   on a parcel up to €150 sold to a consumer, 1 July 2026 to 1 July 2028, per item: goods with the same
//                 tariff classification and description are one item however many pieces, and customs charge it per
//                 line of the declaration; not on goods that benefit from the EU's preferential measures under its
//                 trade agreement or customs union with their country (PREFERENTIAL: of its preferential origin, or in
//                 free circulation there under a customs union), declared in full (H1) with the preference claimed,
//                 where the parcel's VAT is not collected through IOSS: they pay their preferential rate instead
//                 (Delegated Regulation (EU) 2015/2446, Article 1, point (24), as replaced by Delegated Regulation
//                 C(2026) 2760; the Commission's guidance of 5 October 2026, 5.4)
//   the €2 fee    the EU's handling fee, per item counted the same way, on a parcel of any value sold to a consumer,
//                 since 1 November 2026; whoever declares the parcel owes it and may pass it on: with no VAT when you
//                 pay it at clearance of a parcel whose VAT IOSS collected, with 22% when the seller charges it at
//                 checkout or the courier collects the import VAT (the Commission's guidance of 5 October 2026, 9.2);
//                 JLCPCB's FAQ, which JLC3DP's notice points to, names its EuroPacket line under its DDP option and
//                 says it incurs none, so Sprue counts a JLC3DP parcel from its quote that catalog.json's shippingVia
//                 says goes by it as shipping DDP, with no fee (feeFreeVia)
// Sprue can't tell how the seller will declare a parcel, so a cart of n parts counts 1 to n items, and each figure is a
// low and a high one (one, where they meet). Sprue's shipping is the quote's, for request.json's region, not a price to Italy. Each line is
// converted to the cent on its own, so a part's figure and its cart's add up. Nothing here fetches or reads the clock.
// A cart with a line priced from a shop's quote (catalog.json shopQuote) lands by where its shop ships from (QUOTED)
// and the VAT each line's price holds, as its quote records it (Craftcloud's as not saying, as the partner that makes
// the part may be on either side of the border, but where every line's quote says the country its partner ships
// from, shopQuote.shipsFrom, all on one side: then from that side, as its quotes say, and from partners in more than
// one country outside the EU as a parcel from each country, each with its own €150 line and items). Its shipping is the figure catalog.json records for the
// shop, which Sprue counts as the shipping to Italy, holding VAT as catalog.json's shippingVat says (but Craftcloud's,
// as its quotes' word), or where it does not say, either way. From inside the EU it clears no customs; the
// seller charges VAT: Italy's 22% from a seller in Italy, and from one in another EU country Italy's, though it may
// charge its own country's where the parcel ships from there and its sales to people in other EU countries stayed
// under €10,000 this year and last (the EU's place-of-supply rule): not where a partner ships it from another country.
// A total with VAT holds the VAT charged for the country its quote was read for: where the quote records an address in Italy
// (shopQuote.readFor, which catalog.ts takes for no other country), it is the VAT charged for Italy, whichever rate that
// is; where it records none, Sprue takes it as read for Italy, but from a seller in another EU country as maybe holding
// the seller's own rate where Italy's 22% is charged.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { errorText, isDay } from "./io.ts";
import type { QuoteLine, Quotes, ShopQuote } from "./types.ts";

/** US dollars to the euro, as fx.json gives it: the rate of `date`, from `url`, read on `read`. */
export type Fx = { usdPerEur: number; date: string; source: string; url: string; read: string };


/** The dollars to the euro Sprue takes as a rate: the euro has been between about 0.8 and 1.6 dollars since 1999. */
export const USD_PER_EUR = [0.5, 2] as const;

/** pipeline/fx.json, or the file given; throws, saying what is wrong, on one Sprue can't use. */
export function loadFx(file = join(import.meta.dirname, "fx.json")): Fx {
  let fx: Partial<Fx>;
  try {
    fx = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`pipeline/fx.json can't be read (${errorText(e)})`);
  }
  const bad = !fx || typeof fx !== "object" ? "it is not an object"
    : typeof fx.usdPerEur !== "number" || !(fx.usdPerEur >= USD_PER_EUR[0] && fx.usdPerEur <= USD_PER_EUR[1])
      ? `usdPerEur is not a number of dollars to the euro (${USD_PER_EUR[0]} to ${USD_PER_EUR[1]})`
    : !isDay(fx.date) ? "date is not a day (YYYY-MM-DD)"
    : !isDay(fx.read) ? "read is not a day (YYYY-MM-DD)"
    : fx.read < fx.date ? "read is before date: a rate can't be read before its day"
    : typeof fx.url !== "string" || !/^https:\/\/\S+$/.test(fx.url) ? "url is not an https page"
    : typeof fx.source !== "string" || !fx.source.trim() ? "source is empty" : undefined;
  if (bad) throw new Error(`pipeline/fx.json: ${bad}`);
  return fx as Fx;
}

/** Days from the rate's date to `day` (YYYY-MM-DD). */
export const fxAge = (fx: Fx, day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${fx.date}T00:00:00Z`)) / 86_400_000);
/** A rate more than this many days older than the folder is said to be out of date. */
export const FX_OLD_DAYS = 31;

export const VAT_IT = 0.22, DUTY_EUR = 3, FEE_EUR = 2, LOW_VALUE_EUR = 150;
/** A parcel this close to €150 may fall on either side: customs converts at its own rate, and a shop counts its own way. */
export const NEAR_EUR = 20;
const vat = (eur: number) => eur * (1 + VAT_IT);
/** To the cent, a half cent up: 13.75 x 1.22 is 16.775, €16.78, though in binary floats it is 16.774999... */
export const cents = (eur: number) => Math.round(Number((eur * 100).toPrecision(12))) / 100;
/** Dollars less a tax they hold that Italy does not pay, to the cent as the hand-off shows dollars (io.ts usd(),
 * toFixed), so the euros are the dollars it shows, converted. */
export const untaxed = (usd: number, usTax = 1) => Number((usd / usTax).toFixed(2));
/** Dollars in euros at `fx`, to the cent, less a tax the dollars hold that Italy does not pay: the dollars as shown,
 * converted, so a "$10.01, or €8.97" pair is the rate's. */
export const toEur = (usd: number, fx: Fx, usTax = 1) => cents(untaxed(usd, usTax) / fx.usdPerEur);

/** How a print service's price lands in Italy. */
export type ItalyRule = {
  /** Where its parcel comes from: either side of the EU's border (its partner decides), or outside the EU. */
  from: "either" | "outside";
  /** A tax Sprue's rate holds that an order to Italy does not pay: the parts' figure is divided by it. */
  usTax?: number;
  /** Where its terms put VAT (where it applies) and regular shipping in its price; undefined when they don't, and its
   * checkout adds VAT (IOSS) on a parcel up to €150. */
  allIn?: string;
  /** It ships DDP (the shop collects the import charges at its checkout) where you choose it. */
  ddp?: boolean;
};

/** The rule of each print service rates.json prices, by its name in quotes.json. */
export const ITALY: Record<string, ItalyRule> = {
  // Its terms (8.1.2) put VAT where it applies, packaging and regular shipping in the price, and customs, duties and
  // import taxes outside it (8.2). Its partners are in Europe, North America and Asia.
  Craftcloud: { from: "either", allIn: "its terms, 8.1.2" },
  // rates.json's JLC3DP rate is $0.275/g x 1.01 g/cm3 x 1.40: the 40% advance tax JLC3DP collects on orders to the US
  // only. Its EU notice: its IOSS collects the VAT, not the €3, paid on import or, with DDP, at its checkout.
  JLC3DP: { from: "outside", usTax: 1.4, ddp: true },
};

/** Whether a line's price holds VAT: a shop's quote's `vat`, as catalog.json records it. */
export type VatHeld = ShopQuote["vat"];
/** The EU's 27 member states, by their English names, as a quote's shipsFrom is read: any other country is outside the
 * EU. A territory outside the EU's VAT area (the Canary Islands, for one) is not told apart from its country. */
export const EU_COUNTRIES = ["Austria", "Belgium", "Bulgaria", "Croatia", "Cyprus", "Czechia", "Denmark", "Estonia", "Finland", "France",
  "Germany", "Greece", "Hungary", "Ireland", "Italy", "Latvia", "Lithuania", "Luxembourg", "Malta", "Netherlands", "Poland", "Portugal",
  "Romania", "Slovakia", "Slovenia", "Spain", "Sweden"];
/** Other English names of member states, by their letters only (countryKey), as Sprue reads them. */
const EU_ALIASES: Record<string, string> = { czechrepublic: "czechia", holland: "netherlands", slovakrepublic: "slovakia",
  republicofireland: "ireland", eire: "ireland" };
/** Other names of countries outside the EU, by their letters only (countryKey), as Sprue reads them: landed() counts a
 * parcel from each country a cart's quotes name, so two names of one are one country. A name not here is its own
 * country, which `sprue validate` notes (catalog.ts), so a country spelt two other ways is seen. A place with customs
 * of its own (Hong Kong) is not another name of its country, and a part of one (England, Scotland, Wales) is not read
 * as all of it. DG Trade's spellings of countries on PREFERENTIAL ("St
 * Lucia", "Palestinian Authority") are here. */
const OUTSIDE_ALIASES: Record<string, string> = { us: "unitedstates", usa: "unitedstates", unitedstatesofamerica: "unitedstates",
  uk: "unitedkingdom", gb: "unitedkingdom", greatbritain: "unitedkingdom", britain: "unitedkingdom",
  unitedkingdomofgreatbritainandnorthernireland: "unitedkingdom", prc: "china", prchina: "china", chinaprc: "china",
  peoplesrepublicofchina: "china", mainlandchina: "china", chinamainland: "china", hongkongsar: "hongkong", korea: "southkorea",
  republicofkorea: "southkorea", korearepublicof: "southkorea", turkiye: "turkey", uae: "unitedarabemirates",
  russianfederation: "russia", republicofturkiye: "turkey", republicofturkey: "turkey",
  stkittsandnevis: "saintkittsandnevis", stlucia: "saintlucia",
  stvincentandthegrenadines: "saintvincentandthegrenadines", palestinianauthority: "palestine", stateofpalestine: "palestine",
  ivorycoast: "cotedivoire", swaziland: "eswatini", republicofmoldova: "moldova", macedonia: "northmacedonia",
  republicofnorthmacedonia: "northmacedonia", koreasouth: "southkorea", bosniaherzegovina: "bosniaandherzegovina",
  stvincentandgrenadines: "saintvincentandthegrenadines", saintvincentandgrenadines: "saintvincentandthegrenadines",
  palestinianterritories: "palestine", occupiedpalestinianterritory: "palestine" };
/** The tail of a name some lists write inverted: "Republic of", "People's Republic of", "Federated States of",
 * "Democratic Republic of the", "The", "South". */
const INVERTED = String.raw`(?:the\s+)?(?:[\p{L}'’]+\s+)*?(?:republic|states?|kingdom|federation|principality|commonwealth)\s+of(?:\s+the)?|the|south|north`;
/** A name some lists write inverted, after a comma ("Korea, Republic of", "China, People's Republic of", "Bahamas, The",
 * "Korea, South") or in brackets ("Korea (the Republic of)", "Iran (Islamic Republic of)", "Bahamas (The)"), in its
 * running order ("Republic of Korea", "People's Republic of China", "The Bahamas", "the Republic of Korea", "Islamic
 * Republic of Iran"); any other as it is ("Hong Kong, China", "Virgin Islands (U.S.)"). */
export const uninverted = (name: string) =>
  name.trim().replace(new RegExp(`^([^,()]+?)\\s*(?:,\\s*(${INVERTED})|\\(\\s*(${INVERTED})\\s*\\))$`, "iu"), (_, n: string, a?: string, b?: string) => `${a ?? b} ${n}`);
/** Whether a country's name, in its running order (uninverted), takes "the" in a sentence: "the Netherlands", "the
 * United Kingdom", "the USA", "the Dominican Republic", "the Kyrgyz Republic", "the Solomon Islands", "the Palestinian
 * Authority", "the State of Palestine", "the Occupied Palestinian Territory", "the Republic of Korea", "the Kingdom of
 * Norway", "the Russian Federation", "the Democratic Republic of the Congo", "the Plurinational State of Bolivia". A
 * name still with a comma or brackets once uninverted ("Hong Kong, China", "Virgin Islands (U.S.)") is said as it is
 * written, without one. */
export const takesThe = (name: string) => {
  const n = uninverted(name);
  return !/[,()]/.test(n) && /^(netherlands|philippines|bahamas|comoros|gambia|maldives|holy see|united\b|palestinian\b|(republic|state|kingdom|principality|grand duchy|commonwealth|federation|federated states|union|sultanate) of\s+\S|.*\b(republic|kingdom|federation|emirates|territory|territories|islands)$|.*\b(republic|kingdom|states?) of\s+\S|(uae|usa?|uk|u\.s\.(a\.)?|u\.k\.)$)/i.test(n);
};
/** A country's name as Sprue compares it: in its running order (uninverted), its letters only, in lower case, "&" as
 * "and", without a leading "the", "Kingdom of", "Principality of", "Grand Duchy of" or "Commonwealth of" ("Kingdom of
 * Norway" and "Norway"; not "Republic of", as the Republic of China is not China, nor "Federation of", as the
 * Federation of Bosnia and Herzegovina is a part of its country), or accents ("Viet Nam" and "Vietnam", "Curaçao" and "Curacao", "Trinidad & Tobago"
 * and "Trinidad and Tobago"), a member state's other English name (EU_ALIASES) as EU_COUNTRIES spells it, and another
 * name of a country outside the EU (OUTSIDE_ALIASES) as one. A name in no Latin letters is compared as it is written. */
const countryKey = (name: string) => {
  const k = uninverted(name).toLowerCase().replace(/&/g, " and ").replace(/^the\s+/, "").replace(/^(kingdom|principality|grand duchy|commonwealth) of (the )?/, "")
    .replace(/\s+/g, " "), l = k.normalize("NFD").replace(/[^a-z]/g, "");
  return Object.hasOwn(EU_ALIASES, l) ? EU_ALIASES[l] : Object.hasOwn(OUTSIDE_ALIASES, l) ? OUTSIDE_ALIASES[l] : l || k;
};
/** A name's letters only, as NOT_A_COUNTRY is compared: "Not stated.", "E.U." and "n.a." are "notstated", "eu", "na". */
const letters = (name: string) => countryKey(name).replace(/[^a-z]/g, "");
/** Words a quote's shipsFrom may hold that name no one country, matched whole: a quote that does not say, or a region
 * (Europe and any name with it is refused below). Any other name off EU_COUNTRIES counts as a country outside the EU,
 * which `sprue validate` notes (catalog.ts). */
const NOT_A_COUNTRY = [
  "not stated", "not specified", "unspecified", "not disclosed", "undisclosed", "unknown", "tbd", "tba", "n/a", "none", "various", "varies",
  "multiple", "mixed", "several", "other", "any", "anywhere", "global", "worldwide", "international",
  "eu", "european union", "benelux", "dach", "iberia", "scandinavia", "nordics", "nordic countries", "baltics", "baltic states", "balkans",
  "asia", "asia pacific", "apac", "emea", "east asia", "southeast asia", "south east asia", "far east", "middle east", "africa", "north africa",
  "americas", "north america", "south america", "latin america", "central america", "caribbean", "oceania",
].map(letters);
/** Whether `name` names a country, as far as Sprue can tell: text with a letter, none of NOT_A_COUNTRY, and no Europe. */
export const namesCountry = (name: unknown): name is string =>
  typeof name === "string" && /\p{L}/u.test(name) && !NOT_A_COUNTRY.includes(letters(name)) && !/europ/.test(letters(name));
/** The EU member state `name` names, as EU_COUNTRIES spells it; undefined for any other. */
export const euCountry = (name: string) => EU_COUNTRIES.find((c) => countryKey(c) === countryKey(name));
/** Two names of one country. */
export const sameCountry = (a: string, b: string) => countryKey(a) === countryKey(b);
/** The countries outside the EU with a trade agreement or customs union with it in place, in force or applied ahead
 * of it, as DG Trade's table of the EU's agreements in place gives them (handoff.ts EU_PREF_LIST), less Armenia,
 * Azerbaijan, Iraq and Kazakhstan, whose partnership and cooperation agreements Access2Markets does not count as trade
 * agreements: goods that benefit from its preferential measures (of the country's preferential origin, or under a
 * customs union, Andorra's, San Marino's and Türkiye's, in free circulation there), declared in full (H1) with the
 * preference claimed where the parcel's VAT is not collected through IOSS, pay their preferential rate in place of the
 * €3 duty. Not the EU's own preferences for developing countries (GSP) or its overseas countries and territories, which
 * Sprue does not count. */
export const PREFERENTIAL = [
  "Albania", "Algeria", "Andorra", "Antigua and Barbuda", "Argentina", "Bahamas", "Barbados", "Belize",
  "Bosnia and Herzegovina", "Botswana", "Brazil", "Cameroon", "Canada", "Chile", "Colombia", "Comoros", "Costa Rica",
  "Côte d'Ivoire", "Dominica", "Dominican Republic", "Ecuador", "Egypt", "El Salvador", "Eswatini", "Faroe Islands",
  "Fiji", "Georgia", "Ghana", "Grenada", "Guatemala", "Guyana", "Honduras", "Iceland", "Israel", "Jamaica", "Japan",
  "Jordan", "Kenya", "Kosovo", "Lebanon", "Lesotho", "Liechtenstein", "Madagascar", "Mauritius", "Mexico", "Moldova",
  "Montenegro", "Morocco", "Mozambique", "Namibia", "New Zealand", "Nicaragua", "North Macedonia", "Norway",
  "Palestinian Authority", "Panama", "Papua New Guinea", "Paraguay", "Peru", "Saint Kitts and Nevis", "Saint Lucia",
  "Saint Vincent and the Grenadines", "Samoa", "San Marino", "Serbia", "Seychelles", "Singapore", "Solomon Islands",
  "South Africa", "South Korea", "Suriname", "Switzerland", "Trinidad and Tobago", "Tunisia", "Türkiye", "Ukraine",
  "United Kingdom", "Uruguay", "Vietnam", "Zimbabwe"
];
/** The country of PREFERENTIAL `name` names, as it spells it; undefined for any other. */
export const preferentialCountry = (name: string) => PREFERENTIAL.find((c) => sameCountry(c, name));
/** The seller's country and its standard VAT rate, for a parcel from inside the EU. */
export type Seller = { country: string; vat: number };
/** How a cart with a line priced from a shop's quote lands in Italy. */
export type QuotedRule = {
  /** Where its parcel comes from: handoff.ts's SHOPS `from` (eu, china, world) as inside the EU, outside it, or either
   * side (a partner whose country its quotes do not say). */
  from: "eu" | "outside" | "either";
  /** Who sells to you from inside the EU, and its country's standard VAT rate. */
  seller?: Seller;
  /** It ships DDP where you choose it: the shop collects the import charges at its checkout. */
  ddp?: boolean;
  /** Its shipping service that pays no €2 handling fee, as the FAQ its notice points to says, naming it under its DDP
   * option: a cart priced from its quote whose shipping catalog.json's shippingVia says goes by it counts none, and
   * counts the parcel as shipping DDP, the shop charging the VAT and the €3 duty at its checkout (Landed feeFree). The
   * duty, the VAT and the courier's fee for paying them stay. */
  feeFreeVia?: string;
  /** Its IOSS collects the VAT at its checkout on a parcel up to €150 whatever its price says, as its notice says: a
   * line of it riding in another cart's parcel puts VAT through IOSS there (iossRider). */
  ioss?: true;
  /** A cart from a shop on either side of the border whose every line's quote says the country its partner ships from
   * (shopQuote.shipsFrom), all in the EU or all outside it (sided): those countries, in the order the cart first names
   * them, from which side `from` then is. */
  partners?: string[];
};

/** The seller whose own VAT rate a parcel from inside the EU may carry in place of Italy's 22%: a seller in another
 * EU country, where the parcel ships from there (not where every partner ships from another country, nor from Italy).
 * Where the cart's partners ship from several countries, some from the seller's, its rate stands for the low figure
 * of every line, which then holds the true one. */
export const ownRate = (q?: QuotedRule): Seller | undefined =>
  q?.from === "eu" && q.seller && !sameCountry(q.seller.country, "Italy") && (!q.partners || q.partners.some((p) => sameCountry(p, q.seller!.country))) ? q.seller : undefined;

/** The countries a cart's quotes say its partners ship from (shopQuote.shipsFrom), each once, as the cart first names
 * it (a member state as EU_COUNTRIES spells it): where every line of the cart is priced from a quote that says one. */
export function partnersOf(lines: CartLine[]): string[] | undefined {
  const at = lines.map((x) => (x.quoted ? x.shipsFrom : undefined));
  if (!at.length || at.some((c) => c === undefined)) return undefined;
  return at.map((c) => euCountry(c!) ?? c!.trim()).filter((c, i, all) => all.findIndex((d) => sameCountry(c, d)) === i);
}

/** The rule a cart priced from a shop's quote lands by: its shop's, but from a shop on either side of the border
 * (Craftcloud), the side its partners ship from where every line of the cart is priced from a quote saying the
 * country (partnersOf) and those countries are all in the EU, or all outside it (partners in two countries outside the
 * EU ship apart, a parcel from each, which landed() counts apart). A line priced at its rate, or a quote that does not
 * say, may be a parcel from either side, as may quotes naming countries on both. */
function sided(rule: QuotedRule, lines: CartLine[]): QuotedRule {
  const partners = rule.from === "either" ? partnersOf(lines) : undefined;
  if (!partners) return rule;
  const eu = partners.every((c) => euCountry(c));
  if (!eu && partners.some((c) => euCountry(c))) return rule;
  return { from: eu ? "eu" : "outside", ...(rule.seller ? { seller: rule.seller } : {}), partners };
}

/** The rule of each shop handoff.ts lists (SHOPS), by its name in quotes.json, for a cart with a line priced from its
 * quote. A seller's rate is its country's standard one, as Your Europe's table gives it. */
export const QUOTED: Record<string, QuotedRule> = {
  Weerg: { from: "eu", seller: { country: "Italy", vat: 0.22 } },
  Laserbend3D: { from: "eu", seller: { country: "Italy", vat: 0.22 } },
  Laserboost: { from: "eu", seller: { country: "Spain", vat: 0.21 } },
  "Xometry Europe": { from: "eu", seller: { country: "Germany", vat: 0.19 } },
  // All3DP GmbH, in Munich, is the seller: its terms (4.4) make one contract with you and another with the partner.
  Craftcloud: { from: "either", seller: { country: "Germany", vat: 0.19 } },
  // JLCCNC's EU customs page (S12) and JLCPCB's FAQ (JLC_EU_FAQ), which JLC3DP's notice (S11) points to: with DDP the
  // shop collects the VAT, the €3 duty and the courier's fee at checkout. JLCPCB's FAQ (A14), in its paragraph on the
  // DDP option: "EuroPacket will not incur any UHF", the EU's handling fee; and (A8) the duty, the VAT and the
  // courier's fee are paid with DDP or without. JLCCNC's page names no such line, nor points to that FAQ.
  JLCCNC: { from: "outside", ddp: true },
  // JLC3DP's notice (S11): its IOSS collects the VAT at checkout. JLCCNC's page says so of eligible orders, without
  // saying which, so a JLCCNC line's VAT is IOSS's only where its price holds it.
  JLC3DP: { from: "outside", ddp: true, feeFreeVia: "EuroPacket", ioss: true },
};

/** Two names of one shipping service, as Sprue compares them: their letters only, in lower case ("Euro Packet" and
 * "EuroPacket"). */
export const sameService = (a: string, b: string) => {
  const key = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
  return key(a) !== "" && key(a) === key(b);
};

/** One parcel: what the quote buys from one shop for the parts `ids`, in one order (A or B when the quote splits it),
 * line by line (`lines`; without it, `partsUsd` as one), its shipping as the quote counts it (none when it counts
 * none; for a figure read at the shop's checkout, the service it goes by where catalog.json's shippingVia names one,
 * `shipVia`), and the lines that ride in it (catalog.json shipsWith), by their shops: bought ones, and made parts whose
 * shop rides with this one, as the line of a cart of their own has them. A line priced from a shop's quote
 * (catalog.json shopQuote) is `quoted`, and one quoted in euros carries the shop's own total as `eur`. A cart whose
 * own shop rides in a fab's parcel names the fab whose parcel it is, `ridesWith` (past a fab that rides in another's
 * itself): its parts are in that parcel, not one of their own. */
export type Cart = { shop: string; order?: string; ids: string[]; partsUsd: number; lines?: CartLine[];
  shipUsd?: number; shipBasis?: string; shipVat?: ShipVat; shipUsdPerEur?: number; shipVia?: string; riders: Rider[]; ridesWith?: string };
/** Whether a shop's shipping figure holds VAT, as its shipping line says (catalog.json shippingVat). */
export type ShipVat = "included" | "excluded";
/** A line riding in a cart's parcel; a made part's, less a tax its rate holds that Italy does not pay (`usTax`). */
export type Rider = { id: string; supplier: string; usd: number; usTax?: number } & Pick<CartLine, "quoted" | "eur" | "usdPerEur" | "vat" | "shipsFrom" | "readFor">;
/** A line of a cart; one priced from a shop's quote is `quoted`, with the VAT its quote's totals hold (`vat`), and the
 * country of the address its quote was read for where it records one (`readFor`). */
export type CartLine = { id: string; usd: number; quoted?: boolean; eur?: number; usdPerEur?: number; vat?: VatHeld; shipsFrom?: string; readFor?: string };
/** A line whose quote was read for an address in Italy (shopQuote.readFor), so a total with VAT holds the VAT charged
 * for Italy. */
export const readInItaly = (x: Pick<CartLine, "readFor">) => x.readFor !== undefined && sameCountry(x.readFor, "Italy");

/** The carts of the parts `ids` (the made parts handed off to a shop, not printed at home, that the quote prices), as
 * the quote buys them: one a shop, or with the quote split in two, one a shop and an order. `made` is every made part
 * handed off to a shop: one not in `ids` rides in no cart either. */
export function cartsOf(q: Quotes | undefined, ids: Set<string>, made: Set<string> = ids): Cart[] {
  if (!q) return [];
  const groups = q.phases?.length ? q.phases.map((p) => ({ order: p.name as string | undefined, lines: p.lines }))
    : [{ order: undefined, lines: q.lines }];
  const out: Cart[] = [];
  for (const g of groups) {
    const own = g.lines.filter((x) => ids.has(x.lineId) && x.orderQty > 0);
    // The parcel each shop's lines go in: a shop riding with a fab (any of its lines says so) goes where the fab's
    // parcel goes, to the first that rides with none; one round a loop (which catalog.json's checks refuse) in its own.
    const fabOf = new Map(g.lines.filter((x) => x.shipsWith && x.shipsWith !== x.supplier).map((x) => [x.supplier, x.shipsWith!] as const));
    const parcelOf = (shop: string) => {
      const seen = [shop];
      for (let at = fabOf.get(shop); at; at = fabOf.get(at)) {
        if (seen.includes(at)) return shop;
        seen.push(at);
      }
      return seen[seen.length - 1];
    };
    for (const shop of new Set(own.map((x) => x.supplier))) {
      const mine = own.filter((x) => x.supplier === shop), ship = g.lines.find((x) => x.lineId === `ship:${shop}`);
      const riders = g.lines.filter((x) => x.supplier !== shop && parcelOf(x.supplier) === shop && !x.lineId.startsWith("ship:") && x.orderQty > 0
        && (ids.has(x.lineId) || !made.has(x.lineId)))
        .map((x): Rider => ({ id: x.lineId, supplier: x.supplier, usd: x.orderUsd,
          ...(ids.has(x.lineId) ? { ...quotedOf(x), ...(!x.shopQuote && ITALY[x.supplier]?.usTax ? { usTax: ITALY[x.supplier].usTax } : {}) } : {}) }));
      out.push({ shop, order: g.order, ids: [...new Set(mine.map((x) => x.lineId))], partsUsd: mine.reduce((s, x) => s + x.orderUsd, 0),
        lines: mine.map((x) => ({ id: x.lineId, usd: x.orderUsd, ...quotedOf(x) })), shipUsd: ship?.orderUsd, shipBasis: ship?.basis,
        ...(ship?.vat === "included" || ship?.vat === "excluded" ? { shipVat: ship.vat } : {}),
        ...(typeof ship?.usdPerEur === "number" ? { shipUsdPerEur: ship.usdPerEur } : {}),
        ...(typeof ship?.via === "string" && ship.via.trim() ? { shipVia: ship.via.trim() } : {}), riders,
        ...(parcelOf(shop) !== shop ? { ridesWith: parcelOf(shop) } : {}) });
    }
  }
  return out;
}

/** A line priced from a shop's quote, as a cart line has it: quoted, with the VAT its totals hold, the country its
 * partner ships from and the one of the address it was read for where it says, and in euros the shop's own total when
 * it quoted in euros, which Sprue's dollars are at the rate recorded with the quote, so they are not converted back. A
 * quote with no `vat` (one quotes.json held before the field) does not say. */
function quotedOf(x: QuoteLine): Pick<CartLine, "quoted" | "eur" | "usdPerEur" | "vat" | "shipsFrom" | "readFor"> {
  const q = x.shopQuote;
  if (!q) return {};
  const vat: VatHeld = q.vat === "excluded" || q.vat === "included" ? q.vat : "not stated";
  const from = { ...(namesCountry(q.shipsFrom) ? { shipsFrom: q.shipsFrom } : {}), ...(namesCountry(q.readFor) ? { readFor: q.readFor } : {}) };
  return q.currency === "EUR" && typeof q.total === "number" && typeof q.usdPerEur === "number" ? { quoted: true, eur: q.total, usdPerEur: q.usdPerEur, vat, ...from } : { quoted: true, vat, ...from };
}

/** A cart line in euros: a shop's euro total as it gave it, else its dollars converted, less a tax a print service's
 * rate holds that Italy does not pay (`usTax`, which a shop's quote does not hold). */
export const lineEur = (x: CartLine, fx: Fx, usTax?: number) => x.eur ?? toEur(x.usd, fx, x.quoted ? 1 : usTax);

/** A cart in euros, landed in Italy, each figure to the cent. Each range is [low, high]. */
export type Landed = {
  cart: Cart;
  /** Its shop's rule; undefined for a shop Sprue has none for, and for a cart with a line priced from a shop's quote,
   * which lands by `landing` instead: the rules describe print services' rates, not what a shop quoted. */
  rule?: ItalyRule;
  /** A line in it is priced from a shop's quote. */
  quoted: boolean;
  /** A cart with a line priced from a shop's quote: its shop's rule (QUOTED), from a shop on either side of the border
   * the side its quotes say its partners ship from (`partners`), where they say one; undefined for a shop Sprue has
   * none for. */
  landing?: QuotedRule;
  /** A cart with a line priced from a shop's quote: whether each line's price holds VAT, once each (a line at a print
   * service's rate as its rule has it: JLC3DP's leaves it out, Craftcloud's Sprue did not confirm). */
  held?: VatHeld[];
  /** Sprue's figure for the parts in euros, less a tax its rate holds that Italy does not pay, a shop's euro total as
   * it gave it: the sum of each line's. */
  parts: number;
  /** The quote's shipping in euros; undefined where it counts none. */
  ship?: number;
  /** A cart Sprue lands from a shop's quote: whether the figures take its shipping as holding VAT, as catalog.json's
   * shippingVat records it (`cart.shipVat`), but from a shop on either side of the border, whose words on VAT count as
   * not saying; undefined where they take it both ways. */
  shipHeld?: ShipVat;
  /** The rate the shipping is in euros at when it is not fx.json's: for a cart with a line priced from a shop's quote,
   * the one catalog.json's shippingUsdPerEur records for the shop (`cart.shipUsdPerEur`), else that of the shop's quotes
   * in euros, every quoted line of the cart one, all at one rate (beside any line at Sprue's rate), whose shipping
   * catalog.json holds in dollars at that rate (ORDER.md, step 4). */
  shipRate?: number;
  /** The lines riding in the parcel, in euros. */
  riders: number;
  /** A cart Sprue lands from a shop's quote whose shipping catalog.json's shippingVia says goes by the service its shop's
   * rule says pays no €2 handling fee (QuotedRule feeFreeVia, JLC3DP's EuroPacket, a DDP line): neither figure from
   * outside the EU counts the fee, on its parts or on what rides with them, as the parcel pays none, and both count the
   * duty with 22% VAT, as the shop charges it at checkout. Not of a cart riding in another's parcel, which that
   * parcel's service carries. */
  feeFree?: true;
  /** A cart with `preferential` partners whose seller another cart of the hand-off shows charging VAT at checkout on a
   * parcel up to €150 from outside the EU, and so through IOSS (sellerIoss): a price in a cart of its shop, that cart's
   * shipping, or a line of its shop riding in such a parcel, each holding VAT. Sprue takes the seller to use IOSS on
   * this cart's parcels too, so its low figure is the reading through IOSS. */
  iossBy?: IossShown[];
  /** A cart from outside the EU whose quotes say partners in a country with a trade agreement or customs union with the
   * EU (PREFERENTIAL): `countries`, as the cart first names them. The parts they ship, taken as made there, may be
   * declared in full (H1) with the preference claimed under that country's arrangement, and then pay their preferential
   * rate, which Sprue counts as nothing, in place of the €3 duty, where the parcel's VAT is not collected through IOSS. On a parcel up to
   * €150 (`outside`), `low` is that reading, for the fewest items, of which `items` are those parts' (one a parcel from
   * such a country): VAT on import on every price, on the shipping and on the fee, and the €3 duty with VAT on the other
   * items (other countries' parts, what rides along); beside it `ioss`, the low figure through IOSS. The low figure is
   * the lower of the two. None of the three is there where a price of the cart or its shipping holds VAT, or the VAT of
   * what rides with it from a shop outside the EU is charged at checkout (iossRider: its price holds it, or its shop's
   * IOSS collects it, JLC3DP's): collected at checkout from outside the EU, it is collected through IOSS, which takes the
   * €3 all the same. A rider's VAT from a seller in the EU is that seller's, and one from a shop Sprue has no rule for,
   * or that may be on either side of the border, is not known to be IOSS's. Nor are they there where another cart shows
   * the same seller charging VAT at checkout (sellerIoss, which then clears them and says how in `iossBy`). */
  preferential?: { countries: string[]; items?: number; low?: number; ioss?: number };
  /** A cart whose quotes say partners in more than one country outside the EU (sided): a parcel from each country, in
   * the order the cart first names them, each with its own €150 line. Then `value` and `valueLow` are the highest of
   * the parcels', `small` says every parcel is up to €150, `near` that one may fall on either side, and `items` counts
   * at least one item a parcel. */
  parcels?: Parcel[];
  /** What the parcel is worth for the €150 line: the parts and the riders, without VAT or the shipping catalog.json
   * records (a price that holds its shipping, as Craftcloud's does or a quote's whose shipping is 0, counts with it), at the higher of
   * its two readings (`worth`). A price whose quote says it holds VAT counts without it (from a seller in another EU
   * country, without the lower of its own rate and Italy's); one whose quote does not say counts as it is, as does a
   * line at a print service's rate. A line of a Craftcloud cart its quotes do not land on one side (sided), a line at
   * Craftcloud's rate, in its own cart or riding in another's, a rider from a quote that does not say where its partner
   * ships from (riderRule), and a rider with VAT from a shop Sprue has no rule for count as not saying, whatever their
   * word. */
  value: number;
  /** The parcel's worth at the lower reading: a price that does not say whether it holds VAT (or counts as not saying,
   * as one at Craftcloud's rate does) as holding Italy's 22%,
   * and one with VAT from a seller in another EU country as holding the higher of its own rate and Italy's, and in a
   * cart in parcels, each parcel without what rides with the cart (Parcel); only where it differs from `value`. */
  valueLow?: number;
  /** Worth up to €150 at every reading (`value`, the higher), so the €3 duty and IOSS apply. A parcel that may be
   * over it (`valueLow` up to €150, `value` over) is not: over €150 the duty is the parts' own tariff rate. */
  small: boolean;
  /** Within NEAR_EUR of €150, or on either side of it at its two readings, so it may fall on either side. */
  near: boolean;
  /** How many items the duty and the fee count: 1 if its parts go on one line of the declaration (with riders, 2: one
   * of the made parts and one of what rides with them), up to one a line; a cart in parcels, one a parcel (with riders,
   * one more, in whichever parcel they go), up to one a line. */
  items: [number, number];
  /** From inside the EU (a partner, or the shop itself), which clears no customs. */
  eu?: [number, number];
  /** From outside the EU, on a parcel up to €150: before shipping where Sprue has no price for it, and before the
   * courier's own fee. */
  outside?: [number, number];
};

/** A parcel of a cart whose quotes say partners in more than one country outside the EU: the parts its partners in
 * `country` ship, `ids`, and what it is worth for the €150 line as Landed's `value`, `valueLow`, `small` and `near`
 * are of a cart. As Sprue can't say which of the parcels the lines that ride in the cart go in, `value` counts them
 * and `valueLow` does not. */
export type Parcel = { country: string; ids: string[]; value: number; valueLow?: number; small: boolean; near: boolean };

/** Within NEAR_EUR of €150 at either reading, or on either side of it at the two: a parcel that may fall on either side. */
const nearOf = (low: number, high: number) => [low, high].some((v) => Math.abs(v - LOW_VALUE_EUR) <= NEAR_EUR) || (low <= LOW_VALUE_EUR && high > LOW_VALUE_EUR);

/** What a line counts toward €150, without VAT, at a low and a high reading: a total whose quote says it holds VAT
 * without it (Italy's 22%, as a seller outside the EU charges it; from a seller in another EU country, its own rate
 * `home` at one reading), one whose quote does not say either way, one that leaves VAT out (or is not from a quote) as
 * it is. */
const worth = (eur: number, held?: VatHeld, home = VAT_IT): [number, number] =>
  held === "included" ? [eur / (1 + Math.max(VAT_IT, home)), eur / (1 + Math.min(VAT_IT, home))] : held === "not stated" ? [eur / (1 + VAT_IT), eur] : [eur, eur];
/** A rider's rule: its shop's, and for a shop on either side of the border (Craftcloud), the side its own quote says its
 * partner ships from, where it says (sided): a rider is read line by line, apart from the cart it rides in. */
export const riderRule = (r: Rider): QuotedRule | undefined => QUOTED[r.supplier] ? sided(QUOTED[r.supplier], [r]) : undefined;
/** A rider from outside the EU (its rule, riderRule, lands it there) whose VAT is collected at checkout, and so through
 * IOSS: its price holds VAT, or its shop's IOSS collects it whatever the price says (QuotedRule ioss, JLC3DP). */
export const iossRider = (r: Rider) => {
  const rule = riderRule(r);
  return rule?.from === "outside" && (r.vat === "included" || !!rule.ioss);
};
/** The VAT a rider's price counts as holding toward €150, and at what rate: a price from a shop on either side of the
 * border (at its rate, or from a quote that does not say where its partner ships from) as not saying, one with VAT from
 * a shop Sprue has no rule for as not saying either, as its rate is not known, and one with VAT from a seller in another
 * EU country at its own rate (or Italy's), as ownRate has it. */
const riderRead = (r: Rider): [VatHeld | undefined, number] => {
  const q = riderRule(r);
  return [q?.from === "either" || (r.vat === "included" && !q) ? "not stated" : r.vat, ownRate(q)?.vat ?? VAT_IT];
};

export function landed(c: Cart, fx: Fx): Landed {
  const quoted = !!c.lines?.some((x) => x.quoted), rule = quoted ? undefined : ITALY[c.shop], sum = (xs: number[]) => cents(xs.reduce((t, x) => t + x, 0));
  const ownLines = c.lines ?? [{ id: "", usd: c.partsUsd }];
  const eurs = ownLines.map((x) => lineEur(x, fx, ITALY[c.shop]?.usTax)), parts = sum(eurs);
  // The shipping of a cart priced from a shop's quote is in euros at the rate catalog.json records its checkout's euros
  // were converted at (shippingUsdPerEur); where it records none, that of a cart whose quotes are in euros at one rate
  // was recorded at that rate, beside a line at Sprue's rate too; one with a quote in dollars, quotes at two rates, or
  // none, at fx.json's.
  const rates = new Set((c.lines ?? []).filter((x) => x.quoted).map((x) => x.usdPerEur));
  const shipRate = quoted && c.shipUsdPerEur ? c.shipUsdPerEur : rates.size === 1 ? [...rates][0] : undefined;
  const ship = c.shipUsd === undefined ? undefined : shipRate ? cents(c.shipUsd / shipRate) : toEur(c.shipUsd, fx);
  const riderEurs = c.riders.map((x) => lineEur(x, fx, x.usTax)), riders = sum(riderEurs);
  // Each line's VAT, where the cart has a line from a shop's quote: a print rate's as its rule has it. A shop on either
  // side of the EU's border (Craftcloud), where its quotes do not all say a country its partner ships from on one side,
  // may have its part made on the other side from where its quote's word on VAT was read, so its every price counts as
  // not saying, toward €150 and in figures. Where they do, the cart lands from that side (sided).
  const landing = quoted && QUOTED[c.shop] ? sided(QUOTED[c.shop], ownLines) : undefined;
  const heldOf = (x: CartLine): VatHeld => x.quoted ? x.vat ?? "not stated" : ITALY[c.shop] && !ITALY[c.shop].allIn ? "excluded" : "not stated";
  const helds = quoted ? ownLines.map(heldOf) : [], counted = landing?.from === "either" ? helds.map((): VatHeld => "not stated") : helds;
  // A price with VAT from a seller in another EU country may hold its own rate, in the cart's own lines as in a rider.
  const home = ownRate(landing)?.vat ?? VAT_IT;
  // A cart at a print service's rate: a price at a rate whose shop's price holds VAT where it applies (Craftcloud's)
  // counts toward €150 as not saying, as it does riding in another's parcel; one at a rate that leaves VAT out, as it is.
  const rateHeld: VatHeld | undefined = ITALY[c.shop]?.allIn ? "not stated" : undefined;
  const reads = [...eurs.map((e, i) => worth(e, quoted ? counted[i] : rateHeld, home)), ...riderEurs.map((e, i) => worth(e, ...riderRead(c.riders[i])))];
  // Partners in more than one country outside the EU ship a parcel from each country, each with its own €150 line:
  // each counts its own parts and, as Sprue can't say which parcel they go in, what rides with the cart at its higher
  // reading only, so a parcel over €150 only with them may be over it.
  const split = !c.ridesWith && landing?.from === "outside" && (landing.partners?.length ?? 0) > 1 ? landing.partners! : undefined;
  const parcels = split?.map((country): Parcel => {
    const mine = ownLines.flatMap((x, i) => (x.shipsFrom !== undefined && sameCountry(x.shipsFrom, country) ? [i] : []));
    const hi = sum([...mine.map((i) => reads[i][1]), ...reads.slice(eurs.length).map((r) => r[1])]), lo = sum(mine.map((i) => reads[i][0]));
    return { country, ids: [...new Set(mine.map((i) => ownLines[i].id))], value: hi, ...(lo < hi ? { valueLow: lo } : {}), small: hi <= LOW_VALUE_EUR, near: nearOf(lo, hi) };
  });
  const value = parcels ? Math.max(...parcels.map((p) => p.value)) : sum(reads.map((r) => r[1]));
  const valueLow = parcels ? Math.max(...parcels.map((p) => p.valueLow ?? p.value)) : sum(reads.map((r) => r[0]));
  const lines = new Set([...c.ids, ...c.riders.map((x) => x.id)]).size, low = (parcels?.length ?? 1) + (c.riders.length ? 1 : 0);
  const shipHeld = landing && landing.from !== "either" && ship !== undefined ? c.shipVat : undefined;
  const feeFree = !c.ridesWith && !!landing?.feeFreeVia && c.shipVia !== undefined && sameService(c.shipVia, landing.feeFreeVia);
  // Partners in a country with a preferential agreement with the EU: their parts may skip the €3 (landQuoted).
  const prefs = !c.ridesWith && landing?.from === "outside" ? (landing.partners ?? []).filter((p) => preferentialCountry(p)) : [];
  const base: Landed = { cart: c, rule, quoted, ...(landing ? { landing } : {}), ...(quoted ? { held: [...new Set(helds)] } : {}), parts, ship, ...(shipRate ? { shipRate } : {}),
    ...(shipHeld ? { shipHeld } : {}), riders, ...(feeFree ? { feeFree: true as const } : {}), ...(prefs.length ? { preferential: { countries: prefs } } : {}),
    ...(parcels ? { parcels } : {}), value, ...(valueLow < value ? { valueLow } : {}), small: value <= LOW_VALUE_EUR,
    near: parcels ? parcels.some((p) => p.near) : nearOf(valueLow, value), items: [Math.min(low, lines), Math.max(1, lines)] };
  // A cart that rides in another's parcel has no landing of its own: that parcel's is its.
  if (c.ridesWith) return base;
  if (landing) return landQuoted(base, landing, eurs, counted, ownLines.map(readInItaly));
  if (!rule) return base;
  const s = ship ?? 0, [k, n] = base.items;
  if (rule.allIn) {
    // Low: Sprue's rate already holds the shipping and the VAT, as the shop's price does, the checkout collects the
    // VAT on a parcel from outside (IOSS), the parcel is declared on as few lines as it can be, and the fee is paid at
    // clearance, with no VAT. High: the rate holds neither, the parcel is declared a line a part, and the courier
    // collects VAT on the parts, shipping and duty, and on the fee.
    if (rule.from === "either") base.eu = [parts, cents(vat(parts + s))];
    if (base.small) base.outside = [cents(parts + (DUTY_EUR + FEE_EUR) * k), cents(vat(parts + s + DUTY_EUR * n) + vat(FEE_EUR) * n)];
  } else {
    // VAT at the shop's checkout (IOSS) on the parts and shipping, then the duty and the fee on top: the fee with no
    // VAT where you pay it at clearance, with VAT where the seller charges it at checkout.
    const withVat = cents(vat(parts + s));
    if (rule.from === "either") base.eu = [withVat, withVat];
    if (base.small) base.outside = [cents(withVat + (DUTY_EUR + FEE_EUR) * k), cents(withVat + (vat(DUTY_EUR) + vat(FEE_EUR)) * n)];
  }
  return base;
}

/** What shows a seller charging VAT at checkout through IOSS, from cart `x`: a price in it, its shipping, or a line of
 * the seller's shop riding in its parcel. */
export type IossShown = { x: Landed; what: "price" | "shipping" | "rider" };
/** A cart whose parcels are all up to €150 and from outside the EU, by its quote's rule or its rate's, not riding in
 * another's parcel. */
const smallOutside = (y: Landed) => !y.cart.ridesWith && y.small && (y.landing ? y.landing.from === "outside" : y.rule?.from === "outside");
/** What cart `y` of a shop shows of its seller charging VAT at checkout through IOSS: a price that holds VAT in a parcel
 * up to €150 from outside the EU, or its shipping holding VAT beside one. */
const ownIoss = (y: Landed): IossShown["what"][] => {
  if (y.cart.ridesWith || y.landing?.from !== "outside") return [];
  const small = y.parcels ? y.parcels.filter((p) => p.small).flatMap((p) => p.ids) : y.small ? y.cart.ids : [];
  return [...((y.cart.lines ?? []).some((l) => l.quoted && l.vat === "included" && small.includes(l.id)) ? ["price" as const] : []),
    ...(y.shipHeld === "included" && small.length ? ["shipping" as const] : [])];
};
/** Of the hand-off's carts, those with `preferential` partners whose seller another cart shows charging VAT at checkout
 * through IOSS (IossShown): Sprue takes a seller in IOSS to use it on all its parcels up to €150 (no page it read says
 * otherwise), so on this cart's too. Its low figure becomes the reading through IOSS, and `iossBy` says what shows it. */
export function sellerIoss(carts: Landed[]): Landed[] {
  for (const x of carts) {
    if (!x.preferential || x.cart.ridesWith) continue;
    const shown = carts.flatMap((y): IossShown[] => (y === x ? [] : [...(y.cart.shop === x.cart.shop ? ownIoss(y).map((what) => ({ x: y, what })) : []),
      ...(smallOutside(y) && y.cart.riders.some((r) => r.supplier === x.cart.shop && r.vat === "included" && riderRule(r)?.from === "outside") ? [{ x: y, what: "rider" as const }] : [])]));
    if (!shown.length) continue;
    x.iossBy = shown;
    if (x.preferential.low !== undefined) {
      x.outside = [x.preferential.ioss!, x.outside![1]];
      x.preferential = { countries: x.preferential.countries };
    }
  }
  return carts;
}

/** A cart with a line priced from a shop's quote, landed by its shop's rule: `eurs` are its lines in euros (a print
 * rate's without the US tax it holds) and `helds` whether each price holds VAT (from a shop on either side of the
 * border, not stated). Its shipping, the figure catalog.json records, is taken as its shippingVat says (`shipHeld`),
 * as a price whose quote says the same: one with VAT as it is, from a seller in another EU country up to with Italy's
 * rate in place of its own; one without VAT with it added, the seller's own rate up to Italy's. Where it does not say,
 * the low figure counts it as it is and the high one adds 22%.
 *   From inside the EU, no customs. A price that leaves VAT out takes the seller's own rate (low) up to Italy's (high);
 *   one that holds it is as it is (low) up to Italy's rate in place of the seller's (high), but as it is in both where
 *   its quote was read for an address in Italy (`italy`), as it then holds the VAT charged for Italy; one whose quote
 *   does not say is as it is (low) up to with Italy's rate (high). A seller in Italy charges 22% either way.
 *   From outside the EU, on a parcel up to €150: low, VAT collected at checkout (IOSS) on a price that leaves it out
 *   (one that holds it, or does not say, as it is), the €3 duty and the €2 fee without VAT, for the fewest items; high,
 *   22% VAT on every price that does not hold it, on the shipping and on the duty and the fee, as when the seller
 *   charges them at checkout (DDP) or the courier collects the import VAT, an item a line. Where the parcel goes by a
 *   DDP line that pays no fee (`feeFree`), neither counts the fee, and the low one counts the duty with VAT too, as the
 *   shop charges it at checkout. Where its partners ship from a country with a preferential agreement with the EU
 *   (`preferential`) and no price nor the shipping holds VAT, nor is a rider's VAT charged at checkout from outside the EU
 *   (iossRider), which would be IOSS's, the low one is the lower of that and the reading without IOSS, the parts from that country declared in
 *   full (H1) with the preference claimed: VAT on import on every price and the shipping, the fee with VAT for the
 *   fewest items, and no duty on the items of those parts (their preferential rate, counted as nothing), the €3 with
 *   VAT on the others. */
function landQuoted(base: Landed, landing: QuotedRule, eurs: number[], helds: VatHeld[], italy: boolean[]): Landed {
  const s = base.ship ?? 0, [k, n] = base.items, it = 1 + VAT_IT, home = 1 + (ownRate(landing)?.vat ?? VAT_IT), sv = base.shipHeld;
  // A parcel by a DDP line that pays no handling fee: the duty alone, at both ends with VAT, as the shop charges it.
  const [lowItem, highItem] = base.feeFree ? [DUTY_EUR * it, DUTY_EUR * it] : [DUTY_EUR + FEE_EUR, (DUTY_EUR + FEE_EUR) * it];
  const sum = (f: (e: number, h: VatHeld, i: number) => number) => eurs.reduce((t, e, i) => t + f(e, helds[i], i), 0);
  if (landing.from !== "outside")
    base.eu = [cents(sum((e, h) => (h === "excluded" ? e * home : e)) + (sv === "excluded" ? s * home : s)),
      cents(sum((e, h, i) => (h === "included" ? (italy[i] ? e : (e * it) / home) : e * it)) + (sv === "included" ? (s * it) / home : s * it))];
  if (landing.from !== "eu" && base.small)
    base.outside = [cents(sum((e, h) => (h === "excluded" ? e * it : e)) + (sv === "excluded" ? s * it : s) + lowItem * k),
      cents(sum((e, h) => (h === "included" ? e : e * it)) + (sv === "included" ? s : s * it) + highItem * n)];
  // Without IOSS, goods under a partner country's preferential arrangement declared in full (H1) pay its preferential
  // rate, not the €3: an item a parcel from such a country (one, where the cart is not split) pays the fee alone, with
  // VAT, and the others (another country's parcel, what rides along) the duty and the fee with VAT, as the courier
  // collects the import VAT on everything. A price or the shipping with VAT, or a rider whose VAT is charged at checkout
  // from outside the EU (iossRider), was charged it through IOSS.
  const pref = base.preferential;
  if (pref && base.outside && !base.feeFree && !helds.includes("included") && sv !== "included" && !base.cart.riders.some(iossRider)) {
    const p = base.parcels ? base.parcels.filter((x) => preferentialCountry(x.country)).length : 1;
    const low = cents(sum((e) => e * it) + s * it + FEE_EUR * it * k + DUTY_EUR * it * (k - p)), ioss = base.outside[0];
    base.preferential = { ...pref, items: p, low, ioss };
    base.outside = [Math.min(low, ioss), base.outside[1]];
  }
  return base;
}
