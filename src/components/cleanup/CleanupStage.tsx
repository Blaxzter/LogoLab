// The cleanup studio's pan/zoom stage: source pane, the always-mounted painting canvas, pins and overlays.

import { Check, Loader2, MapPin } from '../ui/icons'
import type { CleanupFrame, CleanupTool, KeepRemoveMarker } from '../../hooks/useCleanupCanvas'
import type { PanZoom } from '../../hooks/usePanZoom'
import type { ViewMode } from './CleanupToolbar'
import { pristineFrame } from './restoreFrame'

/** Marker-pin colours, mirroring the vectorize pin glyph (green keep / red remove). */
const KEEP_FILL = '#10b981'
const REMOVE_FILL = '#ef4444'
const PIN_HALO = '#ffffff'

interface Size {
  w: number
  h: number
}

/** The box a picture is fitted into: a size container, so `fitStyle` can measure both its sides. */
const FIT_AREA = 'absolute inset-0 flex items-center justify-center p-4 [container-type:size]'

/** Own size, or as large as fits. Percentages could not see the height, and a tall image ran off the stage. */
const fitStyle = (size: Size | null): React.CSSProperties | undefined =>
  size
    ? {
        width: `min(${size.w}px, 100cqw, ${(100 * size.w) / size.h}cqh)`,
        aspectRatio: `${size.w} / ${size.h}`,
        flexShrink: 0,
      }
    : undefined

/**
 * The stage: split / result / original / overlay. Layered, not branched, so the
 * painting canvas (passed in as `canvas`) stays mounted in every view.
 */
export function CleanupStage({
  setStage,
  setPane,
  checkerClass,
  isMarker,
  view,
  originalSrc,
  originalSize,
  dims,
  frame,
  markers,
  pz,
  canvasHidden,
  ghostOpacity,
  canvas,
  ready,
  aiBusy,
  aiStatus,
  tool,
  onDone,
  spacePan,
  failed,
  onPointerDown,
  onPointerMove,
  onPointerEnd,
}: {
  setStage: (el: HTMLDivElement | null) => void
  /** The result's own pane: what the zoom buttons zoom around. */
  setPane: React.RefCallback<HTMLDivElement>
  checkerClass: string
  isMarker: boolean
  view: ViewMode
  originalSrc: string | null
  originalSize: Size | null
  /** The working buffer's size and where it sits in pristine — places the overlay ghost. */
  dims: Size | null
  frame: CleanupFrame | null
  markers: KeepRemoveMarker[]
  pz: PanZoom
  canvasHidden: boolean
  ghostOpacity: number
  canvas: React.ReactNode
  ready: boolean
  aiBusy: boolean
  aiStatus: string
  tool: CleanupTool
  onDone: () => void
  /** Space is held: a drag anywhere moves the view. */
  spacePan: boolean
  /** The image could not be opened, or the last action failed. */
  failed: boolean
  /** Moving the view; heard before the canvas gets the press. */
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void
  onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void
  onPointerEnd: (e: React.PointerEvent<HTMLDivElement>) => void
}) {
  // The marker frame and its banner speak for the result, which this view hides.
  const marking = isMarker && !canvasHidden
  return (
    <div
      ref={setStage}
      onPointerDownCapture={onPointerDown}
      onPointerMoveCapture={onPointerMove}
      onPointerUpCapture={onPointerEnd}
      onPointerCancelCapture={onPointerEnd}
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault() // suppress middle-click autoscroll while panning
      }}
      className={`relative min-h-0 flex-1 touch-none overflow-hidden ${checkerClass} ${
        spacePan ? 'cursor-grab active:cursor-grabbing' : ''
      } ${marking ? `ring-2 ring-inset ${tool === 'keep' ? 'ring-emerald-400/70' : 'ring-red-400/70'}` : ''}`}
    >
      {/* Source pane: left half in split, whole stage in original. In overlay
          the source is drawn as a ghost inside the canvas host instead. */}
      {(view === 'split' || view === 'original') && (
        <div
          data-zoom-pane
          data-source-pane
          className={`absolute inset-y-0 left-0 overflow-hidden ${
            view === 'split' ? 'right-1/2 border-r border-line' : 'right-0'
          } ${spacePan ? '' : 'cursor-not-allowed'}`}
        >
          <div className={FIT_AREA} style={pz.contentStyle}>
            <FitImage src={originalSrc} size={originalSize} markers={markers} scale={pz.scale} />
          </div>
          <Chip>Original</Chip>
        </div>
      )}

      <CanvasHost
        paneRef={setPane}
        size={dims}
        half={view === 'split'}
        hidden={canvasHidden}
        ghostOpacity={ghostOpacity}
        ghostSrc={view === 'overlay' ? originalSrc : null}
        // The ghost covers PRISTINE's frame, not the canvas box: after a trim the
        // canvas is a crop of it, and stretching the whole source into the crop
        // put no source pixel over its result pixel.
        ghostFrame={dims && frame ? pristineFrame(frame.origin, { w: frame.pw, h: frame.ph }, dims) : null}
        contentStyle={pz.contentStyle}
        label={view === 'split' ? 'Result' : null}
        markers={markers}
        scale={pz.scale}
      >
        {canvas}
      </CanvasHost>

      {/* The canvas is blank until the first decode finishes. */}
      {!ready && !aiBusy && !failed && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 text-sm text-muted">
          <Loader2 size={16} className="animate-spin" /> Loading image…
        </div>
      )}

      {/* AI-in-progress overlay (blocks the canvas). */}
      {aiBusy && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-surface/70 backdrop-blur-sm">
          <Loader2 size={28} className="animate-spin text-accent" />
          <span className="text-sm font-medium text-ink">{aiStatus || 'Working…'}</span>
        </div>
      )}

      {/* Tells the user the canvas is now click-to-place a marker. */}
      {marking && !aiBusy && (
        <div
          className={`animate-in-fade pointer-events-none absolute z-10 w-max -translate-x-1/2 ${
            view === 'split' ? 'left-3/4 top-10' : 'left-1/2 top-3'
          }`}
        >
          <span
            className={`flex items-center gap-2 rounded-full border bg-surface/90 px-3 py-1 text-xs font-medium shadow-sm backdrop-blur ${
              tool === 'keep'
                ? 'border-emerald-400/50 text-emerald-600 dark:text-emerald-400'
                : 'border-red-400/50 text-red-600 dark:text-red-400'
            }`}
          >
            <MapPin size={13} />
            {tool === 'keep' ? 'Click to bring a region back' : 'Click to remove a region'}
            <button
              type="button"
              onClick={onDone}
              className="pointer-events-auto -mr-1 ml-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink"
            >
              <Check size={12} />
              Done
            </button>
          </span>
        </div>
      )}
    </div>
  )
}

/**
 * The painting <canvas>. It must never unmount: an unmounted canvas reports a
 * 0-width rect and breaks the hook's imgCoords painting math on return.
 */
export function PaintingCanvas({
  canvasRef,
  onPointerDown,
  onPointerMove,
  onPointerEnd,
  onPointerLeave,
  aiBusy,
  spacePan,
  isBrush,
  scale,
}: {
  canvasRef: React.RefObject<HTMLCanvasElement | null>
  onPointerDown: (e: React.PointerEvent<HTMLCanvasElement>) => void
  onPointerMove: (e: React.PointerEvent<HTMLCanvasElement>) => void
  onPointerEnd: (e: React.PointerEvent<HTMLCanvasElement>) => void
  onPointerLeave: () => void
  aiBusy: boolean
  spacePan: boolean
  isBrush: boolean
  scale: number
}) {
  return (
    <canvas
      ref={canvasRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onPointerLeave={onPointerLeave}
      className={`block h-full w-full rounded-md ${
        aiBusy
          ? 'pointer-events-none opacity-60'
          : spacePan
            ? 'cursor-grab active:cursor-grabbing'
            : isBrush
              ? 'cursor-none'
              : 'cursor-crosshair'
      }`}
      style={{
        // Pixelated when magnified so individual edge pixels are visible.
        imageRendering: scale > 1 ? 'pixelated' : 'auto',
        touchAction: 'none',
      }}
    />
  )
}

/**
 * Hosts the always-mounted painting canvas: right half in split, whole stage
 * otherwise, hidden (not unmounted) in original. In overlay it stacks the ghost
 * source under the canvas. Marker pins ride in the canvas's own box so they
 * share its transform.
 */
function CanvasHost({
  paneRef,
  size,
  half,
  hidden,
  ghostOpacity,
  ghostSrc,
  ghostFrame,
  contentStyle,
  label,
  markers,
  scale,
  children,
}: {
  paneRef: React.RefCallback<HTMLDivElement>
  size: Size | null
  half: boolean
  hidden: boolean
  ghostOpacity: number
  ghostSrc: string | null
  ghostFrame: React.CSSProperties | null
  contentStyle: React.CSSProperties
  label: string | null
  markers: KeepRemoveMarker[]
  scale: number
  children: React.ReactNode
}) {
  return (
    <div
      ref={paneRef}
      data-zoom-pane
      className={`absolute inset-y-0 overflow-hidden ${half ? 'left-1/2 right-0' : 'inset-x-0'} ${
        hidden ? 'pointer-events-none opacity-0' : ''
      }`}
      aria-hidden={hidden}
    >
      <div className={FIT_AREA} style={contentStyle}>
        <div className="relative" style={fitStyle(size)}>
          {ghostSrc && (
            // Clipped to the canvas box: the trimmed-away margin stays out of view.
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
              <img
                src={ghostSrc}
                alt=""
                draggable={false}
                className="absolute inset-0 h-full w-full max-w-none select-none"
                style={{ ...ghostFrame, opacity: ghostOpacity / 100 }}
              />
            </div>
          )}
          {children}
          <MarkerPins markers={markers} scale={scale} />
        </div>
      </div>
      {label && <Chip>{label}</Chip>}
    </div>
  )
}

/**
 * The source image fitted into the centered box, matching the canvas framing so
 * split view lines up. Renders the same counter-scaled marker pins over it.
 */
function FitImage({
  src,
  size,
  markers,
  scale,
}: {
  src: string | null
  size: Size | null
  markers: KeepRemoveMarker[]
  scale: number
}) {
  if (!src) return null
  return (
    <div className="relative" style={fitStyle(size)}>
      <img src={src} alt="" draggable={false} className="pointer-events-none h-full w-full select-none rounded-md" />
      <MarkerPins markers={markers} scale={scale} />
    </div>
  )
}

/**
 * Non-interactive keep/remove pins over a pane, at normalized image coords and
 * counter-scaled by 1/pz.scale so they stay a constant screen size. Removal is
 * via Undo (pins are not click targets), mirroring the vectorize pin glyph.
 */
function MarkerPins({ markers, scale }: { markers: KeepRemoveMarker[]; scale: number }) {
  if (markers.length === 0) return null
  const inv = scale > 0 ? 1 / scale : 1
  return (
    <>
      {markers.map((m, i) => (
        <div
          key={i}
          className="pointer-events-none absolute"
          style={{
            left: `${m.x * 100}%`,
            top: `${m.y * 100}%`,
            width: 14,
            height: 14,
            borderRadius: '9999px',
            background: m.kind === 'keep' ? KEEP_FILL : REMOVE_FILL,
            border: `2px solid ${PIN_HALO}`,
            boxShadow: '0 0 0 1px rgba(0,0,0,.25)',
            transform: `translate(-50%, -50%) scale(${inv})`,
          }}
        />
      ))}
    </>
  )
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="pointer-events-none absolute left-2 top-2 z-10 rounded border border-line bg-surface/80 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted backdrop-blur">
      {children}
    </span>
  )
}
