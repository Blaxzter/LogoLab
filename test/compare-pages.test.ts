// The comparison pages (/compare, /compare/<tool>): static pages the build writes from
// src/lib/seo/comparePages.ts into compare.html's template (scripts/routePages.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { COMPARE_BASE, COMPARE_PAGES, compareFile, compareLd, renderComparePage } from '../src/lib/seo/comparePages.ts'
import { ORIGIN } from '../src/lib/seo/routeCopy.ts'
import { ROUTE_PAGES, sitemapXml } from '../scripts/routePages.ts'

const root = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url))
const template = readFileSync(root('compare.html'), 'utf8')
const tag = (html: string, re: RegExp) => re.exec(html)?.[1]

test('every comparison page renders into the template with its own head', () => {
  const titles = new Set<string>()
  for (const page of COMPARE_PAGES) {
    const html = renderComparePage(template, page)
    assert.equal(tag(html, /<link\s+rel="canonical"\s+href="([^"]*)"/), ORIGIN + page.path)
    assert.equal(tag(html, /<meta\s+property="og:url"\s+content="([^"]*)"/), ORIGIN + page.path)
    const description = tag(html, /<meta\s+name="description"\s+content="([^"]*)"/) ?? ''
    assert.ok(description.length > 50, `${page.path}: no description`)
    assert.ok(description.length <= 175, `${page.path}: description is ${description.length} chars`)
    assert.ok(html.includes(`<h1>`), `${page.path}: no h1`)
    titles.add(page.title)
    // The structured data parses, and carries every question the page shows.
    const ld = JSON.parse(tag(html, /<script type="application\/ld\+json" id="ld">([^<]*)<\/script>/) ?? '')
    assert.deepEqual(ld, JSON.parse(JSON.stringify(compareLd(page))))
    const faq = ld['@graph'].find((g: { '@type': string }) => g['@type'] === 'FAQPage')
    assert.equal(faq?.mainEntity.length ?? 0, page.faq.length)
  }
  assert.equal(titles.size, COMPARE_PAGES.length, 'two comparison pages share a title')
})

test('a renamed head tag in the template fails the build', () => {
  const broken = template.replace('rel="canonical"', 'rel="canonical-renamed"')
  assert.throws(() => renderComparePage(broken, COMPARE_PAGES[0]), /canonical/)
})

test('a price in the copy survives the substitution', () => {
  // "$9" in a replacement STRING is a capture group; the renderer must not read it as one.
  const html = renderComparePage(template, COMPARE_PAGES.find((p) => p.path.endsWith('/vectorizer-ai'))!)
  assert.ok(html.includes('US$9.99'), 'a dollar price was mangled')
})

test('the hub is compare.html, every page has a file of its own, and none is an app route', () => {
  assert.equal(COMPARE_PAGES[0].path, COMPARE_BASE)
  assert.equal(compareFile(COMPARE_PAGES[0]), 'compare.html')
  const files = COMPARE_PAGES.map(compareFile)
  assert.equal(new Set(files).size, files.length)
  for (const page of COMPARE_PAGES) {
    assert.ok(!ROUTE_PAGES.some((r) => r.path === page.path), `${page.path} is also an app route`)
  }
})

test('every table cell carries the name of its column, which is all a phone shows of the header', () => {
  for (const page of COMPARE_PAGES) {
    const html = renderComparePage(template, page)
    for (const [table] of html.matchAll(/<table>.*?<\/table>/gs)) {
      const names = [...table.matchAll(/<th scope="col">(.*?)<\/th>/g)].map((m) => m[1])
      const body = table.slice(table.indexOf('<tbody>'))
      const cells = [...body.matchAll(/<td([^>]*)>/g)].map((m) => /data-label="([^"]+)"/.exec(m[1])?.[1])
      assert.ok(cells.length > 0, `${page.path}: an empty table`)
      for (const c of cells) assert.ok(c && names.includes(c), `${page.path}: a cell labelled ${c}`)
    }
  }
})

test('the sitemap lists the comparison pages', () => {
  const xml = sitemapXml(
    ROUTE_PAGES,
    null,
    COMPARE_PAGES.map((p) => ({ path: p.path, lastmod: '2026-12-06' })),
  )
  for (const page of COMPARE_PAGES) {
    assert.ok(xml.includes(`<loc>${ORIGIN + page.path}</loc>\n    <lastmod>2026-12-06</lastmod>`), page.path)
  }
})

test('every claim about another tool has a source, and the copy is plain', () => {
  for (const page of COMPARE_PAGES) {
    assert.ok(page.sources.length > 0, `${page.path}: no sources`)
    for (const s of page.sources) assert.match(s.url, /^https:\/\//, `${page.path}: ${s.url}`)
    // The site's public prose has no em or en dashes.
    const text = JSON.stringify(page)
    assert.ok(!/[–—]/.test(text), `${page.path}: a dash in the copy`)
  }
})
