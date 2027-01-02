// A tool's SVG → the geometry the scorers read, in the pixels of the render.
//
// Reuses svgGround's reader (the same one that produces the ANSWER SHEET), so a traced path
// and an authored path are turned into subpaths by the same code and counted the same way —
// anchors after normalising to cubics. Three things trace output needs that authored art
// did not, done here as a pre-pass on a COPY of the string (the render always uses the
// original):
//
//   • inheritance — svgGround reads an element's own fill/stroke only. A `<g fill="none"
//     stroke="#000">` (common in StarVector output) would hand back centrelines as if they
//     were filled outlines. The resolved stroke is written onto the element, so svgGround's
//     own stroke refusal fires; geometry is then n/a and only pixel metrics apply.
//   • invisible elements — a fill="none" shape with no stroke, display:none, opacity 0 paint
//     nothing, but svgGround would count their outline as boundary. Dropped.
//   • CSS — `<style>` rules are not read by svgGround, so a styled output is refused
//     ('styled') rather than scored against paint it may not have.
//   • occlusion — a shape that paints solid (opaque colour, no fill or group opacity under 1)
//     is marked `data-occludes="1"`, and an inherited evenodd is written onto the element, so
//     the scorer can tell outline painted over by a later shape (geomScore makeHiddenAt).
//
// The result's `shimDoc` is a plain EditableDoc of those subpaths: scoreGeometry and
// boundaryMask read only items' subPaths, so every tool goes through them unchanged.

import { gzipSync } from 'node:zlib'
import { parseGroundTruth, unscorable, attrs, prop, STENCILS, SHAPES, type GroundShape } from '../svgGround.ts'
import { transformSubPaths } from '../../src/lib/path/geometry.ts'
import { subPathsToD } from '../../src/lib/path/model.ts'
import type { EditableDoc } from '../../src/lib/path/types.ts'
import { normalizeRoot } from './render.ts'

export interface ParsedTrace {
  /** Pixel-space shapes, or null when geometry is n/a. */
  shapes: GroundShape[] | null
  shimDoc: EditableDoc | null
  /** Why geometry is n/a (svgGround's refusal, 'styled', 'no root', …). */
  refusal: string | null
  gradientDefs: number
  bytes: number
  gzipBytes: number
  /** Path data re-serialised at 2 decimals in pixel space — size without precision games. */
  normBytes: number | null
}

interface Ctx {
  fill: string
  fillOpacity: number
  /** `opacity` multiplied down the tree. */
  opacity: number
  fillRule: string
  stroke: string
  strokeWidth: string
  hidden: boolean
}

/**
 * Paint that hides what lies under it everywhere it covers: a colour without alpha, or a
 * gradient when no stop in the file is translucent (read for the whole file, which can only
 * ever call a gradient see-through that is not).
 */
function solidPaint(fill: string, translucentStops: boolean): boolean {
  const f = fill.trim().toLowerCase()
  if (!f || f === 'none' || f === 'transparent') return false
  if (f.startsWith('url(')) return !translucentStops
  const hex = /^#([0-9a-f]{3,8})$/.exec(f)?.[1]
  if (hex) return hex.length === 4 ? hex[3] === 'f' : hex.length === 8 ? hex.slice(6) === 'ff' : true
  const fn = /^(?:rgba?|hsla?)\((.*)\)$/.exec(f)?.[1]
  if (fn) {
    const parts = fn.split(/[\s,/]+/).filter(Boolean)
    if (parts.length < 4) return true
    const a = parts[3]
    return (a.endsWith('%') ? Number.parseFloat(a) / 100 : Number.parseFloat(a)) >= 1
  }
  return true // a colour name, currentColor
}

const num = (s: string, d: number): number => {
  const n = Number.parseFloat(s)
  return Number.isFinite(n) ? n : d
}

/** Resolve inherited paint onto each shape, drop shapes that paint nothing. */
export function resolvePaint(svg: string): string {
  const stack: Ctx[] = [
    {
      fill: '#000000',
      fillOpacity: 1,
      opacity: 1,
      fillRule: 'nonzero',
      stroke: 'none',
      strokeWidth: '1',
      hidden: false,
    },
  ]
  const translucentStops =
    [...svg.matchAll(/stop-opacity\s*[=:]\s*["']?\s*([\d.]+)/g)].some((m) => Number.parseFloat(m[1]) < 1) ||
    /stop-color\s*[=:]\s*["']?\s*(?:rgba|hsla)/i.test(svg)
  // Ids of drawn shapes and groups (outside stencils is not checked: a `<use>` of a stencil
  // child is not a repeat of anything drawn, and stays unmodelled).
  const shapeIds = new Set(
    [...svg.matchAll(/<\s*(?:path|g|circle|ellipse|rect|polygon)\b[^>]*?\bid\s*=\s*["']([^"']+)["']/g)].map(
      (x) => x[1],
    ),
  )
  let inStencil = 0
  let out = ''
  let last = 0
  const re = /<\s*(\/?)\s*([\w:-]+)([^>]*?)(\/?)\s*>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(svg)) !== null) {
    const [whole, close, rawTag, body, selfClose] = m
    const tag = rawTag.replace(/^.*:/, '')
    if (STENCILS.has(tag)) {
      inStencil += close ? -1 : selfClose ? 0 : 1
      continue
    }
    if (inStencil > 0) continue
    const top = stack[stack.length - 1]
    const ctxOf = (a: Record<string, string>): Ctx => {
      const fill = prop(a, 'fill') || top.fill
      const fo = prop(a, 'fill-opacity')
      const op = prop(a, 'opacity')
      const disp = prop(a, 'display')
      const vis = prop(a, 'visibility')
      return {
        fill,
        fillOpacity: fo ? num(fo, 1) : top.fillOpacity,
        opacity: top.opacity * (op !== '' ? num(op, 1) : 1),
        fillRule: prop(a, 'fill-rule') || top.fillRule,
        stroke: prop(a, 'stroke') || top.stroke,
        strokeWidth: prop(a, 'stroke-width') || top.strokeWidth,
        hidden: top.hidden || disp === 'none' || vis === 'hidden' || (op !== '' && num(op, 1) <= 0),
      }
    }
    if (tag === 'g' || tag === 'svg') {
      if (close) {
        if (stack.length > 1) stack.pop()
      } else if (!selfClose) stack.push(ctxOf(attrs(body)))
      continue
    }
    if (tag === 'use' && !close) {
      // A `<use>` that repeats a shape in place is another FILL on that outline (LogoLab's
      // overlays: the path once, one `<use>` per see-through layer over it). The outline is
      // already counted on its target, so the copy is dropped here; the render keeps it.
      const u = attrs(body)
      const href = (u.href ?? u['xlink:href'] ?? '').trim()
      const inPlace = !u.transform && num(u.x ?? '0', 1) === 0 && num(u.y ?? '0', 1) === 0
      if (href.startsWith('#') && inPlace && shapeIds.has(href.slice(1))) {
        out += svg.slice(last, m.index)
        last = m.index + whole.length
      }
      continue
    }
    if (close || !SHAPES.has(tag)) continue
    const a = attrs(body)
    const c = ctxOf(a)
    const stroked = c.stroke !== 'none' && c.stroke !== '' && num(c.strokeWidth, 1) > 0
    const filled = c.fill !== 'none' && c.fill !== 'transparent' && c.fillOpacity > 0
    let replacement: string
    if (c.hidden || (!filled && !stroked)) replacement = ''
    else {
      let extra = ''
      if (stroked && !prop(a, 'stroke')) extra += ` stroke="${c.stroke}" stroke-width="${c.strokeWidth}"`
      if (!prop(a, 'fill')) extra += ` fill="${c.fill}"`
      if (c.fillRule === 'evenodd' && !prop(a, 'fill-rule')) extra += ' fill-rule="evenodd"'
      if (filled && c.fillOpacity >= 1 && c.opacity >= 1 && solidPaint(c.fill, translucentStops))
        extra += ' data-occludes="1"'
      replacement = extra ? whole.replace(/\s*\/?\s*>$/, (end) => `${extra}${end}`) : whole
    }
    out += svg.slice(last, m.index) + replacement
    last = m.index + whole.length
  }
  return out + svg.slice(last)
}

export function parseTraceSvg(svg: string, w: number, h: number): ParsedTrace {
  const bytes = Buffer.byteLength(svg, 'utf8')
  const gzipBytes = gzipSync(Buffer.from(svg, 'utf8'), { level: 9 }).length
  const gradientDefs = (svg.match(/<\s*(?:[\w-]+:)?(?:linear|radial)Gradient\b/g) ?? []).length
  const na = (refusal: string): ParsedTrace => ({
    shapes: null,
    shimDoc: null,
    refusal,
    gradientDefs,
    bytes,
    gzipBytes,
    normBytes: null,
  })

  let root
  try {
    root = normalizeRoot(svg, w, h)
  } catch (e) {
    return na(`no root (${(e as Error).message})`)
  }
  if (/<\s*style\b/.test(svg)) return na('styled')
  const gt = parseGroundTruth(resolvePaint(root.svg))
  const why = unscorable(gt)
  if (why) return na(why)

  const shapes = gt.shapes.map((s) => ({ ...s, subPaths: transformSubPaths(s.subPaths, root.toPixels) }))
  const shimDoc: EditableDoc = {
    viewBox: [0, 0, w, h],
    items: shapes.map((s, i) => ({
      kind: 'path' as const,
      id: `t${i}`,
      fill: /^#[0-9a-f]{6}$/i.test(s.fill ?? '') ? (s.fill as string) : '#000000',
      fillRule: 'nonzero' as const,
      subPaths: s.subPaths,
      visible: true,
    })),
  }
  const normBytes = shapes.reduce((n, s) => n + subPathsToD(s.subPaths, 2).length, 0)
  return { shapes, shimDoc, refusal: null, gradientDefs, bytes, gzipBytes, normBytes }
}
