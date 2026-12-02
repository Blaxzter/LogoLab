// What the studio shows and exports: the force-coloured doc, its SVG, stats and palette.

import { useMemo } from 'react'
import { hexToRgb, normalizeHex } from '../../../lib/colorUtils'
import { docStats, serializeTrace, svgPathCount } from '../../../lib/path/model'
import type { EditableDoc } from '../../../lib/path/types'
import { forceColorDoc } from './forceColorDoc'

export function useTraceOutput({
  doc,
  forceColorOn,
  forceColor,
  separateShapes,
}: {
  doc: EditableDoc | null
  forceColorOn: boolean
  forceColor: string
  /** One `<path>` per shape rather than per colour (the export menu's "Separate shapes"). */
  separateShapes: boolean
}) {
  const derivedDoc = useMemo(() => {
    if (!doc) return null
    return forceColorOn ? forceColorDoc(doc, forceColor) : doc
  }, [doc, forceColorOn, forceColor])

  // Auto-extracted flat palette: the distinct solid fills of the base doc (not the
  // force-coloured one) in paint order, with alpha from fill-opacity. Gradient
  // items are skipped. Seeds the palette editor.
  const autoPalette = useMemo(() => {
    if (!doc) return []
    const seen = new Set<string>()
    const out: { r: number; g: number; b: number; a?: number }[] = []
    for (const it of doc.items) {
      if (it.kind !== 'path' || it.gradient) continue
      const hex = normalizeHex(it.fill === 'none' && it.stroke ? it.stroke.color : it.fill)
      if (!hex) continue
      const a = it.fillOpacity !== undefined && it.fillOpacity < 1 ? Math.round(it.fillOpacity * 255) : 255
      const key = `${hex}-${a}`
      if (seen.has(key)) continue
      seen.add(key)
      const rgb = hexToRgb(hex)
      if (rgb) out.push(a < 255 ? { ...rgb, a } : rgb)
    }
    return out
  }, [doc])

  // Compact, at the precision the viewBox calls for (issue #71) — what the export writes,
  // and what the working logo becomes, so the Editor tab opens the same structure.
  const svgText = useMemo(
    () => (derivedDoc ? serializeTrace(derivedDoc, { separateShapes }) : null),
    [derivedDoc, separateShapes],
  )
  const svgBytes = useMemo(() => (svgText ? new TextEncoder().encode(svgText).length : 0), [svgText])
  const stats = useMemo(() => (derivedDoc ? docStats(derivedDoc) : null), [derivedDoc])
  // The file's own count: with Separate shapes a colour is several <path>s. `stats.paths`
  // stays the doc's (one per colour), which the Paths panel lists.
  const svgPaths = useMemo(() => (svgText ? svgPathCount(svgText) : 0), [svgText])

  return { derivedDoc, autoPalette, svgText, svgBytes, svgPaths, stats }
}
