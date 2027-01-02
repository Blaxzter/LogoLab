import { sleep } from '../helpers.mjs'

export const GROUP = { id: 'site', order: 10, title: 'Landing page and comparisons' }

const wallReady = (page) => page.locator('.tile.is-in').nth(20).waitFor({ state: 'attached' })

/** The hero's second button: the wall comes forward and its tools appear. */
const toWall = async (page) => {
  await wallReady(page)
  await page.getByRole('link', { name: /traces first/ }).click()
  await page.locator('.stage__pin.is-active').waitFor()
}

/** Clicks the tile called `name` on the wall and waits for the comparison to be drawn. */
const inspect = async (page, name) => {
  await toWall(page)
  await page
    .getByRole('button', { name: new RegExp(`^${name}\\b`, 'i') })
    .first()
    .click()
  await page.getByRole('dialog').waitFor()
  await page.waitForFunction(() => [...document.querySelectorAll('.cmp img')].every((i) => i.naturalWidth > 0))
}

/** A section further down, once the wall above it has its height. */
const section = (selector) => async (page) => {
  await wallReady(page)
  await page.locator(selector).evaluate((el) => el.scrollIntoView({ behavior: 'instant' }))
}

/** The first table of a comparison page, clear of the sticky header. */
const toTable = (page) =>
  page.getByRole('heading', { name: /^(Side by side|The short version)$/ }).evaluate((h) => {
    h.scrollIntoView({ behavior: 'instant' })
    window.scrollBy({ top: -80, behavior: 'instant' })
  })

export const SCREENS = [
  { id: 'site-hero', title: 'Landing page', path: '/', settle: 3600, setup: wallReady },
  {
    id: 'site-wall',
    title: 'Wall of traces',
    path: '/',
    note: 'One screen of scrolling below the hero.',
    setup: toWall,
  },
  {
    id: 'site-inspector',
    title: 'One trace up close',
    path: '/',
    note: 'After a click on a tile: the PNG and the SVG under one split.',
    setup: (page) => inspect(page, 'cut of meat'),
  },
  {
    id: 'site-inspector-zoom',
    title: 'Zoomed in on an edge',
    path: '/',
    setup: async (page) => {
      await inspect(page, 'cut of meat')
      const box = await page.locator('.cmp').boundingBox()
      // On the bone's ring, where pixels and curve can be told apart.
      await page.mouse.move(box.x + box.width * 0.62, box.y + box.height * 0.18)
      for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -100)
      await page.mouse.move(700, 880)
    },
  },
  {
    id: 'site-wall-filter',
    title: 'Wall filtered to one set',
    path: '/',
    setup: async (page) => {
      await toWall(page)
      await page.getByRole('button', { name: /^Test shapes/ }).click()
    },
  },
  {
    id: 'site-wall-zoom',
    title: 'Wall zoomed in',
    path: '/',
    setup: async (page) => {
      await toWall(page)
      for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom in' }).click()
    },
  },
  {
    id: 'site-wall-keys',
    title: 'Wall by keyboard',
    path: '/',
    note: 'One Tab stop; the arrow keys move along the drawings.',
    setup: async (page) => {
      await wallReady(page)
      await page.getByRole('link', { name: /traces first/ }).focus()
      await page.keyboard.press('Enter')
      for (const key of ['ArrowDown', 'ArrowDown', 'ArrowRight']) await page.keyboard.press(key)
    },
  },
  {
    id: 'site-tools',
    title: 'What the app does',
    path: '/',
    note: 'Six links straight into the studios.',
    setup: section('#tools'),
  },
  {
    id: 'site-answers',
    title: 'Spec sheet and questions',
    path: '/',
    setup: async (page) => {
      await section('#faq')(page)
      await page.getByText('Is there a free alternative to Vectorizer.AI?').click()
    },
  },
  { id: 'site-agents', title: 'For coding agents', path: '/', setup: section('#agents') },
  { id: 'site-footer', title: 'Benchmark and footer', path: '/', setup: section('.foot') },
  { id: 'site-hero-dark', title: 'Landing page, dark', path: '/', theme: 'dark', settle: 3600, setup: wallReady },
  {
    id: 'site-hero-phone',
    title: 'Landing page on a phone',
    path: '/',
    viewport: 'phone',
    settle: 3600,
    setup: wallReady,
  },
  {
    id: 'site-inspector-phone',
    title: 'One trace on a phone',
    path: '/',
    viewport: 'phone',
    setup: (page) => inspect(page, 'appium'),
  },
  { id: 'site-compare', title: 'All vectorizers compared', path: '/compare' },
  { id: 'site-compare-tool', title: 'LogoLab and Vectorizer.AI', path: '/compare/vectorizer-ai' },
  {
    id: 'site-compare-measured',
    title: 'Potrace measured',
    path: '/compare/inkscape-trace-bitmap',
    note: 'Tools the benchmark covers get numbers; the others get none.',
    setup: async (page) => {
      await page.getByRole('heading', { name: /^Measured/ }).evaluate((h) => h.scrollIntoView({ behavior: 'instant' }))
      await page.mouse.wheel(0, -90)
      await sleep(200)
    },
  },
  {
    id: 'site-compare-phone',
    title: 'Comparison on a phone',
    path: '/compare/vectorizer-ai',
    viewport: 'phone',
    setup: toTable,
  },
  {
    id: 'site-compare-hub-phone',
    title: 'All vectorizers on a phone',
    path: '/compare',
    viewport: 'phone',
    setup: toTable,
  },
  { id: 'site-impressum', title: 'Impressum', path: '/impressum' },
  { id: 'site-datenschutz', title: 'Datenschutz', path: '/datenschutz' },
]

export const FLOWS = [
  {
    id: 'site-is-it-any-good',
    title: 'Is this any good?',
    persona: 'Karl',
    goal: 'See real traces up close before trusting the tool with a file',
    steps: [
      { screen: 'site-hero', do: 'Clicks "See 644 traces first"' },
      { screen: 'site-wall', do: 'Clicks a drawing he likes' },
      { screen: 'site-inspector', do: 'Turns the mouse wheel over an edge' },
      { screen: 'site-inspector-zoom', do: 'Closes it and scrolls on' },
      { screen: 'site-tools', do: 'Clicks "Vectorize"' },
    ],
  },
  {
    id: 'site-instead-of-paying',
    title: 'Something free instead of Vectorizer.AI',
    persona: 'Nora',
    goal: 'Find out what it costs and where her image goes',
    steps: [
      { screen: 'site-hero', do: 'Clicks "Compare" in the header' },
      { screen: 'site-compare', do: 'Opens the Vectorizer.AI row' },
      { screen: 'site-compare-tool', do: 'Clicks "Vectorize an image"' },
    ],
  },
]
