import { sleep, start } from '../helpers.mjs'

export const GROUP = { id: 'editor', order: 50, title: 'Editor' }

const PATH = '/editor'

/** Every bundled drawing and blank artboard here is 512 units wide. The canvas is addressed in those
 * units through its own transform, so margins, zoom and window size don't matter. */
const at = async (page, x, y) =>
  page.locator('svg.touch-none').evaluate(
    (svg, p) => {
      const q = new DOMPoint(p.x, p.y).matrixTransform(svg.getScreenCTM())
      return { x: q.x, y: q.y }
    },
    { x, y },
  )

async function click(page, x, y, opts) {
  const p = await at(page, x, y)
  await page.mouse.click(p.x, p.y, opts)
}

async function drag(page, from, to) {
  const a = await at(page, ...from)
  const b = await at(page, ...to)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 6 })
}

const tool = (page, name) => page.getByRole('button', { name, exact: true }).click()
const stage = (page) => page.locator('svg.touch-none').waitFor()

/** Opens one of the example drawings listed on the start screen. */
const open = (name) => async (page) => {
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click()
  await stage(page)
}

async function blank(page) {
  await page.getByRole('button', { name: 'New artboard' }).click()
  await stage(page)
}

/** A blank artboard with a badge-sized rectangle on it. */
async function badge(page) {
  await blank(page)
  await tool(page, 'Rectangle')
  await drag(page, [96, 160], [416, 352])
  await page.mouse.up()
}

async function openWithAll(page) {
  await open('Bloom')(page)
  await page.keyboard.press('Control+a')
}

/** Below the desktop width the rails open as bottom sheets. */
const sheet = (name) => async (page) => {
  await open('Bloom')(page)
  await click(page, 256, 120)
  await tool(page, name)
  await page.getByRole('dialog', { name }).waitFor()
  await sleep(400)
}

/** The text box takes the focus a frame after it appears; keys pressed before that are lost. */
const caret = (page) => page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA')

async function typing(page) {
  await blank(page)
  await tool(page, 'Text')
  await click(page, 130, 280)
  await caret(page)
  await page.keyboard.type('Acme', { delay: 40 })
  await page.getByRole('button', { name: 'Convert to curves' }).waitFor()
  await sleep(600)
}

export const SCREENS = [
  { id: 'editor-start', title: 'Start screen', path: PATH, note: 'First visit, nothing loaded.' },
  {
    id: 'editor-start-paste-error',
    title: 'Pasted text is not SVG',
    path: PATH,
    note: 'Paste markup was opened and the text could not be read.',
    setup: async (page) => {
      await page.getByRole('button', { name: 'Paste markup' }).click()
      await page.keyboard.type('not an svg')
      await page.getByRole('button', { name: 'Open markup' }).click()
    },
  },
  {
    id: 'editor-start-grow',
    title: 'Artboard that grows',
    path: PATH,
    note: 'Grow is picked instead of a fixed size.',
    setup: async (page) => page.getByRole('button', { name: 'Grow with the drawing' }).click(),
  },
  { id: 'editor-blank', title: 'Empty artboard', path: PATH, setup: blank },
  {
    id: 'editor-logo',
    title: 'The current logo, open',
    path: '/preview',
    note: 'A logo loaded on Preview opens here by itself.',
    setup: async (page) => {
      await start('Bloom', 'Editor')(page)
      await stage(page)
    },
  },
  {
    id: 'editor-selected',
    title: 'One shape selected',
    path: PATH,
    setup: async (page) => {
      await open('Bloom')(page)
      await click(page, 256, 120)
    },
  },
  {
    id: 'editor-several',
    title: 'Several shapes selected',
    path: PATH,
    note: 'Combining shapes needs two or more; the base is outlined in teal.',
    setup: openWithAll,
  },
  {
    id: 'editor-gradient',
    title: 'Gradient shape selected',
    path: PATH,
    note: 'A shape as large as the artboard, filled with a gradient.',
    setup: async (page) => {
      await open('Aurora')(page)
      await click(page, 80, 150)
    },
  },
  {
    id: 'editor-pen',
    title: 'Drawing with the pen',
    path: PATH,
    note: 'Three points placed, the pointer back over the first one to close the shape.',
    setup: async (page) => {
      await blank(page)
      await tool(page, 'Pen')
      await click(page, 130, 340)
      await click(page, 256, 130)
      await drag(page, [390, 340], [410, 400])
      await page.mouse.up()
      const p = await at(page, 131, 341)
      await page.mouse.move(p.x, p.y)
    },
  },
  {
    id: 'editor-nodes',
    title: 'Editing nodes',
    path: PATH,
    note: 'Double-click a shape to get here.',
    setup: async (page) => {
      await open('Bloom')(page)
      await click(page, 256, 120, { clickCount: 2 })
      await click(page, 256, 68)
    },
  },
  {
    id: 'editor-shapes',
    title: 'Shape tools open',
    path: PATH,
    setup: async (page) => {
      await blank(page)
      await page.getByRole('button', { name: 'Shape tools' }).click()
      await page.getByRole('menu', { name: 'Shape tools' }).waitFor()
      await sleep(400)
    },
  },
  { id: 'editor-text', title: 'Typing text', path: PATH, setup: typing },
  {
    id: 'editor-text-on-shape',
    title: 'Typing on top of a shape',
    path: PATH,
    note: 'The Text tool was clicked inside a filled rectangle.',
    setup: async (page) => {
      await badge(page)
      await tool(page, 'Text')
      await click(page, 190, 270)
      await caret(page)
      await page.keyboard.type('Acme', { delay: 40 })
      await sleep(600)
    },
  },
  {
    id: 'editor-fonts',
    title: 'Choosing a font',
    path: PATH,
    setup: async (page) => {
      await typing(page)
      await page.getByRole('button', { name: /^Font:/ }).click()
      await page.getByRole('option', { name: 'Montserrat' }).waitFor()
      await sleep(400)
    },
  },
  {
    id: 'editor-layers',
    title: 'A group with a hidden layer',
    path: PATH,
    setup: async (page) => {
      await openWithAll(page)
      await page.keyboard.press('Control+g')
      const row = page.locator('[data-layer-row]').filter({ hasText: 'Circle 3' })
      await row.click()
      await row.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Hide' }).click()
    },
  },
  {
    id: 'editor-menu',
    title: 'Right-click menu',
    path: PATH,
    viewport: 'laptop',
    note: 'With several shapes selected, on a small laptop screen.',
    setup: async (page) => {
      await openWithAll(page)
      await click(page, 256, 120, { button: 'right' })
      await page.getByRole('menu', { name: 'Selection' }).waitFor()
    },
  },
  {
    id: 'editor-simplify',
    title: 'Simplifying a path',
    path: PATH,
    setup: async (page) => {
      await openWithAll(page)
      await page.getByRole('button', { name: 'Simplify' }).click()
      await page.getByRole('dialog', { name: 'Simplify path' }).waitFor()
      await page.mouse.move(700, 80)
    },
  },
  {
    id: 'editor-download',
    title: 'Download options',
    path: PATH,
    setup: async (page) => {
      await openWithAll(page)
      await page.getByRole('button', { name: 'Other formats and download options' }).click()
      await page.getByRole('menu', { name: 'Download format' }).waitFor()
    },
  },
  { id: 'editor-tablet', title: 'On a tablet', path: PATH, viewport: 'tablet', setup: openWithAll },
  {
    id: 'editor-tablet-properties',
    title: 'Properties on a tablet',
    path: PATH,
    viewport: 'tablet',
    setup: sheet('Properties'),
  },
  { id: 'editor-phone-start', title: 'Start screen on a phone', path: PATH, viewport: 'phone' },
  { id: 'editor-phone', title: 'On a phone', path: PATH, viewport: 'phone', setup: openWithAll },
  { id: 'editor-phone-layers', title: 'Layers on a phone', path: PATH, viewport: 'phone', setup: sheet('Layers') },
  {
    id: 'editor-phone-properties',
    title: 'Properties on a phone',
    path: PATH,
    viewport: 'phone',
    setup: sheet('Properties'),
  },
]

export const FLOWS = [
  {
    id: 'editor-flow-badge',
    title: 'Draw a badge with a name on it',
    persona: 'Karl',
    goal: 'Start from nothing, draw a shape, put a word on it and download the SVG.',
    steps: [
      { screen: 'editor-start', do: 'Leaves the size at 512 and clicks New artboard.' },
      { screen: 'editor-blank', do: 'Opens the arrow beside the rectangle to see which shapes there are.' },
      { screen: 'editor-shapes', do: 'Picks Rectangle and drags one onto the artboard.' },
      { screen: 'editor-text-on-shape', do: 'Picks Text, clicks on the rectangle and types the name.' },
      { screen: 'editor-fonts', do: 'Opens the font list and picks another typeface.' },
      { screen: 'editor-download', do: 'Opens the arrow beside SVG and picks a format.' },
    ],
  },
  {
    id: 'editor-flow-fix-logo',
    title: 'Fix a corner of the current logo',
    persona: 'Nora',
    goal: 'Change one color and pull one curve into place without breaking the logo.',
    steps: [
      { screen: 'editor-logo', do: 'Clicks the shape she wants to change.' },
      { screen: 'editor-selected', do: 'Picks another fill, then double-clicks the shape.' },
      { screen: 'editor-nodes', do: 'Drags a node; the logo follows on every other tab.' },
    ],
  },
  {
    id: 'editor-flow-combine',
    title: 'Combine and tidy shapes',
    persona: 'Dev',
    goal: 'Cut shapes out of each other, thin out the nodes and group the result.',
    steps: [
      { screen: 'editor-several', do: 'Presses Ctrl+A, then right-clicks for the commands.' },
      { screen: 'editor-menu', do: 'Picks Simplify path.' },
      { screen: 'editor-simplify', do: 'Moves the tolerance, applies it, then presses Ctrl+G.' },
      { screen: 'editor-layers', do: 'Hides the layer that should not be exported.' },
    ],
  },
]
