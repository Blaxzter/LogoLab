// A trace drawn as a vector editor shows it: the outline of every path and its nodes, over
// the fills. Built as an SVG DOCUMENT (shown through an <img>), so the page never mixes the
// tiles' gradient ids into its own DOM.
//
// The rule that makes it readable: LogoLab writes STACKED output, so a shape often continues
// under the shapes in front of it (a hair shape runs on under the face). Drawn as plain
// hairlines over the picture, those hidden stretches cross the art and read as nonsense. So
// each outline is drawn straight after its own path, and every later path paints over the
// stretch it hides, exactly as it hides the fill; a node is drawn only where no later opaque
// path covers it.

const NS = 'http://www.w3.org/2000/svg'

export interface Geometry {
  /** x, y per node */
  anchors: number[]
  /** node x, node y, handle x, handle y per Bézier handle */
  handles: number[]
}

/** The nodes and handles of one path's data (absolute and relative commands, all of them). */
export function geometry(d: string): Geometry {
  const tok = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? []
  const anchors: number[] = []
  const handles: number[] = []
  let i = 0
  let cmd = ''
  let x = 0
  let y = 0
  let sx = 0
  let sy = 0
  let cx = 0
  let cy = 0
  let last = ''
  const n = () => Number(tok[i++])
  const isCmd = (t: string | undefined) => t !== undefined && /[A-Za-z]/.test(t)
  const handle = (ax: number, ay: number, hx: number, hy: number) => {
    if (Math.abs(ax - hx) + Math.abs(ay - hy) > 1e-6) handles.push(ax, ay, hx, hy)
  }
  while (i < tok.length) {
    if (isCmd(tok[i])) cmd = tok[i++]
    else if (!cmd) {
      i++
      continue
    }
    const rel = cmd !== cmd.toUpperCase()
    const C = cmd.toUpperCase()
    const ox = rel ? x : 0
    const oy = rel ? y : 0
    switch (C) {
      case 'M':
        x = ox + n()
        y = oy + n()
        sx = x
        sy = y
        anchors.push(x, y)
        cmd = rel ? 'l' : 'L'
        break
      case 'L':
        x = ox + n()
        y = oy + n()
        anchors.push(x, y)
        break
      case 'H':
        x = ox + n()
        anchors.push(x, y)
        break
      case 'V':
        y = oy + n()
        anchors.push(x, y)
        break
      case 'C':
      case 'S': {
        let x1: number
        let y1: number
        if (C === 'C') {
          x1 = ox + n()
          y1 = oy + n()
        } else {
          const smooth = last === 'C' || last === 'S'
          x1 = smooth ? 2 * x - cx : x
          y1 = smooth ? 2 * y - cy : y
        }
        const x2 = ox + n()
        const y2 = oy + n()
        const ex = ox + n()
        const ey = oy + n()
        handle(x, y, x1, y1)
        handle(ex, ey, x2, y2)
        cx = x2
        cy = y2
        x = ex
        y = ey
        anchors.push(x, y)
        break
      }
      case 'Q':
      case 'T': {
        let qx: number
        let qy: number
        if (C === 'Q') {
          qx = ox + n()
          qy = oy + n()
        } else {
          const smooth = last === 'Q' || last === 'T'
          qx = smooth ? 2 * x - cx : x
          qy = smooth ? 2 * y - cy : y
        }
        const ex = ox + n()
        const ey = oy + n()
        handle(x, y, qx, qy)
        handle(ex, ey, qx, qy)
        cx = qx
        cy = qy
        x = ex
        y = ey
        anchors.push(x, y)
        break
      }
      case 'A':
        i += 5
        x = ox + n()
        y = oy + n()
        anchors.push(x, y)
        break
      case 'Z':
        x = sx
        y = sy
        // A number straight after Z is malformed; skip it rather than loop on it.
        if (i < tok.length && !isCmd(tok[i])) i++
        break
      default:
        i++
    }
    last = C
  }
  return { anchors, handles }
}

export interface WireOptions {
  /** How the fills are painted under the outlines. */
  fills: 'original' | 'tint'
  /** The page colour a tint mixes toward. */
  paper?: string
  edges: boolean
  nodes: boolean
  handles?: boolean
  color: string
  /**
   * Screen px per user unit, when the picture is shown at ONE size: widths are baked in, and
   * the draw-on animation can use a dash. Without it the lines use non-scaling strokes and
   * stay the same width at any zoom (the inspector).
   */
  k?: number
  /** SMIL timeline (seconds), only with `k`: outlines draw on, then the nodes appear. */
  animate?: { draw?: [number, number]; nodes?: number }
}

const hex = (c: string): [number, number, number] | null => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim())
  if (!m) return null
  const h = m[1].length === 3 ? [...m[1]].map((ch) => ch + ch).join('') : m[1]
  return [0, 2, 4].map((o) => Number.parseInt(h.slice(o, o + 2), 16)) as [number, number, number]
}
const toHex = (rgb: number[]) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t)

/** A paint's colour (a gradient's mean stop), or null for none. */
function paintRgb(doc: Document, paint: string | null): [number, number, number] | null {
  if (!paint || paint === 'none') return null
  const ref = /^url\(#([^)]+)\)$/.exec(paint.trim())
  if (!ref) return hex(paint)
  const stops = [...(doc.getElementById(ref[1])?.querySelectorAll('stop') ?? [])]
    .map((s) => hex(s.getAttribute('stop-color') ?? ''))
    .filter((c): c is [number, number, number] => !!c)
  if (!stops.length) return null
  return [0, 1, 2].map((ch) => stops.reduce((sum, s) => sum + s[ch], 0) / stops.length) as [number, number, number]
}

/** The solid colours a trace is painted in (gradient stops included), for the region map. */
export function palette(svg: string): [number, number, number][] {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const out = new Map<string, [number, number, number]>()
  for (const p of doc.querySelectorAll('path')) {
    for (const attr of ['fill', 'stroke']) {
      const v = p.getAttribute(attr)
      const c = v && !v.startsWith('url(') ? hex(v) : null
      if (c) out.set(toHex(c), c)
    }
  }
  for (const s of doc.querySelectorAll('stop')) {
    const c = hex(s.getAttribute('stop-color') ?? '')
    if (c) out.set(toHex(c), c)
  }
  return [...out.values()]
}

let probe: CanvasRenderingContext2D | null = null

export function wireSvg(svg: string, o: WireOptions): string {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = doc.documentElement
  const paths = [...root.querySelectorAll('path')]
  const paper = hex(o.paper ?? '#ffffff') ?? [255, 255, 255]
  const k = o.k
  const px = (v: number) => (k ? String(v / k) : String(v))
  const scaling = k ? null : 'non-scaling-stroke'
  const el = (name: string, attrs: Record<string, string | null>) => {
    const e = doc.createElementNS(NS, name)
    for (const [a, v] of Object.entries(attrs)) if (v !== null) e.setAttribute(a, v)
    return e
  }

  const geo = paths.map((p) => geometry(p.getAttribute('d') ?? ''))
  // What each path hides: a filled path, painted later, hides what lies inside it.
  probe ??= document.createElement('canvas').getContext('2d')
  const covers = paths.map((p) => {
    const fill = p.getAttribute('fill')
    return fill === 'none' ? null : new Path2D(p.getAttribute('d') ?? '')
  })
  const span = Number(root.getAttribute('viewBox')?.split(/[\s,]+/)[2] ?? 512)
  const eps = span * 0.004
  const hidden = (from: number, x: number, y: number) => {
    if (!probe) return false
    for (let j = from + 1; j < covers.length; j++) {
      const c = covers[j]
      if (!c) continue
      // Inside, and not merely ON the edge it shares with the shape in front.
      if (
        probe.isPointInPath(c, x, y) &&
        probe.isPointInPath(c, x + eps, y) &&
        probe.isPointInPath(c, x - eps, y) &&
        probe.isPointInPath(c, x, y + eps) &&
        probe.isPointInPath(c, x, y - eps)
      )
        return true
    }
    return false
  }

  if (o.fills === 'tint') {
    for (const p of paths) {
      for (const attr of ['fill', 'stroke']) {
        const c = paintRgb(doc, p.getAttribute(attr))
        if (c) p.setAttribute(attr, toHex(mix(c, paper, 0.72)))
      }
    }
  }

  const draw = o.animate?.draw
  paths.forEach((p, i) => {
    if (!o.edges) return
    const w = el('path', {
      d: p.getAttribute('d'),
      fill: 'none',
      stroke: o.color,
      'stroke-width': px(1.4),
      'stroke-linejoin': 'round',
      'vector-effect': scaling,
      pathLength: draw ? '1' : null,
      'stroke-dasharray': draw ? '1' : null,
      'stroke-dashoffset': draw ? '1' : null,
    })
    if (draw) {
      w.append(
        el('animate', {
          attributeName: 'stroke-dashoffset',
          values: '1;0',
          begin: `${draw[0] + (i / Math.max(1, paths.length)) * 0.5}s`,
          dur: `${draw[1]}s`,
          fill: 'freeze',
          calcMode: 'spline',
          keyTimes: '0;1',
          keySplines: '0.45 0 0.2 1',
        }),
      )
    }
    p.after(w)
  })

  if (o.nodes || o.handles) {
    const nodes: string[] = []
    const arms: string[] = []
    const tips: string[] = []
    geo.forEach((g, i) => {
      const seen = new Set<string>()
      for (let a = 0; a + 1 < g.anchors.length; a += 2) {
        const [x, y] = [g.anchors[a], g.anchors[a + 1]]
        const key = `${x.toFixed(2)},${y.toFixed(2)}`
        if (seen.has(key) || hidden(i, x, y)) continue
        seen.add(key)
        nodes.push(`M${x} ${y}h0`)
      }
      if (!o.handles) return
      for (let h = 0; h + 3 < g.handles.length; h += 4) {
        const [ax, ay, hx, hy] = g.handles.slice(h, h + 4)
        if (hidden(i, ax, ay)) continue
        arms.push(`M${ax} ${ay}L${hx} ${hy}`)
        tips.push(`M${hx} ${hy}h0`)
      }
    })
    const pop = o.animate?.nodes
    const g = el('g', { opacity: pop !== undefined ? '0' : null })
    if (pop !== undefined) {
      g.append(
        el('animate', {
          attributeName: 'opacity',
          values: '0;1',
          begin: `${pop}s`,
          dur: '0.35s',
          fill: 'freeze',
        }),
      )
    }
    const line = { fill: 'none', 'vector-effect': scaling }
    if (arms.length) {
      g.append(el('path', { ...line, d: arms.join(''), stroke: o.color, 'stroke-width': px(1), opacity: '0.75' }))
      g.append(
        el('path', { ...line, d: tips.join(''), stroke: o.color, 'stroke-width': px(5), 'stroke-linecap': 'round' }),
      )
    }
    if (nodes.length) {
      const d = nodes.join('')
      g.append(el('path', { ...line, d, stroke: o.color, 'stroke-width': px(7), 'stroke-linecap': 'square' }))
      g.append(el('path', { ...line, d, stroke: '#ffffff', 'stroke-width': px(4.2), 'stroke-linecap': 'square' }))
    }
    root.append(g)
  }
  return new XMLSerializer().serializeToString(doc)
}
