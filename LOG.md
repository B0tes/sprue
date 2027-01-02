# LOG

Newest entry first. Each run adds one entry; Tobias can reply inline.

## 2027-01-02 (each rail a part puts out is held to what it gives)
**Shipped:** the current part of PLAN's item on engineer checks that fit any product.
- A new built-in check, `rail-current` ("Each rail a part puts out gives what its parts draw"), runs on any product
  where a bought part or a board puts a voltage out for other parts (`spec.railV`: a regulator, or a board's 3.3 V
  pin). It sums what the parts on each such line draw, every piece in a unit, and holds it with the 1.25 margin to the
  most the line says it gives them in all, in the new `spec.railMa` (or `spec.railA`). Over it fails; over it only
  with the margin is flagged. A line with no figure is flagged where what is on it draws current: the Pico datasheet
  recommends under 300 mA on its 3V3 pin, and Raspberry Pi gives no figure for the 3V3 pins of a Pi's header.
- A part is on a line where its new `spec.fedBy` names it, or where every rail near what it runs from is that line's.
  One that another rail may give too is counted only where that changes the verdict, and named, to give it `fedBy`.
  `supply-voltage` now holds a part with `fedBy` to that line's rails alone and, where another line's rail gives it,
  says which to name; a battery no longer softens its fail. A `fedBy` that names no line that gives a rail stops both
  checks, and a line that gives `fedBy` must give `currentMa` too.
- A regulator that runs on another's rail is flagged, as what it takes in depends on what kind it is (a linear one
  takes in what it gives, a buck converter less, a boost converter more), which is the next step. One that says
  neither what it runs from nor which feeds it, beside another, is named. A part behind a boost converter now gives its
  own draw, and the converter what it takes in beyond that.
- Ponder's camera (3.3 V from the Pi's camera connector, by Raspberry Pi's pinout and the Camera Module 3 reference
  schematic), both mics and both lights are on its Pi's 3.3 V: 267.8 mA, 334.75 mA with the margin, and no figure, so
  it is flagged. PLAN's first-unit item now asks to measure it. Its amp, light bar and button light name the adapter.
- The keypad gives no `railV`, so the check is skipped there, saying why; its score is unchanged.
- Deferred: a converter's input current from what it gives, power delivery's ±5%, and a battery's voltage and
  currents.

**Checked:** the full suite (804 tests: 799 pass; the 5 browser tests of the 3D view fail here only on the
container's GPU stall warnings, as on 2027-01-01), lint and build; the keypad's seeded faults, 15 of 15 caught with 0
false alarms; 63 faults planted in the new code over three rounds, all caught but two that change nothing, seven of
them once a test was added; `sprue all` on both products.
**Review:** one round of three reviewers (the code, the figures against their sources, the docs), each finding checked
by another: 19 found, 16 confirmed and 3 in part, all fixed. Among them: a regulator with no `supplyV` or `fedBy` was
left out without a word, so a rail it hung off could pass; the camera's 3V3 was pin 15, which is the 15-pin
connector's, where the Zero's 22-pin connector has it on pin 22; a `fedBy` on a line with no other sign of wiring was
never read; a battery beside a part with a wrong `fedBy` turned its fail into a flag; the check crashed on a `qtyPerUnit`
given as text; the advice for a part behind a boost converter put the converter's input current on its output rail; and a battery alone skipped the check for
a reason that wasn't this check's.
**Score:** keypad PASS, $83.34 (+23.5%), 18 checks run (0 failed, 3 flagged, `rail-current` skipped), 15/15
seeded faults, files 3/3. Ponder not yet (its whole-product check fails clearance and function), $5,372.09 (+16.2%),
30 checks run, 0 failed, 13 flagged (the Pi's 3.3 V the new one), 12 skipped.
**Tobias:** nothing needed.

## 2027-01-01 (each part's voltage is held to a rail that gives it)
**Shipped:** the voltage part of PLAN's item on engineer checks that fit any product.
- A new built-in check, `supply-voltage` ("Each part has a rail at its voltage"), runs on any product whose parts
  give `spec.supplyV`, the voltage each runs from. It holds each part to a rail that gives all of it: a supply's one
  voltage, what a USB-C input's contract or a USB port gives, what comes into a module the input feeds, or a voltage
  another part puts out (`spec.railV`: a regulator, or a board's 3.3 V pin). A part's own `railV` is never its supply.
  A part no rail gives fails, saying what to put in; one the nearest rail goes no more than 5% past is flagged, naming
  each end it goes past.
- `supplyV` is read strictly: a voltage (held within 5%), its maker's range ("1.8-5.5"), or a voltage with its
  tolerance in % or V. Anything else, such as a current beside it, "abs max", "3,3 V" or a tolerance with no unit,
  stops the check with "Can't run" naming it, so no stray figure is taken for a voltage.
- USB's 5 V is read as 4.75-5.5 V: at a port, on a USB-C input, and from a supply that is a USB-C source. This follows
  USB-IF's VBUS Max Limit ECN, which gives a host's or hub's source 4.75 V to 5.50 V, where it was 5.25 V at the top.
  Power delivery's other voltages are read as fixed; their ±5% is a PLAN item, to be read from the spec itself.
- The keypad's Pico gives 1.8-5.5 V (VSYS, its datasheet's section 2.1) and passes on the port. A 15th seeded fault
  gives it a bare 3.3 V board's 1.8-3.6 V, which the check fails.
- Ponder's mics (1.62-3.6 V, Knowles' datasheet) run on its Pi's 3.3 V pins, now `railV` 3.3, and its amp on the
  adapter. Its light bar is held from 4.5 V, where the WS2812B datasheet's characteristics start, to 5.3 V, its
  absolute maximum. It is flagged, as its USB-C adapter may give 5.5 V. Its VDD actually comes through a diode at about
  4.3 V, which the check doesn't see and its note now says. The amp's note now credits its two figures as Adafruit
  gives them.
- Beside a battery bought for each unit, a part no rail gives is flagged rather than failed, as the check doesn't read
  a cell's voltage. A battery alone skips the check, saying why.
- Deferred: each rail's current (a regulator's `railMa`, the Pico's 3V3 under the 300 mA its datasheet recommends),
  and a battery's voltage and currents.

**Checked:** the full suite (see the PR), lint and build; the keypad's seeded faults, 15 of 15 caught with 0 false
alarms; 126 faults planted in the new code over four rounds, all caught but one that changes nothing, ten of them once a
test was added; `sprue cad` and `sprue all` on both products, `sprue verify` on the keypad.
**Review:** one round of three reviewers (the code, the figures against their sources, the docs), each finding checked
by another: 26 found, 24 confirmed and 2 in part, all fixed. Among them: a voltage followed by a current or a clock was
read as a voltage; USB's 5 V was read as exactly 5 V; a part passed on its own 3.3 V pin; a battery anywhere in the BOM
skipped the check; an unreadable `pdV` was dropped without a word. A check of those fixes by three fresh reviewers,
each checked by another: 26 found, 23 confirmed and 3 in part. Among them: "12 ±10" was read as 2-22 V; the same
USB-C charger was read as 5 V or 4.75-5.5 V by how its label was written; a coin cell turned every fail into a flag;
a rail past both ends of a range named only one; the light bar's top was its absolute maximum, which the flag's advice
didn't fit. All are fixed except power delivery's ±5%, documented as not read and now in PLAN.
**Preview:** https://anatomy-2-git-claude-2027-01-01-supply-voltage-b0tes-projects.vercel.app
**PR:** #95, stacked on #94
**Metric:** keypad score PASS: coverage 100%, 0 failed of 18 checks, $83.34 (+23.5%), files 3/3, the whole product
ok, seeded faults 15 of 15 caught with 0 false alarms. Ponder not yet (its whole-product check), $5,372.09 (+16.2%),
29 run, 0 failed, 12 flagged, 12 skipped.

## 2026-12-31 (Ponder's power is held by the built-in check, from each part's own current)
**Shipped:** Ponder's part of PLAN's item on engineer checks that fit any product.
- Ponder's own `power-budget` rule is gone and the built-in `usb-power` check is on for it again. Each of its parts
  now gives its own `spec.currentMa` in bom.json, with its source in the line's notes, in place of the part figures
  design.json held (`piPeakMa`, `cameraMa`, `ledChannelMa` and the rest); the supply's own figures now come only from
  its BOM line, and the margin from the check. The check sums
  2134 mA, 2668 mA with its 1.25 margin, within the adapter's 3 A, and flags the breakout twice: Adafruit gives no
  current rating for it, and its 5.1 k resistors can't read what a supply advertises, so a draw over 500 mA rests on
  the supply it ships with.
- Ponder's `head-voltage` rule reads the same figures from the BOM, counting the lines the built-in check counts
  (bought parts and boards, not a source of power, not a part bought by the batch). A part the drop needs that gives
  no current, or a current it can't read, stops it with "Can't run", as a missing param did, and so does a controller
  bought by the batch, which the built-in check can't count either. `gpio-current` reads the camera light's current
  from its line too.
- Two figures changed when checked against their sources. The light bar is 480 mA, Adafruit's 60 mA a pixel at full
  white, not 432 mA from 18 mA a channel; the talk button's LED is 13.2 mA ((5.1 - 2.2) V over 220 ohm), not 12.7.
  The worst-case head voltage is now 4.30 V (was 4.31); typical use is still 4.77 V.
- The Pi's 635 mA is the most CNX Software measured running SBC Bench with Wi-Fi and SSH on, not the most the Pi
  draws: Wi-Fi traffic under iperf added about 187 mA over idle on average there, and their stress test peaked at
  1.46 A. With that added, typical use would give 4.73 V at the head, under the 4.75 V USB low limit. That is a new
  Ponder item in PLAN: measure 5 V at the bonnet on the first unit while it streams. A fourth 5 V wire up the arm
  alone gives 4.7498 V, still just under; a fourth 5 V and ground pair gives 4.77 V, but the arm's ribbon is full.
- The amp's 738 mA is its average at full output, which its note now says; the drop check doubles it on the sine's
  peaks. The 85 % efficiency into 4 ohm stays an estimate (the datasheet's table gives 92 % for 8 ohm). `formats.md`
  now says a part whose draw swings with what it puts out gives that average, its peaks held by a rule of its own.
- Deferred: a battery's own currents, which `limits.ts` puts out of Sprue's reach, and each rail summed on its own,
  a larger change.

**Checked:** the full suite, 799 tests: 794 pass, and the 5 browser tests of the 3D view fail on this machine's GPU
stall warnings, as yesterday (CI's browser job passes them); lint (0 errors) and build pass; the keypad's seeded
faults, 14 of 14 caught with 0 false alarms; 40 faults planted in Ponder's new rule code over two rounds, all 36 that
still apply caught; `sprue cad` and `sprue all` on Ponder.
**Review:** one round of three reviewers (the code, the figures against their sources, the docs), each finding checked
by another: 25 found, 19 confirmed and 6 in part. Among them: a part that gave no current counted as drawing nothing
in the drop, so its figures came out too low with the Pi's deleted, and it passed with the Pi's, camera's and amp's
all deleted; the drop counted printed parts and batch lines the USB check doesn't; the Pi's figure was called a peak
under load; the light bar used 18 mA a channel where Adafruit's guide gives 60 mA a pixel; the amp's note didn't say
its figure is an average; the breakout's note didn't say why Adafruit's "up to 1.5 A" isn't a rating; and `check.ts`
still named Ponder's `power-budget` in a message. All are fixed but one: the amp's current is worked out at the
supply's 5.1 V rather than the head's, as before this change (about 8 mV at the head), now noted in PLAN. A check of
those fixes by three fresh reviewers, each checked by another, made 17 claims: 11 confirmed, 3 in part, 3 refuted.
Among them: a controller bought by the batch with no current dropped out of the drop where the built-in check fails
it; the source says Wi-Fi and SSH were on for the 635 mA run, not that Wi-Fi was idle; a fourth 5 V wire was said to
reach 4.75 V where it gives 4.7498 V, which the rule fails; the gpio check said a line gave no current when it gave
a malformed one; the light bar's product page gives 18 mA for each LED, not each channel; a new estimate in
design.json repeated the Pi wording the first round removed; and `formats.md` defined `currentMa` as a peak while
its own example gave the amp's average. All are fixed.
**Preview:** https://anatomy-2-git-claude-2026-12-31-ponder-usb-power-b0tes-projects.vercel.app
**PR:** #94, stacked on #93
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
ok, seeded faults 14 of 14 caught with 0 false alarms. Ponder not yet (its whole-product check), $5,372.09 (+16.2%),
28 run, 0 failed, 11 flagged, 12 skipped.

## 2026-12-30 (the power check names the charger a power delivery input takes)
**Shipped:** the power rules part of PLAN's item on engineer checks that fit any product, and Ponder's note.
- A USB-C input with a power delivery controller that no supply in the BOM plugs into is now flagged with the
  charger it takes, by the power delivery power rules. A charger has to offer 9 V only where it is rated over 15 W,
  15 V over 27 W and 20 V over 45 W, each at up to its rating over the voltage (3 A at most, and 5 A at 20 V above
  60 W over a 5 A e-marked cable). On an EPR charger it is 28, 36 and 48 V over 100, 140 and 180 W, over an EPR
  cable, to a controller that asks for EPR mode. So 9 V at 2 A takes a charger rated 18 W or more, and the flag says
  that a smaller one leaves the controller a lower voltage or none. The numbers come from TI's SSZTB41 and SLYP853,
  ST's AN5225, USB-IF's PD 3.1 announcement and GRL's notes, each checked against its source.
- A voltage the rules don't fix (12 V) is flagged as many chargers don't offer it. Over 20 V such a voltage (24 V)
  comes only from an EPR charger's adjustable supply (AVS), which the flag says. More than 3 A no charger is bound to
  give under 15 V, and from 15 V up to under 20 V only an EPR charger, by AVS.
- The remedy is to list the charger in the BOM, or, where a supply is there already (a barrel jack's adapter, a buck
  converter), to say on the product which charger it needs. The flag is raised in front of a module the input feeds
  and beside a battery too, where the draw isn't read through the input.
- A supply in the BOM that gives a controller more than 20 V (past where 20 V is within 5% of the ask) is flagged:
  it gives that only by EPR, over an EPR cable, to a controller that asks for EPR mode, and by AVS where EPR doesn't
  fix the voltage. Beside a battery, a USB-C supply that plugs in is now held to the voltage asked.
- Ponder's `inputConnectorRatingNote` was wrong twice. It said 3 A is what USB-C receptacles are built for, but the
  Type-C spec rates the connector for 5 A (USB-IF's overview). It said the breakout's 5.1 k resistors ask the source
  for 1.5 A, but they ask for nothing: they only let a source see a sink. The note now says that Adafruit rates
  neither the 4090 nor its connector, so 3 A is kept as a cautious figure. Ponder's score doesn't change.
- Deferred: a battery's own currents, which `limits.ts` puts out of Sprue's reach, and would be a larger change.

**Checked:** the full suite, 799 tests: 794 pass, and the 5 browser tests of the 3D view stall on this machine's GPU
(CI's browser job passes them); lint (0 errors) and build pass; the keypad's seeded faults, 14 of 14 caught with 0
false alarms; 115 faults planted in the new code over five rounds, all 67 that still apply caught.
**Review:** three rounds of reviewers, each finding checked by another, and a last check of the third round's fixes.
The first round confirmed 14 of 23, 7 more in part, and refuted 1. Among them: an ask over 3 A at 12 V lost its cable
warning; a needed rating just over a threshold printed as the threshold; the remedy told a product with an adapter to
list a second supply, which can't run; and Ponder's note still called 3 A what a receptacle is built for. The second
round confirmed 11 of 13 (2 in part): EPR chargers must give any voltage from 15 V by AVS, so "none is bound" was
wrong at 15 V; beside a battery the charger flag fired but the listed supply wasn't held; and some numbers were
credited to the wrong source. The third round confirmed 10 of 11 (1 in part): a charger module beside a battery was
read as the wall charger, a 15 V EPR supply was said to owe more than 3 A, and voltages from 15 to 20 V were said to
come only from EPR. The last check confirmed those fixes and found four small faults, all fixed: beside a battery, a
USB-C input with nothing on its CC pins failed on the cell's own charger module, where the rule gives a flag; the
battery reason left out a module the input feeds; the "give spec.pdA" remedy was dropped where the draw doesn't go
through the input; and `formats.md` said only an EPR charger gives more than 3 A from 15 V up, leaving out 20 V above
60 W.
**Preview:** https://anatomy-2-git-claude-2026-12-30-pd-rules-b0tes-projects.vercel.app
**PR:** #93, stacked on #92
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
ok, seeded faults 14 of 14 caught with 0 false alarms. Ponder not yet (its whole-product check), $5,372.09 (+16.2%),
28 run, 0 failed, 11 flagged, 12 skipped.

## 2026-12-29 (the power check holds a USB-C input to what a USB-C source gives it)
**Shipped:** the USB-C part of PLAN's item on engineer checks that fit any product.
- `usb-power` now reads a USB-C power input by the Type-C rules. A line is one where its `spec.connector` says USB-C
  or Type-C, or, with no connector, its name does, or it gives `spec.cc` or `spec.pdV`. The rules come from ST's
  AN5225, Microchip's AN1953, TI's app notes and USB-IF's overview, and each fact was checked against its source
  before the code was written.
- Its CC pins go in `spec.cc`. "Rd", or the maker's words with the 5.1 k that say it is on each pin (as "5.1 k on
  CC1 and CC2"), gets at most 3 A at 5 V, which then holds the draw beside the supply, the rating and `usbBudgetMa`.
  A draw over 500 mA on Rd alone is flagged: Rd can't read whether a source advertises 3 A, 1.5 A or default USB
  power, so a laptop port may give less, and the check asks for a load test on the supply it ships with, or a power
  delivery controller.
- "none" fails where a supply that says USB-C plugs into the input, as a source keeps its 5 V off until it sees Rd.
  It is flagged where none does, as a USB-A charger through an A-to-C cable still powers it. Words that say a
  resistor isn't fitted, is shared by both pins or sits on one pin alone (no power over an e-marked cable, or with
  the plug flipped) are flagged as unread, and so is a USB-C input that gives no `spec.cc`.
- A power delivery controller gives `spec.pdV` and `spec.pdA` (3 A where it gives none), which hold the draw at its
  voltage. Over 3 A is flagged, since only a 5 A e-marked cable carries it, and over 5 A fails.
- The supply that plugs into the input must list the voltage the input gets in `spec.outputV`. One that lists 5 V
  but not the 9 V a controller asks for fails. One with no 5 V figure (every source offers 5 V), only a range, or no
  voltage can't run. Beside a barrel jack whose adapter gives another voltage, the draw is read at that voltage and
  the contract isn't held, which the check says.
- `formats.md`, `run.md`, the README and Ponder's `design.md` say what the check holds. The keypad has no input line and Ponder
  turns the check off, so neither result changes.
- One deliberate change from the design note: the no-supply "Can't run" now lists "(a battery, several rails)" as
  what one figure can't hold. It used to name a USB-C power delivery contract too, which the check now holds.

**Checked:** the suite's 798 tests (793 pass here; the other 5 are the browser's 3D-view checks, which stall on this
container's GPU, and CI's browser job passes). Lint (5 old warnings) and build pass. The keypad's seeded faults are 14 of 14 again on the new
code, with 0 false alarms. 165 different faults planted in the check over four rounds, the later rounds aimed at each round
of fixes. The last run of the 133 that still apply to the final code caught all 133. Each fault the tests missed
along the way got a test, or, where it changed nothing, the dead code it pointed at was removed.
**Review:** two rounds of reviewers, each finding checked by another. The first round confirmed 37 of 40. Among them:
a contract hidden behind a lower rating left the advice incomplete; a range or an amp figure in `outputV` was read
as voltages; a Europlug "Type C" read as USB-C; an A-to-C cable's name read as a USB-C supply. Refuted: the order
of a check's lines, a source a comment cites, and a hypothetical in Ponder's notes. The second round confirmed 22 of
23. Among them: CC words with a 5.1 k that don't say each pin were read as Rd; "No resistors fitted." wasn't read as
none; a charger into a product whose inputs are all USB-C wasn't read as plugging into it; and PPS ranges were read
as fixed voltages. Refuted: that the change to the no-supply text went unrecorded, which this entry and the PR now
record.
**Preview:** https://anatomy-2-git-claude-2026-12-29-usb-c-contract-b0tes-projects.vercel.app
**PR:** #92, stacked on #91
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
ok, seeded faults 14 of 14 caught with 0 false alarms. Ponder not yet (its whole-product check), $5,372.09 (+16.2%),
28 run, 0 failed, 11 flagged, 12 skipped.

## 2026-12-28 (the power check holds the draw to the power input's rating)
**Shipped:** the next part of PLAN's item on engineer checks that fit any product.
- `usb-power` ("Power draw fits the supply") now reads the line with role `power-input`, the part the power comes in
  by (a USB-C breakout, a barrel jack): `spec.ratingA` or `spec.ratingMa`, what its maker rates one piece to carry.
  The draw is held to the lowest of the supply's output, the input's rating and `usbBudgetMa`, naming the others,
  and a flag or a fail says which to raise and the field to set. This is what Ponder's own `power-budget` does by
  hand with its adapter and its USB-C breakout.
- An input that gives no rating is flagged, naming it, since a breakout's maker often rates none (Ponder's own check
  flags its breakout's unsourced 3 A the same way). A rating that isn't a bare number over 0, or both keys, fails.
- Two inputs (a USB-C port and a barrel jack) are read as either one powering the product, so the lowest rating
  holds, and the check says so.
- Where the supply is a module the input feeds (a buck or boost converter, whose `spec.inputV` is DC), the input
  carries what the module draws in, not what it gives, so the check doesn't read the input and says why. A wall
  adapter (a mains `inputV`, or none) plugs into the input, which is read. Beside a battery neither is read.
- `formats.md`, `run.md`, the README, the Inspect page's and the site's "not checked yet" line, and Ponder's
  `design.md` say what the check now holds. The keypad has no input line and Ponder turns the check off, so neither
  result changes.

**Checked:** the suite's 797 tests (792 pass here; the other 5 are the browser's 3D-view checks, which stall on this
container's GPU, and CI's browser job passes). Lint (5 old warnings) and build pass. The keypad's seeded faults are 14 of 14 again
on the new code. 114 faults planted in the check over three rounds: the tests catch 113, and the other (dropping a
test for an `inputV` with no figure in it, which a later test covers) changes nothing.
**Review:** two rounds of reviewers, each finding checked by another. Confirmed and fixed: two inputs had stopped the
check with advice to drop a part the BOM buys, and now read as either one; an input feeding a buck converter was
held to the converter's output current, a false fail, and is now not read; a converter's input voltage written
with its unit or beside the word "jack" was misread; the docs said which lines a flag names wrongly; and four gaps
in the tests. Refuted: a singular verb that was right, and a flag that should name a field to set (a flag's draw is
over nothing).
**Preview:** https://anatomy-2-git-claude-2026-12-28-usb-c-input-b0tes-projects.vercel.app
**PR:** #91, stacked on #90
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
ok, seeded faults 14 of 14 caught with 0 false alarms. Ponder not yet (its whole-product check), $5,372.09 (+16.2%),
28 run, 0 failed, 11 flagged, 12 skipped.

## 2026-12-27 (the power check holds the draw to the supply's own output)
**Shipped:** the supply part of PLAN's item on engineer checks that fit any product.
- `usb-power`, now titled "Power draw fits the supply", holds the BOM's summed peak current to what the product's
  supply puts out: the line with role `power-supply` gives it in `spec.outputA` (3 for a 5 V 3 A adapter) or
  `spec.outputMa`. Before, it held the draw only to design.json's `usbBudgetMa` and could not run on a product
  powered by a wall adapter. Where both are given the lower holds, the other is named beside it, and a flag or a
  fail says which to raise (the supply, the port, or both when the draw is over both).
- Each line's `currentMa` is read as drawn at the supply's own voltage, and the check says so, so a part behind a
  regulator gives the current at the regulator's input.
- A supply with no output figure, one that isn't a bare number over 0, or both keys fails, naming it. Two supplies,
  or a supply line that isn't one to a unit, can't run, since the check can't tell which lines each feeds. A charger
  beside a battery is not read (the cell may give the peaks it doesn't and charges from it), and the check says so.
- `formats.md`, `run.md`, the README, the Inspect page's and the site's "not checked yet" line, and Ponder's
  `design.md` say what the check now holds. The keypad has no supply line, so its check reads as before under the
  new title.

**Checked:** the suite's 796 tests (791 pass here; the other 5 are the browser's 3D-view checks, which stall on this
container's GPU, and CI's browser job passes). Lint (5 old warnings) and build pass. The keypad's seeded faults are 14 of
14 again on the new code. 31 faults planted in the check: 30 caught, and the other (a tie read as the supply's) gives
the same text either way.
**Review:** three reviewers (the logic and messages, the docs and the rest of the repo, the tests), each finding
checked by a fourth. Confirmed and fixed: a charger beside a battery was held as the battery's supply; a supply bought
by the batch was refused for having several rails; two equal figures read as one "under" the other, and the advice
named only the lower when the draw was over both; the text didn't say the currents are read at the supply's voltage;
Ponder's design notes and four "USB current" lines were stale; and the site's gate record wasn't yet regenerated.
Refuted as defects but tested anyway: a bad `usbBudgetMa` beside a supply, the advice for a supply in mA.
**Preview:** https://anatomy-2-git-claude-2026-12-27-supply-budget-b0tes-projects.vercel.app
**PR:** #90, stacked on #89
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
ok, seeded faults 14 of 14 caught with 0 false alarms. Ponder not yet (its whole-product check), $5,372.09 (+16.2%),
28 run, 0 failed, 11 flagged, 12 skipped.

## 2026-12-26 (the keypad's Pico gives its own current)
**Shipped:** the keypad current part of PLAN's item on engineer checks that fit any product.
- The keypad's Pico line now gives `spec.currentMa` 96, from the Pico datasheet (section 3.1, table 2): the most
  current it measures from VBUS at 5 V on one board is 95.6 mA, running a video demo with power saving off and a VGA
  board counted in. The datasheet calls these typical figures, not guaranteed maxima, and the keypad drives no
  screen, so it likely draws less. The line's `notes` cite it. Before, design.json's `controllerCurrentMa` gave a
  typical 25 mA, which the check doubled to 50 mA for a peak. The keypad still passes: 96 mA, 120 mA with the 1.25
  margin, within its 500 mA USB budget.
- design.json drops `controllerCurrentMa`, and `usb-power` reads only the BOM's lines: the old param no longer stands
  in for a controller or makes a product count as powered. Where a design still gives it, the check says to take it
  out, and a controller that gives no current of its own fails, named.
- A 14th seeded fault takes the Pico's current out of its line; `usb-power` catches it. `README.md`, `run.md` and
  `formats.md` say so.

**Checked:** the suite's 795 tests (790 pass here; the other 5 are the browser's quiet-console checks, which this
container's Chromium fails with a GPU-stall warning, and CI's browser job passes). Lint (5 old warnings) and build
pass. The keypad's CAD, board proof (VERIFIED) and whole-product check ran again with the same results. 16 faults
planted in the check and the keypad's data (the hint dropped or always on, the old fallback back, the peak doubled,
the controller excused, the Pico at 25 or 50 mA, its figure as text or gone, the citation dropped or wrong, the old
param back) are all caught.
**Review:** three reviewers (the check's logic and messages; the keypad's data and its citation; the tests and docs),
each finding checked by a fourth. Confirmed and fixed: the hint on a passing check said every line gave its own
current right after naming seven that give none, and the citation gave table 2's highest mean (95.5 mA) as its most,
where one board reached 95.6 mA. Refuted: the hint missing from the no-drawing-lines failure and naming only the
first of two controllers (both still name what to fix), and PLAN not yet updated (done after the work commits).
**Preview:** https://anatomy-2-git-claude-2026-12-26-keypad-current-b0tes-projects.vercel.app
**PR:** #89, stacked on #88
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
ok, seeded faults 14 of 14 caught with 0 false alarms. Ponder not yet (its whole-product check), $5,372.09 (+16.2%),
28 run, 0 failed, 11 flagged, 12 skipped.

## 2026-12-25 (Ponder's feet pockets fixed, and its skins held by its own rule)
**Shipped:** the Ponder skins part of PLAN's item on engineer checks that fit any product, with the design fix it waited on.
- Ponder's rubber feet sit in 1.5 mm pockets, not 2 mm. The 2 mm pockets left 0.5 mm of the base plate's 2.5 mm floor
  over each foot, under the 0.8 mm Craftcloud takes for MJF, so the plate couldn't be printed as drawn. Now 1 mm is
  left, and the 4 mm feet stand 2.5 mm proud. The plate is 43.93 cm3 (was 43.82), so the quote is $5,372.09 for 20
  units, $0.66 more; the whole product weighs 1089.8 g and tips as it did, to a tenth of a degree. `design.md`, the cost note and
  the build plan's first-article step give the new numbers.
- Ponder's `rules.ts` now has its own `print-skins`, the rule written and held back yesterday. It holds 13 floors,
  roofs, plates, lips and ledges of all six printed parts, each worked out from the design.json params its CAD file
  draws it from. It flags 6 of them (JLC3DP asks 2 mm of a part this long; the shutter's lips and the mic rims' bars
  are 0.8 mm), and names the shutter's tail, which the CAD draws from a number of its own, for a person. None is
  under the print shop's least wall, so Ponder still has no failed check: 28 run, 11 flagged.
- `formats.md` and `run.md` say Ponder's rules hold its walls and skins with the two rules.

**Checked:** the suite's 795 tests: 790 pass here, and the other 5 are the browser's quiet-console checks, which
this container's Chromium fails with a GPU-stall warning (CI's browser job passes). Lint (5 old warnings) and build pass. The test pins each skin's parts, fastener flag and
thickness, that each moves with the params it names and no other, and that 2 mm pockets fail; 25 faults planted in
the rule and in design.json (a skin on the wrong part, a sign, a dropped skin or flag, a literal, the pockets back at
2 mm or at 1.7 mm) are all caught. The whole-product check fails only as it did (its clearance and radio problems),
with the head 0.5 mm lower over the base. The keypad is unchanged.
**Review:** three reviewers (the skins against the CAD, ray-cast through every exported part; the fix and every place
that names its numbers; the tests and docs), each finding checked by a fourth. Confirmed and fixed: `design.md` and
the cost note still gave yesterday's quote and weight. Refuted: a feather edge at the camera window (the edge of a
flared hole, drawn from params, refuted yesterday too), and two wording points.
**Preview:** https://anatomy-2-git-claude-2026-12-25-ponder-skins-b0tes-projects.vercel.app
**PR:** #88, stacked on #87
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
ok, seeded faults 13 of 13 caught with 0 false alarms. Ponder not yet (its whole-product check), $5,372.09 (+16.2%),
28 run, 0 failed, 11 flagged, 12 skipped.

## 2026-12-24 (Ponder's printed walls held by its own rule)
**Shipped:** the Ponder walls part of PLAN's item on engineer checks that fit any product.
- Ponder's `rules.ts` now has its own `print-walls`, built on the `walls()` helper the keypad's checks use. It holds
  30 walls, webs, rings and bosses of all six printed parts (the base's top shell and plate, the head's two shells,
  the lens shutter and the light-bar diffuser), each worked out from the design.json params its CAD file draws it
  from, where yesterday the built-in named all six for a person. A wall round a heat-set insert is counted from the insert's
  knurl, as the keypad's are. It flags 19 of them (JLC3DP asks 2 mm of a part this long, and 1.5 mm round fasteners:
  the head's screw wells are 0.8 mm); none is under the print shop's least wall.
- Walls the CAD draws from numbers of its own (the head's insert holes beside its lap groove, its counterbores, the
  MUTE label beside the groove, the camera cradle's posts, the floor vents, the junction pins) are named in the
  check's detail for a person, so it can't pass while they are left. They are a Ponder item in PLAN, with what the
  map and the reviewers measured: the head's corner insert holes are 0.68 mm from the lap groove, and the MUTE label
  about 0.6 mm from it, both under the 0.8 mm the shop takes.
- A `print-skins` of Ponder's own (13 skins) is written but held back: the rubber feet's 2 mm pockets leave 0.5 mm of
  the base plate's 2.5 mm floor, under that 0.8 mm, so it would fail and stop Ponder's Design gate, and the site's
  worked example, at gate 1. It lands with the fix of the pockets, which moves the plate's volume and so its quote
  (`/mnt/project-files/anatomy-2/ponder-print-skins-2026-12-24.md` and PLAN).
- `formats.md` and `run.md` say how a product's rule holds its walls this way.

**Checked:** the suite has 795 tests, one more than yesterday: 790 pass here, and the other 5 are the browser's
quiet-console checks, which this container's Chromium fails with a GPU-stall warning (CI's browser job passes). Lint (5 old warnings) and build pass. The new test pins each of the 30 walls' parts, fastener
flag and thickness, and that each moves with the params it names and no other; 14 planted faults in the rule (a wall
on the wrong part, a sign, a dropped wall or flag, a literal, the talk button measured to the slot's end) are all
caught. The keypad is unchanged: 17 run, 0 failed, 3 flagged.
**Review:** a map of every printed feature from four readers and a critic, then three reviewers, each checked by a
second. Confirmed and fixed: a 0.45 mm wall between the MUTE label and the groove that the CAD doesn't make (it is
0.61 mm, and its height is the font's, so it is named for a person now), the talk button's web measured to the
slot's end where it can sit beside the slot, and a test that couldn't catch a wall on the wrong part or of a number
of its own. A claimed feather edge at the camera window was refuted (a blunt edge, not a thin wall).
**Preview:** https://anatomy-2-git-claude-2026-12-24-ponder-walls-b0tes-projects.vercel.app
**PR:** #87, stacked on #86
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
ok, seeded faults 13 of 13 caught with 0 false alarms. Ponder not yet (its whole-product check), $5,371.43, 27 run, 0
failed, 10 flagged, 13 skipped.

## 2026-12-23 (the keypad's checks run only on a product with a keypad's parts)
**Shipped:** the keypad's 13 other checks, the last of PLAN's built-ins still pulled in by a param's name.
- Each check now names the parts it holds by their BOM roles: a keypad, its switches or keycaps, and its board,
  controller, case, screws, inserts or feet. It runs only on a product that has them, whatever its params are
  called, and is skipped on any other with the first part it lacks in `checks.json`'s `skipped` and `sprue check`'s
  line. Where it runs, a param it needs that design.json lacks fails "Can't run", naming it. The CO2 run's product,
  whose `footHeightMm` used to pull in `feet-clear-heads`, now skips all 13 and fails none of them.
- A keypad is its switches and keycaps, or design.json's key grid (`keyRows` with `keyCols`, or one of them with a
  switch or keycap). So a keypad whose BOM lost or renamed its keys fails `key-count` ("switches 0, keycaps 0")
  rather than quietly skipping everything; the other 12 need its keys too, so a grid of other buttons runs none of
  them. A board is role `pcb` or, without one, a line a PCB fab makes that isn't a plate or case.
- The board has screw holes where a screw line or design.json's `holeInsetMm`/`holeKeepoutMm` say so, as its code
  drills them by `holeInsetMm`: `controller-zone` holds the controller clear of them only then, and
  `holes-clear-keys` is skipped on a board with none. A lid that snaps on is no longer asked for the walls and skin
  of inserts it doesn't have, and a keypad with a plate of its own still has its printed tray floor held.
- A product's `rules.ts` rule may give `holds` too; one that isn't a list of roles fails as `rules:<id>:holds`.
- The keypad itself is unchanged: 17 run, 0 failed, 3 flagged.

**Checked:** the suite has 794 tests, 6 more than yesterday: 789 pass here, and the other 5 are the browser's
quiet-console checks, which this container's Chromium fails with a GPU-stall warning (CI's browser job passes). Lint (5 old warnings) and build pass. Planted faults: 115 mutants over two rounds
(a check's part dropped, a key grid not a keypad or one side of it enough, a plate read as the board, the holes read
from screws or params alone, the inserts' skin always held, a guard or the drop route gone, the first part lacking
named wrong, and more); the last round's 60 are all caught. `sprue verify macropad` VERIFIED.
**Review:** three reviewers, each finding checked by a second, then a recheck of the fixes. Twelve confirmed and fixed
(among them: three checks held only generic roles and failed on any boxed board, a keypad whose keys were renamed
skipped every check silently, a plate wasn't a plate and the board was read by role only). The recheck confirmed ten
more, all fixed: a key grid alone ran every keypad check on a button box, a renamed screw line stopped the
controller's hole check though the board still has its holes, a plate in place of the lid lost the tray floor's
check, `keyCols` didn't count as `keyRows` did, and two messages offered no way to drop the check.
**Preview:** https://anatomy-2-git-claude-2026-12-23-keypad-roles-b0tes-projects.vercel.app
**PR:** #86, stacked on #85
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
ok, seeded faults 13 of 13 caught with 0 false alarms. Ponder not yet (its whole-product check), $5,371.43, 27 run, 0
failed, 10 flagged, 13 skipped.

## 2026-12-22 (the power, standards and parts-list checks fit any product)
**Shipped:** the rest of PLAN's item on engineer checks that fit any product, but for the keypad's other rules.
- `usb-power` now runs on any product the BOM says is powered (a controller, a power source, or a bought part or
  board whose spec gives a current, a voltage, a power or how it is wired in), not only on one with the keypad's
  params. It sums each such line's `spec.currentMa` (the most one piece draws) times its pieces in a unit, and holds
  the total with a 1.25 margin to design.json's `usbBudgetMa`: within the margin passes, within the budget only is a
  person's call, over it fails. A line that draws and gives no `currentMa` fails, naming it, rather than counting
  as none; the check names the bought lines it counted as drawing none. The CO2 run's product now fails until its
  five electrical lines say their current (270.6 mA once they do), where before it couldn't run.
- `standards` runs on any powered product and says what selling it needs: a radio's grant and the radio directive
  for a line with `spec.radio`, the USB keyboard text for a keypad, a digital device's for a controller, and what
  may apply with none. `bom-roles` holds design.json's `requiredRoles` on any product, a keypad's own roles without
  them, and flags any other product that gives none.
- A check can now be skipped by its own reading of the BOM, with its reason in `checks.json`'s `skipped` and in
  `sprue check`'s line: a bracket skips both power checks, and a battery lamp nothing says a USB port powers skips
  `usb-power`. Ponder uses the built-in `bom-roles` and turns
  `usb-power` off, as its own checks hold its 5.1 V adapter.
- The keypad's files are unchanged: its `controllerCurrentMa` stands for its controller's current, doubled for its
  peak as before, so its row passes at 62.5 mA of 500.

**Checked:** the suite has 788 tests, 9 more than yesterday: 783 pass here, and the other 5 are the browser's
quiet-console checks, which this container's Chromium fails with a GPU-stall warning (CI's browser job runs them).
Lint (5 old warnings) and build pass. Planted faults: 60 mutants of the new checks (a line with no current counted as
none, no margin, the boundary moved, the skips dropped, amps, named keys and output fields missed, made parts and
sources read as loads, batch lines lost, the keypad's figure not doubled, "none" read as a radio, the keypad test
loosened, the roles' note gone, the battery skip dropped, and more), each caught by the tests. The CO2 run's product
fails naming its five electrical lines, passes at 270.6 mA once they give their current, and fails on a 100 mA budget.
**Review:** three reviewers, each finding checked by a second, then a recheck of the fixes. Seventeen confirmed and
fixed (among them: a current in amps or under another name was missed, a printed case's USB cutout read as a load, a
line bought by the batch vanished from the sum, "none" read as a radio, "900 mA for USB 3" misled for a Pico, a
receive-only GNSS radio was told it needs an FCC grant, and a keypad missing its keycaps stopped being a keypad); the
recheck found all seventeen fixed and fifteen smaller problems in the words and key names, all fixed. The full suite
then caught a battery lamp failing the USB check for want of a budget; it now skips it, saying why.
**Preview:** https://anatomy-2-git-claude-2026-12-22-powered-checks-b0tes-projects.vercel.app
**PR:** #85, stacked on #84
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 13 of 13 caught with 0 false alarms, the board VERIFIED. Its power row now names its controller:
50 mA, 62.5 mA with the margin, of 500. Ponder not yet, unchanged at $5,371.43; 27 checks run and 10 are flagged, with
the built-in `bom-roles` in place of its own.

## 2026-12-21 (the wall checks hold any printed part)
**Shipped:** the walls half of PLAN's item on engineer checks that fit any product.
- `print-walls` now runs on any product, not only on one with the keypad's case params. Each printed part that no
  wall holds is named in its flag, with the params that would hold it where any would, so a person checks its walls
  or the product's `rules.ts` holds them. Ponder's six printed parts are named this way today.
- Each wall's figure from JLC3DP's table goes by the size of the parts the wall is in, read from each line's
  `spec.bboxMm` (the size `sprue cad` prints), not by a case worked out from the board's size. `sprue cad`, accept,
  package, status, the hand-off and the score now hold each print's mesh to that size, within 0.1 mm along x, y and z,
  as they already did its volume.
- `rules.ts` gets `walls()`, `printed()`, the two tables and `printProcess` in its context. A rule with the id
  `print-walls` replaces the built-in and holds the product's own walls with them.
- `checks.json` says which parts each wall check's problems are about (`lines`) and which it held (`held`). An
  `ORDER.md` now gets only its own part's flags (the keypad's thin plate goes to the top, its thin standoffs to the
  tray), and says the wall checks used its process's limits only where a wall held it.
- A param named as the keypad names it pulls in a keypad wall only where that wall holds a part.

**Checked:** the suite has 779 tests, 7 of them new: 774 pass here, and the other 5 are the browser's quiet-console
checks, which this container's Chromium fails with a GPU-stall warning (CI's browser job runs them). The board
tests' stand-in case parts are now L-shaped bars of the size and volume `bom.json` gives, as the gates now hold
both. Lint and build pass. Planted faults: 11 mutants of the new checks (no unheld names, the board's size back, one
part's size for all, NaN let through, no helpers, no size hold, a loose hold, two sides only, skins on every part,
walls skipped again, no params named), each caught; with the size note counted by `sprue faults`, the hand-off's
`held` or its flag routing undone, the new tests fail too.
**Review:** three reviewers, each finding checked by a second. Nine confirmed, all fixed: a keypad param pulled a
failure into Ponder; only the score held the size; `sprue faults` counted the size note as a catch; the advice didn't
name the id a rule needs; the params were charged to every unheld part; one default text was wrong; the outputs were
stale; and the hand-off said the wall checks used a process's limits for parts no wall held, and sent every print the
unheld note.
**Preview:** https://anatomy-2-git-claude-2026-12-21-walls-any-print-b0tes-projects.vercel.app
**PR:** #84, stacked on #83
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 13 of 13 caught with 0 false alarms (a thin case wall is still caught by `print-walls`), the board
VERIFIED. Ponder not yet, unchanged at $5,371.43; its checks now run `print-walls`, so 27 run and 10 are flagged.

## 2026-12-20 (the whole-product check on build123d 0.15)
**Shipped:** PLAN's item on build123d 0.15, which lifts yesterday's pin.
- The whole-product check meshes each part through the OpenCascade binding build123d made it in: cadquery-ocp's `OCP`
  up to 0.14, nanocct from 0.15. The two name OpenCascade's classes and methods alike, so the code is the same; it
  takes the shape's own binding, so another one installed beside it is never used. `cad/requirements.txt` now allows
  build123d 0.13 to 0.15. The install lines stay on 0.14.0, because 0.15 needs Python 3.12 and they say Python 3.
- On 0.15 the check lets go of the boards it read before Python exits. It used to hold them to the end, and nanobind,
  0.15's binding, then printed 23 lines of "leaked" after the keypad's verdict.
- Previews are drawn with `drawing_view` where build123d has it. 0.14 and later warn that `project_to_viewport` is
  deprecated, and `sprue cad` printed that warning.

**Checked:** the system tests pass on build123d 0.13, 0.14 and 0.15: 25 tests, 3 of them new. The new ones are the
mesher with the other binding planted beside the shape's own, the boards let go of at exit, and a preview drawn with
warnings as errors. On 0.15 both examples' `system.json` match those made on 0.13, gate for gate. The only difference
is Ponder's model, which has 14 more triangles of 50,646. The keypad's seeded faults are 13 of 13 on 0.15 too, with 0
false alarms. Planted faults: 4 mutants of the binding choice (fixed to either binding, or trying either first), each
caught on one of the two bindings. Without the exit hook or the `drawing_view` call, their tests fail too.
**Review:** three reviewers, each finding checked by a second. All three found the same two. The install lines first
named 0.15.0, which does not install on Python 3.11; they went back to 0.14.0. A comment said `drawing_view` came in
0.15; it came in 0.14. Both fixed.
**Preview:** https://anatomy-2-git-claude-2026-12-20-build123d-015-b0tes-projects.vercel.app
**PR:** #83, stacked on #82
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 13 of 13 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Suite 772 tests: 767 pass here. The other 5 are the browser's quiet-console checks, which this container's Chromium
fails with a GPU-stall warning (CI passed them on #82); CI's browser job runs them.

## 2026-12-19 (a cost note leaves seeded faults current)
**Shipped:** PLAN's item on what `faults.json` is held to.
- Each copy `sprue faults` runs now holds `design.json` without its `costNotes` and `estimates`, and `design.md`
  empty, and `faults.json` records exactly those bytes. So a cost note, an estimate or an edit of `design.md` no longer
  makes the keypad's score read "not yet" until a rerun of several minutes. A pick, spares, an assembly step, `keyMap`,
  the slug, the summary and the architecture still do, because a gate reads each.
- The words come out only while each is a list of text in a file Python can read. A `costNotes` the build plan can't
  map, or a byte Python's json stops on, stays in the copies, so they meet the same crash the product does.
- `figure.mjs` and `cad/pcb.mjs` are now handed `design` without the words, so they draw the same in the copies as in
  the product. The board's fingerprint leaves them out too.
- `formats.md`, `figure.md`, `run.md`, `docs/daily-loop.md` and `docs/pipeline.md` say what the copies hold. The daily
  loop and `run.md` run `sprue faults` unless `sprue status` shows its counts.

**Checked:** new tests for the bytes taken out (escapes, duplicates, spaces, every kind of value, files that are not
UTF-8 or not objects), links to `design.json` and `design.md`, an unreadable `design.md`, and the figure and board
being handed `design` without the words, CRLF and tab-indented files. Planted faults: 34 in the new code, all caught.
**Review:** four rounds, each finding checked by a second reader. Round one found that the first design (a hash that
skipped the words while the copies still held them) could be read around by product code, so the copies themselves
now leave the words out. Round two found 7 (malformed words, links, docs, a test gap), round three 2 (an unreadable
`design.md`, a step in `run.md`), round four 2 small ones (no test with CRLF or tabs, a reason in `formats.md` too
broad). All fixed.
**Preview:** https://anatomy-2-git-claude-2026-12-19-faults-read-b0tes-projects.vercel.app
**PR:** #82, stacked on #81
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 13 of 13 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Suite 769 tests: 764 pass here. The other 5 are the browser's quiet-console checks, which this container's Chromium
fails with a GPU-stall warning (CI passed them on #81); CI's browser job runs them.
**CI:** the pipeline job first failed on #82 for a reason outside it. build123d 0.15, released after #81's green run,
swaps the `OCP` module that `cad/system.py` meshes with for nanocct, so 5 whole-product tests crashed. `cad/requirements.txt`
now holds build123d below 0.15, and the install lines in the README, `SKILL.md` and the site name 0.14.0. Under 0.15
the system tests fail the same 5 here; under the pin all 22 pass. #77 to #81 would meet the same failure if their CI
ran again; #82 brings the pin.

## 2026-12-18 (seeded faults the figure catches)
**Shipped:** PLAN's item on what `sprue faults` reads of the figure.
- `sprue faults` now reads the problems the figure prints in its part of `sprue all` (a BOM line neither drawn nor
  hidden, a part drawn with NaN), as a `figure` gate. Before, it read only the figure's error line, so a fault only the
  figure catches read as missed. The figure writes these problems to no file, so its printed lines are the only place
  to read them; the rest of what `sprue all` prints is still not read, since its other stages write their findings to
  files.
- A fault in `reference/faults.json` may now have `area: "figure"`. The keypad adds two: its rubber feet left out of
  the figure, and a keycap whose dish is drawn with NaN from a misspelt spec field (`topMM`). Each is caught only by the
  figure, so the old reading would have missed both.
- The gates' digest (`sprue:gates`), which tells whether `faults.json` is of the gates as they are, now covers
  `kit/`, the drawing kit the figure is checked with.
- README, `run.md`, `formats.md` and `docs/pipeline.md` say thirteen faults and where each problem is read from.
- Not taken today: the next Italy rules on line 56. JLCCNC's EU customs FAQ (last updated 27 June 2026, read again
  today) still names no EuroPacket and says nothing of the handling fee, and a JLC3DP shipping figure needs a checkout
  quote, which waits for Tobias.

**Checked:** new tests for the figure's lines (its part of the output only, other stages' ✗ lines left out, a figure
that was skipped, deeper indents, error lines), the `figure` area, and the digest changing with the kit. Planted
faults: 8, all caught.
**Review:** two rounds, each finding checked by a second reader. Round one found 6 (the digest left out the drawing
kit, the README's count, two docs that named no figure gate, a sentence that said every printed line is read, and the
records this rerun regenerates); round two none in the code (one point on a label, refuted). All fixed.
**Preview:** https://anatomy-2-git-claude-2026-12-18-figure-faults-b0tes-projects.vercel.app
**PR:** #81, stacked on #80
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 13 of 13 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Suite 763 tests: 758 pass here. The other 5 are the browser's quiet-console checks, which this container's Chromium
fails with a GPU-stall warning (CI passed them on #80); CI's browser job runs them.

## 2026-12-17 (the €3 waived for goods under an EU trade agreement)
**Shipped:** the next item from PLAN's made-part quotes item, from the Italy rules.
- From a Craftcloud partner in a country with a trade agreement or customs union with the EU (`landed.ts`
  `PREFERENTIAL`, 80 countries: DG Trade's table of agreements in place, less the four partnership and cooperation
  agreements Access2Markets does not count as trade agreements), the low figure from outside the EU is now the lower of
  two readings: through IOSS, as before, and without it. Without IOSS the parts, taken as made there and declared in
  full (H1) with the preference claimed, pay their preferential rate, counted as nothing, in place of the €3, and
  every price, the shipping and the €2 fee take 22% VAT on import. Sources: Regulation (EU) 2026/382, Delegated
  Regulation (EU) 2015/2446's point (24) as C(2026) 2760 replaces it, and the Commission's guidance of 5 October 2026
  (5.3, 5.4): the preference can be claimed only where IOSS does not collect the VAT, and the €2 stays.
- A hook at €40.00 without VAT from Japan with €10.00 of shipping was €63.80 to €67.10 and is €63.44 to €67.10.
- Where a price or the shipping holds VAT, a line riding along from outside the EU has its VAT charged at checkout
  (its price holds it, or it is JLC3DP's, whose IOSS collects it whatever its price says), or another cart (order A
  beside order B) shows the same seller charging VAT at checkout, Sprue takes the parcel as IOSS's: the €3 stays and
  the words say why. Where the reading without IOSS is not lower, the words give it after the low figure. A parcel up
  to €150 beside one over it says the €3 is waived without IOSS.
- The words name the arrangement as DG Trade's table does and the partner as its quote does, in running order
  ("Korea, Republic of" and "Korea (the Republic of)" are the Republic of Korea), and `sprue validate` says whether it
  reads a `shipsFrom` name as such a country (England, Scotland and Wales are not read as the United Kingdom). The
  examples record no `shipsFrom`, so their figures are as before.

**Checked:** new tests for each blocking case, one part and several, split carts, orders A and B, riders, over
€150, country spellings and validate's notes. Planted faults: 116, all caught.
**Review:** eight rounds, each finding checked by a second reader, two readers (numbers and words) each round. Round
one found 7 (shipping that does not say read as holding VAT in the reading without IOSS, other spellings of the
countries, a customs union's goods called of preferential origin, a rider from an EU seller blocking the reading,
plurals and articles); round two 6 (names written inverted or with "&", a small parcel beside one over €150 saying
nothing of the waiver, the shipping sentences naming no cart, two possessives, "the" before the Palestinian
Authority); round three 5 (the sources missing in that over-€150 case, England, Scotland and Wales read as the United
Kingdom, the arrangement named by the quote's spelling, "pays" for several parts, "low figure" for two orders); round
four 2 (JLC3DP's IOSS collects the VAT of a line riding along whatever its price says, validate's "United Kingdom"
without "the"); round five 4 (another cart of the same seller showing it uses IOSS, the over-€150 words where a price
holds VAT, a JLC3DP rider counted twice, "Kingdom of Norway" not read as Norway); round six 2 (the README's line on
what each item takes missed the exception, a doc comment out of place); round seven 2 (a citation's point number, "the"
before a name in brackets); round eight none in the code and one comment. All fixed, with tests.
**Preview:** https://anatomy-2-git-claude-2026-12-17-preferent-88da7d-b0tes-projects.vercel.app
**PR:** #80, stacked on #79
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Suite 763 tests: 758 pass here. The other 5 are the browser's quiet-console checks, which this container's Chromium
fails with a GPU-stall warning on the base commit too (CI passed them on #79); CI's browser job runs them.

## 2026-12-16 (a JLC3DP parcel by EuroPacket)
**Shipped:** the next item from PLAN's made-part quotes item, from the Italy rules.
- catalog.json's `shippingVia` records the shipping service a shop's checkout ships the order by, for a figure read
  at the checkout (`shippingRead`) from a shop whose quote prices a made part in the order. The quote's shipping line
  carries it and its basis says it.
- JLCPCB's EU customs FAQ (last updated 28 October 2026, read again today), which JLC3DP's notice points to, names its
  EuroPacket line under its DDP option and says it incurs no €2 handling fee. A JLC3DP cart priced from its quote that
  `shippingVia` says goes by EuroPacket now counts as shipping DDP: no fee in either figure, and the €3 duty with 22%
  VAT at both ends. A metal print at €20 without VAT with €8 of shipping is €37.40 to €40.26 by another service and
  €36.06 to €37.82 by EuroPacket. Over €150 the words say JLC charges the duty, the VAT and the courier's fee at its
  checkout.
- By another service, with none named, at JLC3DP's rate (no quote) or from JLCCNC (whose own page names no such line),
  both figures count the fee as before, and the words say why. `sprue validate` notes a service nothing reads and a
  JLC3DP service that is not EuroPacket. One entry counts for orders A and B, so ORDER.md asks for both checkouts'
  services. The examples record none, so their figures are as before.

**Checked:** new tests for each service and spelling, one item and several, figures that meet, over €150, riders and
carts riding in the parcel, orders A and B, and validate's notes. Planted faults: 80, all caught.
**Review:** seven rounds, each finding checked by a second reader, two readers (numbers and words) each round. Round
one found 5 (the FAQ's word sits under its DDP option, so the parcel now counts as DDP rather than just dropping the
fee; the service reached carts at JLC3DP's rate; a sentence said no service was named where one was named but unread;
orders A and B share one entry; the README named no order); round two 2 (over €150 the words put a DDP parcel's
charges on import; the README said how the VAT is paid moves its figures); round three 3 (one figure called "neither
figure", a plural for one parcel, docs missing the orders A and B rule); round four 1 (a list missing its "and");
round five 2 (the same in another list, riders promised a count of items no words give); round six 3 (the same for a
cart riding in the parcel and the README's notes, and one rider called "they"); round seven none in the code and one
doc gap. All fixed, with tests.
**Preview:** https://anatomy-2-git-claude-2026-12-16-euro-packet-b0tes-projects.vercel.app
**PR:** #79, stacked on #78
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Suite 759 tests: 754 pass here. The other 5 are the browser's quiet-console checks, which this container's Chromium
fails with a GPU-stall warning on the base commit too (CI passed them on #78); CI's browser job runs them.

## 2026-12-15 (the address a shop's quote was read for)
**Shipped:** the next item from PLAN's made-part quotes item, from the Italy rules.
- catalog.json's `shopQuote.readFor` records the country of the address a shop's quote was read for. `sprue validate`
  takes only Italy: read for another country, the quote is read again for an address in Italy, as a total with VAT
  holds the VAT charged for the country it is read for, and a shop may pick its partner and shipping by the address.
- Recorded, a total with VAT is the one charged for Italy. From a seller in another EU country whose parcel may ship
  from there (Xometry Europe, Laserboost, Craftcloud from a partner in Germany), the figure from inside the EU now keeps
  it as it is at both ends. Before, the high end put Italy's 22% in place of the seller's rate, as the quote may have
  been read for an address in the seller's country: a €119.00 Xometry Europe bracket was €119.00 to €122.00 and is now
  €119.00. The worth toward €150 is as before, as a seller under the €10,000 threshold may charge its own rate.
- Left out, the figures are as before, and the words now say how Sprue takes the price: as read for Italy or, from a
  seller whose parcel may ship from its own country, for Italy or that country. The part's ORDER.md asks for the
  country the totals were read for and its snippet leaves `readFor` out, so it is recorded only where someone says
  Italy. The examples record none, so their figures are as before.

**Checked:** new tests read for Italy, not, and mixed, for each seller and side, riders, orders A and B, the
spellings and validate's messages. Planted faults: 48, all caught.
**Review:** six rounds, each finding checked by a second reader, two readers (numbers and words) each round. Round one
found 5 (a seller abroad's price with no address said as read for Italy only, validate's message for "Italia", the
basis's spelling, rider tests with no real rider, docs); round two 3 (the snippet filled in Italy for everyone, the
seller's country promised where no figure takes it, stale docs); round three 4 (a seller named twice in orders A and
B, the README missing prices its carts read, Craftcloud from either side, "holds the VAT of the country" unhedged);
round four 1 (a seller's country said of its other order's price); round five 1 (a code comment that left out
Craftcloud from either side); round six none in the code and one untested case, now tested. All fixed, with tests.
**Preview:** https://anatomy-2-git-claude-2026-12-15-read-for-italy-b0tes-projects.vercel.app
**PR:** #78, stacked on #77
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Suite 756 tests: 751 pass here. The other 5 are the browser's quiet-console checks, which this container's Chromium
fails with a GPU-stall warning on the base commit too (CI passed them on #77); CI's browser job runs them.

## 2026-12-14 (a Craftcloud cart from two countries outside the EU is a parcel from each)
**Shipped:** the next item from PLAN's made-part quotes item, from the Italy rules.
- A Craftcloud cart whose quotes say partners in two or more countries outside the EU (`shopQuote.shipsFrom`) now
  lands from outside it as a parcel from each country, each with its own €150 line and at least an item, and takes
  its quotes' word on VAT and its shipping's. Before, it counted from either side of the border, every price as not
  saying whether it holds VAT, as one parcel: a hook at €100.00 from China and a lid at €61.00 with VAT from Japan came
  to €161.00 and got no figure from outside the EU. Now they are €100.00 and €50.00, each up to €150, and the figure is
  €203.00 to €207.40.
- The figure comes only where every parcel is up to €150. The part's ORDER.md gives each parcel's worth and side,
  names a parcel that is or may be over €150 and says the €3 duty still holds for one up to it, counts the items at
  least one a parcel (2 to 3 items where one country ships two parts), and the README's row lists the parcels. A line
  riding in such a cart counts in each parcel's higher reading only, as Sprue can't say which it goes in, so a parcel
  over €150 only with it may be over; which parcel it goes in is the new residual on PLAN's line.
- One country spelt two ways is one parcel: Sprue now compares countries by their letters, without accents, and reads
  a few other names as one (the USA and the United States, the UK and Great Britain, the PRC and China). Hong Kong
  stays its own. The examples have no such cart, so their figures are as before.

**Checked:** new tests land two and three countries, one parcel over, one that may be over, riders of each kind, a
cart riding in a cart of parcels and the spellings, and check the words in each case. Planted faults: 60, all caught.
**Review:** six rounds, each finding checked by a second reader; the first three by two readers (numbers and words),
the last three by one. Round one found 9 (a doubled comma, stale docs, spellings splitting one country into two
parcels each under €150, riding words that named one parcel, over-€150 words that denied a small parcel its €3 duty,
missing tests); round two 5 (a parcel called over €150 only because a rider was counted in it, punctuation still
splitting a country, a handling-fee sentence, riders' words naming figures where there were none, missing tests);
round three 3 (a rider's own two readings said where only one counts, an untested branch, docs); round four 2
(several riders' readings said in the singular, the cart's own unsaid price read of a rider too); round five 1 (a
clause in the wrong order); round six, over every kind of rider, none. All fixed, with tests.
**Preview:** https://anatomy-2-git-claude-2026-12-14-two-parcels-b0tes-projects.vercel.app
**PR:** #77, stacked on #76
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Suite 753 tests: 748 pass here. The other 5 are the browser's quiet-console checks, which this container's Chromium
fails with a GPU-stall warning on the base commit too (CI passed them on #76); CI's browser job runs them.

## 2026-12-13 (a shop's shipping goes back into euros at the rate it was converted at)
**Shipped:** the next item from PLAN's made-part quotes item, from the Italy rules.
- catalog.json's `shippingUsdPerEur` gives the dollars to the euro a shop's shipping, read at its checkout in euros,
  was converted to its `shipping` figure at (`{ "Weerg": 1.1165 }`). The quote's shipping line carries it, and the
  hand-off takes the cart's shipping back into the euros its checkout showed at that rate, in orders A and B alike.
  Before, a cart whose quotes were in euros at two rates took its shipping at fx.json's rate, which may not be the
  one it was converted at, and said nothing of it.
- Where none is recorded the shipping goes back as before, and the part's ORDER.md now says when that is at the ECB's
  rate because the quotes are in euros at different rates, or in euros and in dollars. Step 4 asks for the rate.
  `sprue validate` refuses a rate outside 0.5 to 2 and notes one said of a shop whose figure is an estimate or that
  quoted nothing, as for `shippingVat`. The examples record none, so their figures are as before.

**Checked:** new tests read the field in validate, carry it through the quote to ORDER.md (a round trip through the
CLI), take the shipping back at it at quotes of one rate, two and in dollars but not for a cart at Sprue's rate, and
check the words in each case. Planted faults: 19, all caught.
**Review:** two rounds, two readers (numbers and words), each finding checked by a second reader. The first found, on
both readers, that step 4 and formats.md described the fallback as the quotes' rate even beside a quote in dollars,
where the code takes the ECB's, and that the ECB reason said catalog.json gave no rate where it gave one for a shop not
in `shippingRead`. Both fixed, with tests. The second round's three findings were each refuted: the words are true in
each case they reproduced.
**Preview:** https://anatomy-2-git-claude-2026-12-13-shipping-rate-b0tes-projects.vercel.app
**PR:** #76, stacked on #75
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Suite 750 tests: 745 pass here. The other 5 are the browser's quiet-console checks, which this container's Chromium
fails with a GPU-stall warning on the base commit too (CI passed them on #75); CI's browser job runs them.

## 2026-12-12 (a cart at Craftcloud's rate counts its own prices toward €150 as not saying)
**Shipped:** the next item from PLAN's made-part quotes item, from the Italy rules.
- A cart at Craftcloud's rate counted its own prices toward €150 as they are, though Craftcloud's price holds VAT
  where it applies and the same price riding in another shop's parcel already counted as not saying whether it holds
  VAT. Now the cart's own prices count as not saying too: first as holding Italy's 22%, then as not, so the parcel's
  worth is a range, and the part's ORDER.md says "Craftcloud's price at Sprue's rate counts first as holding VAT, then
  as not". A cart at JLC3DP's rate, which leaves VAT out, counts as before.
- The keypad's Craftcloud parcel (top and bot) is now worth €8.80 to €10.74, not €10.74, still up to €150, and its
  landed figures are as before. Ponder's hand-off still waits on its whole-product check.

**Checked:** new tests count a price at Craftcloud's rate both ways in its own cart and riding in a JLC3DP cart, and
JLC3DP's alone as it is, and check the words for one line, two lines, a split order and a JLCCNC quote riding along.
Planted faults: 15, all caught (9 in the count and the words, 6 in the review's fix).
**Review:** one round, two readers (numbers and words), each finding checked by a second reader. The numbers reader
found nothing. The words reader found that a Craftcloud-rate parcel with a bought part riding along no longer said a
JLCCNC price with VAT counts without it, so the words did not add up to the figures. Fixed, with tests for that, for a
bought part alone, for a quoted cart beside one and for a Craftcloud quote beside one.
**Preview:** https://anatomy-2-git-claude-2026-12-12-craftcloud-rate-b0tes-projects.vercel.app
**PR:** #75, stacked on #74
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Suite 748 tests: 743 pass here. The other 5 are the browser's quiet-console checks, which fail the same way on #74's
commit in this container, whose Chromium warns of a GPU stall; CI's browser job runs them.

## 2026-12-11 (a Craftcloud quote can give the country of each count it prices)
**Shipped:** the next item from PLAN's made-part quotes item, from the Italy rules.
- A Craftcloud quote recorded one country for all its totals (`shopQuote.shipsFrom`), so a quote whose totals for
  different counts came from partners in different countries had to leave it out, and its cart counted both ways.
  Now `shipsFrom` may give each count its own, keyed by the count (`{"4": "Germany", "37": "China"}`), and the quote
  takes the country of the count its order is priced at: the hand-off lands that cart from that side, as for one
  country. A count the quote gives no country for says none, as before.
- `sprue validate` refuses a key that is no count the quote prices and a value that names no one country (both at
  once), skips `_` comment keys as everywhere in catalog.json, and notes each count's country off the EU's list by its
  count. The part's ORDER.md offers the per-count form only where it lists more than one count.

**Checked:** new tests resolve the country for orders at each count and between them, refuse each kind of bad key
and value, note per count, and run the round trip from `sprue validate` through `sprue quote`. Planted faults: 21 in the new code, 20 caught, one only after a new test (a price break whose
count is no whole number); the last changes nothing, as a count looked up as a number or as text is the same key.
**Review:** three rounds, each finding checked by a second reader. The first (1) found a `_note` key in the per-count
map refused, where catalog.json skips such keys everywhere else. The second (1) found a key that is no count said to
give "a country" when its value named none, with the value's own problem held back until the key was fixed. The third
found no fault in the code, only the gate records to rebuild. Each is fixed, with a test.
**Preview:** https://anatomy-2-git-claude-2026-12-11-count-country-b0tes-projects.vercel.app
**PR:** #74, stacked on #73
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Suite 747 of 747 with KiCad and the browser on.

## 2026-12-10 (a Craftcloud line riding in another shop's parcel is read by its own quote's country)
**Shipped:** the next item from PLAN's made-part quotes item, from the Italy rules.
- Yesterday a Craftcloud cart learnt to land from the side of the border its quotes say its partner ships from. A
  Craftcloud line riding in another shop's parcel (`shipsWith`) still counted as not saying whether its price holds
  VAT. Now it is read by its own quote's country: where the quote names one, its price counts toward that parcel's
  €150 by the quote's word on VAT, and the parcel's ORDER.md says which quote said where. €40 with VAT from a partner
  in Germany, riding in JLCCNC's €100 parcel, makes the parcel worth €132.79 to €133.61 (Germany's 19% up to Italy's
  22%); before, €132.79 to €140.00. From Poland or China it is €132.79.
- A rider whose quote names no country or does not say whether its price holds VAT, or one at Craftcloud's rate,
  counts as not saying, as before. Where a shop's riders are of both kinds, the words name the ones that count both
  ways instead of "every price from Craftcloud". The riding part's own ORDER.md says how it counts too.
- Over €150, the sentences on how Sprue reads the prices now come before why it gives no figure, not after the
  pointer to the import charges.

**Checked:** new tests work the €150 reading out by hand for riders from Germany, Poland and China, with VAT,
without and not stated, with no country, one rider or several, of both kinds, under and over €150 and in a parcel at
JLC3DP's rate, with the words for each. Planted faults: 18 in the new code, 17 caught, three of them only after a new
test (the verb for two named prices, and a country said once when spelt two ways); the last changes nothing, as
Craftcloud's rate already counts its prices as holding shipping.
**Review:** three rounds, each finding checked by a second reader. The first (2) found a quote that does not
say whether its price holds VAT still had its word taken, and a stale formats.md sentence. The second (2) found the
riding part's own ORDER.md still saying only how a Craftcloud cart of its own is landed, and the reason for a seller's
own rate reading as if it held for a partner in Poland too. The third (1) found the riding part's new sentence printed
for a parcel from inside the EU, which has no €150 line. Each is fixed, with a test.
**Preview:** https://anatomy-2-git-claude-2026-12-10-craftcloud-rider-b0tes-projects.vercel.app
**PR:** #73, stacked on #72
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Suite 747 of 747 with KiCad and the browser on.

## 2026-12-09 (a Craftcloud cart lands from the side of the border its partner ships from, where its quotes say)
**Shipped:** the next item from PLAN's made-part quotes item, from the Italy rules.
- A Craftcloud quote can now record the country its partner ships the part from (`shopQuote.shipsFrom`), and the
  part's ORDER.md asks for it. Until now the hand-off landed every Craftcloud cart from both sides of the EU's border
  and counted its every price both ways, with VAT and without, whatever the quote said. Where every part of the cart
  is priced from a quote naming a country, all in the EU or one outside it, it now lands from that side and takes the
  quotes' word on VAT, and the shipping's: €40 without VAT and €10 of shipping from a partner in Germany is €57.60 to €61.00 (Germany's 19% up to
  Italy's 22%), from the Netherlands €58.80 to €61.00 (Italy's 22% only, as a seller's own rate is for parcels from
  its own country), from China €63.80 to €67.10 with no figure from inside the EU. Before, each was €50.00 to €61.00
  from inside and €55.00 to €67.10 from outside.
- A country not on the EU's list counts as outside it, and `sprue validate` notes it, so a misspelt "Germnay" is seen;
  words that name no country ("not stated", "EU", "Western Europe") are refused. Said of another shop's quote,
  validate notes that nothing reads it. A cart with a part at Craftcloud's rate, or quotes naming countries on both
  sides of the border or two outside it (two parcels, each with its own €150 line), still counts both ways, and its
  words say why. Riders from Craftcloud in another
  shop's parcel still count as not saying; that stays on PLAN.

**Checked:** new tests work the figures out by hand for partners in Germany, the Netherlands, Italy, Germany and
Poland, Italy and Poland, and China, and check that countries on both sides, two outside the EU, a quote saying no
country, a line at Craftcloud's rate and words for no one country still count both ways, with the words for each,
validate's problems and notes, and the field through `sprue quote` and `sprue handoff`. Planted faults: 33 in the first
version, all caught; 27 in the reworked one, 26 caught, and a test now catches the miss (the words for partners in
Italy and Poland); 11 in the review's fixes, all caught. The examples record no country, so their figures are as they
were.
**Review:** three rounds, each finding checked by a second reader. The first (11) found that a word such as "not
stated" landed the cart from outside the EU, that partners in two EU countries gave figures no parcel could have, and
that the One Stop Shop source left out that the €10,000 rule is for goods dispatched from the seller's country. The
second (11) found the count of parcels from two countries outside the EU unsound, so that cart now counts both ways.
The third (8) found regions such as "Benelux" and placeholders such as "TBD" taken as a country outside the EU (now
refused), reasons that did not fit a cart whose quotes name countries, "partner in USA", and three doc sentences.
**Preview:** https://anatomy-2-git-claude-2026-12-09-craftclou-9325d0-b0tes-projects.vercel.app
**PR:** #72, stacked on #71
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Suite 745 of 745 with KiCad and the browser on.

## 2026-12-08 (shipping read at a shop's checkout is taken with or without VAT, as recorded)
**Shipped:** the next item from PLAN's made-part quotes item, from the Italy rules.
- catalog.json can now say, for a shop whose shipping was read at its checkout and that quoted a part, whether that
  figure holds VAT (`shippingVat`: "included", "excluded" or "not stated"). Until now the hand-off's figures into
  Italy took every such figure both ways: as it is in the low figure, with 22% VAT in the high one. Now they take it as
  they take a part's price whose quote says the same: Weerg's €10 with VAT is €10 at both ends; Laserboost's €10
  without VAT is €12.10 (Spain's 21%) up to €12.20; JLCCNC's €10 with VAT is €10 at both ends. Craftcloud's stays both
  ways, as its partner may be on either side of the border, and its ORDER.md says why. With no entry, nothing changes.
- The quote's shipping line carries the word, ORDER.md's step 3 asks for it and step 4 says where it goes. A word for a
  shop whose figure is an estimate, or that quoted no part, changes no price, so `sprue validate` notes it.
- Measured and left on PLAN: two ways to make the quote's own search visit fewer sets. Skipping the pricing of orders
  that can't win saves nothing on the thirty-two-shop catalog (none of 50,820 could be skipped). Skipping whole sets
  whose bound is above the kept order would skip 64% of its visits, but that bound does not hold for every order a
  visit makes, so it waits for one that does.

**Checked:** new tests work each figure out by hand for Weerg, Laserboost, Xometry Europe, JLCCNC and Craftcloud,
with VAT, without and with no word, and check the words in ORDER.md and README.md, the shipping line through
`sprue quote` and `sprue handoff`, and validate's notes. Planted faults (18: each figure's rule changed, the word
dropped at the quote, the cart or the landing, Craftcloud's word kept, "not stated" read as "included", each check
dropped, each sentence's branch changed) each fail a test. The examples record no `shippingVat`, so their figures are
as they were.
**Review:** a reviewer found that a word left for a shop whose quote was taken out, as the hand-off says to do when a
part changes, refused the whole catalog; it is now a note, with a test.
**Preview:** https://anatomy-2-git-claude-2026-12-08-shipping-vat-b0tes-projects.vercel.app
**PR:** #71, stacked on #70
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).

## 2026-12-07 (the quote's own search stops working out ways no order uses)
**Shipped:** the next item from PLAN's made-part quotes item.
- Past eight quoting shops, each set the quote's own search visits worked out the ways that give a part to each
  quoting shop riding with a fab, though those ways are laid only on orders tried at that fab. Where no order is
  tried there, as at the print service the base order already prints at, that work went nowhere: on yesterday's
  catalog of thirty-two shops quoting 26 parts at whole-dollar prices, whose shops ride with the two print services,
  it was two fifths of each visit's steps. The search now skips it. That catalog visits 11,389 sets before its limit,
  not 6,840, in about the same minute and a half, at the same $293.17.
- A second half, treating such a shop as riding with no one when the search picks which sets to keep, cut that
  catalog's bounds by a third, but changed which of two orders that cost the same the quote keeps on 3 of 1,600
  random catalogs (and the orders listed for a pick on 42), so it is left out and on PLAN.

**Checked:** at the default limit each quote, each order and the sets visited are as they were on 1,600 random
catalogs and the 74 measured ones. A new test counts every step on a catalog of ten shops where one rides with a fab
no order is tried at (721, where the old code took 793), and checks that a fab named "" still counts as none, as the
search reads it when it lays ways. Planted faults (6: the skip removed, every rider's ways dropped, the fabs tried
taken as every fab, as only the base order's or as only the first two orders', the "" check dropped) each fail a test.
**Review:** a reviewer found that the skip was not exact for a fab named "", whose rider's ways are laid on every
order; it now leaves such a shop alone, with a test. The second half above was dropped when the comparison caught it.
**Preview:** https://anatomy-2-git-claude-2026-12-07-rider-moves-b0tes-projects.vercel.app
**PR:** #70, stacked on #69
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).

## 2026-12-06 (the quote's own search counts the sets it visits)
**Shipped:** the next item from PLAN's made-part quotes item.
- Past eight quoting shops, the quote's own search stopped past 8,000,000 bounds, but did not count the sets it then
  visited. Where thousands of sets cost the same, visiting them ran on for minutes: thirty-two shops quoting 26 parts
  at whole-dollar prices bound 2.4 million branches in about 25 seconds, then visited the 211,521 sets bound alike at
  about a hundred a second, still going after five minutes. Each visit now counts toward the same limit by its work:
  one, and one more for each 320 steps of laying and pricing its ways (`setSearch` lists each kind of step; the pass
  over every set of the shops selling bought lines counts a third of a step for each set and line, as it is that much
  quicker). That catalog now stops after 6,840 visits, in about a minute and a half, at $293.17, with yesterday's
  flag.
- Measured on eighteen catalogs of 12 to 96 parts, a step takes about 25 to 51 nanoseconds and a visit 8 to 15
  microseconds for each one it counts (12 to 13 where its sets weigh past twenty shops selling bought lines), against
  5 to 17 for a weighed bound, so the limit comes within about two and a quarter minutes. With 12 parts a visit takes
  two to three times as long as the bounds it counts for (now on PLAN).
- A visit is not weighed by the parts, as its steps grow with them already. A set the first turn visits again after
  the quicker turn gave way counts once. A tie laid only for the search for the orders counts nothing, so that
  search's quote stops where the quote's does. The limit is checked at each bound and before each visit, as a visit's
  count is known only once it is done, so a last visit that takes the search past the limit, with nothing after it,
  sets no flag.

**Checked:** at the default limit, each quote, each order and the sets visited are as with #68 on 1,600 random
catalogs and the 74 measured ones. Tests pin each kind of step on catalogs of 9, 13 and 21 carriers (the last past
twenty sellers), stop the search among the sets it visits, count a replayed set once, count the search for the orders
as the quote on a catalog of ties, and stop at a bound once bounds and visits together pass the limit. Planted
faults (27: each kind of step left uncounted or counted the old way, a visit counted as one or without its one, a
replayed set or a tie counted, the limit checked after a visit or not in the quicker turn, bounds unweighed or visits
weighed, the pass over every set at a full step) each fail a test but one, which changes nothing: counting the visits
of the search for the orders, which return no count.
**Review:** reviewers with verifiers upheld five findings, in the counts, the tests and the words, and a check
of the fixes four more, the last that choose()'s pass over every set of shops was counted at two to four times its cost
(now a third of a step for each set and line, which leaves that catalog's 6,840 visits as they were). A check of these
notes and the PR against the code found three sentences wrong or loose and the records not yet rebuilt; all fixed.
**Preview:** https://anatomy-2-git-claude-2026-12-06-visit-limit-b0tes-projects.vercel.app
**PR:** #69, stacked on #68
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Full suite 738 of 738 with KiCad and Chromium.

## 2026-12-05 (the quote's own search gets a limit, and both limits count work, not steps)
**Shipped:** two items from PLAN's made-part quotes item.
- Past eight quoting shops, the quote's own search for the cheapest set of them had no limit: eighty shops quoting 48
  parts at random prices took up to half a minute on one catalog, and catalogs of whole-dollar prices ran on for many
  minutes. It now stops past 8,000,000 bounds (`setSearch`) and says so: quotes.json and explorer.json carry `setsCut`,
  `sprue quote` and `sprue pick` print a flag, and the page says so under the bill of materials. Order A's or B's
  search has its own flag, named by that order. The quote is then the cheapest order of the sets it reached, a real
  order, so it is a flag and not a fault. No measured random catalog reaches the limit (the most, eighty shops quoting
  48 parts, bound 6.2 million weighed); the catalogs of whole-dollar prices of 24, 48 and 96 parts that ran on for
  minutes reach it in 45 to 88 seconds.
- A step of either search takes longer with more quoted parts: a look of the search for the orders about 4 to 6
  microseconds with 24, 8 to 10 with 48 and about 20 with 96, and a bound of the quote's own about 6 to 9, 8 to 13 and
  20 to 28 (about 6, 13 to 18 and 31 on whole-dollar catalogs). Both limits now weigh each step by the parts
  (`searchWeight`): past 24 parts a step counts as (12 + parts) / 36 of one, so they stop after about as long whatever
  the parts, and in the same place on any machine, as no clock is read. With 24 parts or fewer, as on both example
  products, the search for the orders stops where it did.

`sprue pick` runs the quote's search again with the line pinned, and a pin can take it past the limit where the quote's
ended (eighty shops quoting 24 parts: 2,763 bounds unpinned, past 8,000,000 with one line pinned). So past eight shops
quoting made parts, the page adds, beside its requote and by each line a pick moves, "unless its own search ... stops
at its limit", `sprue bom <line>` says under a line's offers that the swap may then quote more, and the home page shows
no "Try this" card. Where the search for the orders stopped short too, the page says the swap may quote a pick for more
or for less.
What it does not cover: the limit counts bounds, not the sets the search then visits. Where thousands of sets cost the
same, visiting them can still take minutes (one catalog of thirty-two shops quoting 26 parts at whole-dollar prices ran
over ten, as it did before). That is now on PLAN.

**Checked:** on 4,394 random catalogs and the 74 measured ones, each quote, each order and the sets visited are as they
were. On 57,265 runs forced to stop, each quote is a real order, no cheaper than the full search's, and the sets
visited are the first of the full search's. On 120 catalogs of 25 to 60 quoted parts, each weighed search stops exactly
where the unweighed one does at the scaled limit. New tests stop the search in each of its turns, run `sprue quote`
with a limit where only order A's search stops and at 0, where each does, as `sprue pick` then says, and pin a page
where `sprue pick` stops and the page does not ($56.03 on the page, $57.14 from the swap). Planted faults (the weight
ignored or applied to every count, either limit hit one step early, bound() not stopping in either turn, the first
turn rerun after a stop, the other search counted, A's flag folded into the quote's, a flag dropped from `sprue quote`,
`sprue pick` or the page, a hedge dropped from the page, `sprue bom` or the home page's card) each fail a test.
**Review:** three reviewers with verifiers, on exactness, speed and the words, upheld nine findings, in the words, the
timings and the tests; no wrong quote. All are fixed, with tests. A check of the fixes found four more, and a last
check of these notes and the PR against the code found a hedge `sprue bom` left out and some claims overstated; all
fixed, with two more checks in the tests.
**Preview:** https://anatomy-2-git-claude-2026-12-05-search-limits-b0tes-projects.vercel.app
**PR:** #68, stacked on #67
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Full suite 737 of 737 with KiCad and Chromium.

## 2026-12-04 (the quote's search sorts sets that cost the same in one walk, and reuses assignments)
**Shipped:** two more speedups from PLAN's made-part quotes item. Neither changes any result.
- Where thousands of sets of quoting shops cost the same to the cent, the quote's own search past eight shops put them
  in the old turn's order by comparing them two at a time, working each set's branches out again for every group. It
  now walks the old turn's branches to all of them once. Eighty shops quoting three parts at $10 each take three and a
  half to four and three quarters seconds, where they took five to seven yesterday. That is still up to two fifths
  longer than before 2026-12-03: the quicker turn takes up every branch bound alike before it can sort them.
- `assignFlat()`, which gives each chosen shop a part for a branch's bound, updates only the columns it has taken at
  each step, and skips its look for missing prices where every row has them all. A branch without the next shop takes
  its parent's assignment where each part's cheapest is unchanged. This spares 0.8 million of the 2.1 million
  assignments of `madeWays()` on six catalogs of eighty quoting shops. `madeWays()` takes four fifths of the time there
  (three to five and a quarter seconds, three and a half to six and a fifth before) and three quarters with sixty
  shops. `quote()` takes about as long as before.

**Checked:** on 74 measured catalogs each quote and each order is the one it was. On 4,309 random catalogs, the quote,
the orders and the sets the search visits, in turn, are the same as yesterday's code. Two new tests: `assign()` against
every way on 3,000 random tables, and 200 catalogs whose carriers cost far more than the other shops, where a set the
quicker turn reaches takes its parent's sum only with its rows in the same turn. With `quoteSearch.checkKept`, bound()
now checks each sum a branch takes against one worked out afresh. Planted faults that change a result (children made in
the other order, ties broken the other way, a sum reused without its check or across re-sorted rows, the assignment's
deferred update dropped) each fail a test. Faults that only make the walk give up, so the old turn runs again, change
nothing but the time.
**Review:** three reviewers with verifiers, on exactness, speed and the words, upheld one finding: a stray backup copy
of `quote.ts` left by the patch, now removed. No wrong quote and no slowdown found.
**Preview:** https://anatomy-2-git-claude-2026-12-04-quote-sea-e7dc7c-b0tes-projects.vercel.app
**PR:** #67, stacked on #66
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Full suite 731 of 731 with KiCad and Chromium.

## 2026-12-03 (the quote's own search takes the shops in a quicker turn)
**Shipped:** the next part of PLAN's made-part quotes item. Past eight quoting shops, the quote's own search for the
cheapest set of shops now takes the shops in a better turn: by how many parts each is the cheapest for, then the
second cheapest, and so on. Where no two bought lines that no shop alone sells share a seller, it still visits the same
sets in the same order, each with the same total to beat. Where it cannot be sure of that, it starts again in the old
turn. It also keeps what each try's bought lines add instead of working it out again. With eighty quoting shops
quoting 24 parts, the quote takes a third of a second to six on thirty catalogs. Ten of those took half a second to
three and a half minutes before. It also uses two fifths of the memory or less. madeWays() takes three to nine and a
half seconds on eight of them, where it took six to 84. With sixty shops the quote takes at most seven tenths of a
second, where it took up to two and two fifths. Forty is as fast as before, or faster.
**Review:** four reviewers, with a verifier for each finding, upheld eight findings. None was a wrong quote; all were
speed or test gaps, and all are fixed:
- Where thousands of sets cost the same to the cent, sorting them into the old turn's order worked each set's
  branches out again for every comparison. It took up to seven times as long as before (twenty seconds where it took
  three). Each set's branches are now worked out once, so it takes up to twice as long.
- Above about $20,000 the margin for floating point passed the search's own margin of $0.006, and the quicker turn gave
  way at its first set. The margin is now at most a tenth of a cent, and the quicker turn runs only under
  $100,000,000.
- The tests never reached the places where the quicker turn gives way, the check that keeps it off where bought lines
  share sellers, the margin, or the kept figures. A new test pins hand-made catalogs for each. In both tests, rest() now
  checks each figure it keeps against one worked out afresh. Of seven planted faults, the tests catch four: dropping
  the margin, ignoring a set left at it, taking the quicker turn where sellers are shared, and mixing up the tries'
  kept figures. The other three changed no visit on any catalog tried.

The 74 measured catalogs, and the tie-heavy ones, give the same quotes and orders as before the fixes.
**Preview:** https://anatomy-2-git-claude-2026-12-03-quote-sea-31c29c-b0tes-projects.vercel.app
**PR:** #66, stacked on #65
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Full suite 729 of 729 with KiCad and Chromium.
**Needs Tobias:** nothing to unblock. Merge #32 to #65, then this one, when you are happy with them. Next on PLAN: the
same arithmetic in assignFlat() with a third of the work, a limit on the search counted in time rather than looks, a
smaller first option for each made line in `fabs`, and a JLC3DP shipping figure read at its checkout.

## 2026-12-02 (the made-line search looks on while orders keep coming)
**Shipped:** the first remaining part of PLAN's made-part quotes item. The search for the orders of the made lines a
pick could make the cheapest no longer stops at 600,000 looks while it keeps finding orders: it stops once none comes
for 250,000 looks, and at 2.4 million in all. Each look also takes about half as long, by the same arithmetic: a branch
is first bounded by its shipping and each part's cheapest quote, and dropped there where that already rules it out,
and a branch taken up is checked only against the orders found since it was made. Of forty catalogs of forty quoting
shops, the one that stopped after 15 of its 30 more orders now lists all 30 in eight and a half to nine and a half
seconds, where 15 took eight and all 30 would have taken twenty-two. Where the orders come further apart, or none
comes, it stops at 600,000 as before (two of six catalogs of sixty quoting shops, four of six of eighty). The quote
itself is faster too: one catalog of eighty quoting shops takes forty seconds where it took 77.
**Review:** a fuzz of the old search against the new on 2,201 random catalogs under eight limits each, and a trace of
10.5 million search steps on 1,001 of them, found no difference. It found two comment sentences that were wrong (an
old timing shown as current, and where the search stops) and that keeping each branch's part figures took two and a
half times the memory on an eighty-shop search (1.24 GB against 0.51). The figures are now made again when a branch is
taken up, back to 0.51 GB with the same results on all 74 measured catalogs and 1,101 fuzzed ones, and the comments
are fixed.
**Preview:** https://anatomy-2-git-claude-2026-12-02-made-sear-fea942-b0tes-projects.vercel.app
**PR:** #65, stacked on #64
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Full suite 728 of 728 with KiCad and Chromium.
**Needs Tobias:** nothing to unblock. Merge #32 to #64, then this one, when you are happy with them. Next on PLAN: the
quote's own search with eighty quoting shops (forty seconds on one catalog, with no limit), a JLC3DP shipping figure
read at its checkout, and the search for a line riding in one pass.

## 2026-12-01 (made options kept as what differs from the first)
**Shipped:** the next part of PLAN's made-part quotes item. explorer.json now keeps each made line's options past
the first as only what differs from the first: the figures that differ, and its words as a few changes of the first's
words. explore.ts and the page read them back with `fabOf()`, each option once. On the 500 random catalogs past eight
quoting shops in the tests, the options take 0.74 MB in the page where they took 1.27 MB, and 0.95 MB in the file
where they took 1.47 (explorer.json 3.31 MB from 3.83, and 5.24 from 5.76). On forty catalogs of forty quoting shops
they take 0.77 MB from 1.84 in the page and 1.05 from 2.11 in the file. An option stays in full where its differences
would be longer in either, so no explorer.json of the 790 catalogs measured is larger, and each reads back exactly as
before. An
explorer.json written before today, with every option in full, still prices each pick and words each made line as it
did. Keeping each line's first option smaller stays on PLAN.
**Review:** three rounds, each finding checked by a refuter. Round one found that the file as `sprue view` writes it
(two spaces a level) could grow: on thirty catalogs whose quotes' words differ more, 446 KB where in full it took 367
KB, now 345 KB. It also found that an option with no lead time read back with the first option's. Both are fixed with
tests. Round two found the page's picks about 30% slower, since each option's words were rebuilt on every look; each
is now read back once, as fast as in full. It also found a figure that neither option has read back as a key set to
undefined, and comments that left out options kept in full. All fixed. Round three found that a hand-edited file
with a number among a line's options made every pick on the page throw; fixed, with a test.
**Preview:** https://anatomy-2-git-claude-2026-12-01-smaller-fabs-b0tes-projects.vercel.app
**PR:** #64, stacked on #63
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Full suite 728 of 728 with KiCad and Chromium.
**Needs Tobias:** nothing to unblock. Merge #32 to #63, then this one, when you are happy with them. Next on PLAN:
looking past 600,000 looks where few orders are left, a JLC3DP shipping figure read at its checkout, and the search for
a line riding in one pass.

## 2026-11-30 (the made-line search looks twice as far)
**Shipped:** the first remaining part of PLAN's made-part quotes item. The search for the orders of the made lines a
pick could make the cheapest now looks twice as far, 600,000 looks where it stopped at 300,000, in less time than
before: the bound it prunes branches with does the same arithmetic in about half the time (each part's quotes kept in
one array, the assignment's buffers kept from branch to branch). On 56 catalogs of forty quoting shops every order,
look, bound and total is as it was, capped and not. Of forty catalogs of 24 parts at random prices, the one that
stopped after 2 of the 3 orders it lists beyond the quote's own now lists all 3, the other lists 15 of its 30 where it
listed 8, and the slowest takes ten seconds where it took eleven. `madeWays()` takes a fifth of a second to four on
twelve of them (a quarter to eight before) and the quote a tenth to a half (an eighth to nine tenths). Keeping the made
lines' `fabs` smaller stays on PLAN.
**Review:** one round of three reviewers, each finding checked by a refuter. No input gave another result: 3,517
random catalogs of 9 to 40 quoting shops with caps that bind and caps that don't, 500,000 assignment matrices with
infinite and NaN costs, 400,000 bound calls and 595,000 order checks lifted from the code, and traces of every bound,
look and check on the 56 catalogs, capped and uncapped. Three wording fixes were upheld (the notes now count orders
beyond the quote's own and give their units), and keeping the cheapest orders first in the check bought no time, so
that part is back as it was. Two costs stay: where the looks run out and nothing is found (one catalog of 80 quoting
shops), the extra looks take time for nothing, 15 seconds where the old search took 24 at 300,000; and the search can
hold up to twice as many branches, at most about 370 MB. Found, and older than this change: the assignment step never
returns on costs near the largest number a double holds (around $10^306), as before.
**Preview:** https://anatomy-2-git-claude-2026-11-30-made-sear-9436f3-b0tes-projects.vercel.app
**PR:** #63, stacked on #62
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Full suite 722 of 722 with KiCad and Chromium.
**Needs Tobias:** nothing to unblock. Merge #32 to #62, then this one, when you are happy with them. Next on PLAN:
a smaller `fabs` in explorer.json, a JLC3DP shipping figure read at its checkout, and the search for a line riding in
one pass.

## 2026-11-29 (the page past the search's limits)
**Shipped:** PLAN's next item, two of its three parts. Where the search for the orders of the made lines stops short
(`waysCut`), the page now says so under the bill of materials (how many orders it weighs, and that a pick may come to
more than `/sprue swap` quotes for it, never less) and by the total once a line is picked. It no longer says a pick
requotes as `/sprue swap` would, a moved line's reason holds only of the orders it weighs, and the swap may move that
line or others: on the nine-carrier test catalog, picking A0's b0 came to $122.29 on the page with b5 moved to A5, where
`sprue pick` quotes $121.26 and keeps b5 at R5. `sprue bom` warns the same of its "if picked" lines, and the website's
Try this card shows no pick there. explorer.json now keeps each order's shipping, but the quote's own, as only the
shops whose figure differs: that catalog's 277 orders take 60 KB, from 92 KB, and on 473 random catalogs all 2,657
orders read back as they were. Looking on past 300,000 looks stays on PLAN.
**Review:** three rounds, each finding checked by a refuter that reproduced it, each fix with a test that fails before.
The first found four: the page still said the swap moves a moved line too, `sprue bom` printed its "if picked" line
as what `sprue pick` would quote, and no test held the notes off a page that did not stop short, nor on one that
stopped with no orders. Between rounds two more turned up: a shop named like a comment in catalog.json with a null
figure read back as a figure, and a stale quotes.json with no order of its own was untested. The second found five:
the bill of materials note still said "as /sprue swap would", a moved line's reason was stated as the cheapest of all
orders, `sprue bom`'s warning hedged only the price, no test held the made line's hedge, and the null fix dropped any
figure that was no number, so a shipping of "x" priced a pick below `sprue pick`; now only null is dropped.
The third found one: the page's notes said it could not find every way of making the made parts, where stopping at a
limit means only that the search could not rule out the rest (on one catalog of forty quoting shops it had found every
order before its 300,000 looks ran out); they now say the page may not weigh them all.
**Preview:** https://anatomy-2-git-claude-2026-11-29-page-ways-cut-b0tes-projects.vercel.app
**PR:** #62, stacked on #61
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Full suite 722 of 722 with KiCad and Chromium.
**Needs Tobias:** nothing to unblock. Merge #32 to #61, then this one, when you are happy with them. Next on PLAN:
looking on past the search's 300,000 looks, a JLC3DP shipping figure read at its checkout, and the search for a line
riding in one pass.

## 2026-11-28 (the page's requote exact past eight quoting shops)
**Shipped:** PLAN's next item. Past eight quoting shops the page priced a pick only on the orders of the made lines
the quote weighs with nothing picked, so a pick could come to more than `sprue pick` quotes: one catalog of ten was
$165.50 on the page and $164.28 with `sprue pick`. `madeWays()` now searches the sets of quoting shops a second time
for every order a pick could make the cheapest, leaving one out only where another costs less whatever is picked, and
explorer.json lists them. On 800 random catalogs of nine to twelve quoting shops all 3,067 picks price as
`sprue pick` does; the test that checks this fails on the page before (29 of its 738 picks).
**Review:** two rounds, each finding checked by a refuter that reproduced it. The first found that where many cheap
shops each carry one that ships dear on its own, nearly every set of them is the cheapest order for some pick:
fourteen took three and a half minutes and wrote 20 MB of explorer.json. The search now stops after 256 more orders,
1,024 sets of quoting shops or 300,000 looks and explorer.json says so (`waysCut`), as the commands do; a pick there
is never below `sprue pick` nor above the page before. The second found three more, each fixed with a test that fails
before: past twenty shops selling the bought lines the bound was wrong, as that search drops one shop at a time and
can stop short (20 of 49,653 picks dearer on 800 such catalogs, none now); with 277 orders a pick took the page 2.5 to
15 seconds, as each order's search tried every set of shops, and now takes about a twentieth of a second, the sets
kept from the first order's search (`sprue bom`: 0.13 s, from 9); and the docs said the search stops only past 256
orders, where the looks can run out after a few (two of forty catalogs of forty quoting shops).
**Preview:** https://anatomy-2-git-claude-2026-11-28-requote-p-8afb56-b0tes-projects.vercel.app
**PR:** #61, stacked on #60
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Full suite 719 of 719 with KiCad and Chromium.
**Needs Tobias:** nothing to unblock. Merge #32 to #60, then this one, when you are happy with them. Next on PLAN: the
page past the search's limits (saying so on the page, and smaller orders in explorer.json), a JLC3DP shipping figure
read at its checkout, and the search for a line riding in one pass.

## 2026-11-27 (a print's words with one order of the made lines, and lines named like constructor)
**Shipped:** the two items PLAN carried from 2026-11-26. First, an explorer.json with one order of the made lines (a
print pinned to JLC3DP, or a lone board) kept no `ways`, so a pick that changed whether JLC3DP rides in the JLCPCB
parcel kept the quote's words for the print: the page said the lid rides there after a pick that buys nothing from
JLC3DP. It now keeps that one order where it has such a shop (`ridesIfSells`), and a pick is priced as before but
worded as `sprue pick` words it. On 577 random catalogs biased to such shops, 30 of 3,810 picks were worded off before
and none after, every total and line as before. Second, a bom.json line named like a property every object has
(constructor, toString, valueOf) is now a line like any other: a bought one with no offers is named as not sourced,
where `sprue source` stopped on "all.filter is not a function", and every other lookup by a line's id reads only the
map's own keys, from the quote to the figure, the page and the 3D view. A line named `__proto__` is refused by `sprue
validate`.
**Review:** three rounds, each finding checked by a refuter that reproduced it. The first (three reviewers) found 13
more lookups by a line's id that read Object.prototype, all older than this PR: DigiKey's live offers, `sprue pick`, a
CNC part's quotes, the figure's hidden lines, the drawing's prices and the 3D view's panels among them. The second ran
every command and the page on the keypad with its lines renamed so and found 3 more: the drawing's readout called a line
the figure drew but bom.json no longer has "Object", `sprue shot --select constructor` gave no note, and a seeded
fault's edit path through such a name passed the check that it is there. All 16 fixed, each with a test that fails
before. The third put each line's name on every object as a function and ran over 400 commands and over 2,000 page
and 3D view states on the keypad and Ponder, with and without it: no difference, so none left that those runs reach.
**Preview:** https://anatomy-2-git-claude-2026-11-27-no-ways-words-b0tes-projects.vercel.app
**PR:** #60, stacked on #59
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
Full suite 714 of 714 with KiCad and Chromium.
**Needs Tobias:** nothing to unblock. Merge #32 to #59, then this one, when you are happy with them. Next on PLAN: the
page's requote exact past eight quoting shops, a JLC3DP shipping figure read at its checkout, and the search for a
line riding in one pass.

## 2026-11-26 (a made line's words with a pick on the quote's own order)
**Shipped:** a pick on the product page and in `sprue bom`'s "if picked" that leaves the made lines where the quote put
them now gives a made line the words `sprue pick` writes. Those words name the shops riding in its fab's parcel, and a
pick can change who does: after a pick took Z1 out of the order, the page still said the plate's parcel carries "Z1,
W1, S0" where `sprue pick` says "W1, S0". On 6,000 random catalogs, 304 of 54,084 made lines' words were off before and
none after, every total and line as before. explorer.json also names, for each order, the shops that ride in a fab's
parcel only where the order buys a line from them too (JLC3DP, which has no shipping figure of its own and rates.json's
$0 placeholder), so a print's words and its Shipping cell ("in the JLCPCB parcel") follow that as well. And `sprue
validate` refuses a catalog.json naming a shop like a property every object has (constructor, toString), so no command
prices from one and the page's sums can no longer read it off Object.prototype (on PLAN since 2026-11-25). The item
on the page keeping `sprue pick`'s order of the made lines where orders tie is now its own PLAN line: it is larger than
one PR and changes no total.
**Review:** three reviewers and a refuter for each finding. Fixed, each with a test that fails before: the shops the
page says ride did not follow the new words (the lid's Shipping kept "in the JLCPCB parcel" after a pick that buys
nothing from JLC3DP), and an explorer.json built from a catalog.json newer than quotes.json had its words rewritten for
a price the quote never had. The name check had also refused a line's offers or a material's filament so named, which
are found by their own key, so it now covers shop names only. Left on PLAN, older than this PR: an explorer.json with
no `ways` (one order of the made lines) keeps the quote's words where a pick changes whether JLC3DP rides (about 1% of
picks on catalogs biased to it), and a bought line named like constructor with no offers stops `sprue source` with "all.filter
is not a function".
**Preview:** https://anatomy-2-git-claude-2026-11-26-own-order-words-b0tes-projects.vercel.app
**PR:** #59, stacked on #58
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
**Needs Tobias:** nothing to unblock. Merge #32 to #58, then this one, when you are happy with them. Next on PLAN: the
page's requote exact past eight quoting shops, a JLC3DP shipping figure read at its checkout, and the search for a
line riding in one pass.

## 2026-11-25 (the page's requote moving made lines as sprue pick does)
**Shipped:** a pick on the product page and in `sprue bom`'s "if picked" is now priced as `sprue pick` would quote it,
made lines included (the website's try-it card leaves out a pick that would move one). Before, the page kept each print and board where the quote put them,
so a pick that left nothing riding with the fab the quote moved a board to was $51 on the page and $49 with `sprue
pick`, which moves the board back. Now explorer.json keeps each way the quote weighed to make its parts (the shop of
each made line, the shipping, the shops riding in a fab's parcel), and a pick is priced on each, from the least each
could cost up, as the quote's tries are; of two that cost the same, the one moving fewer made lines wins, as in the
quote. The page shows the made line's new shop, says a pick "moves Board too" and why, counts it among the lines
changed, gives a shop now riding in a fab's parcel its own change row ("JLCMC rides with JLCPCB, -$8.00", found in
review: the rows no longer added up), and its reset puts everything back. Ways that can never be the cheapest are left
out, so explorer.json grows by 1 to 18 KB (one catalog of forty quoting shops would have grown by over 4 MB), and a
pick takes about 5 to 100 milliseconds. With up to eight quoting shops the page, `sprue bom` and `sprue pick` agreed on
all 21,549 picks of 6,000 random catalogs, line for line; 1,449 of them move a made line and 2,331 are cheaper than on
the page before. Past eight, the page weighs only the ways the quote weighed with nothing picked, so a pick can still
come out dearer than `sprue pick` (one catalog of ten: $165.50 against $164.28, where the page before said $167.12);
that is the next PLAN item. Of 35 faults planted in the new code, 22 fail a test (two of them only after the fuzzers
found a catalog for them, now tests); of the other 13, 4 change nothing a pick shows, 1 only which of two equal ways is
kept, 1 only the words of why a bought line moved, and 7 guard cases no test or fuzzer reached.
**Review fixes:** three reviewers found four more, each now fixed with a test that fails before: an order of the made
lines that ties with the quote's, which `sprue pick` weighs only where a line is pinned to a shop it buys from, was
weighed on every pick ($43.50 on the page against $43.51); a comment in catalog.json's shipping made every pick price
every way; `sprue bom` said a shop now riding in a fab's parcel adds its shipping; and a print that stays kept words
saying it rides in a parcel the pick takes away. 6,000 more random catalogs with prices a fraction of a cent apart
(21,881 picks) agree too.
**Second to fifth reviews:** reviewers on those fixes found four more, and each review of the last fixes found fewer
(three, two, one); nine are fixed, each with a test that fails before, and one is left. A made line on another order
now gets that order's words as `sprue pick` writes them: the first fix had kept only its quote's words, dropping that
it still rides in a fab's parcel and what it was chosen over; the shops riding there are named in `sprue pick`'s
order, not the alphabet's; and a shop named constructor no longer reads as riding, there or in `sprue bom`'s and
`sprue suppliers`' notes (233,000 made lines on 59,000 random catalogs, 0 off). `sprue bom` now says a pick adds the
shipping of a shop that rode in a fab's parcel in the quote's order and no longer does, even where a made line of its
own stays there. A tie was weighed with a pin to any shop it buys from ($44.00 on the page against $44.01), and now
only with a pin to a shop whose shipping it could take off the tie and not off every order kept: one tie-heavy fuzz
run with pins of up to three lines had 61 picks priced off before this and none after. Left as the next PLAN item:
where orders tie, a pin can make the quote keep an order explorer.json does not list, or lists at another place, so on
1,555,701 tie-heavy picks 806 keep other made-line shops than `sprue pick` at the same total (none another total; on
the runs compared, each was there before these fixes too). Also found and put on PLAN, older than this PR: a shop
named constructor or toString can make the page total less than `sprue pick`, and the page's shipping cells and change
rows say it rides in a "function Object()" parcel, as they read the name off Object.prototype.
**Preview:** https://anatomy-2-git-claude-2026-11-25-page-moves-made-b0tes-projects.vercel.app
**PR:** #58, stacked on #57
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
**Needs Tobias:** nothing to unblock. Merge #32 to #57, then this one, when you are happy with them. Next on PLAN: the
page keeping `sprue pick`'s order of the made lines where orders tie, the page's requote exact past eight quoting
shops, and the search for a line riding in one pass and exact past twenty shops.

## 2026-11-24 (the set search exact past eight quoting shops)
**Shipped:** past eight quoting shops, the quote is now the cheapest order of every set of them, not only of the few
sets it tried. Up to eight it already tried every set; past eight it tried each shop added to the base's and each shop
with only the base's for the parts it did not quote, and gave a set's carriers parts one and two at a time, so where
nine carriers each carried a shop selling a screw, the quote came to $187 when $126 would do. Now, after those sets, it
searches for every set whose orders could cost no more than the cheapest found (branch and bound): each shop in turn
put in the set or left out, the branch that could cost least taken up first, and a branch dropped once the least it
could cost is above that order. That least counts the lines not priced from quotes, the bought lines at their
cheapest offers with their sellers' shipping, and each quoted part at its cheapest shop that may still be in the set,
raised by giving each shop in the set a part of its own (the Hungarian method) or by the shipping of the shops not yet
decided (dual ascent, as a facility location search does), whichever raises it more. Each set found gives every
carrier a part at once, matched to the parts by the same method. Nine carriers now cost $126 (was $187) and thirteen
$182 (was $271), in 35 and 123 milliseconds. Forty shops quoting 24 parts take a third of a second
to a second and two thirds, near the search before, and 23 of 24 such catalogs cost $2 to $36 less; with 96 parts,
two thirds of a second to two seconds, and four and a half where twelve shops quote each part, as before. Where a
price or a shipping figure is not a number of 0 or more, the quote tries only the first sets, as before. Tests check
on 210 random catalogs, more than 120 of them past eight, that the total is the one every set priced gives; fuzzers
compared 15,238 catalogs: the 12,389 past eight all came to the least of every way and every set, 5,771 of them less
than before, and the 2,849 up to eight were the same, line for line. Of 41 faults planted in the new code, 26 fail a
test or time out; the other 15 only slow the search (9), change which of two equal orders is picked (3), or matter
only past twenty sellers of the bought lines (2) or on input `sprue validate` refuses (1). The review agents were out
of usage for the week, so the review was solo: the fuzzers, the planted faults and a reread. The keypad's and Ponder's
totals are unchanged.
**Preview:** https://anatomy-2-git-claude-2026-11-24-set-search-exact-b0tes-projects.vercel.app
**PR:** #57, stacked on #56
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms, the board VERIFIED. Ponder not yet, unchanged ($5,371.43).
**Needs Tobias:** nothing to unblock. Merge #32 to #56, then this one, when you are happy with them. Next on PLAN: the
page's requote moving a made line as `sprue pick` can, and the search for a line riding in one pass and exact past
twenty shops; the RFQ packet still waits for a spec-only line.

## 2026-11-23 (the print services' sets priced faster)
**Shipped:** quotes where many shops sell the bought lines are four to fifty-five times faster, with the same result,
line for line (past eight quoting shops they take as long as before, as their time goes elsewhere). Since 2026-11-22
each set of print services searched the bought lines' shops anew, so with eight shops quoting each of 12 or 24 parts,
fifteen selling eight bought lines and two prints, a quote took two to two and a third seconds (measured today). Now,
before pricing an order, the quote works out the least it could cost: its made parts and their shops' shipping, each
bought line at its cheapest offer, the shipping of each shop that alone sells a bought line (every order buys from
it), and for the other bought lines the least shipping of the shops selling the one whose sellers ship dearest. It
prices the orders from the lowest of those up and stops once the next could only come to a cent or more above the
cheapest order found. Those quotes now take about a seventh to a fifth of a second, and the 33 benchmark catalogs of
2026-11-22, with a board or not, about a fifteenth to a third, where they took seven tenths of a second to eleven and
a quarter; all 33 quotes are the same. Where seven of fifteen shops selling fifteen bought lines each alone sell one,
a quote takes under a sixth of a second, where it took three and a half (the third review round found that the first
version of the floor counted the shipping of only one of those shops, which left this catalog about as slow as
before). Where a shop's shipping is not a number of 0 or more, a price is below 0 or two of bom.json's lines share an
id, all of which `sprue validate` refuses, or a print service's shipping in rates.json is not a number of 0 or more,
every order is priced, as before. The fifth review round found that a shop's name with a line break or a comma in it
could make two searches share one answer, a fault from before that the new order of pricing brought out: each set of
quoting shops, each search for the bought lines' shops and each try's shops paid whatever the way are now known by the
shops' places or by JSON, not by their names joined, so with such names a quote can come to less than before ($42.70,
not $43.10, and $26, not $27, in tests). A test switch prices every order, and the tests check the quote is the same
both ways on two counted catalogs, 300 random ones, ties to the cent, each shop that alone sells a line, each kind of
odd input the floors' check turns away and shop names with a line break or a comma. Five review rounds found 15, 13,
15, 5 and 12 problems that held up, all fixed; a sixth could not run, as the review agents were out of usage for the
week, and a reread of the last fixes found nothing new. Fuzzers compared the quote before and after on 430,000 random
catalogs with no such names, a quarter of a million of them aimed at the shops that alone sell a line, and found no
difference; on 350,000 with odd values they differ only where `notes.read` is no list, which catalog.json's checks
refuse. Each of 63 faults planted in the new code fails a test, but two that change no quote. The keypad's and
Ponder's totals are unchanged.
**Preview:** https://anatomy-2-git-claude-2026-11-23-print-set-5eee88-b0tes-projects.vercel.app
**PR:** #56, stacked on #55
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms. Ponder not yet, unchanged ($5,371.43).
**Needs Tobias:** nothing to unblock. Merge #32 to #55, then #56, when you are happy with them. If you can, read the
shipping JLC3DP's checkout shows for one small PA12 print to a US address, to replace rates.json's $0 placeholder.
Next on PLAN: the set search exact past eight quoting shops, the page's requote moving a made line as `sprue pick`
can, and the search for a line riding in one pass and exact past twenty shops; the RFQ packet still waits for a
spec-only line.

## 2026-11-22 (a plastic print's shop chosen with every shop's shipping counted)
**Shipped:** the quote now sends each plastic print to the print service where the whole order costs least with every
shop's shipping counted, as it already did for parts priced from shops' quotes. Before, a print went to the service
cheapest for it before shipping and moved only where a line then rode in that service's parcel: one test catalog
quoted $56.48, buying JLCMC's $5 screw to ride with the case at JLC3DP, where the case there with nothing riding, as
another screw is bought from JLC3DP anyway, comes to $55.48. For each set of print services the quote gives each
print the cheapest of the set, and where a shop rides with a service of the set it also gives that service a print of
its own, the one costing least extra. So beside a board moved to JLCPCB for one rider, only the print costing least
extra at JLC3DP goes there for another (the first version of this run sent both PA12 prints there: $54.75 where
$52.44 is possible). A new test checks the quote against every way of placing the prints, the board and the bought
lines on 60 random catalogs with a board and two or three prints (the quote before was dearer on 20 of them, by up to
$16.46), and the tests' 160 other random catalogs now place the prints every way too (dearer before on 21, by up to
$19.26); sweeps of 6,800 more, some with four print services, found none dearer. A moved print's line now says the
order costs less with each shop's shipping counted, naming a shop riding there in brackets. An order now needs a line
riding (`needsRider`) mainly where a board moved to a fab for one. The page and `sprue bom` still keep the made lines
where the quote put them, so a pick on which `sprue pick` moves one prices differently there: one leaving nothing
riding with the board at JLCPCB is $51 on the page and $49 with `sprue pick` in a test, and one leaving nothing
riding with the service a print went to for a shop to ride with is $34.64 against $31.25 in one catalog (on PLAN,
with the other such picks). JLC3DP has no shipping figure in catalog.json and rates.json's is a $0 placeholder, which
now draws PA12 prints there: a 50 cm³ case is $19.45 at JLC3DP against $15 and $10.25 at Craftcloud. Quotes are
slower on some big catalogs, as each set of print services weighs the bought lines' shops anew: with eight shops
quoting each of 12 or 24 parts, fifteen selling the bought lines and two prints, one to four and a half seconds,
about as long or less where the quote of the day before took three seconds or more, but up to three and a quarter
times as long where it took under two; beside a board, two to fifteen and a half seconds, up to three and three
quarters times as long (making that faster is on PLAN). Five review rounds (five reviewers, two refuters for each
finding) found 14, 16, 3 and 5 problems, then none: two more cheaper orders the quote missed and untested branches, each
fixed with a test, and wording. The keypad's and Ponder's totals are unchanged.
**Preview:** https://anatomy-2-git-claude-2026-11-22-print-shipping-b0tes-projects.vercel.app
**PR:** #55, stacked on #54
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms. Ponder not yet, unchanged.
**Needs Tobias:** nothing to unblock. If you can, read the shipping JLC3DP's checkout shows for one small PA12 print
to a US address (the examples quote for the US), to replace the $0 placeholder. Merge #32 to #54, then #55, when you
are happy with them. Next on PLAN: the print services' sets priced faster, the set search exact past eight quoting
shops, the page's requote moving a made line as `sprue pick` can, and the search for a line riding in one pass and
exact past twenty shops; the RFQ packet still waits for a spec-only line.

## 2026-11-21 (the bought lines' shops chosen with shipping weighed as the total counts it)
**Shipped:** the quote picks the shops for the bought lines (screws, nuts, caps) by weighing each set of shops with
its shipping. It weighed again the shipping of a shop a made part already pays, and weighed a print service with no
shipping figure in catalog.json at $0 though the total then adds rates.json's figure: one test catalog quoted $121.50
where $113.50 is possible, another $19.65 where $14.40 is. Now each shop's shipping weighs what the total counts.
Some shops' parcels ride free inside a print or board fab's shipment (`shipsWith`), and the quote sends a print or a
board to such a fab, rather than the cheapest for it, only where something rides with it. With shipping weighed
right, the cheapest screws sometimes left nothing riding there, so that move no longer counted and some quotes got
dearer. Now, when the quote tries moving a print or a board to such a fab and the cheapest bought lines would leave
nothing riding with it, it also tries buying each bought line in turn from a shop that rides there, and keeps the
cheapest of those orders: one catalog was $40.50 where a screw $0.50 dearer takes the case to JLC3DP for $33.23
(still $0.50 above the cheapest order, which sends the case there with nothing riding; choosing a print's shop with
its shipping is next on PLAN). quotes.json names the fab such an order needs a line riding with (`needsRider`). The
page and `sprue bom` do the same, so a pick prices as `sprue pick` does where the made parts stay where the quote put
them, and they say when a line's dearer offer is in the quote so that a line rides with the fab, not to save
shipping; the website's Try this card no longer says a shop still making a part leaves the order. A pick that leaves
nothing riding there still prices differently on the page (lower or higher) than with `sprue pick`, which moves the
print back (on PLAN). A test checks the quote against every way to give each quoted part a shop and each screw a
seller (prints placed as the quote places them) on 80 random catalogs (the quote before was dearer on 22 of them),
and against every way to give each quoted part a shop on 40 more. The search for a line riding took half a minute on
one catalog of twenty-three shops; past twenty shops it now drops one shop at a time while that helps, as the search
for every line already did, and takes under a second, but it can miss the cheapest (one test catalog of twenty-one
shops: $77.73 where trying every set gives $55.73; on PLAN). Up to twenty shops it tries every set once for each
riding shop's offer, so some quotes take longer: with fifteen shops selling the bought lines, two of them riding with
print services, three to eight and a half seconds where they took about three (one pass is next on PLAN). The site
build caught the Try this card pulling Node code into the browser; its words now sit in their own file, with a test.
Twenty-two review rounds, each finding checked by two refuters, kept 4, 11, 12, 10, 4, 2, 2, 3, 2, 4, 5, 3, 5, 2, 4,
2, 2, 1, 2, 2 and 2 problems, then none; all are fixed, each with a test shown to fail without it (over a hundred
deliberate breakages, all caught). The keypad's total is unchanged.
**Preview:** https://anatomy-2-git-claude-2026-11-21-bought-shipping-b0tes-projects.vercel.app
**PR:** #54, stacked on #53
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms. Ponder not yet, unchanged.
**Needs Tobias:** nothing; merge #32 to #53, then #54, when you are happy with them. Next on PLAN: shipping counted
when choosing a plastic print's shop, the set search exact past eight quoting shops, the page's requote moving a made
line as `sprue pick` can, and the search for a line riding in one pass and exact past twenty shops; the RFQ packet
still waits for a spec-only line.

## 2026-11-20 (the page prices a pick as `sprue pick` does)
**Shipped:** on the page (and in `sprue bom`'s "if picked"), picking another shop for a bought line requotes the order
in the browser; `sprue pick` reruns the quote. The two disagreed in three ways, now each the quote's: a shop that
rides in the parcel of a fab making a part here (`shipsWith`) adds no shipping of its own, and says it rides, even
where the quote buys nothing from it; a print service with no shipping figure in catalog.json (Craftcloud for the
keypad) counts rates.json's figure once in the total and none when choosing the bought lines' shops, as the quote
does; and the search meets the shops in catalog.json's order and weighs each offer at its price before rounding, so of
two choices that cost the same, or differ by less than a cent, the page keeps the quote's (in such catalogs the page
was $10.25 off). A test prices every pick on eleven catalogs on the page and with `sprue pick`, shop by shop. `sprue
validate` now says when a shop's quote comes from a shop the hand-off has no rule for landing in Italy. Doing this
showed a quote defect, now on PLAN: the search for the bought lines' shops weighs again the shipping a made part
already pays, and weighs a print service with no figure at $0 though the total then adds its $10.25, so one test
catalog quotes $19.65 where $14.40 is possible; the page mirrors it on purpose. The exact search past eight quoting
shops is deferred: it grows exponentially, no example has a shop's quote, and seven or more quoting shops in one order
is rare. Ten review rounds, each finding checked by two refuters, found 6, 3, 4, 7, 6, 2, 1, 1 and 1 problems, then
none; all are fixed, each code fix with a test shown to fail without it. The last round also showed an older slip, now
on PLAN: `sprue bom` says a pick of another offer from the line's own shop adds that shop's shipping, though its total
is right.
**Preview:** https://anatomy-2-git-claude-2026-11-20-page-riders-b0tes-projects.vercel.app
**PR:** #53, stacked on #52
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms. Ponder not yet, unchanged.
**Needs Tobias:** nothing; merge #32 to #52, then #53, when you are happy with them. Next on PLAN: the bought-line
search's double-counted shipping, shipping counted when choosing a plastic print's shop, and the set search exact past
eight quoting shops; the RFQ packet still waits for a spec-only line.

## 2026-11-19 (the carrier search exact, every set of up to eight quoting shops)
**Shipped:** where made parts are priced from shops' quotes and some of those shops carry another shop's parts in
their parcel (`shipsWith`), the quote gave each such carrier a part of its own by trying every way only for up to
three carriers; past that it tried each idle carrier alone and all of them at once. Now, in each set of quoting shops
it tries, every carrier there takes a part, the parts costing least extra in all, worked out part by part once for
each set; a quoting shop that rides with a fab (JLCCNC with JLC3DP) takes one too where a line moves to that fab; and
a carrier's other lines, such as a plastic print, are tried there even where a quoted part already is. Every set of up
to eight quoting shops is tried, where it was six (with seven, the quote missed the cheapest in 98 of 400 random
catalogs, by up to $33.17). So with up to eight quoting shops, each with a shipping figure, the quote is the cheapest
of every way to give each quoted part to a shop that quoted it: a test checks that on 40 random catalogs (the search
before fails 8 of them), and brute force found no miss in 3,200 random catalogs (in half of them about a third of the
shops ship for $0). Of a carrier's ways that cost the same, the quote keeps for each try the one that frees most
shipping there, then the one that moves fewest lines. `choose()`, which picks the bought lines' shops, now works out
each line's pick for every set of shops at once: the same picks, 4 to 40 times faster, and an offer priced at no
number is left out where its line has one with a price. A move onto a fab counts only where a line then rides with
that fab, so a print moved to a fab nothing rides with no longer counts. Past eight quoting shops the search is still
not exact (PLAN). Twelve review rounds, each finding checked by two refuters, found 9, 7, 8, 9, 5, 5, 4, 5, 2, 3 and 5
problems, then none; all are fixed, each code fix with a test shown to fail without it. Neither example has a shop's
quote yet, so their figures are unchanged.
**Preview:** https://anatomy-2-git-claude-2026-11-19-carrier-search-b0tes-projects.vercel.app
**PR:** #52, stacked on #51
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms. Ponder not yet, unchanged.
**Needs Tobias:** nothing; merge #32 to #51, then #52, when you are happy with them. Next on PLAN: the set search
exact past eight quoting shops, shipping counted when choosing a plastic print's shop, and the page's requote letting
a picked shop ride in a fab's parcel; the RFQ packet still waits for a spec-only line.

## 2026-11-18 (a shop's quote landed in Italy by where the shop ships from)
**Shipped:** a part priced from a shop's quote got only Sprue's figure in euros in its `ORDER.md`: no VAT, no customs,
no import charges, as no rule said where those shops ship from. Now each quoting shop has one (`QUOTED` in
`landed.ts`, checked against the shops' own pages): Weerg, Laserbend3D, Laserboost and Xometry Europe sell from inside
the EU, so their carts clear no customs and pay the seller's VAT (a seller in another EU country may charge its own
rate under the €10,000 line, so the low figure takes that and the high one Italy's 22%); JLCCNC and JLC3DP ship from
outside, with the €3 duty and €2 handling fee on a parcel up to €150 and JLC's own words on DDP and the courier's fee;
Craftcloud may ship from either side, so every price of it counts as not saying whether it holds VAT. Each price's VAT
is the quote's own recorded word, said as the record's, and a price with VAT is taken as read for an address in Italy,
which recording asks for and the words say. The shipping `catalog.json` records for the shop counts as the shipping to
Italy. The €150 line counts the goods without VAT (and with any shipping a price holds, as Craftcloud's does), at both
readings where the VAT is not known: a parcel that may be over it gets no figure from outside the EU and says why, a
rider's VAT counts by its own shop, a cart riding in a parcel from inside the EU is said to add no import charges, and
a cart of several lines that may come from outside the EU says the shop may ship them apart. Fifteen review rounds,
each finding checked by two refuters, found 20, 10, 7, 9, 5, 4, 4, 5, 1, 2, 4, 2, 1 and 3 problems, then none; all
are fixed, each code fix with a test shown to fail without it. Neither example has a shop's quote yet, so their
figures are unchanged.
**Preview:** https://anatomy-2-git-claude-2026-11-18-quoted-italy-b0tes-projects.vercel.app
**PR:** #51, stacked on #50
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms. Ponder not yet, unchanged.
**Needs Tobias:** nothing; merge #32 to #50, then #51, when you are happy with them. Next on PLAN: the exact carrier
search past three; the RFQ packet still waits for a spec-only line.

## 2026-11-17 (a shop's quote: the day it was read, the day it runs out, and its checkout shipping)
**Shipped:** a shop's quote recorded in `catalog.json` had no date, so nothing said when the price was read or how long
the shop holds it. Now its `capturedAt` must be the day it was read, and `shopQuote.expires` the last day its page says
the quote holds, or "not stated"; the catalog refuses a day that does not exist or one before the quote was read. A
quote past its last day still prices the part, since the file and the totals are the same, but `sprue quote`, `sprue
status` (of a current quote), `sprue accept` at Source and Build and `sprue handoff` say it ran out and that the shop
may price the part otherwise now, and the part's `ORDER.md` and the folder's README say so when it ran out before the
day they were written (never by the clock, so the folder does not go stale on its own). A quote held to an earlier
part file is not flagged: the gates already say to take it out. Second, a quoting shop's shipping read at its checkout
is recorded as read (`shippingRead`), in dollars, with the address and day in `shippingBasis` and, with orders A and B,
order A's figure under `shippingFirstArticle`; the quote and the page call it a checkout's, and an unread one an
estimate "not read from the shop's checkout or its rates". `ORDER.md`'s recording steps and snippet ask for all of it.
Third, the page and `sprue bom` now say a shipping rate was read only for a shop the order charges shipping for: Ponder's
page said "only LightingSupply.com has its shipping read" while every figure in its order is an estimate (the order
buys nothing there). Five review rounds, each finding checked by two refuters, found 18, 4, 3 and 4 problems, then
none; all are fixed, each with a test shown to fail without its fix. Neither example has a shop's quote yet, so their
quotes are unchanged.
**Preview:** https://anatomy-2-git-claude-2026-11-17-quote-dates-b0tes-projects.vercel.app
**PR:** #50, stacked on #49
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms. Ponder not yet, unchanged.
**Needs Tobias:** nothing; merge #32 to #49, then #50, when you are happy with them. Next on PLAN: the Italy rules for
the quoting shops, then the exact carrier search past three; the RFQ packet still waits for a spec-only line.

## 2026-11-16 (CNC, sheet-metal and metal-printed parts priced from a shop's quote)
**Shipped:** nothing priced a CNC, sheet-metal or metal-printed line, so a product with one could not pass gate 3. No
shop that makes them has an open quoting API, so a person reads the shop's quote for the part's file and records it in
`catalog.json`, as an offer with a `shopQuote`: the part's STL and its sha256, bom.json's spec, the currency and rate,
whether the total holds VAT, and the shop's total at each count. The catalog's checks hold it to the spec and the sums,
every gate holds it to the STL `sprue cad` exports now (an edited part needs a new quote), and the part's `ORDER.md`
gives the snippet to fill in. The quote then picks among the quoting shops with shipping counted: every set of them,
and in each the shops that ship in another's parcel (`shipsWith`, now for a made part's shop too, such as JLCCNC in a
JLC3DP parcel), every way for up to three. A quote can price more pieces for less, so `ORDER.md` names the count to
order at each shop, and orders A and B can go to two shops when that costs less. In Italy, a euro quote keeps its own
total and gets no print-rate rule; a cart riding in another's parcel is not landed on its own, and its parts count
toward that parcel's €150 and items. A part the one order can't price is bought in neither order and is said to be
unpriced. Seven adversarial reviews, each finding checked by a second agent, found problems in the shop choice, the
parcels, the order sheets and the catalog's checks; all are fixed, each fix with a test that fails without it. Neither
example has a part priced this way yet, so their quotes are unchanged.
**Preview:** https://anatomy-2-git-claude-2026-11-16-made-part-quotes-b0tes-projects.vercel.app
**PR:** #49, stacked on #48
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms; `sprue verify` VERIFIED. Ponder not yet, unchanged.
**Needs Tobias:** nothing; merge #32 to #48, then #49, when you are happy with them. Next on PLAN: the made-part
quotes' follow-ups (the date a quote was read and when it runs out, its shipping read at checkout, the Italy rules for
the quoting shops); the RFQ packet still waits for a spec-only line.

## 2026-11-15 (a sourcing edit leaves the whole-product check current; Ponder's amp as it ships)
**Shipped:** yesterday's alternates made Ponder's `system.json` stale, because the digest it records bom.json by
counted every line field but a pick, spares and `qtyPerBatch`, so a part number or a note meant a five-minute rerun.
Now it also leaves out each line's `mpn`, `alternates` and `notes`, the other fields for buying a part, which the check
never reads. To keep that true, `bom_lines` hands a product's `_system.py` its lines without those fields, and asking
for one fails the check, naming it and saying to put what it needs in the spec. One list in both the TypeScript and the
Python, held equal by a test. Both examples' whole-product checks were rerun with only their inputs changed, and the
keypad's seeded faults rerun, 11 of 11. Second, Adafruit now ships the 3006 amp with its terminal block soldered on,
which assembly step 15 said to leave off: the step now desolders it first so the board is the 3.0 mm the head is drawn
for, step 1's first-article checks measure it, and the line's note says so. That note edit left `system.json` current,
the first change at work. A three-lens review found nothing real; it noted that a `_system.py` loading bom.json itself
could still read those fields, as it could always read design.json past its params, which formats.md rules out.
**Preview:** https://anatomy-2-git-claude-2026-11-15-system-bo-06f336-b0tes-projects.vercel.app
**PR:** #48, stacked on #47
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms; `sprue verify` VERIFIED. Ponder not yet, unchanged.
**Needs Tobias:** nothing; merge #32 to #47, then #48, when you are happy with them. Next on PLAN: pricing CNC and
sheet-metal parts from a fab's quote (the RFQ packet still waits for a spec-only line).

## 2026-11-14 (second sources back for Ponder)
**Shipped:** since the source stage began dropping offers of other part numbers, several Ponder lines had one shop.
Each offer it had dropped, or kept with no part number to hold it to, was read against its line on the shop's page by
two readers, each on their own. Those that fit are now `alternates` in bom.json: Jameco's 220 ohm and 1 k resistors,
Satco's coupling (the same size and thread, in unfinished brass), its 1/2 in and 1-3/4 in nipples and its 9/16 in nut,
Raspberry Pi's blank SC1628M card, SparkFun's DEV-14809 amp (the same chip and pins, 20.3 x 20.3 mm; the whole-product
check run at that size finds what it finds with Adafruit's board; its stereo jumper must stay open), and Seeed's kit and
three camera offers under the codes their pages show. E-Switch's 200MDP1T1B1M2QEH toggle does not fit (10-48 bushing,
PC pins). The base nipple and nut lines now carry a code, so their offers are held to a part, and the named offers
with no `mpn` have the one their page shows. Lines with one offer went from 14 to 10, lines flagged for a missing part
number from 7 to 1, offers dropped as another part from 7 to 1. Both orders now buy the 1 k resistors from Jameco's
alternate; the batch total is unchanged at $5,371.43. A review found three real problems, all fixed: two notes said
the Grand Brass pages print no part number when their bodies never loaded, the catalog's note made the rows read today
look fully re-read (their prices and stock are still from 2026-10-13), and the page data had been written from a score
run without the print files, so the worked example listed all six as not generated. Found on the way, two PLAN items: a
sourcing-only edit to bom.json makes the whole-product check stale, and Adafruit now ships the amp with its terminal
block soldered on, which assembly step 15 says to leave off.
**Preview:** https://anatomy-2-git-claude-2026-11-14-ponder-se-bd2b10-b0tes-projects.vercel.app
**PR:** #47, stacked on #46
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms; `sprue verify` VERIFIED. Ponder not yet, unchanged.
**Needs Tobias:** nothing; merge #32 to #46, then #47, when you are happy with them. Next on PLAN: a sourcing edit
that leaves the whole-product check current (the RFQ packet still waits for a spec-only line).

## 2026-11-13 (the 3D view on a sharper screen; the Chromium tests in CI)
**Shipped:** on Chromium 153, a 3D view whose page moved to a sharper screen could keep drawing at the old pixel ratio,
because with only the ratio changed the browser fires no media-query change, resize or ResizeObserver event, though
`devicePixelRatio` has changed. That is why "redraws for a sharper screen" failed here every day since the container's
Chromium moved to 153. The view now also compares the ratio it draws at with the page's at every frame and once a
second while the page is shown, and `destroy` clears that timer, which the test now checks. Whether a real window
dragged between two screens fires the media query on Chrome 153 is not checked (no second screen here); the view
redraws either way. The pose view's X-ray test, which failed once in a full parallel run, now waits for the frame that
picks what the pointer is over; the cause is inferred from its message, as it did not fail again under load. CI has a
new `browser` job: Playwright 1.63.0 and its Chromium on `ubuntu-24.04`, running the Chromium halves of the three view
tests with `SPRUE_BROWSER_TESTS=1`, so the next browser update that breaks them shows on a PR. Here they pass 50 of 50
in about 4 minutes. An adversarial review of the view's code, the CI job and the tests found nothing.
**Preview:** https://anatomy-2-git-claude-2026-11-13-sharper-screen-b0tes-projects.vercel.app
**PR:** #46, stacked on #45
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms; `sprue verify` VERIFIED. Ponder not yet, unchanged.
**Needs Tobias:** nothing; merge #32 to #45, then #46, when you are happy with them. Next on PLAN: second sources for
Ponder (the RFQ packet still waits for a spec-only line).

## 2026-11-12 (KiCad in CI)
**Shipped:** CI had no KiCad, so the board's KiCad cross-check (8 tests) and the test that makes an old venv with
Python 3.11 were skipped on every PR. Now the `pipeline` job runs on `ubuntu-24.04` and installs its `kicad` package,
7.0.11, the version the check is tested on, and fails unless `/usr/bin/python3` imports `pcbnew` and reports 7.0.11.
The pin matters: `ubuntu-latest` had already moved to 26.04 (yesterday's run was on it). The fabs' rule files are
fetched once before the tests and cached with the emulator, so a fetch that fails says so in its own step. With
`SPRUE_KICAD_TESTS=1`, which CI sets, the cross-check's tests fail where they can't run rather than skip. Python 3.11
is installed beside 3.13 for the old-venv test. On the first run 554 of 558 tests passed and 4 were skipped, down from
13: the Chromium halves of the three view tests (the job has no Playwright) and the exports check, which needs `fab/`
and `pcb/`. The job now takes about 11 minutes, up from 6. A review found one real problem: a comment and the PR said
leaving out recommends keeps out the 3D models, which apt never installs anyway; fixed. Found on the way: this
container's Chromium 153 no longer fires anything when CDP changes only the pixel ratio, so the 3D view's "redraws for
a sharper screen" test fails here every time (CI runs no Chromium tests); a new PLAN item.
**Preview:** https://anatomy-2-git-claude-2026-11-12-kicad-ci-b0tes-projects.vercel.app
**PR:** #45, stacked on #44
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms; `sprue verify` with KiCad: 0 errors with all five rule
sets, 129 of 129 netlist records, 4 of 4 faults caught. Ponder not yet, unchanged.
**Needs Tobias:** nothing; merge #32 to #44, then #45, when you are happy with them. Next on PLAN: the 3D view on a
sharper screen in Chromium 153, then second sources for Ponder (the RFQ packet still waits for a spec-only line).

## 2026-11-11 (the gallery's first two steps: sprue publish and the build-report form)
**Shipped:** nothing said which of a product's files a stranger needs to build it, or kept a name, a phone number or a
key out of them. Now `sprue publish <slug>` prints what a gallery entry would hold and sends nothing: the design's
sources by size and sha256 (request, design, design.md, bom, figure.mjs, rules.ts, the code in `cad/`, the licence),
what it leaves out and why (run output, prices and offers, the answer key, hidden files, links), and an `entry.json`
whose claims are fixed words held to the files as they are now, never a record's own text. It refuses, by file and
line with the text masked, an email address, a phone number (as the US, Italy, France, Germany, Switzerland, Austria
and the UK write them), a home folder's path, a key, token or password, hand-written firmware, a link, and a module
the code imports that the bundle would not send; `--out` writes the bundle to an empty folder outside any git tree.
The build-report issue form (`.github/ISSUE_TEMPLATE/build-report.yml`) asks someone who built either example whether
it works, what they fixed on which part, the cost, the hours, how the quote compared, and for photos with people and
labels cropped out; both examples' Build tab, the worked example and the README link to it with the product filled in.
Three reviews found 35, 17 and 14 real problems, and two checks of the fixes 17 and 30 more, all fixed with tests; the
worst: a phone number or an address right after a `\n` escape in a JSON string, or spaced with no-break spaces, got
through; a password in a Markdown table or under `WIFI_PASS` got through, while a filter's "low-pass" note, a results
table's "pass" and the viewer's own pass/fail map were refused; any number followed by "in" stopped counting as a
phone number; the score said passes after `sprue quote` alone changed the quote; and on a fresh clone (no `pcb/`) an
import from outside the product went unseen.
**PR:** #44, stacked on #43
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms (rerun on the final code). Ponder not yet, unchanged. Both
examples publish clean.
**Needs Tobias:** nothing; merge #32 to #43, then #44, when you are happy with them. A gallery repo, `/gallery`, ratings
and Supabase wait for an outside author who wants to publish, and decisions 3 to 6 of `research/gallery.md` section 4
are yours then. Next on PLAN: KiCad in CI (the RFQ packet still waits for a product with a spec-only line).

## 2026-11-10 (the page, the explorer and the site show the made parts' order sheets)
**Shipped:** `fab/order/` was only a folder on disk: the product page and the site said nothing of it. Now explorer.json
carries `handoff`, what `sprue handoff` would write now, cell for cell as README.md has it (each part, who makes it, how
many with orders A and B, the file to upload, Sprue's price, the carts that share a shop, each cart in euros landed in
Italy with the rate and what the figures hold), or why it would write nothing. Source shows it under "Made parts, to
order by hand"; the product page adds whether `fab/order/` is there and current or out of date and why (never in
explorer.json, as git ignores `fab/`), and every command that writes or removes the folder writes the page again. The
site's stage 3 card names the order sheets, and gate 3 names each part's shop and price and each cart's euros: for the
keypad, the Craftcloud cart is €10.74 to €24.30 from a partner in the EU and €15.74 to €36.50 from outside it. Ponder's
says why none is written (its whole product fails its check). A review found 24 real problems, a recheck 13 and a third
pass 2, all fixed with tests; the worst: a `bom.json` line with a non-text file crashed `sprue view`; with no
`checks.json` the page said the parts were ready while `sprue handoff` refused; `sprue handoff` and `sprue status` left
the page saying the folder was there after they removed it; and the site's published page, built where there is no
`fab/`, said no sheet could be written while the worked example listed the parts (the site's build now keeps
explorer.json's hand-off, and only it does). A folder is now out of date whenever `sprue handoff` would refuse, so the
page and `sprue status` agree.
**PR:** #43, stacked on #42
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms (rerun on the final code). Ponder not yet, unchanged.
**Needs Tobias:** nothing; merge #32 to #42, then #43, when you are happy with them. Next on PLAN: "Quotes for Italy",
the quote itself in euros; the RFQ packet still waits for a product with a spec-only line.

## 2026-11-09 (the made parts in euros, landed in Italy)
**Shipped:** `fab/order/` priced each made part only in US dollars for `request.json`'s region, so a person in Italy had
to convert it and guess what a parcel adds on the way in. Now each `ORDER.md` has "In Italy, in euros" and the README a
row a cart: Sprue's figure at the ECB's reference rate (`pipeline/fx.json`, dated and read by hand), then a low and a
high figure from a partner in the EU and from outside it, with Italy's 22% VAT, the EU's €3 duty (since 1 July 2026) and
€2 handling fee (since 1 November 2026) for 1 to n items (an item is one line of the customs declaration, which the
seller decides), the €2 with or without VAT by who charges it, what rides in the parcel counted toward €150, JLC3DP's
40% US tax taken off, and the quote's shipping or "before shipping". Over €150 from outside the EU, or for a shop with
no rule, it gives no landed figure and says why; no figure holds the courier's own fee, which it quotes for JLC from
JLCPCB's FAQ. An import-charges block cites the page for each charge, Italy's own €2 (put off to 1 January 2027, which
the 2027 budget bill would repeal) included, each said as of the day Sprue read it, and nothing reads today's date, so
the text does not go false as days pass. The keypad's two prints at Craftcloud: €10.74 to €24.30 from a partner in the
EU, €15.74 to €36.50 from outside it. A review found 40 real problems, a recheck 19 only partly fixed and 12 new, and
four more checks 8, 5, 4 and 1 more (mostly cents and sentences that went false in edge cases), all fixed with tests;
the worst: the JLC3DP text said DDP spares you the courier's fee, though JLC's own pages say DDP charges it at checkout;
a real JLC3DP shipping figure was dropped and called a placeholder; bought parts riding in the parcel were left out of
the €150 and the item count; the €2 fee's VAT was tied to the wrong case; and a part's euros and its cart's did not add
up to the cent. The RFQ packet, PLAN's next hand-off item, waits: no keypad or Ponder line is spec-only without an
offer.
**PR:** #42, stacked on #41
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught with 0 false alarms (rerun on the final code). Ponder not yet, unchanged.
**Needs Tobias:** nothing; merge #32 to #41, then #42, when you are happy with them. Next: the page, explorer and site
showing `fab/order/`, and the quote itself in euros for Italy.

## 2026-11-08 (every gate holds the part files to what sprue cad wrote)
**Shipped:** yesterday only `sprue handoff` checked that a part's STL and STEP were the bytes `sprue cad` wrote. Now
`inspect`, `accept`, `package`, `status` and the score check it too, from the sha256s in `fab/build.json`, however the
BOM writes the path (absolute, `./fab/`, a folder linked to `fab/`). So the base's STL copied over the lid's, a mesh
repaired in a slicer or a STEP edited in a CAD program is refused everywhere until `sprue cad` runs again, and a path
whose case differs from the file `sprue cad` writes is named. The keypad's seeded faults gain an 11th that makes that
swap after `sprue cad`: a fault can now copy a file and be made after a given step, and an edit a later step writes over
reads as not put in, not as missed. An unpriced made part (in `quote`, `status`, `accept` and `pick`) and `sprue
package` now point to `sprue handoff`, or say what to fix before it can take the part. Two reviews, each finding
rechecked by another reader, found 34 real problems, all fixed with tests; the worst: `./fab/x`, an absolute path or a
folder linked to `fab/` skipped the new check, no test reached a product through a link (as the repo's own `products/`
is), and the price pointer named `sprue handoff` for parts it would refuse.
**PR:** #41, stacked on #40
**Metric:** keypad score PASS: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole product
passes, seeded faults 11 of 11 caught (the new swap included) with 0 false alarms. Ponder not yet, unchanged.
**Needs Tobias:** nothing; merge #32 to #40, then #41, when you are happy with them. Next: an RFQ packet for each
spec-only line (springs, bearings, magnets), PDF drawings for threads and tolerances, and DXF flat patterns for sheet
parts.

## 2026-11-07 (an order sheet for every made part)
**Shipped:** Sprue priced the printed parts and said why a CNC or sheet-metal part had no price, but left the person to
work out where and how to order any of them. Now `sprue handoff <slug>` writes `fab/order/`, as `pcb/order/` does for
boards: for each made part, the one file to upload and an `ORDER.md` that says how many to order (spares and the quote's
two orders included), what to pick in the shop's form, what the shop's viewer must show (size, also as it reads if taken
for inches or centimetres, volume, one body), what Sprue checked and what it didn't, Sprue's price or why it has none,
and the shops that take the part from Italy (Craftcloud, JLC3DP, Weerg, JLCCNC, Laserboost, Laserbend3D; Xometry Europe
for a person only, since its terms ban bots), each with its steps up to the cart, the page each fact comes from and the
EU import charges. A `README.md` lists the parts and which can share a cart. It refuses while a check fails, a part file
isn't current or isn't the bytes `sprue cad` wrote (`fab/build.json` now records each export's sha256), the whole
product fails or the quote is of earlier files, and `status`, `score`, `package` and `all` drop a folder the parts have
moved past. Nothing uploads, quotes or orders, and fetch refuses every shop's host, Protolabs and Hubs too. A review in
six parts, each finding rechecked, found 33 real problems, all fixed with tests, the worst: text in `bom.json` could add
a fake "Shops" section with a link to another site, a STEP swapped for any other file (a hard link included) was handed
off as Sprue's export, an order could be for half a part, and 11 shop facts were wrong, incomplete or out of date
(JLCCNC can charge before its check unless you pick Review Before Payment, Craftcloud's price includes VAT, Weerg prints
PA11, Laserbend3D lists aluminium). 16 planted mutants: 15 caught, and the 16th showed a clause that did nothing, now
removed.
**PR:** #40, stacked on #39
**Metric:** keypad score PASS, unchanged: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole
product passes, seeded faults 10 of 10 caught with 0 false alarms. Its two case parts hand off at Craftcloud, $6.00 each
(an estimate). Ponder not yet, unchanged: its whole product fails, so its hand-off is refused.
**Needs Tobias:** nothing; merge #32 to #39, then #40, when you are happy with them. Next: an RFQ packet for each
spec-only line (springs, bearings, magnets), PDF drawings for threads and tolerances, and DXF flat patterns for sheet
parts.

## 2026-11-06 (Sprue says what it can't check, up front)
**Shipped:** a product with mains power inside it, a battery, soft goods or a metal part made for it could pass every
Sprue gate and look complete, though no rule here reads any of them. Now Sprue reads the request, the design and the
parts list for them and says each it finds as a ⚑ "out of Sprue's reach" line, with where it found it and what to do
instead: keep mains outside with a bought, certified plug-in supply (as Ponder does), use a bought, certified battery
pack and put a coin cell behind a lid that takes a tool, have a pattern maker make soft parts, buy a metal part or print
it in plastic. It is said from the first command (`sprue new`), with the checks, when the design is proposed and
accepted, in `sprue status` and on the page's "Before you accept". It is a flag, never a check, so it stops nothing:
you decide knowing. A part printed in a metal is no longer priced at a plastic printer's rate. `SKILL.md` lists the four
up front and tells Claude to say any the words miss, since a word reader can miss one. Both examples flag nothing.
Four checks found 24, 21, 16 and 32 real problems, all fixed with tests: false flags ("a stand for my kettle", "a
CNC-cut plywood box", "a wall rack for my drill batteries"), misses ("a lamp with a built-in 230 V supply", "two
CR2032s", "an air fryer", a 230 V heater line in the BOM) and wrong coin-cell advice. The last check ran nearly 700
realistic briefs and parts lines through it and also caught 6 slips from the round before. 181 planted mutants were
each caught by a test, 23 of them only after a test was added for it.
**PR:** #39, stacked on #38
**Metric:** keypad score PASS, unchanged: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the
whole product passes, seeded faults 10 of 10 caught with 0 false alarms. Neither example has anything out of Sprue's
reach. Ponder not yet, unchanged: its whole product fails clearance and function, and its cost is 16.1% over its
reference.
**Needs Tobias:** nothing; merge #32, #33, #34, #35, #36, #37, #38, then #39, when you are happy with them. Next is
the sourcing hand-off for every made part (an `ORDER.md` per printed, CNC and sheet line, and an RFQ packet per
spec-only line).

## 2026-11-05 (the keypad figure draws the board's real silkscreen)
**Shipped:** the keypad's drawing used to print a made-up "silkscreen title block" beside the Pico and a made-up outline
round each key, neither of which is on the board that gets ordered. Now the figure asks for the board itself: the same
`cad/pcb.mjs` that writes the Gerbers gives it the silkscreen exactly as the fab prints it (the board's name by the top
edge, `K1 GP10` and so on under each switch, the switch and Pico outlines, the Pico's pin 1 and `USB >`) and the Pico's
40 pads where the board has them. The ink is drawn in the board's own millimetres, so it is as thick as the real print
at any zoom. The figure reads the board from `pcb/board.json` when that is current, and otherwise builds it (about 7 s)
and says so; broken board code stops the figure with the file and line. A first review found 7 real problems (a stale
board.json could be trusted, errors lost their place in the board code, the ink didn't scale with zoom, the Pico's pads
were still made up, two test gaps, a docs gap) and a check of the fixes found 3 more (a test that wouldn't notice
made-up marks coming back, no file named for a broken module the board code imports, ink width only roughly right in
some directions), all fixed with tests. 36 planted mutants were each
caught by a test, 2 of them (a fingerprint check, a made-up pad) only after the tests were tightened.
**PR:** #38, stacked on #37
**Metric:** keypad score PASS, unchanged: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole
product passes, seeded faults 10 of 10 caught with 0 false alarms; the board VERIFIED again. Ponder not yet, unchanged:
its whole product fails clearance and function, and its cost is 16.1% over its reference.
**Needs Tobias:** nothing; merge #32, #33, #34, #35, #36, #37, then #38, when you are happy with them. Next is the top
of the test-suite list: say what Sprue can't check (mains power, lithium cells, soft goods, made metal parts) up front.

## 2026-11-04 (the 3D view, step 7f: per-call lifts; the 3D view is done)
**Shipped:** the last step of the 3D view. Ponder's nuts, heat-set inserts and screws used to sit still in 3D: the
drawing puts one nut in at the base and one at the head, and screws in at the head's step and at the base's, but the
3D model couldn't tell which part was which, so it put them all in at the first of those steps and left them in place
when the product came apart. Now each drawing call can say where its part is (a point inside it), and the model hands
each part the step and the way apart of the call whose point is in it. On Ponder every one of the 22 is matched: the
base's nut goes in with the discs at step 10 and the base's screws at step 15, and both drop away with the base; the
head's nut goes in with the arm at step 4 and its screws close the head at step 14, coming off along the head's tilt.
No line is left off the drawing's steps any more. A review found 5 real problems (the format docs showed the new field
as always there and as a single point, a bad count was also reported as a problem with the points, and three gaps in
the tests), all fixed with tests, and a check of the fixes found 2 more (a call with a bad count still kept its points,
and the docs asked for points on the second half of a split part too), also fixed. 45 planted mutants were each caught
by a test, 2 of them only after tests were added for them. With this the 3D view in Fig 1 that Tobias asked for on 2026-10-20 is done, all seven steps.
**PR:** #37, stacked on #36
**Metric:** keypad score PASS, unchanged: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole
product passes, seeded faults 10 of 10 caught with 0 false alarms. Ponder not yet, unchanged: its whole product fails
clearance and function, and its cost is $5,371.43 (+16.1%).
**Needs Tobias:** nothing; merge #32, #33, #34, #35, #36, then #37, when you are happy with them. Next is the top of the
test-suite list: the keypad figure draws the board's real silkscreen in place of its made-up title block.

## 2026-11-03 (the 3D view, step 7e: the probes drawn)
**Shipped:** the 3D view now draws the whole-product check's function probes. A Probes button (R) draws each one where
the check casts it, with the product put together as built: the speaker's and mic ports' openings and the way their
sound goes out, the camera's image and its field out to the page it must see, each light's cone, and the box round the
Pi's radio that metal must keep clear of. Each is green where it passes and red where it falls short (grey where the
design accepts the shortfall or the check doesn't say), and the lines a part hides are drawn faint through it. The
panel lists every probe with what it found in plain words and the parts in its way; Show draws one alone and lights
its parts, and a part's panel names the probes it is the source of or stands in the way of. On Ponder 8 of the 9 pass
and the radio's keep-out is red, naming the two screws and two inserts 8.9 to 11.5 mm from the antenna; the keypad's 2
pass. A review found 6 real problems (a passing keep-out named an arbitrary metal part as its nearest, because the
check measured only the parts within its need; the view could cut off lines that reach past the product; Show left
the other probes lit; the legend read "passes fails" to a screen reader; a share just under its need read as equal to
it), all fixed with tests, as were 3 more a second review found (among them a sound just under the share it
aims for read as meeting it). Of 79 planted mutants, 78 were caught by a test, 6 of them only after tests were added
for them; the 79th was in a count nothing used, now removed.
**PR:** #36, stacked on #35
**Metric:** keypad score PASS, unchanged: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole
product passes, seeded faults 10 of 10 caught with 0 false alarms. Ponder not yet, unchanged: its whole product fails
clearance and function, and its cost is $5,371.43 (+16.1%).
**Needs Tobias:** nothing; merge #32, #33, #34, #35, then #36, when you are happy with them. Next is step 7f: per-call
lifts, so the lines the drawing places at two steps (Ponder's nut and the screws and inserts beside it) follow its
steps and its apart view in 3D too.

## 2026-11-02 (the 3D view, step 7d: the data for drawing the probes)
**Shipped:** the data the 3D view needs to draw the whole-product check's function probes, which the view will draw
in the next slice. Each probe's row in `system.json` now says where it is in the product: the speaker's and each mic
port's opening and the way it faces, the camera's place, the way it looks and its field, with the box of the page it
must see, each light's cone, and the box round the Pi's radio that metal must keep clear of. It also says whether the
probe does its job (with any reason the design gives to live with it set aside), the parts in its way even when it
passes, and why the design has it. The 3D view's data reads them, checks each place makes sense, and ties each
problem to its own probe. On Ponder, 8 of the 9 probes pass and the radio's keep-out fails on the two screws and
inserts 8.9 to 11.5 mm from the antenna; the keypad's 2 pass. A review found 11 real problems (a threshold a design
computes with numpy stopped the whole check from writing `system.json`, a camera whose target has no upper surface
wrote a row missing what the docs promise, a probe whose id and a colon start another's took its problems, no test had
a keep-out or a camera with no target that passes), all fixed with tests, and 51 planted mutants were each caught
by a test, 2 of them only after tests were added for them.
**PR:** #35, stacked on #34
**Metric:** keypad score PASS, unchanged: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole
product passes, seeded faults 10 of 10 caught with 0 false alarms. Ponder not yet, unchanged: its whole product fails
clearance and function, and its cost is $5,371.43 (+16.1%).
**Needs Tobias:** nothing; merge #32, #33, #34, then #35, when you are happy with them. Next is step 7e: the 9 probes
drawn from this data, each lit by whether it passes.

## 2026-11-01 (the 3D view, step 7c: the pose switch)
**Shipped:** the 3D view can now stand the product each way the stability gate weighs it. A Pose list sits beside
the bar; on Ponder it has the product as built and its four poses of the arm pulled straight out. Picking one shows
the gooseneck straight and level out of the base and the head on its end, as the gate weighs it, with that pose's
centre of mass and its own risk marked, so the 4 risks of the arm pulled out, which no pose showed before, are marked
at last. A line under the bar says no gate checks how the parts fit in that pose. A pinned part's panel says what the
pose does to it, and the gooseneck's size there is the straight arm's. The readout, the Mass line and what a screen
reader hears follow the pose. Take apart, a step or Escape go back as built, a risk's Show goes to its pose, and
`#pose=<name>` opens the 3D view in one. A review found 15 real problems (a pose the gate couldn't weigh was said to be
marked, the pose the page's link chose was still said after the 3D view failed to load, a pinned gooseneck's panel
described its design path while the view drew it straight, marks no pose shows went uncounted), all fixed with tests,
and 52 of 53 planted mutants were caught by a test, 5 of them only after tests were added for them; the 53rd changes
nothing the view can do.
**PR:** #34, stacked on #33
**Metric:** keypad score PASS, unchanged: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole
product passes, seeded faults 10 of 10 caught with 0 false alarms. Ponder not yet, unchanged: its whole product fails
clearance and function, and its cost is $5,371.43 (+16.1%).
**Needs Tobias:** nothing; merge #32, then #33, then #34, when you are happy with them. Next is step 7d: the 9 probes
drawn (the speaker's cone, the mic ports, the camera's view of the page, the lights, the radio's keep-out).

## 2026-10-31 (the 3D view, step 7b: what each pose draws)
**Shipped:** the data a pose switch in the 3D view needs, which the view's switch will use in the next slice. A
stability pose can now say what the 3D model draws for it: parts bent along paths of its own, in place of the
frame's, and where the parts it takes out go. `system.json` lists each pose with that, and the 3D model holds one
scene per pose after the frame's, which stays the one a viewer opens. Ponder's four poses of the arm pulled straight
out draw what the stability gate weighs, so the picture and the check can't disagree: the gooseneck straight and
level out of the base coupling, 381 mm, and the head upright with its back on the arm's end, its middle where the
gate puts its mass, and its front facing on along the arm. (That is the gate's own simplification, from rules.ts: a
real gooseneck pulled straight would still enter the head from its top.) The whole-product check refuses a pose
that draws a part the frame doesn't, draws one twice or on another line, moves parts it doesn't drop, or moves them
by something that isn't a position and turn. A review found 7 real problems (the bundled three.js loader renames the
scenes and parts the new test compared, so CI would have gone red; the test couldn't tell a head turned the wrong
way round; one bad pose emptied every pose's data), all fixed with tests, and 25 planted mutants of the new code
were each caught by a test.
**PR:** #33, stacked on #32
**Metric:** keypad score PASS, unchanged: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole
product passes, seeded faults 10 of 10 caught with 0 false alarms. Ponder not yet, unchanged: its whole product fails
clearance and function, and its cost is $5,371.43 (+16.1%).
**Needs Tobias:** nothing; merge #32, then #33, when you are happy with them. Next is the switch itself in the 3D
view: pick a pose and see the arm and head where it puts them, with that pose's problems marked.

## 2026-10-30 (the 3D view, step 7a: Ponder's gooseneck)
**Shipped:** Ponder's head no longer floats over its base in 3D. The gooseneck is in the model: a tube 381 mm long and
12.7 mm across (an estimate; Grand Brass publishes no diameter), along the route the design pose bends it to, the
same route the drawing draws. It is a new kind of part, a `Drawn`: it counts as its BOM line in the frame, but no gate
checks it as a shape, because it bends to each pose and the stability gate weighs it as a point mass in each. The 3D
view draws its edges dotted (solid for CAD, dashed for envelopes), its readout says "path", its panel says no gate
checks it as a shape and why, its file is `cad/_system.py`, and the legend names it. Its mass is the one the stability
gate weighs (320 g, an estimate), read from the design pose's point mass, so there is one number to correct once a
gooseneck is weighed. The whole-product check refuses a drawn part with another part's id or another drawn part's, of
no BOM line, or whose line it also lists as not in the frame. A review found 6 real problems (the mass given in two
places, wording that said only the figure reads the diameter, two drawn parts with one id slipping through, the site's
recorded check left stale) and a check of the fixes 6 more (two point masses of one id weighed as one, a point mass
with no number emptying the whole 3D model, a note saying no pose weighs a part that a later pose does), all fixed
with tests, and 28 planted mutants were each caught by a test. The design
param that sizes the gooseneck now says the 3D model reads it too, so Ponder's build plan was rewritten (only its
record line changed).
**PR:** #32, to main
**Metric:** keypad score PASS, unchanged: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole
product passes, seeded faults 10 of 10 caught with 0 false alarms. Ponder still not yet: its whole product fails
clearance and function, as before; its placed gate now counts the gooseneck (62 parts and the arm, from 32 of 37 BOM
lines), and its cost is unchanged ($5,371.43, +16.1%).
**Needs Tobias:** nothing; merge #32 when you are happy with it. Next is the pose switch: the gooseneck along each
stability pose, with the head where that pose puts it.

## 2026-10-29 (the 3D view, step 6)
**Shipped:** The 3D view is on the page. Fig 1 now has a Drawing and a 3D tab, both in `sprue view`'s page and on the
site. The 3D view is made the first time its tab opens, in the drawing's card and as tall as the drawing, so the page
doesn't jump; its buttons, legend and part panel sit under the card, and it starts in the drawing's pose (step, apart,
part). Each view has its own readout in the card's corner. The drawing's keys (E, Home, End, the arrows) do nothing
while it is hidden. The tab chosen last is kept for next time, and `#3d` or a part (`#part=sw5`) opens 3D. The page
still opens from disk: three.js is inside it as text, under its MIT licence once, and the model in base64; the site
loads both only when the tab opens. A model of an earlier design says so in a line over the buttons. On the site the
keypad's check reads as current: it takes that from the recorded `sprue inspect` run, as the Inspect section does,
because Vercel has no board zip to compare. A Playwright test opens the page from `file://` in Chromium (both
examples, a phone, a short window, forced colours, no WebGL, a three.js that won't load); CI has no browser, so it
skips there. On a phone a one-finger drag still turns the model; the model is under half the screen tall, so the page
scrolls above and below it, and I left the two-finger turn for later. A review found 19 real problems (the card changing
height between tabs in one column, a missing zip read as a changed file, colours given with `color-mix()` that three.js
couldn't read, the site's tabs doing nothing until the files loaded), all fixed with tests, and 42 planted mutants were
each caught by a test.
**PR:** #31, to main
**Metric:** keypad score PASS, unchanged: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole
product passes, seeded faults 10 of 10 caught with 0 false alarms. Ponder still not yet: its whole product fails
clearance and function.
**Needs Tobias:** nothing for this step; merge #31 when you are happy with it. Next is Ponder's arm in 3D, drawn along
each pose.

## 2026-10-28 to 29 (the 3D view, step 5b)
**Shipped:** The second half of the 3D view's fifth step, after Tobias chose "Keep the 3D view" on 2026-10-28 and
merged #22 to #29. The view now takes the product apart (E, or Take apart): each part eases out along its move in the
drawing's apart pose, staggered by assembly step, and the camera follows. `[` and `]` (or the stepper) walk the
assembly steps: earlier parts in place, the step's lit, later ones gone and never picked. The drawing and the 3D view
keep one pose: either one's step, apart pose, part or line and hover shows in the other, and a view mounted later asks
the other where it is and starts there. The hash starts both in one pose (`#apart&step=3&part=sw5`). Problems (P)
marks each problem and accepted risk where the check found it, while its parts are in place, faint behind a part, and
each problem's Show frames its marks. X-ray (X) turns the case to glass that a click goes through. Mass (M) marks the
whole product's centre of mass with a plumb line to the desk, only while it is put together. A lit part's edges show
where other parts hide them. `modelView` reads the assembly from `figure.json`; three Ponder lines (`nut`, `ins3`,
`scr3`) have parts the model can't match to the drawing's, so they come in at their first step and don't move apart,
and the legend says so. A review found 45 real problems (the views falling out of step on Show at a step, on the hash
and on a late mount; ghosts left behind by moving parts; marks cut in half by the face they sit on; keyboard and
screen-reader gaps), all fixed, each with a test, and each fix undone makes a test fail.
**PR:** #30, to main
**Metric:** keypad score PASS, unchanged: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole
product passes, seeded faults 10 of 10 caught with 0 false alarms. Ponder still not yet: its whole product fails
clearance and function.
**Needs Tobias:** nothing for this step. Next is step 6, the Drawing and 3D tabs in Fig 1 on the site.

## 2026-10-26 (daily run, a pause proposed)
**Shipped:** Nothing built. CLAUDE.md says that in the Build tier, when the metric hasn't moved in 5 runs, a run
stops building and proposes a pause. The keypad's score first passed on 2026-10-21 (the case fix, #22). The six runs
since (the Inspect stage, the site in four stages, and four steps of the 3D view) left it where it was, as they had
to: it already passes. Seven PRs, #22 to #28, are stacked and wait to be merged in that order, and none has been
merged since 2026-10-21, so each new run adds one more to review and to merge in line. This run proposes pausing the
daily runs until the stack is merged, and asks Tobias in the thread which way to go: pause until he merges, keep
building the 3D view (step 5b next), or move to rung 2 and make Ponder pass Inspect (its 6 clearance problems and the
4 steel parts in the radio's keep-out). Until he answers, each daily run checks the open PRs and the score, and builds
nothing.
**PR:** this entry only, on top of #28
**Metric:** keypad score PASS, unchanged: coverage 100%, 0 failed of 17 checks, $83.34 (+23.5%), files 3/3, the whole
product passes, seeded faults 10 of 10 caught with 0 false alarms. Ponder still refused at Inspect.
**Needs Tobias:** pick on the card in the thread (pause until the stack is merged, keep building the 3D view, or move
to Ponder), and merge #22 to #28 in order.

## 2026-10-25 (daily run, the 3D view)
**Shipped:** The fifth step of the 3D view, its first half: the view itself, read-only, in `viewer/model.js`. It
draws `previews/system.glb` from the whole-product check, and you can turn it, zoom it (the wheel zooms once the view
has focus, so scrolling past it still scrolls the page), press Fit or F, and use the arrow and +/- keys. Hovering a
part lights it; clicking it, or picking it in the Part list, pins it. The part's panel opens with the whole-product
problems and accepted risks that name it, then what it is (its line, how it is made, CAD or envelope, size, mass),
what it meets as the gates found it, and the files of its line that are in the folder now, each a link. With nothing
pinned, the panel says first whether the check passes ("It fails 2 of its 7 gates, with 10 problems on N parts" for
Ponder), each failing gate with its parts as buttons, the parts any accepted risk is on, then the problems of no one
part (Ponder's six stability risks). Every panel also says what the check couldn't: a gate that couldn't run,
problems past the 200 it lists, a self-test that missed a fault, a check run on an earlier design (judged as the score
judges it). A legend counts the parts drawn from CAD and the envelopes and names the lines that aren't in the model.
Rounded parts keep an outline drawn from the camera. A product a thousand times bigger or smaller is framed, lit,
panned and zoomed exactly as the keypad is. Without WebGL 2, or with a model that can't be read, the view says so and
the list and panel still work. It draws nothing while idle. `pipeline/model.ts` reads what the panel says from the
folder. The view isn't on the page yet; that is step 6.
Three reviews found 42, then 24, then 3 more real problems, all fixed with tests. The worst: zoomed in, the near
plane cut the model away; a pinch pinned a part; each part's box was pulled to its origin by its outline, so where the
view said a part was wasn't where it was; a small product's pans weren't drawn; the panel with nothing pinned said
nothing of a product that fails, and then said "passes" of a check run on an earlier design; Fit from behind swung over
the top and turned the picture over in one frame. Breaking the view on purpose 64 ways, the tests catch all 64.
327 pipeline and site tests pass, the 7 in Chromium among them.
**PR:** https://github.com/B0tes/sprue/pull/28 (on top of #27)
**Metric:** keypad score PASS; seeded faults 10 of 10 caught, 0 false alarms (measured again, since `pipeline/model.ts`
is new gate code); Ponder still refused at Inspect (6 clearance problems, 4 in the radio's keep-out).
**Needs Tobias:** merge #22 to #27, then this PR, in that order. The accepted-risk default is still his to confirm.

## 2026-10-24 (daily run, three.js vendored)
**Shipped:** The fourth step of the 3D view: three.js, the library the view will draw with, is now in the skill at
`viewer/vendor/three/`, six of its modules (827 KB minified) with its MIT licence. A new script,
`scripts/vendor-three.mjs`, makes that folder from npm's own package of three.js 0.186.1. It refuses the package
unless its hash is the one npm publishes, and it minifies with a terser version the repo pins, so running it again
gives the same bytes. CI now does that on every pull request and on main, and fails if one byte differs, so nobody has
to read minified code to trust it. A test loads both examples' 3D models with the vendored loader and checks that each
part is where `system.json` says. A reviewer also rendered both models in Chromium from a `file://` page with these
files, the way the view will load them, with no errors. A review from four angles found 6 real problems, all small and
all fixed, four of them with tests. The worst: run through a symlinked folder, the script did nothing and its check
passed, and the model test missed a part moved by its node. A second look at the fixes found 4 more small ones, fixed
too. Nothing on the page changes yet. 311 pipeline and site tests pass.
**PR:** https://github.com/B0tes/sprue/pull/27 (on top of #26)
**Metric:** keypad score PASS; seeded faults 10 of 10 caught, 0 false alarms (no gate code changed); Ponder still
refused at Inspect (6 clearance problems, 4 in the radio's keep-out).
**Needs Tobias:** merge #22, #23, #24, #25, #26, then this PR, in that order. The accepted-risk default is still his
to confirm.

## 2026-10-23 (daily run, the 3D model)
**Shipped:** The third step of the 3D view: the whole-product check now writes `previews/system.glb`, the product as a
3D model any glTF viewer opens the right size and way up. It is committed for both examples, so the view will have it
without running `sprue cad`. Each part is a node named by its id. The board is meshed coarser and wears a picture of
its two faces drawn from the Gerber zip the fab gets: mask, copper, pads, silkscreen and drills. The model carries the
digest of the inputs `system.json` records, so a model from an earlier run can be told apart. It was rendered in
Chromium with three.js to check it, and the Khronos glTF validator finds no errors in either. Three review rounds
found 13 real problems, all fixed with tests. The worst: the parts were meshed to a share of each edge's length, not
0.1 mm, and a board mirrored about its middle was drawn unmirrored with its picture. Nothing on the page changes yet.
**PR:** https://github.com/B0tes/sprue/pull/26 (on top of #25)
**Metric:** keypad score PASS; seeded faults 10 of 10 caught, 0 false alarms; Ponder still refused at Inspect (6
clearance problems, 4 in the radio's keep-out). Keypad model 330 KB, Ponder's 913 KB.
**Needs Tobias:** merge #22, #23, #24, #25, then this PR, in that order. The accepted-risk default is still his to
confirm.

## 2026-10-22 (daily run, the 3D view's data)
**Shipped:** The first two steps of the 3D view, both of them data the view will draw from. Nothing on the page
changes yet. `system.json` now lists every part in the frame with its BOM line, model, material, mass and box. It
says which parts meet each fit, contact, gap and inside, and it gives each problem and each flag the parts it is of
and a point where it is. The problem texts are unchanged, so the score and the seeded faults read them as before.
`figure.json` keeps each part's lift in mm, as `formats.md` already said it did. Each of Ponder's 10 problems now has
a place: for example, each steel screw in the Pi radio's keep-out is marked at its point nearest the antenna.
Everything else both checks found is the same as before. A review from three angles found 8 real problems, and 7 are
fixed. The worst two: a mark for an overlap could sit in empty air when the middle of what two parts share was in a
hole, and a density written as text stopped the check before `system.json` was written. The eighth is noted in the
docs: a stability problem can name a part that only one of Ponder's poses has, which the 3D view will draw later.
298 pipeline and site tests pass.
**PR:** https://github.com/B0tes/sprue/pull/25 (on top of #24)
**Metric:** keypad score PASS; seeded faults 10 of 10 caught, 0 false alarms; Ponder still refused at Inspect (6
clearance problems, 4 in the radio's keep-out).
**Needs Tobias:** merge #22, #23, #24, then this PR, in that order. The accepted-risk default is still his to confirm.

## 2026-10-22 (the site in four stages)
**Shipped:** The website's worked example now runs in four stages, with Inspect between Design and Source, and the
"Accept the build" sample output is back. That output went missing on 2026-10-21 because the page ran the gates while
Vercel built it, and Vercel has no CAD exports or board (they are git-ignored). Now `scripts/gate-outputs.mjs` runs
every gate here, on a copy of each example that has its exports, and records what each command printed in
`src/lib/gate-outputs.json`, with the sha256 of the files it ran on. The page shows a record only while those files
are unchanged, so it never shows an output of other files, and nothing is faked. The keypad's four gates are all
accepted. Ponder's Design is accepted and its Inspect refused, with its 10 problems shown, so its Source and Build tabs
say they were made ahead of their gates.
**PR:** https://github.com/B0tes/sprue/pull/24 (on top of #23)
**Metric:** unchanged; the site only shows the run.
**Needs Tobias:** merge #22, then #23, then this PR.

## 2026-10-21 (night, the Inspect stage)
**Shipped:** The Inspect stage, the second step of Tobias's "Start now". A run now has four stages, design, inspect,
source and build. Design's gate holds each part on its own; Inspect's holds the parts together: the assembly checks
(9 of the built-ins, and each `rules.ts` rule by its `scope`) and the whole-product check. `sprue inspect <slug>`
proposes it only when they all pass, and `accept` refuses a failing Inspect. A design may accept a known risk in
`_system.py`, with its reason, which the gate then shows as a flag; neither example does. A run from before Inspect
reads as at Inspect, and nothing it accepted is undone unless a fix there changes what that gate showed. A pick, a cost
note or an assembly step no longer makes the whole-product check stale. `sprue status` now asks each gate what its
`accept` would refuse, so its next step is never one that would only fail again. A review from five angles found 27
real problems, a walk through a whole run 3 more (the worst: a fix made at Inspect could leave an accepted quote and
package of the parts as they were) and a check of those fixes 5 more. Two more reviews, of `sprue status` and the build
gate, found 18 and then 16 (the worst: status sending the person to a command that refuses, over and over), and a
check of those fixes 14 more of the same kind. A last check found 10 more (the worst: a `_system.py` that stopped on an
error of its own left the whole-product check stale for good, and an order named List emptied the whole order's list in
the package), and fixing them turned up 3 crashes on hand-broken files (a `state.json` or `request.json` that is not an
object). All but one are fixed with tests: a note added to the firmware's `README.md` is still lost when `sprue verify`
writes it again, as that README says. 278 pipeline and site tests pass.
**PR:** https://github.com/B0tes/sprue/pull/23 (on top of #22)
**Metric:** keypad PASSES, unchanged: Inspect passes (7 of 7 whole-product gates, 9 assembly checks), coverage 100%,
0 failed of 17 checks (3 flagged), $83.34 (+23.5%), files 3/3, seeded faults 10 of 10 with 0 false alarms, board
VERIFIED. Ponder is refused at Inspect: 6 clearance problems, and 4 steel parts in the Pi radio's keep-out.
**Needs Tobias:** say whether a design may accept a known risk with its reason (the default here) or must fix every
whole-product problem; merge #22, then this PR. The go to order the keypad boards is still open.

## 2026-10-21 (evening, the keypad's case fix)
**Shipped:** The keypad's case fix, the first step of Tobias's "Start now" (case fix, then the Inspect stage). The
whole-product check had found two faults in the case: the USB cable's overmold ran 1.04 mm3 into the tray's wall, where
the top's USB opening was not cut, and the screw heads had 0.15 mm a side in their counterbores, under the 0.2 mm gap.
The tray now has the top's opening cut through its wall too (`cad/bottom.py`), and the counterbores are 6.4 mm (was
6.0). The two problems are gone from `reference/faults.json`'s `known` list. The tray prints 16.64 cm3 (was 16.68); the
total is unchanged.
**PR:** https://github.com/B0tes/sprue/pull/22
**Metric:** keypad PASSES: coverage 100%, 0 failed of 17 checks (3 flagged), $83.34 (+23.5%), files 3/3, the whole
product 7 of 7 gates (no overlap but its 19 fits, every other pair at least 0.2 mm apart, self-test 12 of 12), seeded
faults 10 of 10 with 0 false alarms, board VERIFIED. It is the first pass with the whole-product check and the seeded
faults in the score. It stays on rung 1 until the rest of the case's second pass is done. The overmold's 11 x 8 mm is
still an estimate.
**Needs Tobias:** nothing new; merge the PR. The go to order the keypad boards is still open.

## 2026-10-21
**Shipped:** A failure stops the run, the blind CO2 run's worst finding, and the pipeline tests in CI. Until now a
failed check printed a cross and Sprue carried on: `sprue all` exited 0, `accept` took the gate and `package` wrote an
order. Now `check` and `all` exit 1 on a failed check, and `accept` (even with `--force`) and `package` refuse one.
They also refuse a part file exported from an earlier design, a mesh that is not one closed body of the volume its
line prices, a made line with no file and an unproved board, and from the source gate on an order not priced whole: a
quote of an earlier BOM or catalog, a line with no price (saying why), a shop it buys from with no shipping figure,
and a build plan written from an earlier quote. A refused `package` takes the old `production/` away instead of
leaving it to be ordered from. `validate` now checks `catalog.json` field by field (the CO2 run's misspelt price gave
a $NaN total and exit 0), and `source` holds each offer to its line by part number, so an SCD-41 can no longer be
bought on the SCD-40 line without a word; `pick` refuses an offer the source stage drops, and the quote says when it
buys an alternate or can't keep a pin. CI now runs the pipeline tests, the Python and firmware ones included, on each
PR: 219 of 228 ran and passed on GitHub, and 9 were skipped there (KiCad's cross-check, as KiCad is not installed
there, now a PLAN item, and one test that needs Python 3.11). Two reviews found 45 and then 17 real problems in this
work (the worst: the quote priced from a stale `sourcing.json`, and a build plan of an earlier quote shipped in the
package), all fixed with tests; 228 of 228 pipeline and site tests pass here.
The silkscreen item waits: it is a board polish, and this one is about wrong answers and was named next.
**PR:** https://github.com/B0tes/sprue/pull/21
**Metric:** keypad NOT YET, unchanged: coverage 100%, 0 failed of 17 checks (3 flagged), $83.34 (+23.5%), files 3/3,
seeded faults 10 of 10 with 0 false alarms, board VERIFIED; the whole-product check still fails on the USB plug in
the tray wall (the keypad's case fix). Ponder: one order $5,371.43, unchanged; as two orders $5,521.71 (was
$5,522.17), because Jameco's 1k resistor is another part number than the BOM's, so it is now bought from Mouser.
Test-suite runs don't count toward the pause rule.
**Needs Tobias:** nothing new to decide; merge this PR. The go to order the keypad boards is still open.

## 2026-10-20 (afternoon, Tobias's questions)
**Shipped:** Research and a plan, no code. Tobias asked to separate Design from an overall inspection of the whole
build before Sourcing, to turn the product in 3D and click into each part during Design, for the US makers that build
from files or specs (covering every material and kind of part, with APIs or an agent), for Sprue's limits in numbers,
and for a public gallery of products built with Sprue. Four notes in `research/` (`inspect-and-3d-view.md`,
`us-makers.md` with the list as `us-makers-2026-10-20.csv`, `sprue-limits-2026-10-20.md`, `gallery.md`), each reviewed
against main at 908dce1 and the pages they cite, and six backlog items in the recommended order: the keypad's case
fix, the 3D view, the Inspect stage, an up-front "Sprue can't check this", a sourcing hand-off for every made part,
and the gallery's first two steps. A working 3D prototype of the keypad (every part as `sprue system` places it; click
a part for its line, material, fits, checks and files) was built outside the repo; the 3D view item rebuilds it in
small PRs. The makers list has 269 companies: 15 with a public API, 13 partner-only and 239 with none found;
Xometry's and Protolabs' terms ban bots, so an agent would only fill quote forms where the terms allow it.
**Metric:** keypad NOT YET, unchanged (no code changed).
**Needs Tobias:** the build order (3D view first is the recommendation), what a failing Inspect does, and a go when
the keypad boards may be ordered and the case printed.

## 2026-10-20
**Shipped:** Figures drawn the right way round, the top test-suite item from the blind run. The drawing kit Sprue
copied from Anatomy projects left-handed, so a figure drawn in its CAD's frame came out as the CAD's mirror image: the
keypad's USB cable, at +x in the CAD and the STLs, left its figure on the left, and every exploded part moved the
wrong way across the screen. The kit is now right-handed, the one change Sprue makes to it (`skills/sprue/NOTICE`).
The camera sits where it did, the light stays on the screen's upper left and face text still reads the right way
round. The keypad's figure is now its old one mirrored, exactly, with the cable on the right. A correction to
yesterday: Ponder was never mirrored, because its `figure.mjs` swapped x and y to work round the kit; that swap is
gone, it draws at azimuth 52 and its picture is the same. The site's emblem is art, not a CAD, so it keeps Anatomy's
projection (`leftHanded: true`) and comes out byte for byte the same; a product's camera that asks for it is refused.
New tests pin the camera's hand, the light, face text, dial ticks and the shipped figure's cable side (9 of the 16
fail on Anatomy's kit), and 201 of 201 pipeline tests pass. A review from five angles found 10 small problems, all
fixed with tests; the worst was in the kit's `lathe` `hole`, whose bore was open for only half the ways a part can
point (which half flipped with the hand); it is open either way now.
**PR:** https://github.com/B0tes/sprue/pull/18 (stacked on #17)
**Metric:** keypad NOT YET, unchanged: coverage 100%, 0 failed of 17 checks (3 flagged), $83.34 (+23.5%), files 3/3,
seeded faults 10 of 10 with 0 false alarms, board VERIFIED. The one gap left is the whole-product check (the USB plug
in the tray wall). Test-suite runs don't count toward the pause rule.
**Needs Tobias:** nothing new to decide; merge #15, #16, #17, then this PR.

## 2026-10-19 (afternoon, at Tobias's "Start now")
**Shipped:** A blind run of a new product. Tobias linked pcbtracer.com and asked whether to run a whole new product
through Sprue to see where it breaks. PCB Tracer reverse engineers boards from photos, the other way round from Sprue
(`research/pcbtracer-vs-sprue.md`). Then a fresh agent, given only "A desk CO2 monitor with a small screen and a light
that goes green to red, powered by USB" and a clean install of the skill, ran all three stages: a Pico, an SCD-40
breakout, a 0.96 in OLED and a bicolour LED, hand-wired in a printed case, EUR 147.04 landed in Italy. Graded against
an answer key written by other agents from four real monitors: 6 of 13 traps pass, 5 in part, 2 fail (a third of the
screen hidden behind the front wall; two parts with stock unknown). None of the 13 was caught by a Sprue built-in
check; the agent wrote every engineering check itself. An audit confirmed 9 wrong answers Sprue gives without a
warning, the worst being that every figure is drawn as a mirror image of its CAD (the keypad's too), that a failed
check stops nothing, and that an old STL can ship after the design changed. They are now the top PLAN items.
Report: `evals/ideas/runs/2026-10-19-co2-monitor/README.md`.
**PR:** https://github.com/B0tes/sprue/pull/17 (stacked on #16)
**Metric:** keypad unchanged (NOT YET). This run measures the pipeline on a new idea and builds tests, so it doesn't
count toward the pause rule.
**Needs Tobias:** nothing new to decide; merge #15, #16, then this PR.

## 2026-10-19
**Shipped:** Say what is missing instead of crashing, the next test-suite item (stacked on #15). Seeded faults v0
found that taking the cable out of the BOM, or a board whose audit failed, crashed the whole-product check and the
figure. Now a product's `_system.py` reads the BOM through `bom_lines` and its mass estimates through `estimates`: a
missing line, a missing field, a mass with no estimate, or a missing board zip fails the check with one problem that
names it ("bom.json has no cable line, which cad/_system.py puts in the frame"), and `system.json` is still written.
The figure reads lines through the harness, so a missing line stops it with a sentence naming it, and a part drawn
with NaN or undefined in it is a problem instead of a figure drawn wrong. `sprue faults` reads a missing zip as a stage
that did not run, never as a catch. Keypad: none of the 10 seeded faults crashes a step now (4 did). A review from
three angles found 5 real problems, all fixed with tests (the worst: Ponder still stopped on a bare KeyError for a
part with no mass, and a missing zip could have counted as catching a board fault). 188 of 188 pipeline tests pass.
**PR:** https://github.com/B0tes/sprue/pull/16 (stacked on #15; preview: https://anatomy-2-git-claude-2026-10-19-missing-lines-b0tes-projects.vercel.app)
**Metric:** keypad NOT YET, unchanged: coverage 100%, 0 failed of 17 checks (3 flagged), $83.34 (+23.5%), files 3/3,
seeded faults 10 of 10 with 0 false alarms. The one gap left is the whole-product check (the USB plug in the tray
wall). Test-suite runs don't count toward the pause rule.
**Needs Tobias:** merge #15, then this PR.
**Tobias (10:26Z, decision card):** "Keep flags" for yesterday's question: JLC3DP's size table keeps flagging a
printed wall instead of failing it (PLAN.md Decisions).

## 2026-10-18 (afternoon, at Tobias's "Start the printed-wall check now")
**Shipped:** The printed-wall check, and the seeded faults in the pass. Two new engineer checks, `print-walls` and
`print-skins`, hold the case's walls, the walls round its screws and inserts, the plate, the skins and the tray floor
to the process each part is printed by. Under the print shop's least wall fails (Craftcloud: 1 mm for FDM, 0.8 mm
for MJF and SLS). Under JLC3DP's figure for the case's size, round a fastener at 1.5 mm or less, or on a case past
JLC3DP's 200 mm table is flagged for a person to ask the shop. The PLAN asked for JLC3DP's table as the limit, but
JLC3DP prints no PETG, its own FDM pages disagree, and no shop says whether the table holds for a horizontal skin,
so it flags instead. Then, as Tobias chose, a product that lists seeded faults passes only with every one caught
and no false alarm, measured on its files and Sprue's checks as they are now; the site, the viewer and the CLI say
so. Keypad: the thinned wall is now caught (10 of 10, 0 false alarms), nothing fails, and the standoffs, plate and
skins are flagged, as the case's second-pass item already says to ask the shop. A part's `spec.process` is now one of
a process's names and nothing else, and its material must name a material of that process; a metal or ceramic in a
plastic binder, or a part debound, sintered or fired after printing, fails. Reviews before the PR found 15 and then 18
real problems, and seven rounds after it 57 more, most in reading free-text process words, which is why
`spec.process` became a plain name; all are fixed, and each code fix has a test that fails when it is undone.
**PR:** https://github.com/B0tes/sprue/pull/15 (preview: https://anatomy-2-git-claude-2026-10-18-wall-check-b0tes-projects.vercel.app)
**Metric:** keypad NOT YET: coverage 100%, 0 failed of 17 checks (3 flagged), $83.34 (+23.5%), files 3/3, seeded
faults 10 of 10 with 0 false alarms (now in the pass). The one gap left is the whole-product check (the USB plug in
the tray wall). Test-suite runs don't count toward the pause rule.
**Needs Tobias:** merge this PR. One call: should JLC3DP's size table fail a wall instead of flagging it? If yes, the
keypad also needs thicker standoffs, plate and lid skin before it can pass.

## 2026-10-18
**Shipped:** Seeded faults v0, test-suite item 3 (stacked on #13). `sprue faults <slug>` checks the checks: it
breaks copies of the product in each way `reference/faults.json` lists, runs every gate (cad, verify, validate, all)
on each copy and on a clean one, and counts a fault caught only when a problem the clean copy lacks names what was
broken. A problem on the clean copy is a false alarm unless it is a known one with a reason, and a crash never counts
as a catch. The keypad has 10 faults across the case, the board and the BOM. `score.json` now reports the share
caught and the false alarms, but the pass is unchanged, since gating on it changes the metric. Keypad: 9 of 10 caught
(90%), 0 false alarms on the clean design. The one missed is a case wall thinned from 2.4 to 0.8 mm: no check reads
wall thickness yet, now a PLAN item. It also showed that taking the cable out of the BOM crashes the whole-product
check and the figure instead of naming the missing line, and that KiCad never sees a board our audit fails. Ten reviews
found 13, 8, 9, 7, 3, 5, 2, 3, 4 and 3 real problems (the last ten small), and testing the sixth's fixes one more, all fixed. Each fix after the first review has a test that fails when the fix is
undone, but three (a file or link that goes mid-walk, and the page's Unchecked label, since the page has no tests). The worst: the new problem lists made `sprue system` crash, writing
nothing, whenever a gate could not run, and an exception in the board code could still count as a catch. All 166
pipeline tests pass.
**Preview:** https://anatomy-2-git-claude-2026-10-18-seeded-faults-b0tes-projects.vercel.app
**PR:** https://github.com/B0tes/sprue/pull/14 (stacked on #13)
**Metric:** keypad NOT YET, unchanged: coverage 100%, 0 failed of 15 checks, $83.34 (+23.5%), files 3/3, whole
product fails overlap and clearance (the USB plug in the tray wall). Seeded faults 9 of 10 caught, 0 false alarms
(reported, not in the pass). Test-suite runs don't count toward the pause rule.
**Needs Tobias:** merge #10 to #13, then this PR, in that order. One call: should the seeded-faults result count
toward the pass? If yes, the keypad also needs the wall check before it can pass.
**Tobias (15:50Z, decision card):** "After wall check". The next run builds the printed-wall check, then the pass needs
every seeded fault caught and 0 false alarms.

## 2026-10-17
**Shipped:** The KiCad cross-check, test-suite item 2 (stacked on #12). `sprue verify` now rebuilds the board in
KiCad from the zip a fab gets, nothing else, and runs KiCad 7.0.11's own DRC on it with our rules, then with each
fab's numbers and the fabs' own KiCad rule files (Aisler's official one, kicad-druid's for JLCPCB and PCBWay, fetched
at pinned commits and never copied in). A canary rule proves each file loaded and a probe proves each of their 69
conditions compiles, since KiCad skips a broken rule without a word. KiCad's netlist of the rebuilt board is diffed
with ours, and four faults planted in copies must each come back as errors. It is a second opinion for now and does
not hold back the board. Keypad: 0 errors with all five rule sets, 129 of 129 netlist points match, 4 of 4 faults
caught. Also: the score fails a printed part whose mesh is not the volume it is priced at. A review before the PR
found 20 real problems and a second pass over the fixes 10 smaller ones, all fixed with tests. The worst: KiCad words open nets and pour clearances as "Local
override", which we read as warnings, so a cut track passed. Others: a through-hole Pico was built with 120 pads
instead of 80, a clear region could erase a track unseen, a board our reader could not rebuild for KiCad was
reported as KiCad disagreeing with our DRC, and VERIFIED said "every layer passed" when the KiCad line had not. All pipeline tests pass.
**Preview:** https://anatomy-2-git-claude-2026-10-17-kicad-check-b0tes-projects.vercel.app
**PR:** https://github.com/B0tes/sprue/pull/13 (stacked on #12)
**Metric:** keypad NOT YET, unchanged: coverage 100%, 0 failed of 15 checks, $83.34 (+23.5%), files 3/3, whole
product fails overlap and clearance (the USB plug in the tray wall). The board itself is VERIFIED. Test-suite runs
don't count toward the pause rule.
**Needs Tobias:** merge #10, #11 and #12, then this PR, in that order. The three thresholds from yesterday are still
open.

## 2026-10-16 (evening: the whole product)
**Shipped:** Tobias asked for the best repos for AI-designed boards that also get fully tested, to fork them into
Sprue, to let a user swap parts and keep the product working, and above all a test of the system as a whole. Six
research sweeps, each fact-checked, found that nobody tests AI boards end to end: Diode's `pcb`, tscircuit and
atopile check the most, none puts the board in its product, and none is worth forking (pinned dependencies and
copied rule lists instead). "Arena Physics" is Arena Physica's Heaviside-1, a closed EM model with no API that
can't model Ponder's Wi-Fi next to the steel arm; openEMS is the open path. The write-up is
`research/system-testing.md`. Built: `sprue system`, which puts every part in one frame and checks seven gates
(placed, overlap, contact, clearance, inside, stability, function by ray casting), each with planted faults, and
the score now fails a made product until it passes. It found the keypad's USB plug moulding in the tray wall
(1.04 mm3) and its screw heads with 0.15 mm of play, and on Ponder two steel screws and two brass inserts 8.9 to
11.5 mm from the antenna, a mute-switch hole with 0.075 mm of play, a tight SD card, an LED flange 0.09 mm from a mic
rim and three locating fits under the gap. Thresholds now have sources (Same Sky for the grille, Espressif for the
keep-out, IEC 60598-2-4 for tilt). A second review of the checker found 21 real issues, all fixed: a fit was never
made to meet (40 screws, nuts and cables drawn at their mating size only touched, and are contacts now), a planted
fault could be "caught" by any new problem (now it must name the part it moved), the camera saw through the
diffuser and counted the margin the wrong way, STEP models read by OpenCascade escaped the staleness check, an STL
exported before an edit still scored, and the page could show an old pass. All 130 pipeline tests pass.
**Preview:** https://anatomy-2-git-claude-2026-10-16-system-check-b0tes-projects.vercel.app
**PR:** https://github.com/B0tes/sprue/pull/12 (stacked on #11)
**Metric:** keypad NOT YET: coverage 100%, 0 failed of 15 checks, $83.34 (+23.5%), files 3/3, but the whole product
fails overlap and clearance. It is the first time the score can see the assembly, so this is a truer reading, not a
step back; the fixes are in the keypad's case item. Ponder fails clearance and function the same way. Test-suite
runs don't count toward the pause rule.
**Needs Tobias:** merge #10 and #11, then this PR. Say if the three thresholds should be stricter or looser.

## 2026-10-16
**Shipped:** The honest score, the first test-suite item (stacked on #10, which is still open). A check whose
params the design has none of is now listed as skipped, and one with only some of them fails ("Can't run") instead of
quietly not running. The score records how many checks ran, fails on any line the batch needs that has no price (a
CNC or sheet-metal part used to count as $0), and takes a board's zip only with the read-back's and the firmware's
self-tests, so after `sprue cad` alone it reads "not yet" until `sprue verify` runs. The STL check is new: it finds
a sealed void, a flipped face, a hole, a part inside out and a part in two pieces, which the old edge count passed,
and it agrees with trimesh on all 8 product parts and on 7 planted meshes. A review of the change found 7 real
issues, all fixed: a stack overflow on long strip-ordered meshes (now a test with 60,000 faces), the page and the
site not showing an unpriced line, wrong advice for a rules.ts rule, a test that no longer had a passing case, and
stale docs. All 122 pipeline tests pass.
**Preview:** https://anatomy-2-git-claude-2026-10-16-honest-score-b0tes-projects.vercel.app
**PR:** https://github.com/B0tes/sprue/pull/11 (stacked on #10)
**Metric:** keypad PASS under the stricter score: coverage 100%, 0 failed of 15 checks run (0 skipped), $83.34
(+23.5%) with every line priced, files 3/3 (the board with both self-tests, each STL one closed body). That is the
second passing run in a row, but I kept it on rung 1: the case faults from 15 Oct are real and the score can't see
them until the assembly gate exists. Ponder also passes (26 checks run, 14 skipped as not applying to it).
**Needs Tobias:** nothing new. Merge #10, then this PR.

## 2026-10-15 (evening: open-source validators)
**Shipped:** Tobias chose tests first, then asked for the best open-source repos to validate the PCB design, and the
same for other processes and materials. Five areas were surveyed and fact-checked, and the tools were tried on the
keypad's own files (`research/open-source-validators.md`). For PCBs the answer is KiCad's DRC, fed a board rebuilt
from the Gerbers we ship; that rebuild is the next step. A simpler KiCad board written from `board.json` (unrouted,
no pour) already agrees with our DRC on the tightest hole gap (0.4648 against 0.465 mm), and its IPC-D-356 export
matches ours on 129 of 129 records. The cross-check is now the second test-suite item. For the other processes open
source has engines (PrusaSlicer, CalculiX, gmsh, build123d) but almost no manufacturing-rule checkers (UVtools for
resin is the exception), so those stay our code with each fab's numbers. The trials also found that the keypad case is
tight: the board has 0.44 mm of play (0.38 mm diagonally) against a 0.5 mm worst-case tolerance, the
top clamps on both the tray and the PCB, and the Pico has 0.2 mm under the lid, which a worst-case print turns into
0.66 mm of interference. A new keypad item lists a fix for each, for before anything is printed.
**Score:** unchanged (keypad PASS, $83.34).
**PR:** #10 (added to it)
**Needs Tobias:** nothing new to keep working. PR #10 is ready to merge. Before the case is printed: whether the print
shop accepts the lid's 1.0 mm skin and 1.5 mm switch plate, which are under JLC3DP's guideline for a part this size.

## 2026-10-15 (afternoon: a plan to test Sprue)
**Shipped:** Tobias made the repo public as B0tes/sprue and connected Vercel; #9 points the site at the new repo
and leads with `npx skills add B0tes/sprue -g`, and #8 and #9 are merged and live. Then he asked how the boards are
built and tested, which suppliers make parts to our files, whether to test Sprue on a benchmark or an engineering
exam split into the product, the PCB and the rest, and whether a trained physics model is needed. The answers and a
four-track test plan (whole product, PCB, mechanical, and seeded faults that test the checks themselves) are in
`research/testing-plan.md`, with fact-checked research in `research/benchmarks.md`,
`research/physics-verification.md` and `research/custom-part-suppliers.md`. The test suite now heads the backlog.
**Score:** unchanged (keypad PASS, $83.34).
**PR:** #10
**Needs Tobias:** whether the next daily runs do the test suite first (the default) or carry on up the ladder. The
suite's runs don't move the keypad's score, so PLAN.md says they don't count toward the 5-run pause rule.

## 2026-10-15 (daily: the keypad passes)
**Shipped:** Tobias said merge, so #4 to #7 are on `main`. Then the daily run: the four M3 screws were paying $8.95 of
Bolts and Nuts shipping on their own. JLCMC lists ISO 7380 button head screws in SUS304 and ships them in the JLCPCB
parcel, so the quote now buys them there with no shipping of their own (`shipsWith` in `catalog.json`), and the build
plan says to check out with the board. The total went from $92.29 to $83.34 and the keypad passes its score for the
first time. The JLCMC line is an estimate ($0.11 a screw, Bolts and Nuts' price): its page shows only the ISO 7380
family ("From $0.0018"), and whether it lists an M3 x 8 in SUS304, and at what price, sits in a part picker a page read
can't open. If the shared parcel costs no more than the board's alone, four screws could cost up to $1.50 and still
pass. The
quote now also tries moving a made line to a fab that carries another shop's parts, when the saved shipping outweighs
that fab's higher price.
**Score:** coverage 100%, 0 failed of 15 checks, $83.34 (+23.5%), files 3/3: PASS.
**PR:** #8
**Needs Tobias:** make the repo public (Settings → General → Change visibility) and connect Vercel to the repo
(Vercel → Settings → Git). Sessions can't change repo settings, and until Vercel deploys `main` the live site and the
one-line install stay on the old build.

## 2026-10-14 (night: the name is Sprue)
**Shipped:** Tobias asked for an English name and picked Sprue: the frame a model kit comes on, every part held in
one place and ready to put together. The skill is now `skills/sprue/`, the command `/sprue`, the command line
`bin/sprue`, the zip `sprue.zip` and the site variable `SPRUE_SITE`. The site's "Why the name?" answer says what a
sprue is. Twelve English names were checked first for clashes with live products.
**PR:** #6 (stacked on #5)
**Needs Tobias:** rename the GitHub repo to `sprue` and give the Vercel project a Sprue domain, so the install line
stops showing `anatomy-2`.

## 2026-10-14 (evening: does the PCB work?)
**Shipped:** `distinta verify <slug>` checks a board as far as we can before a fab makes it, and only then writes the
files to order it by hand. On the keypad it ends VERIFIED. It runs in layers, each catching what the ones before it
cannot. First the audit `distinta pcb` runs (Node only): every footprint is held to its sources' own numbers
(KiCad's and Raspberry Pi's footprint files, Kailh's drawing, marbastlib and Keebio, to 0.01 mm), the nets to the
circuit `design.json` means (a new `keyMap`), the parts to the params the case is built from, and our DRC, at least
as strict as the published limits of JLCPCB, PCBWay, OSH Park and Aisler. Then a second reader, gerbonara and
shapely in Python, reads the very files in the zip and the new IPC-D-356A netlist, rebuilds the copper and fails any
open, short, undersized feature, mask error or statement a fab would apply that our writer never writes. Then the
keypad's firmware, which `distinta pcb` now writes from the routed board (KMK on CircuitPython), boots on an
emulated Pico (rp2040js) wired to the copper read back, and every key and every pair of keys must type its own code:
45 presses, 0 errors. The read-back and the firmware each have a self-test that puts faults into copies and must
catch each. Last it writes `pcb/order/`: a README with the board and its smallest features, and for each of the four
fabs a zip in that fab's own file names and drill format, read back too, and an `ORDER.md` with the upload steps,
the settings and an unverified price, ending at a STOP line. Nothing is uploaded, quoted or ordered: every command
refuses the fabs' hosts and their order calls.
**Fixed on the way:** the Kailh socket holes are 3.05 mm as Kailh's drawing gives them (they were 3.0), the switch
peg holes 1.70 mm (1.75), and each Pico ground pad has two thermal spokes instead of one. Four rounds of testers then
broke the board and its tools on purpose, 79 holes in all (a Pico turned or mirrored, two keys swapped, a pad eaten by a later clear, renamed
params, a stub `python3`); each fault that got through now fails, with a test that proves it.
**Not checked yet:** a second DRC by KiCad, the board against the case's CAD solids (only the params they share),
a real Pico and socket on the 1:1 print, and the Pico datasheet's Figure 5 (its host is blocked here). The prices in
the `ORDER.md` files are read from published pages, not quoted. Research: `research/pcb-verification.md`.
**Preview:** none (Vercel isn't connected to the repo yet)
**PR:** #7 (stacked on #6)
**Metric:** unchanged: coverage 100%, 0 failed of 15 checks, $92.29 vs $55-80 (+36.7%), files 3/3. Not passing, on
cost only. The board's zip now counts only after its read-back has passed.
**Needs Tobias:** whether to order the first keypad boards, once a real Pico and socket fit the 1:1 print in
`pcb/order/` (JLCPCB from $2.00 for 5, unverified, plus shipping; the README lists all four fabs).

## 2026-10-14 (afternoon: new name, legend, emblem, one-line install)
**Shipped:** Anatomy 2.0 is now Distinta, from *distinta base*, Italian for a bill of materials. The skill moved to
`skills/distinta/`, the command to `/distinta` and the command line to `bin/distinta`. The site says once that it was
inspired by Anatomy by Ryan and no longer compares itself with it. A legend in the left margin jumps to each section
and marks where you are. A soldering iron a hair above a pin, drawn with the same kit as the product figures
(`scripts/emblem.mjs`), opens and closes the page in place of Anatomy's hands. Every install is one command:
`curl -fsSL <site>/install | sh` while the repo is private, `npx skills add` once it is public.
**PR:** #6 (stacked on #5)
**Needs Tobias:** pick the name (Distinta is in for now); then rename the GitHub repo and give the Vercel project a
Distinta domain, so the install line stops showing `anatomy-2`.

## 2026-10-14 (daily run: keypad PCB)
**Shipped:** The keypad has a real PCB. `products/macropad/cad/pcb.mjs` places the board from `design.json`: 9 Kailh
hot-swap sockets on the back, the Pico face up on the front, the 4 M3 holes, a ground pour and silkscreen with each
key's GPIO. `anatomy pcb <slug>` (Node only; `anatomy cad` runs it too) routes it, audits it and writes the Gerbers,
drill files and `pcb/<slug>-gerbers.zip`. The audit is our DRC at JLCPCB's 2-layer limits plus connectivity read
back from the Gerbers; with an error it writes no zip, and the scorer counts the zip only when the audit passes. The
footprints come from Kailh's, Cherry's and Raspberry Pi's drawings, checked against KiCad libraries
(`research/keypad-pcb-footprints.md`), and an independent Gerber library parsed and rendered all eight files.
Also fixed: the lid's BOOTSEL hole was on the wrong side of the Pico. Pricing: no fitting screw is sold by a shop
already in the order, and Bolts and Nuts shipping is now the $8.95 its page shows instead of a $5 guess.
**Preview:** none (Vercel isn't connected to the repo yet); board images in `products/macropad/previews/pcb-*.svg`
**PR:** #5 (stacked on #4)
**Metric:** coverage 100%, 0 failed of 15 checks, $92.29 vs $55-80 (+36.7%), files 3/3. Not passing, on cost only.
**Needs Tobias:** merge #4, then this PR (it is stacked on #4). Still open from before: making the repo public, and
connecting Vercel to the repo.

## 2026-10-13 (standalone skill, explorer, three gates)
**Shipped:** The plugin became one standalone skill in `skills/anatomy-2/`, downloadable as `anatomy-2.zip` from
the site. A run now has three stages (Design, Source, Build) and stops at a gate after each for accept, edit or
decline; `--step` is gone. Stage 1 draws the real product with Anatomy's drawing kit, now bundled in `kit/` under
its MIT license (credited in `NOTICE`; Anatomy 2.0 has its own MIT `LICENSE`). New subcommands: accept, decline,
next, figure and example (copies a finished run into `products/`). One explorer renders both `view.html` and the
example on the site: every in-stock offer per line, pick one and the total is worked out again with the quote's
rule. The site was rewritten around the skill: the stage 1 figure in the hero, a one-line install, the three
gates, the worked example, the commands, how prices are found, the history and the limits.
**Fixed from review:** the screw offer now links to its product page with stock unknown; pack prices show as
packs times pack price; the swap command in the explorer is the slash command, quoted for the shell; shop counts
say which shops charge shipping; the print rate is called an assumed rate.
**Then:** one product page, `view.html`, that grows with the run: the figure on one side, the three stages on the
other, with BOM rows and build steps lighting parts in the figure. Ponder (the tutor desk unit) is the second
example and the site's worked example: drawn with 74 parts in 15 steps, sourced from 14 shops, quoted at $5,371.43
for 20 units, plus an optional first order of 2 units. Its pipeline fixes came along: stock checked against the batch,
price breaks, packs on the order list, print rates by material, a home-printer option.
**Then (Tobias's first try):** an old install treated `/anatomy-2 example ponder` as a new idea and began
designing with no brief. The skill now asks what to build when the input names no product, asks a few short
questions when the brief is thin, and asks before treating a bare example name as an idea.
**PR:** #4 (try it yourself)
**Metric:** keypad unchanged: $88.34 (+31%), files 2/3. Ponder: PASS (coverage 100%, 0 failed of 26 checks, +16.1%, files 6/6).
**Needs Tobias:** decide whether to make the repo public with the skill on `main` (until then only the zip
works for others); decide whether bundling Anatomy's notes in `reference/anatomy/` is OK; OK pipeline edits for
the open items (CLI output wording, HTML escaping in `view.html`, the blocked PCB step in the build plan).

## 2026-10-13 (try it yourself)
**Shipped:** Tobias can run the pipeline himself. In Claude Code, `/anatomy-2 <idea>` walks request, design and CAD,
BOM, checks, sourcing, quotes and build plan, pausing after each stage. The code stages are now one CLI
(`npm run anatomy -- <stage> <slug>`) that prints each stage's result. The CAD build can target one product and
prints part volumes for the BOM. Tested on the keypad and on a throwaway product.
**PR:** try it yourself (includes PRs #1 to #3)
**Metric:** unchanged: $88.34 (+31%), files 2/3.
**Then:** packaged as a Claude Code plugin (`plugin/`), so `/anatomy-2 <idea>` works in any folder and runs straight
through to a `production/` folder (build plan, order list CSV, STL and STEP); `--step` pauses after each stage.
Product CAD and custom check rules now live in the product folder.
**Needs Tobias:** merge this PR (it carries #1 to #3), install the plugin, try `/anatomy-2` on a new idea.

## 2026-10-13 (daily run)
**Shipped:** Cheaper keypad. The quoter now finds Adafruit switches and a 50-pack of M3 x 4 inserts, so two shops
(and their shipping) drop out of the order. The longer inserts needed a deeper boss; a new check confirms 1.0 mm of
plastic stays over each insert. Also: live DigiKey adapter and a `quote.yml` workflow that pushes offers to the
`live-quotes` branch, idle until the DigiKey secrets exist.
**Preview:** anatomy-2.vercel.app (landing page only)
**PR:** cheaper keypad + live quote job (stacked on pipeline v0)
**Metric:** coverage 100%, 0 failed of 14 checks, $88.34 vs $55-80 (+31%), files 2/3. Not passing.
**Needs Tobias:** DigiKey client ID and secret as repo Actions secrets; merge PRs #1 and #2.

## 2026-10-13 (re-plan)
**Shipped:** Re-planned around a seven-stage pipeline (`docs/pipeline.md`) and a ladder of reference products.
First rung: 3×3 USB macro keypad. Nexar dropped; DigiKey v4 is the primary parts API.
**Preview:** blocked (Vercel deploys need environment network settings)
**PR:** pushed to main (repo was empty)
**Metric:** no score yet
**Needs Tobias:** DigiKey API client ID and secret.

## 2026-10-13
**Shipped:** Repo set up from the World template. Landing page (hero with exploded coffee-machine drawing, animated
BOM demo with quote modes, automation gradient, hard-parts section, waitlist). Supplier API research in
`research/supplier-apis.md`.
**Preview:** pending Vercel
**PR:** initial commit
**Metric:** 0 of 12 demo lines live-quoted; 0 signups
**Needs Tobias:** create the GitHub repo, then Vercel + Supabase access and a Nexar API key.

## 2026-10-13 (first end-to-end run)
**Shipped:** Stage file formats, keypad answer key, case CAD (2 printable parts), stages 3-6 and the scorer.
`npm run pipeline macropad` writes checks, sourcing, quotes, `build-plan.md` and `score.json`.
The checks caught two real faults in the first design: the key grid was 0.15 mm wider than the PCB allowed, and
M3x10 screws would have bottomed out in the 3 mm inserts. Both fixed (1.9 mm edge margin, M3x8).
**Preview:** anatomy-2.vercel.app (landing page only)
**PR:** pipeline v0
**Metric:** coverage 100%, 0 failed checks, $109.75 vs $55-80 (+63%), 2/3 files. Not passing.
**Needs Tobias:** DigiKey client ID and secret as repo Actions secrets (live quotes will run in GitHub Actions).

<!-- Template:
## YYYY-MM-DD
**Shipped:** ...
**Preview:** <Vercel URL>
**PR:** <link>
**Metric:** <value or "n/a yet">
**Needs Tobias:** <one decision, or "nothing">
-->
