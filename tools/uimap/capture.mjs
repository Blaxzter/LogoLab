/* Drives the running app into every screen of a project's map and records each one twice: a
 * screenshot (shot.webp) and a frozen copy of the page (snap.json, see snapshot.mjs).
 *
 *   node tools/uimap/capture.mjs [--config uimap/config.mjs] [--dir dist | --base http://…]
 *                                [--label after] [--jobs 6] [filter …]
 *
 * A filter keeps the screens whose id contains it. `--label` names the recording, so the same
 * recipes can be recorded against two builds and compared.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { serve } from './serve.mjs'
import { snapshot } from './snapshot.mjs'

const { values: opt, positionals: filters } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: 'string', default: 'uimap/config.mjs' },
    dir: { type: 'string' },
    base: { type: 'string' },
    label: { type: 'string', default: 'after' },
    jobs: { type: 'string', default: '6' },
  },
})
const { default: config } = await import(pathToFileURL(resolve(opt.config)).href)
const OUT = resolve(config.out ?? '.uimap', 'captures', opt.label)
const ASSETS = resolve(config.out ?? '.uimap', 'captures', '_assets')
mkdirSync(ASSETS, { recursive: true })

const screens = config.screens.filter((s) => !filters.length || filters.some((f) => s.id.includes(f)))
if (!screens.length) throw new Error('no screen matches')
const dupes = config.screens.map((s) => s.id).filter((id, i, all) => all.indexOf(id) !== i)
if (dupes.length) throw new Error(`duplicate screen ids: ${dupes.join(', ')}`)

const host = opt.base ? null : await serve(opt.dir ?? config.dir ?? 'dist')
const base = opt.base ?? host.url
const browser = await chromium.launch({ args: ['--lang=en-US'] })
const failed = []
const queue = [...screens]
await Promise.all(
  Array.from({ length: Number(opt.jobs) }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const t0 = performance.now()
      try {
        await captureOne(s)
        console.log(`✓ ${s.id} ${((performance.now() - t0) / 1000).toFixed(1)}s`)
      } catch (e) {
        failed.push(s.id)
        console.log(`✗ ${s.id}: ${String(e).split('\n').slice(0, 3).join(' ')}`)
      }
    }
  }),
)
await browser.close()
host?.close()
console.log(`${screens.length - failed.length} of ${screens.length} screens → ${OUT}`)
if (failed.length) process.exitCode = 1

async function captureOne(screen) {
  const vp = config.viewports[screen.viewport ?? 'desktop']
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    hasTouch: !!vp.touch,
    isMobile: !!vp.touch,
    colorScheme: screen.theme ?? 'light',
    reducedMotion: 'reduce',
    deviceScaleFactor: 1.5,
    locale: 'en-US',
    serviceWorkers: 'block',
  })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    await config.beforeEach?.(page, screen)
    await page.goto(base + (screen.path ?? '/'), { waitUntil: 'load' })
    await screen.setup?.(page)
    await page.evaluate(() => document.fonts.ready)
    await page.addStyleTag({
      content: '*,*::before,*::after{transition:none!important;caret-color:transparent!important}',
    })
    await page.waitForTimeout(screen.settle ?? 350)

    // Where each finding on this screen points: its pin on the map.
    const marks = {}
    for (const f of config.findings ?? []) {
      if (f.screen !== screen.id || !f.target) continue
      const box = await page
        .locator(f.target)
        .first()
        .boundingBox({ timeout: 1000 })
        .catch(() => null)
      if (box) marks[f.id] = [box.x, box.y, box.width, box.height].map(Math.round)
    }

    const dir = join(OUT, screen.id)
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    const png = await page.screenshot({ animations: 'disabled' })
    await sharp(png).webp({ quality: 86 }).toFile(join(dir, 'shot.webp'))
    const snap = await page.evaluate(snapshot, config.strip ?? [])
    await collectAssets(page, snap)
    writeFileSync(join(dir, 'snap.json'), JSON.stringify({ ...snap, marks, errors }))
    for (const e of errors) console.log(`  ! ${screen.id}: ${e.split('\n')[0]}`)
  } finally {
    await context.close()
  }
}

/* Every picture and font the frozen page points at, saved once by content hash. The snapshot keeps
   `asset:<file>` in its place. */
async function collectAssets(page, snap) {
  const seen = new Map()
  const save = async (raw, from) => {
    if (!raw || /^(data:|asset:|#|about:)/.test(raw)) return null
    const url = new URL(raw, from).href
    if (!url.startsWith(base) && !url.startsWith(`blob:${base}`)) return null
    if (seen.has(url)) return seen.get(url)
    const got = await page.evaluate(async (u) => {
      try {
        const r = await fetch(u)
        if (!r.ok) return null
        const b = new Uint8Array(await r.arrayBuffer())
        let s = ''
        for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192))
        return { data: btoa(s), type: r.headers.get('content-type') ?? '' }
      } catch {
        return null
      }
    }, url)
    let name = null
    if (got) {
      const buf = Buffer.from(got.data, 'base64')
      name = `asset:${createHash('sha256').update(buf).digest('hex').slice(0, 16)}.${extension(url, got.type)}`
      writeFileSync(join(ASSETS, name.slice(6)), buf)
    }
    seen.set(url, name)
    return name
  }
  const swap = async (text, re, from, decode = (u) => u) => {
    const found = new Set([...text.matchAll(re)].map((m) => m[1]))
    for (const raw of found) {
      const name = await save(decode(raw), from)
      if (name) text = text.split(raw).join(name)
    }
    return text
  }
  const html = (u) => u.replaceAll('&amp;', '&')
  const cssUrl = /url\(\s*(?:["']|&quot;)?([^"')&]+)(?:["']|&quot;)?\s*\)/g
  for (const s of snap.sheets) s.text = await swap(s.text, cssUrl, s.href || snap.url)
  snap.markup = await swap(snap.markup, /\s(?:src|href|xlink:href|poster)="([^"#]+)"/g, snap.url, html)
  snap.markup = await swap(snap.markup, cssUrl, snap.url, html)
  snap.markup = snap.markup.replace(/\ssrcset="[^"]*"/g, '')
}

function extension(url, type) {
  if (type.includes('svg')) return 'svg'
  const known = /(png|jpeg|webp|gif|woff2|ttf)/.exec(type)?.[1]
  return known ?? /\.([a-z0-9]{2,5})(?:\?|$)/i.exec(url)?.[1]?.toLowerCase() ?? 'bin'
}
