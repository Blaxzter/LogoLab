# uimap

Every screen of an app on one zoomable canvas, taken from the running app instead of redrawn, with
the ways people move through it and what a review found.

    node tools/uimap/capture.mjs --dir dist                   # record every screen of a build
    node tools/uimap/build.mjs                                # → .uimap/site, a folder of static files
    node tools/uimap/serve.mjs .uimap/site 5710               # look at it

`capture.mjs web-login` records only the screens whose id contains the argument.

To compare two builds, record both under a name and build with `--compare`:

    node tools/uimap/capture.mjs --dir ../old/dist --label before
    node tools/uimap/capture.mjs --dir dist --label after
    node tools/uimap/build.mjs --label after --compare before

A screen that looks different then carries both pictures; the viewer switches between them for the
whole canvas or slides between them on one screen.

`build.mjs --pack` bundles pictures and pages into two files per group, for a host that limits how
many files a site may have. That is how the map is published as a Claude artifact.

## The two halves

`tools/uimap` knows nothing about LogoLab. It needs `playwright-core`, `sharp` and an installed
Chromium (`npx playwright-core install chromium`). To map another app, copy this folder and write a
config; [`uimap/`](../../uimap) is LogoLab's:

| File | What it holds |
| --- | --- |
| `config.mjs` | Title, viewports, where builds go, and the lists below |
| `screens/*.mjs` | One file per area: `GROUP`, `SCREENS`, `FLOWS` |
| `review.json` | Findings and the paths a review walked |

A screen is a recipe that gets a fresh browser into one state:

```js
{ id: 'preview-logo', title: 'With a logo', path: '/preview',
  viewport: 'phone', theme: 'dark',            // optional: desktop and light otherwise
  note: 'After choosing an example.',          // optional
  setup: async (page) => { /* Playwright steps */ } }
```

Recipes act on visible roles and names, so one that breaks usually means a person can no longer do
it either. A flow is `{ id, title, persona, goal, steps: [{ screen, do }] }`. A finding points at
its element with `target`, a Playwright selector; the recorder measures where that is.

## The format

`site/atlas.json` is all the viewer reads, so any other recorder can write it and any other viewer
can draw it:

- `uimap`: the format's version, `1`. `title`, `recorded`, `revision`, `compare: { before, after }`.
- `groups`: `{ id, title, x, y }`. `screens`: `{ id, group, title, note, route, viewport, theme, w, h, x, y }`
  in CSS pixels, `t` (place on the thumbnail sheet), `changed: { share, box }` when it looks different
  from the earlier recording, `marks: { <finding id>: [x, y, w, h] }`.
- `flows`: as above. `findings`: `{ id, severity, kind, status, title, what, why, fix, suggestion, reason, code, screen }`,
  `status` one of `fixed`, `open`, `declined`. `paths`: `{ title, persona, result, clicks, shortest, notes }`,
  with `pathsNote` above them (when they were walked).
- `thumbs`: `{ scale, width, height }` of `thumbs.webp`.

Beside it, by screen id: `shots/<id>.webp`, `before/<id>.webp` for a changed screen, and
`screens/<id>.html`, the frozen page: its real markup and styles without its scripts, which is why
text stays sharp and selectable at any zoom. With `packed` set, the same content sits in
`packs/<group>.json` (`shots`, `before`: base64 by screen id) and `packs/<group>-pages.json`
(`screens`, and the `assets` they show).

## What a frozen page is not

It does not run. Hover states, animation and anything drawn by a script after the recording are
missing, `<canvas>` becomes a picture, and styles from another origin cannot be read.
