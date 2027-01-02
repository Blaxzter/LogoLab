// The renderer for an EditableDoc, shared by the SVG editor and the vectorize
// canvas: the single place that decides how a PathItem paints.
//
// Keep paint decisions here so the two studios can't drift apart (e.g. one
// learning to draw strokes while the other drops them). Interaction (hit layers,
// gestures, overlays) stays with each studio because it genuinely differs.

import { memo, useMemo } from 'react'
import type { ClipShape, DocItem, GradientFill, PathItem, RawItem, SubPath } from '../../lib/path/types'
import { subPathsToD } from '../../lib/path/model'
import { isGroup } from '../../lib/path/docTree'
import { sanitizeSvgMarkup } from './sanitizeMarkup'

/** Cached path data, keyed by the immutable subPaths array. */
const dCache = new WeakMap<object, string>()

export function pathD(item: PathItem): string {
  return subPathsD(item.subPaths)
}

function subPathsD(subPaths: SubPath[]): string {
  let d = dCache.get(subPaths)
  if (d === undefined) {
    d = subPathsToD(subPaths)
    dCache.set(subPaths, d)
  }
  return d
}

function escapeAttr(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
}

/**
 * Deterministic paint-server id for an item's gradient.
 *
 * `scope` namespaces it because ids are document-global: a layer thumbnail
 * drawing the same item as the main canvas would otherwise emit a duplicate id,
 * and `url(#…)` resolves to whichever element came first.
 */
export const gradIdOf = (itemId: string, scope = 'c') => `eg-${scope}-${itemId}`

/** Deterministic id for a group's clipping path, scoped like {@link gradIdOf}. */
export const clipIdOf = (groupId: string, scope = 'c') => `ec-${scope}-${groupId}`

/** A group's clip as an SVG `<clipPath>` (absolute user-space coordinates, like the children). */
function ClipDef({ id, clip }: { id: string; clip: ClipShape[] }) {
  return (
    <clipPath id={id} clipPathUnits="userSpaceOnUse">
      {clip.map((shape, i) => (
        <path key={i} d={subPathsD(shape.subPaths)} clipRule={shape.rule} />
      ))}
    </clipPath>
  )
}

/** SVG paint server for a gradient fill (absolute user-space coordinates). */
export function GradientDef({ id, gradient }: { id: string; gradient: GradientFill }) {
  const stops = gradient.stops.map((s, i) => (
    <stop key={i} offset={s.offset} stopColor={s.color} stopOpacity={s.opacity ?? 1} />
  ))
  if (gradient.type === 'linear') {
    return (
      <linearGradient
        id={id}
        gradientUnits="userSpaceOnUse"
        x1={gradient.x1}
        y1={gradient.y1}
        x2={gradient.x2}
        y2={gradient.y2}
      >
        {stops}
      </linearGradient>
    )
  }
  return (
    <radialGradient
      id={id}
      gradientUnits="userSpaceOnUse"
      cx={gradient.cx}
      cy={gradient.cy}
      r={gradient.r}
      fx={gradient.fx}
      fy={gradient.fy}
    >
      {stops}
    </radialGradient>
  )
}

/**
 * One filled / stroked path. `interactive` makes it a pointer target; stroked
 * paths use `visibleStroke`, since a stroke-only path has no interior and
 * `visiblePainted` would leave it unclickable.
 */
export const PathView = memo(function PathView({
  item,
  interactive = false,
  scope,
}: {
  item: PathItem
  interactive?: boolean
  /** Namespace for this render's gradient ids — see {@link gradIdOf}. */
  scope?: string
}) {
  const gid = item.gradient ? gradIdOf(item.id, scope) : null
  const overlays = item.overlays ?? []
  const s = item.stroke
  const stroked = s !== undefined && s.width > 0
  const strokeLast = stroked && overlays.length > 0
  const strokeProps = {
    stroke: stroked ? s.color : undefined,
    strokeWidth: stroked ? s.width : undefined,
    strokeLinecap: s?.cap,
    strokeLinejoin: s?.join,
    strokeMiterlimit: s?.miterLimit,
    strokeDasharray: s?.dash && s.dash.length > 0 ? s.dash.join(' ') : undefined,
    strokeOpacity: s?.opacity,
  }
  return (
    <>
      {(item.gradient || overlays.length > 0) && (
        <defs>
          {item.gradient && <GradientDef id={gid!} gradient={item.gradient} />}
          {overlays.map((ov, k) => (
            <GradientDef key={k} id={gradIdOf(`${item.id}-o${k}`, scope)} gradient={ov} />
          ))}
        </defs>
      )}
      <path
        data-id={item.id}
        d={pathD(item)}
        fill={gid ? `url(#${gid})` : item.fill}
        fillOpacity={item.fillOpacity}
        fillRule={item.fillRule}
        {...(strokeLast ? {} : strokeProps)}
        style={
          interactive
            ? { pointerEvents: stroked && !strokeLast ? 'visibleStroke' : 'visiblePainted', cursor: 'move' }
            : undefined
        }
      />
      {/* The fills over this one, on the same outline. Never a pointer target: the path
          under them is the shape, and a click anywhere on it already lands there. */}
      {overlays.map((_, k) => (
        <path
          key={k}
          d={pathD(item)}
          fill={`url(#${gradIdOf(`${item.id}-o${k}`, scope)})`}
          fillRule={item.fillRule}
          style={{ pointerEvents: 'none' }}
        />
      ))}
      {/* A stroke paints over every fill, as the export writes it (model.ts). */}
      {strokeLast && (
        <path
          data-id={item.id}
          d={pathD(item)}
          fill="none"
          {...strokeProps}
          style={interactive ? { pointerEvents: 'visibleStroke', cursor: 'move' } : { pointerEvents: 'none' }}
        />
      )}
    </>
  )
})

/**
 * Invisible wide-stroke copy so a thin outline stays grabbable. Part of the
 * interaction layer, but kept here to share the `d` cache.
 */
export const HitPath = memo(function HitPath({ item, width }: { item: PathItem; width: number }) {
  return (
    <path
      data-id={item.id}
      d={pathD(item)}
      fill="none"
      stroke="transparent"
      strokeWidth={width}
      style={{ pointerEvents: 'stroke', cursor: 'move' }}
    />
  )
})

/** Verbatim markup re-wrapped in the ancestor context it was lifted out of. */
export const RawView = memo(function RawView({ item }: { item: RawItem }) {
  const inherited = item.inherited ?? {}
  const keys = Object.keys(inherited)
  let html = item.markup
  if (item.transform || keys.length > 0) {
    let open = '<g'
    if (item.transform) open += ` transform="${escapeAttr(item.transform)}"`
    for (const key of keys) open += ` ${key}="${escapeAttr(inherited[key])}"`
    html = `${open}>${item.markup}</g>`
  }
  // Rebuilt from an allowlist before it becomes live DOM: this is uploaded markup,
  // and an `onerror` in it would run in the app's origin (see sanitizeMarkup.ts).
  const safe = useMemo(() => ({ __html: sanitizeSvgMarkup(html) }), [html])
  // Raw markup is never a pointer target: it is geometry we deliberately don't
  // model, so we can't say anything useful about where it was clicked.
  return <g style={{ pointerEvents: 'none' }} dangerouslySetInnerHTML={safe} />
})

/** Draw a list of items in paint order, recursing into groups. */
export const ItemsView = memo(function ItemsView({
  items,
  interactive = false,
  scope,
}: {
  items: readonly DocItem[]
  interactive?: boolean
  scope?: string
}) {
  return (
    <>
      {items.map((item) => {
        if (!item.visible) return null
        if (isGroup(item)) {
          const cid = item.clip && item.clip.length > 0 ? clipIdOf(item.id, scope) : null
          return (
            <g
              key={item.id}
              opacity={item.opacity ?? undefined}
              clipPath={cid ? `url(#${cid})` : undefined}
              data-id={item.id}
            >
              {cid && (
                <defs>
                  <ClipDef id={cid} clip={item.clip!} />
                </defs>
              )}
              <ItemsView items={item.children} interactive={interactive} scope={scope} />
            </g>
          )
        }
        return item.kind === 'path' ? (
          <PathView key={item.id} item={item} interactive={interactive} scope={scope} />
        ) : (
          <RawView key={item.id} item={item} />
        )
      })}
    </>
  )
})

/** Every visible path in the tree, in paint order — for the hit / overlay layers. */
export function visiblePaths(items: readonly DocItem[]): PathItem[] {
  const out: PathItem[] = []
  const walk = (list: readonly DocItem[]) => {
    for (const it of list) {
      if (!it.visible) continue
      if (isGroup(it)) walk(it.children)
      else if (it.kind === 'path') out.push(it)
    }
  }
  walk(items)
  return out
}
