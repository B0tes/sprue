# File formats

All files are JSON in `products/<slug>/` unless noted. `?` marks an optional field.

- `request.json`: `{ slug, brief, product, units, region, budgetUsd?, mustHave: [], niceToHave: [], constraints: {} }`
- `design.json`: `{ slug, summary, architecture: [string], params: { name: number | string }, keyMap?: { "<key>":
  "<GPIO>" }, assembly: [string], estimates?: [string], costNotes?: [string] }`. `keyMap` says which GPIO each key's
  socket is wired to (`{ "K1": "GP10", "K2": "GP7" }`, the keys K1 to K<keyRows x keyCols>); a board with key sockets
  needs it, because the PCB audit checks the drawn nets against it. `costNotes` lists costs the quote leaves out (duty, shipping no
  page gives, consumables); the build plan prints them under its total. A param `firstArticleUnits` (fewer than
  `units`) splits the order in two: order A buys parts for that many units to build and check first, order B the
  rest and the spares. `estimates` lists, one sentence each, every number that isn't from a datasheet, a page
  or the CAD yet and where it came from ("bootselFromUsbEndMm, ledFromUsbEndMm: read off the Pico's board photo,
  not in its datasheet"); `view.html` and gate 1 show them before the design is accepted. `costNotes` and `estimates`
  are words for people, each a list of text, which the build plan and the page show and no check reads: `figure.mjs`
  and `cad/pcb.mjs` are handed `design` without them, and each copy `sprue faults` runs holds design.json without
  them, so adding, changing or taking out one leaves `faults.json` current (and `system.json`, which records only
  design.json's `params`). Product code that opens design.json itself (`cad/*.py`, `rules.ts`, a `cad/pcb.mjs` that
  imports `../design.json`) must not read them either; a number a check, the figure or the board needs goes in
  `params`. Two params the built-in checks read on any product: `usbBudgetMa`, for a product powered from a USB port,
  the mA that port gives (500 for a USB 2.0 device such as a Pico once the host configures it, and no more from a USB 3 port; 900 only
  for a device that connects at USB 3 SuperSpeed; 1500 or 3000 from a USB-C port only where the source advertises
  it), which `usb-power` holds the BOM's current to (with the supply's own output and the input's rating where
  lines give them, the lowest), and `requiredRoles`, the roles of the parts it can't work
  without, separated by commas (`"controller,co2-sensor,display,usb-cable"`), which `bom-roles` finds in the BOM (a
  keypad with none is held to a keypad's roles: a keypad has lines with role `switch` and `keycap`, or gives its key
  grid, `keyRows` with `keyCols` or one of them with a switch or keycap line, so a key grid whose BOM lost its keys is
  still one).
- `bom.json`: `{ slug, units, lines: [{ id, name, shortName?, role, process: "buy"|"pcb"|"print"|"cnc"|"sheet",
  qtyPerUnit, spares?, qtyPerBatch?, spec: {}, mpn?, alternates?, file?, notes?, pin?: { supplier, sku? } }] }`.
  The batch needs `qtyPerUnit x units + spares` pieces of a line. `qtyPerBatch` is for one thing the whole batch
  shares (a wire set, a tube of glue): it replaces `qtyPerUnit x units`, and `qtyPerUnit` may then be 0.
  `shortName` is what the figure's readout calls the part ("Hot-swap socket"); the parts list keeps `name`.
  A line that draws power gives `spec.currentMa`: the most one piece draws, in mA (its datasheet's maximum or peak);
  for a part whose draw swings with what it puts out (an audio amp), its average at full output, as Ponder's amp
  gives, its peaks then held by a rule of the product's own; or 0 for one that draws nothing of its own (a cable, a
  connector). `usb-power` adds `currentMa x qtyPerUnit` over
  those lines (spares aside) and reads each as drawn from the supply as it is: a ceiling for a part behind a linear
  or buck regulator, but not behind a boost converter, which draws more than it gives, so give the converter's own
  `currentMa` what it takes in beyond what its parts draw (its input current less their draw), and each part its
  own draw, which `rail-current` holds to what the converter gives. A line gives the voltage it runs from in `spec.supplyV` (3.3, or its maker's
  range, as "1.8-5.5"), and a bought part or a board that puts a voltage out for other parts (a regulator, a Pi's
  3.3 V pin) gives each in `spec.railV` (3.3, or "3.3/1.8") and the most it gives other parts, in all, in `spec.railMa`
  (or `spec.railA`); a part may name the line whose rail feeds it in `spec.fedBy` (its id). All are read by
  `supply-voltage` and `rail-current` below; each says the line draws current, so its line gives `currentMa` too. A bought line or a board (`process` buy or pcb) draws current when its role is
  `controller` or its spec gives a current, a voltage or a power: a key that ends in its unit after a lowercase
  letter, a digit or `_` (`Ma`, `V`, `W` or `Vf`, as `peakMa`, `supplyV`, `outputW`, `ledVf`), or in `MA` or `mA`
  (`maxMA`, `peak_mA`), the bare key `mA` or `mW`, a key that ends in `A` with a figure in amps (`stallA: 1.2`,
  `peakA: "1.5 A"`, but not `endA: "USB-C"`), or a key named for one (`maxCurrent`, `supplyVoltage`, `powerDraw`,
  `inputPower`, but not a lens's `power`); or it says how it is wired in (`vf`, `mcu`, `soc`, `gpio`, `i2cAddress`,
  `connector`, `header`, `fedBy`). Such a line fails the check with no `currentMa`. A printed, machined or sheet part draws
  none, whatever its spec says, and what gives the product its power is told by its role, `power-supply`,
  `power-input` or `battery`, never by its fields. The line with role `power-supply` (a wall adapter, a supply
  module) gives what one piece puts out in `spec.outputA`, in A (3 for a 5 V 3 A adapter), or `spec.outputMa`, which
  `usb-power` holds the draw to, and a supply module the input feeds (a buck or boost converter) its DC input voltage
  in `spec.inputV` (12, or "4.5-28 V DC"); the line with role `power-input`, the part the power comes in by (a USB-C receptacle
  or breakout, a barrel jack), gives what its maker rates one piece to carry, for it and the board it is on, in
  `spec.ratingA` (3 for a 3 A breakout) or `spec.ratingMa`, which `usb-power` holds the draw to as well (its carrying
  rating, not a page's "up to 1.5 A" about its CC resistors, which only the source's advertisement sets). A USB-C
  input (its `spec.connector` says USB-C or Type-C, which alone decides where given; with no connector, its name
  does, or it gives `spec.cc` or `spec.pdV`; a Type C that says plug, cord, Europlug, CEE, mains, AC, EU, IEC or
  Schuko is a Europlug, unless the line gives `spec.cc` or `spec.pdV`) says what is on its CC pins in `spec.cc`: "Rd"
  where a 5.1 k runs from each CC pin to ground, one resistor per pin ("Rd" or the figure alone, or its maker's words
  with the 5.1 k that say it is on each pin, as "5.1 k on CC1 and CC2", "5k1 on each CC pin" or "5.11 k per pin";
  words that doubt it, say it isn't fitted, leave a pin empty, share one resistor between both pins or put it on one
  alone are not Rd), or "none" (the whole field: "none", "no resistors", "nothing", "open"); or, with a power delivery
  controller or trigger, the fixed voltage it asks for in `spec.pdV` (9; 5 to 48, and 4.5 and up is read as 5) and
  the current in `spec.pdA` or `spec.pdMa` (read as 3 A, what a standard cable carries, where it gives none). A USB-C
  supply says USB-C in its `spec.connector`, or in its name (not an A-to-C cable's; a bare "Type-C" connector says no
  more than the name), and gives every fixed voltage on its label in `spec.outputV` (5.1, or "5/9/15/20"; a
  programmable range beside them, as "PPS 3.3-21 V", is not read as one). A line bought by the batch (`qtyPerUnit` 0) is one only when it is
  the controller or gives a current (a `currentMa` other than 0, or a key for a current as above; a voltage rating
  alone, as a wire set's 300 V, isn't one), and then fails, since nothing counts it in a unit. A part with a radio
  gives `spec.radio` (`"2.4 GHz Wi-Fi + BT 4.2, on board"`), which `standards` reads; leave it out of a part with
  none (a value that starts with none, no, not, n/a, false, 0 or `-` is read as none too).
  `mpn` is the part the design means, and `alternates` the other parts it may be bought as, each a part number with
  any words after it ("Adafruit 5190 (SCD-41, same board)"); `mpn` is text and `alternates` a list of texts. `sprue
  source` holds every offer's `mpn` to them by part number alone. A part number is a word with a letter and a digit
  (SC0915, DEV-14809) or three or more digits (5187), case and the marks inside it ignored; a maker's name, a size,
  a thread, an amount, a value, a chip package, a standard (ISO 7380) or a date is none. Each text counts by its
  first part number, so the words after it are a comment: "5187 SCD-40" is the part "Adafruit 5187", while "SCD-41"
  is not the alternate "Adafruit 5190 (SCD-41, same board)". An offer of neither the line's part nor an alternate
  is dropped; one of an alternate is kept and flagged, and the quote and the build plan say when they buy it. A line
  whose `mpn` holds no part number ("Satco brass lock nut") can't have its offers checked, and gate 3 flags it.
  `pin` is written by `sprue pick`: the quote then buys that line from that shop even if another is cheaper.
  A `cnc` or `sheet` part, and a print in metal not made at home, has no published rate to price it by: it is priced
  only from a shop's quote for its file that a person recorded in catalog.json (`shopQuote`, below), so a product with
  one passes gate 3 once that quote is recorded. Its `process` stays as it is.
  A print line can be pinned by hand to a print service by its name (`{ "supplier": "Craftcloud" }`), or to the
  user's own printer with `{ "supplier": "home" }` when the request says they have one. The quote then buys it
  from "Home printer": `volumeCm3 x gPerCm3` grams at `usdPerKg` from catalog.json `filament`, with no shipping.
  Without a `filament` entry for its material the line has no price.
- `catalog.json`: `{ shipping: { "<supplier>": usd }, shippingFirstArticle?: { "<supplier>": usd },
  shippingRead?: ["<supplier>"], shippingBasis?: { "<supplier>": text }, shippingVat?: { "<supplier>": "excluded" | "included" | "not stated" }, shippingUsdPerEur?: { "<supplier>": number }, shippingVia?: { "<supplier>": text }, shipsWith?: { "<supplier>": "<fab>" }, filament?: { "<material>": { usdPerKg,
  gPerCm3, url, capturedAt, densityUrl?, leadDays? } }, offers: { "<bom line id>": [{ supplier, sku, mpn?, url,
  packSize?, priceBreaks: [{ qty, unitUsd }], stock: number | "in stock" | "unknown", leadDays, source: "snapshot",
  capturedAt: "YYYY-MM-DD", note? }] } }`. A key starting with `_` (such as `_note`) is a comment the commands skip.
  Any other field the file does not list here, or a price, quantity, lead time or charge that is not a number, is a
  problem `sprue validate` names, and the commands that price refuse the file until it is fixed (a misspelt
  `unitPrice` was read as nothing, and the total came to $NaN). `note` is what the offer's page said that the
  fields don't hold.
  - A shop's quote for a CNC, sheet-metal or metal-printed part goes under that part's id as an offer with
    `shopQuote: { part, sha256, spec, currency: "EUR" | "USD", usdPerEur?, vat: "excluded" | "included" | "not stated",
    expires: "YYYY-MM-DD" | "not stated", shipsFrom?, readFor? }` and a `shopTotal` on each price break: the shop's total for that `qty`, over 0, before shipping, in its currency, as
    its page showed it for an address in Italy, since a total with VAT may hold the VAT of the country it is for (leave the
    offer out until the shop has quoted). `readFor` is the country of that address, in English: `sprue validate` refuses
    any but Italy, as a shop may also choose its partner and shipping by the address. Recorded, a total with VAT holds
    the VAT charged for Italy, whichever rate that is; left out, the hand-off takes it as read for an address in Italy,
    and from a seller in another EU country whose own rate the parcel may carry as read for one in Italy or in the
    seller's country, so its high figure from inside the EU puts Italy's 22% in place of the seller's rate, where a
    recorded Italy keeps the price as it is in both figures. Either way it says which. A price the hand-off counts as
    not saying whether it holds VAT (Craftcloud's from either side of the border) counts so with an address too. `unitUsd` is `shopTotal x usdPerEur / qty` (x 1 for dollars), to half a cent; `sprue validate`
    gives the figure to write. `part` is the part's STL (`fab/<part>.stl`), `sha256` its bytes and `spec` the line's
    bom.json `spec` as the shop priced it; the part's `ORDER.md` (`sprue handoff`) prints all three. Its `source` is
    `snapshot`, or `estimate` for a price the shop calls a reference; it takes no `packSize`. The quote reads such an
    offer only for the line's own STL and its spec as it is now, from the pinned shop when the line has a `pin`, and
    only for a count the shop quoted that covers the order (never one worked out from another count); it prices at the
    shop's total times the recorded `usdPerEur`. With quotes from more than one shop, it takes the shop that makes the
    whole order cost least, each shop's shipping counted. The gates, `sprue quote` and `sprue handoff` hold the quote
    to the STL's bytes wherever `fab/` is there: the STL, not the STEP a CNC or sheet-metal part is uploaded as, since
    the STEP holds the time of export and changes on every export. A quote's shop with no `shipping` figure stops the
    quote as any other does; a shop whose total holds shipping takes 0. The hand-off's euro figure for a quote in euros is
    the shop's own total, and a cart's shipping is in euros at the rate `shippingUsdPerEur` records for its shop or, where it records none, at its quotes' rate where they are all in euros at one rate, beside a line at Sprue's rate too (at the ECB's otherwise); the cart lands
    by its shop's rule (`QUOTED` in `landed.ts`) and each quote's `vat` (Craftcloud's as not saying, unless its quotes say where its partner ships from), as "In Italy, in euros" below says.
    `shipsFrom` is the country a Craftcloud quote says its partner ships the part from, in English ("Germany", "China"),
    for every total it records, or, where its totals are from partners in different countries, one for each count it
    says one for, keyed by that price break's `qty` (`{"4": "Germany", "37": "China"}`: the order takes its count's,
    and a count left out does not say), left out where it says none (a word for no one country, such as "not stated", "EU", "Europe" or a region `landed.ts`'s `NOT_A_COUNTRY` lists,
    such as "Scandinavia", is refused): where every line of a Craftcloud cart
    is priced from a quote naming a country, all in the EU or all outside it, the hand-off lands the cart from that
    side (a name not on `landed.ts`'s `EU_COUNTRIES`, or its `EU_ALIASES` such as the Czech Republic and Holland,
    counts as outside the EU, a region that list does not hold too, which `sprue validate` notes, so a misspelt
    member state is seen; partners in two
    countries outside it ship apart, so that cart lands as a parcel from each country, each with its own €150 line and
    items). A Craftcloud line riding in another shop's parcel (`shipsWith`) is read by its own
    quote's country alone. Of another shop's quote, nothing reads it, and `sprue validate` notes that. Where the count a shop's quote prices (of those that
    cover the need, the one with the lowest total) is more than an order needs, as one order or as orders A and B, the
    part's `ORDER.md` says to order that count for that price, at that shop.
    Example: `{ "supplier": "Weerg", "sku": "Q-2026-118734", "url": "...", "priceBreaks": [{ "qty": 41, "shopTotal":
    471.5, "unitUsd": 12.83975 }], "stock": "unknown", "leadDays": 9, "source": "snapshot", "capturedAt": "2026-11-16",
    "shopQuote": { "part": "fab/bracket.stl", "sha256": "<64 hex>", "spec": { "material": "aluminium 6061-T6" },
    "currency": "EUR", "usdPerEur": 1.1165, "vat": "excluded", "expires": "2026-12-16" } }`.
    Its `capturedAt` is the day the quote was read and `expires` the last day its page says it holds (or "not
    stated"), each a day on the calendar, the last not before the first. Past that day the quote still prices the
    part, as its file is the same, and its price's basis says how long it holds; `sprue quote`, `sprue status` (of a
    current quote), `sprue accept` at Source and Build and `sprue handoff` read the clock and say the quote ran out (a
    ⚑, never a failure), and the hand-off's `ORDER.md` and README say so when it ran out before the day they were
    written.
  - `mpn` is the part number the page gives. An offer whose `mpn` is neither the line's nor one of its `alternates`
    (by part number, as above) is dropped as another part ("3203" is "Adafruit 3203"); an offer with no part number
    in it is kept and flagged, since nothing holds it to the line's part. `sprue pick` refuses an offer the source
    stage drops.
  - Shipping: `shipping` is one flat charge per shop. `shippingRead` lists the shops whose charge you read from
    their published rates, or, for a shop with a shop's quote for a made part, at its checkout (its `shippingBasis`
    then says for which address and on which day, and with orders A and B the figure for each). Every other charge is
    an estimate, and the quote, the order list and the page mark it
    so. `shippingBasis` says where each figure came from ("ESTIMATE. No rate published. Stand-in: USPS Ground
    Advantage retail, 1 lb, Zone 8, from USPS Notice 123, read 2026-10-13"). `shippingVat` says, for a shop in
    `shippingRead` with a shop's quote, whether the figure its checkout showed holds VAT ("included" or "excluded";
    "not stated", or no entry, where it did not say): the quote's `ship:<shop>` line carries it as `vat`, and the
    hand-off's figures into Italy take the shipping so (see "In Italy, in euros"). `shippingUsdPerEur` gives, for such
    a shop whose checkout showed euros, the dollars to the euro you converted them at (`{ "Weerg": 1.1165 }`, between
    0.5 and 2): the quote's `ship:<shop>` line carries it as `usdPerEur`, and the hand-off takes the euros back at it,
    for orders A and B alike, where without it it takes the rate recorded with the shop's quotes where they are all
    in euros at one rate, else the ECB's. `shippingVia` names, for such a shop, the shipping service its checkout ships
    the order by, as it names it (`{ "JLC3DP": "EuroPacket" }`, one entry for orders A and B, so it is left out where
    their checkouts name different services): where the shop's quote
    prices a made part in the order, the quote's `ship:<shop>` line carries it as `via` and its basis says it, and a
    JLC3DP cart priced from its quote whose parcel goes by EuroPacket, which JLCPCB's FAQ (which JLC3DP's notice points
    to) names under its DDP option and says incurs no €2 handling fee, counts as shipping DDP: no fee in either figure
    from outside the EU, and the duty with VAT at both ends (over €150, the words say JLC charges the duty, the VAT
    and the courier's fee at its checkout); for JLC3DP, `sprue validate` notes any other service, as the figures then
    count the fee, and asks for just "EuroPacket" (compared by its letters alone, whatever its case or spaces), as
    Sprue reads that name only. Said of a shop not in
    `shippingRead`, whose figure is an estimate, or with no offer holding a `shopQuote`, nothing reads any of the three,
    and `sprue validate` notes it. `shippingFirstArticle` is a shop's
    charge on the small order A, when it differs. `shipsWith` names a shop whose parts travel in a fab's parcel
    (`{ "JLCMC": "JLCPCB" }`: JLCMC's parts ship with a JLCPCB board order). When that fab makes a line in the
    order, the shop adds no shipping and the build plan says to check out with the fab; otherwise its own
    `shipping` counts. A shop that makes a part rides the same way (`{ "JLCCNC": "JLC3DP" }`), and the part's
    `ORDER.md` says to check out with the fab. A shop rides whole: every line of it, bought or made, is in the fab's
    parcel (not where its own shipping is a known 0, which riding saves none). A fab can ride in another's parcel
    in turn, and its riders then count in that one; a shop riding with itself, or round a loop, has no parcel, and
    the catalog's checks refuse it. The quote also tries moving a made line to that fab when the saved
    shipping outweighs the fab's higher price for it, counting the move only where a line then rides with the fab
    (where no made line rides there and the cheapest bought lines leave none riding either, it buys the cheapest mix
    with one riding there, and `quotes.json` names the fab, `needsRider`). A plastic print goes to the print service where the order costs least with each shop's shipping
    counted: for each set of the services, each print takes the cheapest of them for it (one moved to such a fab stays there), and
    each service of the set that a shop selling or making a line here rides with is given a print of its own as well, the prints costing least extra in all. For parts priced from shops' quotes, in each set of the quoting shops it tries, every such fab there is given a
    part of its own, the parts costing least extra in all, and where a line moves to a fab, a quoting shop of the set
    that rides with it is given one too. Past eight quoting shops it first tries each shop added to the cheapest
    shops, and each with them for the parts it did not quote (each one and each two of those fabs given a part), then
    every set whose orders could cost no more than the cheapest found, each found by a branch and bound search and
    given all of its fabs' parts at once (where a price or a shipping figure is not a number of 0 or more, only those
    first sets). So with quoting shops each with a `shipping` figure, that search ending within its limit (else
    quotes.json's `setsCut`), and up to twenty shops selling the bought lines (past that, the search for their shops drops one at a time while it helps),
    the quote is the cheapest, to within a cent a line, of every way to give each such part to a shop
    that quoted it, each plastic print to a service that prints it and each bought line one of its offers, its boards placed as the quote places them (at the fab cheapest for
    each, or moved to such a fab): ways are compared on their totals with each line rounded to the cent, and the
    bought lines' shops chosen on their prices before rounding. The bought lines' shops are the cheapest mix with each shop's shipping weighed
    as the total counts it: none for a shop a made line in the order already pays (not a board fab, whose shipping is
    in the board's price) or riding in a fab's parcel, and a print service's `rates.json` figure where it has none. Fees and minimums (a small-order fee, a minimum order) go in `design.json` `costNotes`.
    A shop the order buys from with no `shipping` figure would count as $0: the quote names it (`noShipping`) and
    exits 1, as `sprue all` does, and the source and build gates and `sprue package` refuse until it has one (0 for
    a shop that ships free). `sprue validate` notes every shop with offers and no figure.
  - `priceBreaks[].qty` is in pieces, not packs: a 10-pack sold from 5 packs up is `{ qty: 50 }`. `unitUsd` is
    per piece, not per pack.
  - A shop's order multiple goes in `packSize`: "multiples of 10" on a pack of 4 is `packSize: 40`.
  - A number in `stock` is pieces on hand: an offer with fewer than the batch needs is dropped, and
    `sourcing.json` notes it. A page that says "ships on <date>" (a backorder) gives `stock: "unknown"`, with
    `leadDays` counted to that date plus transit, so the quote can still use it; `stock: 0` keeps it out.
  - `leadDays` is days until the part arrives, transit included.
  - `sku` is the shop's order code, which may be followed by the product's name ("4955 Kailh Clicky White"). With
    no code on the page, use the name alone. Leave the pack size out: that is `packSize`.
  - `filament` prices prints pinned to the user's own printer (`bom.json` `pin`), read from a spool's page and the
    material's datasheet.
- `reference/reference.json` (optional, for scoring): `{ slug, source: url, units, roles: [{ role, spec, qtyPerUnit }],
  batchUsd: { low, high, basis } }`
- `reference/faults.json` (optional, for `sprue faults`): `{ slug, note?, faults: [{ id, area, fault, edit, expect }],
  known: [{ problem, why }] }`. Each fault breaks a copy of the product in one way: `area` is mechanical, pcb, bom or figure;
  `fault` says what it breaks; `edit` is `[{ file, set?, delete?, replace?, copy?, after?, optional? }]`: in any file
  `replace` is `[{ from, to }]`, each `from` found exactly once in the file as it stands; then in a JSON file `set`
  maps a path such as `params.caseWallMm` or `lines[id=sw].qtyPerUnit` to its new value and `delete` lists paths (each
  path there already, so a misspelt one fails rather than adding a field nothing reads); or, alone, `copy` names
  another file of the product whose bytes the file takes (`{ "file": "fab/top.stl", "copy": "fab/bottom.stl" }`).
  `after` (`cad`, `verify` or `validate`) makes the edit once that step has run, before the next, rather than before
  the first: a file the run writes (`fab/`, `pcb/`, `checks.json`...) is only there then, and an edit of it before
  would be undone, so such an edit needs `after`, and the last step that writes the file: `cad` for a part's export,
  `verify` for a board's files (`sprue cad` and `sprue verify` both build the board), and none for what `sprue all`
  writes (`checks.json`, the quote, the score). Every file an edit wrote is held as the edit left it through the
  steps after: one a later step writes again (a `firmware/code.py` that `sprue pcb` wrote, a Gerber edited after
  `cad`) stops that fault as not put in ("the fault was undone by sprue verify ..."), not as one the gates missed.
  `optional: true` skips the edit when the product has no such file (`offers.digikey.json`); a fault none of whose
  edits, before or after any step, was made is not run. An edit with any other key, a path out of the product, or one
  that changes nothing, is refused, since its copy would be the clean one and read as a fault the gates missed. `expect` lists
  the words (a part such as `ins1`, a line, a param) one of which a problem must name to catch it: a problem any gate
  writes to its file (`checks.json`, `system.json`, `pcb/`, the score), validate's list, a BOM print `cad` says it did not build, a command's
  error line, or one the figure prints in its part of `sprue all` (a line neither drawn nor hidden, a part drawn with
  NaN), which it writes to no file. `known` is the
  problems the clean design really has, each with why: they are not false alarms.
- `rules.ts` (optional): plain TypeScript, no imports needed.

  ```ts
  export const rules = [
    {
      id: "lamp-power",
      title: "The lamp's draw fits its supply",
      scope: "assembly", // "part": one part on its own; "assembly": the parts together
      needs: ["lampMa", "supplyMa"], // the design params it reads: fails "Can't run" without them all
      holds: ["lamp", ["power-supply", "battery"]], // optional: runs only where the BOM has a lamp and a supply
      run: ({ p, bom }) => ({
        status: p.lampMa * 1.5 <= p.supplyMa ? "pass" : "fail", // or "flag" for a human decision
        detail: `${p.lampMa} mA (x1.5 margin) vs ${p.supplyMa} mA`,
      }),
    },
  ];
  ```
  `bom.lines` is the BOM's lines, so a rule can count parts by `role`. A rule also gets the wall checks' own
  helpers: `walls([{ name, mm, from, parts, fastener?, optional?, many? }], { skins?, of?, none? })` holds printed
  walls as `print-walls` does (`from` the params a wall is worked out from, `parts` the lines it is in, `of` the
  printed lines the rule answers for, every one unless it says, each one no wall is in named for a person, `none`
  what it says when none of them is printed), `printed(...roles)` is the printed lines with those roles, and
  `PRINT_WALLS`, `FASTENER_WALL_MM` and `printProcess(line)` are the tables and the read of a line's process they
  use. A rule with the id `print-walls` that holds the product's walls this way replaces the built-in, and with it
  the keypad's walls, so a keypad's rule names those too; one under another id leaves the built-in's flag for the
  parts it doesn't hold. One with the id `print-skins` holds floors, roofs and plates with `{ skins: true }`. Ponder's
  `rules.ts` holds all six of its printed parts with the two: each wall, web, ring, boss and skin its CAD draws from
  params, worked out from those params, and in its detail, for a person, the walls its CAD draws from numbers of its
  own, which no rule can hold until they have params.
  `scope` says which gate holds the rule:
  `"part"` for one part on its own (a wall, a pin count, a lens, a standard), which the design gate holds, and
  `"assembly"` for the parts together (a stack-up, a fit, a gap, the current one part draws from another, the product
  tipping), which the inspect gate holds; every gate from Inspect's on holds both. A rule with no `scope` is read as
  part, and `sprue check` names it in one line; a `scope` that is neither fails as `rules:<id>:scope`. The built-in
  rules (their ids are in `checks.json`) are the keypad's, but for `print-walls` and `bom-roles`, which run on any
  product, `usb-power` and `standards`, which run on any product something in the BOM powers, `supply-voltage`, which
  runs on any product whose parts give `spec.supplyV`, and `rail-current`, which runs on any product where a bought
  part or a board other than a battery gives `spec.railV`. `holds` names the
  parts a rule holds, each a BOM role or a list of roles any one of which will do: the rule runs only on a product
  whose BOM has a line for each, and is skipped on any other, whatever its params, with the first it has none of in
  `skipped` (`bom.json has no line with role feet`); where it runs, any of its `needs` design.json lacks fails it
  ("Can't run", naming them, or with none, naming the parts). A rule with no `holds` is skipped where design.json has
  none of its `needs`, and fails with only some; a `holds` that is empty or isn't roles fails as `rules:<id>:holds`. Each of the
  keypad's own holds a keypad (lines with role `switch` and `keycap`, or design.json's key grid: `keyRows` with
  `keyCols`, or one of them with a switch or keycap line) and names the other parts it holds, so no param named as
  the keypad names it pulls one in but the key grid, which makes a product a keypad: `key-count` the keypad alone (so
  a key grid whose BOM lost or renamed its keys fails it), and each of the others its keys too, a line with role
  `switch` or `keycap` (so a grid of other buttons runs none of them; one that isn't a keypad at all gives
  `requiredRoles` and drops `key-count` in `rules.ts`): `gpio` a `controller`, `mx-plate` the plate (a `case-top`,
  the keypad's lid, or a line with role `plate`), `keys-on-pcb` a `pcb` (role `pcb`, or where no line has it, one
  whose process is pcb that isn't a plate or case, in a rule's `holds` too), `controller-zone` a controller and a pcb, `usb-reach` a pcb, a controller and a case-top or `case-bottom`,
  `lid-headroom` a controller and a case-top, `socket-headroom` a `switch-socket` and a case-bottom,
  `screw-engagement` a pcb, a case-bottom, a `fastener-screw` and a `fastener` (the insert), `insert-depth` a
  fastener and a case-top, `holes-clear-keys` a pcb and a case-top, `feet-clear-heads` a case-bottom, `feet` and a
  fastener-screw, and `print-skins` a case-top or case-bottom (a printed lid's plate and skin over the controller,
  which it can't run without, its skin over the inserts where it has them, and the tray floor where design.json gives
  `trayFloorMm`). The board has screw holes where a line has role fastener-screw or design.json gives `holeInsetMm`
  or `holeKeepoutMm` (the board's code drills them by `holeInsetMm`), whatever the BOM calls the screws:
  `controller-zone` holds the controller clear of them only then, and `holes-clear-keys` is skipped on a board with
  none. Of scope part are `bom-roles`, `key-count`, `gpio`,
  `mx-plate`, `keys-on-pcb`, `print-walls`, `print-skins` and `standards`, and of scope assembly `controller-zone`,
  `usb-reach`, `lid-headroom`, `socket-headroom`, `screw-engagement`, `insert-depth`, `holes-clear-keys`,
  `feet-clear-heads`, `usb-power`, `supply-voltage` and `rail-current`. A product is powered when a line has role `controller`, `power-supply`,
  `power-input` or `battery`, or draws current as `spec.currentMa` above says, or design.json gives `usbBudgetMa`;
  `usb-power` and `standards` are skipped on any other product, with that reason in `skipped` (`standards` too on a
  product whose only sign of power is `usbBudgetMa`, since it doesn't make a bracket electrical). `usb-power`
  is skipped too on a product a battery powers where nothing says a USB port does (no line with role `power-supply`
  or `power-input`, none whose role, name or `spec.connector` names USB, and no `usbBudgetMa`). `usb-power` sums the
  lines' `spec.currentMa` and holds the total, with a 1.25 margin, to what powers the product: the output of its
  line with role `power-supply` (`spec.outputA` or `spec.outputMa`), the rating of its line with role `power-input`
  (`spec.ratingA` or `spec.ratingMa`), `usbBudgetMa`, or the lowest of those given, naming the others beside it
  (each of them where two or more are the same). Each line's `currentMa` is read as drawn from that supply at its
  `spec.outputV`, or through the input where there is no supply, so a part behind a regulator gives the current at
  the regulator's input. More inputs than one (two lines, or a line of `qtyPerUnit` 2) are read as either one
  powering the product (a USB-C port or a barrel jack), so each piece carries all it draws and the lowest rating
  holds, and where a rating holds the check says so. The input is read as carrying what the supply gives, as where
  an adapter plugs into it; where the supply is a module the input feeds (a buck or boost converter, whose
  `spec.inputV` is DC: it doesn't say AC, every figure in it is under 60 V, and not all of them are its `outputV`'s),
  what comes in is what the module draws in, which the check doesn't work out yet, so the input is not read and the
  check says so. A USB-C input is held to its contract too, the most a USB-C source gives it (the Type-C spec's
  tables, as ST's AN5225 and Microchip's AN1953 copy them): on Rd alone, 3 A at 5 V (Type-C Current 3.0 A, the most
  without power delivery), named where it is under the input's rating or there is none; and since Rd alone can't
  read whether a source advertises 3 A, 1.5 A or default USB power (500 mA for USB 2.0 once a host configures it,
  100 mA before, which the check doesn't hold), a draw over 500 mA, up to
  the 3 A over which it fails, is flagged, naming the input: a laptop's port or a weaker charger may give less, so
  load-test the first unit on the supply it ships with, or give the input a power delivery controller. With one, what
  it asks for (`spec.pdA`, or 3 A without it) at `spec.pdV` holds the same way; over 3 A is flagged, as only a 5 A
  e-marked cable carries it and the power delivery rules require it of a charger only at 20 V, above 60 W, at EPR's
  28, 36 and 48 V, and from 15 V up by an EPR charger's adjustable supply (AVS); and over 5 A, a `pdV` under 4.5 or
  over 48 V, or a `pdV` or `pdA` that isn't a bare number over 0, fails. The supply that plugs into the input (the one
  supply line, where it isn't a module the input feeds and says USB-C, or every input is USB-C) gives an input held to
  a contract only the voltages its `outputV` lists (a current, a power or a version beside them is not one): every
  USB-C source offers 5 V, so one that lists no 5 V figure (4.5 to 5.5) can't run for an input getting 5 V (on Rd
  alone, or asking 5.5 V or less), as its `outputA` isn't its 5 V current, nor for a controller asking for a voltage
  it doesn't list; one that lists 5 V but not what a controller asks for (within 5%, or 4.5 to 5.5 where it asks for
  5.5 V or less) fails; one that gives only a range, or lists no voltage, can't run; and one that gives no `outputV`
  can't run for a controller asking more than 5.5 V. Where the supply that plugs in gives what a controller asks over
  20 V, past where 20 V is within 5% of the ask (about 21.05 V), it gives it only by EPR, over an EPR cable (e-marked
  for 50 V and 5 A), to a controller that asks for EPR mode, and a voltage that isn't one of EPR's fixed 28, 36 and
  48 V only by its adjustable supply (AVS), to a controller that asks for AVS too, which is flagged. Where no supply
  in the BOM plugs into the input (in front of a module the input feeds and beside a battery too), a controller asking
  more than 5.5 V is flagged with the charger it takes, by the power delivery power rules (TI's SSZTB41 gives the
  voltages to 20 V, ST's AN5225 their currents, USB-IF's PD 3.1 announcement EPR's voltages, TI's SLYP853 their
  currents and AVS, and GRL's PD 3.1 notes the EPR cable and mode): a USB-C charger has to offer 9 V only where it is
  rated over 15 W, 15 V over 27 W and 20 V over 45 W, and on an EPR charger, over an EPR cable and to a controller
  that asks for EPR mode, 28 V over 100 W, 36 V over 140 W and 48 V over 180 W, each at up to its rating over the
  voltage (3 A at most, and up to 5 A at 20 V above 60 W, over a 5 A e-marked cable, and at EPR's), so the input needs
  one rated over that and for what it asks (9 V at 2 A, 18 W), each voltage read as a supply that lists it is (within
  5% of what the controller asks); a voltage the rules don't oblige (12 V, within 5% of none of those) is flagged as
  many chargers don't offer it, and over 3 A as none is bound to give it under 15 V, and from 15 V up to under 20 V
  only an EPR charger, by its adjustable supply (AVS), which it must give from 15 V up to its top voltage at up to its
  rating over the voltage (5 A at most), over an EPR cable, to a controller that asks for EPR mode and AVS (its fixed
  15 V stays at 3 A); and over 20 V a voltage EPR doesn't fix (24 V) comes only by that adjustable supply. With no
  `spec.pdA` the ask is read as 3 A, the most over a 3 A cable, which gives nothing that only EPR gives (past about
  21.05 V). The charger is asked for in the BOM where no supply is there, and on the product where one is, as the
  check holds the draw to one supply, and beside a battery reads a supply as plugging into the input only where it is
  the one supply line, isn't a module the input feeds, says USB-C and lists 5 V (another there, as a charger module,
  is the cell's own charger, and a USB-C input with nothing on its CC pins is flagged beside it, not failed). Where
  another input (a barrel jack) takes a supply that lists voltages, none the contract's (a 12 V adapter), the draw is
  read at its voltage and the contract isn't held, which the check says. The CC pins are read beside a battery and in
  front of a module too, where the contract isn't: a USB-C input with nothing on them fails where a supply that says
  USB-C plugs into it, as a source turns its 5 V on only for a sink it sees by Rd, and is flagged where none does, as
  an A-to-C cable (whose plug pulls CC up) still powers it; and one that gives no `spec.cc`, or words the check can't
  read as Rd or none, is flagged, naming it. A supply or an input beside a line with role `battery` (its charger and
  the port it charges by) is not read, since the cell may give the peaks they don't and charges from them (a USB-C
  supply that plugs into a power delivery input there is still held to the voltage it asks over 5.5 V, and to EPR's
  cable, and the check says so): the check holds the draw to `usbBudgetMa`, or can't run without it, and says so. It
  passes within the margin, flags a total within
  the budget but not the margin, fails over it or when a line that draws current gives no `currentMa`, and says
  what to change (each of the supply, the input and the port the draw is over, and the field to set); it fails a
  supply that gives no output, and a supply or an input whose figure isn't a bare number over 0 or that gives both
  keys; it flags an input that gives no rating (a breakout's maker often rates none), naming it, since the draw is
  not held to what it carries: give its rating or load-test the first unit. It can't run with more than one supply
  (two lines, or one of `qtyPerUnit` 2), since it can't tell which lines each feeds, with a supply line that isn't
  one to a unit (`qtyPerUnit` 0 or a part of one) or an input line held by its rating or its contract that isn't a whole number of pieces to one,
  and with neither a supply nor `usbBudgetMa`, which an input's rating doesn't replace, since it says what the input
  carries, not what comes into it; it names the bought lines that give no current, which it counts as drawing none, and on a flag or a
  fail by the draw its `lines` are those that draw (over 0 mA), with any input that gives no rating and any USB-C
  input it flags, which alone are its `lines` where the draw fits. A product one figure doesn't hold (a battery,
  several rails) drops it (`{ id: "usb-power", off: true }`) and checks its supply with a rule of
  its own. Each line gives its own current, with its source in the line's `notes`: the keypad's Pico 96 mA from its
  datasheet, and Ponder's parts theirs (its Pi 635 mA, the most a review measured running SBC Bench, and its amp
  738 mA, its average at full output), which its own `head-voltage` rule reads too, scaling the amp's and the light
  bar's by their caps in typical use and the amp's by its sine peaks at the worst, so the drop up its arm starts from
  the figures the check holds to its 5.1 V 3 A adapter;
  design.json's `controllerCurrentMa`, a typical figure an older keypad gave and the check once doubled, is not
  read, and the check says to take it out.
  `supply-voltage` holds each part that says what it runs from in `spec.supplyV` to a rail that gives all of it. The
  parts are the lines `usb-power` counts as drawing: a source's `supplyV` (a supply's, an input's or a battery's), a
  printed part's and a batch line's aren't read. It reads `supplyV` strictly: a voltage (3.3, "5 V", "12 VDC", or 3V3),
  which it holds within 5%; a voltage with its tolerance in % or V ("3.3 V ±5%", "3.3 +/- 0.3 V"), as the range that
  gives; or a range ("1.8-5.5", "1.8 V to 5.5 V"), as its maker gives it; several of them separated by "/", ";", "or"
  or a comma and a space. Anything else in it (a current, a clock, "min", "abs max", a comma between digits, a
  tolerance with no unit, as "12 ±10") leaves it unread, and the check fails as "Can't run" naming it, so a stray
  figure is never taken for a voltage. The rails are the one fixed voltage of each line with role `power-supply`
  (`spec.outputV`, 3V3 as 3.3; a range beside it, as a charger's PPS, aside; where it lists several, the one a USB-C
  input asks of it, by `spec.pdV`, or on Rd alone), what comes into a supply module the input feeds (a buck or boost
  converter, as `usb-power` reads one: a USB-C input's contract, or with none the module's `spec.inputV` where it is
  one fixed voltage), a USB-C input's contract where no supply is listed, a USB port's where design.json gives
  `usbBudgetMa` and neither a supply nor a USB-C input gives one, and each voltage a bought part or a board puts out
  for others in `spec.railV` (a regulator, or a Pi's or a Pico's 3.3 V pin: 3.3, or "3.3/1.8"; a battery's isn't
  read). USB's 5 V is read as 4.75-5.5 V: at a port, on a USB-C input by Rd or by power delivery at 5 V, and from a
  supply that is a USB-C source (its `spec.connector` or name says USB-C, or it plugs into such an input) and gives one
  voltage from 4.5 to 5.5 V, whatever its label says, as USB-IF's VBUS Max Limit ECNs give a source 4.75 V to 5.50 V.
  Less may reach a part after its cable, and a low-power port (a bus-powered hub's) may give 4.40 V, neither of which
  the check takes off. Power delivery's other voltages, and any other supply's, are read as fixed, their tolerance not
  read. A part whose `spec.fedBy` names a line is held to that line's rails alone; with none, as the BOM doesn't say
  which rail a part is wired to, it passes where any rail gives it, but never its own `railV`, which is what it puts
  out. One no rail gives fails, naming the rails and how far the nearest goes past what it runs from, and the check says
  once what to put in (a regulator, or for 3.3 V a board's 3.3 V pin), or where another line's rail gives it, to name
  that line in `spec.fedBy`; one the
  nearest rail goes no more than 5% past is flagged, naming each end it goes past, to check against its datasheet; and
  the parts `usb-power` counts as drawing that give no `supplyV` are named as not checked. A supply with no one
  voltage the check can read, one that lists several where the check can't tell which it gives (a module the input
  feeds, or no input asks for one it lists), a `supplyV` or `railV` it can't read, a USB-C input whose `spec.pdV` or
  `spec.pdA` `usb-power` can't read, a `spec.fedBy` that names no line that gives a rail (one not in the BOM, the
  part's own, a USB-C input a supply plugs into: a supply, a line with `railV`, or the power input where no supply is
  listed or where it feeds a supply module will do), and a product where nothing says the voltage the
  power comes in at fail as "Can't run". It is skipped where no part gives `supplyV` (with `usb-power`'s reason on a product nothing powers), and where
  a battery alone powers the product; beside a supply, a battery bought for each unit turns a part no rail gives, unless its `fedBy` names what feeds it, into
  a flag rather than a fail, as the battery may give it and the check doesn't read a cell's voltage, which falls as it
  drains, nor which parts it feeds. The keypad's Pico runs from 1.8-5.5 V (VSYS, its datasheet's section 2.1) on the
  USB port's 4.75-5.5 V, and Ponder's mics from 1.62-3.6 V on its Pi's 3.3 V pins (`spec.railV` 3.3), each line citing
  its figure in its notes; Ponder's light bar, 4.5-5.3 V, is flagged on its USB-C adapter's 5.5 V, as its VDD comes
  through a diode the check doesn't see. It doesn't take off what is lost on the way (Ponder's `head-voltage` does, up
  its arm).
  `rail-current` holds what each line that puts a voltage out for other parts (`spec.railV`) carries to the most it
  says it gives them, in all, over every voltage it puts out (`spec.railMa`, or `spec.railA`, read as `usb-power` reads
  a supply's figure), with the same 1.25 margin. A part is on it where its `spec.fedBy` names the line, or where every
  rail that gives what it runs from, or comes within 5% of it, is that line's; one another rail may give too is counted
  only where that changes the verdict, and named, to give it `spec.fedBy`. Each part on it adds `currentMa x
  qtyPerUnit`. Over the figure fails; over it only with the margin is flagged, to measure the first unit at its
  heaviest use. A line with no figure is flagged where what is on it draws current, to give one from its datasheet or
  measure it (for a line named as a Pico, the Pico datasheet recommends under 300 mA on its 3V3 pin; for one named as
  a Pi, Raspberry Pi gives no figure for the 3V3 pins of its 40-pin header); so is one that feeds another line that
  puts a rail out, as what that takes in depends on what kind of regulator it is (a linear one takes in what it gives,
  a buck converter less, a boost converter more), which the check doesn't read yet. A part that draws current and
  gives neither `supplyV` nor `fedBy` is named as not counted, and so is a line that puts a rail out where another
  does, as it may run on that one. A figure it can't read or given in both keys, a counted part's current or count it
  can't read, and a `supplyV`, `railV` or `fedBy` that `supply-voltage` can't run on fail as "Can't run". It needs no
  voltage the power comes in at, so it runs where a battery alone powers the product, and is skipped only where no
  bought part or board other than a battery gives `railV` (with `usb-power`'s reason on a product nothing powers).
  The keypad gives no `railV`, so it is skipped there; Ponder's Pi gives its camera (by its camera connector's 3V3
  pin), both mics and both lights 3.3 V, 267.8 mA, 334.75 mA with the margin, and no figure, so it is flagged until
  the first unit is measured.
  `standards` flags what selling the
  product needs: each transmitter's FCC ID and the radio directive for a line with `spec.radio`, a USB keyboard's,
  a digital device's with a controller (a line with role `controller`, or whose spec gives `mcu` or `soc`), or what
  may apply with none. `bom-roles` finds `requiredRoles` in the BOM, holds a keypad that gives none to a keypad's
  roles (saying so, and how to hold it to its own), and flags any other product that gives none. `print-walls` and `print-skins`
  hold the keypad's walls (`caseWallMm`, with the walls round its screws where the board has screw holes or design.json
  gives `screwClearanceMm`, and round its inserts where a line has role `fastener` or design.json gives
  `insertLengthMm` or `insertOuterMm`) and skins (the plate, the skin
  over the controller and over the inserts, the tray floor) of the lines with role `case-top` and `case-bottom`,
  where design.json gives their params, to the print shop's least wall for the line's process (`spec.process`, else its material: PETG, PLA and the like are FDM, a bare PA11 or PA12
  MJF or SLS, a resin or an "ABS-like" SLA; a nylon with anything after its grade but the word nylon, such as
  PA12-CF, needs its `spec.process`), failing under it. A `spec.process` is a process's name and nothing else ("FDM",
  "FFF", "MJF", "HP MJF", "SLS", "Selective laser sintering", or two names of one process as in "Fused deposition
  modeling (FDM)"); anything more about the print (a finish, inserts) goes in the line's `notes`, and a
  `spec.process` that isn't a name fails. A process holds only a `spec.material` that names a material it prints, as
  makers write it ("Prusament PETG", "eSUN ePLA-Matte", "PolyFlex TPU95", "Glass-filled PA12", "Versatile Plastic",
  "Grey resin"), so an alloy, a ceramic or sand fails. So does a plastic whose `spec.material` or `notes` say it is a
  metal, ceramic or sand held in a plastic binder, or a part debound, sintered or fired after printing ("Copper
  Filamet (PLA binder)", "PLA, sintered" under FDM, a ceramic resin): such a print needs a process row of its own,
  marked `"fired"` in `PROCESSES`. The notes, which also name the part's hardware, count only for words about the
  part itself being debound, sintered or fired after printing. Each such failure says why and what to write instead.
  They flag a wall under JLC3DP's figure for the size of the parts it is in (the longest side of each, from its
  line's `spec.bboxMm`, which the score holds to the part's mesh), a wall round a fastener of 1.5 mm or less, every
  wall on a part longer than JLC3DP's table goes (200 mm), and a printed line no wall here is in: `print-walls`
  names every such line of the product (a printed knob beside the keypad's case, every printed part of a product
  that isn't a keypad), `print-skins` the lid and tray (a printed tray with no `trayFloorMm` under a machined lid,
  say), so a person checks them or a rule with the check's id in the product's `rules.ts` holds them with `walls()`.
  A wall with some of its params but not all fails only where it holds a part, so a product that names one param as
  the keypad does (`insertOuterMm`, say) isn't pulled into the keypad's walls. The numbers, each with its page, are
  `PRINT_WALLS` in `pipeline/stages/check.ts`, and each process's names and materials `PROCESSES`; a process with no
  figure there (so far SLA, which has its `PROCESSES` row and needs a `PRINT_WALLS` one, and metal, which needs
  both), a param that isn't a number, a wall with some of its params but not all, and a part a wall is in with no
  `spec.bboxMm`, or one that isn't three sides in mm, each fail. A rule that doesn't apply is skipped and listed in
  `checks.json`'s `skipped` (`[{ id, title, missing, why? }]`): one with `holds` where the BOM lacks a part it holds,
  `why` saying which, with `missing` empty; one with no `holds` whose params the design has none of, `missing`
  naming them; and either where its own reading of the BOM says so, `why` saying why (`usb-power` on a product
  nothing powers). One that runs with some of its params but not all fails, saying which are missing, since that is
  most often a param left out, and so does one with `holds` that runs with none of them. A rule here with a built-in's `id`
  replaces it, scope and all (so give it the scope again); `{ id: "keys-on-pcb", off: true }` drops one that doesn't
  fit this product (say why in `design.md`). Two rules here with the same id fail as `rules:<id>`.
- `checks.json`: the engineer checks as they last ran, written by `sprue check`, `sprue inspect`, `sprue all` and
  each gate (`sprue accept`, `sprue package`), which run them again on the files as they are. `{ slug, checks: [{
  id, title, status: "pass" | "fail" | "flag", detail, scope: "part" | "assembly" }], failed, flagged, skipped?:
  [{ id, title, missing, why? }], unscoped?: [id] }`. A check may also carry `lines`, the BOM lines its problem is about
  (the hand-off lists its flag in those parts' `ORDER.md` only; a print check with none, in every print's), and a
  wall check `held`, the printed lines one of its walls is in (only those parts' `ORDER.md` says the wall checks used
  their process's limits). Every check carries its `scope`: the rule's, else `"part"`, and the
  `rules:<id>` rows of a rules.ts mistake are part. `unscoped` lists the rules.ts rules that give no scope, read as
  part; it is left out when there are none. The design gate is refused while a check of scope part fails; from the
  inspect gate on, while any check fails.
- `cad/<part>.py`: build123d, `def make() -> Part`. Files starting with `_` are shared helpers, not parts.
- `cad/pcb.mjs`: the circuit board as code, read by `sprue pcb` (and by `sprue cad`, after the parts). It draws
  with the PCB kit (`pipeline/pcb/`) and reads every number from `design.json` params or the kit's footprint library
  (the audit in `pcb/drc.json` counts as out of date when the file, the params, the kit, or what the board code
  reads of `design` and `bom` change). `design` is design.json but its `costNotes` and `estimates`, words for people.
  It may read nothing but what `board()` is handed and the ES modules and JSON
  it imports by a path relative to it (`import layout from "./layout.json" with { type: "json" }`, or
  `import(\`./${name}.mjs\`)`), and the builtins that read no file (`node:path`, `node:url`, `node:util`,
  `node:assert`). Node's module hooks note each module it loads, which the fingerprint then covers, and refuse the
  rest: an import of an absolute path, a `file:` URL, a `#` import, a package or any other builtin (`node:fs`,
  `node:sqlite`, `node:module`), a module in CommonJS, and a call of `process.getBuiltinModule`, `binding`,
  `_linkedBinding`, `dlopen` or `loadEnvFile`. Board code that tries any of them is not run, even when it would get
  by without it, and `drc.json` says why. Millimetres, the
  origin at the board centre, x right, y up, seen from the top. A part on the bottom is placed at the coordinates it
  has seen from the top (nothing is mirrored).

  ```js
  export default function board({ pcb, params, bom, design }) {
    pcb.outline(61, 94, 2);                                       // rounded rectangle, corner radius
    pcb.hole(-27, 44, 3.2, { keepout: 3.5, ref: "M3" });          // non-plated; copper and silk stay `keepout` (radius) away
    pcb.place("rpi-pico-castellated", { ref: "U1", x: 8, y: 30, side: "top", nets: { GND: "GND", GP2: "GP2" } });
    pcb.place("kailh-mx-hotswap", { ref: "K1", x: -19, y: -33, side: "bottom", nets: { A: "GP10", B: "GND" } });
    pcb.pour("GND", "F.Cu");                                      // the net's copper over the layer, clear of other nets
    pcb.pad("K1.B");                                              // a placed pad: { x, y, w, h, net, ... }
    pcb.track("GND", "B.Cu", [[0, 0], [0, 3]]);                   // copper by hand: net, layer, points, width?
    pcb.via("GND", 0, 3);                                         // plated, 0.4 / 0.8 mm, tented
    pcb.route("GP2", "U1.GP2", "K9.A", { via: true });            // a track found by the maze router
    pcb.text("F.Silk", 0, 40, "MACROPAD", 3);                     // top silkscreen, capital height in mm, at least 1.0
    pcb.keepout("B.Cu", [[0, 0], [5, 0], [5, 5]], { tracks: true, pour: true });
    pcb.single("RUN");                                            // a net with one pad on purpose (a test point)
    pcb.warn("the notes should give the key map");                // a warning for the audit's list
    return { title: "keypad PCB", pinMap: { GP2: "K9" } };       // both optional; the title names the previews
  }
  ```
  - Footprints: `kailh-mx-hotswap` (the Kailh MX hot-swap socket: pads `A` and `B` and the switch's holes; option
    `switchMm` draws the switch outline on the silkscreen) and `rpi-pico-castellated` (a Raspberry Pi Pico soldered
    flat by its castellated edge: pads `1` to `40` named by function, such as `GP2`, `GND`, `VBUS`; option
    `throughHoles: { drillMm, padMm }` adds plated holes). `nets` maps a pad's number or name to a net name; a pad
    with no net is left floating, except the socket's `A` and `B`, which must connect (a floating one is a dead key),
    and a net with one pad is an error unless `pcb.single` names it, because it is usually a typo. Every footprint
    number names its source, and `pipeline/pcb/fixtures/footprint-refs.json` holds the sources' own numbers (with URLs
    and commits), which the tests and the audit hold the library to, to 0.01 mm. A part the library lacks needs a
    footprint added to `pipeline/pcb/footprints.ts` and its reference numbers to that file; the ones that are
    measured, not dimensioned, belong in `estimates`.
  - Options. `place`: `rotDeg` (a multiple of 90). `route(net, from, to, { via, width, layers, topCost, viaCost,
    turnCost, softMm, window })`: both pads must be on `net`; `topCost`, `viaCost` and `turnCost` are numbers from 0 to
    1,000,000 and `window` is 0 or more (Infinity allowed), and anything else throws. `via(net, x, y, { drill, dia })`.
    `pour(net, layer, { clearance })`: one per layer, declared before the routes so the router keeps clear of its
    thermal spokes. `text(layer, x, y, string, height, { align: "left" | "center" | "right", rotDeg, width })`.
  - Rules, in `pcb.rules` (`pipeline/pcb/rules.ts`, each with its source; read-only, the audit holds the board to
    them): 0.3 mm tracks (0.25 minimum), 0.2 mm clearance, copper 0.5 mm from the board edge and 0.3 mm from a
    non-plated hole, 0.4 / 0.8 mm vias, a via drill of 0.3 to 0.45 mm with a ring of at least 0.2 mm, a part's plated
    hole at least 0.5 mm with a ring of at least 0.3 mm, non-plated holes at least 0.5 mm, holes at least 0.45 mm
    apart edge to edge, silkscreen lines at least 0.15 mm, text at least 1.0 mm tall and 0.15 mm from every mask
    opening, at least 2 thermal spokes into the pour from each pad that has them, no neck of pour thinner than
    0.25 mm. They are at least as strict as the published 2-layer limits of four fabs, kept in `FAB_PROFILES`
    (JLCPCB, PCBWay, OSH Park, Aisler), and a test holds them to it; some sit exactly on the strictest (Aisler's
    0.2 mm via ring and 0.3 mm component ring, JLCPCB's 0.45 mm hole spacing and 1.0 mm text), so a board built right
    at a rule has no margin there.
  - Layers: what the code draws. A pour is inset 0.5 mm from the edge and cleared of other nets, holes and keepouts;
    pads of its net join it directly, or through thermal spokes when the footprint defines them (the Pico's pads do,
    two each, out of the pad's outer edge; the Kailh pads do not); where two cut-outs leave a neck of pour thinner than
    the copper minimum, the fill cuts the neck out too. Mask on both sides (pads open 0.05 mm per side, vias tented),
    top silkscreen (clipped 0.15 mm off the mask openings, off vias, hole keepouts and the board edge) and the
    outline. The copper layers carry the Gerber X2 netlist attributes: each pad, track, via, spoke and pour has its
    net (`%TO.N`, `N/C` for a pad on no net) and each pad its part and pin (`%TO.C`, `%TO.P`), which a fab's CAM can
    check the copper against.
  - `pcb.route` is a grid router (0.1 mm) that prefers the back and throws when it finds no way. It changes layer
    only where `via: true` allows: pads on different layers get one via, two pads on one layer may hop to the other
    and back; a via keeps its distance from every other via, even one of its own net. It finds the cheapest path on
    the whole board, but looks first in a window round the two pads (5 mm beyond their box, `window` changes that)
    and widens it only as far as it must, so a route costs about its own length and not the board's area. Route the
    hardest net first. A rule broken by hand-drawn copper is a DRC error, not an exception.
- `figure.mjs`: the product drawn with the kit, read by `sprue figure`. `reference/figure.md` has the whole API.
  `design` is design.json but its `costNotes` and `estimates`, words for people.

  ```js
  export default async function draw({ k, G, T, fig, params, bom, design, line, spec, board }) {
    const SW = spec("sw");                                // a line's spec; a line bom.json lacks fails, naming it
    const { silk, pads } = await board();                 // the board's silkscreen as printed, its top pads (with cad/pcb.mjs)
    fig.size(640, 520);                                   // optional, before the camera
    const P = fig.camera(points, { azimuth: 38 });        // points: rest and apart poses, in mm
    fig.under(svg);                                       // not a part: a halo, a bench mat
    fig.part("pcb", svg, { step: 1, lift: [0, 0, 12], count: 1 }); // instances of a bom.json line
    fig.xray("sock", svg, { by: ["pcb"], step: 2 });      // dashed outline of a part hidden by pcb, shown when lit
    fig.hidden("fw", "firmware, nothing to draw");        // a line that is not drawn
    fig.step(1, "Lay the PCB face up");                   // the caption for a step
    fig.over(svg);                                        // not a part, drawn last
    return { title: "3x3 macro keypad", hint, caption };  // hint and caption are optional
  }
  ```
- Written by `sprue figure` (and by `sprue figure --draft`, which only leaves the design unproposed):
  `figure.svg` (the bare `<svg>`) and
  `figure.json`: `{ width, height, title, hint, caption, steps: [{ n, text, lines: [id], counts: { "<line id>": n } }],
  parts: [{ line, step, count, lift, dx, dy, at? }], coverage: { "<line id>": { drawn, needed } },
  hidden: { "<line id>": why } }`. `counts` is how many of each line a step places. `lift` is the part's move in
  the apart pose, `[x, y, z]` in mm as `figure.mjs` gives it, and `dx, dy` that move on the drawing; `at`, only where
  `figure.mjs` gives it, is a list of points `[x, y, z]` in mm in the product's frame, one inside each instance the
  call draws (a list of one for a `count` of 1); `needed` is the line's `qtyPerUnit` (1 for a `qtyPerBatch` line with `qtyPerUnit` 0).
  Then it writes `view.html` with the new figure.
- `view.html`: the product page, one for the whole run. `sprue figure` and `sprue view` write it, and every
  command that changes what it shows (a gate, the checks, the quote, the plan) rewrites it. Everything is inline,
  so it opens from disk. At the top are the four stages from `state.json` and what to type at the current gate.
  Then the figure (one line says so while there is none), then Design (needs `bom.json`; its checks are those of
  scope part), Inspect (the whole product from `system.json`, the checks of scope assembly, `faults.json` and what
  is not checked yet; a missing or stale `system.json` says so and names the command), Source (once `quotes.json`
  exists) and Build (once `build-plan.md` exists). The figure's readout shows prices from the source stage on.
  The parts list and the BOM light the part in the figure, and the assembly steps under Build move it.
  With a model (`previews/system.glb`, which `modelView` reads), Fig 1 has a Drawing and a 3D tab: the 3D view is
  made the first time its tab opens, in the drawing's card and as tall as it, with its bar, legend and panel under
  the card, its own readout in the corner, and a line over the bar when the model is of an earlier design. The page
  holds three.js's six modules as text (with its licence, once) and the model in base64, so it still opens from
  disk. The tab chosen last is kept for the next page (localStorage); `#3d`, a part (`#part=sw5`) or a pose
  (`#pose=<name>`) opens it. `view.html#apart&step=3&select=pcb` opens the figure in a pose. Never edit it by hand.
- `state.json`: the gates. `{ stage: "design"|"inspect"|"source"|"build"|"done", stages: { design: { status, at,
  note? }, inspect: {...}, source: {...}, build: {...} } }`, where `status` is
  `"drafting"|"proposed"|"accepted"|"declined"` and `at` an ISO time, the stages written in this order. `stage` is
  the first stage not accepted. Written by `new`, `figure` (design proposed, unless `--draft`), `inspect` (inspect
  proposed, only when no check fails, the BOM's files are current and the whole-product check passes), `quote`
  (source proposed) and `plan` (build proposed), each only while its stage has no status or is drafting (for
  `inspect`, or declined) and every stage before it is accepted; and by `accept` (which starts the next stage
  drafting: accepting design writes `inspect: drafting`), `decline` and `propose`. `propose` and `decline` send
  every later stage that has a status back to `drafting`, with a note ("reopened: design changed"), because what it
  showed was built on the old one. A stage after the current one reads as not started, whatever the file says. A
  file from before the Inspect stage, its design accepted and no `inspect`, is read as at Inspect: the commands take
  Inspect as `drafting` in memory, at the design gate's `at`, with the note "added: Sprue now inspects the whole
  product before sourcing". No gate the person accepted is rewritten on reading, and Inspect is never accepted for
  them: a bare `accept` or `decline` (no stage named) at an Inspect still drafting refuses with `inspect has not
  been proposed: run sprue inspect <slug> and ask gate 2 first (or name the stage)`; the file changes only when a
  command saves it. A source or build stage it accepted or proposed keeps its status, which reads again once
  Inspect is accepted, unless a fix at Inspect changed what its gate showed. Each `sprue inspect` at Inspect checks
  that, passing or failing: when the quote is not of the BOM as it is (once it passes, when any of the source gate's
  problems is there), source and build go back to drafting; else when the plan is not of the quote (once it passes,
  any of the build gate's problems, or a `production/` of other files than there are now), build alone. Each gets
  the note `reopened: inspect changed the parts (<first problem>)`, and a line is printed for it. Never write it by
  hand. It is not part of the cost history, so `sprue diff` never shows it; `explorer.json` may carry a copy as
  `state`.
- `quotes.json`: `{ units, lines, batchUsd, perUnitUsd, longestLeadDays, unquoted, phases?, noShipping?, needsRider?, setsCut?, inputs }`. Each line has
  `needQty` (pieces the batch needs), `orderQty` (pieces bought), and `packSize` and `packs` when the shop sells
  packs. The quote rounds up to whole packs and buys up to a higher price break when that costs less in total.
  `phases` is orders A and B, each `{ name, units, lines, batchUsd, longestLeadDays, setsCut? }`, when `firstArticleUnits` is set.
  `unquoted` is the lines it found no price for, which `batchUsd` leaves out, and `sprue quote` exits 1 while there
  are any; `sprue score` fails on any line the batch needs that has no quote line (`score.json` `cost.unpriced`), so
  an unpriced part never counts as $0. A line bought as an alternate (`sourcing.json`) carries `alternate`, the
  alternate's text from bom.json, and its `basis` says so. A price that is not a number stops the quote, naming
  the line, rather than writing a $NaN total. `noShipping` is the shops it buys from with no shipping figure.
  `needsRider` is the fab whose parcel a bought line rides in for the order to hold (the quote moved a made line there
  for a line to ride with it, and no made line rides there by itself: a board fab with no shipping figure rides only
  with a bought line it sells; of orders that cost the same and move as many lines, the quote keeps one that holds
  without). `sprue pick` quotes the whole order again, made lines too: it may buy a line riding there, give a part
  priced from shops' quotes to a quoting shop riding there, or move the print or board elsewhere, whichever order
  costs least (or, where its search for the cheapest set of quoting shops stops at its limit, the cheapest it reached:
  `setsCut`, below); so does the page's requote of a pick (and `sprue bom`'s "if picked"), over each order of the made lines
  the quote weighs (`explorer.json`'s `ways`), buying a line riding in a fab's parcel where an order needs one, from
  any shop riding there whose own shipping is not a known 0 (`riders`). Its total is `sprue pick`'s, past eight shops
  quoting made parts too, but where `sprue pick`'s own search for the cheapest set of them stops at its limit (with a
  line pinned it can, where the quote's did not; it then says so, and its total can be more than the page's), or where
  the search for the other orders a pick could make the cheapest stops short: after
  256 more it could not rule out, 1,024 sets of quoting shops, or 600,000 looks once it has found no order in the last
  250,000, and 2,400,000 at most, whichever comes first (many cheap shops that each carry one that ships dear on its
  own and sells a line another shop sells too can make thousands of orders the cheapest with some pick, and with many
  quoting shops the orders can come far apart, or none at all). A look counts as one up to 24 parts priced from shops'
  quotes, and past that as (12 + the parts) / 36 looks, as a look takes longer with more parts (about 4 to 6
  microseconds with 24, or 7 to 9 where many orders found stay unbeaten, 8 to 10 with 48 and 20 with 96, measured on
  2026-12-05): so the search stops after about as long whatever the parts, and, as no clock is read, at the same place on any machine. It then weighs those it found,
  `explorer.json` has `waysCut`, `sprue view`, `all`, `pick` and `bom <line>` say so, as the page does
  under the bill of materials and by the total once a line is picked (the website's Try this card then shows no
  pick), and a pick can come to more than `sprue pick`'s, never more than with only the orders the quote weighs with
  nothing picked.
  `setsCut` is true where, past eight quoting shops, the quote's own search for the cheapest set of them stopped at
  its limit, new on 2026-12-05 at any number of parts: 8,000,000 of its bounds of a set or a branch, each weighed as
  a look is above, and sets visited (within about a minute and a half of bounds on the catalogs measured on
  2026-12-05, where eighty quoting shops quoting 48 parts at random prices needed up to 6.2 million weighed, and within
  about two and a quarter minutes of bounds or visits on those measured on 2026-12-06). Since 2026-12-06 a set visited
  counts too, by the work of its visit: one, and one more for each 320 steps of laying and pricing its ways, not
  weighed, which take about as long as a bound (two to three times as long with 12 parts), so where thousands of sets
  cost the same the search stops among them too (thirty-two quoting shops quoting 26 parts at whole-dollar prices,
  which visited sets for over five minutes, stop after 6,840 of them, in about a minute and a half, and since
  2026-12-07, as the search no longer works out ways for a shop riding with a fab no order is tried at, after 11,389
  in about the same time). The limit is
  checked at each bound and before each set is visited, so a last visit that takes the search past it, with nothing
  after it, sets no flag. The total is then the cheapest of the sets it reached, a real order, its lines priced as for
  any other, and another set may cost less: a flag, not a fault, so `sprue quote` and `sprue pick` say so but exit as
  they would, and the gates pass it. It is of the one order only: where order A's or B's search stopped so, that
  order's `phases` entry has its own `setsCut`, and they say it of that order. Where the one order's search stopped,
  the search for the orders a pick could make the cheapest says it stopped short too (`waysCut`).
  `inputs` is what it was priced from: the sha256 of bom.json, catalog.json, offers.digikey.json and Sprue's
  rates.json, and design.json's `firstArticleUnits`. The source and build gates and `sprue package` refuse a quote
  of other inputs, one with no `inputs` (an earlier Sprue's), and one with an unpriced line (naming why: no offer
  left, no print service for its material or pin, no filament for a home print, or a CNC, sheet-metal or
  metal-printed part with no shop's quote that prices it as it is now) or a shop with no shipping figure: run
  `sprue all` again. A line priced from a shop's quote carries `shopQuote: { part, sha256, currency, usdPerEur?, vat,
  expires, shipsFrom?, readFor?, total, read }`, what the quote was held to, the country it says the partner of `orderQty` ships
  from (one, its own or that count's), the country of the address it was read for, the shop's total for `orderQty` in its currency, the last day it
  holds and the day it was read (the offer's `capturedAt`); they refuse it too while
  the part's STL in `fab/` is another file than the one quoted.
- `build-plan.md`, from `sprue plan`: the build plan, ending in a Markdown comment that records the sha256 of the
  quotes.json and design.json it was written from. The build gate and `sprue package` refuse a plan with no such
  line or of other files, so the plan they ship is the order's: run `sprue all` (or `sprue plan`) again.
- `sourcing.json`: `{ lines: [{ lineId, offers, note?, alternates?, flags? }], unsourced }`, from `sprue source`
  (and `sprue quote`, which prices from the offers as they are and writes it again):
  for each bought line the offers that can buy it, `note` for those dropped (out of stock, short of the batch, or
  another part than the line's `mpn` and `alternates`), `alternates` for the offers of an alternate
  (`{ supplier, sku, alternate }`), and `flags` for gate 3: one offer, one shop, an alternate, offers with no part
  number. `unsourced` is the lines with no offer left, and `sprue source` exits 1 while there are any.
- `score.json`: `{ coverage, checks: { failed, flagged, ran, skipped }, cost: { batchUsd, referenceMidUsd, deltaPct,
  withinBand, unpriced }, files: [{ name, ok, detail }], system: { ok, detail, failed }, faults?: { ok, detail, ran,
  caught, pct, missed, falseAlarms }, pass }`, from `sprue score` against `reference/reference.json`.
  An STL in `files` is ok only as one closed body of positive volume (`meshAudit`, read as trimesh reads a mesh once
  faces with two vertices welded together are dropped), and a `fab/<part>.stl` or `.step` only as the export of the
  `cad/` there is now (`fab/build.json`, which `sprue cad` writes: the sha256 of every `cad/` file but `_system.py`
  and the board's code (`.mjs`, `.js`, `.ts`), and design.json's `params` but `firstArticleUnits`, which splits the
  order and shapes no part; a build.json of an earlier Sprue, without the params, reads as stale; and in `outputs`
  the sha256 of each STEP, STL and preview it wrote, by path), and only as the bytes `sprue cad` wrote, the part's
  STL and STEP both (`outputs`: one replaced or edited since, or one it does not list, fails every gate that reads
  `fab/`, as does a build.json of an earlier Sprue without `outputs`; `sprue handoff` holds the preview to it too); a print's STL also
  only when its mesh holds the volume its BOM line is priced at (`spec.volumeCm3`, a JSON number: `sprue validate`
  names a string), to within the larger of 0.05 cm3 and 1% (`volumeMismatch`;
  the fix is to copy the volume `sprue cad` prints into the line, then `sprue all` so the quote prices it), and the
  size it gives (`spec.bboxMm`, which the wall checks read JLC3DP's figures by), to within 0.1 mm along each of x,
  y and z (`sizeMismatch`; the fix is to copy the size `sprue cad` prints); the
  board's zip as the scorer finds it below. `system` is
  `system.json` as it stands: a product with a printed, machined or sheet part, or any product with a
  `cad/_system.py`, passes only with a `system.json` of the files as they are now (its `inputs`), every gate passed
  and its self-test ok; `failed` names the gates that did not pass. The page reads `system` afresh, so a `sprue
  system` run after the score shows there. `faults`, present when `reference/faults.json` exists, is `faults.json`
  as it stands: ok only with every fault caught and no false alarm, on the product files and the gates' code there
  are now (its `inputs`), and `pass` needs it ok (a product with no `reference/faults.json` is not held to it). The
  page reads it afresh too.
- `cad/_system.py`: the whole product in one frame, for `sprue system` (which `sprue cad` runs after the parts and
  the board, and `sprue inspect` when `system.json` is stale). `system()` returns a `System` from the skill's
  `cad/system.py` (`from system import ...`), in mm with z up. Read the BOM with `BOM, S = bom_lines(HERE.parent)`
  (the lines by id, and their specs) and keep mass estimates in `estimates({line: ...})`: a line, a field of one
  read with `[]`, an estimate for a line with no `spec.massG`, or a board zip (a board whose audit failed has none)
  that isn't there fails the check with one problem, `inputs`, naming it, and `system.json` is still written. So does
  a read, with `[]` or `.get()`, of a line's fields for buying it (`pin`, `spares`, `qtyPerBatch`, `mpn`,
  `alternates`, `notes`), which `bom_lines` leaves out so that sourcing a line leaves `system.json` current: what the
  check needs of a part goes in its `spec`.
  - `items`: one `Item(id, shape, line, material?, mass_g?, mass_note?, tags?, model?)` per physical piece, placed.
    A printed part is its module's `make()` moved into place, with `material` (its mass is its volume times the
    density: `system.py` `DENSITY`, or a design.json param `<material>DensityGPerCm3`). The board is
    `board_from_gerbers(<its zip>, thickness)`, the outline and drills as the fab gets them. A bought part is an
    envelope (`box`, `cyl`, `model="envelope"`) at the sizes its bom.json line or datasheet gives, or its maker's
    STEP; its `mass_g` is from bom.json `spec.massG` or the datasheet, or an estimate with `mass_note` saying so
    ("estimate: ..."). Tags: `foot` (what it stands on), `metal`, `transparent` (a window or diffuser light passes).
    A line with several pieces gives one item per piece (`sw1` to `sw9`), so the count is checked against the BOM.
  - `min_clearance_mm`: the gap every pair keeps that is not a fit, a contact or a gap (the design's
    `minClearanceMm`).
  - `fits`: `Fit(a, b, why)` for pairs meant to share volume (an insert in its boss, a cap on its switch); `a` and
    `b` are id patterns (`sw*`), and each part either names must share volume with one on the other side (one that
    only touches is a contact). `contacts`: `Contact(a, b, why, gap?)` for pairs meant to touch: each part either
    names touches one on the other side (`scr*`, `ins*`: each screw its own insert). Where else their faces face each
    other they keep `min_clearance_mm` (a board on its standoffs, its edge from the tray's wall), or `gap`: 0 for a
    part a fit locates, such as a switch's post in its footprint's hole, or a screw drawn at its insert's bore. A fit
    or a contact excuses only a pair that meets; two parts that match it and don't (scr1 and ins2) keep the gap like
    any other pair. `gaps`: `Gap(a, b, mm, accept)` for a pair (id patterns, as a Contact's) the design lets sit
    closer than `min_clearance_mm`, down to `mm` (0 or more), with `accept` the reason: a known risk, which the
    clearance gate flags with its reason instead of failing. Closer than `mm`, or sharing volume, the pair still
    fails, and a Gap with no reason, under 0 mm or naming no parts is a problem. `inside`:
    `Inside(items, (case parts), why)`, parts that must be inside the hull of the case.
  - `unplaced`: `{ line: why }` for a BOM line that is not in the frame (a cable that ships loose, spares).
  - `drawn`: `Drawn(id, shape, line, why)` for a part the 3D model (and `previews/system.svg`) draws along the path it
    takes as built, which no gate checks as a shape: a gooseneck bent to the design pose, whose mass each pose weighs
    as a `PointMass` of the same id. It places its line (one with an item's id or another drawn part's, of no BOM
    line, or whose line `unplaced` names too is a problem of placed), and `why` says what path it follows and how the
    gates weigh it instead.
  - `poses`: `Pose(name, items, pushes, drop, accept=, drawn=, moved=)`, each way it stands or moves: `drop` removes items
    (patterns) the pose moves and `items` adds them where they go, `Item`s or `PointMass(id, at, mass_g)` for a mass
    with no shape; `Push(name, at, force)` is a force in newtons it must stand (a press on a key). `min_tilt_deg` (10)
    is the least tilt it must stand without tipping. What the 3D model draws for the pose: `moved`, a build123d
    `Location`, the items `drop` takes out moved from where the frame has them (one that isn't a `Location`, or with
    nothing to drop, is a problem of placed), and `drawn`, `Drawn`s in place of the frame's of the same ids along the paths this pose bends them to
    (one the frame doesn't draw along a path, one twice in the pose, or one on another line than the frame's is a
    problem of placed). Neither is checked as a shape, as the stability gate weighs `items` instead, so draw them
    where `items` puts the masses (Ponder's arm pulled straight out: the arm straight, the head's middle at its
    PointMasses). A Pose's or Push's `accept="<why>"` is the design's reason to live with
    it tipping (the same reason rules.ts gives when it flags it): it is flagged in `system.json`, not failed.
  - `probes`: its physical job. `Sound(id, source, center, normal, radius, min_open, why, aim_open?)` (the share of
    rays from the cone, or the baffle opening in front of it, that get out; under `aim_open` is noted in the gate,
    not failed), `Port(...)` (a microphone's port, 95% by default), `View(id, origin, axis, up, hfov_deg,
    vfov_deg, ignore, target?)` (a camera sees none of the product, transparent parts included; with `target`, a
    region such as the page, the whole of its upper surface is in the image with no part in front of it, and how
    much of the image the product fills is reported), `Light(id, origin, axis, half_angle_deg, target,
    min_share, ignore)` (light meets `target`, a window's id, first, or with "out" passes the transparent parts and
    leaves the product), `Keepout(id, region, min_mm, ignore)` (no metal near an antenna but the parts `ignore` names; every metal part nearer is named).
    Every probe takes `accept="<why>"` too, the design's reason to live with it falling short: its problems are then
    flags carrying "(accepted: <why>)", not failures (a View whose target has no upper surface still fails).
  - Accepting a risk (a Pose's, Push's or probe's `accept`, a `Gap`) is the design owner's call: write the reason the
    user gives, never one of your own. Each shows at the inspect gate as a flag, and flags never stop a gate.
- `system.json` (written by `sprue system`): `{ slug, ok, generatedAt, parts, envelopes, minClearanceMm, items: [{
  id, line, model, material, tags, massG, massNote, estimated, bbox, why? }], relations: { fits: [{ a, b, why, pairs }],
  contacts: [{ a, b, why, gap, pairs }], gaps: [{ a, b, mm, accept, pairs }], inside: [{ items, within, why, parts,
  case }], unplaced }, poses: [{ name, drop, moved, drawn, scene }], model, gates: [{ id, title, status, detail, problems, list?, where?, flags?, flagsWhere? }],
  stability: [{ pose, massG, com, tiltDeg, tipsToward, estimatedG, pushes }], probes, selfTest: { ok, faults: [{
  gate, fault, caught, detail }], untested }, inputs, seconds }`. The gates are
  placed, overlap, contact, clearance, inside, stability and function; or, when `cad/_system.py` stops on something
  that isn't there or on an error of its own, the one gate `inputs` naming it, with `parts` 0, no items, relations,
  stability, probes or self-test faults, `minClearanceMm` null, and every gate `untested`. `items` are the parts in
  the frame as the 3D view draws them: `massG` as the stability gate weighs it (null, with why in `massNote`, when it
  can't; `estimated` when its note says estimate) and `bbox` `[x0, y0, z0, x1, y1, z1]` in mm; after them each
  `Drawn`, `model` `path`, with its `why` and the mass of the first pose's PointMasses of its id, added up, with their
  notes (null without one, with a note that names the later poses that weigh it, or says none does; `parts` counts
  only the items the gates check). `poses` is each Pose as the 3D model draws it, in the stability gate's order (none
  without Poses): `drop` the items it takes out, `moved` the matrix it draws them moved by (4x4, row by row, mm in the
  frame; null: not drawn), `drawn` its own `Drawn`s as `items` lists the frame's, weighed in this pose (its
  PointMasses of that id, or a note that it has none), and `scene` the index of `system.glb`'s scene that holds them
  (null for none). `probes` is each probe's row, in `_system.py`'s order: its `id`, `kind` (sound, port, view, light
  or keepout), `ok` (it meets its need, its `accept` set aside), what the gate found (a sound's or a port's
  `openShare` and `need`, and a sound's `aim` and `aimMet` (its share reaches it) when it sets `aim_open`; a view's `blockedShare` and `inImage`, the parts
  in its image, and with a target its `targetOutside` and `targetHidden`, both null when its target has no upper
  surface to see; a light's `share` and `need`; a keep-out's `nearestMetalMm` and `nearest`, how far the metal part
  nearest its region is however far that is (both null when the product has no metal part the probe doesn't ignore), its `need`, and `within`,
  `[{ id, mm }]` for each metal part too near, when one is), `blockedBy`, the parts in its way though it passes (a
  view's: in its image, or with a target hiding it; none for a keep-out), its `why` and `accept` ("" for none), and
  where it is in mm in the frame, for the 3D view to draw: a sound's or a port's `source`, `center`, `normal` (out of
  the product, of length 1) and `radius`; a view's `origin`, `axis`, `up` (made square to `axis`), `hfovDeg`,
  `vfovDeg` and `targetBox` (the box of its target, `[x0, y0, z0, x1, y1, z1]`, null for none); a light's `origin`,
  `axis`, `halfAngleDeg` and `target`; a keep-out's `region`, as its box. `relations` are
  `_system.py`'s fits, contacts, Gaps and Insides, each with the items that meet it: `pairs` of item ids, the one its
  `a` matches first, each pair once (a fit's share volume, a contact's touch, a Gap's are closer than
  `minClearanceMm`), as the overlap, contact and clearance gates found them, and null where that gate couldn't run;
  an inside's `parts` and `case` are the items its patterns match. A failing gate's `list` is its problems in full
  (`detail` has the first 8; at most 200), and `where` beside it is each one's `{ parts, at }`: the ids of the parts
  it is of (a stability problem may name an item of a pose's own, which `items` doesn't list), and a point in the
  frame in mm where it is (inside both parts where they share volume, though the middle of what they share is in a
  hole; midway between a pair too close; the point of a part furthest outside the case; the centre of mass, or where
  a push is; a probe's centre or origin; a metal part's point nearest an antenna, or inside both where it is in the
  region), or `at` null where it is of the parts as a whole (a line short of a part) or of none (a gate that can't
  run). A gate's `flags` are the risks the design accepts in `_system.py`,
  each with "(accepted: <why>)", and `flagsWhere` where each is: they don't fail the gate, and its `detail` counts
  them. The self-test plants faults
  in each gate (a piece left out, a part moved into its neighbour, to just under the gap from a part no Gap pairs it
  with, to just under a Gap's `mm`, out of its fit, off its contact, off it by half the gap its other faces keep, or
  out of the case; 10 kg beyond the feet, 10 kg high over them and a 1000 N shove at the top; a disc over each grille
  or port, a plate in front of each camera or light, a steel block on each keep-out, each probe's fault judged with
  its `accept` set aside) and `ok` needs every one caught: a catch is a problem that names the parts the fault moved
  (or its probe) and that the product without the fault does not have (numbers aside), so a gate that already fails
  can't pass its self-test on that failure. `untested` names a gate, or a fit or a contact's gap, the system has and no
  fault could be planted in. `inputs` is the sha256 of every file under `cad/` (but caches and an editor's dotfiles
  and backups), design.json, bom.json and the board's zip as the run began, of any other file in the product folder
  it read (a STEP model through build123d's importers too, and the modules it imported) as it was first read, and of
  the skill's `cad/system.py` (as `sprue:cad/system.py`). One that is different at the end, or was read as other
  than it began, fails the run and goes in as `changed while the check ran`, which no file's digest matches, so
  `sprue` reads the result as stale and runs the check again. design.json and bom.json go in by what the check
  reads of them: design.json as `"design.json params"`, the sha256 of `JSON.stringify` of its `params` (one that
  doesn't parse is hashed as it is), and bom.json as `"bom.json for one unit"`, the sha256 of `JSON.stringify` (no
  indent) of bom.json with the top-level `units` and each line's `pin`, `spares`, `qtyPerBatch`, `mpn`, `alternates`
  and `notes` taken out (the batch's and the shops' fields, which neither `cad/system.py` nor a `_system.py` reads:
  `bom_lines` doesn't hand them over). `sprue` computes both and passes them to `cad/system.py` in
  `SPRUE_DESIGN_DIGEST` and `SPRUE_BOM_DIGEST`. So a `costNotes` line, an estimate, an assembly step, a `sprue pick`,
  spares, the batch's size, a part number, an alternate or a line's notes leave `system.json` current, and any param
  (`firstArticleUnits` too), any other edit of a line (its name, its spec, its quantity per unit) or a CAD edit makes
  it stale. Run by hand without those variables, `system.py`
  writes the files' own hashes under `design.json` and `bom.json`, which `sprue` reads as stale and runs again, as
  it does a `system.json` of an earlier Sprue (with `"bom.json without pins"`). `sprue score` (`systemInputs`)
  computes the same keys.
  `previews/system.svg` is the product drawn as one, and `previews/system.glb` the frame as a 3D model, written by the
  same run (committed, as the previews are, so the 3D view has it without `sprue cad`): under a root node named for the
  product, whose matrix makes the frame's mm with z up glTF's metres with y up, a node per item named by its id, in
  `items`' order, its mesh positions and indices only, but for a board's picture's points (`TEXCOORD_0`), and its
  material `cad`, `envelope` or `path` by its model, but for a board's (below). Each face of a shape has vertices of its own,
  one at each point (a round face's seam too), so a viewer that makes smooth normals (three.js `computeVertexNormals`,
  with the flat shading `GLTFLoader` sets on a mesh without normals turned off) shades each face smooth and each edge
  sharp; one that doesn't draws it flat. Each item is its shape meshed to OpenCascade's 0.1 mm deflection (its facets
  within about 0.1 mm of its surface, a sphere's within 0.25 mm); a board `board_from_gerbers` read is meshed to 0.2 mm
  (its drills about 8-sided) and wears a picture of its two faces drawn from that zip (the mask, copper under it, pads,
  the silkscreen but on pads, and the drills, 10 px a mm), the top's and bottom's side by side as seen from above, and
  its edges in the laminate's colour, as the material `board <id>`. An item is that board when its vertices are the
  board's, in order, each where one rotation and translation puts it, however it was placed (`Pos` and `Rot`, `move`,
  `located`, `transformed`, `rotate(..., transform=True)`, or its `solid()`; of boards alike, the one whose mark or
  faces it keeps); mirrored, scaled evenly (by the method or build123d's `mirror()` or `scale()`), cut or joined to
  another shape it is a plain part, and the check says so, while a part made from one of its faces (a pad extruded from
  it) is no board. That is the default scene, `scene` 0; each pose that draws parts along its own paths has a scene
  after it, named for the pose, of one root node `<slug> · <pose>` with the same matrix over a node per `Drawn`,
  material `path` (system.json's `poses[].scene`); the default scene's `triangles` count none of them. three.js's
  `GLTFLoader` renames scenes and nodes (a space becomes `_`, a name used before gets `_1`, so a pose's `arm` is
  `arm_1`), keeping a node's own name in `userData.name`: find a pose's scene by its index and its parts by that. Its
  `asset.extras` are `{ slug, inputs, frame }`, `inputs` the sha256 of system.json's `inputs` as
  JSON with its keys in order and no spaces, and system.json's `model` is
  `{ file: "previews/system.glb", inputs, triangles }` of it. A model whose `inputs` are not system.json's
  `model.inputs` is of another run; with no frame (the `inputs` gate), or a model that couldn't be made (the check says
  why), there is none, `model` is null and an earlier `system.glb` is removed.
  The 3D view (`viewer/model.js`) draws it beside what `pipeline/model.ts` (`modelView`) reads from the folder: the
  frame's items, relations and problems from system.json, with each gate's count, `ok`, what the self-test missed and
  `stale`, the inputs it was run on that are not as they are now (as score.ts compares them), each line's name and
  process from bom.json and the files of each line that are there (the board's code, pictures and firmware on the
  board's line only, picked as the order folder picks it); a `model.file` outside the folder is none, and a model
  whose `asset.extras.inputs` are not `model.inputs` is drawn with a note that it is of another run. With no part
  picked, its panel says first whether the check passes (or, when `stale`, what it found on the earlier design),
  which gates fail and on which parts, and the parts the risks it accepts are on. Edges are solid for a part drawn
  from its CAD, dashed for an envelope and dotted for a part drawn along a path (model `path`), whose panel says no
  gate checks it as a shape, with its `why`, and the legend names it. A folder without `pcb/` (git
  ignores it) has a keypad check of an earlier design, since the check was run on the board's zip.
  `modelView` also reads the drawing's assembly from `figure.json` (`assembly`: its steps in order, and for each part
  in the frame the step that puts it in and its `lift`; a line the drawing puts in at more than one step or moves
  apart more than one way is matched part by part to the drawing's calls by their `at`: each point goes to the part
  of the line whose box, grown by 1 mm, holds it (of several, the one whose box's centre is nearest), and the part
  takes that call's step and `lift` (a `count` 0 call, the second half of a split part, is left out). Where a call
  gives no `at`, the points are not one for each of the line's parts
  in the frame, a point is in none of them or two are in one, its parts come in at the first of those steps and
  don't move apart, and `unsure` says why, by line, as it does for a line the drawing doesn't draw, whose parts are in
  from the start; null without a `figure.json` with steps, and then there is no apart pose and no steps), the first
  stability pose's weighing, the pose the frame is drawn in (`stability`: `{ pose, massG, estimatedG, com, tiltDeg }`,
  null without one), each pose of system.json's `poses` with the stability gate's weighing of it (`poses`: `{ name,
  drop, moved, drawn, scene, mass }`, `mass` null for a pose the gate couldn't weigh; none for a system.json of an
  earlier Sprue, whose model draws the first pose alone, weighed as `stability`), and each stability problem's pose,
  the one its text starts with, weighed or not (`pose`, null for every other gate's): its `at` is in that pose.
  `probes` is system.json's, each with its `kind`, `ok` (null for a system.json of an earlier Sprue), `why`, `accept`,
  `where` it is (by kind as system.json gives it; null where its row doesn't say, or says it with a point that isn't
  three numbers, a direction of no length, a radius or an angle out of range, a box inside out or a camera whose up
  isn't square to its axis), `found`, the rest of its row, and `problems`, the places in `problems` of the function
  gate's problems and risks whose text starts with its id and a colon (`<id>: `; one that starts with two probes' is
  the longer id's), and a row of a kind the view doesn't know, or with no id, is left out. The view's Probes toggle
  draws each probe with a `where` as lines where the check casts it, as built (green where `ok`, red where it falls
  short, grey where every problem of its own is an accepted risk or `ok` is null), with the camera's planes made to
  hold them, and its panel lists each one with what it found and the parts in its way; Show draws one alone at full
  strength. The
  view's Pose list shows each pose put together: the parts it drops moved by its matrix (not drawn where it has none),
  its own `Drawn`s from its scene in place of the frame's, its centre of mass, and its marks: a stability problem's in
  its own pose, any other's where the pose leaves every part it names as built (one of no part where it leaves every
  part as built), and the legend counts those no pose shows; a line under the bar says no gate checks how the parts
  fit there, and a pinned part's panel says what the pose does to it (a part it draws along a path of its own is that
  path there). Take apart, a step and Escape go back to the product as built, and a risk's Show goes to its pose. The
  view takes the product apart along the lifts and walks the steps; the page's hash starts it in a pose as it does the
  drawing, with `part` too (`view.html#apart&step=3&part=sw5`, a part by its item id, which the 3D view tells the
  drawing the line of), and `pose`, a stability pose by its name, which only the 3D view reads (with `apart` or `step`
  it is as built). The two say what they do as events on their roots that bubble: `a2:select { line, part }` (the
  drawing gives only `line`), `a2:hover { line, part }`, `a2:step { n, of, text }` and `a2:apart { on }`. Each ignores
  its own, and the drawing takes one from inside its card (its `scope`) as its own figure in another view: it follows
  without scrolling to itself, taking the focus or saying it back, where a step chosen elsewhere on the page (the
  build steps) brings its card into view and gives it the focus. A view that mounts after the other dispatches
  `a2:ask`, and the other replies with its `a2:step`, `a2:apart` and `a2:select`, each with `reply: true`; the one
  asking goes there at once.
- `production/order-list.csv`: one row per quote line, with `need_pcs`, `order_pcs`, `pack_size` and
  `packs_to_order` (what to type into a cart that sells packs). With orders A and B, `order-a.csv` and
  `order-b.csv` sit beside it in the same columns.
- `pipeline/rates.json` (in the skill folder): the print and PCB price rules. A print rate with `materials` only
  quotes those materials (`spec.material`).
- `pipeline/fx.json` (in the skill folder): `{ usdPerEur, date, source, url, read }`, the ECB's reference rate of US
  dollars to the euro on `date`, read by hand on `read` (`pipeline/landed.ts` refuses a rate that is not a number of
  dollars from 0.5 to 2, a date that is not a day, a `read` before `date`, a `url` that is not https). Only the euro
  figures use it: `sprue handoff` writes those in `fab/order/` with it, `sprue status`, `score`, `package` and `all`
  read it when they check that folder is current, and `explorer.json`'s `handoff.italy` and the page show the same
  figures, so `sprue view` and `all` read it too. The quote stays in USD and does not read it, so changing it leaves
  `quotes.json` current, makes `fab/order/` out of date and changes `explorer.json` on the next `sprue view` or `all`;
  one Sprue can't use takes `fab/order/` away, and `explorer.json`'s `handoff` then says why. It is
  not counted in the gates' code (`sprue:gates`, below), so it leaves `faults.json` current. A folder written more
  than 31 days after `date` says its rate may be off; one written sooner says to update it for an order more than a
  month after `date`. Neither reads today's date.
- `fab/order/`: the made parts ready to order by hand (`sprue handoff`, `pipeline/handoff.ts`), git-ignored with the
  rest of `fab/`; nothing in it is edited by hand. One folder per printed, CNC or sheet-metal line but the board's,
  named by the line's id (which is why an id there takes letters, digits, `-` and `_` only):
  - `README.md`: the parts, how many, the file to upload and Sprue's price of each, the shops that share a cart, each
    cart in euros landed in Italy (below), and what is not here; `<id>.svg`: `previews/<stem>.svg` as `sprue cad` drew
    it, a picture, not to scale.
  - `<id>/<slug>-<stem>.stl` (a print) or `.step` (a CNC or sheet-metal part): `fab/<stem>.stl` or `.step` byte for
    byte, the one file to upload; `<id>/ORDER.md`: the part's flags, its file's sha256, how many (with orders A and
    B), what to choose, what the shop's viewer should show (the size `meshAudit` measures on the STL, `bboxMm`),
    what Sprue checked and did not, Sprue's price with its basis or `Not priced:` and why, "In Italy, in euros" for a
    part a shop prices (each cart it is in: a shop, or a shop and order A or B, as `quotes.json` buys it), the shops (`SHOPS` in
    `handoff.ts`, each with its steps to the cart, what its pages say, their URLs and the date they were read), how a
    shop's price comes back, and last the STOP line.
  - `order.json`: `{ written, files: { "<path in order/>": "<sha256>" } }`.

  "In Italy, in euros" (`pipeline/landed.ts`, the numbers; `handoff.ts`, the words) converts each line at
  `fx.json`'s rate to the cent on its own (a half cent up), so a part's figure and its cart's add up, and gives each
  cart a low and a high figure (one, where they meet) where it can: from inside the EU (a cart at Craftcloud's rate: the parts
  alone, as if its rate holds the shipping and VAT its terms put in its price, up to parts and shipping with 22% VAT;
  JLC3DP has none),
  and from outside the EU on a parcel worth up to €150 (the EU's €3 duty and €2 handling fee for 1 to n items, an item
  being goods with one tariff classification and description, so one line of the customs declaration however many
  pieces: 1 if its n parts share a line, n if each has its own; VAT at the checkout or on import; the low figure
  counts the duty and the fee without VAT, as when you pay them at clearance of a parcel whose VAT IOSS collected, the
  high one with 22%, as when the seller charges them at checkout or the courier collects the import VAT). A cart with
  a line priced from a shop's quote lands by its shop's rule (`QUOTED`: Weerg, Laserbend3D, Laserboost and Xometry
  Europe from inside the EU, JLCCNC and JLC3DP from outside, Craftcloud from either side), each price's VAT as its
  quote records it (`shopQuote.vat`, a total with VAT taken as read for an address in Italy where `shopQuote.readFor`
  records it; where it records none, as read for Italy, or from a seller in another EU country whose parcel may ship
  from there as read for Italy or that country, as the words say; a
  line at a print rate beside it as that rate's rule has it; Craftcloud's every price as not saying, since the
  partner that makes the part may be on either side of the border) and the shipping
  `catalog.json` records for the shop (in euros at the rate `shippingUsdPerEur` records, where it records one), counted as the shipping to Italy: with VAT or without as `shippingVat` says,
  taken as a price whose quote says the same (Craftcloud's as not saying), and where it does not say, as it is (low)
  and with 22% VAT (high). A Craftcloud cart whose every line is priced from a quote naming the country its partner
  ships from (`shopQuote.shipsFrom`), all in the EU or all outside it, lands from that side instead, each quote's VAT
  and its shipping's as recorded: from inside the EU, Germany's 19% (All3DP's own rate) where a partner is in
  Germany (for every line, as Sprue does not split the cart), Italy's 22% where none is; from outside, as JLCCNC's,
  without DDP, and from partners in two countries outside it, as a parcel from each country, each with its own €150
  line and at least an item (each counting a line riding in the cart at its higher reading only, as Sprue can't say
  which parcel it goes in, so a parcel over €150 only with it may be over it),
  where every parcel is up to €150 the figures adding up their duties and fees and the one shipping figure. From
  outside, where a partner's country has a trade agreement or customs union with the EU (`landed.ts`'s
  `PREFERENTIAL`, DG Trade's table of agreements in place less four partnership and cooperation agreements; not the
  EU's GSP or its overseas countries and territories), the low figure is the lower of the reading through IOSS and
  the one without it: the parts from that country, taken as made there and declared in full (H1) with the preference
  claimed (goods that benefit from the EU's preferential measures: of the country's preferential origin, or under a
  customs union, Andorra's, San Marino's and Türkiye's, in free circulation there), pay their preferential rate,
  counted as nothing, in place of the €3 (Delegated Regulation (EU) 2015/2446, Article 1, point (24), as replaced by
  C(2026) 2760; the Commission's guidance, 5.4), and every price, the shipping, the €2 fee and the €3 on the other items (another country's parcel, what rides
  along) take 22% VAT on import, for the fewest items: a price or shipping that does not say whether it holds VAT
  counts as not holding it there. Not where a price or the shipping holds VAT, or a line riding along from a shop
  outside the EU has its VAT charged at checkout (`iossRider`: its price holds it, or its shop's IOSS collects it
  whatever its price says, `QUOTED`'s `ioss`, JLC3DP's by its notice; JLCCNC's page says so only of eligible orders):
  collected at checkout from outside the EU, it is IOSS's, which takes the €3 all the same; the words then say so, and where the reading without IOSS is no lower, what it comes to. A rider's VAT from a seller
  in the EU is that seller's, and one from a shop Sprue has no rule for, or that may be on either side of the border,
  is not known to be IOSS's, so neither stops the reading without IOSS. Nor where another cart of the hand-off shows
  the same seller charging VAT at checkout on a parcel up to €150 from outside the EU (`sellerIoss`: a price in a cart
  of its shop or that cart's shipping holding VAT, or a line of its shop riding with VAT in its price): Sprue takes a
  seller in IOSS to use it on all its parcels up to €150, so on this cart's too, and the words name that cart.
  Where a parcel from such a country is up to €150 beside one over it, so there is no figure, the words say it takes
  the €3 where its VAT is collected through IOSS and the preferential rate without IOSS; where a price in a parcel up
  to €150 or the shipping holds VAT, or another cart shows the seller using IOSS, that the €3 stays; and where a line
  riding along has its VAT charged at checkout, that it is through IOSS if the parcel holds that line, as Sprue can't
  say which parcel does. A country is matched by its other names too (`OUTSIDE_ALIASES`, "&" for "and", a name written
  inverted such as "Korea, Republic of" or "Korea (the Republic of)", a leading "Kingdom of", "Principality of", "Grand Duchy of" or "Commonwealth
  of"), and `sprue validate` says whether a `shipsFrom` name
  is read as one of them. A Craftcloud line riding in another shop's parcel counts toward that parcel's €150 by its own quote:
  where the quote names the country its partner ships from, by its word on VAT (a price with VAT from a partner in
  Germany counts without Italy's 22% at one reading and without Germany's 19% at the other, from anywhere else
  without Italy's 22%), and as not saying where it does not, or where the line is at Craftcloud's rate. From
  inside the EU it clears no customs: a price without VAT takes the seller's own country's rate (low) up to Italy's
  22% (high), since a seller in another EU country charges Italy's, but may charge its own where the parcel ships from
  there and its sales to people in other EU countries stayed under €10,000 this year and last; one with VAT stays as
  it is, up to Italy's rate in place of the seller's (as it is in both where its quote was read for an address in
  Italy, `shopQuote.readFor`); one whose quote does not say counts as holding VAT (low) and as
  not (high). From outside, the low figure takes 22% on a price without VAT and the others as they are, the high one
  22% on every price without it, on the shipping (but one `shippingVat` says holds VAT), the duty and the fee; a JLC3DP
  parcel `shippingVia` says goes by EuroPacket counts as shipping DDP, the duty with 22% VAT at both ends and no fee,
  and its words say so (JLCCNC's own page names no such line, so its parcel counts the fee by any service). Its parcel counts toward €150 without VAT or
  the shipping `catalog.json` records (a price that holds its shipping, as Craftcloud's does or one whose shop's
  shipping is 0, counts with it), a
  price whose quote does not say first as holding it, then as not (and a parcel of a cart in parcels first without
  what rides with the cart, then with it); where the two fall on either side, the parcel may
  be over €150 and gets no figure from outside the EU, and it says so. A shop not in `QUOTED` gets Sprue's figure
  only. A parcel's VAT toward €150 is each price's own: one at Craftcloud's rate, in its own cart or riding in another's
  (its shop's price holds VAT where it applies), a rider's from a quote that does not say where its partner ships
  from, or one with VAT from a shop Sprue has no rule for, as not saying, one at JLC3DP's rate, which leaves VAT out,
  as it is, and one with
  VAT from a seller in another EU country for a part that ships from there (a Craftcloud rider's only where its quote
  says Germany, where Craftcloud sells from) at its own rate and at Italy's. A cart of several lines with a quote among them
  counts as one parcel (a Craftcloud cart from partners in two countries outside the EU, as one from each), and where it
  may come from outside the EU its words say the shop may ship a parcel's lines apart. For a cart at a print service's rate, the
  shipping is the quote's `ship:<shop>` line when it has one, for `request.json`'s region, not a price to Italy; where a
  cart has none, its figures say they are before shipping (a cart at Craftcloud's rate, whose price holds shipping,
  only the high ones). JLC3DP's figure leaves
  out the 40% US advance tax `rates.json` holds, and its $0 shipping there is a placeholder the quote doesn't count.
  A line that rides in the cart's parcel (`catalog.json` `shipsWith`), bought or a made part's, counts toward the €150
  and the items (from inside the EU, toward neither), not toward the figures, and the README names it with its cart; a cart that rides in another's parcel
  gets no figure of its own (in a parcel from inside the EU, it adds no import charges), and one Sprue does not land (a shop with no rule) says its riders are in the parcel its
  checkout charges. A parcel within €20 of €150 says it may fall on either side. A parcel over €150 gets no
  figure from outside the EU (the duty is the parts' own tariff rate; a JLC3DP parcel from its quote that `shippingVia`
  says goes by EuroPacket pays the duty, the VAT and the courier's fee at JLC's checkout); a shop with no rule in `ITALY` (or, for a cart
  with a line from a shop's quote, in `QUOTED`) gets its figure in euros and no range. No figure holds the courier's own fee, which the words give for JLC (JLCPCB's FAQ, whose EuroPacket line, the words
  add, pays no €2 handling fee: both figures still count it but where `shippingVia` says a JLC3DP cart priced from its
  quote goes by it), nor
  Italy's own €2 a parcel, put off to 1 January 2027 by a decree that was still to be made law when Sprue read it (9
  November 2026), as the 2027 budget bill would repeal it: the import charges block says what Sprue read and on what
  day, so it stays true as days pass, and that the €3 was to end on 1 July 2028 once the folder is dated on or after
  it. The README's notes under its table are only those its carts need. Each line is converted on its own (JLC3DP's
  dollars without the US tax are rounded to the cent first, as shown), so a figure of several lines can be off its
  dollars converted at once by up to half a cent a line, and the rate's sentence says so. A part bought in orders A and
  B is the two orders added up, and says the quote's one-order figure where that differs by a cent.
  It is written into `order.part/` first and then renamed, so it is there whole or not at all. It is out of date once
  `checks.json` has a failing check, `sprue handoff` would refuse on anything else (a made line's own problem, or the
  file of any line, a bought one too, that is not a current export or whose mesh fails), `quotes.json` is not of the
  files as they are, the whole product fails its check, the folder `sprue handoff` would write now (with order.json's
  own `written` date) differs from the record, or a file of the record is changed or gone; a file added to it is not
  counted. It is out of date too while it can't be tied to the parts: `bom.json`, `design.json`, `quotes.json`,
  `checks.json`, `request.json`, `pipeline/rates.json` or `pipeline/fx.json` doesn't parse or can't be used, there
  is no `checks.json`, or a line of `bom.json` is one Sprue can't read, since each `ORDER.md` says a folder still there is current (`sprue handoff` writes it again in seconds).
  `sprue status`, `score`, `package` and `all` remove it then, and `sprue cad` always. A `rules.ts` edit with no `sprue
  check` after it is not seen, as everywhere `checks.json` is read.
- `pcb/`: the board's files, git-ignored; nothing in it is edited by hand. `sprue pcb` writes the Gerbers, the
  drill files, the zip, the netlist, `drc.json` and `board.json`, and removes `verify.json` and `order/`, which are
  of the board before (an earlier `readback.json` stays, and its `inputs` say which board it read). `sprue
  verify` writes `readback.json`, `kicad.json`, `verify.json` and `order/`; `sprue cad` writes `readback.json` too,
  without the self-test.
  - The files to make the board from: `<slug>-F_Cu.gtl`, `-B_Cu.gbl`, `-F_Mask.gts`, `-B_Mask.gbs`,
    `-F_Silkscreen.gto`, `-Edge_Cuts.gm1` (Gerber X2), `-PTH.drl` and `-NPTH.drl` (Excellon), and
    `<slug>-gerbers.zip`, those eight files, the one to upload to a fab. The copper layers carry the X2 netlist
    attributes (`cad/pcb.mjs`, Layers, above).
  - `<slug>.d356`: the IPC-D-356A netlist for a fab's electrical test: every pad, via and non-plated hole, a pad on
    no net as `N/C`, in inches, `UNITS CUST 0`, in the Gerbers' coordinates.
  - **The audit** (`sprue pcb`, and the first layer of `sprue verify`) is ours, at least as strict as each fab
    profile, not a fab's own check. It runs three checks:
    - Intent (`pipeline/pcb/intent.ts`): every placed footprint matches its reference (so a mirrored or moved one
      fails), each socket's A pad reaches exactly one GPIO of the Pico and no supply, control or ground pin, no GPIO
      serves two keys, each B pad reaches a GND pin, and the nets are the ones design.json's keys and `keyMap` mean,
      with nothing else joined; a socket goes on the bottom only, where its reference is drawn, and an assembly step
      that names a key on another GPIO than `keyMap` fails. A board with a Pico and no keys has no `keyMap` to hold
      its nets to, but no supply (VBUS, VSYS, 3V3(OUT), ADC_VREF) or control pin (RUN, 3V3_EN) of the Pico may be on
      its ground, and a net with VBUS or VSYS on it may hold no other pin of the Pico but 3V3_EN: 5 V on a GPIO, RUN,
      ADC_VREF or 3V3(OUT) would damage it.
    - Fit (`pipeline/pcb/fit.ts`): the parts held to the params the case is built from, to 0.05 mm: the outline
      `pcbWidthMm` x `pcbHeightMm` with `pcbCornerMm` corners, socket K<n> at key n of the grid (`keyRows`,
      `keyCols`, `keyPitchMm`, `pcbEdgeToKeyMm`; numbered from the bottom left, row by row) turned 0 or 180 degrees,
      the Pico at `controllerCenterXMm`, `controllerCenterYMm` with its body `controllerLengthMm` x
      `controllerWidthMm`, and a screw hole of `screwClearanceMm` at each corner `holeInsetMm` in, with copper kept
      `bossOuterMm` / 2 from it. A part the board places whose params design.json does not give under these names
      (the ones the case and the design checks read) is an error that names them, so a param called something else
      does not leave the part unchecked; the Pico's turn, USB end to +x, is checked whatever the params. `drc.json`
      `fit` lists what it checked, and `sprue verify`'s audit line says it.
    - DRC (`pipeline/pcb/drc.ts`, with `rules.ts`): clearances, widths, edges, holes, thermal spokes and silkscreen
      on the geometry, then connectivity read back from the very shapes written to the Gerbers: every net in one
      piece, no two nets touching, every netted pad reached, every thermally relieved pad reaching the pour by at
      least 2 spokes, no neck of pour thinner than the minimum (a track's width is checked on the track). Each
      written Gerber is read back as a Gerber reader would and must print exactly those shapes with those netlist
      attributes, and the `.d356` must read back as exactly the board's pads, vias and holes.

    With any error, and when the board code throws or the router finds no way, the zip, the Gerbers and the netlist
    are not written (old ones are removed) and `drc.json` says why. `previews/pcb-top.svg` and `pcb-bottom.svg` (the
    bottom mirrored and labelled) show the board as the files draw it and are committed.
  - `drc.json`: `{ inputs, reads, rules: { name: { value, note } }, errors: [string], warnings: [string], nets: {
    "<net>": { pads: [string], connected } }, pinMap, intent, fit: { checked }, measured, fabs, stats }`.
    - `inputs` fingerprints the board code and the modules it loaded (`reads.modules`, each by its path from the
      product folder, one that it tried and is not there as missing), the params, the keyMap and the assembly
      steps, the kit (with the firmware's generator and runner, `pipeline/firmware/` and `harness.py`, `readback.py`
      and `requirements.txt`), the footprint references, and the keys of design.json and bom.json the board code
      read, which `reads` lists (`{ design: ["assembly", "slug"], bom: [], modules: ["cad/pcb.mjs"] }` for the
      keypad; `"*"` is a whole file, and a key read through its descriptor counts). Each object's keys are taken
      in order, so params written in another order are the same board. Every later file of the board carries the same
      `inputs`, so a stale one shows.
    - `intent` is the circuit design.json means, `{ controller, keys: { "<key>": { gpio, pin } }, ground: { pads,
      pins } }` (null when it could not be built), by the reference's pin numbers.
    - `measured` is the board's smallest of each feature a fab limits, `{ "<feature>": { mm, at } }` (the narrowest
      copper, the closest two nets, the smallest via ring, and so on, with where it is), and `fabs` holds it to each
      profile: `{ jlcpcb: { name, ok, why: [string] }, pcbway, oshpark, aisler }`, `why` saying which feature is
      outside that fab's limit.
  - `board.json`: the board as drawn, for the read-back of the written files: `{ inputs, slug, frame, board: {
    width, height, corner, outline }, files: { "F.Cu": "<slug>-F_Cu.gtl", ..., PTH, NPTH, netlist, zip }, pads: [{
    id, ref, num, name, kind, mustConnect, net, x, y, w, h, shape, layers, drill }], vias, drills: { plated,
    nonPlated }, pours, nets: { "<net>": [pad id] }, singles, silk, intent, intended, firmware, firmwareCode, rules }`.
    It is written even when the audit has errors, though not when the board code throws.
    - `silk` is the top silkscreen as the fab prints it, `{ strokes: [{ pts: [[x, y]], width }], dots: [{ x, y, d }] }`
      in mm in the board's frame, with what falls on a mask opening, a via, a hole's keepout or the board's edge cut
      away: the figure's `board()` draws it, with the top layer's `pads` (`reference/figure.md`).
    - `nets` is what the board code drew (a pad on no net is a net of its own) and `intended` the netlist design.json
      means: `[{ net, pads, anyOf? }]`, each key's A pad with its GPIO pin, and the ground (every B pad with at least
      one of the controller's ground pins, `anyOf`); a controller or socket pad listed nowhere is meant to be joined
      to nothing.
    - `firmware` is the keys the firmware reads, `[{ key, gpio, row, col, kc, code }]` (each socket, the Pico GPIO
      its A pad is wired to, its row from the top and column from the left, its KMK key name and HID usage code), or
      null for a board without keys; `firmwareCode` is the `code.py` written for them, `{ file, sha256 }`
      (`firmware/code.sprue.py` when `firmware/code.py` is the user's own).
    - `rules` is the rules the audit held the board to, which the read-back holds the files to.
  - `kicad.json`: the KiCad cross-check (`pipeline/pcb/kicad.py`, run by the read-back's Python, which finds KiCad's
    own for the DRC): the board rebuilt in KiCad from the zip and KiCad's DRC on it. `{ inputs, slug, ok, status:
    "pass" | "partial" | "fail" | "not run", zip: { name, sha256 }, kicad, tested, python, note?, errors, rebuilt?: {
    pads, vias, npth, tracks, outline, pours: [{ layer, net, touches }] }, ruleSets: [{ id, title, source, ruleFile,
    status, note, ruleFileLoaded, canaryHits, loaded, errors, warnings, ignored, fillMm2, fillAfterMm2,
    skippedRules? }], netlist: { ours, kicad, matched, onlyOurs, onlyKicad, ok } | { ok: false, error } | null,
    selfTest: { ok, ran, cases: [{ fault, expect, ok, got }] } | null, seconds? }`. `kicad` is the KiCad that ran
    (null when none was found, or when the rebuild stopped before one was looked for), `tested` the one the check and
    the pinned rule files were proved on, and `note` why KiCad's DRC with our rules did not run, when it did not.
    `errors` are what the rebuild found before any DRC (copper KiCad cannot hold as items, which stops it with no
    `rebuilt`; a pour touching two nets), and either is `fail` with or without KiCad; each rule set's `errors` are
    KiCad's violations of any severity but warning, less those about what the rebuild has no part in (`ignored`:
    footprint libraries, courtyards, silkscreen). `fillMm2` and `fillAfterMm2` are the pours' copper as loaded and
    after the DRC, the same when KiCad did not refill them. `skippedRules` (a fab's own file only) names the rules
    KiCad skipped because their conditions did not compile, found by a probe run that reads the file as KiCad 7 does
    (a line starting with `#` is a comment, a rule's last condition is the one it keeps); null when the probe did not
    run, or the file's brackets or quotes do not balance. The netlists are compared net by net, each record of ours
    paired with one of KiCad's within 0.0001 in (a unit of the file, which two writers may round either way);
    `onlyOurs`/`onlyKicad` give each record left over as `<net> at (x, y) mm`, to 0.001 mm. `partial` is a pass in which a fab's rule file
    did not load, KiCad skipped some of its rules, or no fault could be put in (`selfTest.ran` false). It does not
    hold back the board. kicad.py exits 0 on pass or partial, 1 on fail, 5 when no KiCad was found and 6 when one was
    found but its DRC did not run.
  - `readback.json`: the read-back of the shipped files (`pipeline/pcb/readback.py`, Python 3.12+ with gerbonara
    1.6.3 and shapely 2.2.0 from `pipeline/pcb/requirements.txt`, run with `-I`). Another reader than our writer reads
    only the zip's Gerbers and drill files and the `.d356`, with `board.json` for where the pads are and the intended
    netlist. `{ inputs, slug, ok, files: { zip: { name, sha256, files }, netlist: { name, sha256 } }, tools, checks:
    [{ id, checked, ok, errors, ran? }], errors, warnings, nets: { "<net>": [pad id] }, stats, selfTest? }`. The
    checks, in order:
    - `files`: the zip unzips and holds exactly the files `board.json` lists; each Gerber's `%TF.FileFunction%`
      matches its name (a Protel extension, KiCad's layer name such as `-F_Cu.gbr` or Aisler's such as
      `.toplayer.ger`), and each drill file's its PTH or NPTH name; each file states its unit once and holds only the
      statements our writer writes, in one absolute format and with one M02, last, so no step and repeat, mirroring,
      rotation, scaling, offset, incremental coordinates, aperture macro or aperture with a hole, all of which a
      fab's CAM applies; every file parses, and a netlist in the zip, `.d356` or `.ipc`, is the very `.d356` read
      back. A file it cannot read through, such as a zip cut short, fails here with the reason, and the checks after
      it do not run (`ran: false`).
    - `outline`: exactly one closed outline, `board.json`'s, of its size and where it is, the copper inside it and
      the rules' `edgeMm` from it.
    - `drills`: the drill files hold exactly the board's holes.
    - `copper`: each layer painted in file order, the non-plated holes punched out, the islands joined where a
      plated drill lands; every pad has copper at its centre.
    - `sizes`: each pad flashed at its size and shape and at least 99% of it copper once every object is painted,
      so a clear object drawn after a pad does not eat it; every track, spoke and dot at least `trackMinMm` and every
      via at its size; every plated drill with its ring on both layers; copper of two nets `clearanceMm` apart; and
      no pads joined only through copper narrower than `trackMinMm` less 0.05 mm.
    - `mask`: every pad's opening covers the pad and `maskExpandMm` round it, the mask open nowhere but over the pads
      and the non-plated holes, and the legend `silkPadGapMm` from every opening.
    - `intent`: the netlist that copper makes against `intended`: OPEN, SHORT, a controller or socket pad listed
      nowhere being a net of its own.
    - `netlist`: the `.d356` read by gerbonara: every pad, via and hole where the board has it, on its net, and the
      copper joining exactly what it says.
    - `x2`: each copper object's `%TO.N` is the net its copper joins, and each pad has its `%TO.P` flash; gerbonara
      keeps no attributes on regions, so the pour's go unchecked.

    `nets` is the extracted netlist, each piece of copper with two or more pads, named by the net design.json means
    for them (two names joined by `+` for a short); with no keys, the intended nets are the ones the audit passed.
    `selfTest` (with `--self-test`, as `sprue verify` runs it) puts a cut round a key's pad (or any pad on a
    shared net clear of plated drills), a sliver across a key's socket and one from the Pico's VBUS through VSYS to
    GND into copies of the files, each where the board has something to put it on, and passes only if each fails and
    an unchanged copy passes: `{ ok, ran, control: { ok, errors }, cases: [{ fault, expect, ran, ok, got }] }`. With
    no fault put in, `ran` is false: the self-test did not run, which `sprue verify` calls unverified, not
    failed, and the scorer and `sprue package` refuse the zip, saying so. `inputs` is `board.json`'s, which is `drc.json`'s, and the fingerprint covers
    `readback.py`.
  - Running `readback.py`: it prints `read-back: running on Python <version>` on stderr first, and exits 0 when every
    check passed, 1 when one failed, 2 when there are no files to read, 3 when gerbonara or shapely is missing or not
    at its pin, and 4 when the Python is older than 3.12. `sprue verify` runs it with `$SPRUE_PYTHON`, else
    `~/.cache/sprue/venv/bin/python3` once that venv is made (in the cache `SPRUE_CACHE` moves; a venv whose
    Python is gone is said, not passed over), else `python3`. Without that first line nothing ran it (a macOS
    `python3` stub with no developer tools, a pyenv shim with no version set), which is unverified, not failed. On
    that, 3 or 4 it prints what to do: the venv made with `--clear` (so a venv made with an older Python is made
    again, not kept) by a Python 3.12 or newer the PATH has (`python3`, else `python3.14`, `3.13` or `3.12`), or,
    with none, install one first; with `$SPRUE_PYTHON` set, to point it at Python 3.12 or newer.
  - `verify.json`: `{ slug, inputs, status: "verified"|"failed"|"unverified", zip, order, note, layers: [{ id, title,
    checked, status: "pass"|"fail"|"not run", result, errors, fix?, blocks?, aside? }] }`.
    - `layers`, in order: `audit`, `readback` and its `self-test`; for a keypad `firmware` and `firmware-self-test`
      (`fil.json`, below) and, when `firmware/code.py` is the user's own, `your-firmware` (`blocks: false`: its
      failure is the code's, said with ⚑, and the board is verified without it); `kicad`, the KiCad cross-check
      (`kicad.json`, above; `blocks: false` too, `aside` says why); and last `order`, the hand-off. A layer that
      cannot run is `not run`, with why: the read-back without files from a passing audit, the firmware without a
      passing read-back, KiCad without a read-back that found no errors or without KiCad's Python, the order files
      without every layer that holds back the board passed.
    - `status`: `verified` when every layer that holds back the board passed (one with `blocks: false` that failed
      or did not run is named on the VERIFIED line and in the order README); `failed` when one failed; `unverified`
      when the read-back could
      not run (no Python 3.12+, gerbonara or shapely), its self-test could put no fault into the board, or the
      firmware could not run (CircuitPython, KMK or rp2040js neither cached nor fetched, or the emulator out of the
      computer's time), which is not a pass. `sprue verify` exits 0 when verified, 1 when failed and 2 when
      unverified, or when the product has no board (`cad/pcb.mjs`) to verify, which writes no `verify.json`.
      `sprue status` counts the file only once it says verified, and only while it is of the board in `pcb/` now
      and `sprue package` would take its zip; once the board, its zip or the kit changed, once bom.json and
      design.json no longer give one board to order (below), or once the order folder it names is gone or of another
      order, it shows `(stale)`, and `sprue verify` is next again.
    - `order` is `{ dir: "pcb/order", fabs: [{ id, name, zip, sha256, files }], skipped: [{ id, name, why }] }`, or
      null when no order folder was written.
  - `order/`: the board ready to order by hand (`pipeline/pcb/order.ts`), written only when every other layer
    that holds back the board passed (the KiCad cross-check and the user's own firmware do not), into `order.part/` first and then renamed, so it is there whole or not at all, and only when bom.json's
    PCB line and design.json give one board: the same thickness (`spec.thicknessMm`, `pcbThicknessMm`, a number of
    mm, or a string of one with or without "mm"), 1.6 mm, which every fab profile was checked for, and 2 layers.
    Otherwise the order layer fails and names both values. The board's PCB line is the one whose `file` is the
    board's zip, however its path is written (as the scorer finds it, below), else the first PCB line that names no
    file: a switch plate ordered as a PCB is not held to the board.
    - `README.md`: the board's size, layers, thickness, copper and finish, its smallest features from `drc.json`
      `measured`, the fab profiles it passes with a price for each, every layer of the verification with its result
      (the firmware said to have run only when its layer passed, and the parts to lay on the prints only those the
      board places), and the board's fingerprint and the zip's sha256.
    - `order.json`: `{ inputs, zip: { name, sha256 }, texts }`, which ties the folder to the board, and `texts` the
      sha256 of what the texts take from bom.json and design.json: the layers, the thickness, the finish and how many
      boards.
    - `<slug>.d356`, and `pcb-top.svg` and `pcb-bottom.svg` with their size in mm, to print at 100% scale.
    - A folder per fab profile the board passes, `jlcpcb/`, `pcbway/`, `oshpark/` and `aisler/`, each with
      `<slug>-<fab>.zip` and `ORDER.md` (where to upload, the steps, the settings, the price with its source, the date
      it was read and why it is unverified, and last the STOP line, "STOP: do not upload, quote or pay without your
      explicit OK."). Each zip holds the board's own Gerbers byte for byte under that fab's names, and its drill
      files in that fab's format: JLCPCB the board's zip as it is (Protel names, mm with a decimal point); PCBWay
      KiCad's names (`-F_Cu.gbr`, `-F_SilkS.gbr`, `-Edge_Cuts.gbr`), `-PTH.drl` and `-NPTH.drl` in inches with a
      decimal point and the netlist as `PCBWay_netlist.ipc`, as its KiCad plugin writes them; OSH Park `.gtl`,
      `.gbl`, `.gts`, `.gbs`, `.gto`, `.gko`, `-PTH.xln` and `-NPTH.xln`; Aisler `.toplayer.ger`, `.bottomlayer.ger`,
      `.topsoldermask.ger`, `.bottomsoldermask.ger`, `.topsilkscreen.ger`, `.boardoutline.ger`, `.drills_pth.xln`
      and `.holes_npth.xln`; OSH Park's and Aisler's drills in inches in the 2:4 format with every zero kept.
      `sprue verify` reads each zip back with `readback.py`, as it read the board's own, and writes the folder only
      when every one passes. With a finish other than HASL, Aisler's `ORDER.md` says first that HASL Budget, the
      service the board was checked against, makes HASL only, and JLCPCB's $2 price is said to be HASL's.

    `sprue pcb` removes the folder, and `sprue score`, `package` and `status` remove it once its `order.json`
    is not of the board and the zip in `pcb/` now, or bom.json or design.json no longer give the quantity, layers,
    thickness and finish its texts say. Nothing is uploaded, quoted or ordered: in every command, fetch refuses each fab's
    host and every order or payment call (`guardNetwork`).
  - What the scorer and `sprue package` take: the board's BOM line is a PCB line (`process: "pcb"` or `role:
    "pcb"`), any line whose `file` is in `pcb/` however its path is written (`./pcb/x.zip`, its absolute path, or
    through a link: `board/x.zip` with `board/` a link to `pcb/`, `../../examples/<slug>/pcb/x.zip` through the
    `products/` link), or any line whose `file` is a copy of a file in `pcb/`. A `file` is found from the product
    folder, so an absolute path is the file it names. `sprue score` counts it
    as ok only when it names the very zip the read-back read (`pcb/<slug>-gerbers.zip`, not one of that name
    elsewhere), `drc.json` has 0 errors, every net connected and an `inputs` that is still the board's, and
    `readback.json` passed with its self-test, carries the same `inputs` and read the zip and the netlist that are
    there now (by sha256), and, for a keypad, the board's own firmware passed on this zip and this board with its
    self-test (`firmware/fil.json`: a failure holds until the zip or the board's firmware changes, however often the
    board is built again, and a `code.py` of the user's own does not clear it; a missing or stale `fil.json` refuses
    it too, and the detail says to run `sprue verify`). `sprue cad`'s read-back has no self-test, so after it the
    score reads "not yet" until `sprue verify` runs, and it keeps a self-test that failed on the same zip. `sprue
    package` copies the zip on the same terms, and removes one an earlier run copied. Both refuse it, as `sprue verify`'s order layer fails it, while bom.json and
    design.json do not give one board to order (the thickness or the layers above), saying why.
- `firmware/` (a board with key sockets and a Pico). `code.py` and `README.md` are the product's own files, kept
  with it like `build-plan.md` (the examples ship them); `fil.json` is the report of one run on the files in `pcb/`,
  and like them this repo does not commit it.
  - `code.py` and `README.md`: written by `sprue pcb` once its audit passes (and removed when it fails). A
    `code.py` that `sprue pcb` did not write (it has no line saying so; one that says `distinta pcb`, Sprue's name
    before the rename, is its own too) is the user's, and stays: the board's
    firmware goes to `code.sprue.py` beside it. Whether a board has firmware is `board.json` `firmware`, not
    whether a `code.py` is there. `code.py` is KMK on CircuitPython for the Raspberry Pi Pico: a `KeysScanner` on the
    GPIO each key's socket is wired to on the routed board, in reading order (the top row first, as the keypad is
    seen from above), with the Pico's pull-ups and `value_when_pressed=False`, and a keymap of `KC.N1` to `KC.N9` for
    K1 to K9 in the same order, for the user to change to shortcuts. `README.md` says how to put it on the Pico, with
    links to the CircuitPython UF2 and the KMK commit `sprue verify` tests, and which key types what. `sprue
    package` copies both into `production/firmware/`, with the board's zip only, and only a `code.py` that is the
    one `sprue pcb` wrote for this board (`board.json` `firmwareCode`) or the user's own whose run passed on this
    zip.
  - `fil.json`: the firmware in the loop (`pipeline/firmware/fil.ts`), written by `sprue verify` and kept until
    the next run. CircuitPython 10.3.1 and KMK at a pinned commit, with the board's own firmware as `sprue pcb`
    wrote it (made again from `board.json` and held to `firmwareCode`'s sha256, so an edited `code.py` is not taken
    for it), booted in rp2040js 1.4.0, each GPIO driven by the piece of copper `readback.json`'s `nets` joins it to
    (ground, the 3V3 supply, another GPIO, or its own pull-up), each key and each pair of keys pressed. `{ inputs,
    slug, ok, note, firmware: { file, sha256 }, netlist: { file: "pcb/readback.json", zip, zipSha256, sha256 },
    tools: { circuitpython, kmk, rp2040js }, keys, checked, errors, presses: [{ keys, want, got, ok }], selfTest: {
    ok, cases: [{ fault, ok, got }] }, stats, yours? }`.
    - `firmware.file` is `firmware/code.py` or, beside the user's own, `firmware/code.sprue.py`.
    - A press passes when the keyboard reports exactly the keycodes `want` (HID usage codes) and then nothing once
      the keys are let go, and with no key pressed it must report nothing; an error names the key and what the
      copper does there.
    - `selfTest` puts into the read-back's netlist a key's GPIO joined to ground and, with two keys or more, two keys
      swapped and two keys' GPIOs joined, and passes only if each makes a key come out wrong.
    - `yours` is the user's `code.py` run after it on the same copper, each key on its own: `{ file, sha256, ok,
      checked, errors, types: [{ key, codes, names }] }`, failing only for what no keymap means (it cannot be run,
      such as a `code.py` too large for the drive, it does not start, a key reads held with none pressed or does not
      let go, or no key types anything).
    - The run has 600 s of the computer's processor time (not the clock's, so a computer put to sleep mid-run uses
      none of it). One that runs out is unverified, not failed, and writes no `fil.json`.
    - `inputs` is `readback.json`'s. The emulator is fetched into `~/.cache/sprue/firmware` (`SPRUE_CACHE` moves
      it; `SPRUE_OFFLINE=1` fetches nothing), each file pinned by sha256 and each folder by a digest of its files.
- `shots/<name>.png`: screenshots of the figure card on `view.html`, written by `sprue shot`, for checking the
  figure.
- Written by the commands: `explorer.json` (what the website's BOM explorer shows, written by `sprue view` once
  there is a quote, with each line's `needQty`; where a pick can move a made line, the orders of the made lines a
  pick's requote weighs as `ways`, `[{ at, moves, needsRider?, riders?, shipping, shipsWith? }]` (`at` each line's
  option in its `fabs`, -1 for a line not made; `moves` its lines not at their cheapest shop; `shipping` and
  `shipsWith` the order's, as the top-level ones are the quote's, `shipping` in full for the quote's own order (with
  none, the first) and for every other only the shops whose figure differs from that one's, `null` for a shop that
  one has and this one has not), the quote's own as `quoteWay`, and each made
  line's options those orders use as `fabs` (of orders a pick prices alike, only the cheapest and those within $0.011
  of it; none where one order is left), the first in full and each other as what differs from it (of `supplier`,
  `sku`, `orderQty`, `orderUsd`, `leadDays` and `mode` only those whose value differs from the first's; `quoted` true
  where only it is quoted, `null` where only the first is; and `words`, left out where its words are the first's
  `basis`, else the changes that make its words of that `basis` split at each space, each one string of its place in
  the first's words, how many words go and the words that come, each after a space, in the order of their places, as
  `"5 3 $12.00 for 5,"`; kept in full with its `basis` where that would be longer in the page or in the file, or where
  it lacks a figure the first has, as all of them are in an explorer.json written before 2026-12-01); `waysCut` where
  the search for those orders stopped short (quotes.json's paragraph above), with `ways` or none; `setsCut` where
  quotes.json has it, which the page says under the bill of materials; `setsSearched` past eight shops quoting made
  parts in catalog.json, where `sprue pick` may search for the cheapest set of them up to its limit too (a pin can make
  it stop where the quote's did not), which the page says beside the requote and by each line a pick moves, and
  `sprue bom <line>` under a line's offers (the website's Try this card then shows no pick); orders A and B as
  `phases`, each with `setsCut` where its quotes.json phase has it, which the page says by the order, `costNotes`, the
  figure's caption,
  steps and coverage as `figure`, and the whole-product check as `inspect`: `system.json` as `systemAudit` judges it
  (`verdict`), with `system` current, stale, unwritten, missing, unreadable or none, the command to `run` while it is
  not current and what it found as `report`, `faults.json` as `faultsAudit` judges it (`faults`), and the rules.ts
  rules with no scope as `unscoped`; the checks of scope assembly are in `checks`, by their `scope`; and what no check
  here reads as `limits`, `[{ kind: "mains"|"battery"|"soft"|"metal", title, detail, found: [string] }]`, left out
  when there is none: `pipeline/limits.ts` finds them in `request.json`, `design.json` and `bom.json`, SKILL.md's
  "What Sprue can't check" says what each means, and a bought supply's line (not a cord or lead) keeps mains out of
  them when its words say it plugs in or its spec has a `plug` field, as Ponder's `psu` does; and once there is a
  quote, for a product with a printed, CNC or sheet-metal part, what `sprue handoff` would write in `fab/order/` now
  as `handoff`, `{ problems: [string], parts: [{ id, name, madeBy, material, n, split?: { a, b }, upload, price,
  priced }], together: [string], italy?: { usdPerEur, date, read, carts: [{ cart, parcel, figure, eu, outside }],
  notes: [string] } }`: README.md's rows and lines, cell for cell, as plain text (`pipeline/handoff.ts` handoffView),
  or with `problems` why it would write nothing (no `checks.json` is one: `sprue handoff` runs the checks itself, the
  view reads them as `sprue check` last wrote them), and no parts. Like `inspect`, it reads files git ignores (the part
  files in `fab/`, and `pcb/` through the whole-product check), so it is what the machine that wrote it found: on a
  fresh clone, `sprue view` and the page say why none would be written until `sprue cad` has run. The site's build
  (`scripts/copy-figures.mjs`, which sets `SPRUE_RECORDED_HANDOFF=1`) has no `fab/`, so its pages show the `handoff`
  `explorer.json` holds instead. It never says whether the folder is there: `view.html` adds that as `handoffFolder`,
  `{ state: "none" }`, `{ state: "current", written }` or `{ state: "stale", why }` (not on the site's build), and the
  page shows it all under Source; each command that writes or removes the folder writes the page again; and for one
  of the skill's examples, or a copy of one (the same slug and the same brief in `request.json`), `buildReport`: the
  build-report form on Sprue's GitHub with the product filled in, which the Build tab links to under the plan
  (`pipeline/gallery.ts`; the page draws no other link there)),
  `history/NNN.json`
  (one snapshot per run that changed something, read by `sprue diff`), `view.html`, `checks.json`, `sourcing.json`,
  `quotes.json`, `build-plan.md` (Markdown), `score.json`, `system.json`, `faults.json`, `fab/` (STL, STEP, and the
  made parts' `order/` with each part's `ORDER.md` and an `order.json`), `previews/` (SVG, and `system.glb`),
  `firmware/` and `production/`.
- `entry.json` (written only by `sprue publish <slug> --out <dir>`, into that folder, never in the product;
  `pipeline/publish.ts`): what a gallery entry of the product would hold beside its sources. `{ format: 1, id, title,
  brief, stage?: { stage, status? }, licence: { spdx, file: "LICENSE" } | null, sprue: { publishedWith }, claimed: {
  note, checks?: { ran, failed, flagged }, system?: { ok, state, failed? }, board?: { state }, faults?: { ok, state,
  ran?, caught?, falseAlarms?, gates? }, score?: { pass, state } }, cost?: { batchUsd, units, region, budgetUsd?,
  includesEstimates, pricesRead?: { from, to }, current, complete, why? }, limits?: [{ kind, title, found }], flags?:
  [{ kind: "children" | "recording", title, found }], bundle, files: { "<path>": { bytes, sha256 } } }`. `id` is the
  slug; `bundle` is `sha256:` and the digest of the sources' paths and digests in order (its first 12 hex digits are
  what `sprue publish` prints), so the same files give the same entry. `sprue.publishedWith` is the digest of the gate
  code of the Sprue that printed it (`stages/score.ts` gatesDigest), and `faults.gates` the one `faults.json` was
  measured with. A claim's `state` is one word, read from what is there and never from a record's text: `passes`,
  `fails`, `stale` (the record's inputs are not the files now), `not run` (no record) or `unreadable` (not JSON).
  `checks` is counted from `checks.json` as `sprue check` last wrote it; the whole-product check is held to the files
  now by `systemAudit` (`failed` lists its failing gates' ids), the seeded faults by `faultsAudit` (the counts are
  `faults.json`'s, only when it holds them), and the board by `verifyState`, as one of `verified`, `failed`,
  `unverified`, `stale`, `not verified` or `unreadable`. The score's `pass` is `score.json`'s pass with the
  whole-product check, the seeded faults and the quote (`quoteFreshness`) of the files now and passing, and the
  quote the one `score.json` was scored on (its `cost.batchUsd`); its `state`
  is `stale` when `score.json` says PASS and one of them doesn't, and `unreadable` when a record it rests on is a link.
  A record that is a link gives no claim. `stage` is `state.json`'s stage and its status when each is a word.
  `cost.current` says whether `quotes.json` is of the files now, `complete` whether it prices every line and every
  shop's shipping (`pricingProblems`), and `why`, in a word, why not: `stale`, `catalog` (a catalog file Sprue can't
  price from), `incomplete` or `unreadable`. `limits` are what Sprue can't check in the product (`limits.ts`); `flags`
  mark a product for children (a minimum age under 14, or words for a child or a toy in the brief or the name) or one
  with a camera or microphone in `bom.json`, with what was found. No text of a record goes in it.
- `faults.json` (written by `sprue faults`, `pipeline/faults.ts`): `{ slug, ok, generatedAt, ran, caught, pct, missed,
  falseAlarms, control: { problems, stale, falseAlarms, known: [{ problem, why, seen }] }, cases: [{ id, area, fault,
  ran, caught, by, got?, broke?, new, stale, kicad?, error? }], inputs, seconds }`. Each fault of `reference/faults.json` is
  put into a copy of the product's own files (none of what a run writes), and the copy goes through `sprue cad`
  (when it has `cad/`), `sprue verify` (when it has a board), `sprue validate` and `sprue all`; so does a copy with
  no fault, `control`. A problem is `{ gate, text }`, from a command's error line, validate's list, the failed
  checks, `pcb/drc.json`'s errors, the failed layers of `pcb/verify.json` that hold the board back (KiCad's verdict
  on a board fault is `kicad`, apart), each failing gate of `system.json`, a BOM print `sprue cad` did not build, the figure's problems in its part
  of `sprue all` (gate `figure`: a line neither drawn nor hidden, a part drawn with NaN) and
  the score's misses (a missing role, an unpriced line, the cost out of its band, a file not ok). One that only says a stage did not run on these files
  (of an earlier design, not generated yet, no board zip for the whole-product check since the audit stopped it) is
  in `stale`, never a catch. A fault is `caught` only by a problem the
  control does not have, numbers aside, that names one of its `expect` words (in a score line, after the file it
  starts with); `by` names the gates, `got` the first such problem, and `new` lists up to 12 problems the control
  does not have. A problem that says code broke, wherever it was read, is a crash (gate `<gate>:crash`): an
  exception (every command prints an engine's with its class, `TypeError: ...`, as does the read-back for one it did
  not expect; the kit's own refusal of a design is a plain message and counts), JSON that does not parse, a command
  that failed, a system error (`ENOENT: ...`, also after the file a score line starts with), a whole-product gate that
  could not run (`Can't run: ...`), a read-back that stopped. A crash and the
  score's note that a print's mesh is not the volume it is priced at never catch a fault; `broke` gives the first
  crash. `kicad` is "not run" for a board fault our audit stopped before KiCad. A fault
  whose edit does not apply, whose edits were all optional and all skipped, or whose edit a later step wrote over, is not
  run (`ran: false`, `error`). `control.falseAlarms` is the control's problems that match no `known` one,
  numbers aside, and a known one the control no longer has is `seen: false`. `ok` needs every fault run and caught,
  no false alarm and no stage skipped on the control. `inputs` is the sha256 of every file of the product's own as each copy
  holds it (but the firmware `sprue pcb` wrote, which each copy writes again; a link within the product is copied as a link, made
  again from where it lands in the product, so an absolute one points into the copy; one out of it counts as the
  files and folders it reaches by their shortest name, and every other name for one already counted is a link to
  it, so each folder is walked once and a folder holding nothing is made in the copy too; a link to a folder the
  product is in counts as nothing; a link out of it that no one can follow is copied as one that fails the same way:
  to itself for a loop, to a name in `.sprue-new/` (whose folder is made, so a write lands in the copy) for one to
  nothing in a folder that is there, to a name in `.sprue-gone/` for one to nothing in a folder that is not, through
  the file `.sprue-notdir` for one through a file; each link is an input too, by where it leads, and for one out of
  the product that no one can follow, how it fails; and so is each folder that holds nothing counted (but
  `firmware/`, which `sprue pcb` makes), as `<folder>/`, since a copy makes it even so and `sprue cad` runs or not by
  whether `cad/` is there),
  and of the gates' code (`pipeline/`, `cad/`, `bin/` and `kit/`, the drawing kit the figure is checked with, but tests
  and `pipeline/fx.json`) as `sprue:gates`. A copy holds `design.json` (or the file it is a link to) without its
  top-level `costNotes` and `estimates` while each is a list of text (each such member taken out, however often it is
  there, with the comma that joined it and the spaces around that comma; every other byte as it is, so a param written
  `2.0` for `2` is another design), and `design.md` empty when it is a file no other name leads to, as no check reads
  them (it is read all the same, so one that can't be read stops `sprue faults` and the score's check of
  `faults.json`, as it would stop the explorer). A design.json that is not strict UTF-8 (Python's json stops on such a
  byte), does not parse as an object, or has a word that is not a list of text (the build plan stops on a `costNotes`
  written as text; any other shape is kept rather than judged) is copied as it is, words and all, so the copies meet
  what the product meets. So a cost note, an estimate or an edit of `design.md` leaves `faults.json` current, and a
  fault can't edit such a list, while a param, `keyMap`, the slug, an assembly step, the summary, the architecture, a
  `sprue pick` or any other edit of `bom.json` makes it stale.
