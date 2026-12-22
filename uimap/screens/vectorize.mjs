import { sleep } from '../helpers.mjs'

export const GROUP = { id: 'vectorize', order: 40, title: 'Vectorize' }

const visible = (locator) => locator.filter({ visible: true }).first()
/** `exact` matters in the paths list, where "Path 1" is also in the names of its row's buttons. */
const button = (page, name, exact = false) => visible(page.getByRole('button', { name, exact }))
const slider = (page, nth) => page.locator('aside input[type=range]').filter({ visible: true }).nth(nth)

/** The pinned button reads "Tracing…" (or stays short for a clean) while a run is going. */
const idle = (page) =>
  page.waitForFunction(
    () => {
      const shown = [...document.querySelectorAll('.canvas-ui button')].filter((b) => b.offsetParent)
      return !shown.some((b) => /^\s*Tracing…/.test(b.innerText)) && /\d+ nodes?/.test(document.body.innerText)
    },
    null,
    { timeout: 60_000 },
  )

/** Waits out the re-trace a setting starts: it begins after a short debounce. */
const retraced = async (page) => {
  await button(page, /^Tracing…/)
    .waitFor({ timeout: 2_000 })
    .catch(() => {})
  await idle(page)
  await sleep(500)
}

/** Picks an example on the empty Vectorize tab. */
const pick = async (page, name) => {
  await page.getByRole('button', { name: new RegExp(`^${name} (SVG|PNG)`) }).click()
}
const open = async (page, name) => {
  await pick(page, name)
  await idle(page)
  await page.getByRole('button', { name: /^ΔE/ }).waitFor()
}

/** The view modes are a segmented control or, in a narrow column, a drop-down. */
const view = async (page, name) => {
  const picker = page.getByRole('main').getByRole('combobox').filter({ visible: true })
  if (await picker.count()) {
    await picker.first().click()
    await page.getByRole('option', { name }).click()
  } else await visible(page.getByRole('main').getByText(name, { exact: true })).click()
}

/** Clicks the traced half of the split view at a fraction of the (square) picture. */
const clickTraced = async (page, fx, fy, options) => {
  const pane = await visible(page.getByText('Traced', { exact: true }))
    .locator('..')
    .boundingBox()
  const size = Math.min(pane.width, pane.height) * 0.88
  await page.mouse.click(
    pane.x + pane.width / 2 + (fx - 0.5) * size,
    pane.y + pane.height / 2 + (fy - 0.5) * size,
    options,
  )
}

const section = async (page, title) => {
  const head = button(page, title)
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click()
  await head.evaluate((el) => el.scrollIntoView({ block: 'start' }))
}

/** Lets a trace run and drops its result, so the busy state stays on screen. */
const holdTraces = (page) =>
  page.evaluate(() => {
    const Real = window.Worker
    window.Worker = class extends Real {
      constructor(...args) {
        super(...args)
        this.addEventListener('message', (e) => {
          if (e.data?.type !== 'progress' || e.data.progress.fraction > 0.75) e.stopImmediatePropagation()
        })
      }
    }
  })

const upload = async (page, name, mimeType, text) => {
  const chooser = page.waitForEvent('filechooser')
  await button(page, /^No logo to vectorize/).click()
  await (await chooser).setFiles({ name, mimeType, buffer: Buffer.from(text) })
}

export const SCREENS = [
  { id: 'vectorize-empty', title: 'No image yet', path: '/vectorize' },
  {
    id: 'vectorize-tracing',
    title: 'Tracing',
    path: '/vectorize',
    note: 'Right after an image is loaded, and again after every changed setting.',
    setup: async (page) => {
      await holdTraces(page)
      await pick(page, 'Petals')
      await page
        .getByRole('main')
        .getByText(/^\d+%$/)
        .filter({ visible: true })
        .first()
        .waitFor()
      await sleep(1200)
    },
  },
  {
    id: 'vectorize-traced',
    title: 'Traced, original beside it',
    path: '/vectorize',
    setup: (page) => open(page, 'Petals'),
  },
  {
    id: 'vectorize-laptop',
    title: 'Traced on a small laptop',
    path: '/vectorize',
    viewport: 'laptop',
    setup: (page) => open(page, 'Nebula'),
  },
  {
    id: 'vectorize-best',
    title: 'Best settings found',
    path: '/vectorize',
    note: 'After Find best settings: five candidates, scored against the image.',
    setup: async (page) => {
      await open(page, 'Petals')
      await button(page, /^Find best settings/).click()
      await visible(page.getByText('Best for this image')).waitFor({ timeout: 60_000 })
      await retraced(page)
    },
  },
  {
    id: 'vectorize-difference',
    title: 'Where the trace differs',
    path: '/vectorize',
    note: 'The Difference view, also one click on the ΔE number.',
    setup: async (page) => {
      await open(page, 'Petals')
      await page.getByRole('button', { name: /^ΔE/ }).click()
      await page.mouse.move(765, 520)
    },
  },
  {
    id: 'vectorize-overlay',
    title: 'Trace over the original',
    path: '/vectorize',
    setup: async (page) => {
      await open(page, 'Petals')
      await view(page, 'Overlay')
    },
  },
  {
    id: 'vectorize-nodes',
    title: 'Editing the nodes of a shape',
    path: '/vectorize',
    setup: async (page) => {
      await open(page, 'Petals')
      await page.keyboard.press('a')
      await clickTraced(page, 0.62, 0.7)
    },
  },
  {
    id: 'vectorize-download',
    title: 'Download options, two shapes selected',
    path: '/vectorize',
    note: 'The menu beside Download, with a selection to write alone.',
    setup: async (page) => {
      await open(page, 'Petals')
      await clickTraced(page, 0.62, 0.7)
      await page.keyboard.down('Shift')
      await clickTraced(page, 0.5, 0.28)
      await page.keyboard.up('Shift')
      await button(page, /download options/i).click()
      await page.getByRole('menu').waitFor()
    },
  },
  {
    id: 'vectorize-markers',
    title: 'Placing region markers',
    path: '/vectorize',
    note: 'One marker keeps the overlap of two circles as a shape of its own.',
    setup: async (page) => {
      await open(page, 'Petals')
      await section(page, /^Region markers/)
      await button(page, 'Place markers').click()
      await clickTraced(page, 0.43, 0.62)
      await retraced(page)
    },
  },
  {
    id: 'vectorize-palette',
    title: 'Editing the palette',
    path: '/vectorize',
    note: 'Flat art only: the colors the trace is allowed to use.',
    setup: async (page) => {
      await open(page, 'Doodle')
      await button(page, /^Edit palette/).click()
      await retraced(page)
    },
  },
  {
    id: 'vectorize-strokes',
    title: 'Line art traced as strokes',
    path: '/vectorize',
    setup: (page) => open(page, 'Sketch'),
  },
  {
    id: 'vectorize-empty-cut',
    title: 'Threshold that leaves nothing',
    path: '/vectorize',
    note: 'The Mono threshold was dragged below the ink, so only the paper is left.',
    setup: async (page) => {
      await open(page, 'Sketch')
      await slider(page, 0).fill('10')
      await retraced(page)
    },
  },
  {
    id: 'vectorize-color',
    title: 'Color and background options',
    path: '/vectorize',
    setup: async (page) => {
      await open(page, 'Nebula')
      await section(page, /^Color & background/)
      await visible(page.getByRole('switch', { name: /background/i })).click()
      await retraced(page)
    },
  },
  {
    id: 'vectorize-clean-svg',
    title: 'An SVG, cleaned instead of traced',
    path: '/vectorize',
    setup: (page) => open(page, 'Bloom'),
  },
  {
    id: 'vectorize-edits-at-risk',
    title: 'Setting changed after a hand edit',
    path: '/vectorize',
    note: 'A re-trace would drop the edit, so it waits for a click.',
    setup: async (page) => {
      await open(page, 'Petals')
      await visible(page.getByRole('button', { name: /^Delete/, exact: false }).and(page.locator('button'))).click()
      await slider(page, 0).fill('80')
      await button(page, /discard edits/).waitFor()
    },
  },
  {
    id: 'vectorize-failed',
    title: 'A file that cannot be read',
    path: '/vectorize',
    note: 'A broken SVG: the reason in the status bar, and a question whether to report it.',
    setup: async (page) => {
      await upload(
        page,
        'broken.svg',
        'image/svg+xml',
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0 L</svg',
      )
      await visible(page.getByText(/Could not (vectorize|read)/)).waitFor()
    },
  },
  {
    id: 'vectorize-info',
    title: 'What a setting does',
    path: '/vectorize',
    note: 'Behind the (i) beside every setting.',
    setup: async (page) => {
      await open(page, 'Petals')
      await button(page, 'What does Region detail do?').click()
      await page
        .getByRole('dialog')
        .getByText(/nodes$/)
        .first()
        .waitFor()
    },
  },
  {
    id: 'vectorize-how',
    title: 'How it works',
    path: '/vectorize',
    note: 'Every stage of the tracer, run on the loaded image.',
    setup: async (page) => {
      await open(page, 'Petals')
      await button(page, 'How it works').click()
      await page.getByRole('dialog').getByText('Detected edges').waitFor({ timeout: 30_000 })
    },
  },
]

export const FLOWS = [
  {
    id: 'vectorize-png-to-svg',
    title: 'From a PNG to an SVG file',
    persona: 'Nora',
    goal: 'Turn a generated PNG into a clean SVG without choosing any setting.',
    steps: [
      { screen: 'vectorize-empty', do: 'Drops a PNG, or picks an example' },
      { screen: 'vectorize-tracing', do: 'Waits; nothing to press' },
      { screen: 'vectorize-traced', do: 'Compares the two halves, presses Find best settings to be sure' },
      { screen: 'vectorize-best', do: 'Keeps the winner and opens the download menu' },
      { screen: 'vectorize-download', do: 'Picks SVG' },
    ],
  },
  {
    id: 'vectorize-check-and-fix',
    title: 'Check a trace and repair it by hand',
    persona: 'Karl',
    goal: 'Find where the trace is off, then correct a region and a node.',
    steps: [
      { screen: 'vectorize-traced', do: 'Clicks the ΔE number in the status bar' },
      { screen: 'vectorize-difference', do: 'Reads the hot spot, opens Region markers' },
      { screen: 'vectorize-markers', do: 'Marks the overlap, then presses A and selects a shape' },
      { screen: 'vectorize-nodes', do: 'Moves a node, later changes Smoothing' },
      { screen: 'vectorize-edits-at-risk', do: 'Decides between the edit and the new setting' },
    ],
  },
  {
    id: 'vectorize-line-art',
    title: 'Line art as strokes in fixed colors',
    persona: 'Dev',
    goal: 'Get stroked paths in exactly the colors of the brand.',
    steps: [
      { screen: 'vectorize-empty', do: 'Loads the line drawing' },
      { screen: 'vectorize-palette', do: 'Takes over the palette and types the hex values' },
    ],
  },
]
