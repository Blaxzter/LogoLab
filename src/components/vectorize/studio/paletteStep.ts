// The palette after an undo or redo. Its own .ts so a test can reach it.

import { normalizeHex, rgbToHex } from '../../../lib/colorUtils.ts'
import { paintOpacity, representativePaint } from '../../../lib/path/model.ts'
import type { EditableDoc } from '../../../lib/path/types'
import type { VectorizeOptions } from '../../../types'

type Palette = NonNullable<VectorizeOptions['palette']>

/** Colour → opacity (0–255), the first path of each colour speaking for it. */
function opacities(doc: EditableDoc): Map<string, number> {
  const out = new Map<string, number>()
  for (const it of doc.items) {
    if (it.kind !== 'path') continue
    const hex = normalizeHex(representativePaint(it))
    if (hex && !out.has(hex)) out.set(hex, Math.round(paintOpacity(it) * 255))
  }
  return out
}

/**
 * `palette` with the opacities the step from `before` to `after` moved. An
 * opacity-only palette edit is a change to the artwork and part of the history; the
 * palette is an option and is not, so a step has to carry it along, or the sliders
 * keep the undone value and the next trace brings it back. The same array when the
 * step moved none.
 */
export function paletteAfterStep(palette: Palette, before: EditableDoc, after: EditableDoc): Palette {
  const was = opacities(before)
  const now = opacities(after)
  let moved = false
  const next = palette.map((c) => {
    const hex = rgbToHex(c)
    const a = now.get(hex)
    if (a === undefined || !was.has(hex) || was.get(hex) === a) return c
    moved = true
    const rgb = { r: c.r, g: c.g, b: c.b }
    return a < 255 ? { ...rgb, a } : rgb
  })
  return moved ? next : palette
}
