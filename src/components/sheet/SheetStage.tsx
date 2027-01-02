// The sheet itself, with the detected crop boxes drawn on it.
//
// This is where you check the split and fix it: click a box to select, drag it or
// its corners to adjust, drag on empty paper (in Draw mode) to add one the
// detector missed. Boxes are stored in sheet pixels and drawn in percentages, so
// they follow pan/zoom for free; outlines and handles counter-scale by
// `--pz-scale` so they stay thin at high zoom.
//
// The keyboard can do all of it but draw: Tab selects a box, the arrows move it,
// Alt and the arrows resize it, Enter opens it. Delete, Escape and undo are the
// studio's (SheetStudio), as they work without a focused box too.

import {
  Fragment,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Trash2 } from '../ui/icons'
import { Tooltip } from '../ui/Tooltip'
import { ZoomSurface } from '../ui/ZoomSurface'
import { useFitBox } from '../vectorize/useFitBox'
import type { PanZoom } from '../../hooks/usePanZoom'
import type { Rect } from '../../lib/sheet'
import type { SheetIcon, SheetSource } from '../../state/sheetStore'

type Corner = 'nw' | 'ne' | 'sw' | 'se'

type Drag =
  | { kind: 'move'; id: string; ox: number; oy: number; orig: Rect; rect: Rect }
  | { kind: 'resize'; id: string; corner: Corner; orig: Rect; rect: Rect }
  | { kind: 'draw'; ax: number; ay: number; rect: Rect }

const MIN_SIZE = 6

/** Screen px at any zoom. */
const px = (n: number) => `calc(${n}px / var(--pz-scale, 1))`

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

/** Beside the box, clear of the corner handles: right of it, else left, else inside. */
function deletePlace(rect: Rect, sheetWidth: number) {
  const room = sheetWidth * 0.06
  if (rect.x + rect.w < sheetWidth - room) return { left: `calc(100% + ${px(16)})`, top: 0 }
  if (rect.x > room) return { right: `calc(100% + ${px(16)})`, top: 0 }
  return { right: px(16), top: px(16) }
}

export interface SheetStageProps {
  source: SheetSource
  tiles: SheetIcon[]
  selectedId: string | null
  pz: PanZoom
  /** Drag on empty paper draws a new box instead of panning. */
  draw: boolean
  checkerClass: string
  onSelect: (id: string | null) => void
  onRectChange: (id: string, rect: Rect, nudge?: boolean) => void
  onCreate: (rect: Rect) => void
  onDelete: (id: string) => void
  onOpen: (id: string) => void
}

export function SheetStage({
  source,
  tiles,
  selectedId,
  pz,
  draw,
  checkerClass,
  onSelect,
  onRectChange,
  onCreate,
  onDelete,
  onOpen,
}: SheetStageProps) {
  const fit = useFitBox(source.width, source.height)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const helpId = useId()
  const [drag, setDrag] = useState<Drag | null>(null)

  /** Client point → sheet pixels. Uses the live rect, so it is zoom-correct. */
  const toSheet = (e: ReactPointerEvent): { x: number; y: number } => {
    const r = boxRef.current?.getBoundingClientRect()
    if (!r || r.width === 0) return { x: 0, y: 0 }
    return {
      x: ((e.clientX - r.left) / r.width) * source.width,
      y: ((e.clientY - r.top) / r.height) * source.height,
    }
  }

  const startMove = (e: ReactPointerEvent, tile: SheetIcon) => {
    e.stopPropagation()
    e.preventDefault()
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    // preventDefault above also keeps the browser from moving the focus here.
    ;(e.currentTarget as HTMLElement).focus({ preventScroll: true })
    const p = toSheet(e)
    onSelect(tile.id)
    setDrag({
      kind: 'move',
      id: tile.id,
      ox: p.x - tile.rect.x,
      oy: p.y - tile.rect.y,
      orig: tile.rect,
      rect: tile.rect,
    })
  }

  const startResize = (e: ReactPointerEvent, tile: SheetIcon, corner: Corner) => {
    e.stopPropagation()
    e.preventDefault()
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    setDrag({ kind: 'resize', id: tile.id, corner, orig: tile.rect, rect: tile.rect })
  }

  const onKeyDown = (e: ReactKeyboardEvent, tile: SheetIcon) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      onOpen(tile.id)
      return
    }
    const dir = ARROWS[e.key]
    if (!dir || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    const by = e.shiftKey ? 10 : 1
    const { x, y, w, h } = tile.rect
    const [dx, dy] = [dir[0] * by, dir[1] * by]
    onRectChange(
      tile.id,
      e.altKey
        ? { x, y, w: Math.max(MIN_SIZE, w + dx), h: Math.max(MIN_SIZE, h + dy) }
        : {
            x: Math.min(source.width - MIN_SIZE, Math.max(MIN_SIZE - w, x + dx)),
            y: Math.min(source.height - MIN_SIZE, Math.max(MIN_SIZE - h, y + dy)),
            w,
            h,
          },
      true,
    )
  }

  /** Select the box the focus reached, and bring it into view when zoomed in. */
  const onBoxFocus = (el: HTMLElement, id: string) => {
    onSelect(id)
    const surface = fit.parentRef.current?.parentElement?.parentElement
    if (!surface) return
    requestAnimationFrame(() => {
      // The browser scrolls the clipped surface to the focus, which would
      // shift the sheet under the pan and zoom.
      surface.scrollTo(0, 0)
      if (!el.matches(':focus-visible')) return
      const box = surface.getBoundingClientRect()
      const r = el.getBoundingClientRect()
      const into = (lo: number, hi: number, min: number, max: number) =>
        lo < min ? min - lo + 24 : hi > max ? max - hi - 24 : 0
      const dx = into(r.left, r.right, box.left, box.right)
      const dy = into(r.top, r.bottom, box.top, box.bottom)
      if (dx || dy) pz.panBy(dx, dy, box)
    })
  }

  const remove = (id: string) => {
    onDelete(id)
    boxRef.current?.focus({ preventScroll: true })
  }

  const startDraw = (e: ReactPointerEvent) => {
    if (e.button !== 0) return
    if (!draw) {
      // A press on bare paper drops the selection (and still pans — the press
      // falls through to ZoomSurface).
      onSelect(null)
      return
    }
    e.stopPropagation()
    e.preventDefault()
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    const p = toSheet(e)
    setDrag({ kind: 'draw', ax: p.x, ay: p.y, rect: { x: p.x, y: p.y, w: 0, h: 0 } })
  }

  const onMove = (e: ReactPointerEvent) => {
    if (!drag) return
    const p = toSheet(e)
    if (drag.kind === 'move') {
      setDrag({ ...drag, rect: { ...drag.orig, x: Math.round(p.x - drag.ox), y: Math.round(p.y - drag.oy) } })
      return
    }
    if (drag.kind === 'resize') {
      const o = drag.orig
      const right = o.x + o.w
      const bottom = o.y + o.h
      const west = drag.corner === 'nw' || drag.corner === 'sw'
      const north = drag.corner === 'nw' || drag.corner === 'ne'
      const x0 = west ? Math.min(p.x, right - MIN_SIZE) : o.x
      const y0 = north ? Math.min(p.y, bottom - MIN_SIZE) : o.y
      const x1 = west ? right : Math.max(p.x, o.x + MIN_SIZE)
      const y1 = north ? bottom : Math.max(p.y, o.y + MIN_SIZE)
      setDrag({
        ...drag,
        rect: { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) },
      })
      return
    }
    setDrag({
      ...drag,
      rect: {
        x: Math.round(Math.min(drag.ax, p.x)),
        y: Math.round(Math.min(drag.ay, p.y)),
        w: Math.round(Math.abs(p.x - drag.ax)),
        h: Math.round(Math.abs(p.y - drag.ay)),
      },
    })
  }

  const endDrag = () => {
    if (!drag) return
    if (drag.kind === 'draw') {
      // A click that didn't travel is a deselect, not a 1px box.
      if (drag.rect.w >= MIN_SIZE && drag.rect.h >= MIN_SIZE) onCreate(drag.rect)
    } else if (drag.rect.w >= MIN_SIZE && drag.rect.h >= MIN_SIZE) {
      onRectChange(drag.id, drag.rect)
    }
    setDrag(null)
  }

  const liveRect = (tile: SheetIcon): Rect =>
    drag && drag.kind !== 'draw' && drag.id === tile.id ? drag.rect : tile.rect

  const pct = (rect: Rect) => ({
    left: `${(rect.x / source.width) * 100}%`,
    top: `${(rect.y / source.height) * 100}%`,
    width: `${(rect.w / source.width) * 100}%`,
    height: `${(rect.h / source.height) * 100}%`,
  })

  return (
    <ZoomSurface pz={pz} primary className="h-full w-full">
      <div ref={fit.parentRef} className="flex h-full w-full items-center justify-center p-[4%]">
        {/* biome-ignore lint/a11y/useSemanticElements: a picture with boxes on it, not a form */}
        <div
          ref={boxRef}
          role="group"
          aria-label="Icon boxes"
          tabIndex={-1}
          className={`relative outline-none ${checkerClass}`}
          style={{ width: fit.width || undefined, height: fit.height || undefined }}
          onPointerDown={startDraw}
          onPointerMove={onMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <img
            src={source.src}
            alt=""
            draggable={false}
            className="pointer-events-none absolute inset-0 h-full w-full select-none"
          />

          <p id={helpId} className="sr-only">
            Arrow keys move the box, with Alt they resize it, with Shift by 10 pixels. Enter opens the icon, Delete
            removes the box.
          </p>

          {fit.width > 0 &&
            tiles.map((tile, index) => {
              const selected = tile.id === selectedId
              const rect = liveRect(tile)
              const label = tile.kind === 'label'
              return (
                <Fragment key={tile.id}>
                  {/* biome-ignore lint/a11y/useSemanticElements: a <button> cannot be dragged or resized in every browser */}
                  <div
                    role="button"
                    tabIndex={0}
                    data-tile={tile.id}
                    aria-label={`Box ${index + 1}, ${tile.name}`}
                    aria-pressed={selected}
                    aria-describedby={helpId}
                    className="absolute focus-visible:shadow-[0_0_0_calc(6px/var(--pz-scale,1))_color-mix(in_oklab,var(--color-accent)_40%,transparent)]"
                    style={{
                      ...pct(rect),
                      // Counter-scale so the outline stays hairline at any zoom.
                      outlineStyle: 'solid',
                      outlineWidth: px(selected ? 2.5 : 1.5),
                      outlineColor: selected
                        ? 'var(--color-accent)'
                        : label
                          ? 'color-mix(in oklab, var(--color-muted) 70%, transparent)'
                          : 'color-mix(in oklab, var(--color-accent) 55%, transparent)',
                      outlineOffset: 0,
                      background: selected
                        ? 'color-mix(in oklab, var(--color-accent) 10%, transparent)'
                        : 'transparent',
                      cursor: draw ? 'crosshair' : 'move',
                      opacity: !tile.included ? 0.45 : 1,
                      pointerEvents: draw ? 'none' : 'auto',
                    }}
                    onFocus={(e) => onBoxFocus(e.currentTarget, tile.id)}
                    onKeyDown={(e) => onKeyDown(e, tile)}
                    onPointerDown={(e) => startMove(e, tile)}
                    onDoubleClick={(e) => {
                      e.stopPropagation()
                      onOpen(tile.id)
                    }}
                  >
                    <span
                      className="pointer-events-none absolute left-0 top-0 origin-top-left rounded-br bg-accent font-mono tabular-nums text-accent-fg"
                      style={{ fontSize: px(11), padding: `${px(1)} ${px(4)}`, lineHeight: 1.4 }}
                    >
                      {index + 1}
                    </span>
                  </div>

                  {selected && !draw && (
                    // Beside the box, not in it: a control inside a button is
                    // unreachable for a screen reader. Above the other boxes.
                    <div className="pointer-events-none absolute z-10" style={pct(rect)}>
                      {(['nw', 'ne', 'sw', 'se'] as Corner[]).map((corner) => (
                        <span
                          key={corner}
                          onPointerDown={(e) => startResize(e, tile, corner)}
                          className="pointer-events-auto absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center"
                          style={{
                            // Larger than the drawn handle, but a small box keeps
                            // a middle to move it by.
                            width: `min(${px(24)}, 50%)`,
                            height: `min(${px(24)}, 50%)`,
                            left: corner === 'nw' || corner === 'sw' ? 0 : '100%',
                            top: corner === 'nw' || corner === 'ne' ? 0 : '100%',
                            cursor: corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize',
                          }}
                        >
                          <span
                            className="block shrink-0 rounded-[2px] border-accent bg-surface"
                            style={{ width: px(9), height: px(9), borderStyle: 'solid', borderWidth: px(1) }}
                          />
                        </span>
                      ))}
                      <Tooltip label="Remove this box">
                        <button
                          type="button"
                          aria-label={`Remove box ${index + 1}`}
                          onPointerDown={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation()
                            remove(tile.id)
                          }}
                          className="pointer-events-auto absolute flex items-center justify-center rounded-full bg-bad text-surface"
                          style={{ width: px(24), height: px(24), ...deletePlace(rect, source.width) }}
                        >
                          <Trash2 style={{ width: px(13), height: px(13) }} />
                        </button>
                      </Tooltip>
                    </div>
                  )}
                </Fragment>
              )
            })}

          {drag?.kind === 'draw' && drag.rect.w > 0 && (
            <div
              className="pointer-events-none absolute bg-accent/10"
              style={{
                ...pct(drag.rect),
                outlineStyle: 'dashed',
                outlineWidth: `calc(2px / var(--pz-scale, 1))`,
                outlineColor: 'var(--color-accent)',
              }}
            />
          )}
        </div>
      </div>
    </ZoomSurface>
  )
}
