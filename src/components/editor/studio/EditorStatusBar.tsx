// The studio's bottom bar: document counts and the active tool's gesture hints.

import { LegalLinksInline } from '../../legal/LegalFooter'
import { isDrawTool, type EditorTool } from '../tools'

/** "1 path", "3 paths". */
export const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

export function EditorStatusBar({
  stats,
  viewBox,
  grow,
  tool,
  hasSelection,
}: {
  stats: { paths: number; nodes: number; colors: number }
  viewBox: readonly number[]
  /** The artboard follows the drawing. */
  grow: boolean
  tool: EditorTool
  /** Something is selected: what the eyedropper paints. */
  hasSelection: boolean
}) {
  return (
    <footer className="hidden h-9 shrink-0 items-center gap-4 border-t border-line bg-surface px-3 font-mono text-xs tabular-nums text-muted md:flex">
      <span className="shrink-0 whitespace-nowrap">
        {plural(stats.paths, 'path')} · {plural(stats.nodes, 'node')} · {plural(stats.colors, 'color')} · {viewBox[2]} ×{' '}
        {viewBox[3]}
        {grow && ' (grows)'}
      </span>
      <LegalLinksInline className="mx-auto shrink-0" />
      <span className="min-w-0 truncate">{hint(tool, hasSelection)}</span>
    </footer>
  )
}

/** What the tool does with the pointer. The bar cuts the end off, so the way out comes early. */
function hint(tool: EditorTool, hasSelection: boolean): string {
  if (isDrawTool(tool)) {
    const shift = tool === 'line' ? 'Shift for 45° steps' : 'Shift for equal sides'
    return `Drag to draw · ${shift} · Esc for the Move tool`
  }
  switch (tool) {
    case 'text':
      return 'Click to type · click an outline to type along it · click a text to edit it · Esc to finish'
    case 'pen':
      return 'Click to add points · drag for curves · click the first point to close · Enter to finish'
    case 'pan':
      return 'Drag to move the view · scroll to zoom · Esc for the Move tool'
    case 'eyedropper':
      return hasSelection
        ? 'Click a shape to copy its fill and stroke onto the selection · Shift-click for the fill only · Esc to finish'
        : 'Nothing is selected to repaint. Select the shapes with Move (V), then press I and click the shape to copy from'
    case 'node':
      return 'Drag a curve to bend it · double-click it to add a node · double-click a node for corner or smooth · Esc to finish'
    default:
      return 'Double-click a shape to edit its nodes · hold Space to pan · Shift to constrain · Alt from the center · Ctrl for no snapping'
  }
}
