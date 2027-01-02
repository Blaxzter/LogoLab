import { sleep, tab } from '../helpers.mjs'

export const GROUP = { id: 'cleanup', order: 30, title: 'Cleanup' }

/** The visible button with exactly this name (the rail also has "Reset to original"). */
const button = (page, name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first()
const canvas = (page) => page.locator('.canvas-ui canvas').first()

/** Picks an example on Cleanup's own empty state, and waits until its pixels are on the canvas. */
const open = async (page, name) => {
  await page.getByRole('button', { name: new RegExp(`^${name} (SVG|PNG)`) }).click()
  await canvas(page).waitFor()
  await page.getByText('Loading image…').waitFor({ state: 'hidden' })
  await page.waitForFunction(() => (document.querySelector('.canvas-ui canvas')?.width ?? 0) > 0)
  // The studio fades in; a click before that makes Playwright scroll the rail about.
  await sleep(400)
}

const undoReady = (page) =>
  page.getByRole('button', { name: /^Undo/, disabled: false }).filter({ visible: true }).first().waitFor()

const autoRemove = async (page) => {
  await page.getByRole('button', { name: /^Auto-remove/ }).click()
  await undoReady(page)
}

/** Opens a section of the rail and brings it into view. */
const section = async (page, title) => {
  const head = page.getByRole('button', { name: title }).filter({ visible: true }).first()
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click()
  await head.evaluate((el) => el.scrollIntoView({ block: 'start' }))
}

/** Clicks the result at a fraction of the picture. */
const clickAt = async (page, fx, fy) => {
  const b = await canvas(page).boundingBox()
  await page.mouse.click(b.x + b.width * fx, b.y + b.height * fy)
}

const MODEL_HOST = /huggingface\.co|\.hf\.co/

export const SCREENS = [
  { id: 'cleanup-empty', title: 'No image yet', path: '/cleanup' },
  {
    id: 'cleanup-loaded',
    title: 'Image loaded, nothing removed',
    path: '/cleanup',
    setup: (page) => open(page, 'Petals'),
  },
  {
    id: 'cleanup-auto',
    title: 'Background removed in one click',
    path: '/cleanup',
    note: 'After Auto-remove: the original on the left, the cutout on the right.',
    setup: async (page) => {
      await open(page, 'Petals')
      await autoRemove(page)
    },
  },
  {
    id: 'cleanup-ai-busy',
    title: 'AI model downloading',
    path: '/cleanup',
    note: 'The first AI run fetches the model before it can start.',
    settle: 800,
    setup: async (page) => {
      // Never answered, so the wait stays on screen.
      await page.route(MODEL_HOST, () => {})
      await open(page, 'Nebula')
      await page.getByRole('button', { name: /^AI auto-remove/ }).click()
      await page
        .getByText(/^(loading|downloading|preparing)\b.*model/i)
        .first()
        .waitFor()
    },
  },
  {
    id: 'cleanup-ai-failed',
    title: 'AI model could not be loaded',
    path: '/cleanup',
    note: 'Offline, or the model host is blocked.',
    settle: 600,
    setup: async (page) => {
      await page.route(MODEL_HOST, (r) => r.abort())
      await open(page, 'Nebula')
      await page.getByRole('button', { name: /^AI auto-remove/ }).click()
      await page
        .getByText(/failed|could not|couldn’t/i)
        .first()
        .waitFor()
    },
  },
  {
    id: 'cleanup-by-color',
    title: 'One color removed everywhere',
    path: '/cleanup',
    note: 'By color also clears the enclosed gaps.',
    setup: async (page) => {
      await open(page, 'Orbit')
      await button(page, 'By color').click()
      await clickAt(page, 0.04, 0.04)
      await undoReady(page)
    },
  },
  {
    id: 'cleanup-markers',
    title: 'Placing keep and remove markers',
    path: '/cleanup',
    setup: async (page) => {
      await open(page, 'Orbit')
      await section(page, /^Guided markers/)
      await button(page, 'Remove').click()
      await clickAt(page, 0.04, 0.04)
      await undoReady(page)
    },
  },
  {
    id: 'cleanup-brush',
    title: 'Painting the original back',
    path: '/cleanup',
    note: 'The Restore brush, with its size shown as a ring.',
    setup: async (page) => {
      await open(page, 'Petals')
      await autoRemove(page)
      await section(page, /^Touch-up brush/)
      await button(page, 'Restore').click()
      const b = await canvas(page).boundingBox()
      await page.mouse.move(b.x + b.width * 0.1, b.y + b.height * 0.15)
      await page.mouse.down()
      await page.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.15, { steps: 8 })
      await page.mouse.up()
    },
  },
  {
    id: 'cleanup-edge',
    title: 'Refining the edge',
    path: '/cleanup',
    setup: async (page) => {
      await open(page, 'Petals')
      await autoRemove(page)
      await section(page, /^Edge refine/)
      await page.getByRole('button', { name: 'Apply feather' }).click()
      await section(page, /^Edge refine/)
    },
  },
  {
    id: 'cleanup-trim',
    title: 'Trimmed, compared as an overlay',
    path: '/cleanup',
    setup: async (page) => {
      await open(page, 'Petals')
      await autoRemove(page)
      await section(page, /^Trim & padding/)
      await page.getByRole('button', { name: /^Auto-trim/ }).click()
      await button(page, 'Overlay').click()
    },
  },
  {
    id: 'cleanup-fill',
    title: 'A solid color behind the cutout',
    path: '/cleanup',
    setup: async (page) => {
      await open(page, 'Petals')
      await autoRemove(page)
      await section(page, /^Background fill/)
      await page.getByRole('switch').filter({ visible: true }).last().click()
      await section(page, /^Background fill/)
      await button(page, 'Result').click()
    },
  },
  {
    id: 'cleanup-zoomed',
    title: 'Zoomed in, side by side',
    path: '/cleanup',
    setup: async (page) => {
      await open(page, 'Petals')
      await autoRemove(page)
      await button(page, 'Zoom in').click()
      await button(page, 'Zoom in').click()
    },
  },
  {
    id: 'cleanup-download-options',
    title: 'Download options',
    path: '/cleanup',
    setup: async (page) => {
      await open(page, 'Petals')
      await autoRemove(page)
      await button(page, 'Download options').click()
      await page.getByRole('menu').waitFor()
    },
  },
  {
    id: 'cleanup-back',
    title: 'Back from another tab',
    path: '/cleanup',
    note: 'The cutout is on every tab. On return the original, the cutout and the undo steps are all still here.',
    setup: async (page) => {
      await open(page, 'Petals')
      await autoRemove(page)
      await tab(page, 'Preview')
      await page.getByRole('heading', { name: 'Previews' }).waitFor()
      await tab(page, 'Cleanup')
      await canvas(page).waitFor()
      await undoReady(page)
      await sleep(300)
    },
  },
  {
    id: 'cleanup-small-svg',
    title: 'A 24 px SVG',
    path: '/cleanup',
    note: 'Worked on at 1024 px, so the cutout stays sharp. The rail says that a change turns it into a PNG.',
    setup: async (page) => {
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><rect width="24" height="24" fill="#fff"/><circle cx="12" cy="12" r="9" fill="#5b5bd6"/><path d="M8 12l3 3 5-6" stroke="#fff" stroke-width="2" fill="none"/></svg>'
      await page
        .locator('input[type=file]')
        .first()
        .setInputFiles({ name: 'check.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) })
      await canvas(page).waitFor()
      await sleep(700)
      await autoRemove(page)
    },
  },
  {
    id: 'cleanup-dark',
    title: 'Cutout in the dark theme',
    path: '/cleanup',
    theme: 'dark',
    setup: async (page) => {
      await open(page, 'Petals')
      await autoRemove(page)
    },
  },
  {
    id: 'cleanup-phone-tools',
    title: 'Tools on a phone',
    path: '/cleanup',
    viewport: 'phone',
    setup: async (page) => {
      await open(page, 'Petals')
      await button(page, 'Tools').click()
      await page.getByRole('dialog', { name: 'Tools' }).waitFor()
    },
  },
  {
    id: 'cleanup-phone-done',
    title: 'Background removed on a phone',
    path: '/cleanup',
    viewport: 'phone',
    note: 'The tool sheet closes to show the result; the bar says what happened.',
    settle: 500,
    setup: async (page) => {
      await open(page, 'Petals')
      await button(page, 'Tools').click()
      await page
        .getByRole('dialog', { name: 'Tools' })
        .getByRole('button', { name: /^Auto-remove/ })
        .click()
      await undoReady(page)
    },
  },
]

export const FLOWS = [
  {
    id: 'cleanup-one-click',
    title: 'Get rid of the background',
    persona: 'Nora',
    goal: 'Turn a generated PNG into a logo with a transparent background.',
    steps: [
      { screen: 'cleanup-empty', do: 'Drops the PNG in.' },
      { screen: 'cleanup-loaded', do: 'Clicks Auto-remove.' },
      { screen: 'cleanup-auto', do: 'Checks the cutout, then opens the download options.' },
      { screen: 'cleanup-download-options', do: 'Ticks Crop to content and downloads the PNG.' },
    ],
  },
  {
    id: 'cleanup-touch-up',
    title: 'Fix a cutout by hand',
    persona: 'Karl',
    goal: 'Bring back what was erased too much, and tidy the edge.',
    steps: [
      { screen: 'cleanup-auto', do: 'Zooms in to look at the edge.' },
      { screen: 'cleanup-zoomed', do: 'Opens Touch-up brush and picks Restore.' },
      { screen: 'cleanup-brush', do: 'Paints the lost part back, then opens Edge refine.' },
      { screen: 'cleanup-edge', do: 'Feathers the edge and trims the margin.' },
      { screen: 'cleanup-trim', do: 'Compares the result with the original.' },
    ],
  },
  {
    id: 'cleanup-ai-offline',
    title: 'The AI cutout does not load',
    persona: 'Nora',
    goal: 'Cut a logo out of a gradient background.',
    steps: [
      { screen: 'cleanup-loaded', do: 'Clicks AI auto-remove.' },
      { screen: 'cleanup-ai-busy', do: 'Waits for the download.' },
      { screen: 'cleanup-ai-failed', do: 'Reads what went wrong and tries again.' },
    ],
  },
]
