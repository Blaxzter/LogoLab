// The mobile chrome: the top strip (view, tool, undo, zoom, copy) and the bottom
// action bar (settings, paths, download).

import { FormatMenu, type MenuLink, type MenuToggle } from '../../ui/FormatMenu'
import type { VectorFormat } from '../../../lib/export/vectorFormats'
import {
  Check,
  CheckCheck,
  Copy,
  Download,
  Ghost,
  Hand,
  Layers,
  MousePointer2,
  Redo,
  SlidersHorizontal,
  Undo,
} from '../../ui/icons'
import type { PanZoom } from '../../../hooks/usePanZoom'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/controls'
import { PopoverSlider } from '../../ui/PopoverSlider'
import { ZoomControls } from '../../ui/ZoomControls'
import { BarIconButton, StudioActionBar, StudioTopBar } from '../../studio/StudioBar'
import type { Tool, ViewMode } from './types'

export function StudioMobileTopBar({
  view,
  setViewMode,
  tool,
  setTool,
  undo,
  redo,
  canUndo,
  canRedo,
  overlayOpacity,
  setOverlayOpacity,
  pz,
  copied,
  onCopy,
  svgText,
}: {
  view: ViewMode
  setViewMode: (v: ViewMode) => void
  tool: Tool
  setTool: (t: Tool) => void
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
  overlayOpacity: number
  setOverlayOpacity: (v: number) => void
  pz: PanZoom
  copied: boolean
  onCopy: () => Promise<void>
  svgText: string | null
}) {
  return (
    <StudioTopBar>
      <Segmented<ViewMode>
        ariaLabel="View"
        value={view}
        onChange={setViewMode}
        options={[
          { value: 'traced', label: 'Traced' },
          { value: 'original', label: 'Original' },
          { value: 'overlay', label: 'Overlay' },
          { value: 'difference', label: 'Difference' },
        ]}
      />
      <div
        inert={view === 'original' || view === 'difference'}
        className={view === 'original' || view === 'difference' ? 'opacity-50' : ''}
      >
        <Segmented<Tool>
          ariaLabel="Tool"
          value={tool === 'mark' ? 'pan' : tool}
          onChange={setTool}
          options={[
            {
              value: 'pan',
              title: 'Pan & zoom',
              ariaLabel: 'Pan',
              label: (
                <>
                  <Hand size={13} /> Pan
                </>
              ),
            },
            {
              value: 'node',
              title: 'Edit nodes',
              ariaLabel: 'Edit nodes',
              label: (
                <>
                  <MousePointer2 size={13} /> Edit
                </>
              ),
            },
          ]}
        />
      </div>
      <BarIconButton title="Undo" onClick={undo} disabled={!canUndo}>
        <Undo size={17} />
      </BarIconButton>
      <BarIconButton title="Redo" onClick={redo} disabled={!canRedo}>
        <Redo size={17} />
      </BarIconButton>
      {view === 'overlay' && (
        <PopoverSlider
          title="Ghost opacity"
          value={overlayOpacity}
          min={0}
          max={100}
          onChange={setOverlayOpacity}
          valueText={`${overlayOpacity}%`}
          placement="bottom"
          className="shrink-0"
        >
          <Ghost size={14} />
          Ghost
        </PopoverSlider>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1.5 pl-1">
        <ZoomControls pz={pz} />
        <BarIconButton title="Copy SVG" onClick={() => void onCopy()} disabled={!svgText}>
          {copied ? <Check size={17} /> : <Copy size={17} />}
        </BarIconButton>
      </div>
    </StudioTopBar>
  )
}

export function StudioMobileActionBar({
  setTraceSheetOpen,
  setPathsSheetOpen,
  stats,
  applied,
  applyLabel,
  appliedLabel,
  onApply,
  onDownload,
  exportToggles,
  exportLink,
  svgText,
}: {
  setTraceSheetOpen: (open: boolean) => void
  setPathsSheetOpen: (open: boolean) => void
  /** Null before the first trace. */
  stats: { paths: number } | null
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
  svgText: string | null
}) {
  return (
    <StudioActionBar>
      {/* With a Done button as well, four labelled buttons fit a phone only without their icons. */}
      <Button
        variant="secondary"
        className="h-10 shrink-0 whitespace-nowrap px-3 max-[379px]:px-2.5"
        icon={!onApply && <SlidersHorizontal size={16} />}
        onClick={() => setTraceSheetOpen(true)}
        data-after-stop
      >
        Settings
      </Button>
      <Button
        variant="secondary"
        className="h-10 shrink-0 whitespace-nowrap px-3 tabular-nums max-[379px]:px-2.5"
        icon={!onApply && <Layers size={16} />}
        onClick={() => setPathsSheetOpen(true)}
        disabled={!stats}
        aria-label={stats ? `Paths (${stats.paths})` : 'Paths'}
      >
        Paths{stats ? ` ${stats.paths}` : ''}
      </Button>
      <div className="flex-1" />
      {onApply && (
        <Button
          variant="primary"
          className="h-10 shrink-0 px-3"
          icon={applied ? <CheckCheck size={16} /> : <Check size={16} />}
          onClick={onApply}
          disabled={!svgText}
        >
          {applied ? (appliedLabel ?? 'Applied') : (applyLabel ?? 'Apply')}
        </Button>
      )}
      <FormatMenu
        label="Download"
        onPick={onDownload}
        toggles={exportToggles}
        link={exportLink}
        disabled={!svgText}
        className={`btn h-10 shrink-0 ${onApply ? 'btn-secondary w-10 px-0' : 'btn-primary px-3 max-[379px]:w-10 max-[379px]:px-0'}`}
      >
        <Download size={16} />
        {!onApply && <span className="max-[379px]:hidden">Download</span>}
      </FormatMenu>
    </StudioActionBar>
  )
}
