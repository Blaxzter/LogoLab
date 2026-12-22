import { example } from '../helpers.mjs'

export const GROUP = { id: 'shell', order: 80, title: 'Header, menus and dialogs' }

const header = (page, name) => page.getByRole('banner').getByRole('button', { name })

/** A header button, then the dialog or popover it opens. */
const opens = (button) => async (page) => {
  await header(page, button).click()
  await page.getByRole('dialog').filter({ visible: true }).first().waitFor()
  // Off the button, so its tooltip is not in the picture.
  await page.mouse.move(700, 880)
}

const report = async (page, choice) => {
  await opens(/report/i)(page)
  await page.getByRole('dialog').getByRole('button', { name: choice }).click()
  await page.getByText('What to write').waitFor()
}

export const SCREENS = [
  {
    id: 'shell-saved',
    title: 'Saved session',
    path: '/preview',
    note: 'The Saved chip in the header, with "Start fresh".',
    setup: async (page) => {
      await example(page, 'Bloom')
      await header(page, /^Saved/).click()
      await page.getByRole('dialog', { name: 'Saved session' }).waitFor()
      await page.mouse.move(700, 880)
    },
  },
  {
    id: 'shell-restored',
    title: 'Back after a reload',
    path: '/preview',
    note: 'The work is still there and a notice says so.',
    setup: async (page) => {
      await example(page, 'Bloom')
      await header(page, /^Saved/).waitFor()
      await page.waitForTimeout(800)
      await page.reload()
      await page.getByText(/where you left off/i).waitFor()
    },
  },
  {
    id: 'shell-not-saved',
    title: 'The browser refuses to save',
    path: '/preview',
    note: 'A private window or full storage.',
    setup: async (page) => {
      await page.addInitScript(() => {
        Storage.prototype.setItem = () => {
          throw new DOMException('full', 'QuotaExceededError')
        }
        IDBFactory.prototype.open = () => {
          throw new DOMException('blocked', 'SecurityError')
        }
      })
      await page.reload()
      await example(page, 'Bloom')
      await header(page, /^Not saved/).click()
      await page.getByRole('dialog', { name: 'Saved session' }).waitFor()
      await page.mouse.move(700, 880)
    },
  },
  {
    id: 'shell-failure',
    title: 'Something failed: report it?',
    path: '/preview',
    note: 'The notice at the bottom after a file could not be read.',
    setup: async (page) => {
      await example(page, 'Bloom')
      await page
        .locator('input[type="file"][accept*=".svg"]')
        .first()
        .setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.alloc(0) })
      await page
        .getByText(/could not read/i)
        .first()
        .waitFor()
    },
  },
  { id: 'shell-report', title: 'Report a problem', path: '/preview', setup: opens(/report/i) },
  {
    id: 'shell-report-problem',
    title: 'What a problem report contains',
    path: '/preview',
    setup: async (page) => {
      await example(page, 'Bloom')
      await report(page, /broken/i)
      await page.getByText(/exactly what gets attached/i).click()
    },
  },
  {
    id: 'shell-report-idea',
    title: 'Suggest something missing',
    path: '/preview',
    setup: (page) => report(page, /missing/i),
  },
  { id: 'shell-agent', title: 'Set up your AI agent', path: '/preview', setup: opens(/AI agent/i) },
  {
    id: 'shell-agent-json',
    title: 'Agent setup for any other client',
    path: '/preview',
    setup: async (page) => {
      await opens(/AI agent/i)(page)
      await page.getByRole('dialog').getByText('Other / JSON').click()
    },
  },
  {
    id: 'shell-agent-skill',
    title: 'Agent setup as a skill',
    path: '/preview',
    viewport: 'laptop',
    setup: async (page) => {
      await opens(/AI agent/i)(page)
      await page.getByRole('dialog').getByText('As a skill').click()
    },
  },
  { id: 'shell-labs', title: 'Labs popover', path: '/preview', setup: opens(/dev views|labs|under the hood/i) },
  { id: 'shell-support', title: 'Support popover', path: '/preview', setup: opens(/support/i) },
  {
    id: 'shell-menu',
    title: 'Menu on a tablet',
    path: '/preview',
    viewport: 'tablet',
    settle: 600,
    setup: async (page) => {
      await example(page, 'Bloom')
      await page.getByRole('button', { name: 'Open menu' }).click()
    },
  },
  {
    id: 'shell-menu-phone',
    title: 'Menu on a phone',
    path: '/preview',
    viewport: 'phone',
    settle: 600,
    setup: async (page) => {
      await example(page, 'Bloom')
      await page.getByRole('button', { name: 'Open menu' }).click()
    },
  },
]

export const FLOWS = [
  {
    id: 'shell-report-a-trace',
    title: 'Tell the makers something went wrong',
    persona: 'Karl',
    goal: 'Report a problem without giving the logo away.',
    steps: [
      { screen: 'shell-failure', do: 'Opens the bug button in the header' },
      { screen: 'shell-report', do: 'Picks "Something is broken"' },
      { screen: 'shell-report-problem', do: 'Reads what is attached and continues to GitHub' },
    ],
  },
  {
    id: 'shell-agent-setup',
    title: 'Connect a coding agent',
    persona: 'Dev',
    goal: 'Get the install command for the agent in use.',
    steps: [
      { screen: 'shell-agent', do: 'Looks for the right client' },
      { screen: 'shell-agent-json', do: 'Tries the skill instead' },
      { screen: 'shell-agent-skill', do: 'Copies the command' },
    ],
  },
]
