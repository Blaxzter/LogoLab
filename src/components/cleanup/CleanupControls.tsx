// Left rail of the cleanup studio: background-removal controls in collapsible
// sections, plus a pinned footer with the usage tip and Reset. Fully controlled:
// all cleanup state lives in CleanupStudio.

import type { ReactNode } from 'react'
import {
  Blend,
  Bot,
  Brush,
  Eraser,
  Expand,
  Feather,
  Loader2,
  MapPin,
  PaintBucket,
  Pipette,
  RotateCcw,
  Shrink,
  Sparkles,
  WandSparkles,
  X,
} from '../ui/icons'
import { Button } from '../ui/Button'
import { ColorField, Collapsible, Field, Segmented, Slider, Toggle } from '../ui/controls'
import type { CleanupTool } from '../../hooks/useCleanupCanvas'

/**
 * The manual painting tools split into their two families: single-click flood
 * *removers* (tolerance-driven) and the drag *touch-up brushes* (size-driven).
 * Each family has its own rail section and parameter slider.
 */
type ManualTool = 'magic' | 'color' | 'restore' | 'erase'
type RemoveTool = 'magic' | 'color'
type BrushTool = 'erase' | 'restore'
const REMOVE_TOOLS: { value: RemoveTool; label: ReactNode }[] = [
  {
    value: 'magic',
    label: (
      <>
        <WandSparkles size={13} /> Magic
      </>
    ),
  },
  {
    value: 'color',
    label: (
      <>
        <Pipette size={13} /> By color
      </>
    ),
  },
]
const BRUSH_TOOLS: { value: BrushTool; label: ReactNode }[] = [
  {
    value: 'erase',
    label: (
      <>
        <Eraser size={13} /> Erase
      </>
    ),
  },
  {
    value: 'restore',
    label: (
      <>
        <Brush size={13} /> Restore
      </>
    ),
  },
]

/** Per-tool help copy. */
function toolHint(tool: ManualTool): string {
  switch (tool) {
    case 'magic':
      return 'Click the background in the Result picture to erase the connected patch of similar color. Raise Tolerance if it stops too soon, lower it if it eats into the logo.'
    case 'color':
      return 'Click a color in the Result picture to erase it everywhere at once, including enclosed gaps Magic can’t reach.'
    case 'erase':
      return 'Drag to rub out pixels by hand. Good for stray specks and holes that auto-remove misses.'
    case 'restore':
      return 'Drag to paint the original image back where you erased too much.'
  }
}

export interface CleanupControlsProps {
  /** The active studio tool — the manual + marker Segmenteds both write here. */
  tool: CleanupTool
  onToolChange: (tool: CleanupTool) => void
  tolerance: number
  onTolerance: (v: number) => void
  /** Edge softness 0–1. */
  softness: number
  onSoftness: (v: number) => void
  /** Brush diameter in image px (erase/restore). */
  brushSize: number
  onBrushSize: (v: number) => void
  /** Fringe-cleanup strength 0–1 applied on each remove; 0 = off. */
  defringeStrength: number
  onDefringeStrength: (v: number) => void

  /** Guided keep/remove marker counts (placed pins) + clear. */
  keepCount: number
  removeCount: number
  onClearMarkers: () => void

  /** Edge-refine sliders (live values + Apply handlers). */
  edgeShift: number
  onEdgeShift: (v: number) => void
  onApplyEdgeShift: () => void
  feather: number
  onFeather: (v: number) => void
  onApplyFeather: () => void
  defringeAmt: number
  onDefringeAmt: (v: number) => void
  onApplyDefringe: () => void

  /** Flat-recolor (monochrome logos): target color + Apply. */
  recolorColor: string
  onRecolorColor: (v: string) => void
  onRecolor: () => void

  /** Trim & padding. */
  trimPad: number
  onTrimPad: (v: number) => void
  onAutoTrim: () => void
  /** The download is cut to the cutout (the export menu's "Crop to content"). */
  cropToContent: boolean
  onCropToContent: (v: boolean) => void

  /** Background-fill matte. */
  matteOn: boolean
  onMatteOn: (v: boolean) => void
  matteColor: string
  onMatteColor: (v: string) => void

  /** One-click removers + reset. */
  onAuto: () => void
  onAi: () => void
  onReset: () => void

  /** Live state from the canvas hook. */
  ready: boolean
  aiBusy: boolean
  /** The image is an SVG: the upload itself, or one made from it in another tab. */
  entrySvg: 'upload' | 'made' | null
}

/** Desktop rail — the 320px column. Below lg it's hidden; the same body renders
 *  inside the studio's bottom "Tools" sheet instead (see CleanupStudio). */
export function CleanupControls(props: CleanupControlsProps) {
  return (
    <aside className="hidden w-[320px] shrink-0 flex-col border-r border-line bg-surface lg:flex">
      <CleanupControlsBody {...props} />
    </aside>
  )
}

export function CleanupControlsBody({
  tool,
  onToolChange,
  tolerance,
  onTolerance,
  softness,
  onSoftness,
  brushSize,
  onBrushSize,
  defringeStrength,
  onDefringeStrength,
  keepCount,
  removeCount,
  onClearMarkers,
  edgeShift,
  onEdgeShift,
  onApplyEdgeShift,
  feather,
  onFeather,
  onApplyFeather,
  defringeAmt,
  onDefringeAmt,
  onApplyDefringe,
  recolorColor,
  onRecolorColor,
  onRecolor,
  trimPad,
  onTrimPad,
  onAutoTrim,
  cropToContent,
  onCropToContent,
  matteOn,
  onMatteOn,
  matteColor,
  onMatteColor,
  onAuto,
  onAi,
  onReset,
  ready,
  aiBusy,
  entrySvg,
}: CleanupControlsProps) {
  // Each Segmented gets the raw `tool`, so only the active family highlights.
  // Hints fall back to each family's first tool when the family is inactive.
  const isRemove = tool === 'magic' || tool === 'color'
  const isBrush = tool === 'erase' || tool === 'restore'
  const isMarker = tool === 'keep' || tool === 'remove'
  const markerTotal = keepCount + removeCount

  const removeSummary = isRemove
    ? `${tool === 'magic' ? 'Magic' : 'By color'} · tolerance ${tolerance}`
    : `Tolerance ${tolerance}`
  const brushSummary = isBrush ? `${tool === 'erase' ? 'Erase' : 'Restore'} · ${brushSize}px` : `Brush ${brushSize}px`
  const markerSummary = markerTotal > 0 ? `${keepCount} keep · ${removeCount} remove` : undefined

  return (
    <>
      {/* Scrollable settings — the footer below stays pinned so it can't scroll away. */}
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
        {/* The tool sheet below lg brings its own title. */}
        <h2 className="hidden text-sm font-semibold text-ink lg:block">Remove background</h2>
        {entrySvg && (
          <p className="text-xs leading-snug text-muted">
            Cleanup works on pixels: any change turns this SVG into a PNG.{' '}
            {entrySvg === 'upload' ? 'Reset brings the SVG back.' : 'Undo brings the SVG back.'}
          </p>
        )}

        {/* ----------------------------------------------------- one-click */}
        <Collapsible title="One-click" summary="Auto · AI" defaultOpen>
          <div className="flex flex-col gap-2">
            <Button
              variant="secondary"
              icon={<Sparkles size={15} />}
              onClick={onAuto}
              disabled={aiBusy || !ready}
              block
            >
              Auto-remove (corners)
            </Button>
            <Button
              variant="primary"
              icon={aiBusy ? <Loader2 size={15} className="animate-spin" /> : <Bot size={15} />}
              onClick={onAi}
              disabled={aiBusy || !ready}
              block
            >
              {aiBusy ? 'Working…' : 'AI auto-remove'}
            </Button>
            <p className="text-xs leading-snug text-muted">
              AI handles busy backgrounds and enclosed gaps. The first run downloads the AI model (about 176 MB). After
              that it works offline.
            </p>
          </div>
        </Collapsible>

        {/* -------------------------------------------------- manual remove */}
        <Collapsible title="Manual remove" summary={removeSummary} defaultOpen>
          <Field label="Tool">
            {/* `value={tool}` highlights nothing while a brush/marker is active. */}
            <Segmented<RemoveTool> value={tool as RemoveTool} onChange={onToolChange} options={REMOVE_TOOLS} />
            <p className="mt-1.5 text-xs leading-snug text-muted">
              {toolHint(isRemove ? (tool as ManualTool) : 'magic')}
            </p>
          </Field>

          <Field label="Tolerance" hint="How close a color must be to count as background.">
            <Slider value={tolerance} min={1} max={160} onChange={onTolerance} />
          </Field>

          <Field label="Edge softness" hint="Feathers the cut edge to avoid jaggies.">
            <Slider
              value={Math.round(softness * 100)}
              min={0}
              max={100}
              unit="%"
              onChange={(v) => onSoftness(v / 100)}
            />
          </Field>

          <Field
            label="Defringe"
            hint="How much leftover background color each removal scrubs out of the soft edge. Higher gives a cleaner halo but a slightly harder edge. 0 is off."
          >
            <Slider
              value={Math.round(defringeStrength * 100)}
              min={0}
              max={100}
              unit="%"
              onChange={(v) => onDefringeStrength(v / 100)}
            />
          </Field>
        </Collapsible>

        {/* ------------------------------------------------ guided markers */}
        <Collapsible title="Guided markers" summary={markerSummary}>
          <Field
            label="Marker"
            hint="Click the picture to bring back (green) or remove (red) the region under the marker. Each click is one undo step. Pins show where you clicked. Clear, Reset and AI take them away."
          >
            <Segmented<'keep' | 'remove'>
              value={tool as 'keep' | 'remove'}
              onChange={(v) => onToolChange(v)}
              options={[
                { value: 'keep', label: 'Keep' },
                { value: 'remove', label: 'Remove' },
              ]}
            />
          </Field>
          {!isMarker && (
            <p className="text-xs leading-snug text-muted">
              Pick Keep or Remove, then click a region in the Result picture.
            </p>
          )}
          {markerTotal > 0 && (
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs text-ink-2">
                <MapPin size={12} className="text-muted" />
                {keepCount} keep / {removeCount} remove placed
              </span>
              <button
                type="button"
                onClick={onClearMarkers}
                className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink"
              >
                <X size={12} /> Clear
              </button>
            </div>
          )}
        </Collapsible>

        {/* ------------------------------------------------- touch-up brush */}
        <Collapsible title="Touch-up brush" summary={brushSummary}>
          <Field label="Brush">
            {/* `value={tool}` highlights nothing while a remove/marker tool is active. */}
            <Segmented<BrushTool> value={tool as BrushTool} onChange={onToolChange} options={BRUSH_TOOLS} />
            <p className="mt-1.5 text-xs leading-snug text-muted">
              {toolHint(isBrush ? (tool as ManualTool) : 'erase')}
            </p>
          </Field>

          <Field label="Brush size" hint="Brush diameter, in image pixels.">
            <Slider value={brushSize} min={4} max={200} unit="px" onChange={onBrushSize} />
          </Field>

          <Field label="Edge softness" hint="Feathers the brush edge.">
            <Slider
              value={Math.round(softness * 100)}
              min={0}
              max={100}
              unit="%"
              onChange={(v) => onSoftness(v / 100)}
            />
          </Field>
        </Collapsible>

        {/* --------------------------------------------------- edge refine */}
        <Collapsible title="Edge refine" summary="Grow · feather · defringe">
          <Field label="Shrink ↔ Grow" hint="Pull the cutout edge in (negative) or push it out (positive), then apply.">
            <Slider
              value={edgeShift}
              min={-16}
              max={16}
              onChange={onEdgeShift}
              format={(v) => (v === 0 ? '0' : `${v > 0 ? '+' : ''}${v}px`)}
            />
            <Button
              variant="secondary"
              onClick={onApplyEdgeShift}
              disabled={aiBusy || !ready || edgeShift === 0}
              icon={edgeShift < 0 ? <Shrink size={14} /> : <Expand size={14} />}
              className="mt-2 h-8 text-xs"
              block
            >
              Apply {edgeShift > 0 ? 'grow' : edgeShift < 0 ? 'shrink' : ''}
            </Button>
          </Field>

          <Field label="Feather" hint="Blur the edge slightly to hide jaggies, then apply.">
            <Slider value={feather} min={0} max={16} unit="px" onChange={onFeather} />
            <Button
              variant="secondary"
              onClick={onApplyFeather}
              disabled={aiBusy || !ready || feather === 0}
              icon={<Feather size={14} />}
              className="mt-2 h-8 text-xs"
              block
            >
              Apply feather
            </Button>
          </Field>

          <Field label="Defringe strength" hint="Remove leftover background color from the soft edge, then apply.">
            <Slider
              value={Math.round(defringeAmt * 100)}
              min={0}
              max={100}
              unit="%"
              onChange={(v) => onDefringeAmt(v / 100)}
            />
            <Button
              variant="secondary"
              onClick={onApplyDefringe}
              disabled={aiBusy || !ready || defringeAmt === 0}
              icon={<Blend size={14} />}
              className="mt-2 h-8 text-xs"
              block
            >
              Apply defringe
            </Button>
          </Field>
        </Collapsible>

        {/* ----------------------------------------------------- recolor */}
        <Collapsible title="Recolor" summary={`To ${recolorColor}`}>
          <Field
            label="Flat color"
            hint="Paints every visible pixel one color and keeps the transparency. It cleans up a one-color logo and any leftover edge rim. Use it only on one-color art, since it flattens real colors."
          >
            <ColorField value={recolorColor} onChange={onRecolorColor} />
            <Button
              variant="secondary"
              onClick={onRecolor}
              disabled={aiBusy || !ready}
              icon={<PaintBucket size={14} />}
              className="mt-2 h-8 text-xs"
              block
            >
              Recolor to {recolorColor}
            </Button>
          </Field>
        </Collapsible>

        {/* -------------------------------------------------- trim & padding */}
        <Collapsible title="Trim & padding" summary={`Pad ${trimPad}px`}>
          <Field label="Padding" hint="Transparent margin left around the trimmed cutout.">
            <Slider value={trimPad} min={0} max={128} unit="px" onChange={onTrimPad} />
          </Field>
          <Button
            variant="secondary"
            icon={<WandSparkles size={15} />}
            onClick={onAutoTrim}
            disabled={aiBusy || !ready}
            block
          >
            Auto-trim & pad
          </Button>
          <Field
            label="Crop the download"
            hint="Download PNG cuts away the transparent margin and keeps this padding. The image here stays as it is."
            right={<Toggle checked={cropToContent} onChange={onCropToContent} />}
          >
            {null}
          </Field>
        </Collapsible>

        {/* ----------------------------------------------- background fill */}
        <Collapsible title="Background fill" summary={matteOn ? `Filled with ${matteColor}` : 'Transparent'}>
          <Field
            label="Fill with a color"
            hint="Puts a solid color behind the cutout, on every tab and in the download. Off, the cutout stays transparent."
            right={<Toggle checked={matteOn} onChange={onMatteOn} />}
          >
            {matteOn && <ColorField value={matteColor} onChange={onMatteColor} />}
          </Field>
        </Collapsible>

        <div className="mt-auto border-t border-line pt-4">
          <p className="text-xs leading-relaxed text-muted">
            Try AI or Auto first, then touch up with Erase and Restore. Space- or middle-drag to pan · scroll to zoom ·
            Ctrl/⌘+Z to undo.
          </p>
        </div>
      </div>

      {/* Pinned footer — Reset stays reachable no matter how far the settings scroll. */}
      <div className="flex shrink-0 flex-col gap-3 border-t border-line bg-surface p-4">
        <Button
          variant="ghost"
          block
          icon={<RotateCcw size={16} />}
          onClick={onReset}
          disabled={aiBusy}
          className="h-10"
        >
          Reset to original
        </Button>
      </div>
    </>
  )
}
