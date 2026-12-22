import { example, sleep, tab } from '../helpers.mjs'

export const GROUP = { id: 'sheet', order: 60, title: 'Icon sheet' }

const seen = (locator) => locator.filter({ visible: true }).first()
const button = (page, name) => seen(page.getByRole('button', { name }))
const card = (page, n) => page.locator('.scene-card').nth(n)
const footer = (page, text) => seen(page.locator('footer', { hasText: text }))

/** Picks one of the bundled sheets and waits for its icons. */
async function sheet(page, name) {
  await button(page, new RegExp(`^${name}`)).click()
  await card(page, 0).waitFor()
}

/** Waits for the caption reader, which renames the icons a moment after they appear. */
const named = (page, name) =>
  page.waitForFunction(
    (want) => [...document.querySelectorAll('.scene-card input')].some((i) => i.value === want),
    name,
    { timeout: 60_000 },
  )

const start = async (page) => {
  await button(page, /^Trace \d+/).click()
  await button(page, /^Stop/).waitFor()
}

async function trace(page) {
  await start(page)
  await page.getByRole('button', { name: /^Stop/ }).first().waitFor({ state: 'detached', timeout: 60_000 })
}

/** Lets the first few icons trace and holds the rest, so a run can be looked at half way. */
async function hold(page, after) {
  let n = 0
  await page.route(/trace\.worker/, (route) => (n++ < after ? route.continue() : sleep(30_000)))
}

const boxes = (page) => button(page, /^Sheet$/).click()

/** The rail section with this heading, opened and scrolled into view. */
async function section(page, name) {
  const head = button(page, new RegExp(`^${name}`))
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click()
  await head.evaluate((el) => el.scrollIntoView({ block: 'start' }))
}

/** Opens the nth icon, gives its first shape another color and goes back to the grid. */
async function recolor(page, n) {
  await card(page, n).getByRole('button').first().click()
  await button(page, 'Done').waitFor()
  const well = page.locator('main input[type=color]').last()
  await well.waitFor({ state: 'attached' })
  await well.evaluate((el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '#d02020')
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await sleep(1200)
  await button(page, 'Done').click()
}

/** A white page with nothing drawn on it. */
async function blankSheet(page) {
  const png = await page.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 800, height: 800 })
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 800, 800)
    return c.toDataURL('image/png').split(',')[1]
  })
  await page.locator('main input[type=file]').setInputFiles({
    name: 'blank-page.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  })
  await page.getByText(/no icons found/i).waitFor()
}

export const SCREENS = [
  {
    id: 'sheet-empty',
    title: 'First visit, no sheet',
    path: '/sheet',
    note: 'The tab before anything is loaded.',
  },
  {
    id: 'sheet-found',
    title: 'Icons found and named',
    path: '/sheet',
    note: 'Right after a sheet is loaded; the names were read from its captions.',
    setup: async (page) => {
      await sheet(page, 'Weather')
      await named(page, 'sun')
    },
  },
  {
    id: 'sheet-tracing',
    title: 'Tracing',
    path: '/sheet',
    note: 'Half way through a run: some icons are done, some tracing, some queued.',
    setup: async (page) => {
      await hold(page, 5)
      await sheet(page, 'Travel')
      await start(page)
      await footer(page, /\b5 traced/).waitFor()
    },
  },
  {
    id: 'sheet-traced',
    title: 'All icons traced',
    path: '/sheet',
    note: 'The run is finished and the set can be downloaded.',
    setup: async (page) => {
      await sheet(page, 'Travel')
      await trace(page)
    },
  },
  {
    id: 'sheet-export',
    title: 'Download options',
    path: '/sheet',
    note: 'The Export section at the end of the rail.',
    setup: async (page) => {
      await sheet(page, 'Travel')
      await trace(page)
      await section(page, 'Export')
    },
  },
  {
    id: 'sheet-icon',
    title: 'One icon in the vectorizer',
    path: '/sheet',
    note: 'A click on an icon opens it with the full set of controls.',
    settle: 2500,
    setup: async (page) => {
      await sheet(page, 'Travel')
      await trace(page)
      await card(page, 4).getByRole('button').first().click()
      await button(page, 'Done').waitFor()
    },
  },
  {
    id: 'sheet-edited',
    title: 'An icon edited by hand',
    path: '/sheet',
    note: 'The card says so, and Re-trace all leaves the icon as it is.',
    setup: async (page) => {
      await sheet(page, 'Weather')
      await trace(page)
      await recolor(page, 1)
      await seen(page.getByText('edited', { exact: true })).waitFor()
    },
  },
  {
    id: 'sheet-boxes',
    title: 'Checking the split',
    path: '/sheet',
    note: 'The Sheet view: every box the splitter found, one of them selected.',
    setup: async (page) => {
      await sheet(page, 'Weather')
      await named(page, 'rainbow')
      await boxes(page)
      await seen(page.locator('[aria-label*="wind"]')).click()
    },
  },
  {
    id: 'sheet-draw',
    title: 'Drawing a missing box',
    path: '/sheet',
    note: 'In Draw mode a drag on the sheet adds a box.',
    setup: async (page) => {
      await sheet(page, 'Weather')
      await named(page, 'rainbow')
      await boxes(page)
      await button(page, /^Draw$/).click()
      const paper = await page.locator('main img').first().boundingBox()
      const at = (x, y) => [paper.x + paper.width * x, paper.y + paper.height * y]
      await page.mouse.move(...at(0.22, 0.05))
      await page.mouse.down()
      await page.mouse.move(...at(0.78, 0.14), { steps: 5 })
    },
  },
  {
    id: 'sheet-grid',
    title: 'Split as a grid',
    path: '/sheet',
    note: 'Grid cuts the sheet into equal cells instead of looking for icons.',
    settle: 900,
    setup: async (page) => {
      await sheet(page, 'Weather')
      await named(page, 'rainbow')
      await boxes(page)
      await button(page, /^Grid$/).click()
      await seen(page.getByText('Gutter', { exact: true })).waitFor()
    },
  },
  {
    id: 'sheet-resplit',
    title: 'Traces dropped by a new split',
    path: '/sheet',
    note: 'Traces whose icon is still there are kept; the rest can be taken back.',
    settle: 900,
    setup: async (page) => {
      await sheet(page, 'Weather')
      await trace(page)
      await button(page, /^Grid$/).click()
      await seen(page.getByRole('button', { name: 'Undo', exact: true })).waitFor()
    },
  },
  {
    id: 'sheet-options',
    title: 'Names and trace settings',
    path: '/sheet',
    note: 'Further down the rail.',
    setup: async (page) => {
      await sheet(page, 'Weather')
      await named(page, 'rainbow')
      await section(page, 'Names')
    },
  },
  {
    id: 'sheet-dark-paper',
    title: 'White icons, traced',
    path: '/sheet',
    note: 'A sheet of white icons on dark paper, after the paper is removed.',
    setup: async (page) => {
      await sheet(page, 'Smart home')
      await trace(page)
    },
  },
  {
    id: 'sheet-stopped',
    title: 'Stopped part way',
    path: '/sheet',
    note: 'After Stop: the finished icons stay, the others are untraced.',
    setup: async (page) => {
      await hold(page, 5)
      await sheet(page, 'Travel')
      await start(page)
      await footer(page, /\b5 traced/).waitFor()
      await button(page, /^Stop/).click()
      await button(page, /trace/i).waitFor()
    },
  },
  {
    id: 'sheet-nothing',
    title: 'Nothing found on the sheet',
    path: '/sheet',
    note: 'The image has no artwork the splitter can see.',
    setup: blankSheet,
  },
  {
    id: 'sheet-failed',
    title: 'Icons that could not be traced',
    path: '/sheet',
    note: 'The tracer failed on some icons.',
    setup: async (page) => {
      let n = 0
      await page.route(/trace\.worker/, (route) => (n++ < 13 ? route.continue() : route.abort()))
      await sheet(page, 'Travel')
      await trace(page)
      await footer(page, /failed/).waitFor()
      await seen(page.getByText(/worker failed|could not be traced$/i)).scrollIntoViewIfNeeded()
    },
  },
  {
    id: 'sheet-loaded-logo',
    title: 'With a logo on the other tabs',
    path: '/preview',
    note: 'The logo already loaded can be split as a sheet.',
    setup: async (page) => {
      await example(page, 'Bloom')
      await tab(page, 'Icon sheet')
      await button(page, /loaded image/i).waitFor()
    },
  },
  {
    id: 'sheet-dark',
    title: 'Icons found, dark theme',
    path: '/sheet',
    theme: 'dark',
    setup: (page) => sheet(page, 'Travel'),
  },
  {
    id: 'sheet-phone',
    title: 'Icons on a phone',
    path: '/sheet',
    viewport: 'phone',
    setup: async (page) => {
      await sheet(page, 'Travel')
      await trace(page)
      await page.evaluate(() => {
        for (const el of document.querySelectorAll('html, body, #root *')) el.scrollTop = 0
      })
    },
  },
  {
    id: 'sheet-phone-settings',
    title: 'Sheet settings on a phone',
    path: '/sheet',
    viewport: 'phone',
    note: 'The rail as a sheet over the icons.',
    setup: async (page) => {
      await sheet(page, 'Travel')
      await button(page, 'Settings').click()
      await page.getByRole('dialog', { name: 'Sheet settings' }).waitFor()
    },
  },
]

export const FLOWS = [
  {
    id: 'sheet-set',
    title: 'From one sheet to a set of SVGs',
    persona: 'Nora',
    goal: 'She has one picture with a set of icons from an image model and needs each icon as a file.',
    steps: [
      { screen: 'sheet-empty', do: 'Drops her picture, or picks an example sheet' },
      { screen: 'sheet-found', do: 'Checks that every icon is there, then starts the trace' },
      { screen: 'sheet-tracing', do: 'Watches the icons turn into SVGs' },
      { screen: 'sheet-traced', do: 'Presses Download zip' },
      { screen: 'sheet-export', do: 'Or picks PNGs too, further down the rail' },
    ],
  },
  {
    id: 'sheet-fix-split',
    title: 'Correcting the split',
    persona: 'Karl',
    goal: 'One box is wrong and one icon has none.',
    steps: [
      { screen: 'sheet-found', do: 'Switches to the Sheet view' },
      { screen: 'sheet-boxes', do: 'Selects a box, moves and resizes it, then switches to Draw' },
      { screen: 'sheet-draw', do: 'Drags a box around the missing icon' },
      { screen: 'sheet-grid', do: 'Or lets the sheet be cut into equal cells' },
    ],
  },
  {
    id: 'sheet-tune-one',
    title: 'Tuning a single icon',
    persona: 'Dev',
    goal: 'The set is fine except for one icon.',
    steps: [
      { screen: 'sheet-traced', do: 'Opens the icon' },
      { screen: 'sheet-icon', do: 'Changes its settings or nodes and presses Done' },
      { screen: 'sheet-edited', do: 'Sees which icon was changed by hand' },
      { screen: 'sheet-export', do: 'Downloads the zip' },
    ],
  },
]
