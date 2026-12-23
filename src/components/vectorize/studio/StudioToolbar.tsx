// The desktop toolbar: view mode, tool, undo/redo, ghost opacity, zoom and the export buttons.
//
// Its width is whatever the rails leave the canvas column (≈680px at both lg and
// xl), so it collapses on its CONTAINER: below LABEL the tools and Copy go
// icon-only, below WORDS the view modes do too. Download keeps a
// word at every width, as it is what the page is for, except beside a host's Done.

import {
  Blend,
  Check,
  CheckCheck,
  ChevronDown,
  Columns2,
  Copy,
  Diff,
  Download,
  Hand,
  Image as ImageIcon,
  Layers,
  MapPin,
  MousePointer2,
  Redo,
  Spline,
  Undo,
} from '../../ui/icons'
import type { PanZoom } from '../../../hooks/usePanZoom'
import type { VectorizeOptions } from '../../../types'
import { Button } from '../../ui/Button'
import { FormatMenu, type MenuLink, type MenuToggle } from '../../ui/FormatMenu'
import { exportsSelectionOnly } from '../../ui/exportToggles'
import type { VectorFormat } from '../../../lib/export/vectorFormats'
import { CheckerToggle } from '../../ui/CheckerToggle'
import { Segmented } from '../../ui/controls'
import { Tooltip } from '../../ui/Tooltip'
import { ZoomControls } from '../../ui/ZoomControls'
import { StudioDesktopToolbar } from '../../studio/StudioBar'
import { count } from './count'
import type { Tool, ViewMode } from './types'

const VIEW_MODES: { value: ViewMode; label: string; title?: string; icon: typeof Blend }[] = [
  { value: 'split', label: 'Split', icon: Columns2 },
  { value: 'traced', label: 'Traced', icon: Spline },
  { value: 'original', label: 'Original', icon: ImageIcon },
  { value: 'overlay', label: 'Overlay', icon: Blend },
  { value: 'difference', label: 'Difference', title: 'Where the trace disagrees with the original', icon: Diff },
]
const VIEW_WORDS = VIEW_MODES.map(({ value, label, title }) => ({ value, label, title }))
/** The same five as icons, each named by its tooltip. */
const VIEW_ICONS = VIEW_MODES.map(({ value, label, title, icon: Icon }) => ({
  value,
  label: <Icon size={15} />,
  title: title ? `${label}: ${title[0].toLowerCase()}${title.slice(1)}` : label,
  ariaLabel: label,
}))

/** Written out in full so Tailwind's scanner sees each class. LABEL shows a
 *  button's text from the container width that fits them, SHORT its shorter form
 *  below that; WORDS / ICONS swap the view modes' names for icons below
 *  its width. A host's own buttons (HOST) take room of their own. */
const LABEL = 'hidden @min-[68rem]:inline'
const SHORT = '@min-[68rem]:hidden'
const WORDS = 'hidden @min-[52rem]:flex'
const ICONS = '@min-[52rem]:hidden'
const WORDS_HOST = 'hidden @min-[68rem]:flex'
const ICONS_HOST = '@min-[68rem]:hidden'
/** Below this the fit button and the divider go; the zoom percentage still resets. */
const ROOMY = '@max-[48rem]:hidden'
/** And the view and tool icons stand closer, or the bar is a few pixels too wide at 1024. */
const TIGHT = '@max-[48rem]:[&_button]:px-1.5'

export function StudioToolbar({
  viewMode,
  setViewMode,
  tool,
  setTool,
  opts,
  isVectorSource,
  retraceVector,
  markers,
  undo,
  redo,
  canUndo,
  canRedo,
  pz,
  applied,
  applyLabel,
  appliedLabel,
  onApply,
  onDownload,
  exportToggles,
  exportLink,
  copied,
  onCopy,
  svgText,
  pathCount,
  onOpenPaths,
}: {
  viewMode: ViewMode
  setViewMode: (v: ViewMode) => void
  tool: Tool
  setTool: (t: Tool) => void
  opts: VectorizeOptions
  isVectorSource: boolean
  retraceVector: 'clean' | 'retrace'
  markers: readonly unknown[]
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
  pz: PanZoom
  applied: boolean
  applyLabel?: string
  appliedLabel?: string
  /** A host's Apply (the icon sheet's "Done"); no button without one. */
  onApply?: () => void
  onDownload: (format?: VectorFormat) => void
  /** The download menu's options (separate shapes, selected path only). */
  exportToggles: readonly MenuToggle[]
  /** Where else the result can go, as the menu's last row. */
  exportLink?: MenuLink
  copied: boolean
  onCopy: () => Promise<void>
  svgText: string | null
  /** Paths in the trace, or null before one; on the lg–xl Paths button. */
  pathCount: number | null
  onOpenPaths: () => void
}) {
  const selectionOnly = exportsSelectionOnly(exportToggles)
  const downloadLabel = selectionOnly ? 'Download selection' : 'Download SVG'
  // The next step once there is a result, unless the host has one of its own.
  const downloadVariant = svgText && !onApply ? 'primary' : 'secondary'
  const hosted = Boolean(onApply)
  // The host's own button is the next step there, so in a tight bar Download is its icon,
  // unless it writes only a selection: that always has to be said.
  const shortLabel = hosted && !selectionOnly ? `${SHORT} ${ROOMY}` : SHORT
  return (
    <StudioDesktopToolbar>
      <div className={hosted ? WORDS_HOST : WORDS}>
        <Segmented<ViewMode> ariaLabel="View" value={viewMode} onChange={setViewMode} options={VIEW_WORDS} />
      </div>
      <div className={`${hosted ? ICONS_HOST : ICONS} ${TIGHT}`}>
        <Segmented<ViewMode> ariaLabel="View" value={viewMode} onChange={setViewMode} options={VIEW_ICONS} />
      </div>
      {/* Neither tool works on a view without the drawing. */}
      <div
        inert={viewMode === 'original' || viewMode === 'difference'}
        className={`${TIGHT} ${viewMode === 'original' || viewMode === 'difference' ? 'opacity-50' : ''}`}
      >
        <Segmented<Tool>
          ariaLabel="Tool"
          value={tool}
          onChange={setTool}
          options={[
            {
              value: 'pan',
              title: 'Pan & zoom (V)',
              ariaLabel: 'Pan',
              label: (
                <>
                  <Hand size={13} />
                  <span className={LABEL}>Pan</span>
                </>
              ),
            },
            {
              value: 'node',
              title: 'Edit nodes (A)',
              ariaLabel: 'Edit nodes',
              label: (
                <>
                  <MousePointer2 size={13} />
                  <span className={LABEL}>Edit</span>
                </>
              ),
            },
          ]}
        />
      </div>
      {opts.mode === 'color' && (!isVectorSource || retraceVector === 'retrace') && markers.length > 0 && (
        <span className="hidden items-center gap-1.5 text-xs text-muted tabular-nums @min-[60rem]:flex">
          <MapPin size={12} className="text-emerald-500" />
          {count(markers.length, 'marker')}
        </span>
      )}
      <ToolButton title="Undo (Ctrl+Z)" onClick={undo} disabled={!canUndo}>
        <Undo size={15} />
      </ToolButton>
      <ToolButton title="Redo (Ctrl+Shift+Z)" onClick={redo} disabled={!canRedo}>
        <Redo size={15} />
      </ToolButton>
      <div className="ml-auto flex items-center gap-1.5 @min-[48rem]:gap-2">
        <ZoomControls pz={pz} fitClassName={ROOMY} />
        <CheckerToggle />
        <span className={`h-5 w-px bg-line ${ROOMY}`} aria-hidden />
        {onApply && (
          <Button
            variant="primary"
            className="h-8 px-3 text-xs"
            icon={applied ? <CheckCheck size={14} /> : <Check size={14} />}
            onClick={onApply}
            disabled={!svgText}
          >
            {applied ? (appliedLabel ?? 'Applied') : (applyLabel ?? 'Apply')}
          </Button>
        )}
        <div className="flex items-center">
          <Tooltip label={downloadLabel} side="bottom">
            <Button
              variant={downloadVariant}
              className={`h-8 gap-1.5 rounded-r-none px-2.5 text-xs @min-[68rem]:px-3 ${hosted ? '@max-[48rem]:px-2' : ''}`}
              icon={<Download size={14} />}
              onClick={() => onDownload()}
              disabled={!svgText}
              aria-label={downloadLabel}
            >
              <span className={LABEL}>{downloadLabel}</span>
              <span className={shortLabel}>{selectionOnly ? 'Selection' : 'Download'}</span>
            </Button>
          </Tooltip>
          <FormatMenu
            label="Other formats and download options"
            onPick={onDownload}
            toggles={exportToggles}
            link={exportLink}
            disabled={!svgText}
            className={`btn h-8 w-6 rounded-l-none px-0 ${
              downloadVariant === 'primary' ? 'btn-primary border-l border-white/25' : 'btn-secondary -ml-px'
            }`}
          >
            <ChevronDown size={13} />
          </FormatMenu>
        </div>
        <Tooltip label={copied ? 'Copied' : 'Copy SVG'} side="bottom">
          <Button
            variant="secondary"
            className="h-8 px-2 text-xs @min-[68rem]:px-3"
            icon={copied ? <Check size={14} /> : <Copy size={14} />}
            onClick={() => void onCopy()}
            disabled={!svgText}
            aria-label="Copy SVG"
          >
            <span className={LABEL}>{copied ? 'Copied' : 'Copy'}</span>
          </Button>
        </Tooltip>
        <Tooltip label="Paths & palette" side="bottom">
          <Button
            variant="secondary"
            className="h-8 min-w-[3.25rem] gap-1.5 px-2.5 text-xs tabular-nums xl:hidden"
            icon={<Layers size={14} />}
            onClick={onOpenPaths}
            disabled={pathCount == null}
            aria-label={pathCount == null ? 'Paths' : `Paths (${pathCount})`}
          >
            {pathCount}
          </Button>
        </Tooltip>
      </div>
    </StudioDesktopToolbar>
  )
}

function ToolButton({
  title,
  onClick,
  disabled,
  children,
}: {
  title: string
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
}) {
  return (
    <Tooltip label={title}>
      <button
        type="button"
        aria-label={title}
        onClick={onClick}
        disabled={disabled}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
      >
        {children}
      </button>
    </Tooltip>
  )
}
