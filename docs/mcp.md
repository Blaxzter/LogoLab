# LogoLab MCP server

The tracer and the icon exporter, handed to a coding agent.

An image model gives you `icon.png`. Something has to turn that into an app icon:
a clean SVG, then favicons, PWA icons with a maskable pair, a real `favicon.ico`,
maybe a Tauri or Android or iOS set. Resizing the PNG gives you a blurry 16×16 and
no SVG. This server runs the app's own pipeline instead — the same segmentation
and curve fitting the Vectorize tab runs, the same icon geometry the Export tab
renders — over stdio, locally, with nothing uploaded.

```
   icon.png ──▶ inspect_icon ──▶ trace_icon ──▶ export_icons ──▶ public/
                     │                │              │
                     └── make_app_icons (all three) ─┘
```

## Install

Published as [`logolab`](https://www.npmjs.com/package/logolab). Needs Node ≥ 22.18;
no clone, no build, nothing global — `npx` fetches it and your client runs it.

```bash
# Claude Code, this project only  (writes .mcp.json)
npx -y logolab install
# …or for every project
npx -y logolab install --scope user
# …or through the CLI
claude mcp add logolab -- npx -y logolab

# Cursor  (writes .cursor/mcp.json)
npx -y logolab install --client cursor

# VS Code  (writes .vscode/mcp.json)
npx -y logolab install --client vscode

# Anything else: print the JSON and change nothing
npx -y logolab install --client print
```

`--dir <path>` installs into another project; `--name <name>` renames the server.
The app has the same thing behind a button: **Export → Do this from your editor**
(Cursor gets a one-click deeplink).

Check it without a client at all:

```bash
npx -y logolab try ./icon.png ./out
```

### As a skill instead (no MCP server)

The same tools as an [Agent Skill](https://agentskills.io): a `SKILL.md` that tells the
agent when to reach for LogoLab and runs `npx -y logolab@latest call <tool> key=value …`
from its shell. Nothing stays running and no tool schemas sit in the context until the
agent needs them.

```bash
# Claude Code: the plugin from this repo's marketplace
/plugin marketplace add Blaxzter/LogoLab
/plugin install logolab@logolab

# …or write the skill into a project (or --scope user for every project)
npx -y logolab install --skill

# any other agent that reads skills from a folder
npx -y logolab install --skills-dir <that folder>
npx -y logolab skill > SKILL.md      # or just print it
```

The CLI it uses works on its own too:

```bash
npx -y logolab tools                       # the tools; `tools trace_icon` lists one tool's inputs
npx -y logolab call make_app_icons image=icon.png outDir=. presets=pwa,favicon appName="My App"
npx -y logolab call split_icon_sheet sheet=sheet.png outDir=icons 'grid={"rows":3,"cols":4}' normalize=24
```

A value is JSON when it parses and a string otherwise; a comma list is an array; quote a
value with braces. `'{…json…}'`, `@args.json` or `-` (stdin) pass the whole input as JSON.
`call` refuses an input the tool does not have instead of dropping it — over MCP the client
reads the schema, from a shell nobody would notice the typo. Every reply is the same
summary + ```json block an MCP client gets: `call` connects a client to the server
in-process (`src/mcp/call.ts`), so there is no second CLI to drift from the tools.

The skill's text lives in `src/mcp/skill.ts` (what `install --skill` writes);
`plugins/logolab/skills/logolab/SKILL.md` is a copy, regenerated with
`node src/mcp/server.ts skill > plugins/logolab/skills/logolab/SKILL.md`.
`test/mcp-skill.test.ts` fails when they differ, and when a command the skill shows names
an input the tool does not have.

### From a checkout

A contributor wants their client running their working tree, not the release. The
same commands work with the entry point in place of the package, and `install`
notices which way it was started and writes the matching config:

```bash
node src/mcp/server.ts install     # writes {"command":"node","args":["…/src/mcp/server.ts"]}
pnpm mcp:try public/examples/petals.png ./out
```

TypeScript runs directly there (Node's type stripping), so there is still no build
step in the loop. `pnpm mcp:build` compiles [`packages/mcp`](../packages/mcp) when
you want to test the thing that actually ships.

### WebP inputs

The optional `sharp` decoder is an *optional peer* and is NOT installed with the
package — it pulls a platform-specific libvips binary that dwarfs the server (an
install goes 30 MB → 47 MB) for a format most callers never pass. If you need it:
`npm install sharp`. PNG, JPEG, GIF, BMP and SVG need nothing.

## Tools

### `make_app_icons` — the one that does the job

Trace, then export. Give it the image and where to put the icons.

```jsonc
{ "image": "art/icon.png", "outDir": "public", "presets": ["pwa"], "appName": "Acme" }
```

### `trace_icon` — just the SVG

Vectorizes to a clean, editable SVG (real region shapes and fitted curves — not an
embedded bitmap, not a pixel outline). Writes next to the source unless you pass
`out`. Reports paths / nodes / colours and the decisions it made.

### `export_icons` — collections from an existing logo

Takes an SVG (best: every size is rendered analytically, so a 16px favicon is
*drawn*) or a raster, and writes one or more collections.

| preset | what lands where |
| --- | --- |
| `pwa` | `public/` — favicon PNGs + `favicon.ico`, apple-touch, 192/512, maskable pair, `manifest.webmanifest`, `<head>` snippet |
| `favicon` | `public/` — the 16/32/48 set, `favicon.ico`, apple-touch, snippet |
| `web` | `public/` — the full catalogue, Windows tiles included |
| `tauri` | `src-tauri/icons/` — what `tauri icon` generates: PNGs, `icon.ico`, `icon.icns`, Windows Store logos |
| `electron` | `build/` — `icon.icns`, `icon.ico`, `build/icons/*.png` (electron-builder's layout) |
| `android` | `res/mipmap-*/` — launcher, round and adaptive foreground at every density, the v26 XML, the 512 Play icon |
| `ios` | `AppIcon.appiconset/` — every iPhone/iPad size + 1024 marketing icon + `Contents.json`, forced opaque |
| `extension` | `icons/` — 16/32/48/128 + the MV3 manifest fragment |

Plus `sizes: [64, 300]` for anything else, and `appearance` for the card:
`background`, `shape`, `radiusPct`, `paddingPct`, `scale`, `tintColor`, `invert`.
The default is deliberately nothing: full-bleed, transparent, no padding — a
generated icon already *is* the icon. Ask for a background and padding to get the
studio's card look.

Some files can't be transparent: **apple-touch** (iOS draws alpha as black), the
**maskable** pair, the iOS set, the Play icon and the Android adaptive foreground.
They take `appearance.opaque`, which has its own `background` and `paddingPct`. The
favicons and the "any" PWA icons keep `background`, so one call gives you both:

```jsonc
{ "image": "logo.svg", "outDir": ".", "presets": ["pwa"],
  "appearance": { "opaque": { "background": "#f3ece0", "paddingPct": 12 } },
  "themeColor": "#f3ece0", "startUrl": "/" }
```

Without a colour (in `opaque` or in `background`), one is picked from the logo: the
logo's own ground if it sits on one (border ring and all four corners opaque),
otherwise white or black, whichever contrasts more with the ink. A full-bleed rounded
tile counts as the mark, not as a ground. The reply and `logolab-icons.md` say which
colour was used and why.

`themeColor`, `backgroundColor` and `startUrl` go into the manifest and the `<head>`
snippet. Both colours default to the opaque fill, and the scope is `startUrl`'s
directory. Every export also reports enclosed see-through areas (a window left
transparent shows the taskbar through the icon), and so does `inspect_icon`.

Maskable and adaptive icons raise the padding to their own floor. Android
keeps only the centre **72dp of 108dp** — a circle of ~66% diameter — and art that
fills its box sits at the box's half *diagonal*, so those targets are full-bleed
with the mark clamped inside that circle. Same numbers as the UI: both renderers
read `iconLayout` from `src/lib/export/iconSpec.ts`.

### `split_icon_sheet` — a grid of icons on one canvas

What models actually return for "a set of icons". Detects the tiles (grid or free
layout), crops each with the sheet's own paper colour, and traces each with its own
plan — a one-ink glyph goes mono (one clean shape), a shaded badge goes colour.
Caption text is detected and *reported*, but not read: OCR is browser-only, so the
tab names icons from captions and this names them by position — or by `names`.

It is built for an icon SET, which a single trace is not:

```jsonc
{ "sheet": "sheets/nav.jpg", "outDir": "src/icons", "grid": { "rows": 2, "cols": 4 },
  "names": ["home", "search", "settings", "fit-screen", "undo", "redo", "share", "help"],
  "normalize": 24, "ink": "currentColor" }
```

- **`grid: { rows, cols }`** says what the layout is. Everything in a cell is one
  icon, however far apart its pieces — a dashed curve, four corner brackets, a
  dashboard of four rectangles. Auto-detection groups by gap, and no gap joins
  pieces 100px apart while keeping icons 60px apart; with a hint the gap question
  is never asked. In a free layout `row`/`col` are `-1`, not stale numbers.
- **`names`** in reading order (row-major, top-left first) become the file names.
- **`normalize: 24`** refits every icon into `0 0 24 24`, centred, with `inset` units
  clear (default a twelfth of the box: 2, as Lucide draws), rounded to two decimals,
  stroke widths scaled along. `trace_icon` takes the same two.
- **One ink.** Tiles are probed one by one, and a JPEG reads `#010101` on one tile and
  `#000000` on the next. A tile whose ink is the sheet's ink under noise is written in
  the sheet's, and an ink a hair off pure black or white is snapped to it. `ink` names
  the paint outright — a hex, or `currentColor` for a set that follows the text colour.
- **Transparent tiles.** `removeBackground` defaults to ON here (the sheet tab's
  default too); `false` keeps each tile's paper as a rectangle under the ink.
- **No orphans.** Each run writes `logolab-sheet.json` and removes what a previous run
  with the same prefix wrote and this one did not — a free-layout run's `t-09`…`t-14`
  after the 2×4 re-run. Only files the manifest lists; a `limit`ed run is a preview and
  removes nothing. `removed` in the report says what went.
- `strokes`, `strokesOnly`, `layering`, `detail`, `smoothing`, `despeckle`, `fidelity` pass through to
  every tile, so a line-art sheet traces as strokes in one call instead of one
  `trace_icon` per kept crop.
- `inkThickness` is reported per tile (the stroke weight the mono planner measured,
  in crop px) whether or not the tile was traced as strokes.
- **`separateShapes: true`** writes one `<path>` per shape (an outline with its own
  holes) under a `<g>` per colour, so each shape can be selected alone in an editor.
  Shapes that touch stay together. Off by default, since it makes the file about 2%
  larger; `trace_icon` takes it too.
- **`quiet: true`** returns the per-icon summary alone, without the JSON block.

### `inspect_icon` — what would happen

Size, format, transparency, and the plan the tracer would use, without tracing.

## The decisions it makes for you

Every tool takes the same overrides (`mode`, `gradients`, `flattenOnto`,
`removeBackground`, `detail`, `smoothing`, `despeckle`, `fidelity`; the tools that write
an SVG also `ink`, `normalize`/`inset`, `separateShapes` and `quiet`; `trace_icon` and `make_app_icons`
also `search`) and reports what it chose, so an agent can overrule one thing without
hand-tuning the rest:

- **colour vs mono** — the ink probe counts distinct inks. One ink on paper traces
  mono: one shape, a fraction of the nodes, no anti-alias slivers. Light ink on dark
  paper flips the cut (`invert`) instead of tracing the paper around a hole.
- **gradients** — probed from the pixels. Flat art traces flat; real ramps become
  real SVG gradients.
- **resolution** — flat art traces at 2048 (crisp corners, sub-pixel edges), gradient
  art at 1024 (the segmentation merge is superlinear). `detail: "high"` lifts the flat
  cap to 4096.
- **enlargement** — a small mono source is upscaled before tracing, because its
  anti-aliasing encodes sub-pixel coverage a pixel-lattice tracer cannot otherwise use.
- **checked, not trusted**: with `search` (on by default since 0.9.0), the choices the
  request leaves on auto (mono or colour, gradients on or off) are each traced and scored
  against the image in ΔE, and the probes' pick stays unless another is clearly closer. A
  forced `mode` or `gradients` is kept. The report lists every candidate's score. The
  candidates trace in parallel on worker threads, so with cores to spare it takes about
  twice as long rather than once per candidate (on one or two cores, nearer the sum);
  `search: false` keeps the probes' pick untested. Tracing side by side also costs memory:
  a `detail: 'high'` search peaks 130–190 MB higher than one candidate at a time (two
  candidates, ~250–360 MB → ~440–490 MB). `LOGOLAB_SEARCH_THREADS=1` runs them one after
  another in the server's own thread, for a tight memory limit or a benchmark that already
  runs one process per core.

## Layout

```
src/mcp/
  server.ts     tool definitions + the CLI (serve / install / try)
  trace.ts      auto-plan → traceTile (the app's own tile pipeline)
  render.ts     icon composition → resvg (the canvas renderer's headless twin)
  presets.ts    the collections, as data
  export.ts     render every size once, write the collection
  image.ts      decode in / encode out (PNG · resvg · sharp for WebP)
  icns.ts       the Apple container
  install.ts    write the client config
  sheet.ts      detect → crop → trace, per tile
```

Shared with the app rather than reimplemented: `src/lib/trace` (the tracer),
`src/lib/sheet` (tile planning, detection, cropping), `src/lib/export/iconSpec.ts` (icon
geometry, manifest, `.ico`). Tests: `test/mcp-icons.test.ts` (geometry + containers,
measured on rendered pixels) and `test/mcp-server.test.ts` (the protocol, over the
SDK's in-memory transport).

## Limits

- **Input**: PNG, JPEG, WebP, GIF, BMP, SVG. WebP needs the optional `sharp`
  decoder — `pnpm install` in the checkout brings it.
- **No OCR**: caption naming on sheets is browser-only (`tesseract.js`).
- **No AI cutout / upscale**: `removeBackground` here is the tracer's background
  layer, not the RMBG matting model in the app.
