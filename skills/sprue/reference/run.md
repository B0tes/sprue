# A new idea: four stages, four gates

Read this when a new idea comes in. `A` means `${CLAUDE_SKILL_DIR}/bin/sprue`. Run every command from the
user's current folder; products live in `products/<slug>/` there. Formats for every file:
`${CLAUDE_SKILL_DIR}/reference/formats.md`. A finished example to copy shapes from:
`${CLAUDE_SKILL_DIR}/examples/macropad/` (a 3x3 USB keypad, 1 unit) and `examples/ponder/` (an AI tutor desk
unit, 20 units, with spares and two orders); `A where` lists them all.

The user is going to buy these parts and build this thing. Every stage ends at a gate: show what it made, then
ask. `products/<slug>/state.json` records where the run is. `A state <slug>` prints it, and `A status <slug>`
shows it with the files. Its `next:` line is the one thing to do: at a proposed gate, the first problem that gate's
`A accept` would refuse it for, with the command that puts it right, and only when there is none, ask the user.
The commands mark a stage proposed when they finish it; only the user accepts.

| Stage | Commands | Proposed by | The user sees |
| --- | --- | --- | --- |
| 1 Design | `new`, `validate`, `cad`, `pcb`, `check`, `figure`, `shot` | `A figure` | `view.html`: the product, interactive, and the design |
| 2 Inspect | `system`, `inspect` | `A inspect` | `view.html` again, now with the whole product inspected: the verdict, its problems and what is not checked yet |
| 3 Source | `digikey`, `source`, `quote`, `handoff`, `view` | `A quote` | `view.html` again, now with every offer and the quote, and for made parts `fab/order/` |
| 4 Build | `plan`, `verify`, `package`, `score` | `A plan` | `view.html` with the build plan, `production/` and, for a board, `pcb/order/` |

One page shows the whole run: `products/<slug>/view.html`. `A figure` and `A view` write it, and every command that
changes what it shows (a gate, the checks, the quote, the plan) rewrites it. At the top are the four stages and
what to type at the current gate. Then the figure, then Design, then Inspect, then Source once there is a quote,
then Build once there is a plan.

A later stage's commands still run before an earlier stage is accepted (they print a note saying so, and never
mark their own stage proposed while an earlier one is open), but don't start a stage until the user says yes at the
gate before it, unless they asked for the whole run without stopping. "Step" in what you tell the user means an
assembly step of the product; the work below is in stages and moves.

## Before anything: the brief

Design nothing from a request that doesn't say what to build. The user's own words are the brief; never fill it
from notes, files or examples you find on disk.

- **No product named** (the input is a single word, a slug, a question, or only an example's name): ask what they
  want to build in one line, offer `/sprue example ponder` to see a finished run, and stop.
- **A product, but thin** (it lacks what it must do, how many, or a budget): ask once with the AskUserQuestion tool,
  at most four questions with two to four options each, a sensible default first: how many units (1 / 10 / 100),
  a budget per unit, the one or two things it must do, and anything it must fit (size, power, tools at home). Use
  what they answer; anything they skip takes the default in move 2, and the brief you say back names it as one.
- **Enough to start**: say the brief back in two lines (what, how many, budget, the must-haves) and go on to move 1.
- **Out of Sprue's reach**: when the request has mains power inside the product, a battery, soft goods or a metal part
  made for it (SKILL.md, "What Sprue can't check"), say so with the brief, in one line each, with what to do instead,
  before any design work. `A new` prints the same as `⚑ out of Sprue's reach` lines at move 2: say any it finds that
  you didn't, and any you see that it missed. Then go on; it never stops the run, though a `cnc` or `sheet` line, or
  one printed in metal, will stop the source gate unpriced.

## Stage 1: Design

This is Anatomy's workflow, aimed at a product to build instead of an idea to explain. The ten moves below are
adapted from Anatomy by Ryan (https://github.com/wheresryan22/anatomy, MIT). Run `date` at the start.

1. **Size it.** Name the size before any other work. Count the solids the figure will draw: every bought and made
   part, plus the details on them (screw heads, seams, ports).
   - **Figure**, 40-80 solids: one product, one mechanism. The default. Say the size and go.
   - **Hero**, 80-150 solids: a dense product. Say so and that it takes about 2-4 hours, then go.
   - **Epic**: a switchgear line-up, a vehicle, a plant. Don't start it. Propose a smaller first build that keeps
     the core (one panel of the line-up, one bay), say what the full build adds, and wait for the user's choice.
2. **Truth first.** Choose a short slug (`desk-lamp`) and run `A new <slug> '<the user's words>'` (single quotes;
   write an apostrophe in them as `'\''`, or use double quotes when the words have no `$`, `!` or backquote). Fill
   `request.json`: `product`, `units` (default 1), `region` (default US), `budgetUsd` if given, `mustHave`,
   `niceToHave`, and `constraints` as fields, not prose (power source, max size, tools available). Then collect the
   real numbers: the datasheet dimensions of every bought part, and every size, current and count the design needs.
   Design the simplest version of something that already exists and works, base it on a known open design, and
   name it in `design.md`; that design is also the answer key for scoring later. Write `design.json`: `summary`,
   `architecture` (one line per block, e.g. "USB 5V -> Pico VSYS"), `params` (every number the CAD, the figure and
   the checks read, in mm, mA and counts) and `assembly` (ordered build steps).
3. **Say what it is.** The product itself is the object; there is no metaphor to find. Write one sentence in
   `design.md` on what it does and how it goes together: "Nine switches clip into the printed plate, the PCB presses
   onto their pins from below, and four screws close the plate onto the tray."
4. **Parts list.** Write `bom.json`: one line per part, with a stable `id`, `name`, functional `role`, `process`
   (buy, pcb, print, cnc, sheet), `qtyPerUnit`, `spec` with its real dimensions, and `mpn` where there is one. No
   offers yet. Made parts need `file`, relative to the product folder (`fab/case.stl`); prints need
   `spec.material`, `spec.volumeCm3` and `spec.bboxMm` (from the CAD output); PCBs need `spec.widthMm`, `heightMm` and `layers`,
   and `file: pcb/<slug>-gerbers.zip` when you draw the board (move 6). Every part that draws power gives
   `spec.currentMa`, the most one piece draws in mA from its datasheet (0 for a cable or a connector), and a part
   with a radio `spec.radio`; put `requiredRoles` (the roles of the parts it can't work without, separated by
   commas) in design.json's `params`, and `usbBudgetMa`, the mA of its USB port, for a product powered from one;
   a supply's line (role `power-supply`) gives `spec.outputA`, the amps one piece puts out (and, for a module the
   input feeds, a buck or boost converter, `spec.inputV`, its DC input voltage), and the line of the input the power
   comes in by (role `power-input`, a USB-C breakout or a barrel jack) `spec.ratingA`, the amps its maker rates it to
   carry; a USB-C input gives `spec.cc` too ("Rd" where its page or schematic shows a 5.1 k from each CC pin to
   ground, or "none"), or, with a power delivery controller, `spec.pdV` and `spec.pdA`, the voltage and current it
   asks for, and a USB-C supply every voltage on its label in `spec.outputV`.
   Include fasteners, cables and feet: the small parts are where real builds fail. Run `A validate <slug>` until it
   passes. Before the CAD has built a print it lists that print's `volumeCm3` as pending rather than failing:
   fill it in from `A cad` (move 6) and validate again.
5. **Plan the world.** Millimetres, x and y on the floor, z up, the origin at a datum you can name (the PCB centre,
   the floor under the cabinet): the CAD's frame, which the kit draws the right way round. Choose the camera.
   `figure.md` has the details.
6. **Build the geometry.** For every made part, write `cad/<part>.py` with `make()` returning a build123d Part,
   reading its numbers from `../design.json` through a shared `cad/_params.py` (copy the pattern from the example).
   Run `A cad <slug>`: it writes STL and STEP to `fab/` and SVG previews to `previews/`, and prints each part's
   volume and size; copy those into the BOM (`volumeCm3`, `bboxMm`). Then write `figure.mjs`, the whole product
   drawn with the kit, reading
   the same `design.json` params, so an edit moves both. Follow `${CLAUDE_SKILL_DIR}/reference/figure.md`.
   **A board you design is code too.** Write `cad/pcb.mjs` (the contract is in `formats.md`; copy the keypad's):
   the outline, holes, parts from the footprint library, a ground pour (before the routes, so they keep clear of its
   spokes), routed nets and silkscreen, every number read from `design.json` params. Run `A pcb <slug>` (no Python;
   `A cad` runs it after the parts). Its audit is ours, not the fab's: say so. It runs three checks:
   - **Intent.** Every placed footprint against its reference, so a mirrored or moved one fails, and the nets
     against the circuit `design.json` means: each key's socket on its own GPIO and on ground. Put the pin map
     `A pcb` prints (which GPIO serves which key) in `design.json` as `keyMap`, and the audit holds the board to it.
   - **Fit.** The parts against the params the case is built from: each socket on the key grid in design.json's
     numbering, the Pico at its place with its USB end to +x, the screw holes under the case's bosses, so a part
     moved in `pcb.mjs` alone fails. Keep those params under the names the case and the design checks read
     (`keyPitchMm`, `controllerCenterXMm`, `holeInsetMm` and the rest, `formats.md`): a part whose params design.json
     does not give under them is an error that names them, since nothing would hold it to the case.
   - **DRC.** Our rules, at least as strict as the published 2-layer limits of JLCPCB, PCBWay, OSH Park and Aisler,
     and which of those fabs the board's smallest features pass.

   Only with no errors does it write the Gerbers, drill files, a zip and the IPC-D-356A netlist to `pcb/`; with
   errors too it writes `pcb/drc.json`, `pcb/board.json` (the board as drawn, for the read-back) and the top and
   bottom previews, so you can see what is wrong. Read the errors, fix the board, run it again, and look at the
   previews. Give the key map in the firmware step of `assembly` too, as the keypad does, because the labels on the
   board are hidden once the case is on; `pcb.warn` can check that the notes still say it. For a board with key
   sockets and a Pico it also writes `firmware/code.py`, KMK on CircuitPython that reads each key on the GPIO the
   board wires it to, and `firmware/README.md`, which says how to put it on the Pico: the firmware steps in
   `assembly` tell the user to copy those, not to write code (a `code.py` it did not write is left as it is, and the
   board's goes to `code.sprue.py` beside it; one that `distinta pcb`, its name before the rename, wrote is its own,
   and is written again). Say which footprint numbers are not from a datasheet
   (`estimates`). A board with a part outside the library (`kailh-mx-hotswap`, `rpi-pico-castellated`) needs a
   footprint added to `pipeline/pcb/footprints.ts`, with its source for every number.
   Once the audit passes, run `A verify <slug>` too ("Proving a board", after stage 4): stage 4 needs it before the
   board is packaged, and a fault it finds now is cheaper to fix before gate 1. `A cad` runs its read-back as well,
   without the self-test, when there is a Python with gerbonara and shapely.
   **The parts together are stage 2's.** This stage makes each part sound on its own; stage 2 puts every part in
   one frame (`cad/_system.py`) and holds the checks of the parts together. You may write `cad/_system.py` now, and
   `A cad` then runs it after the parts and the board, but the design gate does not wait for it.
7. **Paint back to front.** In `figure.mjs`, call order is paint order: the base first, far before near.
8. **Frame it** and 9. **make it live**: `A figure <slug> --draft` does both while you work. It writes
   `view.html` with the card (hover, take apart and the assembly steps) and the parts list under it, and prints
   which BOM lines are drawn. `--draft` keeps the design from being proposed before it is finished.
10. **Verify like a critic.** Run `A check <slug>` (below), read the coverage table `A figure` prints, then `A shot`
    the rest pose, the apart pose, every step and 4x zooms (`figure.md`, "Verify"). Read every PNG, fix, repeat.

**Open early.** As soon as a first pass draws every part, run `A figure <slug> --draft`, then open the page with
its relative path: `open products/<slug>/view.html` on macOS, `xdg-open products/<slug>/view.html` on Linux.
If neither works (a remote or headless shell), say so and give the full path and `file://` link `A figure`
printed for the user to open in a browser. Print them either way, so the user sees the product while you deepen
the detail; they reload the page after each `A figure`.

**Engineer checks.** `A check <slug>` runs the built-in rules (they cover the keypad, each only where the product has the
parts it holds, by their BOM roles, and is a keypad, which its switches and keycaps or design.json's key grid make; on any product `print-walls`
names every printed part none of its walls holds, `bom-roles` finds `requiredRoles` in the BOM, and on any product
something powers `usb-power` holds the lines' `spec.currentMa` to the lowest of its supply's `spec.outputA`, its input's `spec.ratingA` or USB-C contract and `usbBudgetMa`, `supply-voltage` holds each part that gives `spec.supplyV` to a rail that gives it (the supply's, a USB-C supply's, input's or port's 4.75-5.5 V, or another part's `spec.railV`; only the rails of the line its `spec.fedBy` names, where it names one), `rail-current` holds what the parts on each `spec.railV` draw to its `spec.railMa`, and `standards` says what selling it
needs). For anything else, write the
rules this product needs in `products/<slug>/rules.ts` as `export const rules = [{ id, title, needs, run }]`, where
`needs` lists the design params a rule reads, `holds` (optional) the BOM roles of the parts it holds, so it runs only
where they are, and `run({ p, bom })` returns `{ status: "pass" | "fail" | "flag", detail }` (see `formats.md`; `run` also gets `walls()` and `printed()`, so a rule with the id `print-walls` holds
the product's printed walls as the built-in holds the keypad's, and one with the id `print-skins` its floors and roofs, as
Ponder's do: work each out from the params the part's CAD file draws it from; a wall the CAD draws from a number of its
own needs a param before a rule can hold it, so until then name it in the check's detail for a person). Cover the power budget, voltages, pin counts, mechanical fits and clearances, and the
standards it falls under. Read numbers from `design.json` and `bom.json`, never hard-code them. Give each rule a
`scope`: `"part"` when it holds one part on its own (a wall, a pin count, a lens, a standard), `"assembly"` when it
holds parts together (a stack-up, a fit, a gap, the current one part draws from another, the product tipping). A
rule with none is read as part, and `A check` names it. The design gate holds the part checks; the inspect gate and
every gate after it hold them all. When a check fails, fix the design, rebuild the CAD and the figure and rerun.
Don't loosen a rule to make it pass unless the rule was wrong, and say so if it was. A failed check stops the run:
`A check` and `A all` exit 1, and `A accept` (at the design gate, for a part check; from the inspect gate on, for
any) and `A package` refuse, until it passes. A check that doesn't fit this product is replaced (a rule with its id)
or dropped (`{ id, off: true }`) in `rules.ts`, and a risk the user accepts is a rule that returns `flag` with the
reason.
`A cad` exits 1 as well when a printed part is not built, or its mesh is not one closed body, holds another volume
than its line's `spec.volumeCm3` or is another size than its `spec.bboxMm` (copy the volume and size it prints into
the line); every gate holds the part files to the same.

**Gate 1.** When the figure, the checks and the shots are done, run `A figure <slug>` without `--draft`: it
marks the design proposed (if the design was declined or edited after a proposal, run `A propose <slug> design`
instead). While the design is open the page shows a "Before you accept" list. Show, in a few lines: the page's path and
`file://` link, the one sentence from move 3, the size and part count, failed or flagged part checks, any number
that is still an estimate (`design.json` `estimates`), and each `⚑ out of Sprue's reach` line `A figure` printed (what
no check here reads: mains, batteries, soft goods, made metal parts), each by its title and where it was found. A check
of the parts together that fails now does not stop this gate: name it in one line as stage 2's. For a board, add the
audit's result from `A pcb` (errors, which must be none, warnings, the fabs it passes) and, when `A verify` has run,
what "Proving a board" says to tell the user. The whole product is stage 2's, and the price stage 3's. Then ask with
the AskUserQuestion tool when it is available, else in one line:

- **Accept and inspect it**: run `A accept <slug>`, then stage 2.
- **Edit something**: follow `edit.md` (it ends with `A propose <slug> design`), reopen the page and ask again.
- **Decline**: run `A decline <slug> '<why>'`, then ask what to change, or stop.

## Stage 2: Inspect

Each part can pass alone and the product still fail: a plug that hits the tray, a head that tips the stand over, a
grille behind a wall, steel screws beside a radio. This stage holds the parts together: the checks of scope
`assembly` and the whole-product check, `system.json`. What it finds, you fix in the design.

1. **Put the product in one frame.** Write `cad/_system.py` (`formats.md`; copy the keypad's): every part in one
   frame, the printed ones from their modules, the board from its zip, each bought part as an envelope at its
   datasheet sizes (an estimate where there is none, listed in `estimates`), the fits and contacts the design means,
   what sits inside the case, the poses it is used in with the pushes it must stand, and a probe for each speaker,
   microphone, port, camera, light and antenna, which the 3D view's Probes toggle draws where the check casts it. A part that bends to each pose, such as a gooseneck, is a PointMass in
   each and a `Drawn` along the path it takes as built, which the 3D view shows and no gate checks as a shape; a pose
   that bends it or moves what it drops draws them too (`Pose.drawn`, `Pose.moved`), where its PointMasses are, and
   the 3D view's Pose list shows the product that way, with that pose's risks and centre of mass. It needs trimesh, scipy, rtree and shapely beside build123d, and
   gerbonara for a board (it prints the install lines). `A cad` runs it after the parts and the board, and
   `A system <slug>` runs it alone. A copied example has one, but ships without `fab/` and `pcb/`: run `A cad <slug>`
   first.
2. **Run `A inspect <slug>`.** It runs the engineer checks and prints those of the parts together, with one line
   when a part check fails (that stops the design gate too). It runs the whole-product check again when `system.json`
   is missing or of other files than these (it records the CAD, the board's zip, design.json's `params` and bom.json
   for one unit, so a pick, spares, the batch's size, a part number, an alternate, a line's notes, `costNotes` or an
   assembly step leave it current), then prints
   the verdict, each failing gate's problems and each risk the design accepts. The whole-product check holds that every
   BOM part is placed, that none overlap except the fits, the contacts touch and every other pair keeps the design's
   gap, that what goes inside the case is inside it, what each part weighs and the tilt and push that tip it over in
   each pose, and that sound gets out, ports and views are clear, light reaches its window and metal keeps off the
   antennas. Each gate runs again with a fault planted, and the check fails unless every gate catches its own. The
   check takes about a minute on the keypad and nearer three on Ponder, which is why `A inspect` runs it only when it
   is stale. `A inspect` proposes the stage, drafting or declined (a proposed one stays proposed), once no check
   fails, the whole product passes and every part file is the design's (one exported from an earlier design, not
   the bytes `A cad` wrote (fab/build.json's outputs), such as a file replaced or edited since, or a mesh of another
   volume than its line prices, is a problem: run `A cad`); otherwise it prints
   `✗ inspect: N problems` and exits 1. `A all` runs it too, after the checks.
3. **Fix and inspect again.** When a gate or a check fails, fix the design, not `_system.py`, unless the model was
   wrong (a part placed where the CAD does not put it, an envelope bigger than its datasheet): say which. Don't
   loosen a check or the gap to make it pass. Rebuild what the fix touched (`A cad <slug>` for a part or the board,
   which runs the whole-product check again), then run `A inspect <slug>` again, until it passes.
   - **When a fix reopens Design.** A fix that changes the parts list (a line added, removed or swapped for another
     part, however alike: before Inspect is accepted every swap reopens the design) or the figure is a change of the
     design: follow `edit.md`, run `A propose <slug> design`, show gate 1 again, and once the user accepts it,
     inspect again. A fix that only reshapes CAD within the design (a hole widened, a notch cut, a boss moved off a
     cable) stays in Inspect: never `A propose <slug> inspect` here, since `A inspect` proposes the stage once it
     passes, and your gate 2 report names the fix. In a run from before this stage (below) such a fix can change
     what a later gate showed: a print's volume prices it, and `production/` holds the files as they were.
   - **A risk the user accepts.** When every fix changes something the user should choose (Ponder's steel screws
     in the Pi radio's keep-out: other screws, or the Pi moved), stop and ask: show the report below, the smallest
     fix you'd make, and the choice to live with it. A risk they accept goes in `_system.py` with their reason
     (`accept` on the Pose, Push or probe, or a `Gap` for a pair the design lets sit closer than its gap,
     `formats.md`), and its gate then flags it instead of failing; a check in `rules.ts` they accept returns `flag`
     with the reason. Never write a reason for them.
4. Run `A view <slug>` and reopen the page (or ask the user to reload it). Its Inspect section shows the verdict,
   each gate with its problems and accepted risks, stability, the function probes, the checks of the parts together,
   the seeded faults and the self-test, and what is not checked yet.

A product of bought parts alone with no `cad/_system.py` has nothing for the whole-product check to put together:
its Inspect holds the checks of the parts together only. `A score` fails a product with made parts until
`system.json` passes on the files as they are.

**Gate 2.** `A inspect` has marked the inspect stage proposed. Show, in a few lines (and the same when it fails and
you stop to ask):

- **The verdict**, with the numbers `system.json` has: the gates that pass, the self-test's faults caught and the
  share of parts that are envelopes ("Whole product passes: 7 of 7 gates; self-test 12 of 12 faults caught; 41 of 44
  parts are envelopes"), and the checks of the parts together that ran, failed and flagged.
- **The problems**: each failing gate with its first problems and each failing check, with what you'd do about it.
  At a proposed gate there are none: give each flagged check of the parts together instead, and each fix you made in
  this stage that reshaped CAD without reopening the design.
- **The risks the design accepts**, each with its reason: the flags in `system.json`'s gates (a pose or push it may
  tip in, a probe short of its share, a pair closer than the gap) and the checks that flag with a reason.
- **What it rests on**: bought parts are envelopes at their datasheet sizes, or at estimates where `design.json`
  `estimates` says so (name any a flag rests on), not their makers' models, so no fit is proven on envelopes alone;
  and the masses marked estimate are guesses (give the estimated share of the total).
- **Not checked yet**, each as not checked, never as passed: electricity beyond the current the BOM's lines give,
  held to the supply, the power input or the USB port (`usb-power`), the voltage each part says it runs from, held to
  a rail (`supply-voltage`, where a part gives one: the rails of the line its `spec.fedBy` names, or any rail the BOM
  gives), what the parts on each rail a part puts out draw, held to what it gives (`rail-current`, where a part gives
  `spec.railV`: a part counted on it by its `spec.fedBy` or its voltage), and any check of the parts together the
  product writes, such as Ponder's voltage drop (no netlist joins the parts, so a part is on a rail by what its BOM
  line says), strength (no load analysis), materials (only printed lines carry one), and
  heat, a drop, how it sounds (only that the sound gets out) and interference beyond keeping metal off an antenna.
- With `reference/faults.json`, the seeded faults from `faults.json`, only while `A status` shows it current (its
  counts, `faults.json (15 of 15 caught, 0 false alarms)`): how many of those run were caught, and the false alarms.
  When it shows `(stale)`, `(unreadable)` or `(unchecked)`, say so and that its numbers are of an earlier design or
  earlier gates; with no counts at all (no `faults.json` yet), that they have not been measured. Either way
  `A faults <slug>` (a few minutes) measures them; never give old numbers as current.

No price yet: that is stage 3. Then ask with the AskUserQuestion tool when it is available, else in one line:

- **Accept and source it**: run `A accept <slug>`, then stage 3.
- **Edit something**: follow `edit.md`. A change to the parts list (a part swapped for another too) or the figure
  reopens the design (`A propose <slug> design`): show gate 1 again. A reshape within the design stays here:
  `A cad <slug>`, `A inspect <slug>` (the gate stays proposed once it passes), and ask again.
- **Decline**: run `A decline <slug> '<why>'`, then ask what to change, or stop. Once the change is made,
  `A inspect <slug>` proposes the declined stage again when everything passes (`A cad <slug>` first for a part or
  the board): never `A propose <slug> inspect`.

A run from before this stage whose design was accepted is at Inspect now, drafting (`A state` shows it): run
`A inspect` and ask gate 2. Until it has proposed the stage, a bare `A accept` or `A decline` refuses
(`inspect has not been proposed: ...`), since the user's words were for the gate they saw last. Accepting Inspect
does not change the quote, so a source or build stage accepted or proposed before stays as it was, unless a fix
made at Inspect changed what its gate showed. Each `A inspect` (and `A all`, which runs it) checks, whether it
passes or not: a quote that is not of the BOM as it is sends source and build back to drafting, and a plan that is
not of the quote sends build back. Once it passes, the rest of each gate counts too: a source gate that no longer
holds sends source and build back, and a build gate that does not (a file not made, a `production/` of other
files) build alone. It prints a line for each, with the note
`reopened: inspect changed the parts (<the first problem>)`: say so at gate 2, and ask each gate again in turn
once Inspect is accepted. Otherwise, once Inspect is accepted, the run is where it was.

## Stage 3: Source

1. Write `catalog.json` (same shape as the example's): for each bought line, at least two real offers read from
   the supplier's product page with WebFetch (supplier, sku, url, packSize, priceBreaks, stock, leadDays,
   `source: "snapshot"`, `capturedAt` today), and flat shipping per shop. Prefer shops that carry several lines,
   because each shop adds shipping. If `catalog.json` is there already (a copied example, or a design that came
   back from gate 3), keep it: add offers for any new line, and refetch the ones older than a month or that the
   user doubts. If `DIGIKEY_CLIENT_ID` and `DIGIKEY_CLIENT_SECRET` are set, also run `A digikey <slug>` for live
   offers. `formats.md` has the rules for each field: break quantities and stock in pieces, an order multiple as
   `packSize`, a backorder date as unknown stock with a longer lead.
   - **Shipping.** Read each shop's shipping page. When it gives a flat rate for this order, use it and list the
     shop in `shippingRead`. Most shops show the rate only at checkout. Then estimate it from a carrier's
     published table (for the US, USPS Ground Advantage retail by weight and zone), and write in `shippingBasis`
     the table, its date, the weight you guessed and why. The quote and the page mark every shop not in
     `shippingRead` as an estimate.
   - **One parcel.** A small part that would bring in a shop just for itself (four screws) costs that shop's
     whole shipping. Look first at a shop that ships with the board's fab: JLCMC's mechanical parts ship in the
     JLCPCB parcel. Add its offer and `"shipsWith": { "JLCMC": "JLCPCB" }` to `catalog.json`, with the page that
     says so in `shippingBasis`.
   - **Made at home.** When the request says the user has a 3D printer that fits the part, pin each print line to
     it (`"pin": { "supplier": "home" }` in `bom.json`) and add `filament` to `catalog.json`: the price per kg
     from a spool's product page and the density from the material's datasheet, with their URLs. The quote then
     prices the filament only, with no shipping.
   - For a batch, add `spares` to the BOM lines that get lost or broken in a build (small parts, printed parts).
   - Write in `design.json` `costNotes` the costs the quote leaves out: duty, a shop's small-order fee or minimum
     order, consumables.
2. Run `A validate <slug>` first: it checks `catalog.json` too, so a misspelt field (`unitPrice` for `unitUsd`)
   or a price that isn't a number is named instead of turning the total into $NaN, and the commands that price
   refuse such a file. Then run `A source <slug>`, then `A quote <slug>`. Sourcing drops an offer whose stock is
   below what the batch needs and says so. It also holds each offer's `mpn` to its line's: an offer of another part
   (another board, another maker's fitting) is dropped, unless the line lists it in `alternates`, and an offer of an
   alternate is flagged, with the quote saying when it buys one (the design and its checks describe the line's own
   part). A line with one offer, every offer from one shop, or offers with no part number to hold to is flagged
   (⚑). `A source` exits 1 while a bought line has no offer, and `A quote` while a line has no price, a shop the
   order buys from has no shipping figure, or a pin can't be kept; it prices from `bom.json` and the offers as they
   are, not an earlier `sourcing.json`. A CNC, sheet-metal or metal-printed part has no published rate, so it is
   priced only from a shop's quote for its file: say so at the design gate, and once the quote is written run
   `A handoff <slug>` (step 3). The part's `ORDER.md` lists the shops to ask and the counts to ask for. When the user
   tells you a shop's totals, record them under the part's id in `catalog.json` with the `shopQuote` its `ORDER.md`
   gives (formats.md): the day they read it as `capturedAt`, the last day the quote holds as `expires` ("not stated"
   when its page does not say), "Italy" as `readFor` where they read it for an address in Italy (left out where they
   don't know; read for another country, ask them to read it again for Italy), and the shipping its checkout showed under `shipping`, in dollars as the snippet
   converts the totals, with the shop in `shippingRead` and the address and day in `shippingBasis`, and where the
   checkout said whether that shipping holds VAT, the shop under `shippingVat` as "included" or "excluded", and where
   it showed euros, the shop under `shippingUsdPerEur` with the rate the snippet converts at, and where it named the
   service it ships the order by, the shop under `shippingVia` as it names it (for JLC3DP, just "EuroPacket" where it
   ships by that line: a JLC3DP parcel by it counts as shipping DDP, with no €2 handling fee; one entry counts for
   orders A and B, so where the two checkouts name different services, record neither); where a
   Craftcloud quote says every total it gives is from a partner in one country, that country as
   `shopQuote.shipsFrom`, and where its totals are from partners in different countries, each count's country under
   that count (`"shipsFrom": {"4": "Germany", "37": "China"}`); with orders A
   and B, order A's figure goes under `shippingFirstArticle` too, as its `ORDER.md` says. Keep the line's `process`, then run `A all <slug>`. Never open a shop's quote page, upload the
   file, or write a total the user did not give you. The quote rounds up to whole packs (it prints the packs to order), buys up to a higher price break
   when that costs less, adds one shipping charge per shop and picks the cheapest mix of shops. PCB and print
   prices come from published pricing rules in `${CLAUDE_SKILL_DIR}/pipeline/rates.json`; a print rate that lists
   `materials` only quotes those. For more than a few units, suggest building a few first: set
   `firstArticleUnits` in `design.json` params, and the quote also prices order A (those units) and order B (the
   rest and the spares), and what two orders cost over one. Spares, `costNotes` and `firstArticleUnits` change
   the order, not the design, so they don't reopen gate 1 or 2. `costNotes` and `estimates` leave `faults.json`
   current too (each copy `sprue faults` runs holds design.json without them, while each is a list of text), but a
   pick or spares do not, as the quote reads them. Spares and `costNotes` leave `system.json` current,
   as a pick does (it records design.json's `params` and bom.json for one unit, without the batch's size and the
   lines' pins, spares, `qtyPerBatch`, part numbers, alternates and notes), but `firstArticleUnits` is a param, so it makes `system.json` stale, and
   the source gate refuses until the check has run again. So before gate 3 run `A status <slug>`: when it shows
   `○ system.json`, run `A inspect <slug>` (a minute to three), which runs the whole-product check again, then ask.
3. **Hand off the made parts.** For a product with a printed, CNC or sheet-metal part, run `A handoff <slug>`
   (below, "Handing off made parts"). It writes `fab/order/`, the one file to upload and an `ORDER.md` for each
   part, or refuses, exit 1, and says why.
4. Run `A view <slug>` and reopen `products/<slug>/view.html` (or ask the user to reload it). Under the design it
   now shows Source: the BOM with every offer, the shops and the quote, and for made parts the order sheets as
   `fab/order/README.md` has them (each part, its price and its cart in euros), or why `A handoff` refuses, and
   whether `fab/order/` is written and current (with the checks as `A check` last wrote them; each command that
   writes or removes the folder writes the page again).

**Gate 3.** `A quote` has marked sourcing proposed. Show: the total and whether it fits the budget, the costs left
out of it (`costNotes`), the two or three lines that drive the cost (shipping counts), what `A source` flagged (an
alternate bought in place of the line's part, offers it could not hold to a part number), and any line with one offer,
unknown stock, offers dropped for short stock or an estimated price or shipping. With orders A and B, show both and
the extra cost. Say any shop's quote that ran out (the ⚑ from `A quote`, `A status` or `A accept`: the day its page
said it holds is past), and that the shop may price the part otherwise now: the user asks it to quote again and you
record the new totals before they order. Past eight shops quoting made parts, say any ⚑ that the search for the
cheapest set of them stopped at its limit (quotes.json `setsCut`, or a phase's for order A or B): that total is a real
order, but another set of shops may cost less. For made parts, say each part's shop and price from `fab/order/README.md` (or what `A handoff`
refused on), its cart's euro figures landed in Italy as a range, low and high, where the README gives one, and where
it gives one figure or none (a shop with no rule, a parcel over €150 from outside the EU or one that may be, a shop with no partner in the
EU, a shop's quote from inside the EU, which clears no customs), say so and why, and that `fab/order/README.md` is where to start ordering them by hand. If it says the rate is
more than a month older than the folder, or the user will order more than a month after the rate's date, read the
ECB's rate again into `pipeline/fx.json` (with its date and the day you read it) and run `A handoff <slug>` and
`A view <slug>` again. Then ask:

- **Accept and plan the build**: run `A accept <slug>`, then stage 4.
- **Swap a part**: follow `swap.md`. A like-for-like part (same size, shape and connections) reopens only this
  gate (`A propose <slug> source`); any other, or one the whole-product check then fails, reopens the design.
- **Change a supplier**: run `A suppliers <slug>`, then `A pick <slug> <line> '<supplier>'` (`swap.md`). Quote
  the shop's name: many have a space in it ('Bolt Depot'). A pick never reopens Inspect.
- **Edit the design**: follow `edit.md`. `A propose <slug> design` sends the run back to gate 1: show the figure
  again, and once the user accepts it, inspect it again (gate 2), requote and ask gate 3 again. A reshape within the
  design (`A propose <slug> inspect`) sends it back to gate 2.

After a swap or a new supplier, ask again. Declining works as in gate 1.

## Stage 4: Build

1. Run `A plan <slug>`: it writes `build-plan.md`. Its assembly steps come from `design.json` `assembly`, and a
   table after them lists the figure's steps (`figure.json` `steps`) with the parts each one places, so check
   first that the two agree in order and words; `assembly` may add steps that place no part, such as flashing the
   firmware and testing. An edit of `assembly` leaves `system.json` current (of design.json it records only the
   `params`); should `A status` show `○ system.json` all the same, run `A inspect <slug>` before `A package` and
   gate 4.
2. **Prove the board.** A copied example ships without `fab/` and `pcb/`: run `A cad <slug>` first (it needs
   build123d; a board alone is `A pcb <slug>`, no Python), or `A package` refuses for want of the STL, STEP and Gerbers. Then, for
   a product with `cad/pcb.mjs`, run `A verify <slug>` (below, "Proving a board") and read its last line. Go on to
   `A package` on VERIFIED. On FAILED, the board needs an edit of the design (`edit.md`, which sends the run back
   to gate 1); on UNVERIFIED, do what it printed (with the user's OK for an install) and run it again. Without a
   pass `A package` refuses (nothing goes in without the board) and `A score` reads "not yet": the zip goes in only with a current
   `pcb/readback.json` that passed with its self-test, which `A verify` runs, and for a keypad the run of the
   board's firmware on that zip, `firmware/fil.json`, passed with its self-test as well, and not when that run failed:
   building the same board again does not clear that, nor does a `code.py` of the user's own. Nor does it go in
   while bom.json's PCB line and design.json do not give one board to order (the thickness or the layers the order
   files check, layer 8 below). The BOM line that names the zip must name `pcb/<slug>-gerbers.zip` itself: a line is
   the board's when its `process` or `role` is `pcb`, or its file is in `pcb/` (however the path is written, through
   a link too) or a copy of a file there. `A status` counts `pcb/verify.json` only while it is of the board as it is
   now, bom.json and design.json still give one board, and the order folder it wrote is there and of this order;
   after an edit it shows `(stale)`, and `A verify` is next again.
3. Run `A package <slug>`. It refuses, exit 1, while a check fails, the whole-product check fails, a made line
   names no file, a fab file is missing, exported from an earlier design, not the bytes `A cad` wrote (fab/build.json's
   outputs), such as a file replaced or edited since, or not the mesh its line prices, the board
   has not passed `A verify`, or the quote is not of the BOM and offers as they are, leaves a line unpriced or counts
   a shop's shipping as $0, or `build-plan.md` was written from an earlier quote or design (run `A all` again), and
   takes away a `production/` left by an earlier run, so nothing old is ordered from. Otherwise it writes
   `products/<slug>/production/` afresh with the build plan, `order-list.csv` and every fab file (STL, STEP, the
   Gerber zip when present), and a keypad's `firmware/` with the zip (only the `code.py` `A pcb` wrote for this
   board, or the user's own whose run passed on this zip). The order list gives
   each line's pieces needed and bought, and the packs to put in the cart. With `firstArticleUnits` it also writes
   `order-a.csv` and `order-b.csv`, and the plan has a section for the two orders. If `reference/reference.json`
   exists, run `A score <slug>`; if `reference/faults.json` exists too, run `A faults <slug>` before it (a few
   minutes) unless `A status` shows `faults.json` with its counts: it breaks copies of the product in each way the
   list names, runs every gate on each, and writes the share caught and the false alarms on the clean design to
   `faults.json`. The score passes only with every fault caught and no false alarm, on the product's files and
   Sprue's gates as they are now, so `A status` shows `faults.json (stale)` after a change to either (a cost note, an
   estimate or an edit of `design.md` does not make it stale).
4. Run `A view <slug>`. The page now shows Build: the steps (choosing one shows it in the figure), the order list
   and the files. The user can click through the whole run on it.

**Gate 4.** `A plan` has marked the build proposed. End with one short summary: what was designed, the total
against the budget, the costs left out of it (`costNotes`), orders A and B if there are two, any failed or
flagged checks, any whole-product gate that fails (`A system`) and each risk the design accepts, whether
`A package` wrote `production/` or what it refused on (for example a PCB with no Gerbers, because `cad/pcb.mjs`
isn't written, its audit has errors or `A verify` has not passed: `A accept` refuses the build stage for the same,
and while `production/` holds other files than there are now, which `A status` shows as `○ production/ (stale)`:
run `A package` again),
and the one change that would cut cost or risk the most. For a board, say what "Proving a board" says to tell the
user, and that `pcb/order/` holds it ready to order by hand, after the user's OK, never by you. For made parts, run
`A handoff <slug>` again first (an edit since gate 3 removed `fab/order/`), and say the same of `fab/order/`. Nothing
gets ordered. Ask whether to accept the build (`A accept <slug>`, which marks the run done) or change something, then
ask what felt wrong: that is how the pipeline gets better.

## Proving a board: `A verify`

`A verify <slug>` asks whether the board works, as far as we can tell before a fab makes it. It runs the layers
below in order (the read-back only on files from a passing audit, the firmware only once the read-back has passed,
the order files only once every layer that holds back the board has: the KiCad cross-check and the user's own
firmware do not), prints one line per layer (what it checked, its first errors and what
to do) and ends with one word. For the keypad it takes about a minute, most of it the firmware.

1. **PCB audit.** The audit `A pcb` runs (intent, fit and DRC, stage 1 move 6), on the board built again. A
   board with a Pico and no keys is held to what the Pico's pins are for: no supply or control pin on ground, and
   no 5 V (VBUS, VSYS) on any pin but VBUS, VSYS and 3V3_EN. Board code that reads anything but what it is handed
   and the modules it imports by a path relative to it (a file through `node:fs` or `process.getBuiltinModule`,
   a module by its absolute path, a CommonJS module) is not run, since an edit there would not show; each module
   it loads is in the fingerprint, however its path is written.
2. **Read-back.** gerbonara and shapely (Python, not our writer) read the very files in the zip and the `.d356`,
   rebuild the copper and hold the netlist it makes to the one `design.json` means, and each feature to the rules
   the audit used. It fails an OPEN; a SHORT, where a pad meant to be joined to nothing, such as the Pico's VBUS, is
   a net of its own; a pad with no copper, or one a later object eats into; a mask opening short of a pad or open
   over a track; a track, pad or via under its size, or two nets too close; a file whose name and
   `%TF.FileFunction%` disagree, or that holds a statement a fab's CAM applies and our writer never writes (step and
   repeat, mirroring, a macro); an outline that is not exactly one closed loop where `board.json` has it.
3. **Read-back self-test.** A cut round a key's pad, a sliver across a key's socket and one from VBUS through VSYS
   to GND, each put into a copy of the files where the board has something to put it on: the read-back must fail
   each, and pass an unchanged copy.
4. **Firmware** (a board with key sockets and a Pico). CircuitPython 10.3.1 and KMK boot the board's own firmware
   (the `code.py` `A pcb` wrote) on an emulated Pico (rp2040js), each GPIO wired to what the read-back's netlist
   joins it to. Every key and every pair of keys is pressed and must type its own keycodes and let go, and with no
   key pressed nothing may be typed.
5. **Firmware self-test.** A key's GPIO joined to ground and, with two keys or more, two keys swapped and two keys'
   GPIOs joined, each put into that netlist: each must make a key come out wrong.
6. **Your firmware** (only when `firmware/code.py` is the user's own; the board's is then `code.sprue.py`). The
   user's code runs after the board's on the same copper, and the line says what each key types. It fails only when
   the code cannot be run (too large for the Pico's drive) or does not start, a key reads held or does not let go,
   or no key types anything. That is the code's fault, not the board's: it is marked ⚑ and the board is VERIFIED
   without it.
7. **KiCad DRC** (once the read-back finds no errors; a second opinion that does not hold back the board). The
   board is rebuilt in KiCad from the zip alone (pads from the flashes with a `%TO.P`, vias, holes, tracks, the pour
   as the copper the files hold, never refilled), and KiCad's own DRC runs on it with our rules, then with each fab
   profile's numbers and the fab's own KiCad rule file (Aisler's official one, kicad-druid's for JLCPCB and PCBWay,
   fetched once at a pinned commit into `~/.cache/sprue/kicad`), each with a canary rule that must fire, so a rule
   file KiCad drops is said, not taken for a pass, and a probe of each condition in the fab's file, so a rule KiCad
   skips (a condition it cannot compile) is named. A violation counts as an error unless KiCad calls it a warning.
   KiCad's IPC-D-356 of the rebuilt board is diffed with ours (positions in mm), and a track joining two nets, a
   track whose removal cuts its net, the pour grown over a pad and copper at the edge, each put into a copy, must
   each be reported as an error. It needs KiCad's Python (`pcbnew`, KiCad 7.0.11 tested; `SPRUE_KICAD_PYTHON` names
   it when it is not found); without it the rule files are not fetched, the rebuild still runs (a pour that joins
   two nets is a failure on its own), the line says not run, and the board is VERIFIED without it. With a KiCad that
   is found but cannot run the check (another version's `pcbnew`), the line says so: report it. A file the rebuild
   cannot hold yet (a slot, a square-ended draw, a clear object over a pad or track) stops it, and the line says the
   rebuild stopped, not that KiCad disagreed. A failure is marked ⚑ (KiCad's DRC disagreeing with ours, KiCad's
   netlist differing from ours, a rebuild our reader could not finish, or a fault the check missed; its what-to-do
   says which), so read `pcb/kicad.json` before ordering.
8. **Order files.** The zip for each fab profile the board passes (JLCPCB, PCBWay, OSH Park, Aisler), in that fab's
   own file names and drill format, each read back as the board's own zip was. Then it writes `pcb/order/`. It
   fails when `bom.json`'s PCB line and `design.json` do not give one board: another thickness in each, a thickness
   other than the 1.6 mm every fab profile was checked for, a thickness that is not a number of mm, or other than 2
   layers. The PCB line it reads is the one whose file is the board's zip (else the first that names no file), so a
   switch plate ordered as a PCB is not held to the board's thickness.

The last line is one of three:

- **VERIFIED** (exit 0): every layer that holds back the board passed, and `products/<slug>/pcb/order/` is
  written. A layer that does not (the KiCad DRC, a `firmware/code.py` of the user's own) is named in brackets on
  that line when it failed or did not run.
- **FAILED** (exit 1): a layer found a fault. Don't order the board. Read that layer's errors and the fix it
  prints, change `cad/pcb.mjs` or `design.json` (an edit of the design: `edit.md`), then run `A verify` again. A
  self-test that fails means the check misses faults on this board, so its pass means nothing: report it.
- **UNVERIFIED** (exit 2): a layer could not run. That is not a pass. A product with no `cad/pcb.mjs` exits 2 as
  well, with nothing to verify.
  - The read-back needs Python 3.12 or newer with gerbonara and shapely at their pins. Without them it prints the
    line that installs them in a venv of their own,
    `python3 -m venv --clear ~/.cache/sprue/venv && ~/.cache/sprue/venv/bin/python -m pip install --no-deps -r <skill folder>/pipeline/pcb/requirements.txt`,
    which works where pip may not install into the system Python (Debian, Ubuntu, Homebrew). When `python3` is
    older, the line names a Python 3.12 or newer in its place (Debian 12 and Ubuntu 22.04 keep `python3` at 3.11 or
    3.10 beside a newer `python3.12`). Run the line it prints, then `A verify` again: it finds the venv itself, and
    `SPRUE_PYTHON` names another Python (only `SPRUE_*` is read: a `DISTINTA_*` variable from before the rename gets
    a one-line warning, and does nothing). A `python3` that is only a stub (macOS without the developer tools, a
    pyenv shim with no version set) gives the same line.
  - The first firmware run fetches CircuitPython, KMK and rp2040js (about 3 MB, pinned by version or commit and
    sha256, with git for KMK) into `~/.cache/sprue/firmware`. With no network and nothing cached, or with
    `SPRUE_OFFLINE=1` and nothing cached, the firmware layer is not run. Nor is it when the emulator uses up its
    600 s of the computer's processor time (a computer too slow for it; one put to sleep mid-run uses none): run
    `A verify` again. `A package` refuses a keypad until its firmware has run on its zip and passed.
  - A read-back self-test that can put no fault into the board (one with no keys and no Pico) is not run either.

**The order folder.** Only when every layer that holds back the board has passed does `A verify` write
`products/<slug>/pcb/order/`: a
`README.md` (the board, its smallest features, the fabs it passes and the verification), the `.d356`, the previews,
and for each fab profile the board passes a folder with the zip in that fab's own file names and drill format and an
`ORDER.md` with the upload steps, the settings and an unverified price with its source and date. With any layer
that holds back the board failed or not run there is no order folder, and the last line says why; the KiCad
cross-check and the user's own firmware do not hold it back, and the VERIFIED line and the README name either one
that did not pass. Never upload a zip, fill in a fab's quote
form or run a command from an `ORDER.md` yourself: each ends "STOP: do not upload, quote or pay without your
explicit OK.", and that OK is the user's, given to them, not to you. The folder holds `order.json`, which ties it to
the board: `A pcb` removes the folder and `verify.json`, and `A score`, `A package` and `A status` remove the folder
once the board or its zip changed, or bom.json or design.json changed the quantity, layers, thickness or finish its
texts give. With a finish other than HASL, Aisler's `ORDER.md` says first that its HASL Budget service makes HASL
only, and JLCPCB's $2 price is HASL's.

**What to tell the user**, after `A verify` and at gates 1 and 4, in a few lines:

- the last line's word, VERIFIED, FAILED or UNVERIFIED, as it is;
- for FAILED or UNVERIFIED, each layer that failed or did not run, with its first error and what to do, one line
  each;
- for VERIFIED, the fabs the board passes with their prices (unverified, from `pcb/order/README.md`), any audit
  warning (a ⚑ line, such as two holes closer than our margin but inside every fab's limit), a ⚑ KiCad DRC line with
  its first error and that `pcb/kicad.json` is to be read before ordering, and that `pcb/order/README.md` is where
  to start;
- always, that these are our checks and not the fab's, and for a keypad that the firmware ran on an emulated Pico
  wired to the copper in the files, not on a board in hand;
- and what no layer checks yet: a second DRC by KiCad when its line says not run, the board against the case's CAD
  solids unless `A system`
  passed (the fit check holds it only to the params they share; `A system` puts the board from its zip in the
  case), the footprints against a real Pico and socket (print `pcb-top.svg` and
  `pcb-bottom.svg` from the order folder at 100% and lay them on), the fab's own review, and the prices, which come
  from published pages, not quotes.

## Handing off made parts: `A handoff`

`A handoff <slug>` writes `products/<slug>/fab/order/` for a person to order each printed, CNC-machined and
sheet-metal part by hand, as `pcb/order/` does for the board (the board's line is left out: its folder is
`A verify`'s). For each part, a folder named by its line's id holds the one file to upload (the STL of a print, the
STEP of a CNC or sheet-metal part, byte for byte as `A cad` exported it, named `<slug>-<stem>`) and an `ORDER.md`:
what the checks flag about the part, the file and its sha256, how many to order (with orders A and B), what to
choose in the shop's form, what its viewer should show (the size Sprue measured, and the same read as inches or
centimetres), what Sprue checked and did not, Sprue's price with its basis word for word or why it has none, and the
shops, each with a person's steps to the cart and what its pages say, with their URLs and the date they were read.
For a part a shop prices, "In Italy, in euros" converts its cart at `pipeline/fx.json`'s ECB rate and gives a low and
a high figure (one, where they meet), where it can, from inside the EU and from outside it (the EU's €3 duty and €2 handling fee per item, Italy's
22% VAT, but no fee on a JLC3DP cart priced from its quote whose shipping `shippingVia` says goes by EuroPacket,
counted as shipping DDP, the duty with 22% VAT at both ends; the quote's shipping (for a cart at a print service's rate, for `request.json`'s region), or "before
shipping" where it counts none; nothing over
€150 from outside the EU, and never the courier's own fee); the README has a row a cart. A cart priced from a shop's
quote lands by where its shop ships from and the VAT its quote records (a total with VAT as read for an address in
Italy where `shopQuote.readFor` records it; where it records none, as read for Italy, or from a seller in another EU
country whose parcel may ship from there as read for Italy or that country, as its words say; Craftcloud's as not saying, as the partner
that makes the part may be on either side of the border, unless every part of its cart is priced from a quote saying
the country the partner ships from, `shopQuote.shipsFrom`, all in the EU or all outside it, from two countries outside
it as a parcel from each, each with its own €150 line and items; a Craftcloud line riding
in another shop's parcel is read by its own quote's country alone), with the shipping `catalog.json` records for
the shop counted as the shipping to Italy. From a partner in a country with a trade agreement or customs union with
the EU (`PREFERENTIAL` in `landed.ts`, from DG Trade's table of agreements in place), the low figure from outside is
the lower of the one through IOSS and the one without it, where the parts, taken as made there and declared in full
(H1) with the preference claimed, pay their preferential rate in place of the €3 (counted as nothing), the €2 fee and
VAT on import on everything still paid, a price or shipping that does not say whether it holds VAT taken as not
holding it; not where a price or the shipping holds VAT, or a line riding along from a shop outside the EU has its VAT
charged at checkout (its price holds it, or its shop's IOSS collects it whatever its price says, as JLC3DP's does),
which from outside the EU is collected through IOSS, nor where another cart shows the same seller doing so, as Sprue
takes a seller in IOSS to use it on all its parcels up to €150.
A part with no price still gets its folder: its `ORDER.md` is how it gets one. The folder's `README.md` lists the
parts, which ones share a cart, and what is not in it; `order.json` ties it to the files it was written from.

It refuses, exit 1, and takes away a folder of an earlier run, while a line of `bom.json` can't be read, a check
fails, a part file is not a current export of `cad/` (or is a link, or not the bytes `A cad` wrote, as
`fab/build.json` records them, or its STL is not one closed body of the volume its line prices), the whole product
fails its check, two lines name one file, a line id can't be a folder name, a part has no material (or a sheet part
no thickness) or no whole number to order (in all, and in order A when the quote splits it), or `quotes.json` is not
of the files as they are (with no `catalog.json`, `A quote <slug>` writes it: `A all` skips the quote then). It does
not need the quote to price every line, nor any gate accepted. Text from `bom.json` and `checks.json` goes into its
files on one line, with no link or heading of its own. Where the quote leaves a made part unpriced (`A quote`,
`A status`, `A accept`, `A pick`), it says that `A handoff` writes the part's `ORDER.md` to get a shop's price, or, for
a line `A handoff` would refuse as written (an id that can't be a folder, no file or one not exported from `cad/`, no
material, a sheet part with no thickness), what to fix first; `A package` says the same of every made part.

`A status`, `A score`, `A package` and `A all` remove the folder once it is out of date: once the folder `A handoff`
would write now differs from it (a part file, the quantity, a pin, the quote, a check, the shops), `A handoff` would
refuse now, a file in it was changed by hand, or a file it was made from can't be read. `A cad` always removes it. A file the user puts in it is no reason, but nothing of theirs belongs
there. Never upload a file, fill in a shop's form or follow an `ORDER.md`'s steps yourself: each ends "STOP: do not
upload, quote or pay without your explicit OK.", and that OK is the user's, given to them, not to you. Some shops are
for a person only (their `ORDER.md` says so: Xometry's terms ban agents); Protolabs and Hubs are left out for the same
reason.

## Sharing a design: `A publish`

There is no gallery yet. `A publish <slug>` prints what an entry of the product would hold, for the user to read
before anything is shared; it uploads nothing, needs no account, writes nothing in the product or the repo and runs
none of the product's code. It sends the design's sources: `request.json`, `design.json`, `design.md`, `bom.json`,
the code and data under `cad/` (`.py`, `.mjs`, `.js`, `.ts`, `.json`, any depth), `figure.mjs`, `rules.ts` and the
licence the product is under (one file, sent as `LICENSE`), each by its size and sha256. It leaves out what a run
makes again (`fab/`, `pcb/`, `previews/`, the figure, the checks, the page, the firmware `A pcb` writes), the
prices and offers (`entry.json` sums the cost instead), `reference/`, the history, the shots, the gates' state and
hidden files, and lists any other file as not sent, a link among them ("a link: not sent, and no claim is read
through it"). `entry.json` gives the title, the brief, the stage, the licence, which of Sprue's gates printed it,
what this product's own runs say of it, each claim as one word (`passes`, `fails`, `stale`, `not run`,
`unreadable`; the board in its own: `verified`, `failed`, `unverified`, `stale`, `not verified`), the cost and how
old its prices are, what Sprue can't check in it, and flags for a product for children or one with a camera or
microphone. The checks are counted as `A check` last wrote them; every other claim is held to the files as they are
now, so a record of an earlier design says `stale`, and the score is a pass only when `score.json` says so and the
whole-product check, the seeded faults and the quote are of these files and pass, the quote being the one `score.json`
was scored on (after `A quote` alone the score is `stale`: run `A all`). A record that is a link lends no
claim, and a score that rests on one is `unreadable`. The records' own words, which can name files or quote
`catalog.json`, are printed for the user and never go in `entry.json`.

It refuses, exit 1, a source (the licence too) with what looks like an email address, a phone number, a home folder's
path or a key, token or password (a password in a link too), naming the file and line with the text masked; a source
that is not UTF-8 text; a `firmware/code.py` that `pcb/board.json` shows `A pcb` did not write for this board, or that
was changed after (hand-written firmware could do anything on a builder's computer; it is never sent, since a builder's
`A pcb` writes it again, and with no `pcb/` it is only noted); a module the sent code imports that the bundle doesn't
send, read from the code itself (not its comments or strings) and from `pcb/drc.json` while that is of the board now
(an earlier one asks for `A pcb` again); an `import()` or `require()` whose path is made when the code runs, by a
template or by adding to a string (a method named `import` or the file's own `require` is no load); a link where a
source, `cad/`, `firmware/` or the licence goes; and a product without `request.json`, `design.json` or `bom.json`. The
scan reads phone numbers as the US, Italy (`0039 06 …` too), France, Germany, Switzerland, Austria and the UK write
them, with or without a word for one (a French landline, an Italian `347 12 34 567` and a run of digits only after one:
`Tél. fixe :`, `Handy-Nr.:`, `Chiamami al`, `Phone #:`, Markdown's `**Phone:**`, a table's `| Phone |`, a WhatsApp
link's `?phone=`, `PHONE = 3331234567`), and under a key (`"phone": "…"`), and a password in a Markdown table, under a
typed name (`WIFI_PASSWORD: str = "…"`), as `psk="…"`, a passphrase under any pass name that is not the pass's own id
(`OTA_PASS = "purple-monkey-dishwasher"`), or as the default after an environment read (`os.getenv("PW", "…")`). In
code, an address in a comment, a docstring or a string (as the lexer reads it, past a `${…}` over lines too) counts
whatever its domain, unless both its sides are names the code uses elsewhere (`pose@tool.offset`). It lets through
where a secret is kept (`OCTOPART_API_KEY`, `$env:X`, `CIRCUITPY/settings.toml`, `~/.zshrc`, `op://…`, `sprue quote`,
`export X=$(gh auth token)`, `WPA2-PSK`; a command that sets one is refused), what is no one's: a Raspberry Pi's
`pi@<host>.local` and `/home/pi`, a home folder's placeholder (`/home/$USER`, `%USERNAME%`), a drive's label under
`/media`, an image at `@2x`, part numbers, footprint, value, battery-cell and byte lists, dates and times, sizes and
angles, a sum after `cell =`, a matrix product (`R@np.array(…)`, `pts@self.to_world`) in code, a filter's or a
machining pass's name (`low-pass`, `contour_pass = "contour-6mm-flat"`) and a design token's id or style (`colorToken =
"accent-blue-500"`, `accentToken = "#16a34a"`). Say what to fix, and never print the masked text in full. No scan finds
a name or an address written in prose: it prints the brief, but not `design.md`, so ask the user to read both,
`design.md` in their editor. `--out <dir>` writes the files it scanned and `entry.json` to a new or empty folder
outside the product, the skill and any git work tree, for the user to look through; nothing is sent from there either.

**Build reports.** A user who built one of the skill's examples (`macropad`, `ponder`) can say how it went in the
build-report form on Sprue's GitHub, which the Build tab links to with the product filled in: whether it works,
what they had to fix and on which part, what it cost, the hours, how the quote compared and photos. It is public:
tell them to leave out names, addresses and order numbers and to crop faces, children, rooms and parcel labels from
photos. Never fill in or send the form for them.

## After a change

Rerun what the current stage has, not more:

- **In stage 1** (no offers yet): `A cad <slug>` if a made part changed (it reruns `A system` too), then `A validate`, `A check` and
  `A figure <slug> --draft`. There is no quote, so there is nothing for `A diff` to show yet.
- **In stage 2** (no offers yet either): `A cad <slug>` if a made part or the board changed (it reruns `A system`
  too), then `A inspect <slug>`, which proposes the stage, drafting or declined, once everything passes: never
  `A propose <slug> inspect` while the run is at Inspect.
- **From stage 3 on**: `A all <slug>` reruns the code stages in order (the figure when `figure.mjs` exists, the
  checks, the inspection, sourcing, the quote, the plan, the score), refreshes `explorer.json` and the page, and
  records a history entry; `A diff <slug>` then says what moved. It skips sourcing and the plan while there is no
  `catalog.json`, doesn't rebuild the CAD (run `A cad` first), and proposes nothing past a stage that isn't
  accepted. While the quote is still open it writes `build-plan.md` ahead of its gate, so the page shows a Build
  section marked as made ahead: stage 4 makes it again once the quote is accepted.

Then reopen the earliest stage the change touched with `A propose <slug> <stage>`: that sends every later stage
back to drafting. `design` for the parts list (a part swapped for another before Inspect is accepted, and after it
unless the swap is like for like), the figure or a part on its own; `inspect`, from stage 3 on, for a reshape
within the design or `cad/_system.py` (at Inspect, `A inspect` proposes it); `source` for the order, and from stage
3 on for a like-for-like swap (same size, shape and connections), unless `A all` then finds the whole product
fails, which makes it a change of the design (`edit.md` and `swap.md` say which for each change). A pick changes
only the pin and needs no new check: reopen `source` if it was accepted. `A accept`, `A decline` and `A propose`
also rewrite the page, so its stages and what it says to type stay true.
