import { example, tab } from '../helpers.mjs'

export const GROUP = { id: 'export', order: 70, title: 'Export' }

const sidebar = (page) => page.getByRole('complementary').first()
const download = (page) => page.getByRole('button', { name: /download .*zip/i })

/** Export's own empty state lists the examples in the panel itself, so one click loads one. */
async function pick(page, name) {
  await page
    .getByRole('main')
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .click()
  await download(page).waitFor()
  // Clicking a card can scroll the page to reach it; the recording starts at the top.
  await page.getByRole('main').evaluate((el) => el.scrollTo(0, 0))
}
const loaded = (name) => (page) => pick(page, name)

/** Loads a raster, traces it, and comes back to Export with the traced logo. */
async function traced(page) {
  await pick(page, 'Petals')
  await tab(page, 'Vectorize')
  await page
    .getByRole('main')
    .getByText(/\d+ paths? · /)
    .first()
    .waitFor({ timeout: 45_000 })
}

export const SCREENS = [
  {
    id: 'export-empty',
    title: 'No logo yet',
    path: '/export',
    note: 'Opening Export before a logo is loaded.',
  },
  {
    id: 'export-ready',
    title: 'Icon set ready to download',
    path: '/export',
    note: 'A logo is loaded; the Web essentials preset is on.',
    setup: loaded('Aurora'),
  },
  {
    id: 'export-everything',
    title: 'Everything selected',
    path: '/export',
    note: 'After the Everything preset.',
    setup: async (page) => {
      await pick(page, 'Aurora')
      await page.getByRole('button', { name: 'Everything' }).click()
      await page.getByRole('main').evaluate((el) => el.scrollTo(0, 0))
    },
  },
  {
    id: 'export-none',
    title: 'Nothing selected',
    path: '/export',
    note: 'Every size is switched off, so there is nothing to download.',
    setup: async (page) => {
      await pick(page, 'Aurora')
      const on = page.getByRole('main').getByRole('listitem').getByRole('switch', { checked: true })
      while (await on.count()) await on.first().click()
    },
  },
  {
    id: 'export-options',
    title: 'Bundle options',
    path: '/export',
    note: 'Further down: the manifest and the HTML snippet, with the preview still in view.',
    setup: async (page) => {
      await pick(page, 'Aurora')
      await page.getByRole('heading', { name: 'Bundle options' }).scrollIntoViewIfNeeded()
      await page.getByRole('main').evaluate((el) => el.scrollTo(0, 700))
    },
  },
  {
    id: 'export-styled',
    title: 'Dark circle card',
    path: '/export',
    note: 'The sidebar changes every icon: white line art on a dark circle.',
    setup: async (page) => {
      await pick(page, 'Outline')
      await sidebar(page).getByRole('button', { name: '#14161c' }).click()
      // Shape is a row of three icon buttons: rounded, circle, square.
      const shape = sidebar(page).getByText('Shape', { exact: true }).locator('xpath=ancestor::div[2]')
      await shape.getByRole('button').nth(1).click()
      await page.mouse.move(700, 60)
    },
  },
  {
    id: 'export-brand',
    title: 'Naming the icon set',
    path: '/export',
    note: 'The name goes into the manifest, the README and the file name.',
    setup: async (page) => {
      await pick(page, 'Aurora')
      await page.getByRole('main').getByRole('textbox', { name: 'App name' }).fill('Aurora Labs')
    },
  },
  {
    id: 'export-transparent',
    title: 'White line art without a card',
    path: '/export',
    note: 'Apple and maskable icons must be opaque, so they get a ground the mark reads on.',
    setup: async (page) => {
      await pick(page, 'Outline')
      await sidebar(page).getByRole('button', { name: 'Transparent' }).click()
      await page.mouse.move(700, 60)
    },
  },
  {
    id: 'export-small-logo',
    title: 'A logo too small for the large icons',
    path: '/export',
    note: 'A 48 px PNG: the preview card says so and offers Vectorize.',
    setup: async (page) => {
      const png = await page.evaluate(() => {
        const c = document.createElement('canvas')
        c.width = c.height = 48
        const ctx = c.getContext('2d')
        ctx.fillStyle = '#e0559a'
        ctx.arc(24, 24, 22, 0, 7)
        ctx.fill()
        return c.toDataURL('image/png').split(',')[1]
      })
      await page
        .getByRole('main')
        .locator('input[type="file"]')
        .setInputFiles({ name: 'small.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
      await page.getByText(/look soft/).waitFor()
    },
  },
  {
    id: 'export-agent',
    title: 'Setting up an AI agent',
    path: '/export',
    note: 'From the card under the preview.',
    setup: async (page) => {
      await pick(page, 'Aurora')
      await page
        .getByRole('main')
        .getByRole('button', { name: /AI agent/ })
        .click()
      await page.getByRole('dialog', { name: /AI agent/ }).waitFor()
    },
  },
  {
    id: 'export-journey-trace',
    title: 'A PNG just turned into an SVG',
    path: '/export',
    note: 'Halfway through: the traced logo, before going back for the icons.',
    setup: traced,
  },
  {
    id: 'export-journey-icons',
    title: 'Icons from the traced logo',
    path: '/export',
    note: 'The sidebar now says SVG: Export uses what Vectorize made.',
    setup: async (page) => {
      await traced(page)
      await tab(page, 'Export')
      await download(page).waitFor()
    },
  },
  {
    id: 'export-example-swap',
    title: 'Swapping the logo midway',
    path: '/export',
    note: 'Picking another example replaces the working logo on every tab.',
    setup: async (page) => {
      await pick(page, 'Aurora')
      await example(page, 'Summit')
      await sidebar(page)
        .getByText(/^summit/i)
        .waitFor()
    },
  },
  {
    id: 'export-ready-laptop',
    title: 'On a small laptop',
    path: '/export',
    viewport: 'laptop',
    setup: loaded('Bloom'),
  },
  {
    id: 'export-ready-dark',
    title: 'Dark theme',
    path: '/export',
    theme: 'dark',
    setup: loaded('Bloom'),
  },
  {
    id: 'export-ready-phone',
    title: 'On a phone',
    path: '/export',
    viewport: 'phone',
    setup: loaded('Aurora'),
  },
  {
    id: 'export-customize-phone',
    title: 'Customize drawer on a phone',
    path: '/export',
    viewport: 'phone',
    note: 'The sidebar as a drawer, from the Customize button.',
    setup: async (page) => {
      await pick(page, 'Aurora')
      await page.getByRole('button', { name: 'Customize' }).click()
      await page.getByRole('dialog', { name: 'Customize' }).waitFor()
    },
  },
]

export const FLOWS = [
  {
    id: 'export-png-to-favicon',
    title: 'From a PNG to a favicon set',
    persona: 'Nora',
    goal: 'Turn the PNG she has into a clean SVG and the icon files her site needs.',
    steps: [
      { screen: 'export-empty', do: 'Loads her PNG, then opens Vectorize.' },
      { screen: 'export-journey-trace', do: 'Waits for the trace, downloads the SVG, then opens Export.' },
      {
        screen: 'export-journey-icons',
        do: 'Checks that the icons show the traced logo, then goes to the name field.',
      },
      { screen: 'export-brand', do: 'Types her company name and downloads the zip.' },
    ],
  },
  {
    id: 'export-daily',
    title: 'A quick set for a second logo',
    persona: 'Dev',
    goal: 'Export every size of one logo, then swap in the next one.',
    steps: [
      { screen: 'export-ready', do: 'Clicks Everything.' },
      { screen: 'export-everything', do: 'Downloads the zip, then swaps the logo in the sidebar.' },
      { screen: 'export-example-swap', do: 'Checks the preview and downloads again.' },
    ],
  },
  {
    id: 'export-white-mark',
    title: 'Making white line art visible',
    persona: 'Karl',
    goal: 'Give a white mark a dark card so it can be seen in a browser tab.',
    steps: [
      { screen: 'export-empty', do: 'Opens the Outline example.' },
      { screen: 'export-styled', do: 'Picks a dark card and the circle shape, then downloads.' },
    ],
  },
]
