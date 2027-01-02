// The hero's picture: one trace taken apart in 3D. The PNG it came from lies face up, tilts
// into an isometric view, and the SVG's paths lift off it one by one, each on its own plane
// with its outline and nodes, in the order they are painted. Then the layers settle back onto
// each other, the picture turns face up again, and what is left is the SVG.
//
// Each layer is the WHOLE path, including the part the paths above it cover. That is what a
// stacked trace is, and the exploded view is the one place it can be seen.

import { geometry, wireSvg } from './wire'

const NS = 'http://www.w3.org/2000/svg'

export interface StackTile {
  id: string
  title: string
  vb: [number, number]
  traced: number
  nodes: number
  gzip: number
}

interface Layer {
  fill: string
  wire: string
  colour: string
  nodes: number
}

/** One document per path: the path alone (its gradient defs kept), and the same with its wire. */
function layers(svg: string, color: string): Layer[] {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = doc.documentElement
  const defs = root.querySelector('defs')
  const vb = root.getAttribute('viewBox') ?? '0 0 512 512'
  return [...root.querySelectorAll('path')].map((p) => {
    const one = doc.implementation.createDocument(NS, 'svg', null)
    const r = one.documentElement
    r.setAttribute('viewBox', vb)
    if (defs) r.append(one.importNode(defs, true))
    r.append(one.importNode(p, true))
    const text = new XMLSerializer().serializeToString(one)
    const fill = p.getAttribute('fill') ?? ''
    const ref = /^url\(#([^)]+)\)$/.exec(fill)
    const colour = ref ? (doc.getElementById(ref[1])?.querySelector('stop')?.getAttribute('stop-color') ?? fill) : fill
    return {
      fill: text,
      wire: wireSvg(text, { fills: 'original', edges: true, nodes: true, color }),
      colour,
      nodes: geometry(p.getAttribute('d') ?? '').anchors.length / 2,
    }
  })
}

const url = (svg: string) => URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const kb = (n: number) => `${(n / 1024).toFixed(1)} kB`

export function stack(host: HTMLElement, tiles: StackTile[], color: string, reduceMotion: boolean) {
  const scene = document.createElement('div')
  scene.className = 'stk__scene'
  const sway = document.createElement('div')
  sway.className = 'stk__sway'
  const rig = document.createElement('div')
  rig.className = 'stk__rig'
  sway.append(rig)
  scene.append(sway)
  const tag = document.createElement('p')
  tag.className = 'stk__tag'
  const cap = document.createElement('p')
  cap.className = 'stk__cap'
  const name = document.createElement('span')
  const pause = document.createElement('button')
  pause.type = 'button'
  pause.className = 'stk__pause'
  cap.append(name)
  // Nothing cycles under reduced motion, so there is nothing to pause.
  if (!reduceMotion) cap.append(pause)
  // The layers panel every vector editor has: top of the stack first.
  const panel = document.createElement('ol')
  panel.className = 'stk__panel'
  panel.setAttribute('aria-label', 'Paths, top first')
  const view = document.createElement('div')
  view.className = 'stk__view'
  view.append(scene, panel)
  host.replaceChildren(view, tag, cap)

  let urls: string[] = []
  let visible = true
  // Pointing at the stack holds it where it is, so the layers panel can be read.
  let held = false
  let paused = false
  const showPaused = () => {
    host.classList.toggle('is-paused', paused)
    pause.setAttribute('aria-label', paused ? 'Play the animation' : 'Pause the animation')
  }
  showPaused()
  pause.addEventListener('click', () => {
    paused = !paused
    showPaused()
  })
  host.addEventListener('pointerenter', () => {
    held = true
  })
  host.addEventListener('pointerleave', () => {
    held = false
  })
  new IntersectionObserver((e) => {
    visible = e.some((x) => x.isIntersecting)
  }).observe(host)

  const build = async (tile: StackTile) => {
    const svg = await (await fetch(`/wall/t/${tile.id}.svg`)).text()
    const ls = layers(svg, color)
    for (const u of urls) URL.revokeObjectURL(u)
    urls = []
    const src = (s: string) => {
      const u = url(s)
      urls.push(u)
      return u
    }
    const planes: HTMLElement[] = []
    const png = document.createElement('div')
    png.className = 'stk__plane stk__png'
    const pi = new Image()
    pi.alt = ''
    pi.src = `/wall/t/${tile.id}.webp`
    png.append(pi)
    const decodes = [pi.decode().catch(() => {})]
    ls.forEach((l, i) => {
      const plane = document.createElement('div')
      plane.className = 'stk__plane stk__layer'
      plane.style.setProperty('--i', String(i))
      const f = new Image()
      f.alt = ''
      f.src = src(l.fill)
      const w = new Image()
      w.alt = ''
      w.className = 'stk__wire'
      w.src = src(l.wire)
      const label = document.createElement('span')
      label.className = 'stk__lbl'
      label.textContent = String(i + 1).padStart(2, '0')
      plane.append(f, w, label)
      planes.push(plane)
      decodes.push(
        f.decode().catch(() => {}),
        w.decode().catch(() => {}),
      )
    })
    await Promise.all(decodes)
    rig.style.setProperty('--n', String(ls.length))
    rig.replaceChildren(png, ...planes)
    panel.replaceChildren(
      ...ls
        .map((l, i) => {
          const li = document.createElement('li')
          li.style.setProperty('--i', String(i))
          const sw = document.createElement('i')
          sw.style.background = l.colour
          const label = document.createElement('span')
          label.textContent = `Path ${String(i + 1).padStart(2, '0')}`
          const n = document.createElement('b')
          n.textContent = `${l.nodes} nodes`
          li.append(sw, label, n)
          // Point at a row, and its plane stands out of the stack.
          li.addEventListener('pointerenter', () => planes[i].classList.add('is-hot'))
          li.addEventListener('pointerleave', () => planes[i].classList.remove('is-hot'))
          return li
        })
        .reverse(),
    )
    name.textContent = tile.title
    return ls.length
  }

  const set = (state: string, text?: string) => {
    rig.dataset.state = state
    if (text !== undefined) tag.textContent = text
  }

  const run = async () => {
    let at = 0
    for (;;) {
      const tile = tiles[at % tiles.length]
      at++
      host.classList.add('is-swap')
      await wait(reduceMotion ? 0 : 350)
      const n = await build(tile)
      set('flat', `PNG · ${tile.traced} px`)
      host.classList.remove('is-swap')
      if (reduceMotion) {
        set('lift', `${n} paths · ${tile.nodes} nodes`)
        return
      }
      const step = async (ms: number) => {
        await wait(ms)
        while (!visible || document.hidden || held || paused) await wait(300)
      }
      await step(1300)
      set('tilt')
      await step(1000)
      set('lift', `${n} paths · ${tile.nodes} nodes`)
      await step(900 + n * 160 + 2600)
      set('settle')
      await step(900)
      set('face', `SVG · ${tile.nodes} nodes · ${kb(tile.gzip)} gzipped`)
      await step(2600)
    }
  }
  void run()
}
