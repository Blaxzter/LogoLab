// The editor canvas: rendering, hit-testing and every pointer gesture.
//
// Pan vs edit: the stage sits inside a ZoomSurface that pans on drag and zooms
// on the wheel. Each pointerdown decides who owns the gesture, and the stage
// stops propagation only when it takes it; Space, the middle button and the Pan
// tool let the event through to the surface.
//
// Handles, grips and hit radii are specified in screen pixels and converted to
// viewBox units through `upp` (units per screen pixel, including zoom), so they
// stay the same on-screen size at every zoom level.
//
// Drags recompute from a snapshot taken at pointerdown plus the cumulative
// pointer delta, never incrementally from the previous frame, which would
// accumulate drift and make a snapped drag stick to its own snap.

import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { EditableDoc, PathItem, Vec } from '../../lib/path/types'
import { findItem } from '../../lib/path/docTree'
import { nodeEditablePaths } from '../../lib/editor/nodeEdit'
import { selectionBox, type Box } from '../../lib/editor/transform'
import { fixedView } from '../../lib/editor/camera'
import { boxFromPoints } from '../../lib/editor/hitTest'
import type { SnapConfig } from '../../lib/editor/snapping'
import { ZoomSurface } from '../ui/ZoomSurface'
import type { PanZoom } from '../../hooks/usePanZoom'
import { overlayOpen } from '../../hooks/useDialogFocus'
import { usePinchZoom } from '../../hooks/usePinchZoom'
import { ItemsView, pathD } from '../vector/DocRender'
import type { EditorTool } from './tools'
import { buildShape as buildShapeFor } from './stage/buildShape'
import { ACCENT, BASE, GRIP_CURSOR } from './stage/stageConstants'
import {
  GridOverlay,
  HoverEcho,
  NodeHoverMark,
  NodeOverlay,
  PenOverlay,
  SelectionOutline,
  SnapGuides,
  TransformBox,
} from './stage/StageOverlays'
import { usePaneSize } from './stage/usePaneSize'
import { useSpaceHeld } from './stage/useSpaceHeld'
import { TextEditOverlay, TextInput } from './stage/TextEditLayer'
import type { TextEditing } from './studio/useTextEditing'
import { useStageGestures, type StageMenuTarget } from './stage/useStageGestures'
import { isTypingTarget } from './stage/useSpaceHeld'

// Node keys live in the pure core; re-exported for existing importers.
export { nodeKey, parseNodeKey } from '../../lib/editor/nodeEdit'

export interface EditorStageProps {
  doc: EditableDoc
  pz: PanZoom
  /**
   * A growing artboard's camera view, in document units: the stage shows this
   * rect, so there is no edge to the board. Null for a fixed artboard (and for
   * one frame while the pane is first measured).
   */
  boardView: Box | null
  tool: EditorTool
  selection: ReadonlySet<string>
  nodeSel: ReadonlySet<string>
  snap: SnapConfig
  /** Show the alignment grid. */
  showGrid: boolean
  /** Transparency backdrop class for the artboard. */
  checkerClass: string
  /** The path the pen tool is currently extending, if any. */
  penPathId: string | null
  onSelectionChange: (ids: Set<string>) => void
  onNodeSelChange: (keys: Set<string>) => void
  /** Live preview during a drag — not committed to history. */
  onDocChange: (doc: EditableDoc) => void
  /** Final state at the end of a gesture — pushed to history. */
  onDocCommit: (doc: EditableDoc) => void
  onPenPathChange: (id: string | null) => void
  /** A drawing tool finished; the studio switches back to Select. */
  onToolDone: () => void
  /** Double-clicking a group enters it so its children become selectable. */
  enteredGroupId: string | null
  onEnterGroup: (id: string | null) => void
  /** Double-clicking a shape opens it for node editing (a text, for typing at `at`). */
  onEditNodes: (id: string, at?: Vec) => void
  /** Double-clicking empty space in node editing returns to Move. */
  onExitNodes: () => void
  text: TextEditing
  /** With several shapes selected, the one a boolean works on (selected first). */
  baseId: string | null
  undo: () => void
  redo: () => void
  /** A row hovered in the layers list: echoed on the canvas like a hover there. */
  railHoverId: string | null
  /** What the canvas hover would take, for the layers list to light up its row. */
  onHoverChange: (id: string | null) => void
  /** Open the context menu at a screen point. */
  onMenu: (target: StageMenuTarget, at: { x: number; y: number }) => void
}

export function EditorStage({
  doc,
  pz,
  boardView,
  tool,
  selection,
  nodeSel,
  snap,
  showGrid,
  checkerClass,
  penPathId,
  onSelectionChange,
  onNodeSelChange,
  onDocChange,
  onDocCommit,
  onPenPathChange,
  onToolDone,
  enteredGroupId,
  onEnterGroup,
  onEditNodes,
  onExitNodes,
  text,
  baseId,
  undo,
  redo,
  railHoverId,
  onHoverChange,
  onMenu,
}: EditorStageProps) {
  const [vx, vy, vw, vh] = doc.viewBox
  const grow = doc.artboard === 'grow'

  const { paneRef, paneW, paneH } = usePaneSize()

  // What the stage shows and takes pointer input over, in document units: the
  // artboard with a margin around it, or on the infinite board whatever the
  // camera looks at. Either way it fills the pane.
  const board = grow ? boardView : null
  const [fx, fy, fw, fh] = useMemo(() => {
    const view = board ?? (paneW > 0 && paneH > 0 ? fixedView({ x: vx, y: vy, w: vw, h: vh }, paneW, paneH) : null)
    return view ? [view.x, view.y, view.w, view.h] : [vx, vy, vw, vh]
  }, [board, vx, vy, vw, vh, paneW, paneH])

  // Snapping to a growing artboard's edges would snap a shape to its own bounds.
  const stageSnap = useMemo(() => (grow ? { ...snap, toArtboard: false } : snap), [grow, snap])

  const svgRef = useRef<SVGSVGElement | null>(null)
  const spaceHeld = useSpaceHeld()

  /** Document units per screen pixel; sizes all on-canvas chrome. On the board
   *  the zoom is already in the view. */
  const upp = fw / Math.max(1, board ? paneW : paneW * pz.scale)
  const r = useCallback((px: number) => px * upp, [upp])

  /* ------------------------------------------------------ coordinates */

  const toDoc = useCallback(
    (e: { clientX: number; clientY: number }): Vec => {
      const rect = svgRef.current?.getBoundingClientRect()
      if (!rect || rect.width === 0) return { x: 0, y: 0 }
      return {
        x: fx + ((e.clientX - rect.left) / rect.width) * fw,
        y: fy + ((e.clientY - rect.top) / rect.height) * fh,
      }
    },
    [fx, fy, fw, fh],
  )

  /* ----------------------------------------------------- derived state */

  const box = useMemo(() => selectionBox(doc.items, selection), [doc.items, selection])

  /** Paths whose nodes the node tool shows: the selection, or all when empty (never a live text's glyphs). */
  const nodePaths = useMemo(
    (): PathItem[] => (tool === 'node' ? nodeEditablePaths(doc.items, selection) : []),
    [tool, selection, doc.items],
  )

  /** The path the pen is drawing. */
  const penPath = useMemo((): PathItem | null => {
    const it = penPathId ? findItem(doc.items, penPathId) : null
    return it?.kind === 'path' ? it : null
  }, [penPathId, doc.items])

  const isDrawTool = tool === 'rect' || tool === 'ellipse' || tool === 'line' || tool === 'polygon' || tool === 'star'

  /* ------------------------------------------------------- shape build */

  const buildShape = useCallback(
    (a: Vec, b: Vec, shift: boolean): PathItem | null => buildShapeFor(tool, vw, a, b, shift),
    [tool, vw],
  )

  const {
    gesture,
    guides,
    hoverId,
    hoverGrip,
    hoverPart,
    hoverText,
    penHover,
    abortGesture,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerLeave,
    onDoubleClick,
    onContextMenu,
  } = useStageGestures({
    doc,
    tool,
    selection,
    nodeSel,
    snap: stageSnap,
    penPathId,
    enteredGroupId,
    spaceHeld,
    isDrawTool,
    box,
    nodePaths,
    r,
    toDoc,
    buildShape,
    onSelectionChange,
    onNodeSelChange,
    onDocChange,
    onDocCommit,
    undo,
    onPenPathChange,
    onToolDone,
    onEnterGroup,
    onEditNodes,
    onExitNodes,
    onMenu,
    text,
  })

  // Every press on the stage is its own (stopped before the ZoomSurface sees
  // it), so two fingers have to be read as a pinch here. The Pan tool lets the
  // events through, and the surface does it.
  const pinch = usePinchZoom(pz, () => paneRef.current?.getBoundingClientRect() ?? null)
  const pinchDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (tool !== 'pan' && pinch.down(e)) {
      e.stopPropagation()
      abortGesture()
    } else onPointerDown(e)
  }
  const pinchMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (tool !== 'pan' && pinch.move(e)) e.stopPropagation()
    else onPointerMove(e)
  }
  const pinchUp = (e: React.PointerEvent<SVGSVGElement>) => {
    pinch.up(e)
    onPointerUp(e)
  }

  useEffect(() => onHoverChange(hoverId), [hoverId, onHoverChange])
  useEffect(() => () => onHoverChange(null), [onHoverChange])

  // The keyboard's menu key (and Shift+F10) opens the menu on the selection,
  // or on the middle of the canvas when nothing is selected.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return
      if (isTypingTarget(e.target) || text.edit || overlayOpen()) return
      const rect = svgRef.current?.getBoundingClientRect()
      if (!rect || rect.width === 0) return
      e.preventDefault()
      const sel = tool === 'node' && nodeSel.size > 0 ? 'nodes' : selection.size > 0 ? 'items' : 'canvas'
      const c = sel !== 'canvas' && box ? { x: box.x + box.w / 2, y: box.y + box.h / 2 } : null
      const at = c
        ? { x: rect.left + ((c.x - fx) / fw) * rect.width, y: rect.top + ((c.y - fy) / fh) * rect.height }
        : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      // Keep the point on screen: a selection can be scrolled out of view.
      at.x = Math.min(Math.max(at.x, rect.left), rect.right)
      at.y = Math.min(Math.max(at.y, rect.top), rect.bottom)
      onMenu({ kind: sel }, at)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tool, nodeSel, selection, box, fx, fy, fw, fh, text.edit, onMenu])

  /* ---------------------------------------------------------- rendering */

  const marqueeBox = gesture?.kind === 'marquee' ? boxFromPoints(gesture.start, gesture.current) : null
  const drawPreview = gesture?.kind === 'draw' ? buildShape(gesture.start, gesture.current, gesture.shift) : null

  const cursor =
    spaceHeld || tool === 'pan'
      ? 'grab'
      : // While typing, the I-beam only over the text: outside it a click
        // finishes the text, so the cursor says what the tool would do.
        hoverText || gesture?.kind === 'text-select'
        ? 'text'
        : text.edit && tool === 'text'
          ? 'default'
          : tool === 'text'
            ? 'text'
            : tool === 'pen' || isDrawTool
              ? penHover?.closes
                ? 'pointer'
                : 'crosshair'
              : tool === 'eyedropper'
                ? hoverId
                  ? 'copy'
                  : 'default'
                : hoverGrip
                  ? GRIP_CURSOR[hoverGrip]
                  : hoverPart
                    ? hoverPart.kind === 'segment'
                      ? 'default'
                      : 'move'
                    : hoverId
                      ? tool === 'node'
                        ? 'pointer'
                        : 'move'
                      : 'default'

  const gridStep = snap.grid > 0 ? snap.grid : 0

  return (
    <div ref={paneRef} className="relative h-full w-full">
      <ZoomSurface pz={pz} primary className="h-full w-full">
        <div className="relative h-full w-full">
          {/* The artboard: the whole pane on the infinite board. */}
          <div
            className={`absolute ${board ? 'inset-0' : 'shadow-sm'} ${checkerClass}`}
            style={
              board
                ? boardChecker(board, upp)
                : {
                    left: `${((vx - fx) / fw) * 100}%`,
                    top: `${((vy - fy) / fh) * 100}%`,
                    width: `${(vw / fw) * 100}%`,
                    height: `${(vh / fh) * 100}%`,
                  }
            }
          />
          <svg
            ref={svgRef}
            viewBox={`${fx} ${fy} ${fw} ${fh}`}
            className="absolute inset-0 h-full w-full touch-none"
            style={{ cursor }}
            onPointerDown={pinchDown}
            onPointerMove={pinchMove}
            onPointerUp={pinchUp}
            onPointerCancel={pinchUp}
            onPointerLeave={onPointerLeave}
            onDoubleClick={onDoubleClick}
            onContextMenu={onContextMenu}
          >
            {/* Catches empty-space clicks; transparent so the checker shows. */}
            <rect x={fx} y={fy} width={fw} height={fh} fill="transparent" />

            {showGrid && gridStep > 0 && (
              <GridOverlay
                vx={board ? fx : vx}
                vy={board ? fy : vy}
                vw={board ? fw : vw}
                vh={board ? fh : vh}
                step={gridStep}
                width={r(0.6)}
              />
            )}

            <g style={{ pointerEvents: 'none' }}>
              <ItemsView items={doc.items} />
            </g>

            {/* Art past a fixed artboard's edge is cropped from the export:
                  dimmed, so it can still be found and dragged back. */}
            {!grow && (
              <path
                d={`M${fx} ${fy}h${fw}v${fh}h${-fw}zM${vx} ${vy}h${vw}v${vh}h${-vw}z`}
                fillRule="evenodd"
                fill="var(--color-bg)"
                fillOpacity={0.75}
                style={{ pointerEvents: 'none' }}
              />
            )}

            {/* A growing artboard's edge: what the export will crop to. An
                  empty board has none yet — it grows from what is drawn. */}
            {grow && doc.items.length > 0 && (
              <rect
                x={vx}
                y={vy}
                width={vw}
                height={vh}
                fill="none"
                stroke={ACCENT}
                strokeWidth={r(1)}
                strokeDasharray={`${r(5)} ${r(4)}`}
                opacity={0.6}
                style={{ pointerEvents: 'none' }}
              />
            )}

            <g style={{ pointerEvents: 'none' }}>
              {/* Hover echo, so you know what a click would take. */}
              {(() => {
                const echo = hoverId ?? railHoverId
                return echo && !selection.has(echo) && !gesture ? <HoverEcho doc={doc} id={echo} r={r} /> : null
              })()}

              {[...selection].map((id) =>
                id === baseId ? (
                  <SelectionOutline key={id} doc={doc} id={id} width={r(2.25)} color={BASE} />
                ) : (
                  <SelectionOutline key={id} doc={doc} id={id} width={r(1.25)} color={ACCENT} />
                ),
              )}

              <TextEditOverlay text={text} doc={doc} r={r} />

              {tool === 'select' && box && !gesture && !text.edit && <TransformBox box={box} r={r} />}
              {tool === 'select' && box && gesture?.kind === 'move' && <TransformBox box={box} r={r} />}

              {tool === 'node' &&
                nodePaths.map((path) => <NodeOverlay key={path.id} path={path} nodeSel={nodeSel} r={r} />)}
              {tool === 'pen' && penPath && <PenOverlay path={penPath} hover={gesture ? null : penHover} r={r} />}
              {tool === 'node' &&
                hoverPart &&
                !gesture &&
                (() => {
                  const path = nodePaths.find((n) => n.id === hoverPart.pathId)
                  return path ? <NodeHoverMark path={path} hover={hoverPart} r={r} /> : null
                })()}

              {drawPreview && (
                <path
                  d={pathD(drawPreview)}
                  fill={drawPreview.fill === 'none' ? 'none' : drawPreview.fill}
                  fillOpacity={0.35}
                  stroke={ACCENT}
                  strokeWidth={r(1)}
                  strokeDasharray={`${r(4)} ${r(3)}`}
                />
              )}

              {marqueeBox && (
                <rect
                  x={marqueeBox.x}
                  y={marqueeBox.y}
                  width={marqueeBox.w}
                  height={marqueeBox.h}
                  fill={ACCENT}
                  fillOpacity={0.08}
                  stroke={ACCENT}
                  strokeWidth={r(1)}
                  strokeDasharray={`${r(4)} ${r(3)}`}
                />
              )}

              <SnapGuides guides={guides} vx={fx} vy={fy} vw={fw} vh={fh} width={r(1)} />
            </g>
          </svg>
          <TextInput text={text} doc={doc} frame={[fx, fy, fw, fh]} undo={undo} redo={redo} onEscape={onExitNodes} />
        </div>
      </ZoomSurface>
    </div>
  )
}

/**
 * Pin the checker to the DOCUMENT, not the pane, so panning slides the board
 * under the cursor instead of the art over a still backdrop.
 */
function boardChecker(view: Box, upp: number): React.CSSProperties {
  const ox = -view.x / upp
  const oy = -view.y / upp
  return {
    backgroundPosition: `${ox}px ${oy}px, ${ox}px ${oy + 8}px, ${ox + 8}px ${oy - 8}px, ${ox - 8}px ${oy}px`,
  }
}
