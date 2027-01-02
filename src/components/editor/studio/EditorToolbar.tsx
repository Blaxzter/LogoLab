// The studio's top bar: tools, undo/redo, snapping and grid, then view and export actions.

import { Check, Copy, Grid3x3, Layers, Magnet, Redo, Type, Undo, X } from '../../ui/icons'
import type { SnapConfig } from '../../../lib/editor/snapping'
import type { PanZoom } from '../../../hooks/usePanZoom'
import { ZoomControls } from '../../ui/ZoomControls'
import { CheckerToggle } from '../../ui/CheckerToggle'
import { ActionButton } from '../../ui/ActionButton'
import { StudioTopBar } from '../../studio/StudioBar'
import { ShapeFlyout } from '../ShapeFlyout'
import type { EditorTool } from '../tools'
import type { ActionReasons } from './actionReasons'
import { DownloadButton, type DownloadButtonProps } from './DownloadButton'
import { BarBtn, Divider, ToolBtn, ToolPill } from './EditorButtons'

export interface EditorToolbarProps {
  tool: EditorTool
  pickTool: (t: EditorTool) => void
  undo: () => void
  redo: () => void
  why: ActionReasons
  snap: SnapConfig
  setSnap: React.Dispatch<React.SetStateAction<SnapConfig>>
  showGrid: boolean
  setShowGrid: React.Dispatch<React.SetStateAction<boolean>>
  enteredGroupId: string | null
  setEnteredGroupId: (id: string | null) => void
  pz: PanZoom
  copy: () => void
  /** The markup has just gone to the clipboard. */
  copied: boolean
  /** Null where the action bar below the canvas carries it. */
  download: DownloadButtonProps | null
  /** Below `lg`, where the bar scrolls sideways. */
  compact: boolean
  /** The drawing has live text, so the SVG can carry it either way. */
  hasText: boolean
  textAs: 'outlines' | 'live'
  setTextAs: (v: 'outlines' | 'live') => void
  onClose: () => void
}

export function EditorToolbar({
  tool,
  pickTool,
  undo,
  redo,
  why,
  snap,
  setSnap,
  showGrid,
  setShowGrid,
  enteredGroupId,
  setEnteredGroupId,
  pz,
  copy,
  copied,
  download,
  compact,
  hasText,
  textAs,
  setTextAs,
  onClose,
}: EditorToolbarProps) {
  const controls = (
    <>
      {/* Grouped by purpose: select/reshape, draw, paint, view. */}
      <div className="flex items-center gap-1.5">
        <ToolPill>
          <ToolBtn id="select" tool={tool} onPick={pickTool} />
          <ToolBtn id="node" tool={tool} onPick={pickTool} />
        </ToolPill>
        <ToolPill>
          <ToolBtn id="pen" tool={tool} onPick={pickTool} />
          <ToolBtn id="text" tool={tool} onPick={pickTool} />
          <ShapeFlyout tool={tool} onPick={pickTool} />
        </ToolPill>
        <ToolPill>
          <ToolBtn id="eyedropper" tool={tool} onPick={pickTool} />
        </ToolPill>
        <ToolPill>
          <ToolBtn id="pan" tool={tool} onPick={pickTool} />
        </ToolPill>
      </div>

      <Divider />

      <BarBtn label="Undo (Ctrl+Z)" onClick={undo} reason={why.undo}>
        <Undo size={15} />
      </BarBtn>
      <BarBtn label="Redo (Ctrl+Shift+Z)" onClick={redo} reason={why.redo}>
        <Redo size={15} />
      </BarBtn>

      <Divider />

      <BarBtn
        label={snap.enabled ? 'Snapping on' : 'Snapping off'}
        note="Edges and centers pull toward each other as you drag. Hold Ctrl to bypass it for one drag."
        onClick={() => setSnap((s) => ({ ...s, enabled: !s.enabled }))}
        active={snap.enabled}
      >
        <Magnet size={15} />
      </BarBtn>
      <BarBtn
        label={showGrid ? 'Hide grid' : 'Show grid'}
        note="A reference grid over the artboard. It is never exported."
        onClick={() => setShowGrid((g) => !g)}
        active={showGrid}
      >
        <Grid3x3 size={15} />
      </BarBtn>

      <div className="ml-auto flex items-center gap-1.5">
        {enteredGroupId && (
          <ActionButton
            label="Leave group"
            note="Go back to selecting whole groups instead of the shapes inside this one. Escape does the same."
            onClick={() => setEnteredGroupId(null)}
            className="btn btn-secondary h-8 gap-1.5 px-2 text-xs"
          >
            <Layers size={13} />
            Leave group
          </ActionButton>
        )}
        <CheckerToggle />
        <ZoomControls pz={pz} />
        {hasText && (
          <ActionButton
            label={textAs === 'live' ? 'SVG text: live' : 'SVG text: outlines'}
            note={
              textAs === 'live'
                ? 'Text is saved as <text>, so other editors can retype it, but it only looks right where its font is installed. Click for outlines.'
                : 'Text is saved as shapes. It looks the same everywhere, but other editors can\u2019t retype it. Click to keep it as live <text>.'
            }
            pressed={textAs === 'live'}
            onClick={() => setTextAs(textAs === 'live' ? 'outlines' : 'live')}
            className={`btn h-8 gap-1 px-2 text-xs ${textAs === 'live' ? 'btn-secondary is-active' : 'btn-ghost'}`}
          >
            <Type size={14} />
            {textAs === 'live' ? 'Live' : 'Outlines'}
          </ActionButton>
        )}
        <ActionButton
          label={copied ? 'Copied' : 'Copy SVG markup'}
          note={copied ? null : 'Puts the drawing on the clipboard as <svg> text.'}
          ariaLabel="Copy SVG markup"
          onClick={copy}
          className={`btn btn-ghost h-8 text-xs ${copied ? 'gap-1 px-2' : 'w-8 px-0'}`}
        >
          {copied ? (
            <>
              <Check size={15} />
              Copied
            </>
          ) : (
            <Copy size={15} />
          )}
        </ActionButton>
        {download && <DownloadButton {...download} />}
        <ActionButton
          label="Close this drawing"
          note={`Back to the start screen. Your changes are already in your logo. The undo history goes${hasText ? ', and text becomes outlines' : ''}.`}
          onClick={onClose}
          className="btn btn-ghost h-8 w-8 px-0"
        >
          <X size={15} />
        </ActionButton>
      </div>
    </>
  )
  return compact ? (
    <StudioTopBar>{controls}</StudioTopBar>
  ) : (
    <div className="flex h-12 shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-surface px-2 [scrollbar-width:thin] [&>*]:shrink-0">
      {controls}
    </div>
  )
}
