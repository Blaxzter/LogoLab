export const GROUP = { id: 'labs', order: 90, title: 'Labs and benchmark' }

/** The benchmark's tabs read the published run from Hugging Face; wait for `text` from it. */
const loaded = (text) => (page) => page.getByText(text).filter({ visible: true }).first().waitFor({ timeout: 30000 })
const caseReady = async (page) => {
  await page.getByText('authored SVG').first().waitFor({ timeout: 30000 })
  await page.waitForLoadState('networkidle')
}
const mode = (name) => async (page) => {
  await caseReady(page)
  await page.getByText(name, { exact: true }).first().click()
  await page.mouse.move(720, 890)
  await page.waitForLoadState('networkidle')
}

export const SCREENS = [
  { id: 'labs-index', title: 'Labs', path: '/labs' },
  { id: 'labs-how', title: 'How the vectorizer works', path: '/labs/how', settle: 1200 },
  { id: 'labs-bench', title: 'Benchmark overview', path: '/labs/bench', settle: 1200 },
  { id: 'labs-bench-results', title: 'Leaderboard', path: '/labs/bench/results', setup: loaded('Leaderboard') },
  {
    id: 'labs-bench-compare',
    title: 'Two tools head to head',
    path: '/labs/bench/compare',
    setup: loaded('Head to head'),
  },
  {
    id: 'labs-bench-cases',
    title: 'Every tool on one image',
    path: '/labs/bench/cases',
    settle: 1500,
    setup: caseReady,
  },
  {
    id: 'labs-bench-nodes',
    title: 'The same image as nodes and kinks',
    path: '/labs/bench/cases?corpus=svgemoji-v0',
    settle: 1500,
    setup: mode('Nodes & kinks'),
  },
  {
    id: 'labs-bench-difference',
    title: 'The same image as color error',
    path: '/labs/bench/cases?corpus=svgemoji-v0',
    settle: 2500,
    setup: mode('Difference'),
  },
  {
    id: 'labs-bench-no-match',
    title: 'Search finds nothing',
    path: '/labs/bench/cases',
    setup: async (page) => {
      await caseReady(page)
      await page.getByRole('searchbox', { name: /search/i }).fill('unicorn')
      await page.getByText(/No case matches/).waitFor()
    },
  },
  { id: 'labs-bench-data', title: 'Every case in the data', path: '/labs/bench/data', setup: loaded('Every case') },
  { id: 'labs-bench-run', title: 'What ran, and how', path: '/labs/bench/run', setup: loaded('What ran') },
  {
    id: 'labs-bench-offline',
    title: 'Benchmark data unreachable',
    path: '/labs/bench',
    note: 'Hugging Face is blocked or down.',
    setup: async (page) => {
      await page.route(/huggingface\.co/, (r) => r.abort())
      await page.goto(new URL('/labs/bench/results', page.url()).href)
      await page
        .getByText(/could be loaded/)
        .first()
        .waitFor()
    },
  },
  {
    id: 'labs-workbench',
    title: 'Workbench',
    path: '/labs/workbench',
    note: 'A trace scored against the drawing it came from.',
    setup: (page) => page.getByText('boundary overlay').filter({ visible: true }).first().waitFor({ timeout: 40000 }),
  },
  {
    id: 'labs-pipeline',
    title: 'Pipeline stages',
    path: '/labs/pipeline',
    setup: (page) =>
      page
        .getByText(/6 · planar/)
        .first()
        .waitFor({ timeout: 40000 }),
  },
  { id: 'labs-gallery-empty', title: 'Gallery without the logo set', path: '/labs/gallery', settle: 1200 },
  { id: 'labs-bench-phone', title: 'Benchmark on a phone', path: '/labs/bench', viewport: 'phone', settle: 1200 },
]

export const FLOWS = [
  {
    id: 'labs-check-the-claim',
    title: 'Check the benchmark claim',
    persona: 'Dev',
    goal: 'Decide whether the numbers can be believed',
    steps: [
      { screen: 'labs-bench', do: 'Reads the argument, then opens "Results"' },
      { screen: 'labs-bench-results', do: 'Opens "Compare"' },
      { screen: 'labs-bench-compare', do: 'Clicks a case where the two scores disagree' },
      { screen: 'labs-bench-cases', do: 'Switches to "Nodes & kinks"' },
      { screen: 'labs-bench-nodes', do: 'Reads where the drawing differs' },
    ],
  },
]
