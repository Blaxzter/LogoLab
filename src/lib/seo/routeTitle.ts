// The browser tab's title for a route the app moved to by itself. A full page
// load gets the same words from the route's own HTML file (scripts/routePages.ts).

import { ROUTE_PAGES } from './routeCopy.ts'

/** Routes without a page of their own in ROUTE_PAGES. */
const SHORT: Record<string, string> = {
  '/impressum': 'Impressum',
  '/datenschutz': 'Datenschutz',
  '/labs': 'Labs',
  '/labs/pipeline': 'Pipeline lab',
  '/labs/ab': 'Feature A/B',
  '/labs/workbench': 'Workbench',
  '/labs/gallery': 'Gallery',
  '/labs/profiler': 'Profiler',
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

export function routeTitle(pathname: string): string {
  const path = pathname.replace(/(?<=.)\/+$/, '')
  const page = ROUTE_PAGES.find((p) => p.path === path)
  if (page) return page.title
  if (SHORT[path]) return `${SHORT[path]} | LogoLab`
  // A page's tabs (/labs/bench/results).
  const parent = ROUTE_PAGES.find((p) => p.subpaths?.some((sub) => `${p.path}/${sub}` === path))
  if (parent) return `${parent.nav}: ${cap(path.slice(parent.path.length + 1))} | LogoLab`
  return ROUTE_PAGES[0].title
}
