// Left rail of the vectorize studio: trace parameters in collapsible sections
// plus the pinned Trace button. Each knob has a hint and an (i) that opens
// ControlInfoDialog. Controlled UI: trace state lives in VectorizeStudio; only
// the open info dialog is local.

import { useState } from 'react'
import { WandSparkles, CircleHelp, AlertTriangle, MapPin, RotateCcw, X } from '../ui/icons'
import { ActionButton } from '../ui/ActionButton'
import { Button } from '../ui/Button'
import { ColorField, Collapsible, Field, Segmented, Slider, Toggle } from '../ui/controls'
import { Tooltip } from '../ui/Tooltip'
import type { VectorizeOptions } from '../../types'
import type { InkColorMode, InkModePlan } from '../../lib/traceInput/ink'
import { CONTROL_DOCS_BY_ID } from './controlDocs'
import { ControlInfoDialog } from './ControlInfoDialog'
import { count } from './studio/count'
import { BestSettings, type BestSettingsProps } from './BestSettings'
import { AI_UPSCALE_MAX_PX, aiUpscaleFactor } from '../../lib/traceInput/aiUpscale'
import {
  MONO_TARGET_STROKE_PX,
  RASTER_MAX_DIM,
  RASTER_MAX_DIM_FLAT,
  RASTER_MAX_DIM_HIGH,
  TRACE_TARGET_PX,
  rasterCapFor,
  type MonoUpscalePlan,
} from '../../lib/traceInput/traceCaps'

export interface TraceControlsProps {
  /** The upload is an SVG, so "clean existing markup" is an option. */
  isVectorSource: boolean
  source: 'clean' | 'retrace'
  onSourceChange: (v: 'clean' | 'retrace') => void
  opts: VectorizeOptions
  onPatch: (patch: Partial<VectorizeOptions>) => void
  /** Longest side of the source image (px), for the Detail preset's effect hint. */
  sourceMaxDim?: number
  /** What Auto enlargement decided on the last run (null before one, or on the AI path). */
  autoUpscale?: MonoUpscalePlan | null
  /** `auto` while the image's own reading decides (the ink probe, src/lib/traceInput/ink.ts);
   *  a manual Color/Mono pick otherwise. */
  colorMode: InkColorMode
  onColorMode: (m: InkColorMode) => void
  /** What the image reads as with nobody overriding it (offered back after a pick). */
  suggestedPlan: InkModePlan | null
  /** What the ink probe last saw, so the panel can say what it decided and why. */
  inkPlan: InkModePlan | null
  /**
   * What the current mono cut admits, so Threshold and Invert can show which
   * settings would trace nothing before the user picks them. Null outside mono
   * or before the probe lands.
   */
  monoGuide: {
    /** Cuts at or below this select nothing with Invert off. */
    deadOff: number
    /** Cuts at or above this select nothing with Invert on. */
    deadOn: number
    /** Fraction of visible pixels each Invert position admits at this cut. */
    fracOff: number
    fracOn: number
  } | null
  forceColorOn: boolean
  onForceColorOn: (v: boolean) => void
  forceColor: string
  onForceColor: (v: string) => void
  /** Region-marker (segmentation seed) state, lifted from VectorizeStudio. */
  marking: boolean
  onMarkingChange: (on: boolean) => void
  markerCount: number
  /** How many of the markers are tagged "flat". */
  flatCount: number
  /** How many of the markers are tagged "remove". */
  removeCount: number
  /** Which kind of marker a click drops. */
  markMode: 'separate' | 'flat' | 'remove'
  onMarkModeChange: (m: 'separate' | 'flat' | 'remove') => void
  onClearMarkers: () => void
  busy: boolean
  /** A trace is on screen. */
  hasResult: boolean
  /** It carries hand edits, which the next trace discards. */
  edited: boolean
  /**
   * Why the result lags the settings: they changed while it carried hand edits
   * ('edits'), those edits are undone since ('settings'), or a trace was stopped.
   */
  stale: 'edits' | 'settings' | 'stopped' | null
  onTrace: () => void
  /** Open the "How it works" pipeline explainer. */
  onShowHelp: () => void
  /** False when the settings already match what a fresh upload of this image gets. */
  canReset: boolean
  /** Restore the settings a fresh upload of this image gets (markers stay). */
  onReset: () => void
  /** "Find best settings": trace a few candidates, score them, apply the winner. */
  best: BestSettingsProps
}

/** Why the ink probe reads an image as Mono or Colour, in one line. */
function readingOf(p: InkModePlan): string {
  if (p.inks === 0) return 'only background found, so Color.'
  if (p.mode === 'mono')
    return `one ink${p.invert ? ', lighter than the background' : ''} → Mono, cut at ${p.threshold}${
      p.hairlines && p.hairlines.cut !== p.hairlines.from ? ` (raised from ${p.hairlines.from} to keep hairlines)` : ''
    }${p.invert ? ' and inverted' : ''}${p.recolor ? `, painted ${p.recolor}` : ''}.`
  if (p.colourBecause === 'ramps') return 'one ink, but it holds gradients that one flat ink would lose → Color.'
  if (p.colourBecause === 'third-colour')
    return 'one ink, plus a third color that ink and paper alone cannot paint → Color.'
  // One ink too close to the background in luminance for a cut (common on transparency).
  return p.inks === 1 ? 'one ink, too close to the background to cut → Color.' : `${p.inks} inks → Color.`
}

const d = CONTROL_DOCS_BY_ID

/** A fraction as a percentage, keeping one decimal for small values: "0.4%" is a
 *  hairline that still traces, and "0%" would misreport it. */
function pct(f: number): string {
  if (f === 0) return '0%'
  if (f < 0.01) return `${(f * 100).toFixed(1)}%`
  return `${Math.round(f * 100)}%`
}

/** Desktop rail — the 320px column. Below lg it's hidden; the same body renders
 *  inside the studio's settings bottom sheet instead (see VectorizeStudio). */
export function TraceControls(props: TraceControlsProps) {
  return (
    <aside
      aria-label="Trace settings"
      className="hidden w-[320px] shrink-0 flex-col border-r border-line bg-surface lg:flex"
    >
      <TraceControlsBody {...props} />
    </aside>
  )
}

export function TraceControlsBody({
  isVectorSource,
  source,
  onSourceChange,
  opts,
  onPatch,
  sourceMaxDim,
  autoUpscale,
  colorMode,
  onColorMode,
  suggestedPlan,
  inkPlan,
  monoGuide,
  forceColorOn,
  onForceColorOn,
  forceColor,
  onForceColor,
  marking,
  onMarkingChange,
  markerCount,
  flatCount,
  removeCount,
  markMode,
  onMarkModeChange,
  onClearMarkers,
  busy,
  hasResult,
  edited,
  stale,
  onTrace,
  onShowHelp,
  canReset,
  onReset,
  best,
}: TraceControlsProps) {
  const tracing = !isVectorSource || source === 'retrace'
  const [infoId, setInfoId] = useState<string | null>(null)
  const info = (id: string) => () => setInfoId(id)

  const detailSummary = tracing
    ? opts.mode === 'mono'
      ? `Mono · threshold ${opts.threshold}${opts.invert ? ' · inverted' : ''}${opts.centerline ? ' · strokes' : ''}`
      : `Smoothing ${opts.smoothing}${opts.centerline ? ' · strokes' : ''}`
    : 'Cleaning SVG markup'
  // Only what the card below offers. Force colour repaints every shape; a collapsed
  // "Flat fills" hid where the colours went.
  const colorSummary = forceColorOn
    ? `All shapes ${forceColor}`
    : tracing && opts.mode === 'color' && !opts.centerline
      ? opts.gradients !== false
        ? 'Gradients on'
        : 'Flat fills'
      : opts.removeBackground
        ? 'Background removed'
        : 'Background kept'

  // Controls that have no effect on this image fold into one collapsed list that
  // names each and says why, rather than silently doing nothing or vanishing.
  // An inert control that is not at its default (e.g. `upscale: 'ai'` carried over
  // from a smaller image) stays in place so the setting can still be undone.
  // The rules come from traceCaps.ts and aiUpscale.ts, so the reasons match what
  // the pipeline does.
  const flatArt = opts.mode === 'mono' || opts.gradients === false || opts.centerline === true
  const detailWhy = !flatArt
    ? `High only raises the size limit for flat art. Gradient and photo color stays at ${RASTER_MAX_DIM}px so merging regions doesn't get bogged down. Turn Gradients off or switch to Mono to use it.`
    : sourceMaxDim != null && sourceMaxDim <= RASTER_MAX_DIM_FLAT
      ? `Your image is ${sourceMaxDim}px on its longest side, already within the ${RASTER_MAX_DIM_FLAT}px Balanced limit. Detail never enlarges an image, so High has no extra pixels to read.`
      : null
  const showDetail = detailWhy == null || (opts.traceDetail ?? 'balanced') !== 'balanced'

  // Auto enlarges mono art when the cap leaves room for a factor of 2; AI enlarges
  // small rasters in any mode. Upscale is inert only when neither applies.
  const cap = rasterCapFor(opts)
  const room = sourceMaxDim ? Math.floor(cap / sourceMaxDim) : 0
  const autoCanBite = opts.mode === 'mono' && room >= 2
  const aiCanBite = sourceMaxDim != null && aiUpscaleFactor(sourceMaxDim) > 0
  const upscaleWhy = isVectorSource
    ? 'An SVG is already rendered at full detail, so there is nothing to enlarge.'
    : sourceMaxDim == null || autoCanBite || aiCanBite
      ? null
      : opts.mode === 'mono'
        ? `Your image is ${sourceMaxDim}px on its longest side, more than half the ${cap}px limit, so there is no room to enlarge it.`
        : `Auto enlarges mono art only, and at ${sourceMaxDim}px your image is past the ${AI_UPSCALE_MAX_PX}px point where AI enlargement stops helping. Switch Mode to Mono to use Auto.`
  const upscaleMode = opts.upscale ?? 'auto'
  const showUpscale = upscaleWhy == null || upscaleMode !== 'auto'
  const upscaleHint = (() => {
    if (upscaleWhy) return upscaleWhy
    if (upscaleMode === 'off') return 'Traced at its own size, without enlarging.'
    if (upscaleMode === 'ai' && sourceMaxDim != null && !aiCanBite)
      return `AI only enlarges images up to ${AI_UPSCALE_MAX_PX}px. At ${sourceMaxDim}px it steps aside and Auto's rule applies${
        autoUpscale && autoUpscale.scale > 1
          ? ` (this image was enlarged ×${autoUpscale.scale} with plain bilinear scaling)`
          : ''
      }.`
    if (upscaleMode === 'ai')
      return `AI enlarges a small image ×${sourceMaxDim ? aiUpscaleFactor(sourceMaxDim) || 2 : '2–4'} before tracing (waifu2x, running in your browser: a one-time ~17–19 MB download, then a few seconds per trace). In our tests it gave cleaner corners and fewer nodes than tracing the image small.`
    if (opts.mode !== 'mono')
      return 'Auto enlarges mono art only, because color tracing would pick up every blended in-between tone. For a small color image, use AI.'
    if (!autoUpscale)
      return `Auto enlarges a mono image before tracing when it is small (toward ${TRACE_TARGET_PX}px) or its strokes are thin (toward ${MONO_TARGET_STROKE_PX}px). It uses plain bilinear scaling and never goes past the size limit.`
    if (autoUpscale.scale > 1)
      return autoUpscale.by === 'stroke'
        ? `Auto enlarged this image ×${autoUpscale.scale} before tracing: its thin strokes are ${autoUpscale.thickness}px, and the tracer works best at about ${MONO_TARGET_STROKE_PX}px.`
        : `Auto enlarged this image ×${autoUpscale.scale} before tracing: at ${sourceMaxDim}px it is small, and small images trace better enlarged toward ${TRACE_TARGET_PX}px.`
    if (autoUpscale.room < 2)
      return `Auto traced this image at its own size: at ${sourceMaxDim}px it is more than half the ${cap}px limit.`
    return autoUpscale.thickness == null
      ? 'Auto traced this image at its own size.'
      : `Auto traced this image at its own size: its strokes are ${autoUpscale.thickness}px, thick enough for the tracer.`
  })()

  const inert: { label: string; why: string }[] = []
  if (!tracing) {
    inert.push({
      label: 'Everything that traces pixels',
      why: 'Detail, Upscale, Smoothing, Despeckle, Fidelity, Region detail, Region markers, Gradients and Layering all work on pixels. Cleaning keeps the SVG’s own paths. Switch Source to Re-trace to rebuild them from pixels.',
    })
  } else {
    if (opts.mode === 'mono')
      inert.push({
        label: 'Region detail, Region markers, Gradients, Layering',
        why: 'Mono traces one ink against the background, so there are no color regions to split, mark or fill with a gradient, and the ink already sits on one paper rectangle, so there is nothing to stack. Switch Mode to Color to use them.',
      })
    else {
      inert.push({
        label: 'Threshold, Invert',
        why: 'These set the Mono black/white cut: where it falls, and which side becomes solid. Switch Mode to Mono to use them.',
      })
      if (opts.centerline)
        inert.push({
          label: 'Gradients, Region markers, Layering',
          why: 'Strokes paints each line in one flat color (the ink it runs through), finds the inks from the palette alone, and always lays strokes over each other. Turn Strokes off to use gradients, region markers or layering.',
        })
    }
    if (detailWhy && !showDetail) inert.push({ label: 'Detail (Balanced / High)', why: detailWhy })
    if (upscaleWhy && !showUpscale) inert.push({ label: 'Upscale (Auto / AI)', why: upscaleWhy })
  }

  // The mono cut can yield nothing when all the ink sits on one side of it. Show
  // what both Invert positions admit and mark the dead cuts up front. The dead
  // span is drawn, not enforced: the estimate can be wrong on unusual art.
  const inverted = opts.invert === true
  const deadCuts = monoGuide
    ? inverted
      ? [{ from: monoGuide.deadOn, to: 255 }]
      : [{ from: 0, to: monoGuide.deadOff }]
    : undefined

  const overridden = colorMode !== 'auto' && suggestedPlan != null && suggestedPlan.mode !== opts.mode
  const reading = overridden ? suggestedPlan : colorMode === 'auto' ? inkPlan : suggestedPlan

  return (
    <>
      {/* Scrollable settings; the action below stays pinned. */}
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
        <div className="flex items-center justify-between">
          {/* The settings sheet below lg has a title bar of its own. */}
          <h2 className="hidden text-sm font-semibold text-ink lg:block">Vectorize</h2>
          <div className="flex items-center gap-1 max-lg:-ml-2">
            <ActionButton
              label="Reset"
              reason={canReset ? null : 'These are already the settings this image starts with.'}
              note="Return to the starting settings for this image. Markers stay."
              onClick={onReset}
              className="btn btn-ghost h-7 gap-1 px-2 text-xs text-ink-2"
            >
              <RotateCcw size={14} />
              Reset
            </ActionButton>
            <Tooltip label="See how vectorize turns your image into shapes">
              <button type="button" onClick={onShowHelp} className="btn btn-ghost h-7 gap-1 px-2 text-xs text-ink-2">
                <CircleHelp size={14} />
                How it works
              </button>
            </Tooltip>
          </div>
        </div>

        <BestSettings {...best} />

        {isVectorSource && (
          <>
            <Field label="Source" hint="Re-trace turns the SVG into pixels, then traces new paths from them.">
              <Segmented<'clean' | 'retrace'>
                value={source}
                onChange={onSourceChange}
                options={[
                  { value: 'clean', label: 'Clean SVG' },
                  { value: 'retrace', label: 'Re-trace' },
                ]}
              />
            </Field>
            {!tracing && (
              <div className="rounded-md border border-accent-soft bg-accent-soft px-3 py-2 text-xs leading-snug text-ink-2">
                This is already a vector, so the existing SVG is cleaned up. Switch to Re-trace to rebuild the paths
                from pixels.
              </div>
            )}
          </>
        )}

        {tracing && (
          // The general rule only until this image has a reading of its own to show.
          <Field label="Mode" hint={reading ? undefined : d.mode.hint} onInfo={info('mode')}>
            {/* Shows what the trace IS. The image picks it (the ink probe); clicking the
                other one overrides it for this image only, and clicking back to what
                the image reads as ends the override. */}
            <Segmented<'color' | 'mono'>
              value={opts.mode}
              onChange={(m) => {
                if (m !== opts.mode) onColorMode(suggestedPlan?.mode === m ? 'auto' : m)
              }}
              options={[
                { value: 'color', label: 'Color' },
                { value: 'mono', label: 'Mono' },
              ]}
            />
            {reading && !overridden && (
              <p className="text-xs leading-snug text-muted">Picked for this image: {readingOf(reading)}</p>
            )}
            {reading && overridden && (
              <p className="text-xs leading-snug text-muted">
                You picked {opts.mode === 'mono' ? 'Mono' : 'Color'}. The image reads as {readingOf(reading)}{' '}
                <button
                  type="button"
                  onClick={() => onColorMode('auto')}
                  className="font-medium text-accent underline-offset-2 hover:underline"
                >
                  Use {reading.mode === 'mono' ? 'Mono' : 'Color'}
                </button>
              </p>
            )}
          </Field>
        )}

        {tracing && (
          <Collapsible title="Shape & detail" summary={detailSummary} defaultOpen>
            {showDetail && (
              <Field
                label="Detail"
                hint={
                  detailWhy ??
                  `High traces this image at up to ${RASTER_MAX_DIM_HIGH}px instead of ${RASTER_MAX_DIM_FLAT}px, for crisper edges at roughly 4× the trace time.`
                }
              >
                <Segmented<'balanced' | 'high'>
                  value={opts.traceDetail ?? 'balanced'}
                  onChange={(v) => onPatch({ traceDetail: v })}
                  options={[
                    { value: 'balanced', label: 'Balanced' },
                    { value: 'high', label: 'High' },
                  ]}
                />
              </Field>
            )}

            {showUpscale && (
              <Field label="Upscale" hint={upscaleHint}>
                <Segmented<'off' | 'auto' | 'ai'>
                  value={upscaleMode}
                  onChange={(v) => onPatch({ upscale: v })}
                  options={[
                    { value: 'off', label: 'Off' },
                    { value: 'auto', label: 'Auto' },
                    { value: 'ai', label: 'AI' },
                  ]}
                />
              </Field>
            )}

            {opts.mode === 'mono' && (
              <>
                <Field label="Threshold" hint={d.threshold.hint} onInfo={info('threshold')}>
                  <Slider
                    value={opts.threshold}
                    min={0}
                    max={255}
                    onChange={(v) => onPatch({ threshold: v })}
                    dead={deadCuts}
                  />
                </Field>

                {/* Which side of the cut becomes solid. Light art on a dark ground
                      needs this, or it traces to nothing. */}
                <Field label="Invert" hint={d.invert.hint} onInfo={info('invert')}>
                  <Toggle
                    checked={opts.invert === true}
                    onChange={(v) => onPatch({ invert: v })}
                    label="Light ink on a dark background"
                  />
                  {/* What both positions admit, so an empty one is visible before
                        it is picked. */}
                  {monoGuide && (
                    <p className="text-xs leading-snug text-muted tabular-nums">
                      At this cut, Off keeps{' '}
                      <span className={opts.invert ? '' : 'font-semibold text-ink-2'}>{pct(monoGuide.fracOff)}</span> of
                      the visible pixels and On keeps{' '}
                      <span className={opts.invert ? 'font-semibold text-ink-2' : ''}>{pct(monoGuide.fracOn)}</span>.
                    </p>
                  )}
                </Field>
              </>
            )}

            {/* Line art: the centreline engine (src/lib/trace/centerline/) instead of
                  filled outlines — one ink in Mono, each line in its own ink in Colour
                  (centerline/colour.ts). The consequence is in the result itself — stroked
                  paths with a width — so the hint says what to expect, not what happened. */}
            <Field label="Strokes" hint={d.centerline.hint} onInfo={info('centerline')}>
              <Toggle
                checked={opts.centerline === true}
                onChange={(v) => onPatch({ centerline: v })}
                label="Trace lines as strokes with a width"
              />
            </Field>
            {opts.centerline === true && (
              <Field label="Strokes only" hint={d.strokesOnly.hint} onInfo={info('strokesOnly')}>
                <Toggle
                  checked={opts.strokesOnly === true}
                  onChange={(v) => onPatch({ strokesOnly: v })}
                  label="No filled shapes, only strokes"
                />
              </Field>
            )}

            <Field label="Smoothing" hint={d.smoothing.hint} onInfo={info('smoothing')}>
              <Slider value={opts.smoothing} min={0} max={100} onChange={(v) => onPatch({ smoothing: v })} />
            </Field>

            <Field label="Despeckle" hint={d.despeckle.hint} onInfo={info('despeckle')}>
              <Slider value={opts.despeckle} min={0} max={100} onChange={(v) => onPatch({ despeckle: v })} />
            </Field>

            <Field label="Fidelity" hint={d.fidelity.hint} onInfo={info('fidelity')}>
              <Slider
                value={opts.fidelity ?? 1.5}
                min={0}
                max={6}
                step={0.5}
                onChange={(v) => onPatch({ fidelity: v })}
                format={(v) => (v === 0 ? 'off' : `${v}px`)}
              />
            </Field>

            {opts.mode === 'color' && (
              <Field label="Region detail" hint={d.regionDetail.hint} onInfo={info('regionDetail')}>
                <Slider
                  value={opts.regionDetail ?? 0}
                  min={0}
                  max={100}
                  step={5}
                  onChange={(v) => onPatch({ regionDetail: v })}
                  format={(v) => (v === 0 ? 'auto' : `${v}`)}
                />
              </Field>
            )}
          </Collapsible>
        )}

        {tracing && opts.mode === 'color' && (
          <Collapsible
            title="Region markers"
            summary={
              marking
                ? `Placing · ${count(markerCount, 'marker')}`
                : markerCount > 0
                  ? count(markerCount, 'marker')
                  : undefined
            }
          >
            {/* No master switch: with no markers placed the trace is unchanged. */}
            <p className="text-xs leading-snug text-muted">
              Mark a spot to keep its region <em>separate</em> from its neighbor, paint it one <em>flat</em> color, or{' '}
              <em>remove</em> it and let the neighbors fill the gap. With no markers, the output is unchanged.
            </p>

            {/* Placement mode: click to seed (on) vs pan freely (off). */}
            <button
              type="button"
              aria-pressed={marking}
              onClick={() => onMarkingChange(!marking)}
              className={`flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                marking
                  ? 'border-emerald-400/70 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'border-line text-ink-2 hover:bg-surface-2'
              }`}
            >
              <MapPin size={14} />
              {marking ? 'Placing: click the image' : 'Place markers'}
            </button>
            <p className="text-xs leading-snug text-muted">
              {marking
                ? 'Click either pane to drop a marker; click a marker to remove it. Turn this off to pan and edit. Markers stay active.'
                : 'Markers stay active while you pan, zoom and edit. Turn on to place more.'}
            </p>

            {/* Marker kind a click drops: Separate keeps the region distinct,
                  Flat also pins it to one solid colour, Remove dissolves it into
                  its neighbours. */}
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-line p-1">
              {(
                [
                  ['separate', 'Separate', 'text-emerald-600 dark:text-emerald-400', '#10b981'],
                  ['flat', 'Flat', 'text-amber-600 dark:text-amber-400', '#f59e0b'],
                  ['remove', 'Remove', 'text-rose-600 dark:text-rose-400', '#f43f5e'],
                ] as const
              ).map(([mode, label, active, dot]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={markMode === mode}
                  onClick={() => onMarkModeChange(mode)}
                  className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                    markMode === mode ? `bg-surface-3 ${active}` : 'text-ink-2 hover:bg-surface-2'
                  }`}
                >
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: dot }} />
                  {label}
                </button>
              ))}
            </div>
            <p className="text-xs leading-snug text-muted">
              {markMode === 'flat'
                ? 'Flat: paints the region one solid color. If it was fused with a different color into a fake gradient, one marker splits it off along the color edge.'
                : markMode === 'remove'
                  ? 'Remove: dissolves the clicked region and grows the colors around it into the gap until they meet in the middle, so no hole is left.'
                  : 'Separate: keeps this region distinct and leaves its fitted paint (gradient or flat) as it is. If two regions merged that should not have, mark both sides to put the border on the color edge.'}
            </p>

            {markerCount > 0 && (
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs text-ink-2">
                  <MapPin size={12} className="text-emerald-500" />
                  {count(markerCount, 'marker')}
                  {flatCount > 0 ? ` · ${flatCount} flat` : ''}
                  {removeCount > 0 ? ` · ${removeCount} remove` : ''}
                </span>
                <button
                  type="button"
                  onClick={onClearMarkers}
                  className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink"
                >
                  <X size={12} /> Clear all
                </button>
              </div>
            )}
          </Collapsible>
        )}

        <Collapsible title="Color & background" summary={colorSummary}>
          {tracing && opts.mode === 'color' && !opts.centerline && (
            <Field label="Gradients" hint={d.gradients.hint} onInfo={info('gradients')}>
              <Toggle
                checked={opts.gradients !== false}
                onChange={(v) => onPatch({ gradients: v })}
                label="Fit smooth gradients"
              />
            </Field>
          )}

          {/* `opts.mode` is what the trace resolved to, whoever picked it. */}
          {tracing && opts.mode === 'color' && !opts.centerline && (
            <Field
              label="Layering"
              hint={
                opts.layering === 'stacked'
                  ? 'A shape paints under the shapes in front of it: fewer nodes, no hairline seams between colors, shapes stay whole when you move them.'
                  : 'Shapes fit edge to edge like a jigsaw: nothing overlaps, and a shape has a hole wherever another sits inside it.'
              }
            >
              <Segmented<'tiled' | 'stacked'>
                value={opts.layering ?? 'tiled'}
                onChange={(v) => onPatch({ layering: v })}
                options={[
                  { value: 'tiled', label: 'Tiled' },
                  { value: 'stacked', label: 'Stacked' },
                ]}
              />
            </Field>
          )}

          <Field label="Remove background">
            <Toggle
              checked={opts.removeBackground}
              onChange={(v) => onPatch({ removeBackground: v })}
              label="Drop the main background"
            />
          </Field>

          <Field label="Force single color" right={<Toggle checked={forceColorOn} onChange={onForceColorOn} />}>
            {forceColorOn ? (
              <ColorField value={forceColor} onChange={onForceColor} />
            ) : (
              <p className="text-xs leading-snug text-muted">Paint every shape in one color.</p>
            )}
          </Field>
        </Collapsible>

        {/* Options that don't apply to this image, with the reason. */}
        {inert.length > 0 && (
          <Collapsible title="Looking for another option?" summary="Why some options are hidden">
            <p className="text-xs leading-snug text-muted">
              These can’t change this trace, so they are tucked away here. Each one says what would make it apply.
            </p>
            <ul className="flex flex-col gap-3">
              {inert.map((c) => (
                <li key={c.label} className="flex flex-col gap-0.5">
                  <span className="text-xs font-medium text-ink-2">{c.label}</span>
                  <span className="text-xs leading-snug text-muted">{c.why}</span>
                </li>
              ))}
            </ul>
          </Collapsible>
        )}

        <Shortcuts canMark={tracing && opts.mode === 'color'} />
      </div>

      {/* Pinned action footer. */}
      <div className="flex shrink-0 flex-col gap-3 border-t border-line bg-surface p-4">
        {stale && (
          <div className="flex items-start gap-2 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs leading-snug text-ink-2">
            <AlertTriangle size={14} className="mt-px shrink-0 text-warn" />
            <span>
              {stale === 'edits'
                ? 'Settings changed since the last trace. Tracing again applies them and discards your path edits.'
                : stale === 'settings'
                  ? 'Settings changed since the last trace. Trace again to apply them.'
                  : hasResult
                    ? 'Tracing was stopped, so this result may not match the settings. Trace again to apply them.'
                    : 'Tracing was stopped.'}
            </span>
          </div>
        )}

        {/* Settings trace by themselves, so with a current result this only repeats it:
            the next step is Download. `aria-disabled` and not `disabled`, which would
            drop the focus from the button that was just pressed. */}
        <Button
          variant={hasResult && !stale ? 'secondary' : 'primary'}
          block
          icon={<WandSparkles size={16} />}
          onClick={busy ? undefined : onTrace}
          aria-disabled={busy || undefined}
          data-after-stop
          className="h-11 text-[0.95rem] font-semibold shadow-sm"
        >
          {busy
            ? tracing
              ? 'Tracing…'
              : 'Cleaning…'
            : !hasResult
              ? tracing
                ? 'Trace'
                : 'Clean SVG'
              : `${tracing ? 'Trace' : 'Clean'} again${edited ? ' (discard edits)' : ''}`}
        </Button>
      </div>

      {infoId && <ControlInfoDialog controlId={infoId} onClose={() => setInfoId(null)} />}
    </>
  )
}

/** The studio's keyboard, for a device that has one. */
function Shortcuts({ canMark }: { canMark: boolean }) {
  const rows: [keys: string[], what: string][] = [
    [['Shift', 'click'], 'Select more shapes'],
    [['V'], 'Pan and select'],
    [['A'], 'Edit nodes'],
    ...(canMark ? [[['M'], 'Mark regions'] as [string[], string]] : []),
    [['Double-click'], 'Add a node to a segment'],
    [['Del'], 'Delete what is selected'],
  ]
  return (
    <div className="mt-auto hidden border-t border-line pt-4 lg:block">
      <h3 className="mb-2 text-xs font-semibold text-ink-2">Shortcuts</h3>
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-xs text-muted">
        {rows.map(([keys, what]) => (
          <div key={what} className="contents">
            <dt className="flex gap-1">
              {keys.map((k) => (
                <kbd
                  key={k}
                  className="rounded border border-line-strong bg-surface-2 px-1.5 py-0.5 font-sans text-[11px] leading-none text-ink-2"
                >
                  {k}
                </kbd>
              ))}
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
