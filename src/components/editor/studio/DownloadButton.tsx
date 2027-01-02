// Download SVG with the other formats behind its caret: in the toolbar from
// `lg` up, in the action bar under the canvas below it.

import type { VectorFormat } from '../../../lib/export/vectorFormats'
import { ActionButton } from '../../ui/ActionButton'
import { exportsSelectionOnly } from '../../ui/exportToggles'
import { FormatMenu, type MenuToggle } from '../../ui/FormatMenu'
import { ChevronDown, Download } from '../../ui/icons'

export interface DownloadButtonProps {
  onDownload: (format?: VectorFormat) => void
  /** The menu's options (selected objects only). */
  toggles: readonly MenuToggle[]
  /** Visible items only the SVG can carry (imported text, images…). */
  svgOnlyItems: number
  /** Thumb-sized, for the action bar. */
  large?: boolean
}

export function DownloadButton({ onDownload, toggles, svgOnlyItems, large }: DownloadButtonProps) {
  const selectionOnly = exportsSelectionOnly(toggles)
  const one = svgOnlyItems === 1
  return (
    <div className="flex items-center">
      <ActionButton
        label={selectionOnly ? 'Download the selection as SVG' : 'Download SVG'}
        note={
          selectionOnly
            ? 'Only the selected objects, in place on the same canvas. Turn it off under the arrow.'
            : 'Saves the drawing as a file. Hidden layers are left out.'
        }
        onClick={() => onDownload()}
        className={`btn btn-primary gap-1.5 rounded-r-none ${large ? 'h-10 px-3' : 'h-8 px-2.5 text-xs'}`}
      >
        <Download size={large ? 16 : 14} />
        {selectionOnly ? 'Selection' : 'SVG'}
      </ActionButton>
      <FormatMenu
        label="Other formats and download options"
        onPick={onDownload}
        toggles={toggles}
        footnote={
          svgOnlyItems > 0
            ? `${svgOnlyItems} imported element${one ? '' : 's'} (text, images…) can only be saved as SVG. AI, PDF and DXF leave ${one ? 'it' : 'them'} out.`
            : null
        }
        className={`btn btn-primary rounded-l-none border-l border-white/25 ${large ? 'h-10 px-2.5' : 'h-8 px-1.5'}`}
      >
        <ChevronDown size={large ? 15 : 13} />
      </FormatMenu>
    </div>
  )
}
