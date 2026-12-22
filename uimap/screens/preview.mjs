import { example, start } from '../helpers.mjs'

export const GROUP = { id: 'preview', order: 20, title: 'Preview' }

/** Picks a file in the first image upload on the page, the way the file dialog does. */
const upload = (page, name, mimeType, content) =>
  page
    .locator('input[type="file"][accept*=".svg"]')
    .first()
    .setInputFiles({ name, mimeType, buffer: Buffer.from(content) })

const sidebar = (page) => page.getByRole('complementary')

/** Brings a preview card to the top of the page's scroll area. */
const showCard = async (page, title) => {
  const heading = page.getByRole('main').getByRole('heading', { name: title, level: 3 }).first()
  await heading.waitFor()
  await heading.evaluate((el) => el.closest('section').scrollIntoView({ block: 'start' }))
}

/** Unfolds a sidebar section and scrolls it into view. */
const unfold = async (page, title) => {
  const button = sidebar(page).getByRole('button', { name: title }).first()
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click()
  await button.evaluate((el) => el.scrollIntoView({ block: 'start' }))
}

/** One color swatch in the sidebar section with this title. */
const swatch = async (page, section, hex) => {
  const box = sidebar(page)
    .locator('div')
    .filter({ has: page.locator('> button[aria-expanded]', { hasText: section }) })
    .last()
  await box.locator(`button[aria-label*="${hex}"]`).click()
}

export const SCREENS = [
  {
    id: 'preview-empty',
    title: 'First visit, no logo',
    path: '/preview',
    note: 'The app opens here. Every mockup shows a grey placeholder.',
  },
  {
    id: 'preview-drop',
    title: 'Dragging a file over the drop area',
    path: '/preview',
    setup: async (page) => {
      const area = page.getByRole('button', { name: /drop a logo/i }).first()
      const data = await page.evaluateHandle(() => {
        const d = new DataTransfer()
        d.items.add(new File([''], 'logo.png', { type: 'image/png' }))
        return d
      })
      await area.dispatchEvent('dragenter', { dataTransfer: data })
      await area.dispatchEvent('dragover', { dataTransfer: data })
    },
  },
  {
    id: 'preview-wrong-type',
    title: 'Picked a file that is not an image',
    path: '/preview',
    setup: async (page) => {
      await upload(page, 'notes.txt', 'text/plain', 'hello')
      await page
        .getByText(/not an image|image file/i)
        .first()
        .waitFor()
    },
  },
  {
    id: 'preview-unreadable',
    title: 'Picked an image that cannot be read',
    path: '/preview',
    note: 'An empty or damaged file: the message sits by the drop area and in a notice below.',
    setup: async (page) => {
      await upload(page, 'logo.png', 'image/png', '')
      await page
        .getByText(/could not read/i)
        .first()
        .waitFor()
    },
  },
  {
    id: 'preview-examples',
    title: 'Example logos',
    path: '/preview',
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
    id: 'preview-logo',
    title: 'With a logo',
    path: '/preview',
    setup: (page) => example(page, 'Bloom'),
  },
  {
    id: 'preview-website',
    title: 'Splash screen and website',
    path: '/preview',
    note: 'Scrolling down the mockups.',
    setup: async (page) => {
      await example(page, 'Bloom')
      await showCard(page, 'App splash screen')
    },
  },
  {
    id: 'preview-store',
    title: 'Store listing and social profile',
    path: '/preview',
    setup: async (page) => {
      await example(page, 'Bloom')
      await showCard(page, 'App Store listing')
    },
  },
  {
    id: 'preview-sizes',
    title: 'Every size on light and dark',
    path: '/preview',
    setup: async (page) => {
      await example(page, 'Bloom')
      await showCard(page, 'Size & contrast')
    },
  },
  {
    id: 'preview-white-logo',
    title: 'A white logo on the white card',
    path: '/preview',
    note: 'White line art vanishes on the default card.',
    setup: (page) => example(page, 'Outline'),
  },
  {
    id: 'preview-card-color',
    title: 'The white logo on a colored card',
    path: '/preview',
    setup: async (page) => {
      await example(page, 'Outline')
      await swatch(page, 'Background card', '#5b5bd6')
      await unfold(page, /^Background card/)
    },
  },
  {
    id: 'preview-recolor',
    title: 'Logo painted in one color',
    path: '/preview',
    setup: async (page) => {
      await example(page, 'Summit')
      await unfold(page, /^Recolor/)
      // The first switch after the section's own button.
      await sidebar(page)
        .getByRole('button', { name: /^Recolor/ })
        .locator('xpath=following::button[@role="switch"][1]')
        .click()
      await swatch(page, 'Recolor', '#ec4899')
      await unfold(page, /^Recolor/)
    },
  },
  {
    id: 'preview-environment',
    title: 'Dark mockups with your own brand name',
    path: '/preview',
    setup: async (page) => {
      await example(page, 'Bloom')
      await unfold(page, /^(Environment|Branding)/)
      await sidebar(page)
        .getByRole('button', { name: 'Dark', exact: true })
        .or(sidebar(page).getByRole('radio', { name: 'Dark' }))
        .click()
      await sidebar(page).getByPlaceholder('Acme').fill('Bloom & Söhne')
      await showCard(page, 'Website on desktop')
    },
  },
  {
    id: 'preview-device',
    title: 'Phone screen without its frame',
    path: '/preview',
    note: 'The icon was dragged to another slot and made larger.',
    setup: async (page) => {
      await example(page, 'Bloom')
      const icon = page
        .locator('section')
        .filter({ hasText: 'iOS home screen' })
        .getByRole('button', { name: /logo position/i })
      await page
        .getByRole('button', { name: /device frame/i })
        .first()
        .click()
      await page.getByRole('slider', { name: 'Icon size' }).first().fill('24')
      const b = await icon.boundingBox()
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
      await page.mouse.down()
      await page.mouse.move(b.x + 80, b.y + 40, { steps: 4 })
      await page.mouse.up()
    },
  },
  {
    id: 'preview-screenshot-error',
    title: 'The phone screenshot cannot be read',
    path: '/preview',
    note: 'Picked a text file as the phone screenshot: the old one stays.',
    setup: async (page) => {
      await example(page, 'Bloom')
      await page
        .locator('section')
        .filter({ hasText: 'iOS home screen' })
        .locator('input[type="file"]')
        .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
      await page.getByRole('main').getByRole('alert').waitFor()
    },
  },
  {
    id: 'preview-dark',
    title: 'With a logo, dark app theme',
    path: '/preview',
    theme: 'dark',
    setup: start('Aurora'),
  },
  {
    id: 'preview-empty-phone',
    title: 'First visit on a phone',
    path: '/preview',
    viewport: 'phone',
  },
  {
    id: 'preview-logo-phone',
    title: 'With a logo on a phone',
    path: '/preview',
    viewport: 'phone',
    setup: (page) => example(page, 'Bloom'),
  },
  {
    id: 'preview-logo-tablet',
    title: 'With a logo on a tablet',
    path: '/preview',
    viewport: 'tablet',
    setup: (page) => example(page, 'Bloom'),
  },
  {
    id: 'preview-customize-phone',
    title: 'Customize panel on a phone',
    path: '/preview',
    viewport: 'phone',
    settle: 600,
    setup: async (page) => {
      await example(page, 'Bloom')
      await page
        .getByRole('button', { name: /^Customize/ })
        .filter({ visible: true })
        .click()
      await page.getByRole('dialog', { name: 'Customize' }).waitFor()
    },
  },
]

export const FLOWS = [
  {
    id: 'preview-first-look',
    title: 'See a logo in real places',
    persona: 'Nora',
    goal: 'Find out whether the logo works as an app icon and in a browser tab.',
    steps: [
      { screen: 'preview-empty', do: 'Clicks "Try an example logo"' },
      { screen: 'preview-examples', do: 'Picks Bloom' },
      { screen: 'preview-logo', do: 'Scrolls down' },
      { screen: 'preview-website', do: 'Scrolls on' },
      { screen: 'preview-store', do: 'Scrolls on' },
      { screen: 'preview-sizes', do: 'Checks whether it still reads at 16 px' },
    ],
  },
  {
    id: 'preview-white-line-art',
    title: 'Rescue a white logo',
    persona: 'Karl',
    goal: 'Make a white mark visible on every icon.',
    steps: [
      { screen: 'preview-examples', do: 'Picks Outline' },
      { screen: 'preview-white-logo', do: 'Sees empty icons and picks a card color in the sidebar' },
      { screen: 'preview-card-color', do: 'Checks the icons again' },
    ],
  },
  {
    id: 'preview-bad-file',
    title: 'Recover from a bad file',
    persona: 'Nora',
    goal: 'Get a logo in after picking the wrong file.',
    steps: [
      { screen: 'preview-empty', do: 'Clicks the drop area and picks a text file' },
      { screen: 'preview-wrong-type', do: 'Reads the message and picks a damaged PNG' },
      { screen: 'preview-unreadable', do: 'Falls back to an example' },
      { screen: 'preview-examples', do: 'Picks Bloom' },
      { screen: 'preview-logo', do: 'Carries on' },
    ],
  },
]
