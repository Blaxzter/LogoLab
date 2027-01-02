import { example, sleep, start } from '../helpers.mjs'

export const GROUP = { id: 'responsive', order: 85, title: 'Phone, tablet and dark' }

/** The compact bar's button that opens the studio's controls, whatever the studio calls it. */
const controls = (page) =>
  page
    .locator('main')
    .getByRole('button', { name: /^(Tools|Trace|Sheet|(Trace |Sheet )?settings)$/i })
    .filter({ visible: true })
    .last()

const sheetOpen = (page) => page.locator('[role=dialog]:not([inert])')

/** Opens the controls and waits for the sheet to finish sliding in. */
async function openControls(page) {
  // The menu that led here is still sliding out; a click under it makes Playwright scroll the page.
  await sleep(500)
  await controls(page).click()
  await sheetOpen(page).waitFor()
  await sleep(400)
}

/** Closes whatever sheet is open; harmless when a control already closed it. */
async function closeSheet(page) {
  if (await sheetOpen(page).count()) await page.keyboard.press('Escape')
  await sleep(400)
}

/** Vectorize with an example, until the trace is in (the bar counts its paths). */
const traced = (name) => async (page) => {
  await start(name, 'Vectorize')(page)
  await page
    .locator('main')
    .getByRole('button', { name: /^Paths \(\d+\)/ })
    .waitFor({ timeout: 60_000 })
  await page
    .getByRole('button', { name: /^stop$/i })
    .filter({ visible: true })
    .waitFor({ state: 'hidden' })
}

/** Cleanup with Petals, its grey background removed in one tap. */
async function cutout(page) {
  await start('Petals', 'Cleanup')(page)
  await openControls(page)
  await page
    .getByRole('button', { name: /^Auto-remove/ })
    .filter({ visible: true })
    .click()
  await page.getByRole('button', { name: 'Undo', disabled: false }).filter({ visible: true }).waitFor()
  await closeSheet(page)
}

/** The Weather sheet with every icon traced. */
async function tracedSheet(page) {
  await page.getByRole('button', { name: /^Weather/ }).click()
  await page
    .getByRole('button', { name: /^Trace 12/ })
    .filter({ visible: true })
    .click()
  const stop = page.getByRole('button', { name: 'Stop' }).filter({ visible: true })
  await stop.waitFor()
  await stop.waitFor({ state: 'hidden', timeout: 120_000 })
  await page.locator('main').evaluate((el) => el.scrollTo(0, 0))
}

export const SCREENS = [
  {
    id: 'responsive-examples-phone',
    title: 'Example logos on a phone',
    path: '/preview',
    viewport: 'phone',
    note: 'After tapping "Try an example logo".',
    settle: 500,
    setup: async (page) => {
      await page
        .getByRole('button', { name: /example logo/i })
        .filter({ visible: true })
        .first()
        .click()
      await page.getByRole('dialog', { name: 'Example logos' }).waitFor()
    },
  },
  {
    id: 'responsive-cleanup-phone',
    title: 'Cutout on a phone',
    path: '/preview',
    viewport: 'phone',
    note: 'The background is gone; Tools and Download sit within thumb reach.',
    settle: 500,
    setup: cutout,
  },
  {
    id: 'responsive-cleanup-failed-phone',
    title: 'AI cutout failed on a phone',
    path: '/preview',
    viewport: 'phone',
    note: 'The AI model could not be downloaded.',
    settle: 500,
    setup: async (page) => {
      await page.route(/huggingface|hf\.co|\.onnx/, (route) => route.abort())
      await start('Petals', 'Cleanup')(page)
      await openControls(page)
      await page
        .getByRole('button', { name: /^AI auto-remove/ })
        .filter({ visible: true })
        .click()
      // The desktop status bar carries the message even where it is hidden.
      await page
        .getByText(/removal failed|could not/i)
        .first()
        .waitFor({ state: 'attached', timeout: 60_000 })
    },
  },
  {
    id: 'responsive-vectorize-phone',
    title: 'Traced on a phone',
    path: '/preview',
    viewport: 'phone',
    settle: 600,
    setup: traced('Petals'),
  },
  {
    id: 'responsive-trace-settings-phone',
    title: 'Trace settings on a phone',
    path: '/preview',
    viewport: 'phone',
    note: 'The whole Vectorize rail, in a bottom sheet.',
    settle: 300,
    setup: async (page) => {
      await traced('Petals')(page)
      await openControls(page)
    },
  },
  {
    id: 'responsive-paths-phone',
    title: 'Paths on a phone',
    path: '/preview',
    viewport: 'phone',
    note: 'Hide, recolor or delete a traced shape by thumb.',
    settle: 300,
    setup: async (page) => {
      await traced('Petals')(page)
      await page
        .locator('main')
        .getByRole('button', { name: /^Paths/ })
        .click()
      await sheetOpen(page).waitFor()
      await sleep(400)
    },
  },
  {
    id: 'responsive-export-phone',
    title: 'Live preview and download on a phone',
    path: '/preview',
    viewport: 'phone',
    note: 'The end of the Export page, below the list of sizes.',
    settle: 500,
    setup: async (page) => {
      await start('Bloom', 'Export')(page)
      await page
        .getByRole('button', { name: /^Download/ })
        .filter({ visible: true })
        .first()
        .scrollIntoViewIfNeeded()
    },
  },
  {
    id: 'responsive-menu-dark',
    title: 'Menu on a phone, dark',
    path: '/preview',
    viewport: 'phone',
    theme: 'dark',
    note: 'With a logo loaded, so it can be cleared from here.',
    settle: 500,
    setup: async (page) => {
      await example(page, 'Bloom')
      await page.getByRole('button', { name: 'Open menu' }).click()
      await page.getByRole('dialog', { name: 'Menu' }).waitFor()
    },
  },
  {
    id: 'responsive-editor-start-dark',
    title: 'Editor start screen on a phone, dark',
    path: '/editor',
    viewport: 'phone',
    theme: 'dark',
  },
  {
    id: 'responsive-sheet-dark',
    title: 'Traced icon sheet on a phone, dark',
    path: '/sheet',
    viewport: 'phone',
    theme: 'dark',
    settle: 500,
    setup: tracedSheet,
  },
  {
    id: 'responsive-previews-tablet-dark',
    title: 'Previews on a tablet, dark',
    path: '/preview',
    viewport: 'tablet',
    theme: 'dark',
    note: 'Scrolled to the website, browser tab and store scenes.',
    settle: 500,
    setup: async (page) => {
      await example(page, 'Bloom')
      await page.getByRole('heading', { name: 'Website on desktop' }).evaluate((el) => el.scrollIntoView())
    },
  },
  {
    id: 'responsive-vectorize-tablet-dark',
    title: 'Traced on a tablet, dark',
    path: '/preview',
    viewport: 'tablet',
    theme: 'dark',
    note: 'A tablet gets the phone layout with room for the whole toolbar.',
    settle: 600,
    setup: traced('Petals'),
  },
  {
    id: 'responsive-export-tablet-dark',
    title: 'Export on a tablet, dark',
    path: '/preview',
    viewport: 'tablet',
    theme: 'dark',
    settle: 500,
    setup: start('Bloom', 'Export'),
  },
  {
    id: 'responsive-landing-phone',
    title: 'Landing page on a phone, dark',
    path: '/',
    viewport: 'phone',
    theme: 'dark',
    settle: 2500,
  },
  {
    id: 'responsive-compare-phone',
    title: 'Comparison table on a phone, dark',
    path: '/compare',
    viewport: 'phone',
    theme: 'dark',
    note: 'The compare page, scrolled to its table.',
    settle: 400,
    setup: async (page) => {
      await page
        .getByRole('table')
        .first()
        .evaluate((el) => el.scrollIntoView({ block: 'center' }))
    },
  },
]

export const FLOWS = [
  {
    id: 'responsive-flow-phone',
    title: 'A logo from start to icon set, on a phone',
    persona: 'Nora',
    goal: 'Try the app on the sofa: load an example, cut it out, trace it and take the icons.',
    steps: [
      { screen: 'responsive-examples-phone', do: 'Taps Petals, then opens Cleanup from the menu.' },
      { screen: 'responsive-cleanup-phone', do: 'Has removed the background in Tools; opens Vectorize from the menu.' },
      { screen: 'responsive-vectorize-phone', do: 'Looks at the trace and opens its settings.' },
      {
        screen: 'responsive-trace-settings-phone',
        do: 'Changes a setting, taps Trace, then opens Export from the menu.',
      },
      { screen: 'responsive-export-phone', do: 'Scrolls to the live preview and downloads the zip.' },
    ],
  },
]
