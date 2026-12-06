// One HTML page per studio route, and the sitemap that lists them.
//
// The app is an SPA: every route used to be served the same index.html, with the
// home page's title, description and a canonical pointing at `/`. To a crawler
// that is one page — list /vectorize in a sitemap and Google files it as a
// duplicate of the home page ("Alternate page with proper canonical tag"), and
// most AI crawlers don't run JavaScript, so the head and the static copy in
// #root are ALL they learn about a route.
//
// So the build writes `<route>.html` next to index.html, each with its own head
// and copy. Cloudflare Workers Assets serves `/vectorize` from `vectorize.html`
// without a redirect, and the page boots the same app (same scripts, absolute
// asset URLs), so nothing changes for a person. The sitemap comes from the same
// table, so a route cannot be listed without having a page of its own.
//
// The table itself lives in src/lib/seo/routeCopy.ts, because the app renders it too.

import { execFileSync } from 'node:child_process'
import type { Plugin } from 'vite'
import { COMPARE_PAGES, compareFile, renderComparePage } from '../src/lib/seo/comparePages.ts'
import { ORIGIN, ROUTE_PAGES, type RoutePage } from '../src/lib/seo/routeCopy.ts'

export { ORIGIN, ROUTE_PAGES, type RoutePage } from '../src/lib/seo/routeCopy.ts'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

export const fileFor = (page: RoutePage) => (page.path === '/' ? 'index.html' : `${page.path.slice(1)}.html`)
/** The files a page's tabs are served from (`labs/bench/results.html`): the page's own HTML again. */
export const subpageFiles = (page: RoutePage) => (page.subpaths ?? []).map((s) => `${page.path.slice(1)}/${s}.html`)
const urlFor = (page: RoutePage) => ORIGIN + page.path
/** The link-preview card: the home page keeps og.png, a route has its own (scripts/og/card.html). */
export const ogImageFor = (page: RoutePage) => `${ORIGIN}/${page.path === '/' ? 'og.png' : `og${page.path}.png`}`

function copyFor(page: RoutePage, pages: RoutePage[]): string {
  const links = pages
    .filter((p) => p.path !== page.path)
    .map((p) => `<a href="${p.path}">${esc(p.nav)}</a>`)
    .join(' · ')
  return [
    // Padding, not a top margin: a margin collapses through <body>, which then
    // moves when the app replaces this copy — a layout shift of the whole page.
    `<main style="max-width: 40rem; margin: 0 auto; padding: 4rem 1rem 0; font: 14px/1.6 system-ui, sans-serif; opacity: 0.75">`,
    `<h1>${esc(page.h1)}</h1>`,
    `<p>${page.intro}</p>`,
    `<ul>${page.points.map((p) => `<li>${p}</li>`).join('')}</ul>`,
    `<p>Free and open source (MIT): <a href="https://github.com/Blaxzter/LogoLab">github.com/Blaxzter/LogoLab</a>. The same vectorizer runs from coding agents as an MCP server: <code>npx -y logolab</code>.</p>`,
    `<nav>${links}</nav>`,
    `</main>`,
  ].join('\n')
}

/**
 * The built index.html with `page`'s head and copy. Each substitution must
 * land: a head tag renamed in index.html would otherwise ship every page with
 * the home page's canonical, which is the exact duplicate this exists to avoid.
 */
export function renderRoutePage(shell: string, page: RoutePage, pages: RoutePage[] = ROUTE_PAGES): string {
  const swaps: [RegExp, string][] = [
    [/<title>[^<]*<\/title>/, `<title>${esc(page.title)}</title>`],
    [/(<meta\s+name="description"\s+content=")[^"]*(")/, `$1${esc(page.description)}$2`],
    [/(<meta\s+property="og:url"\s+content=")[^"]*(")/, `$1${urlFor(page)}$2`],
    [/(<meta\s+property="og:title"\s+content=")[^"]*(")/, `$1${esc(page.title)}$2`],
    [/(<meta\s+property="og:description"\s+content=")[^"]*(")/, `$1${esc(page.description)}$2`],
    [/(<meta\s+name="twitter:title"\s+content=")[^"]*(")/, `$1${esc(page.title)}$2`],
    [/(<meta\s+name="twitter:description"\s+content=")[^"]*(")/, `$1${esc(page.description)}$2`],
    [/(<meta\s+property="og:image"\s+content=")[^"]*(")/, `$1${ogImageFor(page)}$2`],
    [/(<meta\s+name="twitter:image"\s+content=")[^"]*(")/, `$1${ogImageFor(page)}$2`],
    [/(<link\s+rel="canonical"\s+href=")[^"]*(")/, `$1${urlFor(page)}$2`],
    [/<main[\s\S]*?<\/main>/, copyFor(page, pages)],
  ]
  let html = shell
  for (const [pattern, replacement] of swaps) {
    if (!pattern.test(html)) throw new Error(`route pages: index.html has no match for ${pattern}`)
    html = html.replace(pattern, replacement)
  }
  return html
}

/**
 * `lastmod` is the day this file last changed in git: the copy in this table is
 * what a crawler reads on every page, so it is the date the pages changed. Not
 * the build date — Google ignores a lastmod that moves on every deploy. Null
 * (no lastmod) when git can't say, e.g. a shallow clone that doesn't reach it.
 */
export function pagesLastModified(file = 'scripts/routePages.ts'): string | null {
  try {
    const day = execFileSync('git', ['log', '-1', '--format=%cs', '--', file], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null
  } catch {
    return null
  }
}

/**
 * `extra` are pages that are not app routes (the comparison pages), each with the lastmod of
 * the file its copy lives in.
 */
export function sitemapXml(
  pages: RoutePage[] = ROUTE_PAGES,
  lastmod: string | null = null,
  extra: { path: string; lastmod: string | null }[] = [],
): string {
  const entry = (path: string, mod: string | null) =>
    `  <url>\n    <loc>${ORIGIN + path}</loc>${mod ? `\n    <lastmod>${mod}</lastmod>` : ''}\n  </url>`
  const urls = [...pages.map((p) => entry(p.path, lastmod)), ...extra.map((e) => entry(e.path, e.lastmod))].join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`
}

/**
 * App routes with no page of their own in ROUTE_PAGES (legal pages, the labs). Cloudflare's SPA
 * fallback answers an unknown path with index.html, and index.html is the LANDING page now
 * (landing.html in the source tree), so each of these gets a copy of the app shell under its
 * own name. test/route-pages.test.ts checks the list against the routes in src/App.tsx.
 */
export const APP_ONLY_PATHS = [
  '/impressum',
  '/datenschutz',
  '/labs',
  '/labs/pipeline',
  '/labs/ab',
  '/labs/workbench',
  '/labs/gallery',
  '/labs/profiler',
  '/labs/truth',
  '/labs/logos',
  '/labs/eval',
  '/labs/golden',
] as const

/** The app shell, as opposed to the landing page served at `/`. src/pwa/sw.js names it too. */
export const APP_SHELL_FILE = 'app.html'

/** Kept out of the index: the shell is reached through a route, never as itself. */
export function noindex(html: string): string {
  if (!html.includes('</head>')) throw new Error('route pages: the shell has no </head>')
  return html.replace('</head>', '  <meta name="robots" content="noindex" />\n  </head>')
}

export function routePages(): Plugin {
  return {
    name: 'logolab:route-pages',
    apply: 'build',
    // After Vite's own HTML plugin, so the shell already carries the hashed
    // script and style tags every page needs to boot the app.
    enforce: 'post',
    generateBundle(_options, bundle) {
      const shell = bundle['index.html']
      if (shell?.type !== 'asset') return this.error('route pages: no index.html in the bundle')
      const landing = bundle['landing.html']
      if (landing?.type !== 'asset') return this.error('route pages: no landing.html in the bundle')
      const source = String(shell.source)
      for (const page of ROUTE_PAGES) {
        const html = renderRoutePage(source, page)
        // `/` is the landing page. The app's copy of the home head becomes the shell every
        // other app route falls back to (and src/pwa/sw.js serves offline).
        if (page.path === '/') {
          const app = noindex(html)
          this.emitFile({ type: 'asset', fileName: APP_SHELL_FILE, source: app })
          for (const path of APP_ONLY_PATHS) {
            this.emitFile({ type: 'asset', fileName: `${path.slice(1)}.html`, source: app })
          }
        } else this.emitFile({ type: 'asset', fileName: fileFor(page), source: html })
        for (const fileName of subpageFiles(page)) this.emitFile({ type: 'asset', fileName, source: html })
      }
      shell.source = landing.source
      delete bundle['landing.html']

      // The comparison pages: compare.html is their template, never served as it stands.
      const compare = bundle['compare.html']
      if (compare?.type !== 'asset') return this.error('route pages: no compare.html in the bundle')
      const template = String(compare.source)
      for (const page of COMPARE_PAGES) {
        const source = renderComparePage(template, page)
        // The hub's file IS the template's name: rewrite it in place. Deleting it and emitting
        // a file of the same name loses the file.
        if (compareFile(page) === 'compare.html') compare.source = source
        else this.emitFile({ type: 'asset', fileName: compareFile(page), source })
      }

      const compareMod = pagesLastModified('src/lib/seo/comparePages.ts')
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source: sitemapXml(
          ROUTE_PAGES,
          pagesLastModified(),
          COMPARE_PAGES.map((p) => ({ path: p.path, lastmod: compareMod })),
        ),
      })
    },
  }
}
