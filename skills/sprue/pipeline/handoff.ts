// The made parts' hand-off: `sprue handoff <slug>` writes products/<slug>/fab/order/, for a person to order each
// printed, CNC-machined and sheet-metal part by hand, as pcb/order/ does for the board (pcb/order.ts):
//   README.md                  the parts, what was checked first, which parts share a cart, each cart in euros landed
//                              in Italy, and what is not here
//   order.json                 {"written": "YYYY-MM-DD", "files": {"<path in order/>": "<sha256>", ...}}
//   <id>.svg                   previews/<stem>.svg, as sprue cad drew it (a picture, not to scale: never uploaded)
//   <id>/<slug>-<stem>.stl     a print: the one file to upload, fab/<stem>.stl byte for byte
//   <id>/<slug>-<stem>.step    a CNC or sheet-metal part: the one file to upload, fab/<stem>.step byte for byte
//   <id>/ORDER.md              what to choose, what the shop's viewer should show, what Sprue checked and did not,
//                              Sprue's price (or why there is none), its cart in euros landed in Italy (at fx.json's
//                              ECB rate, with the EU's charges on a parcel from outside it: landed.ts), the shops with
//                              a person's steps to the cart, and last the STOP line
// It is written only while no check fails, each part file is the export of cad/ as it is now (and its STL one closed
// body of the volume its line prices), the whole product passes its check and quotes.json is of the files as they
// are (handoffProblems); a line with no price is handed off all the same, marked so, since its ORDER.md is how it gets
// one. The folder is written whole or not at all. It is out of date once the folder Sprue would write now differs
// from it, or a file in it changed (handoffStaleness): `sprue status`, `score`, `package` and `all` remove it then,
// and `sprue cad` always does. Nothing here uploads, quotes or orders: every shop's host is refused by guardNetwork
// (pcb/order.ts FAB_HOSTS), and each ORDER.md's steps are for a person, after the user's own OK.

import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { homePinned, quotedFile, quotedPart, type FabRates } from "./adapters/fab.ts";
import { loadRates } from "./explore.ts";
import { bomShapeProblems, gateProblems, meshProblem, quotedFileProblems, quoteFreshness, wholeProduct } from "./gates.ts";
import { batchNeed, errorText, inProduct, usd } from "./io.ts";
import { limitsOf, printedInMetal } from "./limits.ts";
import { STOP } from "./pcb/order.ts";
import { printProcess } from "./stages/check.ts";
import { lapsedQuotes, whyUnpriced } from "./stages/quote.ts";
import { BAD_ID, countGaps, exportOf, handoffLines, ID, specGaps, splitOf } from "./handoff-line.ts";
import { cartsOf, cents, DUTY_EUR, FEE_EUR, FX_OLD_DAYS, fxAge, iossRider, ITALY, landed, loadFx, LOW_VALUE_EUR, NEAR_EUR, ownRate, partnersOf, preferentialCountry, QUOTED, readInItaly, riderRule, sameCountry, sellerIoss, takesThe, toEur, uninverted, untaxed, type CartLine, type Fx, type Landed, type Parcel, type Rider, type VatHeld } from "./landed.ts";
import { exportStale, meshAudit } from "./stages/score.ts";
import type { Bom, BomLine, Check, Checks, Design, QuoteLine, Quotes, Request } from "./types.ts";

/** fab/order/, the folder the hand-off writes. */
export const HANDOFF_DIR = "order";
/** When the shops' pages below were read (the supplier survey of 2026-11-07), unless a source says otherwise. */
export const READ = "2026-11-07";

/** How a made line is made, as the shops sort it. */
export type Kind = "plastic" | "metal" | "cnc" | "sheet";
export const kindOf = (l: BomLine): Kind =>
  l.process === "cnc" ? "cnc" : l.process === "sheet" ? "sheet" : printedInMetal(l) ? "metal" : "plastic";
const MADE_BY: Record<Kind, string> = { plastic: "3D print", metal: "3D print in metal", cnc: "CNC machining", sheet: "Sheet metal" };

/** The lines handed off: each printed, CNC or sheet-metal part, but the board's (whose is pcb/order/). */
export { handoffLines } from "./handoff-line.ts";

// ---- the shops ------------------------------------------------------------------------------------------------

/** A page a fact was read on, and when; `note` says what it is cited for, where the page says more than that. */
export type Source = { url: string; read: string; note?: string };
export const SOURCES: Record<string, Source> = {
  S1: { url: "https://craftcloud3d.com/", read: READ },
  S2: { url: "https://craftcloud3d.com/en/upload", read: READ },
  S3: { url: "https://craftcloud3d.com/en/p/terms-and-conditions", read: READ },
  S4: { url: "https://craftcloud3d.com/en/material-guide/petg", read: READ },
  S5: { url: "https://craftcloud3d.com/material-guide/hp-mjf-nylon-pa12", read: READ },
  S6: { url: "https://craftcloud3d.com/en/partner/printing-method/slm-dmls", read: READ },
  S8: { url: "https://jlc3dp.com/capabilities/3d-printing-service", read: READ },
  S9: { url: "https://jlc3dp.com/3d-printing-quote", read: READ },
  S10: { url: "https://jlc3dp.com/help/article/How-to-place-a-3D-printing-order", read: READ },
  S11: { url: "https://jlc3dp.com/news/eu-customs-reform2026", read: READ },
  S12: { url: "https://jlccnc.com/help/article/eu-customs-reform-faq", read: READ },
  S13: { url: "https://jlccnc.com/", read: READ },
  S14: { url: "https://jlccnc.com/help/article/how-to-place-cnc-orders", read: READ },
  S15: { url: "https://jlccnc.com/help/article/how-to-place-a-sheet-metal-order", read: READ },
  S16: { url: "https://jlccnc.com/blog/sheet-metel-online", read: READ },
  S17: { url: "https://jlccnc.com/help/article/terms-and-conditions", read: READ },
  S19: { url: "https://www.weerg.com/en/global/quotation-tool/upload", read: READ },
  S20: { url: "https://www.weerg.com/en/global/services/5-axis-cnc-machining", read: READ },
  S21: { url: "https://www.weerg.com/faq/how-do-i-design-the-threads-cnc", read: READ },
  S24: { url: "https://www.weerg.com/faq/worldwide-shipping", read: READ },
  S25: { url: "https://www.weerg.com/en/global/general-conditions-of-use-and-supply", read: READ },
  S26: { url: "https://www.weerg.com/en/materials/nylon-pa12", read: READ },
  S27: { url: "https://www.weerg.com/3d-printing-finishes/dyeing", read: READ },
  S28: { url: "https://www.weerg.com/3d-printing-materials/resin", read: READ },
  S30: { url: "https://www.weerg.com/faq/where-do-you-produce", read: "2026-10-15" },
  S31: { url: "https://laserboost.com/", read: READ },
  S32: { url: "https://www.laserboost.com/faq/", read: READ },
  S33: { url: "https://laserboost.com/metal-sheet-bending-design-guideline", read: READ },
  S34: { url: "https://www.laserboost.com/laser-cutting-design-guideline/", read: READ },
  S35: { url: "https://www.laserboost.com/payment_method_and_shipping/", read: READ },
  S36: { url: "https://www.laserboost.com/terms-conditions/", read: READ },
  S37: { url: "https://laserbend3d.it/taglio-laser-lamiera/", read: READ },
  S38: { url: "https://xometry.asia/en/faq", read: READ },
  S39: { url: "https://xometry.eu/en/?p=667", read: READ },
  S40: { url: "https://xometry.eu/en/direct-metal-laser-sintering/", read: READ },
  S41: { url: "https://xometry.eu/en/manufacturing-standards/", read: READ },
  S43: { url: "https://www.xometry.com/service-agreement/", read: READ },
  S49: { url: "https://hubs.com/terms-of-use", read: READ },
  S52: { url: "https://www.protolabs.com/legal-notices/", read: READ },
  // The EU's charges on a parcel from outside it, and Italy's VAT (landed.ts), read on 2026-11-09.
  COUNCIL: { url: "https://www.consilium.europa.eu/en/press/press-releases/2026/02/11/council-gives-final-green-light-to-new-customs-duty-rules-for-small-parcels/", read: "2026-11-09" },
  EU_DUTY: { url: "https://taxation-customs.ec.europa.eu/news/guidance-and-legal-text-temporary-flat-fee-low-value-imports-which-will-apply-until-1-july-2028-2026-06-08_en", read: "2026-11-09" },
  REVENUE: { url: "https://www.revenue.ie/en/customs/individuals/union-handling-fee/index.aspx", read: "2026-11-09" },
  REVENUE_HOW: { url: "https://www.revenue.ie/en/customs/individuals/union-handling-fee/how-the-fee-applies.aspx", read: "2026-11-09" },
  EU_VAT: { url: "https://taxation-customs.ec.europa.eu/customs/customs-procedures-import-and-export/importation/buying-goods-online-coming-non-european-union-country_en", read: "2026-11-09",
    note: "for VAT: its line on duty predates 1 July 2026" },
  A2M: { url: "https://trade.ec.europa.eu/access-to-markets/en/news/eu-applies-eu3-customs-duty-item-low-value-e-commerce-consignments", read: "2026-11-09" },
  REVENUE_PR: { url: "https://www.revenue.ie/en/corporate/press-office/press-releases/2026/pr-092926-handling-fee.aspx", read: "2026-11-09" },
  EU_UHF_GUIDE: { url: "https://taxation-customs.ec.europa.eu/document/download/053e5b4e-f0be-4f20-9a23-3e3b659a6676_en?filename=Customs+Guidance+on+EUR+3+customs+duty.pdf", read: "2026-11-09",
    note: "the Commission's guidance of 5 October 2026: 6.4, who owes the handling fee; 9.2, VAT on it" },
  // Goods under the EU's preferential arrangements, read on 2026-12-17.
  EU_382: { url: "https://eur-lex.europa.eu/eli/reg/2026/382/oj/eng", read: "2026-12-17",
    note: "Council Regulation (EU) 2026/382, Article 2: the €3 on goods whose VAT IOSS collects, and on goods in a postal consignment" },
  EU_UHF_PREF: { url: "https://taxation-customs.ec.europa.eu/document/download/053e5b4e-f0be-4f20-9a23-3e3b659a6676_en?filename=Customs+Guidance+on+EUR+3+customs+duty.pdf", read: "2026-12-17",
    note: "the Commission's guidance of 5 October 2026: 5.3 and 5.4, goods benefitting from preferential trade and customs union agreements" },
  EU_PREF_REG: { url: "https://data.consilium.europa.eu/doc/document/ST-8820-2026-INIT/en/pdf", read: "2026-12-17",
    note: "the Commission's Delegated Regulation C(2026) 2760 of 30 April 2026, Article 1, point (1)(a), which replaces point (24) of Article 1 of Delegated Regulation (EU) 2015/2446: goods in a postal consignment exclude goods which benefit from preferential measures" },
  EU_PREF_LIST: { url: "https://policy.trade.ec.europa.eu/eu-trade-relationships-country-and-region/negotiations-and-agreements_en", read: "2026-12-17",
    note: "DG Trade's table of the EU's agreements in place, as of 13 December 2026" },
  A2M_AGREEMENTS: { url: "https://trade.ec.europa.eu/access-to-markets/en/content/eu-trade-agreements-access2markets", read: "2026-12-17",
    note: "Access2Markets' list of the EU's trade agreements, which has none with Armenia, Azerbaijan, Iraq or Kazakhstan" },
  THE_LOCAL: { url: "https://www.thelocal.se/20261030/eu-to-slap-new-e2-fee-on-online-shopping-orders-from-outside-europe", read: "2026-11-09",
    note: "The Local, 30 October 2026, quoting BEUC" },
  IT_BUDGET: { url: "https://www.informazionefiscale.it/tassa-sui-pacchi-novita-manovra-2027-contributi-dazi-spedizioni-ue", read: "2026-11-09",
    note: "2 November 2026: the 2027 budget bill would repeal Italy's €2" },
  JLC_EU_FAQ: { url: "https://jlcpcb.com/help/article/eu-customs-reform-faq", read: "2026-12-16", note: "JLCPCB's, which JLC3DP's notice points to, last updated 28 October 2026: A8, what is paid with DDP or without; A14, the handling fee, which its EuroPacket line does not incur" },
  JLC_VAT: { url: "https://jlcpcb.com/help/article/eu-vat-e-commerce-rules-&-adjustments", read: "2026-11-09", note: "JLCPCB's" },
  IT_VAT: { url: "https://agenziaentrate.gov.it/portale/web/english/nse/business/vat-in-italy", read: "2026-11-09" },
  IT_DL193: { url: "https://www.normattiva.it/eli/id/2026/10/23/26G00216/ORIGINAL", read: "2026-11-09" },
  JLC_USTAX: { url: "https://jlc3dp.com/help/article/us-tariff-policy-faq", read: "2026-11-09" },
  // A shop's quote landed in Italy (landed.ts QUOTED), read on 2026-11-18.
  EU_UNION: { url: "https://taxation-customs.ec.europa.eu/customs-4/eu-customs-union-facts-and-figures/eu-customs-union-unique-world_en", read: "2026-11-18",
    note: "no customs duties or checks between EU countries" },
  EU_PLACE: { url: "https://taxation-customs.ec.europa.eu/taxation/vat/vat-directive/place-taxation_en", read: "2026-11-18",
    note: "a sale to a person in another EU country is taxed where the goods arrive; one whose seller's such sales stay under €10,000 in a calendar year is taxed where they leave, unless the seller opts otherwise" },
  EU_OSS: { url: "https://vat-one-stop-shop.ec.europa.eu/one-stop-shop_en", read: "2026-12-09", note: "9, the €10,000 threshold, in this calendar year and the last: only for a seller established in one EU country, on goods dispatched from there" },
  EU_RATES: { url: "https://europa.eu/youreurope/business/taxation/vat/vat-rules-rates/index_en.htm", read: "2026-11-18",
    note: "standard rates: Germany 19%, Spain 21%, Italy 22%" },
  EU_B2B: { url: "https://europa.eu/youreurope/business/taxation/vat/cross-border-vat/index_en.htm", read: "2026-11-18",
    note: "no VAT charged to a business with a valid EU VAT number in another EU country" },
  EU_TAXABLE: { url: "https://taxation-customs.ec.europa.eu/taxation/vat/vat-directive/taxable-amount_en", read: "2026-11-18",
    note: "transport the seller charges is part of what VAT is charged on" },
  EU_VAT_DUTY: { url: "https://vat-one-stop-shop.ec.europa.eu/document/download/3086db0e-7b4a-4202-9f38-d32bd774f5a8_en?filename=20260821_VAT%20guidelines-3%20EUR%20Customs%20duty_revised.pdf", read: "2026-11-18",
    note: "the Commission's VAT addendum of 21 August 2026: no VAT on the €3 duty at import of a parcel whose VAT IOSS collected; VAT on it where the seller charges it at the sale or the import VAT is collected. Its line on the €2 handling fee predates the customs guidance of 5 October 2026 (9.2), which puts VAT on the fee where the seller charges it at the sale or the import VAT is collected, and none on import of a parcel whose VAT IOSS collected" },
  W_VAT: { url: "https://weerg.com/faq/how-is-vat-applied", read: "2026-11-18" },
};
/** A list of sources, as each ORDER.md writes them: a page read on another day than READ says when. */
const sourcesText = (keys: string[], first: string[] = []) =>
  `Sources: ${[...first, ...[...new Set(keys)].map((k) => {
    const s = SOURCES[k], said = [s.note, s.read === READ ? "" : `read ${s.read}`].filter(Boolean).join("; ");
    return `${s.url}${said ? ` (${said})` : ""}`;
  })].join(" · ")}`;

/** One thing a shop's page says, and where. One Sprue could not confirm starts "Sprue did not confirm". */
export type Fact = { text: string; src: string[] };

/** What a listing's steps and facts are worked out from. */
export type Part = {
  slug: string; line: BomLine; kind: Kind; material: string; process?: string;
  /** The file to upload, by its name in the part's folder. */
  upload: string; n: number;
  /** With a split, what to choose now: order A's pieces, and order B's to come. */
  count?: string;
};

/** One shop for one kind of part. `fits` says why it is not listed for this line, or undefined when it is. */
export type Listing = {
  kind: Kind; upload: string;
  fits?: (p: Part) => string | undefined;
  intro: string;
  /** A person's steps, the last of them a stop. */
  steps: (p: Part) => string[];
  facts: (p: Part) => Fact[];
  /** Said under Sprue's price when the quote buys the part here. */
  priceNote?: string;
  /** Say priceNote only where the quote counts shipping for the shop. */
  noteIfShipped?: boolean;
};
export type Shop = {
  id: string; name: string; who: string;
  /** Where it makes or ships from: in the EU, in China, or through partners anywhere. */
  from: "eu" | "china" | "world";
  /** Its terms (or its group's) ban agents: listed last, for a person only. */
  person?: string;
  hosts: string[];
  listings: Listing[];
};

const AT_CART = "Stop at the cart.", BEFORE_PAY = "Stop before you pay.";
const pieces = (n: number) => `${n} piece${n === 1 ? "" : "s"}`;
/** How many to choose at the shop now: the whole order, or with a split, order A's. */
const howMany = (p: Part) => p.count ?? pieces(p.n);
const PETG = /\bPETG\b/i;
/** The filled nylons in Weerg's menu. */
const WEERG_FILLED = /^\s*(nylon )?PA ?(12 ?[- ]?(CF|GB)|6 ?[- ]?CF)\s*$/i;
/** Plain PA12 (or PA11 with `eleven`), not a blend or a filled grade, which a shop's plain PA12 is not. */
const plainNylon = (m: string, eleven = false) =>
  new RegExp(`^(nylon[ -]?)?(pa[ -]?(12${eleven ? "|11" : ""})|polyamide[ -]?(12${eleven ? "|11" : ""}))?([ -]?nylon)?$`, "i").test(m.trim()) && /\S/.test(m);

/** Text from bom.json, checks.json or the catalog, made safe to put in a line of markdown: one line (no heading, list or
 * fence can start), and no link, image, HTML or code span of its own; a bare URL is not made a link either, unless
 * `urls` (a quote's basis names the page its price was read on). */
export const md = (v: unknown, urls = false): string => {
  const one = String(v ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/[\\`[\]<>|]/g, "\\$&").trim();
  return urls ? one : one.replace(/:\/\//g, "\\://").replace(/\b(www)\./gi, "$1\\.");
};

const WEERG_OPEN = "Open https://www.weerg.com/en/global/quotation-tool/upload on a computer: Weerg recommends its PC version for uploads. If it shows Error 953, the connection dropped: reload the page.";
const WEERG_EXW = "Its price is ex works: transport and insurance come on top, at its checkout.";
const WEERG_FACTS: Fact[] = [
  { text: "It makes every part itself in Italy, so an order from the EU clears no customs.", src: ["S30"] },
  { text: "Its quote can show the order with or without VAT, and its checkout charges VAT by the billing and shipping addresses.", src: ["W_VAT"] },
  { text: "It ships by DHL, FedEx or DPD. It says 98% of European deliveries arrive 1 to 2 working days after dispatch, and islands take 2 days more.", src: ["S24"] },
  { text: "Its conditions say it checks only that the file can be produced. A full check of the file is a paid option in the quote.", src: ["S25"] },
];
/** JLC's own page on the EU customs change of 2026: its IOSS, and the duty on top. */
const JLC3DP_CUSTOMS: Fact = { text: "On a parcel worth up to €150, JLC's IOSS collects the VAT but not the new €3 duty, which is paid on import, or at its checkout if the parcel ships DDP (delivered duty paid: the shop collects the import charges for you).", src: ["S11"] };
const JLCCNC_FACTS: Fact[] = [
  { text: "Its terms (section VIII) deliver FCA: the import charges are yours unless you choose DDP at checkout. See the import charges below.", src: ["S17", "S12"] },
  { text: "Its terms (updated 2025-07-30) have no clause on agents.", src: ["S17"] },
];
/** The metal warning of an ORDER.md: the shops listed below can make the part, and theirs are the only checks on it. */
export const METAL = "No rule here reads bends, tool reach, supports or tolerances. The shops below make metal parts: their own checks are the only ones this part gets before it is made.";
const XOMETRY_PERSON = "For a person only. Xometry's customer agreement (7.1.2) bans bots, scrapers and avatars. No agent, Claude included, may open this site, fill its form or upload to it. Xometry Europe's own terms have no such clause, but treat them the same.";

export const SHOPS: Shop[] = [
  {
    id: "craftcloud", name: "Craftcloud", who: "All3DP GmbH, Munich, Germany", from: "world",
    hosts: ["craftcloud3d.com"],
    listings: [
      {
        kind: "plastic", upload: "https://craftcloud3d.com/en/upload",
        intro: "Craftcloud passes your order to one of about 150 partner shops around the world.",
        steps: (p) => [
          `Open https://craftcloud3d.com/en/upload. Upload \`${p.upload}\`, this part's one file.`,
          "If it asks for units, choose mm. Check its viewer as above.",
          `Choose ${p.material} and ${howMany(p)}.` + (PETG.test(p.material) ? " It lists 38 PETG colours and a Standard or Sanded finish."
            : plainNylon(p.material) && p.process === "MJF/SLS" ? " It lists HP MJF Nylon PA12 in 12 colours, with finishes from Standard to Vapor Smoothed." : ""),
          "Compare the offers. Each one is a partner shop with its own price and date. The price includes regular shipping, and VAT where it applies. It does not include customs, duties or import taxes.",
          "Pick a partner in the EU if you can. From outside the EU, the charges below come on top. Sprue did not confirm that the checkout shows where the partner is.",
          "Craftcloud does not check your file before it charges you. If the part can't be printed, you get your money back less up to 7%.",
          AT_CART,
        ],
        facts: (p) => [
          { text: "It takes STL, OBJ, 3MF, STEP, STP and 11 more formats, up to 500 MB.", src: ["S2"] },
          { text: "It has no minimum order. \"Ships in 24-48h\" is its site's claim: each offer gives its own date.", src: ["S1"] },
          { text: "Its price includes regular shipping, and VAT where it applies (its terms, 8.1.2), but not customs, duties or import taxes (8.2). It does not check a file before it charges (5.2), and keeps up to 7% of the order if a part can't be printed (8.4.1).", src: ["S3"] },
          ...(PETG.test(p.material) ? [{ text: "PETG: walls of at least 1 mm, sizes to ±0.3% (at least ±0.2 mm), 0.2 mm layers.", src: ["S4"] }] : []),
          ...(plainNylon(p.material) ? [{ text: "HP MJF Nylon PA12: walls of at least 0.8 mm, sizes to ±0.3% (at least ±0.3 mm); finishes Standard, Polished, Vapor Smoothed, Shot Peened, Electroplated or UV Powder Coating.", src: ["S5"] }] : []),
          { text: "Sprue did not confirm that its upload asks for units.", src: ["S2"] },
        ],
        priceNote: "Craftcloud says its prices already include regular shipping (its terms, 8.1.2). Sprue adds the shipping in its rates.json on top, so its total may count shipping twice.",
        noteIfShipped: true,
      },
      {
        kind: "metal", upload: "https://craftcloud3d.com/en/upload",
        intro: "Craftcloud passes a metal print to one of its partner shops. Its partners in the EU include K3D (the Netherlands: AlSi10Mg, 316L, M300, Ti6Al4V), MadeInAdd (Italy), KleRo (Germany) and IAMG (Poland).",
        steps: (p) => [
          `Open https://craftcloud3d.com/en/upload. Upload \`${p.upload}\`, this part's one file.`,
          "If it asks for units, choose mm. Check its viewer as above.",
          `Choose ${p.material}, printed by DMLS or SLM, and ${howMany(p)}.`,
          "Compare the offers, and pick a partner in the EU if you can. The price includes regular shipping, and VAT where it applies. It does not include customs, duties or import taxes.",
          "Craftcloud does not check your file before it charges you.",
          AT_CART,
        ],
        facts: () => [
          { text: "Its DMLS and SLM partners in the EU include K3D, MadeInAdd, KleRo and IAMG.", src: ["S6"] },
          { text: "Its price includes regular shipping, and VAT where it applies (its terms, 8.1.2), but not customs, duties or import taxes (8.2). It does not check a file before it charges (5.2).", src: ["S3"] },
        ],
      },
    ],
  },
  {
    id: "weerg", name: "Weerg", who: "Venice, Italy", from: "eu",
    hosts: ["weerg.com"],
    listings: [
      {
        kind: "plastic", upload: "https://www.weerg.com/en/global/quotation-tool/upload",
        fits: (p) => PETG.test(p.material) ? "It lists PETG ESD, not plain PETG."
          : p.process === "SLA" ? undefined
          : p.process === "MJF/SLS" ? (plainNylon(p.material, true) || WEERG_FILLED.test(p.material) ? undefined : `Its nylon menu lists PA12, PA12 W, PA11 Gen 2, PA12 CF, PA6 CF and PA12 GB, not ${p.material}.`)
          : "Which of its materials it prints by FDM is not confirmed.",
        intro: "Weerg makes every part itself, in Italy.",
        steps: (p) => [
          WEERG_OPEN,
          `Upload \`${p.upload}\`, this part's one file. It takes .stl, .stp, .step and .zip, up to 150 MB.`,
          p.process === "SLA"
            ? `Choose the resin nearest ${p.material}: Versatile w135, Tough PP-like, Best Price classic, ABS like PRO, High temp PRO, Ceramic or Flame retardant. Then ${howMany(p)}, and Basic or Professional finishing.`
            : plainNylon(p.material) ? `Choose "Nylon PA12" (natural) or "PA12 W | White", and ${howMany(p)}. It dyes PA12 black, yellow, red, blue, green or orange.`
            : plainNylon(p.material, true) ? `Choose "PA11 Gen 2" in its nylon menu, and ${howMany(p)}.`
            : `Choose ${p.material} in its nylon menu, and ${howMany(p)}.`,
          WEERG_EXW,
          BEFORE_PAY,
        ],
        facts: (p) => [
          ...(p.process === "SLA"
            ? [{ text: "Most of its resins hold ±0.3 mm up to 100 mm and ±0.3% above; Ceramic and Flame retardant hold ±0.6 mm and ±0.75%. All ship in under 2 days.", src: ["S28"] }]
            : [{ text: "Its PA12 holds ±0.30 mm up to 100 mm and ±0.3% above, in a build volume of 380 x 284 x 380 mm, and ships in under 2 days.", src: ["S26", "S27"] },
              { text: "Sprue did not confirm whether its \"natural\" PA12 is the grey it prints in.", src: ["S26"] }]),
          ...WEERG_FACTS,
        ],
      },
      {
        kind: "cnc", upload: "https://www.weerg.com/en/global/quotation-tool/upload",
        fits: (p) => /ALUMIN|STAINLESS|INOX|\b30[34]\b|\b316|STEEL|\bS2\d\d|\bS3\d\d|\bC45\b|COPPER|BRONZE|BRASS|\bOT ?58\b|\bPOM\b|DELRIN|ACETAL|PEEK|PTFE|TEFLON|\bABS\b|NYLON|\bPA ?6\b|POLYETHYLENE|\bHDPE\b|\bPE\b|\bPVC\b/i.test(p.material)
          ? undefined : `Its CNC list has no ${p.material}.`,
        intro: "Weerg machines every part itself, in Italy, on 5-axis machines.",
        steps: (p) => [
          WEERG_OPEN,
          `Upload \`${p.upload}\`, this part's one file. A PDF drawing goes through "Attach a technical drawing with specs", and Sprue writes none.`,
          `Choose ${p.material}, or the nearest it lists: aluminium 2011, 2017A, 5083, 6082, 7021, 7022 or 7075; stainless 303, 304 or 316L; steel S235JR, S355J2, C45, 11SMnPb37, 18NiCrMo5 or 39NiCrMo3; copper C101, bronze 12 or brass OT58; POM-C, PEEK, PTFE, ABS, nylon 6 + MoS2, polyethylene or PVC. Then ${howMany(p)}.`,
          "Pick each threaded hole's thread in the form. A standard thread needs no drawing when the hole is modelled at its tap-drill size (M5 is 4.2 mm).",
          "Pick the finish: none, Lancet shot peening, or gloss or matt anodizing.",
          WEERG_EXW,
          BEFORE_PAY,
        ],
        facts: () => [
          { text: "It machines 1 to 10,000 parts, and ships from 3 days. Its CNC page says a technician checks the file.", src: ["S20"] },
          { text: "A standard thread is picked in the form for a hole modelled at the tap-drill size. It states no default tolerance.", src: ["S21"] },
          ...WEERG_FACTS,
        ],
      },
    ],
  },
  {
    id: "laserboost", name: "Laserboost", who: "Madrid and Manresa, Spain", from: "eu",
    hosts: ["laserboost.com"],
    listings: [
      {
        kind: "sheet", upload: "https://www.laserboost.com/en/create",
        fits: (p) => {
          if (!/STEEL|GALVAN|STAINLESS|INOX|ALUMIN|BRASS|COPPER/i.test(p.material)) return `It cuts steel, galvanised steel, stainless, aluminium, brass and copper, not ${p.material}.`;
          const t = Number(p.line.spec.thicknessMm);
          return t < 0.5 || t > 15 ? `It cuts 0.5 to 15 mm, not ${t} mm.` : undefined;
        },
        intro: "Laserboost cuts and bends sheet metal in Spain.",
        steps: (p) => [
          "Open https://www.laserboost.com/en/create.",
          `Upload \`${p.upload}\`, this part's one file. A bent part takes a STEP or SLDPRT only, in mm, at 1:1, one part to a file.`,
          `Choose ${p.material}, ${Number(p.line.spec.thicknessMm)} mm thick, and ${howMany(p)}.`,
          "Read its report on the bends. It bends with an inside radius equal to the thickness.",
          ...(p.line.spec.finish ? [`It does no coatings, so the finish bom.json asks for (${md(p.line.spec.finish)}) is done elsewhere.`] : []),
          BEFORE_PAY,
        ],
        facts: () => [
          { text: "It cuts up to 1500 x 3000 mm, and says \"Delivery in 72 h\".", src: ["S31"] },
          { text: "It holds ±0.15 mm up to 3 mm thick, ±0.3 mm above, and ±0.35 mm a bend. It does no coatings. It has no minimum and needs no account, and a quote holds for a month.", src: ["S32"] },
          { text: "Its shortest flange is 9.5 mm at 1.5 mm thick, and a hole stays 12.5 mm from a bend at 2 mm thick.", src: ["S33"] },
          { text: "Files are in mm, at 1:1, one part to a file.", src: ["S34"] },
          { text: "It checks a file with automatic alerts only. A change it asks for applies only once you accept it by email.", src: ["S36"] },
          { text: "Sprue did not confirm its shipping cost to Italy.", src: ["S35"] },
        ],
      },
    ],
  },
  {
    id: "laserbend3d", name: "Laserbend3D", who: "Torre Annunziata, Naples, Italy", from: "eu",
    hosts: ["laserbend3d.it"],
    listings: [
      {
        kind: "sheet", upload: "https://laserbend3d.it/#preventivo",
        fits: (p) => {
          const m = p.material, t = Number(p.line.spec.thicknessMm);
          if (/ALUMIN|GALVAN|ZINC/i.test(m)) return undefined; // its calculator lists them, with no thickness range on its page
          if (!/\bIRON\b|FERRO|STEEL|ACCIAIO|STAINLESS|INOX|\b30[34]\b|\b316/i.test(m))
            return `Its page lists iron, AISI 304 and AISI 316, aluminium and galvanised iron, not ${m}.`;
          const [lo, hi] = /\b316\s*SB\b/i.test(m) ? [0.8, 4] : /\b316/.test(m) ? [0.8, 5] : /STAINLESS|INOX|\b30[34]\b/i.test(m) ? [0.8, 6] : [0.8, 10];
          return t < lo || t > hi ? `It cuts ${m} ${lo} to ${hi} mm thick, not ${t} mm.` : undefined;
        },
        intro: "Laserbend3D cuts flat parts in Italy. A bent part needs a flat-pattern DXF too, which Sprue doesn't write: use Laserboost for one.",
        steps: (p) => [
          "Open https://laserbend3d.it/#preventivo.",
          `Upload \`${p.upload}\`, this part's one file, if the part is flat. It takes DXF and STEP up to 10 MB, one part to a STEP.`,
          `Choose ${p.material}, ${Number(p.line.spec.thicknessMm)} mm thick, and ${howMany(p)}.`
            + (/ALUMIN|GALVAN|ZINC/i.test(p.material) ? ` Its calculator lists raw and tread-plate aluminium and galvanised iron, with no alloy or thickness range on its page: check that it offers ${p.material} at ${Number(p.line.spec.thicknessMm)} mm.` : ""),
          "Its price includes IVA. Shipping is priced by weight in the cart, or pick it up for free.",
          BEFORE_PAY,
        ],
        facts: () => [
          { text: "It cuts iron 0.8 to 10 mm, AISI 304 0.8 to 6 mm and AISI 316 0.8 to 5 mm (316 SB to 4 mm), and lists aluminium and galvanised iron, with no minimum. It makes the part in 10 to 15 working days from payment (express 7 to 10, at 15% more; economy 30, at 30% less).", src: ["S37"] },
          { text: "Its technical office checks each file after you order. If a part can't be made, it asks you to fix the file or cancel with a full refund.", src: ["S37"] },
          { text: "Sprue did not confirm what its terms say of agents: they were not read.", src: ["S37"] },
        ],
      },
    ],
  },
  {
    id: "jlc3dp", name: "JLC3DP", who: "China", from: "china",
    hosts: ["jlc3dp.com"],
    listings: [
      {
        kind: "plastic", upload: "https://jlc3dp.com/3d-printing-quote",
        fits: (p) => p.process === "SLA" ? undefined
          : p.process === "MJF/SLS" ? (plainNylon(p.material, true) ? undefined : `It prints PA12-HP, PA11-HP and PAC-HP by MJF, not ${p.material}.`)
          : p.process !== "FDM" ? "Sprue can't tell how the part is printed, so it can't match JLC3DP's lists."
          : PETG.test(p.material) ? "Its FDM list has no PETG."
          : /\b(PLA|ABS|ASA|TPU|PEBA)\b|\bPA ?12[- ]?CF\b/i.test(p.material) ? undefined : `Its FDM list (PLA, ABS, ASA, PA12-CF, PEBA, TPU) has no ${p.material}.`,
        intro: "JLC3DP prints the part in China and ships it. Sprue did not read its terms.",
        steps: (p) => [
          `Open https://jlc3dp.com/3d-printing-quote. Upload \`${p.upload}\`, this part's one file.`,
          `Choose ${p.process === "MJF/SLS" ? "MJF" : p.process === "SLA" ? "a resin (9600, 8001, Black, Imagine Black, 8228, LEDO 6060, CBY, JLC Black, Grey, JLC Temp, 9000HE or X)" : "FDM"} in ${p.material}, and ${howMany(p)}. Check its viewer as above: it warns of walls under 1.2 mm and parts under 0.8 mm.`,
          "Its engineers check the file once you submit the order, before you pay, in 4 to 6 business hours. Submitting waits for your OK too.",
          AT_CART,
        ],
        facts: () => [
          { text: "FDM in PLA, ABS, ASA, PA12-CF, PEBA or TPU; MJF in PA12-HP, PA11-HP or PAC-HP; a dozen resins. FDM and MJF hold ±0.3 mm up to 100 mm and ±0.4% above, resin ±0.2 mm up to 100 mm. It makes a part in 48 to 120 hours.", src: ["S8"] },
          { text: "It takes STL, STP, STEP, OBJ, 3MF, IGS and IGES. Its shipping weight is an estimate and can change.", src: ["S9"] },
          { text: "Its engineers check a file after you submit the order and before you pay, in 4 to 6 business hours.", src: ["S10"] },
          JLC3DP_CUSTOMS,
        ],
        priceNote: "Sprue's JLC3DP rate includes the 40% US advance tax, which an order to the EU does not pay (rates.json). Its shipping there, $0, is a placeholder, not free shipping: unless catalog.json gives one, the quote counts none.",
      },
      {
        kind: "metal", upload: "https://jlc3dp.com/3d-printing-quote",
        fits: (p) => /\b316L?\b|\bTC4\b|TI-?6AL-?4V|TITANIUM|STAINLESS/i.test(p.material) ? undefined
          : `It prints 316L stainless and TC4 titanium, not ${p.material}.`,
        intro: "JLC3DP prints metal in China (SLM in 316L or TC4, binder jetting in 316L) and ships it. Sprue did not read its terms.",
        steps: (p) => [
          `Open https://jlc3dp.com/3d-printing-quote. Upload \`${p.upload}\`, this part's one file.`,
          `Choose ${p.material} and ${howMany(p)}. Check its viewer as above.`,
          "Its engineers check the file once you submit the order, before you pay, in 4 to 6 business hours. Submitting waits for your OK too.",
          AT_CART,
        ],
        facts: () => [
          { text: "It prints SLM 316L and TC4, and binder-jet BJ-316L, in 48 to 120 hours.", src: ["S8"] },
          { text: "Its engineers check a file after you submit the order and before you pay, in 4 to 6 business hours.", src: ["S10"] },
          JLC3DP_CUSTOMS,
        ],
      },
    ],
  },
  {
    id: "jlccnc", name: "JLCCNC", who: "China", from: "china",
    hosts: ["jlccnc.com"],
    listings: [
      {
        kind: "cnc", upload: "https://jlccnc.com/cnc-machining-quote",
        fits: (p) => /ALUMIN|\b6061\b|\b7075\b|\bSUS|STAINLESS|\b304\b|STEEL|BRASS|COPPER|\bPOM\b|DELRIN|ACETAL|\bPC\b|POLYCARBONATE|\bABS\b|\bFR-?4\b|PMMA|ACRYLIC|NYLON|\bPA ?6\b|BAKELITE/i.test(p.material)
          ? undefined : `Its CNC list has no ${p.material}.`,
        intro: "JLCCNC machines the part in China and ships it.",
        steps: (p) => [
          `Open https://jlccnc.com/cnc-machining-quote. Upload \`${p.upload}\`, this part's one file.`,
          `Choose ${p.material}, or the nearest it lists (aluminum 6061 or 7075, SUS304, 45# steel, brass H59, copper T2, POM, PC, ABS, FR4, PMMA, nylon PA6, bakelite), and ${howMany(p)}.`,
          "Threads and tolerances go on a drawing (PDF, DWG or DXF), and Sprue writes none: leave them out, or have one drawn.",
          "When you submit, choose Review Before Payment, not Automatic pay with PayPal, which charges a small order as soon as the file is approved and starts production. Its engineers then check the file in 2 to 4 hours on working days. Submitting waits for your OK too.",
          AT_CART,
        ],
        facts: () => [
          { text: "A STEP is required. A PDF, DWG or DXF goes as a drawing, which threads and tolerances need.", src: ["S14"] },
          { text: "When you submit, it offers Review Before Payment, or Automatic pay with PayPal, which charges a small order once the file is approved and starts production. The file is checked in 2 to 4 hours on working days.", src: ["S14"] },
          { text: "It builds in 3 days.", src: ["S13"] },
          { text: "Its price can change until the order is complete.", src: ["S17"] },
          ...JLCCNC_FACTS,
        ],
      },
      {
        kind: "sheet", upload: "https://jlccnc.com/sheet-metal-quote",
        fits: (p) => /ALUMIN|\b5052\b|STAINLESS|\b20[14]\b|\b304\b|COLD.?ROLLED|STEEL|GALVAN/i.test(p.material)
          ? undefined : `Its sheet-metal list has no ${p.material}.`,
        intro: "JLCCNC cuts and bends sheet metal in China and ships it.",
        steps: (p) => [
          `Open https://jlccnc.com/sheet-metal-quote. Upload \`${p.upload}\`, this part's one file.`,
          `Choose ${p.material}, or the nearest it lists (aluminum 5052, stainless 201 or 304, cold rolled steel, galvanized steel), ${Number(p.line.spec.thicknessMm)} mm thick, and ${howMany(p)}.`,
          "Its automatic quote is for reference only: it checks the file in 10 minutes to 4 hours, before you pay.",
          BEFORE_PAY,
        ],
        facts: () => [
          { text: "A STEP is required. A PDF, DWG or DXF goes as a drawing. The automatic quote is for reference only, and the file is checked in 10 minutes to 4 hours.", src: ["S15"] },
          { text: "Finishes: anodizing, hardcoat or conductive anodizing, powder coating, brushing, silkscreen printing, laser marking.", src: ["S16"] },
          { text: "It builds in 2 days.", src: ["S13"] },
          ...JLCCNC_FACTS,
        ],
      },
    ],
  },
  {
    id: "xometry", name: "Xometry Europe", who: "Ottobrunn, Germany", from: "eu",
    person: XOMETRY_PERSON,
    hosts: ["xometry.eu", "xometry.com", "xometry.asia"],
    listings: [
      {
        kind: "cnc", upload: "https://xometry.eu/en/",
        intro: "Xometry Europe passes the part to a partner shop.",
        steps: (p) => [
          `A person opens https://xometry.eu/en/ and uploads \`${p.upload}\`, this part's one file.`,
          `Choose ${p.material} and ${howMany(p)}. Its tolerance is ISO 2768 unless you say otherwise. Threads and inserts need a drawing, and Sprue writes none.`,
          "It quotes a STEP at once. A PDF drawing gets a quote by hand, in about 24 hours, and its engineers may review an order.",
          BEFORE_PAY,
        ],
        facts: () => [
          { text: "It quotes STEP, STP, SLDPRT, IPT, 3DXML, PRT and SAT at once, and a PDF by hand in about 24 hours. Private buyers may order. Its price is ex works Ottobrunn, delivering to the EU, the UK, Norway and Switzerland.", src: ["S38"] },
          { text: "Its contract is with Xometry Europe GmbH, whose own terms have no clause on bots.", src: ["S39"] },
          { text: "Its terms say its quotes include VAT where it applies (4.1), and a business in another EU country gives its VAT number before delivery (5.2.1).", src: ["S39"] },
          { text: "Xometry's customer agreement (7.1.2, updated 2026-07-28) bans bots, scrapers and avatars.", src: ["S43"] },
          { text: "Tolerances are ISO 2768 unless you say otherwise. Threads and inserts need a drawing.", src: ["S41"] },
          { text: "Sprue did not confirm its upload page or its lead time.", src: ["S39"] },
        ],
      },
      {
        kind: "metal", upload: "https://xometry.eu/en/",
        intro: "Xometry Europe passes a metal print to a partner shop.",
        steps: (p) => [
          `A person opens https://xometry.eu/en/ and uploads \`${p.upload}\`, this part's one file.`,
          `Choose ${p.material} (it lists AlSi10Mg, 316L / 1.4404, 17-4PH, Ti-6Al-4V, tool steel 1.2709 / MS1, CoCr and Inconel 718) and ${howMany(p)}.`,
          BEFORE_PAY,
        ],
        facts: () => [
          { text: "Metal prints hold ±0.2% (±0.1 to 0.2 mm), up to a 400 mm cube, from 10 business days.", src: ["S40"] },
          { text: "Xometry's customer agreement (7.1.2, updated 2026-07-28) bans bots, scrapers and avatars.", src: ["S43"] },
        ],
      },
    ],
  },
];

/** The shops left out, said in every README. */
const LEFT_OUT = [
  "Protolabs and its Hubs network. Their terms (3.3(d)) ban automated agents, and Sprue's next step is an agent that reads these files.",
  "Weerg's laser cutting. Which files it takes is not confirmed, and it cuts 2D outlines, which Sprue does not write.",
  "Shops that take only a DXF, such as LaserMio.",
];

/** The shops of a line, in the order an ORDER.md lists them (the quote's or the pinned shop first, then the shops in
 * the EU, then through partners, then in China, then those for a person only), and those of its kind it is not listed
 * at, with why. */
export function shopsFor(p: Part, first?: string): { listed: { shop: Shop; listing: Listing }[]; not: { shop: Shop; why: string }[] } {
  const listed: { shop: Shop; listing: Listing }[] = [], not: { shop: Shop; why: string }[] = [];
  for (const shop of SHOPS) for (const listing of shop.listings.filter((x) => x.kind === p.kind)) {
    const why = listing.fits?.(p);
    if (why) not.push({ shop, why });
    else listed.push({ shop, listing });
  }
  const rank = (s: Shop) => (first && s.name === first ? -1 : s.person ? 4 : { eu: 0, world: 1, china: 2 }[s.from]);
  listed.sort((a, b) => rank(a.shop) - rank(b.shop));
  return { listed, not };
}

// ---- the gates ------------------------------------------------------------------------------------------------

/** Whether previews/<stem>.svg, which an ORDER.md shows as the part to check against the shop's viewer, is the
 * drawing `sprue cad` wrote (fab/build.json's outputs); its STL and STEP are exportStale's to hold. A build.json that
 * can't be read, or has no outputs, is exportStale's to say too. */
function previewProblem(dir: string, id: string, stem: string): string | undefined {
  const f = `previews/${stem}.svg`;
  if (!existsSync(join(dir, f))) return undefined;
  let outputs: unknown;
  try {
    outputs = (JSON.parse(readFileSync(join(dir, "fab", "build.json"), "utf8")) as { outputs?: unknown }).outputs;
  } catch {
    return undefined;
  }
  if (!outputs || typeof outputs !== "object" || Array.isArray(outputs)) return undefined;
  const want = (outputs as Record<string, unknown>)[f];
  if (typeof want !== "string") return `${id}: ${f} is not a file sprue cad wrote: run sprue cad`;
  if (sha256(readFileSync(join(dir, f))) !== want) return `${id}: ${f} was changed since sprue cad wrote it: run sprue cad`;
  return undefined;
}

/** Each made line's problems that stop the hand-off: no file, or one that is not an export of cad/; its STL or STEP not
 * made, stale, a link, not the bytes sprue cad wrote, or (the STL) not one closed body of the volume it prices; two
 * lines of one file; an id that can't be a folder; no material, no sheet thickness, no whole number to order, or an
 * order A that is not one. */
export function lineProblems(dir: string, bom: Bom): string[] {
  const out: string[] = [], lines = handoffLines(dir, bom), files = new Map<string, string>(), ids = new Map<string, string>();
  for (const l of lines) {
    if (typeof l.id !== "string" || !ID.test(l.id)) {
      out.push(`${l.id}: ${BAD_ID}`);
      continue;
    }
    const other = ids.get(l.id.toLowerCase());
    if (other) out.push(`${other} and ${l.id}: two line ids that differ only in case would share a folder on a Mac or Windows disk: rename one`);
    ids.set(l.id.toLowerCase(), l.id);
    if (!l.file) {
      out.push(`${l.id} (${l.process}) names no file, so there is nothing to send a shop: give its file (fab/<part>.stl), exported from cad/<part>.py`);
      continue;
    }
    const stem = exportOf(dir, l);
    if (!stem) {
      out.push(`${l.id}: ${l.file} is not an export of cad/ (fab/<part>.stl or .step, with cad/<part>.py beside it): sprue handoff hands off only parts sprue cad exports`);
      continue;
    }
    // A shop's quote is held to the line's STL by the path bom.json gives (adapters/fab.ts quotedFile), so a path that
    // only resolves to fab/ through the disk (absolute, or through a link) could never be priced from one.
    if (quotedPart(l) && quotedFile(l) !== `fab/${stem}.stl`)
      out.push(`${l.id}: ${l.file} reaches fab/${stem} only through the disk, so no shop's quote can be held to it: write it as fab/${stem}.step in bom.json`);
    const twin = files.get(stem);
    if (twin) out.push(`${twin} and ${l.id}: both name fab/${stem}, so one part would be ordered twice: give each line its own file`);
    files.set(stem, l.id);
    const missing = ["stl", "step"].map((x) => `fab/${stem}.${x}`).filter((f) => !existsSync(join(dir, f)));
    for (const f of missing) out.push(`${l.id}: ${f} is not made yet: run sprue cad`);
    // What is copied out must be this product's own file, not a link to another's: inProduct follows links.
    const linked = [`fab/${stem}.stl`, `fab/${stem}.step`, `previews/${stem}.svg`]
      .filter((f) => existsSync(join(dir, f)) && (inProduct(dir, f) !== f || !lstatSync(join(dir, f)).isFile()));
    for (const f of linked) out.push(`${l.id}: ${f} is a link or not a plain file, so it may not be this product's export: remove it and run sprue cad`);
    if (!missing.length && !linked.length) {
      // The line's own file, then its twin: a problem with either is said after the file the line names.
      // Named as bom.json writes it, as the gates name it, so one problem is said once.
      const stale = exportStale(dir, inProduct(dir, l.file));
      if (stale) out.push(`${l.id}: ${l.file}: ${stale}`);
      else {
        const drawn = previewProblem(dir, l.id, stem);
        if (drawn) out.push(drawn);
        const mesh = meshProblem(dir, { ...l, file: `fab/${stem}.stl` });
        if (mesh) out.push(mesh);
      }
    }
    for (const gap of [...specGaps(l), ...countGaps(dir, l, bom.units)]) out.push(`${l.id}: ${gap}`);
  }
  return out;
}

/** Why `sprue handoff` writes nothing: the Inspect gate as `checks` (just run) holds it (a failed check, a part file
 * that is not current, the whole product failing its check), each made line's own problems (lineProblems), a
 * quotes.json that is not of the files as they are, and a part priced from a shop's quote for another file than it is
 * now (quotedFileProblems), whose price an ORDER.md would show as Sprue's. A line the quote leaves unpriced is no
 * problem here. */
export function handoffProblems(dir: string, bom: Bom, checks: Checks): string[] {
  const quotes = quoteFreshness(dir).quotes;
  return [...new Set([...gateProblems(dir, "inspect", checks), ...lineProblems(dir, bom), ...quoteProblems(dir),
    ...(quotes ? quotedFileProblems(dir, bom, quotes) : [])])];
}

/** quoteFreshness's problems, said so they can be fixed: with no offers sprue all skips the quote, and sprue quote,
 * which prices the made lines without them, is the command that writes it. */
function quoteProblems(dir: string): string[] {
  const rerun = ": run sprue all", problems = quoteFreshness(dir).problems;
  if (existsSync(join(dir, "catalog.json")) || existsSync(join(dir, "offers.digikey.json"))) return problems;
  return problems.map((p) => (p.endsWith(rerun) ? `${p.slice(0, -rerun.length)}: run sprue quote ${basename(dir)} (sprue all skips the quote while there is no catalog.json)` : p));
}

// ---- the texts ------------------------------------------------------------------------------------------------

/** What fab/order/ is worked out from, read from the product's files (throws on one that doesn't parse). */
export type HandoffInput = {
  dir: string; slug: string; bom: Bom; checks: Checks; quotes?: Quotes; rates: FabRates; region: string;
  /** pipeline/fx.json: the rate the euro figures use. */
  fx: Fx;
  /** design.json's firstArticleUnits: the quote splits the order in two when it is between 0 and the units. */
  firstArticle: number;
  written: string;
};

/** `checks`, when given, stands for checks.json (handoffView takes the page's, which may have none yet). */
export function handoffInput(dir: string, written: string, checks?: Checks): HandoffInput {
  const read = <T>(f: string): T => {
    if (!existsSync(join(dir, f))) throw new Error(`there is no ${f}`);
    try {
      return JSON.parse(readFileSync(join(dir, f), "utf8")) as T;
    } catch (e) {
      throw new Error(`${f} doesn't parse (${errorText(e)})`);
    }
  };
  const opt = <T>(f: string): T | undefined => (existsSync(join(dir, f)) ? read<T>(f) : undefined);
  const bom = read<Bom>("bom.json");
  checks ??= read<Checks>("checks.json");
  const design = opt<Design>("design.json"), quotes = opt<Quotes>("quotes.json"), request = opt<Request>("request.json");
  let filament: FabRates["filament"], shopQuotes: FabRates["shopQuotes"];
  try {
    ({ filament, offers: shopQuotes } = read<{ filament?: FabRates["filament"]; offers?: FabRates["shopQuotes"] }>("catalog.json"));
  } catch {
    filament = shopQuotes = undefined; // no catalog, or one the gates say is not readable
  }
  return {
    dir, slug: basename(dir), bom, checks, quotes, rates: { ...loadRates(), ...(filament ? { filament } : {}), ...(shopQuotes ? { shopQuotes } : {}) }, fx: loadFx(),
    region: String(request?.region ?? "not given"), firstArticle: Number(design?.params?.firstArticleUnits ?? 0) || 0, written,
  };
}

const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const fmt = (n: number, d = 1) => n.toFixed(d);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const grouped = (n: number) => Math.round(n).toLocaleString("en-US");

/** A line's flags: those whose `lines` name it, and on a print, those of the print rules that name no line. */
const flagsOf = (checks: Checks, l: BomLine): Check[] =>
  checks.checks.filter((c) => c.status === "flag" && (c.lines?.includes(l.id) || (l.process === "print" && c.id.startsWith("print-") && !c.lines?.length)));

/** `buy`: the count a shop's quote prices as one order, where it is more than the batch needs (of the counts the shop
 * quoted that cover it, the one with the lowest total: adapters/fab.ts). `splitBuy`: orders A and B's counts as the
 * shops' quotes price them, where they are not the split's. `part.count` says the quoted counts, for `quotedShops`;
 * `plainCount` is what every other shop is asked for; with orders A and B bought from shops' quotes at two shops,
 * `countAt` is each one's own, the quotes' counts or the split's. */
type Order = { stem: string; ext: "stl" | "step"; upload: string; part: Part; split?: { a: number; b: number }; buy?: number;
  splitBuy?: { a: number; b: number }; plainCount?: string; quotedShops: string[]; countAt?: Record<string, string>;
  priced: QuoteLine[]; phases: { name: string; lines: QuoteLine[] }[]; home: boolean };

function orderOf(input: HandoffInput, l: BomLine): Order {
  const stem = exportOf(input.dir, l)!, kind = kindOf(l), ext = kind === "cnc" || kind === "sheet" ? "step" : "stl";
  const upload = `${input.slug}-${stem}.${ext}`, n = batchNeed(l, input.bom.units);
  const split = splitOf(l, n, input.firstArticle, input.bom.units);
  const q = input.quotes, quoted = (q?.lines ?? []).find((x) => x.lineId === l.id && x.shopQuote);
  const phases = (q?.phases ?? []).map((p) => ({ name: p.name, lines: p.lines.filter((x) => x.lineId === l.id) }));
  // A shop's quote prices the counts it quoted, which can be more than an order needs: as one order, and (with the
  // quote split in two) each of orders A and B, order B buying what order A did not (none, where A's covers it).
  const buy = quoted && quoted.orderQty > n ? quoted.orderQty : undefined;
  const got = (name: string) => phases.find((p) => p.name === name)?.lines.reduce((t, x) => t + x.orderQty, 0) ?? 0;
  const inPhases = phases.flatMap((p) => p.lines).filter((x) => x.shopQuote);
  const splitBuy = split && quoted && inPhases.length && (got("A") !== split.a || got("B") !== split.b) ? { a: got("A"), b: got("B") } : undefined;
  const plainCount = split ? `${pieces(split.a)} now, for order A (order B, ${pieces(split.b)}, follows once the first units are built)` : undefined;
  const quotedCount = splitBuy
    ? `${pieces(splitBuy.a)} now, for order A${splitBuy.b ? ` (order B, ${pieces(splitBuy.b)}, follows once the first units are built)` : ", which covers order B too"}: the counts ${quotesText(quotesOf(inPhases))} ${quotesOf(inPhases).length > 1 ? "price" : "prices"} (the batch needs ${n})`
    : !split && buy ? `${pieces(buy)}, the count ${md(quoted!.supplier)}'s quote ${md(quoted!.sku)} prices (the batch needs ${n})` : undefined;
  const quotedShops = quotedCount ? [...new Set((splitBuy ? inPhases : [quoted!]).map((x) => x.supplier))] : [];
  // Orders A and B at two shops: each shop is asked for its own order's count, which its own quote prices.
  const linesOf = (name: string) => phases.find((p) => p.name === name)?.lines.filter((x) => x.orderQty > 0) ?? [];
  const [atA, atB] = [linesOf("A")[0]?.supplier, linesOf("B")[0]?.supplier];
  const priceBy = (name: string) => (quotesOf(linesOf(name)).length ? `: the count ${quotesText(quotesOf(linesOf(name)))} prices (the batch needs ${n})` : "");
  // Not for a part the one order leaves unpriced: it is not priced, whatever its orders A and B are priced at.
  const c = (q?.lines ?? []).some((x) => x.lineId === l.id) ? splitBuy ?? split : undefined;
  const countAt = c && inPhases.length && atA && atB && atA !== atB ? {
    [atA]: `${pieces(c.a)} now, for order A (order B, ${pieces(c.b)}, is bought at ${md(atB)})${priceBy("A")}`,
    [atB]: `${pieces(c.b)} for order B, once the first units are built (order A, ${pieces(c.a)}, is bought at ${md(atA)})${priceBy("B")}`,
  } : undefined;
  const part: Part = { slug: input.slug, line: l, kind, material: md(String(l.spec.material ?? "").trim()), process: l.process === "print" ? printProcess(l) : undefined, upload, n,
    count: quotedCount ?? plainCount };
  return {
    stem, ext, upload, part, home: homePinned(l), split, ...(buy ? { buy } : {}), ...(splitBuy ? { splitBuy } : {}),
    ...(plainCount ? { plainCount } : {}), quotedShops, ...(countAt ? { countAt } : {}),
    priced: (q?.lines ?? []).filter((x) => x.lineId === l.id),
    phases,
  };
}

/** The shops' quotes a part's lines are priced from, once each (shop and number), in the order given. */
const quotesOf = (lines: QuoteLine[]) => [...new Map(lines.filter((x) => x.shopQuote).map((x) => [`${x.supplier}\0${x.sku}`, x] as const)).values()];
/** Those quotes said: "Weerg's quote Q-1", "JLCCNC's quote J-1 and Weerg's quote Q-1". */
const quotesText = (qs: QuoteLine[]) => and(qs.map((x) => `${md(x.supplier)}'s quote ${md(x.sku)}`));

/** Sprue's price of a part in a few words: the README's and the command's. */
function priceWords(o: Order): string {
  const q = o.priced;
  if (!q.length) return "not priced";
  const total = q.reduce((s, x) => s + x.orderUsd, 0), shops = [...new Set(q.map((x) => md(x.supplier)))].join(" and ");
  if (o.home) return `${usd(total)} of filament, printed at home`;
  return `${usd(total)} at ${shops}${q.some((x) => x.mode === "estimate") ? ", an estimate" : ""}`;
}

const quantityText = (l: BomLine, units: number, n: number) => {
  const spares = l.spares ?? 0, sp = spares ? ` + ${plural(spares, "spare")}` : "";
  const why = l.qtyPerBatch !== undefined ? `bom.json qtyPerBatch ${l.qtyPerBatch}${sp}` : `${l.qtyPerUnit} a unit x ${plural(units, "unit")}${sp}`;
  return `Order ${n} (${why}).${spares ? "" : " bom.json lists no spares."}`;
};

function section(title: string, body: string[]): string[] {
  return [`## ${title}`, "", ...body, ""];
}

/** The text of one part's ORDER.md. `bytes` is the file to upload, `stl` the STL Sprue measured. */
export function orderMd(input: HandoffInput, o: Order, bytes: Buffer, hasPreview: boolean): string {
  const { slug, bom, checks } = input, l = o.part.line, p = o.part;
  const stlPath = join(input.dir, "fab", `${o.stem}.stl`), m = meshAudit(stlPath);
  const flags = flagsOf(checks, l), metal = limitsOf({ bom: { lines: [l] } }).some((x) => x.kind === "metal");
  // Only a part a wall check held was held to its process's limits: the rest are flagged as no wall of theirs held.
  const walled = checks.checks.some((c) => c.held?.includes(l.id));
  // With the quote split in two, an order can buy at a shop the one order does not use (a shop's quote picked with
  // order A's shippingFirstArticle): then the orders' lines say where it is bought, order A's shop first.
  // A part the quote does not price as one order is not priced, whatever its orders A and B are priced at.
  const split = o.priced.length ? o.phases.filter((ph) => ph.lines.length) : [];
  const phased = split.some((ph) => ph.lines.some((x) => !o.priced.some((y) => y.supplier === x.supplier))) ? split : [];
  const buys = phased.length ? phased.flatMap((ph) => ph.lines) : o.priced;
  const first = buys[0]?.supplier ?? l.pin?.supplier, quotes = quotesOf([...buys, ...o.priced, ...split.flatMap((ph) => ph.lines)]), quotedBy = quotes[0];
  const out: string[] = [];
  const opening = { plastic: `A ${p.material} print.`, metal: `A print in ${p.material}.`, cnc: `A CNC-machined part in ${p.material}.`,
    sheet: `A sheet-metal part in ${p.material}, ${Number(l.spec.thicknessMm)} mm thick.` }[p.kind];
  out.push(`# Order the ${md(l.name)} (${l.id}) for ${md(slug)}`, "", opening, "",
    `\`sprue handoff ${slug}\` wrote this on ${input.written}, after every check below passed.`, "",
    `Run \`sprue status ${slug}\` before you upload. It removes this folder if anything it was made from has changed. If the folder is still here, it is current.`, "",
    "Sprue writes this folder whole and removes it when it is out of date. Keep nothing of yours in it.", "",
    quotedBy ? `Sprue has uploaded and ordered nothing. Its price for this part is ${quotesText(quotes)}, which you got for this file. Ordering waits for your OK.`
      : `Nothing has been uploaded, quoted or ordered. Uploading the file to get a price shares the design with the shop. That waits for your OK too.`, "");

  // Read this first.
  const first_: string[] = [];
  if (flags.length) {
    first_.push(`The checks flag ${flags.length === 1 ? "1 thing" : `${flags.length} things`} to ask the shop about before you order:`, "",
      ...flags.map((c) => `- ${md(c.id)}: ${md(c.detail)}`), "", "Ask in the shop's order notes whether it makes these as drawn.", "");
  }
  if (l.pin) first_.push(o.home ? "bom.json pins it to your own printer (sprue pick)." : `bom.json pins it to ${md(l.pin.supplier)} (sprue pick).`, "");
  if (!o.priced.length) first_.push("Sprue has no price for this part. See Sprue's price below.", "");
  // A shop's quote past its last day still prices the part, as its file is the same: the shop may not hold it.
  for (const x of lapsedQuotes({ lines: quotes }, input.written))
    first_.push(`${md(x.supplier)}'s quote ${md(x.sku)} held until ${longDate(x.expires)}, before this folder was written, so ${md(x.supplier)} may price this part otherwise now. Ask it to quote this file again and record the new totals, as "When you have the shop's price" says, before you order.`, "");
  if (metal) first_.push(METAL, "");
  if (p.kind === "cnc") {
    first_.push("Sprue writes no drawing. A STEP holds the shape only. Threads, fits and tight tolerances are not in it.",
      "Weerg takes a standard thread from its form if the hole is modelled at the tap-drill size (M5 is 4.2 mm). JLCCNC and Xometry Europe need a drawing for threads.");
    if (typeof l.spec.features === "string" && l.spec.features.trim()) first_.push(`bom.json says: "${md(l.spec.features)}".`);
    first_.push("");
  }
  if (p.kind === "sheet") first_.push("Sprue writes no flat pattern (DXF). Upload the STEP. No rule here reads bends.",
    "Laserboost bends with an inside radius equal to the thickness. Its shortest flange is 9.5 mm at 1.5 mm thick. Check what the shop's report says.", "");
  if (first_.length) out.push(...section("Read this first", first_.slice(0, -1)));

  // The file.
  const src = `fab/${o.stem}.${o.ext}`;
  out.push(...section("The file", [
    o.home ? `Slice \`${o.upload}\` and nothing else.` : `Upload \`${o.upload}\` once, and no other file of this part: each file you upload becomes a part in the cart.`, "",
    `- sha256 ${sha256(bytes)}`,
    `- ${grouped(bytes.length)} bytes`,
    `- It is ${src}, byte for byte, as \`sprue cad\` exported it from cad/${o.stem}.py.${o.ext === "step" ? ` Sprue measured the part on fab/${o.stem}.stl, exported with it.` : ""}`,
    ...(hasPreview ? ["", `\`../${l.id}.svg\` is a picture of the part. It is not to scale and it is not a drawing. Do not upload it.`] : []),
  ]));

  // How many.
  const many = [quantityText(l, bom.units, o.part.n)];
  const oneOrder = o.priced.find((x) => x.shopQuote);
  const lowest = (n: number) => `the lowest total it quoted for a count that covers the ${n}`;
  if (o.buy && !o.split) many.push("", `Sprue's price is for ${o.buy}: ${md(oneOrder!.supplier)}'s total for ${o.buy}, ${lowest(o.part.n)} the batch needs. Order ${o.buy} for that price, or ${o.part.n} at whatever the shop's total for ${o.part.n} is.`);
  if (o.split) many.push("", `The quote splits the order in two (design.json firstArticleUnits ${input.firstArticle}): order A, ${o.split.a} for the first ${plural(input.firstArticle, "unit")}, then order B, ${o.split.b} for the rest${l.spares ? ", spares included" : ""}. Order A first, and order B once the first units are built.`);
  if (o.splitBuy) many.push("", `Sprue's price for the two orders is for ${o.splitBuy.a} in order A and ${o.splitBuy.b ? `${o.splitBuy.b} in order B` : "none in order B, as order A's covers it"}: for each order, ${quotesOf(split.flatMap((ph) => ph.lines)).length > 1 ? "the quoting shop's" : `${md(quotesOf(split.flatMap((ph) => ph.lines))[0].supplier)}'s`} lowest total for a count that covers what it still needs. Order those counts for those prices, or ${o.split!.a} and ${o.split!.b} at whatever the shop's totals for them are.`);
  if (o.buy && o.split) many.push("", `As one order, which the quote compares the two with, Sprue's price is for ${o.buy}: ${md(oneOrder!.supplier)}'s total for ${o.buy}, ${lowest(o.part.n)} the batch needs.`);
  out.push(...section("How many", many));

  // What to choose.
  const s = l.spec, rows: [string, string][] = [];
  const said = (k: string) => (s[k] !== undefined && String(s[k]).trim() ? md(s[k]) : undefined);
  const dflt = "The shop's default. bom.json sets none.";
  if (p.kind === "plastic" || p.kind === "metal") {
    rows.push(["Process", said("process") ? `${said("process")} (bom.json spec.process).${p.process && walled ? ` The wall checks used ${p.process}'s limits.` : ""}`
      : p.process ? `${p.process}. bom.json names no process, so Sprue read it from ${p.material}.${walled ? ` The wall checks used ${p.process}'s limits. Another process was not checked.` : ""}`
      : "bom.json names none, and Sprue can't tell it from the material. Ask the shop."]);
  } else rows.push(["Process", p.kind === "cnc" ? "CNC machining. The shop picks milling or turning." : "Sheet metal: laser cut, and bent where the STEP is bent."]);
  rows.push(["Material", `${p.material} (bom.json spec.material). Not a blend or a filled grade, unless it names one.`]);
  if (p.kind === "sheet") rows.push(["Thickness", `${Number(s.thicknessMm)} mm (bom.json spec.thicknessMm)`]);
  rows.push(["Colour", said("color") ?? said("colour") ?? "Any. bom.json names none."]);
  rows.push(["Finish", said("finish") ?? dflt]);
  if (p.kind === "cnc") {
    rows.push(["Tolerance", said("tolerance") ?? said("toleranceMm") ?? dflt]);
    rows.push(["Threads", said("threads")
      ?? (/\bM\d|\btap|\bthread/i.test(String(s.features ?? "")) ? `As bom.json's features say ("${md(s.features)}"). Pick each one in the shop's form, or add a drawing: see Read this first.`
        : "None that bom.json names. A thread is not in the STEP: see Read this first.")]);
  }
  rows.push(["Quantity", o.splitBuy ? `${o.splitBuy.a + o.splitBuy.b} (the batch needs ${o.part.n}): ${o.splitBuy.a} in order A, ${o.splitBuy.b} in order B`
    : o.split ? `${o.part.n}: ${o.split.a} in order A, ${o.split.b} in order B` : o.buy ? `${o.buy} (the batch needs ${o.part.n})` : `${o.part.n}`]);
  rows.push(["Units", "mm"]);
  if (p.kind === "plastic") rows.push(["Layer height, infill", dflt]);
  const used = new Set(["material", "process", "color", "colour", "finish", "thicknessMm", "tolerance", "toleranceMm", "threads", "features", "volumeCm3", "bboxMm"]);
  const notes = Object.entries(s).filter(([k]) => !used.has(k)).map(([k, v]) => `- spec.${md(k)}: ${md(typeof v === "object" ? JSON.stringify(v) : v)}`);
  out.push(...section("What to choose", ["| Setting | Choose |", "| --- | --- |", ...rows.map(([a, b]) => `| ${a} | ${b} |`),
    ...(notes.length ? ["", "bom.json's other notes on the part, for you, not settings in the shop's form:", ...notes] : [])]));

  // The viewer.
  const box = m.bboxMm ?? [0, 0, 0], dims = (f: number, d = 1) => box.map((x) => fmt(x * f, d)).join(" x ");
  const view: [string, string][] = [["Size", `${dims(1)} mm, in any order. Sprue measured this on the file.`]];
  if (o.ext === "stl") view.push(
    ["Read as inches", `${dims(25.4)} mm, or ${dims(1)} in. Set mm and upload again.`],
    ["Read as centimetres", `${dims(10)} mm, or ${dims(1)} cm. Set mm and upload again.`]);
  else view.push(["Units", "mm. A STEP says its units, so the shop reads them from the file."]);
  const cm3 = m.volumeCm3 ?? 0;
  view.push(["Volume", `${fmt(cm3, 2)} cm³ (${grouped(cm3 * 1000)} mm³), where the shop shows one.`],
    ["Bodies", "One. If the shop finds holes, open edges or more than one shell, it was given another file."]);
  if (hasPreview) view.push(["Shape", `As \`../${l.id}.svg\`.`]);
  out.push(...section(o.home ? "Check the slicer" : "Check the shop's viewer", ["| What | It should show |", "| --- | --- |",
    ...view.map(([a, b]) => `| ${a} | ${b} |`), "", `If any of these is wrong, do not order. Run \`sprue status ${slug}\`.`]));

  // What was checked.
  const notChecked = {
    plastic: ["How a shop turns, supports or slices the part.", "How holes and cut-outs come out once printed."],
    metal: ["How a shop supports, stress-relieves or finishes a metal print.", "How holes and thin walls come out once printed."],
    cnc: ["Tool reach, inside corners and what a shop can hold in a fixture. No rule here reads them.", "Threads, fits and tolerances, which no file here carries."],
    sheet: ["Bends, flanges and the flat pattern. No rule here reads them.", "How holes near a bend come out."],
  }[p.kind];
  out.push(...section("What Sprue checked, and what it did not", ["Checked:",
    `- The file is one closed body of ${fmt(cm3, 2)} cm³.${Number(s.volumeCm3) > 0 ? " That is the volume bom.json prices." : ""}`,
    `- The file is the export of cad/ and design.json as they are now.`,
    `- No engineer check fails.${flags.length ? ` The ${plural(flags.length, "flag")} above ${flags.length === 1 ? "is not a failure" : "are not failures"}.` : ""}`,
    "- The whole product passes its check (system.json). The parts fit together in the CAD.", "", "Not checked:",
    ...notChecked.map((x) => `- ${x}`), "- The shop's own design rules. Read its guide."]));

  // Sprue's price.
  const price: string[] = [];
  if (o.priced.length) {
    const q = o.priced;
    if (o.home) price.push(`Sprue's figure is the filament only: ${usd(q.reduce((t, x) => t + x.orderUsd, 0))} for ${q.reduce((t, x) => t + x.orderQty, 0)}. How Sprue worked it out: ${q.map((x) => md(x.basis, true)).join("; ")}.`);
    else {
      if (q.some((x) => x.mode === "estimate")) price.push(quotedPart(l) ? "The shop calls this price a reference, not a firm quote: it can change after the shop's review." : "This is an estimate, not a quote.", "");
      for (const x of q) price.push(`The quote (quotes.json) buys it from ${md(x.supplier)}: ${usd(x.orderUsd)} for ${x.orderQty}. How Sprue worked it out: ${md(x.basis, true)}.`);
    }
    const phased = o.phases.filter((ph) => ph.lines.length);
    if (phased.length) price.push("", `In two orders: ${phased.map((ph) => `order ${ph.name} buys ${ph.lines.map((x) => `${x.orderQty} from ${md(x.supplier)} for ${usd(x.orderUsd)}`).join(" and ")}`).join("; ")}.`);
    for (const shop of [...new Set([...q, ...buys].map((x) => x.supplier))]) {
      const ship = input.quotes?.lines.find((x) => x.lineId === `ship:${shop}`);
      const byPhase = (input.quotes?.phases ?? []).map((ph) => ({ name: ph.name, ship: ph.lines.find((x) => x.lineId === `ship:${shop}`) }))
        .filter((x): x is { name: string; ship: QuoteLine } => !!x.ship);
      const others = (input.quotes?.lines ?? []).filter((x) => x.supplier === shop && !x.lineId.startsWith("ship:") && x.lineId !== l.id)
        .map((x) => bom.lines.find((b) => b.id === x.lineId)).filter((b): b is BomLine => !!b);
      const files = others.map((b) => { const st = exportOf(input.dir, b); return st ? `\`../${b.id}/${input.slug}-${st}.${kindOf(b) === "cnc" || kindOf(b) === "sheet" ? "step" : "stl"}\`` : undefined; })
        .filter((f): f is string => !!f);
      const made = new Set(handoffLines(input.dir, bom).map((b) => b.id));
      // This part may be bought here only in order A or B: its lines there count as much as the one order's.
      const atShop = [...(input.quotes?.lines ?? []), ...buys].filter((x) => x.supplier === shop && made.has(x.lineId));
      const quotedSet = new Set(atShop.filter((x) => x.shopQuote).map((x) => x.lineId));
      const quotedIds = [...quotedSet].map((id) => md(id)), rateIds = [...new Set(atShop.filter((x) => !quotedSet.has(x.lineId)).map((x) => x.lineId))].map((id) => md(id));
      const cart = others.length ? ` ${others.map((b) => `${b.id} (${md(b.name)})`).join(", ")} ${others.length === 1 ? "shares" : "share"} it. Put ${others.length === 1 ? "both" : "them all"} in one cart, or you pay shipping twice: ${oneCart(shop, quotedIds, rateIds, files.length ? files.join(" and ") : "their files", files.length ? " as this part's file" : " as this part's")}.` : "";
      if (byPhase.length > 1 || (phased.length && byPhase.length)) price.push("", `Shipping at ${md(shop)}: ${byPhase.map((x) => `${usd(x.ship.orderUsd)} for order ${x.name}`).join(" and ")}${byPhase.length > 1 ? ", since each order ships on its own" : ""}. Where it comes from: ${sentence(byPhase[0].ship.basis)}${cart}`);
      else if (ship) price.push("", `Shipping: ${usd(ship.orderUsd)} once for the ${md(shop)} order. Where it comes from: ${sentence(ship.basis)}${cart}`);
      const listing = SHOPS.find((x) => x.name === shop)?.listings.find((x) => x.kind === p.kind);
      if (listing?.priceNote && (!listing.noteIfShipped || ship || byPhase.length)) price.push("", listing.priceNote);
    }
    const italy = o.home ? [] : italyOf(input).filter((x) => x.cart.ids.includes(l.id));
    price.push("", o.home ? `Prices are in USD, for request.json's region (${md(input.region)}). They leave out VAT. The price at the shop's checkout is the price.`
      : vatText(input, [...q, ...buys, ...split.flatMap((ph) => ph.lines)], italy));
    out.push(...section("Sprue's price", price));
    if (italy.length) out.push(...section("In Italy, in euros", italyText(input, o, italy)));
  } else {
    price.push(`Not priced: ${md(whyUnpriced(l, input.rates))}`);
    if (!o.home) price.push("", quotedPart(l) ? "Get a price from a shop below, then record it as \"When you have the shop's price\" says." : "Get a price from a shop below.");
    out.push(...section("Sprue's price", price));
  }

  // The shops.
  if (o.home) {
    out.push(...section("Print it yourself", [`bom.json pins it to your own printer, so no shop is listed.`, "",
      `1. Slice \`${o.upload}\` in mm, in ${p.material}.`, "2. Check the slicer shows the size above.", `3. Print ${o.split ? howMany(p) : o.part.n}.`]));
  } else {
    const { listed, not } = shopsFor(p, first);
    const shops: string[] = [`Read on ${READ}.`, ""];
    listed.forEach(({ shop, listing }, i) => {
      shops.push(`### ${i + 1}. ${shop.name} (${shop.who})`, "");
      if (shop.person) shops.push(shop.person, "");
      const at = phased.filter((ph) => ph.lines.some((x) => x.supplier === shop.name)).map((ph) => ph.name);
      const pinHere = l.pin?.supplier === shop.name ? "bom.json pins it here. " : "";
      const here = phased.length ? (at.length ? `The quote buys ${at.length > 1 ? `orders ${at.join(" and ")}` : `order ${at[0]}`} here. ` : pinHere)
        : o.priced.some((x) => x.supplier === shop.name) ? "The quote buys it here. " : pinHere;
      shops.push(`${here}${listing.intro}`, "");
      // The counts a shop's quote prices are that shop's: another shop is asked for the batch's own.
      const atShop = o.countAt?.[shop.name] ? { ...p, count: o.countAt[shop.name] }
        : o.quotedShops.length && !o.quotedShops.includes(shop.name) ? { ...p, count: o.plainCount } : p;
      listing.steps(atShop).forEach((x, j) => shops.push(`${j + 1}. ${x}`));
      const facts = listing.facts(atShop);
      shops.push("", "Its pages say:", ...facts.map((f) => `- ${f.text}`), "",
        sourcesText(facts.flatMap((f) => f.src)), "");
    });
    if (!listed.length) shops.push("No shop Sprue knows makes it as bom.json gives it. Ask a shop of your own, or change the material.", "");
    if (not.length) shops.push(`Not listed for ${p.material}:`, ...not.map(({ shop, why }) => `- ${shop.name} (${shop.who.split(", ").at(-1)}). ${why}`), "");
    // A cart of this part priced from a shop's quote may come from outside the EU though its shop is not listed for it
    // (bom.json pins it there, or the shop's list does not name the material): the block is written for it too.
    const abroad = o.priced.length ? italyOf(input).filter((x) => x.cart.ids.includes(l.id) && !x.cart.ridesWith && x.landing && x.landing.from !== "eu").map((x) => x.cart.shop) : [];
    const jlc = listed.some(({ shop }) => shop.hosts.some((h) => h.startsWith("jlc"))) || abroad.some((s) => s.startsWith("JLC"));
    if (listed.some(({ shop }) => shop.from !== "eu") || abroad.length)
      shops.push(...euImport(input.written, jlc, listed.some(({ shop }) => shop.id === "craftcloud") || abroad.includes("Craftcloud"),
        italyOf(input).some((x) => x.cart.ids.includes(l.id) && !!x.preferential)));
    out.push(...section("Shops", shops.slice(0, -1)));
  }

  // Bringing a price back.
  if (!o.home && quotedPart(l)) out.push(...section("When you have the shop's price", recordQuote(input, o, p, first, quotes)));
  else if (!o.home) {
    if (o.priced.length) out.push(...section("When you have the shop's price", [
      "Sprue can't take a print shop's quote back yet. Its own figure comes from rates.json and stays as it is.", "",
      `If the shop's price is far from ${usd(o.priced.reduce((t, x) => t + x.orderUsd, 0))}, tell Claude the shop, the price and the date. Claude adds a line to design.json's costNotes. The build plan shows cost notes under its total. Keep the quote outside this folder.`]));
    else out.push(...section("When you have the shop's price", [
      "Sprue takes a shop's quote back only for a CNC, sheet-metal or metal-printed part, so a plastic print's price comes back as a bought part:", "",
      "1. Keep this ORDER.md and the quote outside this folder.",
      `2. In bom.json, set ${l.id}'s \`process\` to "buy" and keep its \`file\`.`,
      `3. In catalog.json, add the quote under \`offers.${l.id}\`:`,
      "   ```",
      `   {"supplier": "<shop>", "sku": "<quote number>", "url": "<its page>",`,
      `    "priceBreaks": [{"qty": ${o.part.n}, "unitUsd": <price a piece in USD>}],`,
      `    "stock": "unknown", "leadDays": <days>, "source": "snapshot", "capturedAt": "<date>",`,
      `    "note": "quote for ${src} sha256 ${sha256(bytes).slice(0, 12)}"}`,
      "   ```",
      "   Then add the shop under `shipping`.",
      `4. Run \`sprue all ${slug}\`.`, "",
      `The line is then a bought part, so this folder goes.${metal ? " The made-metal warning no longer shows for it." : ""} A quote of an earlier file is not this part's price.`]));
  }
  out.push(STOP, "");
  return out.join("\n");
}

/** How a person records a shop's quote for a CNC, sheet-metal or metal-printed part in catalog.json, which is the one
 * way Sprue prices one (adapters/fab.ts): the counts to ask for, and an offer to fill in, with the part's STL, its
 * sha256 and bom.json's spec, which hold the price to the part as it is now. */
function recordQuote(input: HandoffInput, o: Order, p: Part, first: string | undefined, quotes: QuoteLine[]): string[] {
  const l = p.line, slug = input.slug, fx = input.fx, stl = `fab/${o.stem}.stl`, stlPath = join(input.dir, stl);
  const q = quotes[0];
  const counts = [...new Set(o.split ? [o.split.a, o.split.b, p.n] : [p.n])];
  const ask = o.split ? `${o.split.a} (order A), ${o.split.b} (order B) and ${p.n} (all in one order, which the quote compares the two orders with)` : `${p.n}`;
  // A pinned line is priced only from the pinned shop's quote (adapters/fab.ts pinnedTo), and with a sku only from
  // that quote.
  const pin = l.pin, pinned = pin ? `${md(pin.supplier)}${pin.sku ? ` ${md(pin.sku)}` : ""}` : "";
  const names = pin ? [pin.supplier] : shopsFor(p, first).listed.map(({ shop }) => shop.name);
  const shops = names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0] ?? "the shop";
  // Shops whose partner may ship from either side of the EU's border (Craftcloud): their quotes may say from where.
  const either = names.filter((n) => QUOTED[n]?.from === "either");
  // Shops with a shipping service that pays no €2 handling fee (landed.ts QUOTED feeFreeVia): their checkout's service.
  const freeVia = names.filter((n) => QUOTED[n]?.feeFreeVia);
  const pinText = !pin ? "" : pin.sku
    ? ` bom.json pins ${l.id} to ${pinned}, so only that quote prices it: a newer one needs the pin's \`sku\` changed to its number, and another shop's counts only once the pin is out of bom.json.`
    : ` bom.json pins ${l.id} to ${pinned}, so only its quotes price it: another shop's counts only once the pin is out of bom.json.`;
  // bom.json's spec as JSON on one line, with a backtick, < and > written as \u escapes, each / as \/ and the dot of
  // www. as \u002e, so no text from bom.json ends the code block or reads as a tag or a link: JSON reads it back as the
  // same spec.
  const spec = JSON.stringify(l.spec).replace(/[`<>/]|\bwww\./gi, (m) =>
    m === "/" ? "\\/" : m.length > 1 ? `${m.slice(0, 3)}\\u002e` : `\\u${m.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return [
    q ? `Sprue's price above is ${quotesText(quotes)}, as catalog.json records ${quotes.length > 1 ? "them" : "it"} under \`offers.${l.id}\`. A newer quote goes in its place the same way.${pinText || " Another shop's goes beside it, and the quote takes whichever makes the whole order cost less, each shop's shipping counted."}`
      : `Sprue prices this part only from a shop's quote for this file, which you read at the shop and record in catalog.json.${pinText} Claude does not upload the file or open a shop's quote page. Recording a quote orders nothing.`, "",
    "1. Keep this ORDER.md and the quote outside this folder: recording the price changes catalog.json, and Sprue then writes this folder again.",
    `2. Ask the shop for ${ask}, and write down its total for each, before shipping, as its page shows it. Sprue prices an order only from a total for at least as many as it buys, and never works out a price for a count the shop did not quote.`,
    `3. Tell Claude the shop, the quote's number and page, each total and its currency (read for an address in Italy, as a total with VAT may hold the VAT of the country it is for) and the country of the address you read them for, whether the totals hold VAT, the last day the quote holds (or that its page does not say), the lead time in days,${either.length ? ` for ${and(either)} the country the quote says the partner of each total ships from,` : ""} the shipping its checkout shows${o.split ? ` for order A's ${o.split.a} and for all ${p.n}` : ""} and the address it is for, whether it says that shipping holds VAT,${freeVia.length ? ` for ${and(freeVia)} the shipping service ${o.split ? "each" : "it"} names,` : ""} and the day you read it. Claude records it under \`offers.${l.id}\` in catalog.json${pin?.sku ? ` and sets ${l.id}'s pin \`sku\` in bom.json to its number. Or add it there yourself, and change that \`sku\` to the quote's number:` : ". Or add it there yourself, and leave bom.json as it is:"}`,
    "   ```",
    `   {"supplier": "<${shops}, spelt so>", "sku": "<the quote's number>", "url": "<its page>",`,
    `    "priceBreaks": [`,
    ...counts.map((n, i) => `      {"qty": ${n}, "shopTotal": <its total for ${n}>, "unitUsd": <that total x ${fx.usdPerEur} / ${n}>}${i < counts.length - 1 ? "," : ""}`),
    `    ],`,
    `    "stock": "unknown", "leadDays": <days>, "source": "snapshot", "capturedAt": "<date>",`,
    `    "shopQuote": {"part": "${stl}", "sha256": "${existsSync(stlPath) ? sha256(readFileSync(stlPath)) : "<sha256 of " + stl + ">"}",`,
    `      "spec": ${spec},`,
    `      "currency": "EUR", "usdPerEur": ${fx.usdPerEur}, "vat": "<excluded, included or not stated>",`,
    `      "expires": "<the last day the quote holds, YYYY-MM-DD, or not stated>"}}`,
    "   ```",
    "   - A shop that quotes in dollars: `\"currency\": \"USD\"`, no `usdPerEur`, and each `unitUsd` is its total divided by the count.",
    "   - Where you read the totals for an address in Italy, add `\"readFor\": \"Italy\"` to `shopQuote`: a total with VAT holds the VAT charged for the country it is read for, and a shop may choose its partner and shipping by the address. `sprue validate` takes only Italy: read for another country, read the quote again for Italy. Leave it out where you don't know: Sprue then takes a total with VAT as read for Italy, or, where a seller in another EU country may ship the parcel from that country, as read for Italy or for that country, and says so"
      + (either.length ? `; a total from ${and(either)} counts as not saying whether it holds VAT, with \`readFor\` or without, where Sprue lands its cart from either side of the border (\`shipsFrom\`, below)` : "") + ".",
    ...(either.length ? [`   - Where ${and(either)}'s quote says that every total above is from a partner in one country, add \`"shipsFrom": "<that country, in English>"\` to \`shopQuote\`${counts.length > 1 ? `; where its totals are from partners in different countries, give each count its own, \`"shipsFrom": {${counts.map((n) => `"${n}": "<its country>"`).join(", ")}}\`, leaving out a count whose partner it does not say; leave shipsFrom out where the quote says none` : "; leave it out where the quote does not say"}. Where every part of its cart is priced from a quote saying the country${counts.length > 1 ? ", for the count its order takes" : ""}, all in the EU or all outside it, Sprue lands the cart from that side (from partners in two countries outside it, as a parcel from each); otherwise, the figures count it from either side. A part riding in another shop's parcel (catalog.json \`shipsWith\`) counts toward that parcel's €150 line, where the parcel may come from outside the EU, by its own quote alone: where that says the country and whether its total holds VAT, the line takes its word; otherwise its price counts both ways, with VAT and without.`] : []),
    `   - ${fx.usdPerEur} is pipeline/fx.json's rate, the ECB's of ${fx.date}. \`sprue validate ${slug}\` checks each \`unitUsd\` against its total and gives the figure to write.`,
    `   - \`part\`, \`sha256\` and \`spec\` tie the price to this part as it is now. ${o.ext === "step" ? `${stl} is exported with the STEP you upload, and its sha256 changes only when the part's shape does. The STEP's changes on every export, as it holds the time.` : `${stl} is the file you upload, and its sha256 changes only when the part's shape does.`} If the part or its spec in bom.json changes, the quote no longer prices it.`,
    "   - Use `\"source\": \"estimate\"` for a price the shop calls a reference, or says can change after its review.",
    "   - `capturedAt` is the day you read the quote and `expires` the last day its page says it holds, both YYYY-MM-DD. Past that day Sprue still prices the part from it, and says the quote ran out.",
    `4. Add the shop's shipping under \`shipping\`, in dollars (its euros x ${fx.usdPerEur}, or 0 if its total holds shipping), and under \`shippingBasis\` what its checkout showed, for which address and on which day (${o.split ? `"€17.91 for ${p.n} and €12.00 for ${o.split.a} at the checkout to Milan, read 2026-11-16"` : `"€17.91 at the checkout to Milan, read 2026-11-16"`}). Add the shop to \`shippingRead\` when you read the figure at its checkout: without it, the quote and the page call the figure an estimate. Where the checkout says whether its shipping holds VAT, add the shop to \`shippingVat\` too, as \`"included"\` or \`"excluded"\`: without it, the figures into Italy count it as it is and with 22% VAT on it. Where its checkout showed euros, add the shop to \`shippingUsdPerEur\` with the rate you converted them at (${fx.usdPerEur}), so the figures into Italy take back the euros it showed: without it, they take its dollars back at the rate recorded with its quotes where those are all in euros at one rate, else at the ECB's.${freeVia.map((n) => ` Where ${n}'s checkout ships the order by ${QUOTED[n].feeFreeVia}${o.split ? ` (order A's and the whole order's both, as one entry counts for orders A and B)` : ""}, add the shop to \`shippingVia\` as \`"${QUOTED[n].feeFreeVia}"\`: JLCPCB's FAQ, which ${n}'s notice points to, names that line under its DDP option and says it pays no €2 handling fee, so the figures into Italy count the parcel as shipping DDP, with no fee; without it, or with another service there, they count the fee.`).join("")} Without a \`shipping\` figure the quote stops, as it would count no shipping for the shop.${o.split ? ` Order A ships on its own: put the shipping its checkout shows for order A's ${o.split.a} under \`shippingFirstArticle\` too, in dollars the same way.` : ""}`,
    `5. Run \`sprue all ${slug}\`, then \`sprue handoff ${slug}\`.`, "",
    `Keep ${l.id}'s \`process\` "${l.process}" in bom.json: set to "buy", the part would leave this hand-off and its checks.`,
  ];
}

// ---- in Italy, in euros (the numbers are landed.ts's) -------------------------------------------------------------

/** A basis or note from quotes.json as the end of a sentence: made safe, with one full stop. */
const sentence = (v: unknown) => `${md(v, true).replace(/[\s.]+$/, "")}.`;

/** The carts of the parts handed off to a shop, in euros, landed in Italy. */
function italyOf(input: HandoffInput): Landed[] {
  // A part the quote does not price as one order is not priced, whatever its orders A and B are priced at: it has no
  // cart, and rides in none.
  const made = handoffLines(input.dir, input.bom).filter((l) => !homePinned(l));
  const ids = new Set(made.filter((l) => (input.quotes?.lines ?? []).some((x) => x.lineId === l.id)).map((l) => l.id));
  // A seller another cart shows charging VAT at checkout through IOSS is taken to use it on every cart (sellerIoss).
  return sellerIoss(cartsOf(input.quotes, ids, new Set(made.map((l) => l.id))).map((c) => landed(c, input.fx)));
}

const eur = (n: number) => `€${n.toFixed(2)}`;
const span = ([a, b]: [number, number]) => (eur(a) === eur(b) ? eur(a) : `${eur(a)} to ${eur(b)}`);
const and = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const cartName = (x: Landed) => `${md(x.cart.shop)}${x.cart.order ? `, order ${md(x.cart.order)}` : ""}`;
/** The cart whose parcel a riding cart's parts go in, where the quote has one: the same order's, at the shop it rides with. */
const hostOf = (carts: Landed[], x: Landed) => carts.find((y) => y.cart.shop === x.cart.ridesWith && y.cart.order === x.cart.order);
/** A parcel Sprue lands from inside the EU only, which clears no customs. */
const fromEu = (x?: Landed) => x?.landing?.from === "eu";
const riderIds = (x: Landed) => [...new Set(x.cart.riders.map((r) => r.id))].filter((id) => !x.cart.ids.includes(id)).map((id) => md(id));
/** Every line in the parcel: the made parts, then what rides with them. */
const parcelIds = (x: Landed) => [...x.cart.ids.map((id) => md(id)), ...riderIds(x)];
/** How many items the duty and the fee count, said: of a cart in parcels (landed.ts parcels), at least one a parcel. */
const itemsText = (x: Landed) => {
  const [k, n] = x.items, riders = riderIds(x);
  if (x.parcels) return k === n ? `${plural(n, "item")}, one a parcel${riders.length ? ` and one for ${and(riders)}` : ""}`
    : `${k} to ${n} items (${k} if the parts from each country go on one line of its parcel's customs declaration${riders.length ? ` and ${and(riders)} on another` : ""}, ${n} if each has a line of its own)`;
  if (k === n) return `${plural(n, "item")}`;
  return `${k} to ${n} items (${k === 1 ? `1 if ${and(parcelIds(x))} go on one line of the customs declaration, with one tariff classification and description`
    : `${k} if the made parts go on one line of the customs declaration and what rides with them on another`}, ${n} if each has a line of its own)`;
};
/** Where the parcel comes from, said. */
const fromText = (x: Landed) => (x.landing?.partners ? `From ${partnersIn(x.cart.shop, x.landing.partners)} (catalog.json shopQuote.shipsFrom), outside the EU${x.parcels ? ", a parcel from each" : ""}`
  : (x.rule ?? x.landing)?.from === "outside" ? `From ${md(x.cart.shop)}, outside the EU` : "From a partner outside the EU");
/** A shop's partners as a sentence names them by their countries: "Craftcloud's partner in Germany", "Craftcloud's
 * partners in Germany and Poland". */
const partnersIn = (shop: string, partners: string[]) => `${md(shop)}'s partner${partners.length > 1 ? "s" : ""} in ${and(partners.map(place))}`;
/** A country as a sentence says it, in its running order (landed.ts uninverted), with "the" where it takes one
 * (landed.ts takesThe): "the Netherlands", "the Republic of Korea" (for "Korea, Republic of"). Text from catalog.json
 * is md()'d. */
const place = (country: string) => {
  const c = uninverted(country);
  return /^the\s/i.test(c) ? `the ${md(c.replace(/^the\s+/i, ""))}`
    : `${takesThe(c) ? "the " : ""}${md(c)}`;
};
/** Its shop's partner may make a part on either side of the EU's border (Craftcloud), whatever the cart lands by: what
 * its terms say of its price and shipping holds wherever the parcel ships from. */
const anySide = (x: Landed) => QUOTED[x.cart.shop]?.from === "either";
/** Why Sprue counts a cart it lands from either side of the border as not saying whether its prices hold VAT, after
 * "as": its quotes do not all say the country its partner ships from, or say countries on both sides of the border
 * (landed.ts sided). */
const eitherWhy = (x: Landed) => (!partnersOf(x.cart.lines ?? []) ? "the partner that makes the part may be on either side of the border"
  : "its quotes say partners on both sides of the border");
const DDP = "DDP (delivered duty paid: the shop collects the import charges at its checkout)";
/** The courier's fee for paying the duty and tax, as JLCPCB's FAQ gives it for Italy. */
const COURIER_FEES = "DHL €5 where the duty and tax come to under €5 (else 2.5%, at least €16), UPS €8.85 on a parcel worth under €22 (else 3%, at least €18.45), FedEx 2.5%, at least €15";
/** A line of the cart is priced at Sprue's rate, not from a shop's quote, and the rate holds a US tax its euros leave
 * out (ITALY's usTax). */
const usTaxOff = (x: Landed) => !!ITALY[x.cart.shop]?.usTax && (x.cart.lines ?? [{ id: "", usd: x.cart.partsUsd }]).some((y) => !y.quoted);
/** The ORDER.md's sources for the euro figures of `carts`: the rate's page, then the rules' (the EU's charges on a
 * parcel from outside it only where a cart may come from there). */
const italySources = (fx: Fx, carts: Landed[], all: Landed[]) => sourcesText([
  // A cart riding in another's parcel takes that parcel's charges: none from inside the EU, which clears no customs.
  ...(carts.some((x) => !fromEu(x.cart.ridesWith ? hostOf(all, x) : x)) ? ["EU_VAT", "IT_VAT", "EU_DUTY", "A2M", "REVENUE_HOW", "REVENUE_PR", "EU_UHF_GUIDE"] : ["IT_VAT"]),
  ...carts.flatMap((x) => [...(x.cart.ridesWith && fromEu(hostOf(all, x)) ? ["EU_UNION"] : []), ...(x.landing ? quotedSources(x)
    : !x.rule ? (x.cart.shop === "JLC3DP" && usTaxOff(x) ? ["JLC_USTAX"] : [])
    : x.cart.shop === "Craftcloud" ? ["S3", ...(x.outside ? ["EU_VAT_DUTY"] : [])] : x.cart.shop === "JLC3DP" ? ["JLC_USTAX", "S11", "JLC_EU_FAQ", ...(x.outside ? ["EU_VAT_DUTY"] : []), ...(x.near ? ["JLC_VAT"] : [])] : [])])],
  [`${fx.url} (read ${fx.read})`]);
/** The pages behind the €3 waived for goods under the EU's preferential arrangements (landed.ts PREFERENTIAL). */
const PREF_SOURCES = ["EU_382", "EU_PREF_REG", "EU_UHF_PREF", "EU_PREF_LIST", "A2M_AGREEMENTS"];
/** A cart whose low figure from outside the EU is the reading without IOSS (landed.ts preferential), as it comes lower:
 * VAT on import on every price and on the shipping, so a price or shipping that does not say is counted without it. */
const prefLowOf = (x: Landed) => !!x.outside && x.preferential?.low !== undefined && x.preferential.low < x.preferential.ioss!;
/** Whether parcel `p` of `x` is from a partner in a country with a preferential arrangement with the EU (landed.ts
 * preferential). */
const prefParcel = (x: Landed, p: Parcel) => !!x.preferential?.countries.some((c) => sameCountry(c, p.country));
/** Such countries as the EU's arrangements with them name them, each once and as PREFERENTIAL spells them ("UK" as "the
 * United Kingdom", "Korea, Republic of" as "South Korea"). */
const prefPlaces = (countries: string[]) => [...new Set(countries.map((c) => preferentialCountry(c) ?? c))].map(place);
/** Countries, each once, as first named. */
const onceEach = (countries: string[]) => countries.filter((c, i) => countries.findIndex((d) => sameCountry(c, d)) === i);
/** A cart, by its shop and order. */
const cartOf = (x: Landed) => `${md(x.cart.shop)}'s${x.cart.order ? ` order ${md(x.cart.order)}` : ""} cart`;
/** What another cart shows of a cart's seller charging VAT at checkout through IOSS (landed.ts sellerIoss), as a
 * clause ending on `where`: "a price in Craftcloud's order B cart holds VAT, charged at checkout by the same seller and
 * so through IOSS, which Sprue takes it to use on this cart's parcel too". */
const sellerText = (x: Landed, where: string) => {
  const names = (x.iossBy ?? []).map((e) => (e.what === "price" ? `a price in ${cartOf(e.x)}` : e.what === "shipping" ? `the shipping of ${cartOf(e.x)}` : `a ${md(x.cart.shop)} line riding in ${cartOf(e.x)}`));
  return !names.length ? "" : `${and(names)} ${names.length > 1 ? "hold" : "holds"} VAT, charged at checkout by the same seller and so through IOSS, which Sprue takes it to use on ${where} too`;
};
/** A rider whose shop's IOSS collects its VAT at checkout whatever its price says (landed.ts QUOTED ioss, JLC3DP's). */
const shopIoss = (r: Rider) => iossRider(r) && !!riderRule(r)?.ioss;
/** The sources of a cart priced from a shop's quote, landed by its shop's rule: from inside the EU, no customs and the
 * seller's VAT; from outside, the shop's page on the EU's charges; the VAT on shipping, and on the duty at the high. */
const quotedSources = (x: Landed): string[] => {
  const q = x.landing!, out = x.cart.shop === "JLCCNC" ? ["S12", ...(x.outside && q.ddp ? ["JLC_EU_FAQ"] : [])] : x.cart.shop === "JLC3DP" ? ["S11", "JLC_EU_FAQ"] : [];
  // A seller in another EU country whose own rate the parcel may carry; or a partner that ships from a third one, whose
  // parcel takes Italy's rate, as the €10,000 rule is for a seller's parcels from its own country.
  const abroad = !!ownRate(q), elsewhere = !abroad && q.from === "eu" && !!q.partners?.some((p) => !sameCountry(p, "Italy"));
  // Craftcloud's terms are behind its seller and its shipping (8.1.2), wherever the cart's parcel ships from.
  return [...(anySide(x) ? ["S3"] : []), ...(x.eu ? ["EU_UNION", ...(abroad ? ["EU_PLACE", "EU_OSS", "EU_RATES", "EU_B2B"] : elsewhere ? ["EU_PLACE", "EU_OSS"] : [])] : []),
    ...(x.eu || x.outside ? ["EU_TAXABLE"] : []), ...(q.from !== "eu" ? out : []), ...(x.outside ? ["EU_VAT_DUTY"] : []), ...(usTaxOff(x) ? ["JLC_USTAX"] : []),
    // The €3 waived under a preferential arrangement, said of the low figure from outside or of a parcel up to €150 in a
    // cart with one over it (overDuty).
    ...(x.preferential && (x.outside || x.parcels?.some((p) => p.small && prefParcel(x, p))) ? PREF_SOURCES : [])];
};

/** How many lines of the carts are priced from a shop's quote: all (none is at Sprue's rate for request.json's
 * region), some, or none. */
const quotedIn = (carts: Landed[]): "all" | "some" | "none" => {
  const ys = carts.flatMap((c) => c.cart.lines ?? [{ id: "", usd: c.cart.partsUsd }]);
  return ys.length && ys.every((y) => y.quoted) ? "all" : ys.some((y) => y.quoted) ? "some" : "none";
};

/** The rate the euro figures use, how old it is, and what the prices are: Sprue's for request.json's region, a shop's
 * quote (the shop's own price), or some of each. */
function rateText(input: HandoffInput, quoted: "all" | "some" | "none" = "none"): string {
  const fx = input.fx, age = fxAge(fx, input.written);
  return `At the ECB's reference rate of ${fx.date}, 1 EUR = ${fx.usdPerEur} USD (Sprue's pipeline/fx.json, read ${fx.read}). The ECB publishes it for information only: the shop and your card convert at their own rates.`
    + (age > FX_OLD_DAYS ? ` The rate is ${age} days older than this folder, so the euro figures may be off: update pipeline/fx.json from the ECB's page and run \`sprue handoff\` again.`
      : ` If you order more than a month after ${fx.date}, update pipeline/fx.json from the ECB's page and run \`sprue handoff\` again.`)
    + (quoted === "all" ? " A shop's quote is the shop's own price, for the file and the count you asked it for, and its checkout says what an order to Italy adds."
      : quoted === "some" ? ` A line at Sprue's rate is its price for request.json's region (${md(input.region)}); a shop's quote is the shop's own price, for the file and the count you asked it for, and its checkout says what an order to Italy adds.`
      : ` These are Sprue's prices, for request.json's region (${md(input.region)}), landed in Italy: a shop may price an order to Italy differently.`)
    + " Each line is converted to the cent on its own, and a figure of several lines (a cart's, or a part's bought in orders A and B) is their sum, so it can be off its dollars converted at once by up to half a cent a line.";
}

/** What Sprue's price holds of VAT, under Sprue's price: by each shop's rule, and where the euro figures are. */
function vatText(input: HandoffInput, q: QuoteLine[], italy: Landed[]): string {
  // A shop's quote is the shop's own price, not one for request.json's region.
  const out = [q.length && q.every((x) => x.shopQuote) ? `Prices are in USD, from ${new Set(q.map((x) => x.supplier)).size > 1 ? "the shops' quotes" : "the shop's quote"}.` : `Prices are in USD, for request.json's region (${md(input.region)}).`];
  for (const shop of new Set(q.map((x) => x.supplier))) {
    const r = ITALY[shop], sq = q.find((x) => x.supplier === shop && x.shopQuote)?.shopQuote;
    // Each of the shop's quotes (orders A and B may be two) by its number, where they say two things of VAT.
    const vats = [...new Map(q.filter((x) => x.supplier === shop && x.shopQuote).map((x) => [x.sku, x.shopQuote!.vat] as const))];
    const each = ([sku, v]: readonly [string, VatHeld]) => (v === "not stated" ? `${md(sku)} does not say whether its totals hold VAT` : `${md(sku)} gives its totals with VAT ${v}`);
    if (sq && new Set(vats.map(([, v]) => v)).size > 1) out.push(`${md(shop)}'s quotes, as recorded in catalog.json: ${and(vats.map(each))}.`);
    else if (sq) out.push(sq.vat === "not stated" ? `${md(shop)}'s quote, as recorded in catalog.json, does not say whether its totals hold VAT.`
      : `${md(shop)}'s quote, as recorded in catalog.json, gives its totals with VAT ${sq.vat}.`);
    else out.push(r?.allIn ? `Sprue did not confirm whether its ${md(shop)} rate holds VAT and shipping, as ${md(shop)}'s own price does.`
      : r ? `Its ${md(shop)} rate leaves out VAT.` : `Sprue did not confirm whether its ${md(shop)} price holds VAT.`);
  }
  out.push("None holds import duty or the EU's handling fee. What you pay the shop is its checkout price, not Sprue's figure, and from outside the EU import charges can come after it.");
  // A cart's figure is one where its low and high meet, and a low and a high one where they differ.
  const ranged = italy.filter((x) => x.eu || x.outside).map((x) => [x.eu, x.outside].some((f) => f && eur(f[0]) !== eur(f[1])));
  const figures = ranged.every(Boolean) ? "a low and a high figure" : ranged.some(Boolean) ? "a figure for each cart, a low and a high one where they differ" : "a figure";
  if (italy.some((x) => x.outside || (x.eu && x.rule))) out.push(`"In Italy, in euros", below, gives ${figures}, ${figures === "a figure" ? "without" : "neither with"} the courier's own fee.`);
  else if (italy.some((x) => x.eu)) out.push(`"In Italy, in euros", below, gives ${figures}, with VAT and no customs.`);
  else if (italy.length) out.push("\"In Italy, in euros\", below, gives Sprue's figure in euros and says why it gives no landed one.");
  return out.join(" ");
}

/** An ORDER.md's "In Italy, in euros": this part's own figure, then each cart it is in, then the sources. */
function italyText(input: HandoffInput, o: Order, carts: Landed[]): string[] {
  // With the quote split, the carts are orders A and B, so the part's own figure is the sum of its lines there, each
  // to the cent, as its carts' are.
  // The quote rounds each order to the cent, so A and B together can be a cent off its one-order figure: say both.
  // A part only order A buys (a batch line with no spares) is still on its own: it is not split.
  const fx = input.fx, phased = o.phases.some((p) => p.lines.length), split = o.phases.filter((p) => p.lines.length).length > 1;
  const lines = phased ? o.phases.flatMap((p) => p.lines) : o.priced;
  // Each line's dollars as usd() shows them, added up, as the euros are: a "€Y ($X)" pair converts, line by line.
  // A print service's rate may hold a tax Italy does not pay (ITALY's usTax); a shop's quote holds none of Sprue's.
  const tax = (x: QuoteLine) => (x.shopQuote ? undefined : ITALY[x.supplier]?.usTax);
  const ownUsd = cents(lines.reduce((t, x) => t + untaxed(x.orderUsd), 0)), taxed = lines.some((x) => tax(x));
  const wholeUsd = cents(o.priced.reduce((t, x) => t + untaxed(x.orderUsd), 0));
  // A shop's quote in euros is its own euro total, not its dollars converted back at another rate. Orders A and B can
  // be at two shops, or two quotes at two rates: say which part of the figure is which.
  const inEur = lines.filter((x) => x.shopQuote?.currency === "EUR" && typeof x.shopQuote.total === "number");
  const rates = [...new Set(inEur.map((x) => x.shopQuote!.usdPerEur))];
  const eurShops = new Set(inEur.map((x) => x.supplier)).size, eurQuotes = quotesOf(inEur).length;
  const rateWords = `at the rate${rates.length > 1 ? "s" : ""} recorded with ${eurShops > 1 ? "their" : "its"} quote${eurQuotes > 1 ? "s" : ""} (${and(rates.map(String))} USD a euro), not at the ECB's rate above`;
  const own = cents(lines.reduce((t, x) => t + (x.shopQuote?.currency === "EUR" && typeof x.shopQuote.total === "number" ? x.shopQuote.total : toEur(x.orderUsd, fx, tax(x))), 0));
  const lessTax = cents(lines.reduce((t, x) => t + untaxed(x.orderUsd, tax(x)), 0));
  const once = split && ownUsd !== wholeUsd ? `; as one order the quote gives ${usd(wholeUsd)}` : "";
  const inEurShops = and([...new Set(inEur.map((x) => md(x.supplier)))]);
  const inEuros = !inEur.length ? ""
    : inEur.length === lines.length ? ` ${inEurShops} quoted it in euros, so ${eur(own)} is ${eurShops > 1 ? "their" : "its"} own total, and the dollars are that total ${rateWords}.`
    : ` Of it, ${eur(cents(inEur.reduce((t, x) => t + (x.shopQuote!.total as number), 0)))} is ${inEurShops}'s own total in euros, its dollars ${rateWords}; the rest is its dollars at the ECB's rate.`;
  const out = [rateText(input, quotedIn(carts)), "",
    `${split ? "This part, orders A and B together" : "This part on its own"}: ${eur(own)} (${taxed ? `${usd(lessTax)} without the US advance tax; Sprue's figure is ${usd(ownUsd)}` : usd(ownUsd)}${once}).${inEuros} ${carts.length > 1 ? "Each cart below says" : "Its cart, below, says"} what Sprue can price of the shipping, VAT and import charges into Italy, and what it can't.`, ""];
  for (const x of carts) out.push(...cartText(input, x), "");
  const sources = italySources(fx, carts, italyOf(input));
  out.push(carts.length > 1 ? sources.replace(/^Sources: /, "Sources for every cart above: ") : sources);
  return out;
}

/** How the figures take a landed cart's shipping, after "count it as the shipping to Italy": with VAT or without as
 * catalog.json's shippingVat says, or both ways where it does not say or Sprue counts the shop's word as not saying,
 * but with VAT in both where the low figure is read without IOSS (prefLowOf). */
const shipVatText = (x: Landed) => x.shipHeld === "included" ? ", and as holding VAT, as catalog.json's shippingVat says."
  : x.shipHeld === "excluded" ? ", and as leaving VAT out, as catalog.json's shippingVat says, so the figures add VAT to it."
  : x.cart.shipVat ? `: the low figure as it is, the high one with 22% VAT on it. catalog.json's shippingVat says it ${x.cart.shipVat === "included" ? "holds VAT" : "leaves VAT out"}, but Sprue counts ${md(x.cart.shop)}'s word on VAT as not saying, as ${eitherWhy(x)}.`
  : prefLowOf(x) ? `: with 22% VAT on it in both figures, as Sprue does not know whether it holds VAT and the low one reads the ${x.parcels ? "parcels'" : "parcel's"} VAT as collected on import, not at checkout through IOSS (below).`
  : ": the low figure as it is, the high one with 22% VAT on it, as Sprue does not know whether it holds VAT.";

/** One cart's euro figures. */
function cartText(input: HandoffInput, x: Landed): string[] {
  const c = x.cart, r = x.rule, shop = md(c.shop), out = [`**The ${cartName(x)} cart: ${and(c.ids.map((id) => md(id)))}**`, ""];
  // The parts' dollars as usd() shows each line, added up, as the euros are.
  const partsUsd = cents((c.lines ?? [{ id: "", usd: c.partsUsd }]).reduce((t, y) => t + untaxed(y.usd), 0));
  const noShip = x.ship === undefined, figures = !!(x.eu || x.outside), after = noShip && !r?.allIn ? ", before shipping" : "";
  // A cart priced from a shop's quote that Sprue lands: its own parcel, from a shop it has a rule for.
  const landsQuoted = !!x.landing && !c.ridesWith;
  // The rate its dollars are taken back into euros at: the one catalog.json records for the shop's shipping, else its
  // quotes' where they are all in euros at one rate; where some are in euros but not all at one rate, with none recorded
  // (or one for a figure not read at the checkout, which the quote does not carry), the ECB's, which may not be the one
  // the figure was converted at. A cart of quotes in dollars says nothing of a rate, as its shipping is likely dollars.
  const eurRates = new Set((c.lines ?? []).filter((y) => y.quoted && y.usdPerEur !== undefined).map((y) => y.usdPerEur)).size;
  const shipRateText = x.shipRate && c.shipUsdPerEur ? `, at the rate catalog.json's shippingUsdPerEur records for it, ${x.shipRate} USD a euro`
    : x.shipRate ? `, at the rate recorded with its quote, ${x.shipRate} USD a euro`
    : eurRates ? `, at the ECB's rate above, as ${eurRates > 1 ? "its quotes in euros are at different rates" : "its quotes are in euros and in dollars"} and its shipping takes no rate from catalog.json's shippingUsdPerEur, which counts only for a shop in shippingRead` : "";
  // A cart riding in one that is a parcel from each country is in one of them, which Sprue can't say.
  const host = c.ridesWith ? hostOf(italyOf(input), x) : undefined, hostParcel = host?.parcels ? `one of the ${md(c.ridesWith!)} order's parcels` : `the ${md(c.ridesWith ?? "")} order's parcel`;
  const shipping = !noShip && x.quoted ? `The shipping catalog.json records for ${shop} is ${eur(x.ship!)} (${usd(c.shipUsd!)}${shipRateText}). Where it comes from: ${sentence(c.shipBasis)}`
      + (!landsQuoted ? " Sprue does not know where it ships to."
        : x.ship! > 0 && (x.eu || x.outside) ? ` The figures below count it as the shipping to Italy, which it is if it was read at the checkout for an address in Italy${shipVatText(x)}` : "")
    : !noShip ? `The quote's shipping for it is ${eur(x.ship!)} (${usd(c.shipUsd!)}), for request.json's region (${md(input.region)}), not a price to Italy. Where it comes from: ${sentence(c.shipBasis)}`
    : c.ridesWith ? `The quote counts no shipping for ${shop}: it rides in ${hostParcel} (catalog.json shipsWith, an estimate), so order it in the same checkout as the ${md(c.ridesWith)} order. Ordered on its own, ${r?.allIn ? `${shop}'s own price holds regular shipping` : `${shop} gives its shipping at checkout${x.landing && anySide(x) ? ", and may add none, as its terms put regular shipping in its price (8.1.2)" : ""}`}.`
    : r?.allIn ? `The quote counts no shipping for ${shop}, whose own price holds regular shipping${figures ? ": the high figures below are before any shipping" : ""}.`
    : `The quote counts no shipping for ${shop}${figures ? ", so the figures below are before shipping" : ""}: ${shop} gives it at checkout${x.landing && anySide(x) ? ", and may add none, as its terms put regular shipping in its price (8.1.2)" : ""}.`;
  // Riders count toward the €150 and the items of a cart Sprue lands from outside the EU (a parcel from inside it has
  // neither), never toward its figures; another's checkout charges them with its own.
  const landsHere = !c.ridesWith && (x.quoted ? landsQuoted : !!r);
  // A parcel not split says its riders by the lines it names: "It counts" for one.
  const one = riderIds(x).length === 1;
  const ridersText = c.riders.length ? [`${x.parcels ? "One of the parcels" : "The parcel"} also holds ${and(riderIds(x))}, bought from ${and([...new Set(c.riders.map((y) => md(y.supplier)))])} in the same checkout (catalog.json shipsWith), worth ${eur(x.riders)}${x.parcels ? ", and Sprue can't say which" : ""}. ${x.parcels ? `${c.riders.length > 1 ? "They count" : "It counts"} toward each parcel's €150 and the items below${x.eu || x.outside ? `, but ${c.riders.length > 1 ? "their" : "its"} own price and VAT are not in these figures` : ""}.` : !landsHere ? `${one ? "It is" : "They are"} in the parcel's value and its items too, for its charges into Italy.` : x.landing?.from === "eu" ? `${one ? "Its" : "Their"} own price and VAT are not in the figures below.` : x.eu || x.outside ? `${one ? "It counts" : "They count"} toward the €150 and the items below, but ${one ? "its" : "their"} own price and VAT are not in these figures.` : `${one ? "It counts" : "They count"} toward the €150${x.feeFree ? "" : " and the items"} below.`}`, ""] : [];
  // Its parts are in another's parcel: that parcel's landing is theirs.
  const inParcel = !c.ridesWith ? "" : fromEu(host)
    ? `Its parts go in the ${md(c.ridesWith)} order's parcel, not one of their own. That parcel ships from inside the EU and clears no customs, so they add no import charges.`
    : host?.parcels ? `Its parts go in ${hostParcel}, not one of their own, so its import charges are that parcel's: as Sprue can't say which, the ${md(c.ridesWith)} cart counts them toward each parcel's €150 and the items.`
    : `Its parts go in the ${md(c.ridesWith)} order's parcel, not one of their own, so its import charges are that parcel's: the ${md(c.ridesWith)} cart, where Sprue lands one, counts them toward the €150${host?.feeFree && !host.outside ? "" : " and the items"}.`;
  if (x.quoted) {
    out.push(`Sprue's figure for the parts: ${eur(x.parts)}${quotedLines(input, x)}. ${shipping}`, "", ...ridersText);
    if (inParcel || !x.landing) {
      out.push(inParcel || `Sprue has no rule for the charges into Italy from ${shop}, as it does not know where ${shop} ships from, so it gives no landed figure: ${shop}'s checkout says what an order to Italy adds in VAT and import charges${noShip ? ", and its shipping" : ""}.`);
      return out;
    }
    out.push(...quotedText(x, after));
    return out;
  }
  if (!r) {
    out.push(`Sprue's figure for the parts: ${eur(x.parts)} (${usd(partsUsd)}). ${shipping}`, "", ...ridersText,
      inParcel || `Sprue has no rule for the charges into Italy from ${shop}, so it gives no landed figure.`);
    return out;
  }
  out.push(r.usTax ? `Sprue's figure for the parts is ${usd(c.partsUsd)}. It holds the ${Math.round((r.usTax - 1) * 100)}% US advance tax ${shop} collects on orders to the US only: without it, ${usd(cents((c.lines ?? [{ id: "", usd: c.partsUsd }]).reduce((t, y) => t + untaxed(y.usd, r.usTax), 0)))}, or ${eur(x.parts)}. ${shipping}`
    : `Sprue's figure for the parts: ${eur(x.parts)} (${usd(partsUsd)}). ${shipping}`, "", ...ridersText);
  if (inParcel) {
    out.push(inParcel);
    return out;
  }
  const worth = worthText(x);
  if (x.eu) out.push(r.allIn
    ? `From a partner in the EU: ${span(x.eu)}. ${shop}'s own price holds regular shipping and VAT where it applies (${r.allIn}), and a parcel from inside the EU clears no customs, so its checkout price is the whole price. Sprue did not confirm whether its rate holds them: ${eur(x.eu[0])} is the parts as Sprue prices them, as if its rate holds both, and ${eur(x.eu[1])} adds ${noShip ? "22% VAT, before any shipping" : "the quote's shipping and 22% VAT"}.`
    : `From a partner in the EU: ${eur(x.eu[0])}${after}, with 22% VAT and no customs.`, "");
  const [k, n] = x.items, declare = declareText(x), read = `${riderSaid(x)}${vatRead(vatLines(x, true))}`;
  if (x.outside) out.push(r.allIn
    ? `${fromText(x)}: ${span(x.outside)}, and the courier's own fee if it collects VAT or duty on delivery. T${worth.slice(1)}, so the EU's €3 duty and €2 handling fee come on top, ${declare}.${read} The low figure, ${eur(x.outside[0])}, is the parts as Sprue prices them, as if its rate holds VAT and shipping as ${shop}'s price does and the checkout collects that VAT, plus ${eur((3 + 2) * k)}: the duty and the fee for ${plural(k, "item")} without VAT, as when you pay them at clearance. The high one, ${eur(x.outside[1])}, adds ${noShip ? "" : "the quote's shipping, "}${n === 1 ? "the duty and the fee for its 1 item" : `a duty and a fee for each of ${n} items`}, and 22% VAT on the parts, ${noShip ? "" : "shipping, "}${n === 1 ? "duty and fee" : "duties and fees"}, as when the courier collects the VAT on delivery${noShip ? ", before any shipping" : ""}. See the import charges under Shops.`
    : `${fromText(x)}: ${span(x.outside)}${after}, and the courier's fee for paying the duty for you. T${worth.slice(1)}, so its IOSS (the EU's Import One-Stop Shop) adds 22% VAT at checkout, and the EU's €3 duty and €2 handling fee come on top, ${declare}.${read} The low figure counts the duty and the fee without VAT, as when you pay them at clearance; the high one with 22% VAT, €3.66 and €2.44, as when the seller charges them at checkout (DDP).${r.ddp ? ` ${JLC_DDP}` : ""} See the import charges under Shops.`);
  else out.push(overText(x, worth, declare, read));
  return out;
}

/** What the parcel is worth for the €150 line, and on which side of it, said. */
function worthText(x: Landed): string {
  const r = x.rule, riders = x.cart.riders;
  // What makes it a range: a price that does not say whether it holds VAT (from a shop on either side of the border,
  // every price but a rider's whose own quote says where its partner ships from), and a price with VAT from a seller in
  // another EU country, which may hold its own rate.
  const either = (y: Rider) => riderRule(y)?.from === "either", abroad = (y: Rider) => !!ownRate(riderRule(y));
  // In a cart in parcels, what rides with it counts in a parcel's higher reading only (landed.ts Parcel), so its own two
  // readings make no range: the one it counts at is said with it (each, below).
  const ranging = x.parcels ? [] : riders;
  const unsaid = (x.landing?.from !== "either" && (x.held ?? []).includes("not stated")) || ranging.some((y) => y.vat === "not stated" && !either(y));
  // Whose prices count both ways for that: the cart's own (from Craftcloud's quotes that do not land it on one side, or
  // at a print service's rate that may hold VAT, as its shop's price does), and each shop's riders, by name where its
  // others do not.
  const mine = x.cart.lines?.length ?? 1;
  const whose = [...(x.landing?.from === "either" ? [{ text: `every price from ${md(x.cart.shop)}`, many: false }] : []),
    ...(r?.allIn ? [{ text: `${md(x.cart.shop)}'s ${mine > 1 ? "prices" : "price"} at Sprue's rate`, many: mine > 1 }] : []),
    ...[...new Set(ranging.filter(either).map((y) => y.supplier))].map((s) => {
      const ids = [...new Set(ranging.filter((y) => y.supplier === s && either(y)).map((y) => md(y.id)))];
      return ranging.every((y) => y.supplier !== s || either(y)) ? { text: `every price from ${md(s)}`, many: false }
        : { text: `${md(s)}'s ${ids.length > 1 ? "prices" : "price"} for ${and(ids)}`, many: ids.length > 1 };
    })];
  const why = [
    ...(unsaid || whose.length ? [`${and([...(unsaid ? [`a ${x.parcels ? `${md(x.cart.shop)} ` : ""}price whose quote does not say whether it holds VAT`] : []), ...whose.map((w) => w.text)])} count${(unsaid ? 1 : 0) + whose.length > 1 || whose.some((w) => w.many) ? "" : "s"} first as holding ${unsaid && !whose.length ? "it" : "VAT"}, then as not`] : []),
    ...(ranging.some((y) => y.vat === "included" && abroad(y)) ? ["a price with VAT from a seller in another EU country, for a part that ships from there, counts first without Italy's 22%, then without that country's rate"] : []),
    ...(ranging.some((y) => y.vat === "included" && !QUOTED[y.supplier]) ? ["a price with VAT from a shop Sprue has no rule for counts first without Italy's 22%, then as it is, as its rate is not known"] : []),
  ];
  const noVat = x.quoted || riders.some((y) => y.vat === "included" || y.vat === "not stated");
  // Prices that count as they are, though Sprue does not know whether they hold VAT: a rider's price not from a quote
  // nor at a print service's rate.
  const knownOut = (s: string) => !!ITALY[s] && !ITALY[s].allIn;
  const unknownRiders = riders.filter((y) => y.vat === undefined && !either(y) && !knownOut(y.supplier));
  const asIs = [...new Set(unknownRiders.map((y) => y.supplier))].map((s) => [md(s), unknownRiders.filter((y) => y.supplier === s).length] as const);
  // Prices that may hold shipping, which then counts with the goods: Craftcloud's (its terms, 8.1.2), at its rate or
  // quoted, and a quote whose shop's shipping catalog.json records as 0, as its total holds it (step 4).
  const allIn = (s: string) => QUOTED[s]?.from === "either" || !!ITALY[s]?.allIn;
  const shipIn = [...(allIn(x.cart.shop) || (x.quoted && x.ship === 0) ? [[md(x.cart.shop), x.cart.lines?.length ?? 1] as const] : []),
    ...[...new Set(riders.filter((y) => allIn(y.supplier)).map((y) => y.supplier))].map((s) => [md(s), riders.filter((y) => y.supplier === s).length] as const)];
  const goods = shipIn.length
    ? `the goods, with any shipping ${and(shipIn.map(([s, n]) => `${s}'s ${n > 1 ? "prices" : "price"}`))} hold${shipIn.length > 1 || shipIn[0][1] > 1 ? "" : "s"}`
    : "the goods, without shipping", orVat = shipIn.length ? ", and without VAT" : " or VAT";
  // Prices that count without VAT though no reason above names them, said after those that count as they are: a cart's
  // own from a quote that lands it on one side and says it holds VAT or leaves it out, and a rider's with VAT from a quote
  // of a shop Sprue has a rule for, Italy's 22% off (not a seller's own rate in another EU country).
  const netOther = (x.quoted && x.landing?.from !== "either" && (x.held ?? []).some((h) => h !== "not stated"))
    || riders.some((y) => y.vat === "included" && !either(y) && !abroad(y) && !!QUOTED[y.supplier]);
  const priced = asIs.reduce((t, [, n]) => t + n, 0), asIsText = `${and(asIs.map(([s, n]) => `${s}'s ${n > 1 ? "prices" : "price"}`))} count${priced > 1 ? "" : "s"} as ${priced > 1 ? "they are" : "it is"}, as Sprue does not know whether ${priced > 1 ? "they hold" : "it holds"} VAT`;
  // A cart in parcels (landed.ts parcels): each parcel's worth, by its country, each counting what rides with the cart.
  const ps = x.parcels, ranged = ps ? ps.some((p) => p.valueLow !== undefined) : x.valueLow !== undefined;
  const amount = ps ? and(ps.map((p) => `${p.valueLow !== undefined ? `${eur(p.valueLow)} to ` : ""}${eur(p.value)} from ${place(p.country)}`))
    : x.valueLow !== undefined ? `${eur(x.valueLow)} to ${eur(x.value)}` : eur(x.value);
  // What rides with a cart in parcels counts in a parcel's higher reading only (landed.ts Parcel), so it is a range,
  // each rider at the higher of its own readings where it has two (riderRead).
  const rids = riderIds(x), many = rids.length > 1;
  // Each said without a comma, as they are listed.
  const highOf = (y: Rider) => either(y) || y.vat === "not stated" ? "unsaid" : y.vat === "included" && !QUOTED[y.supplier] ? "unknown" : y.vat === "included" && abroad(y) ? "abroad" : "";
  const highWords = (h: string, many: boolean) => h === "unsaid" ? "as not holding VAT" : h === "unknown" ? `with ${many ? "their" : "its"} VAT left in as Sprue does not know ${many ? "their rates" : "its rate"}`
    : `${many ? "each " : ""}without its seller's own rate`;
  const highs = [...new Set(riders.map(highOf).filter((h) => h))].map((h) => [h, [...new Set(riders.filter((y) => highOf(y) === h).map((y) => md(y.id)))]] as [string, string[]]);
  const highText = highs.length ? `, counting ${and(highs.map(([h, ids]) => `${and(ids)}'s ${ids.length > 1 ? "prices" : "price"} ${highWords(h, ids.length > 1)}`))}` : "";
  const each = !ps || !riders.length ? "" : ranged ? `each parcel is first without ${and(rids)}, then with ${many ? "them" : "it"}${highText}, as ${many ? "they ride" : "it rides"} in one of the parcels and Sprue can't say which`
    : `each counts ${and(rids)}, as ${many ? "they ride" : "it rides"} in one of them and Sprue can't say which`;
  const value = ranged
    ? `${amount} (${goods}${asIs.length ? "" : orVat}: ${[...why, ...(each ? [each] : []), ...(asIs.length ? [`${asIsText}${netOther ? ", and every other price without VAT" : ""}`] : [])].join("; ")})`
    : `${amount} (${goods}${!noVat ? "" : !asIs.length ? orVat : `: ${asIsText}, and every other price without VAT`}${each ? `; ${each}` : ""})`;
  // Which side of €150 it is on, and whether it is near enough to fall on either: a cart in parcels, each parcel's,
  // said once where they agree.
  const nearText = ` (within €${NEAR_EUR} of it: customs converts at its own rate${r?.from === "outside" && !r.allIn ? ", and JLCPCB's VAT page says JLC collects VAT at checkout on orders up to $170" : ""}, so it may fall on either side)`;
  const sideOf = (low: number, high: number, near: boolean) => {
    const across = low <= LOW_VALUE_EUR && high > LOW_VALUE_EUR;
    return `${across ? "up to €150 at the first and over it at the second" : high <= LOW_VALUE_EUR ? "up to €150" : "over €150"}${near && !across ? nearText : ""}`;
  };
  if (!ps) return `the parcel is worth ${value}, ${sideOf(x.valueLow ?? x.value, x.value, x.near)}`;
  const sides = ps.map((p) => sideOf(p.valueLow ?? p.value, p.value, p.near));
  return `the parcels are worth ${value}, ${sides.every((t) => t === sides[0]) ? `each ${sides[0]}` : and(ps.map((p, i) => `the one from ${place(p.country)} ${sides[i]}`))}`;
}
/** For how many items the duty and the fee are counted, said. */
const declareText = (x: Landed) => `for ${itemsText(x)}: you have no say in how the seller declares the parcel${x.parcels ? "s" : ""}`;
/** JLC on its DDP and the courier's fee, and JLCPCB's figures for Italy's couriers. */
const JLC_COURIER = `JLC says the courier's fee is charged with ${DDP} or without: at its checkout with DDP, by the courier on delivery without. JLCPCB's FAQ gives Italy's as ${COURIER_FEES}.`;
/** What JLCPCB's FAQ says of its EuroPacket line (A14), after a sentence citing that FAQ. */
const EURO_PACKET = "The same FAQ names its EuroPacket line under its DDP option and says it incurs no €2 handling fee";
/** JLC_COURIER, and the €2 handling fee on a cart at JLC3DP's rate: both figures count it, as Sprue reads the service a
 * parcel goes by only for a cart priced from a shop's quote. */
const JLC_DDP = `${JLC_COURIER} ${EURO_PACKET}; Sprue counts that only for a cart priced from a JLC3DP quote whose shipping catalog.json's shippingVia says goes by it, so both figures count the fee.`;
/** JLC_COURIER, and the €2 handling fee on a cart priced from a JLC shop's quote: none, and the parcel counted as
 * shipping DDP, where catalog.json's shippingVia says it goes by the line the FAQ its shop's notice points to says
 * incurs none (landed.ts feeFree); both figures count it where the quote's shipping line names another service or
 * none, and from a shop whose own page names no such line (JLCCNC). */
const jlcFee = (x: Landed) => {
  const shop = md(x.cart.shop), free = x.landing?.feeFreeVia, via = x.cart.shipVia;
  return `${JLC_COURIER} ${EURO_PACKET}${x.feeFree ? `, and catalog.json's shippingVia says ${shop} ships this order by it, so Sprue counts the parcel as shipping DDP, and ${x.outside && eur(x.outside[0]) === eur(x.outside[1]) ? "the figure does not count" : "neither figure counts"} the fee.`
    : free ? `, but ${via ? `catalog.json's shippingVia says ${shop} ships this order by ${md(via)}` : `Sprue has no word that ${shop} ships this order by it (catalog.json shippingVia, for a shipping figure read at the shop's checkout, in shippingRead)`}, so both figures count the fee.`
    : `, but ${shop}'s own page names no such line, so both figures count the fee.`}`;
};
/** How Sprue reads a price whose quote says it holds VAT: as Italy's VAT (or the seller's own), which it is if the quote
 * was read for an address in Italy; a total with VAT may hold the VAT of the country it is for. */
const VAT_READ = "Sprue takes a price with VAT to be one read for an address in Italy: read for another country, it may hold that country's rate instead.";
/** The prices with VAT that a sentence on how Sprue reads them speaks of: the cart's own lines whose quote says they
 * hold VAT (not a shop's on either side of the border, whose every price counts as not saying), and with `riders`, each
 * rider whose quote says so that Sprue reads so toward €150: not one from a shop on either side, but where its own quote
 * says where its partner ships from (riderRule). */
const vatLines = (x: Landed, riders: boolean): (CartLine | Rider)[] => [
  ...(x.landing && x.landing.from !== "either" ? (x.cart.lines ?? []).filter((y) => y.quoted && y.vat === "included") : []),
  ...(riders ? x.cart.riders.filter((y) => y.vat === "included" && !!riderRule(y) && riderRule(y)!.from !== "either") : []),
];
/** How Sprue reads the prices with VAT `ys`, said with a space before: as holding the VAT charged for Italy where their
 * quotes were read for an address there (catalog.json shopQuote.readFor), and as read for one where they record none
 * (VAT_READ). From a seller in another EU country whose own rate the parcel may carry (`own`, the cart's own lines in
 * a figure from inside the EU), one that records none is read for an address in Italy or in the seller's country, as
 * the high figure puts Italy's 22% in place of that country's rate. */
const vatRead = (ys: (CartLine | Rider)[], own?: { country: string; shop: string }) => {
  const ids = (zs: (CartLine | Rider)[]) => [...new Set(zs.map((y) => md(y.id)))], at = ids(ys.filter(readInItaly)), rest = ids(ys.filter((y) => !readInItaly(y)));
  const where = own ? `in Italy or in ${place(own.country)}, where ${md(own.shop)} sells from` : "in Italy";
  if (!at.length) return !ys.length ? "" : own ? ` Sprue takes a price with VAT to be one read for an address ${where}: read for another country, it may hold that country's rate instead.` : ` ${VAT_READ}`;
  const many = at.length > 1, said = `The ${many ? "quotes" : "quote"} for ${and(at)} ${many ? "were" : "was"} read for an address in Italy (catalog.json shopQuote.readFor)`;
  return !rest.length ? ` ${said}, so ${many ? "their totals hold" : "its total holds"} the VAT charged for Italy.`
    : ` ${said}; Sprue takes the ${rest.length > 1 ? "ones" : "one"} for ${and(rest)} to be read for ${own ? `an address ${where}` : "one too"}, as ${rest.length > 1 ? "they record" : "it records"} no address: read for another country, a total with VAT may hold that country's rate instead.`;
};
/** Riders from a shop on either side of the border (Craftcloud) whose own quote says the country its partner ships from
 * and whether its price holds VAT, so that Sprue takes that word toward €150 (landed.ts riderRule), said, with a space
 * before. One whose quote does not say whether it holds VAT counts as not saying wherever its partner is. */
const riderSaid = (x: Landed) => [...new Set(x.cart.riders.map((y) => y.supplier))].filter((s) => QUOTED[s]?.from === "either").map((s) => {
  const ys = x.cart.riders.filter((y) => y.supplier === s && (y.vat === "included" || y.vat === "excluded") && riderRule(y)?.partners), ids = [...new Set(ys.map((y) => md(y.id)))], many = ids.length > 1;
  const from = ys.flatMap((y) => riderRule(y)!.partners!).filter((c, i, all) => all.findIndex((d) => sameCountry(c, d)) === i);
  return !ys.length ? "" : ` ${md(s)}'s ${many ? "quotes" : "quote"} for ${and(ids)} ${many ? "say" : "says"} the partner${many ? "s" : ""} that make${many ? "" : "s"} ${many ? "them" : "it"} ship${many ? "" : "s"} from ${and(from.map(place))} (catalog.json shopQuote.shipsFrom), so Sprue takes ${many ? "their" : "its"} word on VAT toward €150.`;
}).join("");
/** `t` with its first letter a capital. */
const upper = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** A parcel worth up to €150 at one reading of its VAT and over it at the other. */
const mayBeOver = (x: Landed) => x.valueLow !== undefined && x.valueLow <= LOW_VALUE_EUR && x.value > LOW_VALUE_EUR;
/** A parcel over €150 from outside the EU, or that may be: what is paid on import over it, and no figure; `read`, how
 * Sprue reads the prices it counts, after how the parcel is declared. */
const overText = (x: Landed, worth: string, declare: string, read = "") =>
  `${fromText(x)}: ${worth}${mayBeOver(x) || x.parcels ? ". Over €150, " : ", so "}${overDuty(x)}${x.feeFree ? "" : ` ${declare}`}.${read} Sprue can't price the duty or the courier's fee, so it gives no figure from outside the EU${x.parcels ? `, as ${and(x.parcels.filter((p) => !p.small).map((p) => `the parcel from ${place(p.country)} ${(p.valueLow ?? p.value) > LOW_VALUE_EUR ? "is" : "may be"} over €150`))}`
  : mayBeOver(x) ? ", as the parcel may be over €150" : ""}.${apartText(x)} See the import charges under Shops.`;
/** What is paid on import over €150, with the handling fee last: a cart in parcels some of which are up to €150, each
 * side's own. A parcel by a DDP line that pays no handling fee (landed.ts feeFree) pays them at JLC's checkout instead,
 * as its figures up to €150 count it, with no handling fee and no count of items. */
const overDuty = (x: Landed) => {
  const ddp = (x.rule ?? x.landing)?.ddp, over = x.parcels?.filter((p) => !p.small) ?? [], small = x.parcels?.filter((p) => p.small) ?? [];
  const from = (ps: Parcel[]) => `${ps.length > 1 ? "parcels" : "parcel"} from ${and(ps.map((p) => place(p.country)))}`;
  const free = x.feeFree ? `. No €2 handling fee: catalog.json's shippingVia says ${md(x.cart.shop)} ships ${x.parcels ? "the parcels" : "the parcel"} by ${x.landing!.feeFreeVia}, which JLCPCB's FAQ names under its DDP option and says incurs none` : "";
  if (x.feeFree && !small.length)
    return `the duty is the parts' own tariff rate, not €3, and catalog.json's shippingVia says ${md(x.cart.shop)} ships ${x.parcels ? "the parcels" : "the parcel"} by ${x.landing!.feeFreeVia}, which JLCPCB's FAQ names under its DDP option and says incurs no €2 handling fee, so JLC charges the duty, the VAT and the courier's fee at its checkout`;
  // A parcel up to €150 from a partner in a country with a preferential arrangement with the EU (landed.ts
  // preferential) takes the €3 through IOSS; without it, its parts declared with the preference claimed pay the
  // preferential rate in its place. Not where the seller charges VAT at checkout, and so uses IOSS on its parcels up to
  // €150: a price in one of them or the shipping holds VAT, or another cart shows it (landed.ts sellerIoss). A line
  // riding along whose VAT is charged at checkout (iossRider) puts the parcel it goes in through IOSS, which Sprue
  // can't say.
  const smallIds = small.flatMap((p) => p.ids);
  const ownHeld = [...new Set((x.cart.lines ?? []).filter((l) => l.quoted && l.vat === "included" && smallIds.includes(l.id)).map((l) => l.id))];
  const names = [...(ownHeld.length ? [`the ${ownHeld.length > 1 ? "prices" : "price"} of ${and(ownHeld.map((id) => md(id)))}`] : []), ...(x.shipHeld === "included" ? ["the shipping"] : [])];
  const rides = [...new Set(x.cart.riders.filter(iossRider).map((r) => r.id))];
  const smallText = (ps: Parcel[], pref: boolean) => {
    const many = ps.length > 1, parts = ps.flatMap((p) => p.ids).length > 1, partners = prefPlaces(ps.map((p) => p.country));
    const sure = [...(names.length ? [`${and(names)} ${names.length > 1 || ownHeld.length > 1 ? "hold" : "holds"} VAT, charged at checkout and so through IOSS`] : []),
      ...(x.iossBy ? [sellerText(x, `${many ? "these parcels" : "this parcel"}`)] : [])];
    const head = `the ${many ? "ones" : "one"} from ${and(ps.map((p) => place(p.country)))}, up to €150, ${many ? "take" : "takes"} the €3 duty an item`;
    const arrangement = `the EU's preferential arrangement${partners.length > 1 ? "s" : ""} with ${and(partners)}`;
    return !pref ? head
      : sure.length ? `${head}: ${many ? "their" : "its"} ${parts ? "parts" : "part"}, taken as made there, may benefit from ${arrangement}, but ${sure.length > 1 || x.iossBy ? `${sure.join(", and ")}: IOSS takes` : `${sure[0]}, which takes`} the €3 all the same`
      : `${head} where ${many ? "their" : "its"} VAT is collected through IOSS${rides.length ? `, as it is if ${many ? "one of them holds" : "it holds"} ${rides.length > 1 ? `${rides.slice(0, -1).map((id) => md(id)).join(", ")} or ${md(rides.at(-1))}` : md(rides[0])}, riding along with ${rides.length > 1 ? "their" : "its"} VAT charged at checkout` : ""}, but without IOSS ${many ? "their" : "its"} ${parts ? "parts" : "part"}, taken as made there and declared in full (H1) with the preference claimed under ${arrangement}, ${parts ? "pay" : "pays"} the preferential rate in place of the €3`;
  };
  const smalls = [small.filter((p) => !prefParcel(x, p)), small.filter((p) => prefParcel(x, p))].map((ps, i) => (ps.length ? smallText(ps, i === 1) : "")).filter(Boolean);
  return !small.length ? `the duty is the parts' own tariff rate, not €3, and the VAT and the courier's fee are paid on import${ddp ? `, or at the checkout if the parcel ships ${DDP}` : ""}, with the EU's €2 handling fee`
    : `the duty on the ${from(over)} is the parts' own tariff rate, not €3, and ${over.length > 1 ? "their" : "its"} VAT and the courier's fee are paid on import${ddp ? `, or at the checkout if it ships ${DDP}` : ""}; ${smalls.join("; ")}${free || ". The parcels pay the EU's €2 handling fee"}`;
};
/** A cart of several lines with a shop's quote among them: Sprue counts one parcel, but the shop may ship them apart;
 * a cart in parcels, one a country, each parcel of several lines. */
const apartText = (x: Landed) => {
  const many = x.parcels?.filter((p) => p.ids.length > 1) ?? ((x.cart.lines?.length ?? 0) > 1 ? [{ country: "", ids: x.cart.ids }] : []);
  const them = many.length > 1 ? "a parcel's parts" : "them";
  return x.quoted && many.length ? ` Sprue counts ${many.map((p) => `${and(p.ids.map((id) => md(id)))}${p.country ? ` (${place(p.country)})` : ""}`).join(", ")} as ${many.length > 1 ? "a parcel each" : "one parcel"}: if ${md(x.cart.shop)}'s checkout ships ${them} apart, each parcel has its own €150 line, items, charges and shipping.` : "";
};

/** The VAT the prices of a cart priced from a shop's quote hold, said: each price's, as its quote records it (a line
 * at a print service's rate, as its rule has it). */
const heldText = (held: VatHeld[], many: boolean) => {
  const its = many ? "its prices, as catalog.json records them," : "its price, as catalog.json records it,", some: Record<VatHeld, string> = { included: "some hold VAT", excluded: "some leave VAT out", "not stated": "some do not say whether they hold VAT" };
  return held.length > 1 ? `its prices, as catalog.json records them, differ: ${and((["included", "excluded", "not stated"] as const).filter((h) => held.includes(h)).map((h) => some[h]))}`
    : held[0] === "included" ? `${its} hold${many ? "" : "s"} VAT` : held[0] === "excluded" ? `${its} leave${many ? "" : "s"} VAT out`
    : `${its} do${many ? "" : "es"} not say whether ${many ? "they hold" : "it holds"} VAT`;
};

/** A cart priced from a shop's quote, landed by its shop's rule (landed.ts QUOTED): from inside the EU and from outside
 * it, each figure's working. */
function quotedText(x: Landed, after: string): string[] {
  const q = x.landing!, shop = md(x.cart.shop), s = x.ship ?? 0, held = x.held ?? [], sv = x.shipHeld;
  // The VAT the figures count: as each quote records it, but from a shop on either side of the border as not saying.
  const counted: VatHeld[] = q.from === "either" ? ["not stated"] : held, one = counted.length === 1 ? counted[0] : undefined;
  const many = (x.cart.lines?.length ?? 1) > 1, parts = many ? "the parts" : "the part", seller = q.seller, it = many ? "them" : "it";
  // The seller's own rate, where the parcel may carry it in place of Italy's 22%: not where a partner ships it from
  // another country than the seller's.
  const own = ownRate(q), italian = !own, pct = (v: number) => `${Math.round(v * 100)}%`;
  const home = !own ? "22%" : `${own.country}'s ${pct(own.vat)}`;
  // A price whose quote says it holds VAT, read so: the cart's own (not a shop's on either side) in every figure, and a
  // rider's toward the €150 of a parcel from outside the EU only (vatLines(x, true)), as one from inside it counts
  // nothing toward it. One whose quote was read for an address in Italy holds the VAT charged for Italy, so it is as
  // quoted in the high figure too: every such price of the cart's own (allIt), or some of them.
  const inclLines = vatLines(x, false), readIt = inclLines.filter(readInItaly).length;
  const allIt = readIt > 0 && readIt === inclLines.length, someIt = readIt > 0 && !allIt;
  // A line at Sprue's rate beside a quote is priced, not quoted.
  const as = x.cart.lines?.some((y) => !y.quoted) ? "as priced" : "as quoted";
  const heldHigh = italian || allIt ? as : `${someIt ? `${as} where its quote was read for an address in Italy and ` : ""}with Italy's 22% in place of ${home}${someIt ? " where it was not" : ""}`;
  const out: string[] = [];
  if (x.eu) {
    const [lo, hi] = x.eu;
    // Who sells, which VAT it charges, and what its quote says of it.
    // The partners' countries, where every part of the cart is priced from a quote saying one, all inside the EU
    // (catalog.json shopQuote.shipsFrom).
    const partners = q.partners ?? [], several = partners.length > 1;
    // Where the cart still lands from either side though its quotes name countries: why.
    const named = q.from === "either" ? partnersOf(x.cart.lines ?? []) : undefined, saidOf = named ? and(named.map(place)) : "";
    const why = !named ? `${x.cart.lines?.some((y) => y.shipsFrom) ? ` Its parts are not all priced from quotes saying the country the partner ships from (catalog.json shopQuote.shipsFrom).` : ""} That partner may be on either side of the border, so Sprue counts`
      : ` Its quotes say the partners that make them ship from ${saidOf} (catalog.json shopQuote.shipsFrom), on both sides of the border, so Sprue counts`;
    const who = q.from === "either"
      ? `${shop} sells to you from ${seller!.country} (its terms, 4.4), whichever partner makes ${it}.${why} ${many ? "its prices" : "its price"} as not saying whether ${many ? "they hold" : "it holds"} VAT${held.some((h) => h !== "not stated") ? ", whatever catalog.json records" : ""}.`
      : partners.length ? `${shop} sells to you from ${seller!.country} (its terms, 4.4), and ${many ? "its quotes say" : "its quote says"} the partner${several ? "s" : ""} that make${several ? "" : "s"} ${it} ship${several ? "" : "s"} from ${and(partners.map(place))} (catalog.json shopQuote.shipsFrom), inside the EU. `
        + (own ? `It charges Italy's 22% VAT, but may charge ${home} ${several ? `on a parcel from ${seller!.country} ` : ""}where its sales to people in other EU countries stayed under €10,000 this year and last.${several ? ` Sprue does not split the cart by partner, so its figures count every part as if it may ship from ${seller!.country}.` : ""}`
          : partners.every((c) => sameCountry(c, "Italy")) ? "A parcel from a partner in Italy takes Italy's 22% VAT."
          : `A parcel a partner ships from another country than ${seller!.country} takes Italy's 22% VAT: a seller may charge its own country's rate only on a parcel from there.`) + ` ${upper(heldText(held, many))}.`
      : italian ? `${shop} sells from Italy, so it charges Italy's 22% VAT, and ${heldText(held, many)}.`
      : `${shop} sells from ${seller!.country}. It charges Italy's 22% VAT, but may charge ${home} where the parcel ships from ${seller!.country} and its sales to people in other EU countries stayed under €10,000 this year and last. ${upper(heldText(held, many))}.`;
    const low = one === "excluded" ? `${parts} with ${home} VAT` : one === "included" ? `${parts} ${as}` : one === "not stated" ? `${parts} ${as}, as if ${many ? "their prices hold" : "its price holds"} VAT`
      : !counted.includes("excluded") ? `${parts} ${as}` : `each price as it is where it holds VAT or does not say, and with ${home} VAT where it leaves it out`;
    const high = one === "included" ? (italian || allIt ? `${parts} ${as}` : someIt ? `each price ${heldHigh}` : `${parts} with Italy's 22% in place of ${home} ${many ? "their prices" : "its price"} may hold`)
      : one === "excluded" ? `${parts} with ${italian ? "" : "Italy's "}22% VAT` : one === "not stated" ? `${parts} with 22% VAT, as if ${many ? "their prices do" : "its price does"} not hold it`
      : counted.includes("included") ? `each price that holds VAT ${heldHigh}, and the other prices with 22% VAT` : `${parts} with 22% VAT, as if no price holds it`;
    // A figure whose words hold a clause of their own takes a comma before its shipping, which is as catalog.json's
    // shippingVat says, as a price is as its quote says, or where it does not say, as it is up to with 22% VAT.
    const shipWords = (h: boolean) => sv === "included" ? (h && !italian ? `with Italy's 22% in place of ${home}` : "as it is")
      : sv === "excluded" ? (h || italian ? "with 22% VAT" : `with ${home} VAT`) : h ? "with 22% VAT" : "as it is";
    const ship = (h: boolean) => (s > 0 ? `${/,| where | in place of /.test(h ? high : low) ? "," : ""} and the shipping ${shipWords(h)}` : "");
    out.push(`From ${q.from === "eu" ? (partners.length ? `${partnersIn(x.cart.shop, partners)}, in the EU` : `${shop}, in the EU`) : "a partner in the EU"}: ${span(x.eu)}${after}. A parcel from inside the EU clears no customs. ${who}${vatRead(inclLines, own ? { country: own.country, shop: x.cart.shop } : undefined)} `
      + (eur(lo) === eur(hi) ? `That is ${low}${ship(false)}.` : `The low figure, ${eur(lo)}, is ${low}${ship(false)}; the high one, ${eur(hi)}, is ${high}${ship(true)}.`), "");
  }
  if (q.from === "eu") return out;
  const worth = worthText(x), declare = declareText(x), [k, n] = x.items;
  if (!x.outside) {
    out.push(overText(x, worth, declare, `${riderSaid(x)}${vatRead(vatLines(x, true))}`));
    return out;
  }
  const low = one === "excluded" ? `${parts} with 22% VAT, collected at checkout` : one === "included" ? `${parts} ${as}, VAT included`
    : one === "not stated" ? `${parts} ${as}, as if ${many ? "their prices hold" : "its price holds"} VAT`
    : !counted.includes("excluded") ? `${parts} ${as}` : "each price with 22% VAT where it leaves it out, and as it is where it holds VAT or does not say";
  // The shipping with 22% VAT in the high figure but where catalog.json's shippingVat says it holds VAT.
  // A parcel by a DDP line that pays no handling fee (landed.ts feeFree): the duty alone, with VAT at both ends, as JLC
  // charges it at checkout.
  const free = !!x.feeFree;
  // Fee-free, the duty is the list's last item alone, so the shipping before it takes the list's "and".
  const kept = s > 0 && sv === "included", shipped = s > 0 && !kept;
  const duty = `${shipped ? (free ? "the shipping and " : "the shipping, ") : ""}${n === 1 ? `the duty${free ? "" : " and the fee"} for its 1 item` : `a duty${free ? "" : " and a fee"} for each of ${n} items`}`;
  const high = one === "included" ? `${parts} ${as}, ${kept ? "the shipping as it is, " : ""}and ${duty} with 22% VAT`
    : counted.includes("included") ? `each price that holds VAT ${as}, ${kept ? "the shipping as it is, " : ""}and the other prices${free && !shipped ? " and" : ","} ${duty} with 22% VAT`
    : free && !shipped ? `${parts} and ${duty}, both with 22% VAT${kept ? ", and the shipping as it is" : ""}`
    : `${parts}, ${duty}, all with 22% VAT${kept ? ", and the shipping as it is" : ""}`;
  const lowShip = s > 0 ? `, the shipping ${sv === "excluded" ? "with 22% VAT" : "as it is"}` : "";
  // Partners in a country with a preferential arrangement with the EU (landed.ts preferential): where the reading
  // without IOSS, their parts declared in full (H1) with the preference claimed, comes lower, it is the low figure
  // (prefLow); where it does not, it is said after the low figure; where a price holds VAT, which IOSS collected, why
  // the €3 stays.
  const pref = x.preferential, prefLow = prefLowOf(x);
  const prefMany = !pref ? false : x.parcels ? x.parcels.filter((y) => prefParcel(x, y)).flatMap((y) => y.ids).length > 1 : many;
  const partners = !pref ? [] : prefPlaces(pref.countries);
  const prefWho = !pref ? "" : `${prefMany ? "the parts" : "the part"} from ${and(pref.countries.map(place))}`;
  const arrangement = !pref ? "" : `the EU's preferential arrangement${partners.length > 1 ? "s" : ""} with ${and(partners)}`;
  const prefFee = !pref?.items ? 0 : cents(FEE_EUR * 1.22 * k + DUTY_EUR * 1.22 * (k - pref.items));
  // The low figure's other items, which pay the €3: those of each other country's parcel, and of what rides along.
  const others = !pref ? [] : [...(x.parcels ?? []).filter((y) => !prefParcel(x, y))
    .map((y) => `${y.ids.length > 1 ? "the parts" : "the part"} from ${place(y.country)}`), ...(x.cart.riders.length ? ["what rides along"] : [])];
  // Without IOSS the VAT is collected on import, so a price whose quote does not say, and shipping that does not, count
  // as not holding it.
  const unsaidPrice = counted.includes("not stated"), unsaidShip = s > 0 && !sv;
  const asIf = !unsaidPrice && !unsaidShip ? ""
    : !unsaidShip ? `, as if ${one === "not stated" ? `${many ? "their prices do" : "its price does"} not hold it` : "no price holds it"}`
    : !unsaidPrice ? ", as if the shipping does not hold it"
    : `, as if neither ${one === "not stated" ? (many ? "their prices" : "its price") : "a price"} nor the shipping holds it`;
  const prefLowText = !prefLow ? "" : `The low figure, ${eur(x.outside[0])}, is ${parts}${s > 0 ? " and the shipping," : ""} with 22% VAT${asIf}, and ${eur(prefFee)}: the fee for ${plural(k, "item")}`
    + `${k > pref!.items! ? `, and the duty for ${k - pref!.items! === 1 ? "the item" : `the ${k - pref!.items!} items`} of ${and(others)}, both` : ""} with 22% VAT, as when the ${x.parcels ? "parcels'" : "parcel's"} VAT is collected on import, not at checkout through IOSS, `
    + `and ${prefWho}, taken as made there, ${prefMany ? "are" : "is"} declared in full (H1) with the preference claimed under ${arrangement}, so ${prefMany ? "they pay" : "it pays"} the preferential rate in place of the €3, which Sprue counts as nothing. `
    + `Through IOSS, which takes the €3 all the same, it would be ${eur(pref!.ioss!)}. `;
  // Why the €3 stays on parts that may benefit from the arrangement: the reading without IOSS is no lower, or VAT is
  // charged at checkout, and so through IOSS: on a price or the shipping that holds it, or on what rides along from
  // outside the EU (iossRider), whose price holds it or whose shop's IOSS collects it (JLC3DP's).
  const priceHeld = counted.includes("included"), riderHeld = x.cart.riders.some((r) => r.vat === "included" && iossRider(r) && !shopIoss(r));
  const heldNames = [...(priceHeld ? [one === "included" && !x.parcels ? (many ? "their prices" : "its price") : "a price"] : []), ...(sv === "included" ? ["the shipping"] : []),
    ...(riderHeld ? [x.cart.riders.length > 1 ? "a price of what rides along" : "the price of what rides along"] : [])];
  const byShop = x.cart.riders.filter(shopIoss), shopsIoss = [...new Set(byShop.map((r) => r.supplier))];
  const priceText = heldNames.length ? `${and(heldNames)} ${heldNames.length > 1 || heldNames[0] === "their prices" ? "hold" : "holds"} VAT, charged at checkout and so through IOSS` : "";
  const shopHeld = shopsIoss.map((sh) => {
    const n = byShop.filter((r) => r.supplier === sh).length;
    return `${md(sh)}'s IOSS collects the VAT of the ${n > 1 ? "lines" : "line"} riding along from it at its checkout`;
  });
  const prefKept = !pref || prefLow || free ? ""
    : pref.low !== undefined ? `Without IOSS, ${prefWho}, taken as made there, could be declared in full (H1) with the preference claimed under ${arrangement} and pay the preferential rate in place of the €3, but with VAT collected on import on everything, that comes to ${eur(pref.low)}, ${eur(pref.low) === eur(pref.ioss!) ? "the same" : "more"}. `
    : `${upper(prefWho)}, taken as made there, may benefit from ${arrangement}, but ${shopHeld.length || x.iossBy ? `${[priceText, ...shopHeld, sellerText(x, `this cart's ${x.parcels ? "parcels" : "parcel"}`)].filter(Boolean).join(", and ")}: IOSS takes` : `${priceText}, which takes`} the €3 all the same. `;
  const figures = free
    ? (eur(x.outside[0]) === eur(x.outside[1]) ? "That is " : `The low figure, ${eur(x.outside[0])}, is `) + `${low}${lowShip}, and ${eur(3.66 * k)}: the duty for ${plural(k, "item")} with 22% VAT, as JLC charges it at checkout (DDP). `
      + (eur(x.outside[0]) === eur(x.outside[1]) ? "" : `The high one, ${eur(x.outside[1])}, is ${high}. `)
    : (prefLowText || `The low figure, ${eur(x.outside[0])}, is ${low}${lowShip}, and ${eur((3 + 2) * k)}: the duty and the fee for ${plural(k, "item")} without VAT, as when the seller collects the VAT at checkout (IOSS) and you pay them at clearance. `)
      + `${prefKept}The high one, ${eur(x.outside[1])}, is ${high}, as when ${q.ddp ? "the seller charges them at checkout (DDP) or " : ""}the courier collects the VAT on delivery. `;
  out.push(`${fromText(x)}: ${span(x.outside)}${after}, and the courier's own fee ${x.landing!.ddp ? (free ? "for paying the VAT and duty, charged at JLC's checkout with DDP" : "for paying the VAT or duty, charged at JLC's checkout or by the courier on delivery") : "if it collects VAT or duty on delivery"}. T${worth.slice(1)}, so the EU's €3 duty${free ? " comes" : " and €2 handling fee come"} on top${prefLow ? ` (in the low figure, the duty not on ${prefWho})` : ""}, ${declare}.${riderSaid(x)}${vatRead(vatLines(x, true))} `
    + `${figures}${q.ddp ? `${jlcFee(x)} ` : ""}${apartText(x).slice(1)}${apartText(x) ? " " : ""}See the import charges under Shops.`);
  return out;
}

/** Where each line of a cart with a shop's quote in it comes from, in brackets: the shop's quote (its own euro total
 * when it quoted in euros), or Sprue's rate, without a US tax the rate holds. */
function quotedLines(input: HandoffInput, x: Landed): string {
  const shop = md(x.cart.shop), usTax = ITALY[x.cart.shop]?.usTax, lines: CartLine[] = x.cart.lines ?? [];
  // Each line's euros, then its dollars and where they come from; with one line, the cart's figure says its euros.
  const one = (y: CartLine, alone: boolean) => {
    const e = alone ? "" : `${eur(y.eur ?? toEur(y.usd, input.fx, y.quoted ? 1 : usTax))}`;
    if (y.eur !== undefined) return `${e}${e ? ", " : ""}${shop}'s quote in euros`;
    if (y.quoted) return `${e}${e ? " " : ""}(${usd(y.usd)}), ${shop}'s quote`;
    return `${e}${e ? " " : ""}(${usd(untaxed(y.usd, usTax))}), Sprue's ${shop} rate${usTax ? `, without the ${Math.round((usTax - 1) * 100)}% US advance tax it holds` : ""}`;
  };
  if (lines.length === 1) return lines[0].quoted && lines[0].eur === undefined ? ` ${one(lines[0], true)}` : `, ${one(lines[0], true)}`;
  return ` (${lines.map((y) => `${md(y.id)}: ${one(y, false)}`).join("; ")})`;
}

/** README.md's cells of a cart's row in "In Italy, in euros": the cart, the parcel, Sprue's figure, and from inside
 * the EU and from outside it. Text from the product's files is md()'d, as in every cell (handoffView's plain()). */
function cartCells(x: Landed, carts: Landed[]): string[] {
  const r = x.rule, noShip = x.ship === undefined, after = noShip && !r?.allIn ? ", before shipping" : "";
  const figure = `${eur(cents(x.parts + (x.ship ?? 0)))}${usTaxOff(x) ? " without the US tax" : ""}${noShip ? ", before shipping" : ""}`;
  // A cart priced from a shop's quote lands by its shop's rule (landing), any other by its print service's.
  const ruled = !!(r ?? x.landing), none = "No rule";
  const parcel = x.cart.ridesWith ? `In ${hostOf(carts, x)?.parcels ? "a" : "the"} ${md(x.cart.ridesWith)} parcel` : undefined;
  const eu = parcel ?? (!ruled ? none : x.eu ? `${span(x.eu)}${after}` : "None: it ships from outside the EU");
  const outside = parcel ?? (!ruled ? none : x.outside ? `${span(x.outside)}${after}` : x.landing?.from === "eu" ? "None: it ships from inside the EU" : mayBeOver(x) ? "May be over €150: no figure" : "Over €150: no figure");
  const riders = riderIds(x);
  const ids = x.parcels ? `${plural(x.parcels.length, "parcel")}: ${x.parcels.map((p) => `${and(p.ids.map((id) => md(id)))} (${place(p.country)})`).join(", ")}` : and(x.cart.ids.map((id) => md(id)));
  return [cartName(x), `${ids}${riders.length ? `, with ${and(riders)} riding along${x.parcels ? " in one" : ""}` : ""}`, figure, eu, outside];
}

/** The carts among `xs` whose parcel goes by a DDP line that pays no handling fee (landed.ts feeFree), said after the
 * fee in README.md's words under the table, by shop, by order where another of the shop's carts in `all` pays it, and
 * by service: "(none on JLC3DP's parcel, which catalog.json's shippingVia says goes by EuroPacket, a DDP line JLCPCB's
 * FAQ says incurs none)". */
const feeFreeSaid = (xs: Landed[], all: Landed[]) => {
  const said = feeFreeParcels(xs, all, "none");
  return said ? ` (none on ${said})` : "";
};
/** The parcels feeFreeSaid names, with what JLCPCB's FAQ says they incur: "JLC3DP's parcel, which catalog.json's
 * shippingVia says goes by EuroPacket, a DDP line JLCPCB's FAQ says incurs none", or "" where none is fee-free. */
const feeFreeParcels = (xs: Landed[], all: Landed[], incurs: string) => {
  const free = xs.filter((x) => x.feeFree);
  if (!free.length) return "";
  const names = [...new Set(free.map((x) => x.cart.shop))].flatMap((sh) => {
    const mine = free.filter((x) => x.cart.shop === sh), paying = all.some((x) => x.cart.shop === sh && !x.feeFree && !x.cart.ridesWith);
    return paying ? mine.map((x) => `${md(sh)}'s${x.cart.order ? ` order ${md(x.cart.order)}` : ""}`) : [`${md(sh)}'s`];
  }).filter((t, i, all) => all.indexOf(t) === i);
  const via = [...new Set(free.map((x) => x.landing!.feeFreeVia!))], many = free.length > 1;
  return `${and(names)} ${many ? "parcels" : "parcel"}, which catalog.json's shippingVia says ${many ? "go" : "goes"} by ${and(via)}, ${via.length > 1 ? "DDP lines" : "a DDP line"} JLCPCB's FAQ says ${via.length > 1 ? "incur" : "incurs"} ${incurs}`;
};

/** " and the items", for README.md's words on lines riding in a parcel, where some of `xs` that may come from outside the
 * EU counts its items in its words: not a parcel by a DDP line that incurs no handling fee with no figure from outside
 * the EU (over €150), whose words count none. */
const itemsOf = (xs: Landed[]) => (xs.some((x) => (x.rule || (x.landing && x.landing.from !== "eu")) && !(x.feeFree && !x.outside)) ? " and the items" : "");
/** That how the VAT is paid moves the figures from outside the EU, for README.md's words under the table: not those of
 * a parcel by a DDP line that incurs no handling fee (feeFree), which count it as paid at JLC's checkout at both ends. */
const paysVat = (carts: Landed[]) => {
  const paying = carts.filter((x) => x.outside && !x.feeFree), parcels = paying.reduce((n, x) => n + (x.parcels?.length ?? 1), 0);
  return !paying.length ? "" : `, and how the VAT is paid moves ${paying.length === carts.filter((x) => x.outside).length ? "them" : parcels > 1 ? "the other parcels' figures" : "the other parcel's figures"} too`;
};
/** Who charges what over €150 from outside the EU, for README.md's words under the table: the VAT, the €2 handling fee
 * and the courier's fee on import, but at JLC's checkout, with no handling fee, on a parcel by a DDP line that incurs
 * none (feeFree), as ORDER.md's overDuty says. */
const overCharges = (overs: Landed[], all: Landed[]) => {
  const free = feeFreeParcels(overs, all, "no €2 handling fee"), paying = overs.some((x) => !x.feeFree);
  return paying ? `the VAT, the €2 handling fee and the courier's fee are paid on import${free ? `, but on ${free}, JLC charges the duty, the VAT and the courier's fee at its checkout` : ""}`
    : `on ${free}, JLC charges the duty, the VAT and the courier's fee at its checkout`;
};

/** How the carts landed from a shop's quote take their shipping, for README.md's words under the table: with VAT or
 * without as catalog.json's shippingVat says, and as it is up to with 22% VAT where it does not (or the shop's word
 * counts as not saying). */
function shipSaid(landedQuotes: Landed[], shops: (xs: Landed[]) => string): string {
  const shipped = landedQuotes.filter((x) => (x.ship ?? 0) > 0), known = shipped.filter((x) => x.shipHeld);
  // Shipping that does not say: as it is up to with 22% VAT, but with VAT in both figures of a cart whose low figure is
  // read without IOSS (prefLowOf), named by its cart. Each way names its carts first, but the shippingVat one, which
  // reads as before.
  const unknown = shipped.filter((x) => !x.shipHeld && !prefLowOf(x)), prefs = shipped.filter((x) => !x.shipHeld && prefLowOf(x));
  if (!shipped.length) return "";
  const both = "as it is in the low figure and with 22% VAT in the high one, as Sprue does not know whether it holds VAT";
  const inBoth = `with 22% VAT in both figures, as Sprue does not know whether it holds VAT and the low figure${prefs.length > 1 ? "s read" : " reads"} the VAT as collected on import, not at checkout through IOSS`;
  // Beside a cart read without IOSS, every way names its carts, as one shop's orders A and B may differ.
  const who = (xs: Landed[]) => (prefs.length ? and(xs.map(cartOf)) : shops(xs));
  const ways: [string, string][] = [...(known.length ? [[who(known), "with VAT or without as catalog.json's shippingVat says"] as [string, string]] : []),
    ...(unknown.length ? [[who(unknown), both] as [string, string]] : []), ...(prefs.length ? [[who(prefs), inBoth] as [string, string]] : [])];
  const said = ways.map(([w, how], i) => (i || !known.length ? `for ${w} ${how}` : `${how} for ${w}`));
  return " Its shipping is the figure catalog.json records for the shop, which Sprue counts as the shipping to Italy (it is, if it was read at the checkout for an address in Italy), "
    + (ways.length === 1 ? (known.length ? "with VAT or without as catalog.json's shippingVat says, as each price is as its quote says." : `${ways[0][1]}.`)
      : ways.length === 2 ? `${said.join(", and ")}.` : `${said.slice(0, -1).join("; ")}; and ${said.at(-1)}.`);
}

/** README.md's "In Italy, in euros": a row a cart, then what the rows mean, from the carts in them. */
function italyTable(input: HandoffInput, carts: Landed[]): string[] {
  return ["## In Italy, in euros", "", rateText(input, quotedIn(carts)), "",
    "| Cart | Parcel | Sprue's figure | From inside the EU | From outside the EU |", "| --- | --- | --- | --- | --- |",
    ...carts.map((x) => `| ${cartCells(x, carts).join(" | ")} |`), "",
    italyNotes(input, carts).join(" "), ""];
}

/** What the rows of "In Italy, in euros" mean, from the carts in them: README.md's sentences under the table. */
function italyNotes(input: HandoffInput, carts: Landed[]): string[] {
  const allIn = carts.filter((x) => x.rule?.allIn && x.eu), shops = (xs: Landed[]) => and([...new Set(xs.map((x) => md(x.cart.shop)))]);
  // A cart in another's parcel is landed with it, not on its own.
  const own = carts.filter((x) => !x.cart.ridesWith);
  // Carts priced from a shop's quote that Sprue lands, and those of them from a seller in another EU country.
  const landedQuotes = own.filter((x) => x.landing && (x.eu || x.outside));
  // Carts whose low figure from outside the EU is the reading without IOSS, their parts declared in full (H1) with the
  // preference claimed under a partner country's arrangement (landed.ts preferential), and those parts, once each.
  const prefLows = own.filter(prefLowOf);
  const prefIds = new Set(prefLows.flatMap((x) => x.parcels ? x.parcels.filter((y) => prefParcel(x, y)).flatMap((y) => y.ids) : x.cart.ids));
  const prefFrom = `${prefIds.size > 1 ? "parts" : "part"} from ${and(onceEach(prefLows.flatMap((x) => x.preferential!.countries)).map(place))}`;
  // Of them, those with a price whose quote does not say whether it holds VAT, which their low figure counts without it.
  const prefUnsaid = prefLows.filter((x) => x.held?.includes("not stated"));
  const abroad = landedQuotes.filter((x) => x.eu && ownRate(x.landing));
  // Carts Sprue lands with a line riding along: from inside the EU only, they count toward no €150.
  const ridden = own.filter((x) => x.cart.riders.length && (x.quoted ? x.landing : x.rule));
  // Carts whose parts ride in another order's parcel.
  const riding = carts.filter((x) => x.cart.ridesWith);
  // How a price with VAT is read, of the prices with VAT a cart's words say how Sprue reads (vatRead), a landed cart's
  // or one over €150, and a rider's in a cart at a print service's rate: as read for an address in Italy, as its quote
  // records (catalog.json shopQuote.readFor) or, where it records none, as Sprue takes it, from a seller in another EU
  // country whose own rate a figure from inside the EU may carry, for one in Italy or in the seller's country.
  const read = own.filter((x) => x.landing || (!x.quoted && x.rule)), ridersRead = (x: Landed) => !x.landing || x.landing.from !== "eu";
  const ys = read.flatMap((x) => vatLines(x, ridersRead(x)));
  // Those from a seller in another EU country with a price with VAT and no address, named with the seller's country:
  // by order where the shop has another such price that Sprue reads for Italy alone (in the other order's cart, from a
  // partner elsewhere, or riding in another's parcel).
  const ownNoneOf = abroad.filter((x) => vatLines(x, false).some((y) => !readInItaly(y)));
  const elsewhere = (shop: string) => read.some((x) => vatLines(x, ridersRead(x))
    .some((y) => !readInItaly(y) && ("supplier" in y ? y.supplier === shop : x.cart.shop === shop && !ownNoneOf.includes(x))));
  const ownNone = ownNoneOf.map((x) => `from ${md(x.cart.shop)}${x.cart.order && elsewhere(x.cart.shop) ? `'s order ${md(x.cart.order)}` : ""}, for one in Italy or in ${place(ownRate(x.landing)!.country)}; `)
    .filter((t, i, all) => all.indexOf(t) === i).join("");
  const readText = () => {
    const at = ys.some(readInItaly), not = ys.some((y) => !readInItaly(y));
    return !ys.length ? "" : `one with VAT counts as read for an address in Italy${!not ? ", as its quote records (catalog.json shopQuote.readFor)"
      : `${at ? ", as its quote records (catalog.json shopQuote.readFor) or, where it records none, as Sprue takes it" : ""} (${ownNone}read for another country, it may hold that country's rate)`}, `;
  };
  return [
    ...(allIn.length ? [`From a partner in the EU, the shop's checkout price is the whole price, and Sprue's figure from inside the EU is its estimate of it: pick a partner in the EU where you can. Sprue did not confirm whether its ${shops(allIn)} rate holds VAT and shipping, as the shop's own price does, so the low figure is as if it holds both and the high one as if it holds neither.`] : []),
    ...(allIn.some((x) => x.ship !== undefined) ? [`Sprue's figure adds the quote's shipping, which ${shops(allIn.filter((x) => x.ship !== undefined))}'s own price may already hold.`] : []),
    ...(allIn.some((x) => x.ship === undefined) ? [`The quote counts no shipping for ${shops(allIn.filter((x) => x.ship === undefined))}, so its high figures are before any shipping.`] : []),
    ...(carts.some((x) => x.outside) ? [`From outside the EU, ${carts.some((x) => x.outside && eur(x.outside[0]) !== eur(x.outside[1])) ? "the low figure counts the fewest items the seller can declare the parcel as and the high one an item a line" : "the figure counts an item a line"}, each item with the €3 duty${prefLows.length ? ` (but not on the ${prefFrom} in the low figure${prefLows.length > 1 ? "s" : ""} of ${and(prefLows.map(cartOf))}: below)` : ""} and the €2 handling fee${feeFreeSaid(carts.filter((x) => x.outside), carts)}${paysVat(carts)}.`] : []),
    ...(prefLows.length ? [`The low figure${prefLows.length > 1 ? "s" : ""} of ${and(prefLows.map(cartOf))} ${prefLows.length > 1 ? "count" : "counts"} no €3 duty on the ${prefFrom} (catalog.json shopQuote.shipsFrom), taken as made there: goods that benefit from the EU's preferential measures under its trade agreement or customs union with their country, declared in full (H1) with the preference claimed where the parcel's VAT is not collected at checkout through IOSS, pay the preferential rate in place of the €3, which Sprue counts as nothing, and that reading, with VAT collected on import on everything, comes lower there than the one through IOSS.`] : []),
    // A cart priced from a shop's quote, landed by its shop's rule.
    ...(landedQuotes.length ? [`Where Sprue lands a cart with a part priced from a shop's quote, it takes VAT as each quote records it (catalog.json shopQuote.vat): a price that leaves VAT out gets it, ${readText()}and one whose quote does not say counts as holding it in the low figure and as not in the high one${prefUnsaid.length ? `, but as not holding it in both figures of ${and(prefUnsaid.map(cartOf))}, whose low figure${prefUnsaid.length > 1 ? "s read" : " reads"} the VAT as collected on import` : ""}.${landedQuotes.some((x) => x.landing!.from === "either") ? ` It counts ${shops(landedQuotes.filter((x) => x.landing!.from === "either"))}'s as not saying, as ${landedQuotes.filter((x) => x.landing!.from === "either").map(eitherWhy).filter((w, i, all) => all.indexOf(w) === i).join(", or ")}.` : ""}${landedQuotes.some((x) => x.landing!.partners) ? ` Where every part of a ${shops(landedQuotes.filter((x) => x.landing!.partners))} cart is priced from a quote saying the country its partner ships from (catalog.json shopQuote.shipsFrom), all in the EU or all outside it, Sprue lands the cart from that side${landedQuotes.some((x) => x.parcels) ? ", from outside it as a parcel from each country, each with its own €150 line and items," : ""} and takes its quotes' word on VAT.` : ""}${shipSaid(landedQuotes, shops)}`] : []),
    ...(abroad.length ? [`${and(abroad.map((x) => `${md(x.cart.shop)} sells from ${ownRate(x.landing)!.country}`).filter((t, i, a) => a.indexOf(t) === i))}: a seller in another EU country charges a person in Italy Italy's 22% VAT, but may charge its own country's rate where the parcel ships from there and its sales to people in other EU countries stayed under €10,000 this year and last${abroad.some((x) => (x.held ?? []).includes("excluded")) ? ", so the low figure adds its own country's rate to a price without VAT" : ""}. A business with an EU VAT number pays it no VAT, and accounts for Italy's itself.`] : []),
    ...(carts.some((x) => x.ship !== undefined && !x.quoted) ? [`${carts.some((x) => x.ship !== undefined && x.quoted) ? "For a cart at Sprue's rate, its" : "Sprue's"} shipping is the quote's, for request.json's region (${md(input.region)}), not a price to Italy.`] : []),
    ...(own.some((x) => x.ship === undefined && ((x.rule && !x.rule.allIn) || x.landing)) ? [`Where a figure says before shipping, the quote counts none: the shop gives it at checkout${own.some((x) => x.ship === undefined && x.landing && anySide(x)) ? `, where ${shops(own.filter((x) => x.ship === undefined && x.landing && anySide(x)))} may add none, as its terms put regular shipping in its price` : ""}.`] : []),
    ...(carts.some((x) => x.outside || (x.eu && !x.landing)) ? [`No figure holds the courier's own fee for collecting VAT or duty${carts.some((x) => x.rule?.ddp || (x.landing?.ddp && x.outside)) ? `: JLCPCB's FAQ gives Italy's as ${COURIER_FEES}` : ""}.`] : []),
    ...(ridden.length ? [`A line riding along is in the same parcel (catalog.json shipsWith)${!ridden.some((x) => x.rule || x.landing!.from !== "eu") ? ", but"
      : ridden.some((x) => x.landing?.from === "eu") ? `: in a parcel that may come from outside the EU it counts toward the €150${itemsOf(ridden)}, and in any parcel` : `: it counts toward the €150${itemsOf(ridden)}, but`} its own price and VAT are not in these figures${ridden.some((x) => x.parcels) ? "; in a cart that is a parcel from each country, it counts toward each parcel's €150 at that parcel's higher reading, as Sprue can't say which it rides in" : ""}.`] : []),
    ...(riding.length ? [`A cart in another order's parcel (catalog.json shipsWith) is not landed on its own: ${riding.every((x) => fromEu(hostOf(carts, x)))
      ? "that parcel ships from inside the EU and clears no customs, so its parts add no import charges."
      : `its parts count toward that parcel's €150${riding.some((x) => { const h = hostOf(carts, x); return !fromEu(h) && !(h?.feeFree && !h.outside); }) ? " and items" : ""}, in that order's cart where Sprue lands one${riding.some((x) => hostOf(carts, x)?.parcels) ? " (toward each parcel's, where that cart is a parcel from each country, as Sprue can't say which they go in)" : ""}${riding.some((x) => fromEu(hostOf(carts, x))) ? ", and add no import charges to a parcel from inside the EU, which clears no customs" : ""}.`}`] : []),
    ...(own.some((x) => (x.rule || (x.landing && x.landing.from !== "eu")) && !x.small) ? [`Over €150 from outside the EU${own.some((x) => (x.rule || (x.landing && x.landing.from !== "eu")) && mayBeOver(x)) ? ", or where the parcel may be over it, Sprue gives no figure: over €150" : ", Sprue gives no figure:"} the duty is the parts' own tariff rate, and ${overCharges(own.filter((x) => (x.rule || (x.landing && x.landing.from !== "eu")) && !x.small), carts)}.`] : []),
    ...(carts.some((x) => !x.rule && !x.landing) ? ["A shop with no rule gets Sprue's figure only."] : []),
    ...(carts.some((x) => x.quoted) ? [`A quote in euros is the shop's own euro total.${carts.some((x) => x.quoted && x.ship !== undefined) ? " Its shipping is the figure catalog.json records for the shop, not one for request.json's region." : ""}`] : []),
    "Each part's ORDER.md says how its cart's figures are worked out.",
  ];
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** A day (YYYY-MM-DD) as words: 9 November 2026. */
const longDate = (day: string) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

/** The block on charges into the EU from a shop outside it; with JLC, where its IOSS collects the VAT. `written` is
 * the folder's date: Italy's own €2 was put off to 1 January 2027 and the €3 duty runs to 1 July 2028, and Sprue has
 * not read what applies after either. */
function euImport(written: string, jlc: boolean, craftcloud = false, pref = false): string[] {
  return ["### Import charges into the EU, from a shop outside it", "",
    "- VAT at your country's rate, on a parcel of any value. Italy's is 22%. A seller in IOSS (the EU's Import One-Stop Shop, for parcels up to €150) collects it at its checkout. Otherwise the courier collects it on delivery and usually charges a clearance fee of its own.",
    ...(craftcloud ? ["- Craftcloud's price includes VAT where it applies (its terms, 8.1.2), but not customs, duties or import taxes, which are billed to you separately (8.2). Sprue did not confirm that a partner outside the EU collects the VAT at checkout: if its checkout shows no VAT, expect the courier to collect 22% and a fee on delivery."] : []),
    `- A €3 customs duty per item on a parcel worth up to €150 sold to a consumer, from 1 July 2026 to 1 July 2028. An item is goods with the same tariff classification and description (and origin, where declared), however many pieces: customs charge it per line of the customs declaration${jlc ? ", which is what JLC calls a line item" : ""}. The seller declares the parcel, not you. The duty bears no VAT when you pay it on import of a parcel whose VAT IOSS collected, and 22% (€3.66 in Italy) when the seller charges it at checkout or the courier collects the import VAT.`
      + (pref ? " Goods that benefit from the EU's preferential measures under its trade agreement or customs union with their country, declared in full (H1) with the preference claimed, pay the preferential rate in its place, where the parcel's VAT is not collected through IOSS: through IOSS, the €3 is due all the same. The €2 handling fee is due either way." : "")
      + (written >= "2028-07-01" ? " This folder is dated 1 July 2028 or later, when the €3 was to end: Sprue has not read whether it was extended or what replaced it, and its figures still count it." : ""),
    ...(jlc ? [`- Up to €150 a parcel (JLCPCB's VAT page draws the line at orders of 170 US dollars), JLC's IOSS collects the VAT at its checkout (JLCCNC's page says on eligible orders, without saying which), but not the €3, which you pay on import, or at its checkout if the parcel ships ${DDP}. The courier charges a fee for paying it, with DDP or without (JLCPCB's FAQ).`] : []),
    `- Over €150 a parcel, the VAT, the duty at the goods' own tariff rate and the courier's fees are all paid on import${jlc ? " (no IOSS), or at the checkout with DDP" : ""}.`,
    "- The EU's handling fee: €2 per item, counted as the duty is, on a parcel of any value sold to a consumer, since 1 November 2026. Whoever declares the parcel (the seller, platform, carrier or its agent) owes it, not you, but may pass it on to you: in the checkout price, or at clearance"
      + (jlc ? ", as JLCPCB's FAQ says you pay it on its IOSS parcels; the same FAQ names its EuroPacket line under its DDP option and says it incurs none" : "") + ". BEUC says a courier must not claim it from you later."
      + " It bears no VAT when you pay it at clearance of a parcel whose VAT IOSS collected, and 22% (€2.44 in Italy) when the seller charges it at checkout or the courier collects the import VAT.",
    `- Italy's own €2 a parcel, on imports up to €150, was put off to 1 January 2027 by a decree of 23 October 2026. When Sprue read it, on ${longDate(SOURCES.IT_DL193.read)}, the decree had still to be made law (by 22 December 2026, or it lapses) and the 2027 budget bill would repeal the €2.`
      + (written < "2027-01-01" ? " Sprue does not count it: ask the shop whether it is charged, above all on a parcel that clears customs from 1 January 2027."
        : " Sprue has not read whether it is charged now, and does not count it: ask the shop."),
    "- A business order always goes through formal customs.", "",
    sourcesText(["S11", "S12", ...(jlc ? ["JLC_EU_FAQ", "JLC_VAT"] : []), ...(craftcloud ? ["S3"] : []), "EU_VAT", "IT_VAT", "COUNCIL", "EU_DUTY", "A2M", "EU_VAT_DUTY", "REVENUE", "REVENUE_HOW", "REVENUE_PR", "EU_UHF_GUIDE", "THE_LOCAL", "IT_DL193", "IT_BUDGET", ...(pref ? PREF_SOURCES : [])]), ""];
}

/** README.md's cells of a part's row: the part, its folder, how it is made, the material, how many, the file to upload
 * and Sprue's price. Text from the product's files is md()'d, as in every cell (handoffView's plain()). */
const partCells = (o: Order) => [md(o.part.line.name), `${o.part.line.id}/`, o.home ? "3D print, at home" : MADE_BY[o.part.kind], o.part.material,
  String(o.buy ?? o.part.n), o.upload, priceWords(o)];

/** How to put one shop's parts in one cart: their files in one upload, at Craftcloud with one of its partners for all;
 * for parts priced from that shop's quotes (`quoted`: each its own quote, perhaps from its own quote page, as JLCCNC's
 * CNC and sheet-metal pages are), the quotes in one checkout; and for both kinds (`rated` at a rate), each its own way
 * into the same cart. */
const oneCart = (shop: string, quoted: string[], rated: string[], files = "their files", self = "") =>
  !quoted.length ? `upload ${files} in the same upload${self}${shop === "Craftcloud" ? ", and pick one partner for all" : ""}`
  : !rated.length ? "add their quotes to one cart and check out once. The shop's checkout shows whether it ships them together"
  : `upload ${and(rated.map((id) => `${id}'s file`))}${shop !== "Craftcloud" ? ""
    : quoted.length === 1 ? ` and pick the partner of ${quoted[0]}'s quote for ${rated.length > 1 ? "them" : "it"}`
    : ` and pick the partner of one of ${and(quoted.map((id) => `${id}'s quote`))} for ${rated.length > 1 ? "them" : "it"} (Sprue does not record which partner a quote is from: quotes from two partners ship as two parcels)`}, add ${and(quoted.map((id) => `${id}'s quote`))} to the same cart, and check out once. The shop's checkout shows whether it ships them together`;

/** README.md's "Order together": a line for each shop that prices two parts or more (not printed at home). */
function togetherLines(input: HandoffInput, orders: Order[]): string[] {
  const bySupplier = new Map<string, string[]>();
  for (const o of orders) for (const s of new Set(o.priced.map((x) => x.supplier))) bySupplier.set(s, [...(bySupplier.get(s) ?? []), o.part.line.id]);
  const together = [...bySupplier].filter(([, ids]) => ids.length > 1 && !orders.find((o) => o.part.line.id === ids[0])?.home);
  return together.map(([s, ids]) => {
    const ship = input.quotes?.lines.find((x) => x.lineId === `ship:${s}`);
    const phased = (input.quotes?.phases ?? []).filter((ph) => ph.lines.some((x) => x.lineId === `ship:${s}`)).length > 1;
    const quotedIds = ids.filter((id) => orders.some((o) => o.part.line.id === id && o.priced.some((x) => x.supplier === s && !!x.shopQuote)));
    return `${md(s)}: ${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}. Put ${ids.length === 2 ? "both" : "them all"} in one cart: ${oneCart(s, quotedIds, ids.filter((id) => !quotedIds.includes(id)))}.${phased ? " Sprue counts its shipping once an order." : ship ? ` Sprue counts its ${usd(ship.orderUsd)} shipping once.` : ""}`;
  });
}

/** fab/order/'s README.md. */
function readme(input: HandoffInput, orders: Order[]): string {
  const { slug, checks } = input;
  const flags = checks.checks.filter((c) => c.status === "flag" && (c.id.startsWith("print-") || orders.some((o) => c.lines?.includes(o.part.line.id))));
  const quotedIds = orders.filter((o) => o.priced.some((x) => x.shopQuote)).map((o) => md(o.part.line.id));
  const out = [`# The made parts of ${slug}, ready to order`, "",
    `\`sprue handoff ${slug}\` wrote this folder on ${input.written}. Run \`sprue status ${slug}\` before you upload. It removes this folder if anything it was made from has changed.`, "",
    "Every check passed first:",
    `- No engineer check fails (${checks.checks.length} ran).${flags.length ? ` ${plural(flags.length, "flag")} (${flags.map((c) => md(c.id)).join(", ")}) ${flags.length === 1 ? "is" : "are"} about the made parts: each ORDER.md lists ${flags.length === 1 ? "it" : "them"}.` : ""}`,
    "- Each part file is the export of cad/ as it is now, and one closed body (of the volume bom.json prices, where it gives one).",
    "- The whole product passes its check (system.json).", "",
    quotedIds.length ? `Sprue has uploaded and ordered nothing. ${and(quotedIds)} ${quotedIds.length === 1 ? "is" : "are"} priced from the shop's quote you got for ${quotedIds.length === 1 ? "its file" : "each file"}; Sprue asked no shop for a price. Sprue writes this folder whole and removes it when it is out of date. Keep nothing of yours in it.`
      : "Nothing has been uploaded, quoted or ordered. Sprue writes this folder whole and removes it when it is out of date. Keep nothing of yours in it.", "",
    "| Part | Folder | Made by | Material | How many | Upload | Sprue's price |", "| --- | --- | --- | --- | --- | --- | --- |",
    ...orders.map((o) => `| ${partCells(o).join(" | ")} |`), ""];
  const together = togetherLines(input, orders);
  if (together.length) out.push("## Order together", "", ...together.map((x) => `- ${x}`), "");
  const lapsed = input.quotes ? lapsedQuotes(input.quotes, input.written) : [];
  if (lapsed.length) out.push("## Quotes that ran out", "", ...lapsed.map((x) => `- ${md(x.supplier)}'s quote ${md(x.sku)} for ${md(x.lineId)} held until ${longDate(x.expires)}, before this folder was written. Ask ${md(x.supplier)} to quote it again and record the new totals, as ${md(x.lineId)}/ORDER.md says, before you order.`), "");
  const italy = italyOf(input);
  if (italy.length) out.push(...italyTable(input, italy));
  out.push("## Not here", "",
    `- The board. Its files are in pcb/order/, from \`sprue verify ${slug}\`.`,
    `- The bought parts. They are in production/order-list.csv, or run \`sprue bom ${slug}\`.`,
    "- A part bought to a spec sheet, such as a spring, a magnet or a motor. Sprue writes no request for a quote yet.",
    "- Drawings (PDF) and flat patterns (DXF). Sprue writes neither yet.",
    "- What Sprue can't land in Italy: a part with no price or printed at home; the courier's own fees; shipping where the quote counts none; and from outside the EU, a parcel over €150 (its duty at the parts' tariff rate, the VAT and any €2 handling fee), or one that may be over it. And the landed cost in any other country.",
    "- Each shop's own design rules. No check here reads them.", "",
    "## Shops left out", "", ...LEFT_OUT.map((x) => `- ${x}`), "", STOP, "");
  return out.join("\n");
}

/** One file of fab/order/: its bytes, and for a copy, the file in the product it is a copy of. */
export type Entry = { bytes: Buffer; from?: string };

/** fab/order/ as `sprue handoff` writes it from `input`, by path in the folder; order.json last. Reads the part files
 * and previews, so it throws when one can't be read. */
export function renderHandoff(input: HandoffInput): Map<string, Entry> {
  const files = new Map<string, Entry>();
  const orders = handoffLines(input.dir, input.bom).map((l) => orderOf(input, l));
  files.set("README.md", { bytes: Buffer.from(readme(input, orders)) });
  for (const o of orders) {
    const id = o.part.line.id, preview = `previews/${o.stem}.svg`, src = `fab/${o.stem}.${o.ext}`;
    const hasPreview = existsSync(join(input.dir, preview));
    if (hasPreview) files.set(`${id}.svg`, { bytes: readFileSync(join(input.dir, preview)), from: preview });
    const bytes = readFileSync(join(input.dir, src));
    files.set(`${id}/${o.upload}`, { bytes, from: src });
    files.set(`${id}/ORDER.md`, { bytes: Buffer.from(orderMd(input, o, bytes, hasPreview)) });
  }
  const record = { written: input.written, files: Object.fromEntries([...files].map(([p, e]) => [p, sha256(e.bytes)])) };
  files.set("order.json", { bytes: Buffer.from(`${JSON.stringify(record, null, 2)}\n`) });
  return files;
}

/** Sprue's price of each part as the command prints it once written: "top (macropad-top.stl, $6.00 at Craftcloud, an
 * estimate)". */
export function handoffSummary(input: HandoffInput): { id: string; text: string; priced: boolean; quoted: boolean }[] {
  return handoffLines(input.dir, input.bom).map((l) => orderOf(input, l))
    .map((o) => ({ id: o.part.line.id, text: `${o.part.line.id} (${o.upload}, ${priceWords(o)})`, priced: o.priced.length > 0, quoted: o.priced.some((x) => !!x.shopQuote) }));
}

// ---- what the product page and the website show of it (explore.ts) ----------------------------------------------

/** A part's row of README.md, as the product page and the website show it: plain text, not markdown. With the quote
 * split in two, `split` is how many order A and order B each buy of `n`. */
export type HandoffPart = { id: string; name: string; madeBy: string; material: string; n: number; split?: { a: number; b: number };
  upload: string; price: string; priced: boolean; quoted?: boolean };
/** A cart's row of README.md's "In Italy, in euros", as plain text. */
export type HandoffCart = { cart: string; parcel: string; figure: string; eu: string; outside: string };
/** What explorer.json carries of fab/order/: what `sprue handoff` would write now, from the product's files as they
 * are on the machine that writes it (the part files in fab/, and pcb/ through the whole-product check, as Inspect does)
 * and the checks as checks.json has them (a rules.ts edit with no `sprue check` after it is not seen), whether the
 * folder is there or not (explorer.json never names it; the product page adds that, page.ts). With `problems`, why it
 * would write nothing, and no parts. */
export type HandoffView = {
  problems: string[];
  parts: HandoffPart[];
  /** README.md's "Order together", a line a shop. */
  together: string[];
  /** README.md's "In Italy, in euros": the rate (pipeline/fx.json), a row a cart and the sentences under the table. */
  italy?: { usdPerEur: number; date: string; read: string; carts: HandoffCart[]; notes: string[] };
};

/** A README.md cell or line as plain text: md() undone. Each is text md() escaped, every backslash in it with the
 * character after it, and words of Sprue's own, which have none. */
export const plain = (s: string) => s.replace(/\\([\s\S])/g, "$1");

/** fab/order/ as the product page and the website show it, read from the product's files as `sprue handoff` reads
 * them, with `checks` as checks.json has them (undefined when there is none, which is a problem: the view can't run
 * the checks); undefined when no line is a printed, CNC or sheet-metal part. It never throws. */
export function handoffView(dir: string, bom: Bom, checks: Checks | undefined): HandoffView | undefined {
  const refused = (problems: string[]): HandoffView => ({ problems, parts: [], together: [] });
  // As `sprue handoff` and handoffStaleness do, a bom.json Sprue can't read is said first; and nothing here may stop
  // the page or explorer.json being written, so whatever throws is said as a problem.
  const shape = bomShapeProblems(bom);
  if (shape.length) {
    const made = Array.isArray(bom?.lines) && bom.lines.some((l) => !!l && typeof l === "object" && ["print", "cnc", "sheet"].includes(String(l.process)));
    return made ? refused(shape.map((p) => `bom.json: ${p}`)) : undefined;
  }
  try {
    if (!handoffLines(dir, bom).length) return undefined;
  } catch (e) {
    return refused([errorText(e)]);
  }
  // `sprue handoff` runs the checks itself; the view reads checks.json as `sprue check` last wrote it.
  if (!checks) return refused([`there is no checks.json, so Sprue can't tell whether the checks pass: run sprue check ${basename(dir)}`]);
  try {
    const problems = handoffProblems(dir, bom, checks);
    if (problems.length) return refused(problems);
    // Nothing the view says is dated by the folder (the rate's age and the import block are only in the files).
    const input = handoffInput(dir, "", checks);
    // As renderHandoff reads them, so each cell is the README's.
    const orders = handoffLines(dir, input.bom).map((l) => orderOf(input, l));
    const parts = orders.map((o): HandoffPart => {
      const [name, , madeBy, material, , upload, price] = partCells(o).map(plain);
      return { id: o.part.line.id, name, madeBy, material, n: o.buy ?? o.part.n, ...(o.split ? { split: o.splitBuy ?? o.split } : {}), upload, price, priced: o.priced.length > 0,
        ...(o.priced.some((x) => !!x.shopQuote) ? { quoted: true } : {}) };
    });
    const carts = italyOf(input), fx = input.fx;
    return {
      problems: [], parts, together: togetherLines(input, orders).map(plain),
      ...(carts.length ? { italy: { usdPerEur: fx.usdPerEur, date: fx.date, read: fx.read, carts: carts.map((x): HandoffCart => {
        const [cart, parcel, figure, eu, outside] = cartCells(x, carts).map(plain);
        return { cart, parcel, figure, eu, outside };
      }), notes: italyNotes(input, carts).map(plain) } } : {}),
    };
  } catch (e) {
    return refused([errorText(e)]);
  }
}

// ---- writing, and removing ------------------------------------------------------------------------------------

/** Removes fab/order/ (and a half-written one). Returns whether there was one. */
export function clearHandoff(dir: string): boolean {
  const there = existsSync(join(dir, "fab", HANDOFF_DIR));
  rmSync(join(dir, "fab", HANDOFF_DIR), { recursive: true, force: true });
  rmSync(join(dir, "fab", `${HANDOFF_DIR}.part`), { recursive: true, force: true });
  return there;
}

/** Writes fab/order/ whole: into fab/order.part/ first, then renamed into place; a half-written one is removed. Returns
 * the paths written, relative to fab/order/. */
export function writeHandoff(dir: string, files: Map<string, Entry>): string[] {
  const part = join(dir, "fab", `${HANDOFF_DIR}.part`);
  clearHandoff(dir);
  try {
    for (const [path, e] of files) {
      mkdirSync(dirname(join(part, path)), { recursive: true });
      writeFileSync(join(part, path), e.bytes);
    }
    renameSync(part, join(dir, "fab", HANDOFF_DIR));
  } catch (error) {
    rmSync(part, { recursive: true, force: true });
    throw error;
  }
  return [...files.keys()];
}

/** Why fab/order/ is not what `sprue handoff` would write now, or undefined when it is (or there is none): no
 * order.json, a file it is made from that is missing or doesn't parse (bom.json, checks.json; design.json, quotes.json
 * or request.json when there), a bom.json line Sprue can't read, a check that fails in checks.json, a made line's own
 * problem, a quote not of the files as they are, a whole product that fails its check, a folder Sprue would now write
 * otherwise (rebuilt with order.json's own date), whatever else `sprue handoff` would refuse on (handoffProblems), or a
 * file in it changed by hand. Each ORDER.md says a folder still
 * there is current, so whatever can't be tied to the parts as they are is a reason; it is quick to write again. A file
 * added to it is not a reason. A rules.ts edit with no `sprue check` after it is not seen. */
export function handoffStaleness(dir: string): string | undefined {
  const folder = join(dir, "fab", HANDOFF_DIR);
  if (!existsSync(folder)) return undefined;
  let rec: { written?: unknown; files?: unknown };
  try {
    rec = JSON.parse(readFileSync(join(folder, "order.json"), "utf8"));
  } catch {
    return "it has no order.json to tie it to the parts";
  }
  if (typeof rec?.written !== "string" || !rec.files || typeof rec.files !== "object" || Array.isArray(rec.files))
    return "it has no order.json to tie it to the parts";
  const was = rec.files as Record<string, unknown>;
  let input: HandoffInput;
  try {
    input = handoffInput(dir, rec.written);
  } catch (e) {
    return `${errorText(e)}, so it can't be tied to the parts`;
  }
  const shape = bomShapeProblems(input.bom)[0];
  if (shape) return `bom.json: ${shape}`;
  if (!Array.isArray(input.checks?.checks) || input.checks.checks.some((c) => !c || typeof c !== "object"))
    return "checks.json is not a list of checks, so it can't be tied to the parts";
  try {
    return staleness(dir, folder, input, was);
  } catch (e) {
    return `the parts can't be checked now (${errorText(e)})`;
  }
}

function staleness(dir: string, folder: string, input: HandoffInput, was: Record<string, unknown>): string | undefined {
  const failed = input.checks.checks.find((c) => c.status === "fail");
  if (failed) return `check ${failed.id} fails (checks.json)`;
  if (!handoffLines(dir, input.bom).length) return "bom.json has no printed, CNC or sheet-metal part now";
  const own = lineProblems(dir, input.bom)[0];
  if (own) return own;
  const quote = quoteProblems(dir)[0];
  if (quote) return quote;
  const whole = wholeProduct(dir, input.bom);
  if (!whole.ok) return `the whole-product check no longer passes on these parts: ${whole.detail}`;
  // And whatever else `sprue handoff` would refuse on now (a bought line's file that is not current, say), so the folder
  // is out of date whenever the page says why none would be written.
  const other = handoffProblems(dir, input.bom, input.checks)[0];
  if (other) return other;
  let now: Map<string, Entry>;
  try {
    now = renderHandoff(input);
  } catch {
    return "its part files or previews can't be read now";
  }
  now.delete("order.json");
  for (const path of new Set([...now.keys(), ...Object.keys(was)])) if (!now.has(path) || !(path in was)) return `the made parts changed (${path})`;
  for (const [path, e] of now) {
    if (sha256(e.bytes) === was[path]) continue;
    return e.from ? `${e.from} is not the file it was copied from` : `${path} would now say something else: the quantity, the spec, the price, the flags, the shops or pipeline/fx.json's rate changed since sprue handoff wrote it`;
  }
  for (const path of Object.keys(was)) {
    let held: Buffer;
    try {
      held = readFileSync(join(folder, path));
    } catch {
      return `${path} was removed or changed by hand since sprue handoff wrote it`;
    }
    if (sha256(held) !== was[path]) return `${path} was changed by hand since sprue handoff wrote it`;
  }
  return undefined;
}

/** Whether fab/order/ is there for the product page to name (page.ts; explorer.json never says, as git ignores fab/):
 * none, current (with the day order.json says it was written), or stale (handoffStaleness's why). It removes nothing:
 * `sprue status` does. */
export type HandoffFolder = { state: "none" } | { state: "current"; written: string } | { state: "stale"; why: string };
export function handoffFolder(dir: string): HandoffFolder {
  if (!existsSync(join(dir, "fab", HANDOFF_DIR))) return { state: "none" };
  const why = handoffStaleness(dir);
  if (why) return { state: "stale", why };
  // handoffStaleness has read order.json, and its date.
  const written = String((JSON.parse(readFileSync(join(dir, "fab", HANDOFF_DIR, "order.json"), "utf8")) as { written: string }).written);
  return { state: "current", written };
}

/** Removes fab/order/ when it is out of date (handoffStaleness). Returns why, or undefined. */
export function dropStaleHandoff(dir: string): string | undefined {
  const why = handoffStaleness(dir);
  if (why) clearHandoff(dir);
  return why;
}
