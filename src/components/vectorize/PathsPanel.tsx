// Right rail of the vectorize studio: one row per document item, in paint
// order (first = bottom). Paths get a recolor swatch, visibility toggle and
// delete; raw passthrough markup (defs, gradients…) gets visibility only.

import type { CSSProperties } from 'react'
import { useEffect, useRef, type ReactNode } from 'react'
import { AlertTriangle, Eye, EyeOff, Info, Trash2, X } from '../ui/icons'
import type { DocItem, EditableDoc, GradientFill, PathItem, RawItem } from '../../lib/path/types'
import { normalizeHex } from '../../lib/colorUtils'
import { isStrokeOnly, representativePaint } from '../../lib/path/model'
import { primaryPath, selectedShapeCount, type ShapeSelection, shapePieces } from '../../lib/path/shapeSelection'
import { Tooltip } from '../ui/Tooltip'
import type { CanvasHighlight } from './EditorCanvas'
import { PaletteEditor } from './PaletteEditor'
import { count } from './studio/count'

type RGB = { r: number; g: number; b: number; a?: number }

/** Swatch background: a CSS preview of the gradient when present, else the flat fill. */
function swatchStyle(item: PathItem): CSSProperties {
  const g = item.gradient
  // A stroke-only path has no fill, so the swatch is a ring in the stroke color
  // rather than a solid chip that would suggest the shape is filled.
  if (isStrokeOnly(item)) {
    return {
      backgroundColor: 'transparent',
      boxShadow: `inset 0 0 0 4px ${item.stroke?.color ?? '#000'}`,
    }
  }
  // Fills over the base (the layered paint) go on top, as CSS stacks its first image on top.
  const over = [...(item.overlays ?? [])].reverse().map((ov) => cssGradient(ov, true))
  if (!g)
    return over.length > 0
      ? { backgroundColor: item.fill, backgroundImage: over.join(', ') }
      : { backgroundColor: item.fill }
  return { backgroundImage: [...over, cssGradient(g, false)].join(', ') }
}

/** A gradient as a CSS image; `alpha` reads the stops' opacity (an overlay is mostly see-through). */
function cssGradient(g: GradientFill, alpha: boolean): string {
  const colour = (c: string, a: number) => {
    if (!alpha || a >= 1) return c
    const n = Number.parseInt(c.slice(1, 7), 16)
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
  }
  const stops = g.stops.map((s) => `${colour(s.color, s.opacity ?? 1)} ${Math.round(s.offset * 100)}%`).join(', ')
  if (g.type === 'linear') {
    const angle = Math.round((Math.atan2(g.y2 - g.y1, g.x2 - g.x1) * 180) / Math.PI + 90)
    return `linear-gradient(${angle}deg, ${stops})`
  }
  return `radial-gradient(circle, ${stops})`
}

/* ------------------------------------------------------- raw-item classifier */

// What a non-editable RawItem actually is, so the panel can label it and warn
// instead of showing an opaque "raw markup" row.
type RawCategory = 'defs' | 'style' | 'text' | 'image' | 'use' | 'stroke' | 'gradient' | 'markup'

function classifyRaw(item: RawItem): { category: RawCategory; label: string } {
  const head = item.markup.slice(0, 240)
  const tag = /^<\s*([a-z0-9:-]+)/i.exec(head)?.[1]?.toLowerCase() ?? ''
  if (tag === 'defs') return { category: 'defs', label: '<defs>' }
  if (tag === 'style') return { category: 'style', label: '<style>' }
  if (tag === 'text' || tag === 'tspan') return { category: 'text', label: 'text' }
  if (tag === 'image') return { category: 'image', label: 'image' }
  if (tag === 'use') return { category: 'use', label: '<use>' }
  if (tag === 'lineargradient' || tag === 'radialgradient') return { category: 'gradient', label: 'gradient' }
  if (tag === 'pattern') return { category: 'gradient', label: 'pattern' }
  const inheritedStroke = item.inherited?.stroke
  const strokes =
    (inheritedStroke != null && inheritedStroke.toLowerCase() !== 'none') ||
    /\bstroke\s*[:=]\s*["']?(?!none\b)[^"';\s>]+/i.test(head)
  if (strokes) return { category: 'stroke', label: `${tag || 'shape'} · stroke` }
  if (/\bfill\s*[:=]\s*["']?url\(/i.test(head) || item.inherited?.fill?.startsWith('url(')) {
    return { category: 'gradient', label: `${tag || 'shape'} · gradient` }
  }
  return { category: 'markup', label: tag ? `<${tag}>` : 'raw markup' }
}

/** Per-category notices shown above the list when raw (non-editable) items exist. */
function RawNotices({ items, pathCount }: { items: DocItem[]; pathCount: number }) {
  const cats = new Set<RawCategory>()
  for (const it of items) {
    if (it.kind !== 'raw' || it.inert) continue
    const c = classifyRaw(it).category
    if (c !== 'defs' && c !== 'style') cats.add(c)
  }
  const notices: { warn: boolean; text: string }[] = []
  if (cats.has('text'))
    notices.push({
      warn: true,
      text: 'Text can’t be edited node by node and renders in the viewer’s fonts. Convert it to outlines before exporting to keep the look.',
    })
  if (cats.has('stroke'))
    notices.push({ warn: false, text: 'Stroked shapes render and export, but can’t be edited node by node yet.' })
  if (cats.has('gradient'))
    notices.push({ warn: false, text: 'A gradient or pattern fill couldn’t be modeled, so it’s kept as-is.' })
  if (cats.has('image'))
    notices.push({
      warn: false,
      text: 'This SVG contains an embedded bitmap. Switch Source to Re-trace to vectorize it.',
    })
  if (cats.has('use')) notices.push({ warn: false, text: '<use> references render but aren’t editable.' })
  if (notices.length === 0) return null

  return (
    <div className="flex flex-col gap-1.5 border-b border-line px-3 py-2.5">
      {pathCount === 0 && (
        <p className="text-xs text-muted">
          Nothing here can be edited node by node, so the SVG is kept as it is below.
        </p>
      )}
      {notices.map((n, i) => (
        <div
          key={i}
          className={`flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-xs leading-snug ${
            n.warn
              ? 'border-amber-400/40 bg-amber-400/10 text-amber-700 dark:text-amber-300'
              : 'border-line bg-surface-3 text-ink-2'
          }`}
        >
          {n.warn ? (
            <AlertTriangle size={13} className="mt-px shrink-0" />
          ) : (
            <Info size={13} className="mt-px shrink-0" />
          )}
          <span>{n.text}</span>
        </div>
      ))}
    </div>
  )
}

export interface PathsPanelProps {
  /** Null before the first trace lands. */
  doc: EditableDoc | null
  /** Whole paths and single shapes, several at once (lib/path/shapeSelection.ts). */
  selection: ShapeSelection
  /** A row click: the whole path; `additive` (Shift / Ctrl / ⌘) adds it to the selection or takes it out. */
  onPickItem: (id: string, additive: boolean) => void
  onClearSelection: () => void
  /** Recolor a path; `commit` pushes a history entry (live preview otherwise). */
  onRecolor: (id: string, fill: string, commit: boolean) => void
  onToggleVisible: (id: string) => void
  onDelete: (id: string) => void
  /** Flat-palette editor (color mode + gradients off): the dominant colours the art
   *  reduces to, pinned below the list and always visible. Hidden for gradient art. */
  showPalette?: boolean
  /** Auto-extracted palette (distinct solid fills + alpha) seeding the editor. */
  autoPalette?: RGB[]
  /** User-locked palette (opts.palette) or null when automatic. */
  lockedPalette?: RGB[] | null
  /** Patch opts.palette: an array locks it; null reverts to automatic. */
  onPaletteChange?: (palette: RGB[] | null) => void
  /** Hovering a path row lights up that path; a palette swatch, every region of
   *  its colour. null on leave. */
  onHighlight?: (highlight: CanvasHighlight) => void
  /** A trace is running: its result will replace the document, so an edit made
   *  now would be thrown away. Recolour / hide / delete are disabled, like the canvas. */
  readOnly?: boolean
}

/** Desktop right rail — the 260px column, from xl up. Below that a third column
 *  leaves the canvas too narrow, so the same body renders in the studio's Paths
 *  slide-over (lg–xl) or bottom sheet (below lg) instead. */
export function PathsPanel(props: PathsPanelProps) {
  return (
    <aside aria-label="Paths" className="hidden w-[260px] shrink-0 flex-col border-l border-line bg-surface xl:flex">
      <PathsPanelBody {...props} />
    </aside>
  )
}

export function PathsPanelBody({ doc, ...rest }: PathsPanelProps) {
  if (doc) return <PathList doc={doc} {...rest} />
  // The column is there before the first trace, so the canvas doesn't jump when it lands.
  return (
    <>
      <PanelHeader />
      <p className="px-4 py-3 text-xs leading-snug text-muted">Each shape gets a row here once the image is traced.</p>
    </>
  )
}

/** The sheets below xl have a title bar of their own, so only the counts show there. */
function PanelHeader({ paths, children }: { paths?: number; children?: ReactNode }) {
  return (
    <header
      className={`h-11 shrink-0 items-center gap-2 border-b border-line px-4 ${paths === undefined ? 'hidden xl:flex' : 'flex'}`}
    >
      <h2 className="hidden text-sm font-semibold text-ink xl:block">Paths</h2>
      {paths !== undefined && (
        <>
          <span className="hidden rounded-full bg-surface-3 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-ink-2 xl:block">
            {paths}
          </span>
          <span className="text-xs text-muted xl:hidden">{count(paths, 'path')}</span>
        </>
      )}
      <span className="ml-auto text-xs text-muted">{children}</span>
    </header>
  )
}

function PathList({
  doc,
  selection,
  onPickItem,
  onClearSelection,
  onRecolor,
  onToggleVisible,
  onDelete,
  showPalette = false,
  autoPalette,
  lockedPalette,
  onPaletteChange,
  onHighlight,
  readOnly = false,
}: PathsPanelProps & { doc: EditableDoc }) {
  const rowRefs = useRef(new Map<string, HTMLDivElement>())
  const selectedPathId = primaryPath(selection)

  // Keep the canvas and list selections visually in sync.
  useEffect(() => {
    if (selectedPathId) {
      rowRefs.current.get(selectedPathId)?.scrollIntoView({ block: 'nearest' })
    }
  }, [selectedPathId])

  let pathCount = 0
  let nodeCount = 0
  for (const item of doc.items) {
    if (item.kind !== 'path') continue
    pathCount++
    for (const sp of item.subPaths) nodeCount += sp.nodes.length
  }

  /** Some shapes of a path picked on the canvas, not the whole path. */
  const partOf = (item: PathItem): { picked: number; total: number } | undefined => {
    const pick = selection.get(item.id)
    if (!pick || pick === 'all') return undefined
    const total = shapePieces(item, doc.viewBox).length
    return pick.size < total ? { picked: pick.size, total } : undefined
  }

  let pathIndex = 0
  return (
    <>
      <PanelHeader paths={pathCount}>{count(nodeCount, 'node')}</PanelHeader>

      <RawNotices items={doc.items} pathCount={pathCount} />

      <div className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-2">
        {doc.items.map((item) =>
          item.kind === 'path' ? (
            <PathRow
              key={item.id}
              item={item}
              index={++pathIndex}
              selected={selection.has(item.id)}
              part={partOf(item)}
              rowRef={(el) => {
                if (el) rowRefs.current.set(item.id, el)
                else rowRefs.current.delete(item.id)
              }}
              onSelect={(additive) => onPickItem(item.id, additive)}
              onRecolor={(fill, commit) => onRecolor(item.id, fill, commit)}
              onToggleVisible={() => onToggleVisible(item.id)}
              onDelete={() => onDelete(item.id)}
              onHighlight={onHighlight}
              readOnly={readOnly}
            />
          ) : // Inert markup (defs, a shape that paints nothing) is no layer: no row.
          item.kind === 'raw' && !item.inert ? (
            <RawRow
              key={item.id}
              item={item}
              onToggleVisible={() => onToggleVisible(item.id)}
              onDelete={() => onDelete(item.id)}
              readOnly={readOnly}
            />
          ) : null,
        )}

        {selection.size > 0 && (
          <>
            <button
              type="button"
              onClick={onClearSelection}
              className="mt-1 flex items-center justify-center gap-1.5 rounded-md border border-line px-2 py-1.5 text-xs text-ink-2 transition-colors hover:bg-surface-3 hover:text-ink"
            >
              <X size={13} />
              Clear selection
            </button>
            <p className="px-1 pt-1 text-center text-xs text-muted">
              {selectionSummary(doc, selection)} · Shift-click adds more
            </p>
          </>
        )}
      </div>

      {showPalette && onPaletteChange && (
        // Cap the section (the rail has a definite height, so the percentage
        // resolves) and scroll inside it; shrink-0 + max-h keep it and the path
        // list from crushing each other.
        <div className="flex max-h-[55%] shrink-0 flex-col border-t border-line">
          <h3 className="shrink-0 px-3 pb-1 pt-2.5 text-xs font-semibold text-ink">Palette</h3>
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-3">
            <PaletteEditor
              autoPalette={autoPalette ?? []}
              locked={lockedPalette ?? null}
              onChange={onPaletteChange}
              onHighlight={onHighlight && ((fill) => onHighlight(fill ? { fill } : null))}
            />
          </div>
        </div>
      )}
    </>
  )
}

/* ------------------------------------------------------------------- rows */

// Rows are divs (not <button>s): they nest the swatch's color input and the
// eye/trash buttons, which invalid-HTML button nesting would break. A click
// anywhere on the row selects; for the keyboard and screen readers its name is
// the button.
function PathRow({
  item,
  index,
  selected,
  part,
  rowRef,
  onSelect,
  onRecolor,
  onToggleVisible,
  onDelete,
  onHighlight,
  readOnly,
}: {
  item: PathItem
  index: number
  selected: boolean
  /** Only some of its shapes are selected. */
  part?: { picked: number; total: number }
  rowRef: (el: HTMLDivElement | null) => void
  onSelect: (additive: boolean) => void
  onRecolor: (fill: string, commit: boolean) => void
  onToggleVisible: () => void
  onDelete: () => void
  onHighlight?: (highlight: CanvasHighlight) => void
  readOnly: boolean
}) {
  let nodes = 0
  for (const sp of item.subPaths) nodes += sp.nodes.length

  const select = (e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) =>
    onSelect(e.shiftKey || e.ctrlKey || e.metaKey)

  return (
    <div
      ref={rowRef}
      onClick={select}
      // Hovering the row locates THIS path on the canvas (and clears on leave).
      onPointerEnter={() => onHighlight?.({ id: item.id })}
      onPointerLeave={() => onHighlight?.(null)}
      className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 transition-colors ${
        selected ? 'bg-accent-soft' : 'hover:bg-surface-3'
      }`}
    >
      {/* Translucent flat fills (fill-opacity < 1) show their colour over a checker
          so the opacity is visible; opaque fills / gradients keep the solid swatch. */}
      {(() => {
        const translucent =
          !item.gradient && !isStrokeOnly(item) && item.fillOpacity !== undefined && item.fillOpacity < 1
        return (
          <Tooltip
            label={
              isStrokeOnly(item)
                ? 'Recolor stroke'
                : item.gradient
                  ? 'Recolor (replaces the gradient with a solid color)'
                  : translucent
                    ? `Recolor · ${Math.round((item.fillOpacity ?? 1) * 100)}% opacity`
                    : 'Recolor'
            }
          >
            <label
              onClick={(e) => e.stopPropagation()}
              // Checker behind the stroke ring too: a white ring on the white
              // panel would be invisible.
              className={`relative h-[18px] w-[18px] shrink-0 cursor-pointer overflow-hidden rounded border border-line has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${
                translucent || isStrokeOnly(item) ? 'checkerboard' : ''
              }`}
              style={translucent ? undefined : swatchStyle(item)}
            >
              {translucent && (
                <span className="absolute inset-0" style={{ backgroundColor: item.fill, opacity: item.fillOpacity }} />
              )}
              <input
                type="color"
                value={normalizeHex(representativePaint(item)) ?? '#000000'}
                onChange={(e) => onRecolor(e.target.value, false)}
                onBlur={(e) => onRecolor(e.target.value, true)}
                disabled={readOnly}
                className="absolute inset-0 cursor-pointer opacity-0"
                aria-label={`Path ${index} ${isStrokeOnly(item) ? 'stroke' : 'fill'} color`}
              />
            </label>
          </Tooltip>
        )
      })()}

      <button
        type="button"
        aria-pressed={selected}
        onClick={(e) => {
          e.stopPropagation()
          select(e)
        }}
        className={`shrink-0 whitespace-nowrap rounded text-left text-xs ${item.visible ? 'text-ink' : 'text-faint'}`}
      >
        Path {index}
      </button>
      {part && (
        <span className="shrink-0 text-[11px] tabular-nums text-accent">
          {part.picked} of {part.total}
          <span className="sr-only"> shapes selected</span>
        </span>
      )}
      <Tooltip label={count(nodes, 'node')}>
        <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums text-muted">{nodes}</span>
      </Tooltip>

      <RowIconBtn
        title={item.visible ? 'Hide (left out of the export)' : 'Show'}
        ariaLabel={`${item.visible ? 'Hide' : 'Show'} path ${index}`}
        onClick={onToggleVisible}
        disabled={readOnly}
      >
        {item.visible ? <Eye size={13} /> : <EyeOff size={13} />}
      </RowIconBtn>
      <RowIconBtn title="Delete path" ariaLabel={`Delete path ${index}`} onClick={onDelete} disabled={readOnly}>
        <Trash2 size={13} />
      </RowIconBtn>
    </div>
  )
}

/** "3 shapes selected", or "2 paths selected" when only whole paths are. */
function selectionSummary(doc: EditableDoc, selection: ShapeSelection): string {
  const whole = [...selection.values()].every((pick) => pick === 'all')
  const n = whole ? selection.size : selectedShapeCount(doc, selection)
  const noun = whole ? 'path' : 'shape'
  return `${count(n, noun)} selected`
}

function RawRow({
  item,
  onToggleVisible,
  onDelete,
  readOnly,
}: {
  item: RawItem
  onToggleVisible: () => void
  onDelete: () => void
  readOnly: boolean
}) {
  const { label } = classifyRaw(item)
  return (
    <div className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface-3">
      <span className="h-[18px] w-[18px] shrink-0 rounded border border-dashed border-line-strong" />
      <span className={`truncate font-mono text-[11px] ${item.visible ? 'text-muted' : 'text-faint'}`}>{label}</span>
      <span className="ml-auto" />
      <RowIconBtn
        title={item.visible ? 'Hide (left out of the export)' : 'Show'}
        ariaLabel={`${item.visible ? 'Hide' : 'Show'} ${label}`}
        onClick={onToggleVisible}
        disabled={readOnly}
      >
        {item.visible ? <Eye size={13} /> : <EyeOff size={13} />}
      </RowIconBtn>
      <RowIconBtn title="Delete" ariaLabel={`Delete ${label}`} onClick={onDelete} disabled={readOnly}>
        <Trash2 size={13} />
      </RowIconBtn>
    </div>
  )
}

function RowIconBtn({
  title,
  ariaLabel,
  onClick,
  disabled = false,
  children,
}: {
  title: string
  /** Says which row it acts on; the tooltip has the row beside it. */
  ariaLabel: string
  onClick: () => void
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <Tooltip label={title}>
      <button
        type="button"
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation()
          onClick()
        }}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-surface-3 hover:text-ink disabled:pointer-events-none disabled:opacity-40"
      >
        {children}
      </button>
    </Tooltip>
  )
}
