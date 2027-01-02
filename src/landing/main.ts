// The landing page's moving parts, on top of a page that is complete without them:
//   - the stage: the hero sits over a faded wall of every trace in public/wall/
//     (scripts/gen-wall.mjs). Scrolling fades the hero out and brings the wall forward; the
//     page's own scroll then moves through the wall, which zooms, pans and filters.
//   - the stack: the hero's picture, one trace exploded into its layers (stack.ts).
//   - the inspector: one tile, the PNG and the SVG under a draggable split, with its numbers.
// No framework: this page must paint fast and the app's bundle is not loaded here.

import './landing.css'
import { stack } from './stack'
import { wireSvg } from './wire'

type SetKey = 'emoji' | 'line' | 'fluent' | 'shapes' | 'logo'
interface Tile {
  id: string
  set: SetKey
  title: string
  source: string
  vb: [number, number]
  traced: number
  shown: number
  nodes: number
  paths: number
  bytes: number
  gzip: number
  de: number
}
interface Source {
  name: string
  licence: string
  by: string
}
interface WallData {
  run: string
  sources: Record<string, Source>
  tiles: Tile[]
}

const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
const WIRE = '#5b5bd6'
/**
 * Deep enough to put one source pixel of a 512 px PNG across ~40 screen px, where the PNG's
 * staircase and the SVG's curve can be told apart. The SVG stays sharp at any depth: it is
 * laid out at the zoomed size, never scaled as a bitmap.
 */
const MAX_INSPECT_ZOOM = 40

const svgFile = (t: Tile) => `/wall/t/${t.id}.svg`
const pngFile = (t: Tile) => `/wall/t/${t.id}.webp`
const blobUrl = (svg: string) => URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} kB`)
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const svgText = new Map<string, Promise<string>>()
const loadSvg = (t: Tile) => {
  let p = svgText.get(t.id)
  if (!p) {
    p = fetch(svgFile(t)).then((r) => r.text())
    svgText.set(t.id, p)
  }
  return p
}

/** Each set's corpus in the benchmark, which shows a tile next to the other tracers' output. */
const CORPUS: Record<SetKey, string> = {
  logo: 'logos-cc0',
  emoji: 'svgemoji-v0',
  line: 'strokes-oss',
  fluent: 'fluent2',
  shapes: 'truth0',
}

const SET_NAMES: Record<SetKey, string> = {
  logo: 'Logos',
  emoji: 'Emoji',
  line: 'Line icons',
  fluent: 'Fluent emoji',
  shapes: 'Test shapes',
}

const data: Promise<WallData> = fetch('/wall/tiles.json').then((r) => {
  if (!r.ok) throw new Error(String(r.status))
  return r.json()
})

/* -------------------------------------------------------------------- stage */

// The hero's exploded trace: flat art with several shapes and few enough paths to read.
const SPECIMENS = [
  'fluent-fluent-baby-bottle-flat',
  'logo-google-photos-2020',
  'fluent-fluent-beverage-box-flat',
  'fluent-fluent-watermelon-flat',
  'logo-singlestore-icon',
  'fluent-fluent-moose-flat',
]

/** How tall the wall is at a tile size: its rows, the room under the toolbar, the bottom margin. */
const gridHeight = (tiles: number, cols: number, tile: number, pad: number) =>
  Math.ceil(tiles / cols) * (tile + 1) + 1 + pad + 48

/**
 * The wall's layout for `tiles` tiles, and the stage's height with it. Called once before the
 * tiles have arrived, with the count the page was written with: the browser jumps to #tools or
 * back to where a visitor was as soon as it can, and a stage that grew after that would leave
 * them a thousand pixels off.
 */
function layStage(tiles: number) {
  const root = $('#wall')
  const pin = $('#stage-pin')
  const view = $('#wall-view')
  const barH = $('.bar')?.offsetHeight ?? 56
  document.documentElement.style.setProperty('--bar-h', `${barH}px`)
  const w = view.clientWidth
  const cols = Math.min(34, Math.max(7, Math.round(w / (matchMedia('(hover: none)').matches ? 46 : 54))))
  const fit = (w - cols - 1) / cols
  const pad = ($('#wall-tools')?.offsetHeight ?? 56) + 8
  const h = pin.clientHeight
  const T = Math.round(h * 0.75)
  const R = Math.max(gridHeight(tiles, cols, fit, pad) - view.clientHeight, Math.round(h * 0.6))
  root.style.height = `${h + T + R}px`
  return { cols, fit, pad, T, R, start: root.getBoundingClientRect().top + scrollY - barH }
}

/**
 * One sticky screen and the page scroll that drives it:
 *   [0, T)       the hero fades and lifts away, the wall sharpens and zooms in to 1:1
 *   [T, T + R)   the page scroll moves the wall's rows past (at any zoom, the same range)
 * then the stage scrolls off like any section. Horizontal position (zoomed) is the wall's
 * own; vertical is always the page's, so a wheel, a touchpad and a phone all just scroll.
 */
function stage(wallData: WallData) {
  const pin = $('#stage-pin')
  const view = $('#wall-view')
  const grid = $('#wall-grid')
  const pct = $<HTMLOutputElement>('#wall-pct')
  const chip = $('#wall-chip')
  const hero = $('.hero')
  const tools = $('#wall-tools')
  const open = inspector(wallData)

  let cols = 20
  let fit = 52
  let z = 1
  let sx = 0
  let T = 600
  let R = 600
  let start = 0
  let p = 0
  let active = false
  /** Far enough forward to be the thing on screen: tiles click, drag and zoom from here. */
  let live = false
  let pad = 64

  /** The tiles the filter leaves, in order. */
  let shown: HTMLElement[] = []
  const tileAt = (zz: number) => fit * zz
  const gridW = (zz: number) => cols * (tileAt(zz) + 1) + 1
  const gridH = (zz: number) => gridHeight(shown.length, cols, tileAt(zz), pad)
  const maxSx = () => Math.max(0, gridW(z) - view.clientWidth)
  const maxSy = (zz = z) => Math.max(0, gridH(zz) - view.clientHeight)

  const measure = () => {
    ;({ cols, fit, pad, T, R, start } = layStage(shown.length))
    grid.style.setProperty('--pad', `${pad}px`)
  }

  const layout = () => {
    grid.style.setProperty('--cols', String(cols))
    grid.style.setProperty('--tile', `${tileAt(z)}px`)
    pct.value = `${Math.round(z * 100)}%`
  }

  const frame = () => {
    const y = scrollY - start
    p = Math.min(1, Math.max(0, y / T))
    const frac = Math.min(1, Math.max(0, (y - T) / R))
    pin.style.setProperty('--p', p.toFixed(4))
    sx = Math.min(maxSx(), Math.max(0, sx))
    view.scrollLeft = sx
    view.scrollTop = frac * maxSy()
    const now = p > 0.985 && y < T + R + pin.clientHeight * 0.4
    if (now !== active) {
      active = now
      pin.classList.toggle('is-active', active)
      chip.classList.toggle('is-on', active)
    }
    live = p > 0.45
    pin.classList.toggle('is-past', live)
    // Behind the hero the wall can be neither seen nor clicked, so Tab must not go there.
    view.inert = !live
    tools.inert = p <= 0.985
  }
  let queued = false
  const schedule = () => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      frame()
    })
  }

  // The tiles: one <img> per file, loaded when on screen, faded in when it arrives.
  const frag = document.createDocumentFragment()
  for (const [i, tile] of wallData.tiles.entries()) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'tile'
    b.dataset.i = String(i)
    b.dataset.set = tile.set
    b.tabIndex = -1
    b.setAttribute('aria-label', `${tile.title}, ${SET_NAMES[tile.set].toLowerCase()}`)
    const img = document.createElement('img')
    img.alt = ''
    img.decoding = 'async'
    // The tile is dragged to pan; the browser must not start dragging the image file.
    img.draggable = false
    img.loading = 'lazy'
    img.src = svgFile(tile)
    img.addEventListener('load', () => b.classList.add('is-in'), { once: true })
    b.append(img)
    frag.append(b)
  }
  grid.replaceChildren(frag)
  shown = [...(grid.children as HTMLCollectionOf<HTMLElement>)]
  measure()
  layout()
  frame()
  addEventListener('scroll', schedule, { passive: true })
  new ResizeObserver(() => {
    measure()
    layout()
    frame()
  }).observe(pin)

  const wallTop = () => start + T
  const scrollToY = (top: number) => window.scrollTo({ top, behavior: 'instant' as ScrollBehavior })
  for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href="#wall"]')) {
    a.addEventListener('click', (e) => {
      e.preventDefault()
      // From the keyboard the focus goes along, and the wall has to be in front to take it.
      if (e.detail === 0) {
        scrollToY(wallTop())
        frame()
        current.focus({ preventScroll: true })
      } else window.scrollTo({ top: wallTop(), behavior: reduceMotion ? 'auto' : 'smooth' })
    })
  }
  // The section starts with the hero, so arriving at /#wall from another page needs the same.
  const arrival = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  if (location.hash === '#wall' && arrival?.type === 'navigate') {
    scrollToY(wallTop())
    // The browser goes on correcting its own jump until the page has loaded.
    if (document.readyState !== 'complete') addEventListener('load', () => scrollToY(wallTop()), { once: true })
  }
  // The hero's links stay in the page while the wall is in front of them: Shift+Tab to one
  // brings the hero back, so the focus is never on something faded out.
  hero.addEventListener('focusin', () => {
    if (live) scrollToY(0)
  })

  // The wall is ONE Tab stop: 644 of them would stand between the hero and the rest of the
  // page. The arrows move along it, Home and End go to its ends.
  let current = shown[0]
  const setCurrent = (tile: HTMLElement) => {
    current.tabIndex = -1
    current = tile
    tile.tabIndex = 0
  }
  setCurrent(shown[0])
  /** Scrolls the wall, by the page and by `sx`, until a tile is clear of the toolbar and the hint. */
  const reveal = (tile: HTMLElement) => {
    const i = shown.indexOf(tile)
    const size = tileAt(z) + 1
    const x = (i % cols) * size
    const y = Math.floor(i / cols) * size
    sx = Math.min(x, Math.max(sx, x + size + 1 - view.clientWidth))
    const my = maxSy()
    // Where the page says the wall is: a Tab into it has already moved view.scrollTop.
    const at = Math.min(1, Math.max(0, (scrollY - wallTop()) / R))
    const sy = Math.min(y, Math.max(at * my, y + pad + size + 64 - view.clientHeight))
    scrollToY(wallTop() + (my > 0 ? Math.min(1, sy / my) : at) * R)
    frame()
  }
  grid.addEventListener('focusin', (e) => {
    const tile = e.target as HTMLElement
    setCurrent(tile)
    if (tile.matches(':focus-visible')) reveal(tile)
  })
  grid.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const i = shown.indexOf(current)
    const last = shown.length - 1
    const to: Record<string, number> = {
      ArrowLeft: i - 1,
      ArrowRight: i + 1,
      ArrowUp: i - cols,
      ArrowDown: Math.floor(i / cols) < Math.floor(last / cols) ? Math.min(last, i + cols) : i,
      Home: 0,
      End: last,
    }
    if (!(e.key in to)) return
    e.preventDefault()
    shown[to[e.key]]?.focus({ preventScroll: true })
  })

  /** Zoom keeping the point under (cx, cy) of the view where it is. */
  const zoomTo = (next: number, cx = view.clientWidth / 2, cy = view.clientHeight / 2) => {
    const zz = Math.min(8, Math.max(1, next))
    const k = (tileAt(zz) + 1) / (tileAt(z) + 1)
    const sy = view.scrollTop
    const nx = (sx + cx) * k - cx
    const ny = (sy - pad + cy) * k - cy + pad
    z = zz
    layout()
    sx = Math.min(maxSx(), Math.max(0, nx))
    const my = maxSy()
    if (my > 0) scrollToY(wallTop() + (Math.min(my, Math.max(0, ny)) / my) * R)
    frame()
  }

  // Filter chips, counted from the data.
  const chips = $('#wall-chips')
  const counts = new Map<string, number>([['all', wallData.tiles.length]])
  for (const t of wallData.tiles) counts.set(t.set, (counts.get(t.set) ?? 0) + 1)
  for (const c of chips.querySelectorAll<HTMLButtonElement>('.chip')) {
    const n = c.querySelector('span')
    if (n) n.textContent = String(counts.get(c.dataset.set ?? '') ?? 0)
    c.addEventListener('click', () => {
      for (const o of chips.querySelectorAll('.chip')) o.setAttribute('aria-pressed', String(o === c))
      const set = c.dataset.set
      for (const t of grid.children as HTMLCollectionOf<HTMLElement>) t.hidden = set !== 'all' && t.dataset.set !== set
      shown = [...(grid.children as HTMLCollectionOf<HTMLElement>)].filter((t) => !t.hidden)
      setCurrent(shown[0])
      sx = 0
      measure()
      layout()
      scrollToY(wallTop())
      frame()
    })
  }
  for (const el of document.querySelectorAll('[data-count]')) el.textContent = String(wallData.tiles.length)

  for (const b of document.querySelectorAll<HTMLButtonElement>('.zoom [data-zoom]')) {
    b.addEventListener('click', () => {
      const k = b.dataset.zoom
      if (k === 'fit') {
        sx = 0
        zoomTo(1)
      } else zoomTo(k === 'in' ? z * 1.5 : z / 1.5)
    })
  }
  view.addEventListener(
    'wheel',
    (e) => {
      if (!live || (!e.ctrlKey && !e.metaKey)) return
      e.preventDefault()
      const box = view.getBoundingClientRect()
      zoomTo(z * Math.exp(-e.deltaY * 0.002), e.clientX - box.left, e.clientY - box.top)
    },
    { passive: false },
  )

  // Drag pans: across is the wall's, down is the page's. Touch keeps its native vertical
  // scroll and pans across only.
  let dragged = false
  view.addEventListener('pointerdown', (e) => {
    if (!live || e.button !== 0) return
    if (e.pointerType !== 'mouse' && z <= 1.001) return
    // No text selection, no native drag: the press is the pan's.
    if (e.pointerType === 'mouse') e.preventDefault()
    const x0 = e.clientX
    const y0 = e.clientY
    const sx0 = sx
    const top0 = scrollY
    dragged = false
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0
      const dy = ev.clientY - y0
      if (!dragged && Math.hypot(dx, dy) < 5) return
      if (!dragged) {
        dragged = true
        view.setPointerCapture(e.pointerId)
        view.classList.add('is-panning')
      }
      sx = sx0 - dx
      if (e.pointerType === 'mouse') {
        const my = maxSy()
        // A drag moves through the wall, never past either end of it into the page.
        const lo = Math.min(top0, wallTop())
        scrollToY(Math.min(wallTop() + R, Math.max(lo, top0 - (my > 0 ? (dy * R) / my : dy))))
      }
      frame()
    }
    const up = () => {
      view.removeEventListener('pointermove', move)
      view.removeEventListener('pointerup', up)
      view.removeEventListener('pointercancel', up)
      view.classList.remove('is-panning')
    }
    view.addEventListener('pointermove', move)
    view.addEventListener('pointerup', up)
    view.addEventListener('pointercancel', up)
  })
  grid.addEventListener('click', (e) => {
    if (dragged && e.detail) {
      dragged = false
      return
    }
    if (!live) return
    const tile = (e.target as HTMLElement).closest<HTMLElement>('.tile')
    if (!tile) return
    setCurrent(tile)
    void open(wallData.tiles[Number(tile.dataset.i)])
  })
}

/* ------------------------------------------------------------------ Compare */

interface CompareData {
  png: string
  plain: string
  wired: string
  vb: [number, number]
  left: string
  right: string
}

/** The PNG and the SVG under a draggable split, zoomable, for the inspector. */
class Compare {
  readonly el: HTMLElement
  private px = document.createElement('img')
  private vec = document.createElement('img')
  private tagL = document.createElement('span')
  private tagR = document.createElement('span')
  private knob = document.createElement('button')
  private data: CompareData | null = null
  zoom = 1
  wired = true
  private focus: [number, number] = [0.5, 0.5]
  private split = 50
  onZoom: (z: number) => void = () => {}

  constructor(el: HTMLElement) {
    this.el = el
    el.textContent = ''
    const pxLayer = document.createElement('div')
    pxLayer.className = 'cmp__layer cmp__px'
    this.px.alt = ''
    pxLayer.append(this.px)
    const vecLayer = document.createElement('div')
    vecLayer.className = 'cmp__layer cmp__vec'
    this.vec.alt = ''
    vecLayer.append(this.vec)
    this.tagL.className = 'cmp__tag cmp__tag--l'
    this.tagR.className = 'cmp__tag cmp__tag--r'
    const bar = document.createElement('div')
    bar.className = 'cmp__bar'
    this.knob.type = 'button'
    this.knob.className = 'cmp__knob'
    this.knob.setAttribute('role', 'slider')
    this.knob.setAttribute('aria-label', 'Split between the PNG and the SVG')
    this.knob.setAttribute('aria-valuemin', '0')
    this.knob.setAttribute('aria-valuemax', '100')
    this.knob.textContent = '⇔'
    bar.append(this.knob)
    el.append(pxLayer, vecLayer, this.tagL, this.tagR, bar)
    this.setSplit(50)
    this.bindSplit()
    this.bindPan()
    new ResizeObserver(() => this.layout()).observe(el)
  }

  set(data: CompareData) {
    this.data = data
    this.px.src = data.png
    this.vec.src = this.wired ? data.wired : data.plain
    this.tagL.textContent = data.left
    this.tagR.textContent = data.right
    this.layout()
  }

  showWire(on: boolean) {
    this.wired = on
    if (this.data) this.vec.src = on ? this.data.wired : this.data.plain
  }

  setZoom(z: number, at?: [number, number]) {
    const next = Math.min(MAX_INSPECT_ZOOM, Math.max(1, z))
    if (at) {
      // Keep the point under `at` (fractions of the box) where it is.
      const s = this.el.clientWidth
      const [l, t] = this.offset()
      const [w, h] = this.size(this.zoom)
      const ux = (at[0] * s - l) / w
      const uy = (at[1] * s - t) / h
      const [w2, h2] = this.size(next)
      this.focus = [(ux * w2 - at[0] * s + s / 2) / w2, (uy * h2 - at[1] * s + s / 2) / h2]
    }
    this.zoom = next
    this.layout()
    this.onZoom(next)
  }

  setSplit(pct: number) {
    this.split = Math.min(100, Math.max(0, pct))
    this.el.style.setProperty('--split', `${this.split}%`)
    this.knob.setAttribute('aria-valuenow', String(Math.round(this.split)))
  }

  /** The picture's size at a zoom: zoom 1 fits the longer side to the box. */
  private size(z: number): [number, number] {
    const s = this.el.clientWidth * z
    const [w, h] = this.data?.vb ?? [1, 1]
    return w >= h ? [s, (s * h) / w] : [(s * w) / h, s]
  }

  private offset(): [number, number] {
    const s = this.el.clientWidth
    const [w, h] = this.size(this.zoom)
    const axis = (len: number, f: number) =>
      len <= s ? (s - len) / 2 : Math.min(0, Math.max(s - len, s / 2 - f * len))
    return [axis(w, this.focus[0]), axis(h, this.focus[1])]
  }

  layout() {
    if (!this.data || !this.el.clientWidth) return
    const [w, h] = this.size(this.zoom)
    const [l, t] = this.offset()
    // Size, not a CSS scale: an <img> of an SVG is rasterized at its LAYOUT size, so a
    // transform would show a blown-up bitmap of the vector, the one thing this must not do.
    for (const node of [this.px, this.vec]) {
      node.style.width = `${w}px`
      node.style.height = `${h}px`
      node.style.left = `${l}px`
      node.style.top = `${t}px`
    }
  }

  private bindSplit() {
    const move = (e: PointerEvent) => {
      const box = this.el.getBoundingClientRect()
      this.setSplit(((e.clientX - box.left) / box.width) * 100)
    }
    this.knob.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
      this.knob.setPointerCapture(e.pointerId)
      const up = () => {
        this.knob.removeEventListener('pointermove', move)
        this.knob.removeEventListener('pointerup', up)
      }
      this.knob.addEventListener('pointermove', move)
      this.knob.addEventListener('pointerup', up)
    })
    this.knob.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 10 : 2
      if (e.key === 'ArrowLeft') this.setSplit(this.split - step)
      else if (e.key === 'ArrowRight') this.setSplit(this.split + step)
      else return
      e.preventDefault()
    })
  }

  /** Drag the picture to pan; a drag that barely moves is a click that moves the split. */
  private bindPan() {
    this.px.draggable = false
    this.vec.draggable = false
    this.el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      // The press is the pan's: no native image drag, no text selection.
      if (e.pointerType === 'mouse') e.preventDefault()
      const box = this.el.getBoundingClientRect()
      const start = [e.clientX, e.clientY]
      const f0 = [...this.focus]
      const [w, h] = this.size(this.zoom)
      let moved = false
      this.el.setPointerCapture(e.pointerId)
      const move = (ev: PointerEvent) => {
        const dx = ev.clientX - start[0]
        const dy = ev.clientY - start[1]
        if (!moved && Math.hypot(dx, dy) < 4) return
        moved = true
        if (this.zoom <= 1) return
        this.el.classList.add('is-panning')
        // Clamped to what the offset clamp allows, so a pan past the edge does not have to
        // be undone before the picture moves back.
        const clamp = (v: number, len: number) => {
          const lo = Math.min(0.5, box.width / 2 / len)
          return Math.min(1 - lo, Math.max(lo, v))
        }
        this.focus = [clamp(f0[0] - dx / w, w), clamp(f0[1] - dy / h, h)]
        this.layout()
      }
      const up = (ev: PointerEvent) => {
        this.el.removeEventListener('pointermove', move)
        this.el.removeEventListener('pointerup', up)
        this.el.classList.remove('is-panning')
        if (!moved) this.setSplit(((ev.clientX - box.left) / box.width) * 100)
      }
      this.el.addEventListener('pointermove', move)
      this.el.addEventListener('pointerup', up)
    })
    this.el.addEventListener(
      'wheel',
      (e) => {
        // The page behind is locked while the inspector is open, so a plain wheel has
        // nothing else to do: it zooms, like a map. (A pinch arrives as ctrl + wheel.)
        e.preventDefault()
        const box = this.el.getBoundingClientRect()
        const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
        this.setZoom(this.zoom * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0025)), [
          (e.clientX - box.left) / box.width,
          (e.clientY - box.top) / box.height,
        ])
      },
      { passive: false },
    )
  }
}

/* ---------------------------------------------------------------- inspector */

function inspector(wall: WallData) {
  const dialog = $<HTMLDialogElement>('#insp')
  const cmp = new Compare($('#insp-cmp'))
  const zoom = $<HTMLInputElement>('#insp-zoom')
  const zoomOut = $<HTMLOutputElement>('#insp-zoom-out')
  const nodes = $<HTMLInputElement>('#insp-nodes')
  const dl = $<HTMLAnchorElement>('#insp-dl')
  const cases = $<HTMLAnchorElement>('#insp-cases')
  const urls: string[] = []

  // The slider is logarithmic: every step doubles alike, from 1× to the last pixel.
  zoom.max = String(Math.log2(MAX_INSPECT_ZOOM))
  const showZoom = (z: number) => {
    zoom.value = String(Math.log2(z))
    zoomOut.value = `${z.toFixed(1).replace(/\.0$/, '')}×`
    zoom.setAttribute('aria-valuetext', zoomOut.value)
  }
  cmp.onZoom = showZoom
  zoom.addEventListener('input', () => cmp.setZoom(2 ** Number(zoom.value)))
  nodes.addEventListener('change', () => cmp.showWire(nodes.checked))
  $('#insp-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close()
  })

  return async (tile: Tile) => {
    const src = wall.sources[tile.source]
    $('#insp-set').textContent = tile.set === 'line' ? `Line icon · ${src?.name ?? ''}` : (src?.name ?? '')
    $('#insp-title').textContent = tile.set === 'emoji' ? tile.title : cap(tile.title)
    const rows: [string, string][] = [
      ['Nodes', String(tile.nodes)],
      ['Paths', String(tile.paths)],
      ['Size', `${kb(tile.gzip)} gz`],
      ['Mean ΔE', tile.de.toFixed(3)],
      ['Uncompressed', kb(tile.bytes)],
      ['Input', `${tile.traced} px`],
    ]
    $('#insp-stats').replaceChildren(
      ...rows.map(([k, v]) => {
        const div = document.createElement('div')
        const dt = document.createElement('dt')
        const dd = document.createElement('dd')
        dt.textContent = k
        dd.textContent = v
        div.append(dt, dd)
        return div
      }),
    )
    const shown = tile.shown < tile.traced ? ` The PNG is shown at ${tile.shown} px here.` : ''
    $('#insp-note').textContent =
      `Traced from a ${tile.traced} px PNG in benchmark run ${wall.run}, with the settings the benchmark uses for LogoLab.${shown} Mean ΔE is the average color difference between the rendered SVG and that PNG; 0 is identical.`
    const mark = tile.set === 'logo' ? ` The mark is a trademark of its owner, shown here as test material only.` : ''
    $('#insp-credit').textContent = src ? `Source art: ${src.name} © ${src.by}, ${src.licence}.${mark}` : ''
    dl.href = svgFile(tile)
    dl.download = `${tile.id}.svg`
    // A tile is `<set>-<case>` (scripts/gen-wall.mjs).
    const q = tile.id.slice(tile.set.length + 1)
    cases.href = `/labs/bench/cases?${new URLSearchParams({ corpus: CORPUS[tile.set], q })}`

    if (!dialog.open) dialog.showModal()
    cmp.setZoom(1)
    cmp.setSplit(50)
    const svg = await loadSvg(tile)
    for (const u of urls.splice(0)) URL.revokeObjectURL(u)
    const wired = blobUrl(wireSvg(svg, { fills: 'original', edges: true, nodes: true, handles: true, color: WIRE }))
    urls.push(wired)
    cmp.set({
      png: pngFile(tile),
      plain: svgFile(tile),
      wired,
      vb: tile.vb,
      left: `PNG · ${tile.traced} px`,
      right: `SVG · ${tile.nodes} nodes`,
    })
  }
}

/* --------------------------------------------------------------------- copy */

for (const b of document.querySelectorAll<HTMLButtonElement>('.copy')) {
  b.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(b.dataset.copy ?? '')
      b.textContent = 'Copied'
    } catch {
      b.textContent = 'Select it'
    }
    setTimeout(() => {
      b.textContent = 'Copy'
    }, 1600)
  })
}

// Everything here that is dragged pans or splits; none of it is a file to drag out.
document.addEventListener('dragstart', (e) => {
  if ((e.target as Element | null)?.closest?.('.cmp, .wall__view, .stk')) e.preventDefault()
})

layStage(Number($('[data-count]').textContent))
data.then(
  (w) => {
    stage(w)
    const host = $('#stack')
    if (host) {
      const byId = new Map(w.tiles.map((t) => [t.id, t]))
      const list = SPECIMENS.map((id) => byId.get(id)).filter((t): t is Tile => !!t)
      stack(
        host,
        list.map((t) => ({ ...t, title: `${cap(t.title)} · ${w.sources[t.source]?.name ?? ''}` })),
        WIRE,
        reduceMotion,
      )
    }
  },
  () => {
    $('#wall').style.height = ''
    const cue = $('#stage-cue')
    if (cue) cue.textContent = 'The wall could not be loaded. Reload to try again.'
  },
)
