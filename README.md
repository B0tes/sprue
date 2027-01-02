# Sprue

Describe a hardware product in chat; get back a design, CAD, a checked bill of materials priced with offers read
from real supplier pages, and a build plan.
Idea to RFQ. Part of Tobias's World idea lab.

## Install

You need [Claude Code](https://claude.com/claude-code) and Node 22.15 or newer. The CAD step also needs Python 3 with
build123d (`python3 -m pip install build123d==0.14.0`; on Homebrew Python, install it in a venv and start Claude Code from
there). Reading a board's files back (`sprue verify`) needs Python 3.12 or newer with gerbonara and shapely, in
a venv of their own that `sprue verify` finds by itself:
`python3 -m venv --clear ~/.cache/sprue/venv && ~/.cache/sprue/venv/bin/python -m pip install --no-deps -r ~/.claude/skills/sprue/pipeline/pcb/requirements.txt`
(where `python3` is older than 3.12, the name of a newer one, such as `python3.12`, in its place; `SPRUE_PYTHON`
names another Python to use). For a keypad it also runs the firmware on an emulated Pico, which needs git, and the network once, to fetch
CircuitPython, KMK and rp2040js into `~/.cache/sprue`. Figure screenshots need Chrome or Chromium (set `CHROME_PATH` if it isn't found).

One line installs it (and, run again, updates it):

```sh
curl -fsSL https://anatomy-2.vercel.app/install | sh
```

It fetches the zip the site serves and puts the skill in `~/.claude/skills/sprue`, replacing an older copy, and
removes `~/.claude/skills/distinta`, where it was installed under its old name. Then restart Claude Code and type
`/sprue`. To remove it: `rm -rf ~/.claude/skills/sprue ~/.claude/skills/distinta`.

`npx skills add B0tes/sprue -g -a claude-code` installs it too. Keep `-a claude-code`: without it the installer asks
which agents to install for and preselects your last answer, and if Claude Code isn't ticked, `/sprue` doesn't
appear. `npx skills update sprue` updates it.

## Use

A run has four stages, and you say yes before each next one starts:

1. **Design.** Claude works out the real numbers, the CAD, the bill of materials and the engineer checks of each
   part on its own, and draws the product as an interactive isometric figure. `products/<slug>/view.html` opens as
   soon as every part is drawn: hover a part to name it, press E to take it apart, use the arrow keys to walk the
   assembly steps. Then accept it, ask for an edit, or decline it. The page says what to type.
2. **Inspect.** The parts together, in one frame (below, "The whole product"): they fit, keep their gaps, stand
   up and do their job, with the checks of the parts together. Claude fixes what fails and inspects again, and asks
   you when a fix is yours to choose. The page shows the verdict, each problem, the risks the design accepts with
   their reasons, and what is not checked yet.
3. **Source.** Real offers from supplier pages and a quote that rounds up to packs and counts shipping. They show
   on the same page, under the design: pick another offer and watch the total move. Accept, swap a part, change a
   supplier, or edit the design.
4. **Build.** The build plan with its assembly steps, the order list as CSV and the fab files, in `production/`.
   A circuit board is proven first (`/sprue verify`, below), and only a verified one gets its files to order by
   hand. The page shows them too: choose a step and the figure shows it. Nothing gets ordered.

Sprue says up front what it can't check. No rule here reads mains power inside a product, a battery, soft goods
(fabric, foam, anything sewn) or a metal part made for it (machined, sheet metal, metal-printed). When the words of the
request, the design or the BOM name one, Sprue says so from the first command, at the design gate and on the page, with
what to do instead, so a run that passes every check is not mistaken for one that checked these. It reads words, so
Claude also says any it sees that the words miss.

```
/sprue a 3x3 USB macro keypad for my desk          stage 1: design it and open the figure
/sprue accept macropad                             accept the current stage and go on to the next
/sprue edit macropad make the case 2 mm taller     change the design, redraw the figure, rebuild the CAD
/sprue decline macropad too big for my desk        decline the current stage, with a reason
/sprue next macropad                               where the run is, and what it does next
/sprue status macropad                             the four stages, their files, and what's next
/sprue figure macropad                             redraw the figure and open the page
/sprue inspect macropad                            check the parts together, fixing what fails
/sprue bom macropad                                the bill of materials (with cost and shop once quoted)
/sprue bom macropad sw                             one line: every offer for the batch, with links
/sprue swap macropad ctrl SparkFun                 buy a line from another shop, or swap the part
/sprue supplier macropad                           the shops in the order, subtotals and shipping
/sprue verify macropad                             prove the board: audit, read-back, firmware, then the order folder
/sprue view macropad                               open the page: figure, design, inspection, offers and quote, plan
/sprue example macropad                            copy the finished keypad run into products/ here
/sprue publish macropad                            what a gallery entry of it would hold, printed: nothing is sent
```

Each run writes `products/<slug>/` in the current folder: the request, design numbers, CAD and its STL/STEP files
(and `fab/order/` once `sprue handoff` has written it: for each printed, CNC or sheet part the one file to upload
and an `ORDER.md` for a person to order it by hand), the figure (`figure.mjs`), the BOM, checks, offers, quote, build plan, `state.json` with where each stage stands,
for a product with a board `pcb/` with the Gerbers (and `pcb/order/` once `sprue verify` has passed them) and
for a keypad `firmware/`, `production/` with the order list and the fab files, and `view.html`, the one page that
shows it all. Ask for the whole run without stopping and it goes through all four stages, then asks once at the end.

Built one of the examples? Tell how it went in a [build report](https://github.com/B0tes/sprue/issues/new?template=build-report.yml):
whether it works, what you had to fix, what it cost. Reports are public, and with your OK one becomes a test case.

The command line behind the skill also runs on its own, with Node (and Python for `cad` and `verify`):
`~/.claude/skills/sprue/bin/sprue <command> <slug>` after installing (in this repo,
`skills/sprue/bin/sprue` or `npm run sprue -- <command> <slug>`). It is not on your PATH. It reads
`products/<slug>/` in the current folder, so copy an example there first:
`mkdir -p products && cp -R ~/.claude/skills/sprue/examples/macropad products/`, then
`sprue figure macropad` writes its page (it isn't shipped) and prints the path to open. Run it with no
arguments for the list of commands. Live DigiKey prices: set `DIGIKEY_CLIENT_ID` and `DIGIKEY_CLIENT_SECRET`, then
`sprue digikey <slug>`.

## The circuit board

A board is code too: `cad/pcb.mjs` places the parts from a footprint library whose every number names its source,
pours the ground, routes the nets and writes the silkscreen, reading its numbers from `design.json`. Two commands
turn it into files to order, and test how far those files can be trusted. Nothing is uploaded to, quoted by or
ordered from a fab: in every command, fetch refuses each fab's and shop's host and every order or payment call.

- `sprue pcb macropad` (Node only; `sprue cad` runs it too) builds the board and audits it: every footprint
  against its source, the nets against the circuit `design.json` means, the parts against the params the case is
  built from, and our DRC, at least as strict as the published 2-layer limits of JLCPCB, PCBWay, OSH Park and
  Aisler. With no errors it writes the Gerbers, drill files, a zip and the IPC-D-356A netlist to `pcb/`, previews
  to `previews/`, and for a keypad its firmware (`firmware/code.py`, KMK on CircuitPython, each key read on the GPIO
  the board wires it to).
- `sprue verify macropad` proves it, layer by layer (the firmware only on copper that read back clean, the order
  files only once every other layer that holds back the board passed; the KiCad cross-check does not):
  1. the audit again;
  2. a read-back: gerbonara and shapely, not our writer, read the very files in the zip and the netlist, rebuild the
     copper and hold it to the netlist `design.json` means and to the rules (opens, shorts, sizes, mask, drills,
     outline, the files' own statements);
  3. its self-test, a cut and two slivers put into copies of the files, each of which it must catch;
  4. for a keypad, the firmware on an emulated Pico (rp2040js) wired to the copper read back, with every key and
     every pair of keys pressed;
  5. its self-test: a key shorted to ground, two keys swapped and two keys joined, each of which it must catch;
  6. a zip for each fab the board passes, in that fab's file names and drill format, read back the same way.

  It ends VERIFIED, FAILED or UNVERIFIED (a layer that could not run, such as no Python for the read-back, is not
  a pass). Only VERIFIED writes `pcb/order/`: a README with the board, its smallest features and the verification,
  and per fab the zip and an `ORDER.md` with upload steps, settings and an unverified price, ending with a STOP line.
  The scorer and `sprue package` take the zip only once `sprue verify`'s read-back has passed with its self-test
  and, for a keypad, the board's firmware has passed on that zip with its self-test, and not after a firmware run on
  it failed.

These are our checks, not a fab's, and the firmware runs on an emulator, not on the board. With KiCad installed,
`sprue verify` also rebuilds the board in KiCad from the zip and runs KiCad's own DRC on it, with our rules and each
fab's (a second opinion, which does not hold back the board). Not checked yet: a second DRC without KiCad, and a real
Pico and socket on a 1:1 print, which the order README asks for before the first order.

## The whole product

Every part can pass on its own and the product still fail: a plug that hits the tray, a head that tips the stand
over, a grille behind a wall. `cad/_system.py` puts every part in one frame: the printed parts from their own CAD,
the board read from its Gerber zip, the bought parts as envelopes at their datasheet sizes (or at estimates the
design marks as such). `sprue system macropad`
(which `sprue cad` runs too; Python with build123d, trimesh, scipy, rtree and shapely, listed in
`skills/sprue/cad/requirements.txt`, and gerbonara for a board, installed with `--no-deps`) then checks it as one thing, from the solids rather than from the numbers in
`design.json`:

- **placed:** every BOM part is in the frame, as many as the BOM says;
- **overlap, contact, clearance:** no two parts share volume except the fits the design means, the parts meant to
  touch do, and every other pair keeps the design's minimum gap;
- **inside:** what goes inside the case is inside it;
- **stability:** each part's mass (volume times density, or the BOM's), the centre of mass, and the tilt and the
  push that tip it over, in each pose;
- **function:** sound gets out of each speaker, ports and camera views are clear, light reaches its window, and
  metal keeps off each antenna (ray casting).

Each gate runs again on a copy with a fault planted in it, and the check fails unless every gate catches its own.
A design may accept a known risk in `cad/_system.py` with its reason (a pose it may tip in, a probe short of its
share, two parts closer than the gap): the gate flags it and does not fail.

This is the Inspect stage. `sprue inspect macropad` runs the checks of the parts together (scope `assembly`) and
this check (again only when what it reads changed since its last run: the CAD, the board, design.json's params or a
BOM line; a pick of another shop, spares or a cost note does not count), prints the verdict and each problem, and
proposes the stage only when nothing fails. `sprue all` runs it after the checks, and the inspect gate and every
gate after it are refused while it fails. `sprue score` fails a product with made parts until `system.json` passes
on the files as they are. Not checked yet: electricity beyond the current the BOM's lines give, held to the supply, the power input (its rating, or what a USB-C source gives it)
or the USB port, the voltage each part says it runs from, held to a rail (`supply-voltage`), and what each rail a part puts out carries, held to what it gives (`rail-current`; no netlist across the parts), strength (no load analysis), materials (only printed parts carry one), heat, a drop, and fields beyond
keeping metal off an antenna (`research/system-testing.md` has the plan).

## Checking the checks

A check that passes everything proves nothing. `sprue faults macropad` breaks copies of the keypad in fifteen ways
listed in `reference/faults.json` (the Pico 0.5 mm higher, a boss 1 mm off its hole, a thin wall, tight switch
cutouts, two keys' GPIOs swapped, a board hole 1 mm off, a thin track, the base's STL copied over the lid's after
sprue cad, a missing cable, an unpriced Pico, a switch short, the Pico's current left out of its line, its line saying it runs from 1.8-3.6 V as a bare 3.3 V board would, the rubber
feet left out of the figure, a keycap drawn with NaN from a misspelt spec field), runs every gate on each copy and on a clean one, and counts a fault caught only by a problem the clean copy
does not have that names what it broke. The clean keypad's own problems must each be listed with why, or they
count as false alarms. The share caught and the false alarms go in `faults.json` and the score.

## The repo

| Path | What it is |
| --- | --- |
| `PLAN.md` | Goal, metric, backlog, supplier roadmap |
| `LOG.md` | One entry per daily run, newest first |
| `research/` | Supplier API research |
| `src/` | The site: one page about the skill, with a real run in the explorer (`src/lib/example.ts` picks which) |
| `skills/sprue/` | The skill: `SKILL.md`, `reference/` guides, `bin/sprue`, `pipeline/` (TypeScript on plain Node, with the PCB kit in `pipeline/pcb/`), `cad/build.py`, `viewer/` (the drawing's `figure.js`, the explorer, and the 3D view `model.js` on the view `pipeline/model.ts` reads from the product folder; three.js 0.186.1, MIT, in `viewer/vendor/three/`), and `kit/` (Anatomy's drawing kit, MIT, by Ryan) |
| `skills/sprue/examples/` | Finished runs (`macropad` and `ponder`), each with its CAD in `cad/` (the keypad's board too, `cad/pcb.mjs`) and its figure in `figure.mjs`; `products/` links here, so the command line run from the repo root sees them |
| `scripts/build-skill-zip.mjs` | Packs the skill into `public/sprue.zip` before each site build |
| `scripts/copy-figures.mjs` | Before each site build, writes each example's `view.html` (`sprue figure <slug> --draft`, or `sprue view <slug> --page` while it has no figure; the page is git-ignored) and copies it into `public/examples/`, with the 3D tab's model (`system.glb` and the view `model.ts` reads, `model.json`) and the vendored three.js (`public/vendor/three/`) |
| `scripts/vendor-three.mjs` | Vendors three.js for the 3D view: fetches npm's tarball of 0.186.1, holds it to npm's integrity hash and minifies six of its modules with the terser `package.json` pins, into `skills/sprue/viewer/vendor/three/`; with `--check` (CI runs it) it makes them again and fails if a byte differs |
| `.claude/skills/anatomy/` | Anatomy itself, vendored for working on this repo: its scripts (such as `scripts/lines.mjs`, the line-end check) check the figures. The skill doesn't need it; it ships the drawing kit in `skills/sprue/kit/` |
| `supabase/migrations/` | SQL migrations (waitlist) |

Run locally: `npm ci && npm run dev`. Env vars are in `.env.example`.

## Credit and license

Sprue is by Tobias and is MIT licensed (`skills/sprue/LICENSE`). It was inspired by
[Anatomy](https://skills.wheresryan.sh/anatomy) by Ryan: go check it out. The drawing kit in `skills/sprue/kit/` is
Anatomy's, bundled under its own MIT license with one change (its projection is right-handed, so a figure is not its
CAD's mirror image, and a lathe's hole is wound so its bore is open whichever way it points), and `skills/sprue/NOTICE`
lists those files and the change. Six modules of three.js 0.186.1, minified, are in `skills/sprue/viewer/vendor/three/`
under three.js's MIT license (copyright 2010-2026 three.js authors), with its `LICENSE` and how they were made.
