/* LogoLab's map: every view a person can reach, how to get there, and what a review found on it.
 * The engine that records and draws it is generic (tools/uimap/README.md); this folder is the
 * part that knows LogoLab. */
import { readFileSync } from 'node:fs'
import { FLOWS, GROUPS, SCREENS } from './screens/index.mjs'

const review = JSON.parse(readFileSync(new URL('./review.json', import.meta.url), 'utf8'))

export default {
  title: 'LogoLab',
  dir: 'dist',
  out: '.uimap',
  viewports: {
    desktop: { width: 1440, height: 900 },
    laptop: { width: 1280, height: 720 },
    tablet: { width: 820, height: 1180, touch: true },
    phone: { width: 390, height: 844, touch: true },
  },
  groups: GROUPS,
  screens: SCREENS,
  flows: FLOWS,
  findings: review.findings,
  paths: review.paths,
  pathsNote: 'How each path went before the fixes.',
  beforeLabel: 'Before',
  afterLabel: 'After',
}
