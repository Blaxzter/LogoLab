/* What a person sees who works with the keyboard alone: where the focus is, and what a dialog, a list
 * and a menu look like when Enter opened them. */
import { sleep, start } from '../helpers.mjs'

export const GROUP = { id: 'a11y', order: 95, title: 'Keyboard and focus' }

/** Puts the focus on a control the way Tab does: a key press first, so the browser draws the ring. */
async function focusByKey(page, locator) {
  await page.keyboard.press('Tab')
  await locator.focus()
  // The tooltip a focused control shows needs a frame to be placed.
  await sleep(300)
}

const traced = async (page) => {
  await start('Petals', 'Vectorize')(page)
  await page.getByRole('button', { name: 'Delete path' }).first().waitFor({ timeout: 30_000 })
}

export const SCREENS = [
  {
    id: 'a11y-examples',
    title: 'Example logos, opened with Enter',
    note: 'The dialog right after the key press: the focus belongs inside it.',
    path: '/preview',
    setup: async (page) => {
      await focusByKey(
        page,
        page
          .getByRole('button', { name: /example logo/i })
          .filter({ visible: true })
          .first(),
      )
      await page.keyboard.press('Enter')
      await page.getByRole('dialog', { name: 'Example logos' }).waitFor()
      await page.keyboard.press('Tab')
    },
  },
  {
    id: 'a11y-focus-tab',
    title: 'A studio tab with the focus on it',
    note: 'Tabbing through the header with a logo loaded.',
    path: '/preview',
    setup: async (page) => {
      await start('Petals')(page)
      await focusByKey(
        page,
        page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Vectorize' }),
      )
    },
  },
  {
    id: 'a11y-view-list',
    title: 'View list, opened with the arrow keys',
    note: 'The compact view picker in the Vectorize toolbar.',
    path: '/preview',
    viewport: 'laptop',
    setup: async (page) => {
      await traced(page)
      const picker = page.getByRole('main').getByRole('combobox').filter({ visible: true }).first()
      await focusByKey(page, picker)
      await page.keyboard.press('ArrowDown')
      await page.getByRole('listbox').waitFor()
      await page.keyboard.press('ArrowDown')
    },
  },
  {
    id: 'a11y-format-menu',
    title: 'Download menu, opened with Enter',
    note: 'The arrow keys move through the formats and options.',
    path: '/preview',
    setup: async (page) => {
      await traced(page)
      await focusByKey(
        page,
        page
          .getByRole('button', { name: /other formats/i })
          .filter({ visible: true })
          .first(),
      )
      await page.keyboard.press('Enter')
      await page.getByRole('menu').waitFor()
      await page.keyboard.press('ArrowDown')
    },
  },
  {
    id: 'a11y-layer-row',
    title: 'Focus in the layer list',
    note: 'Tabbing past the toolbar of the SVG editor into the first layer.',
    path: '/preview',
    setup: async (page) => {
      await traced(page)
      await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Editor' }).click()
      const row = page.locator('[data-layer-row]').first()
      await row.waitFor()
      await focusByKey(page, row.getByRole('button').last())
    },
  },
  {
    id: 'a11y-focus-dark',
    title: 'Focus in the dark theme',
    note: 'An icon switch on Export.',
    path: '/preview',
    theme: 'dark',
    setup: async (page) => {
      await start('Petals', 'Export')(page)
      await focusByKey(page, page.getByRole('main').getByRole('switch').nth(1))
    },
  },
]

export const FLOWS = [
  {
    id: 'a11y-no-mouse',
    title: 'Logo to SVG without a mouse',
    persona: 'Dev',
    goal: 'Load a logo, trace it and download another format using only the keyboard',
    steps: [
      { screen: 'a11y-examples', do: 'Tab to an example and press Enter' },
      { screen: 'a11y-focus-tab', do: 'Tab to Vectorize in the header and press Enter' },
      { screen: 'a11y-view-list', do: 'Pick a view with the arrow keys and Enter' },
      { screen: 'a11y-format-menu', do: 'Move to a format with the arrow keys and press Enter' },
    ],
  },
]
