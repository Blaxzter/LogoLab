// Document plumbing for the SVG editor: creating documents, minting ids, and
// the item-level edits the panels drive.
//
// Ids come from a module-level counter rather than the item list: React keys,
// the selection and undo history hold ids across edits, so an id must never be
// reused in this session ("max existing + 1" would reissue one after an undone
// delete).

import type { DocItem, EditableDoc, GradientFill, GroupItem, PathItem, Stroke, SubPath } from '../../lib/path/types.ts'
import { findItem, isGroup, mapLeaves, replaceItem, walkItems } from '../../lib/path/docTree.ts'
import { styleRange, textLabel } from '../../lib/text/edit.ts'
import { withAppearance, type AppearancePart } from '../../lib/editor/appearance.ts'
import { leafLabel } from '../../lib/editor/layerRows.ts'
import { withRootAttr } from '../../lib/path/model.ts'

let counter = 0

/** A fresh document-unique id. */
export function newId(prefix = 'e'): string {
  return `${prefix}${(++counter).toString(36)}`
}

/**
 * Re-seed the counter past everything an imported document already uses, so a
 * new shape can never collide with an id that came in from the file.
 */
export function adoptIds(doc: EditableDoc): void {
  let maxLen = 0
  walkItems(doc.items, (it) => {
    maxLen = Math.max(maxLen, it.id.length)
  })
  // Cheap and sufficient: push the counter well past any plausible collision.
  counter += 1000 + maxLen
}

/**
 * Give every repeated id a fresh one, in place (later copies are renamed; a
 * text's glyph children follow their parent). Repairs drawings saved while ids
 * could collide after a reload. Call after `adoptIds`.
 */
export function repairIds(doc: EditableDoc): void {
  const seen = new Set<string>()
  const visit = (list: DocItem[]) => {
    for (let i = 0; i < list.length; i++) {
      let it = list[i]
      if (seen.has(it.id)) {
        const id = newId(it.id.replace(/[^a-z].*$/i, '') || 'e')
        it =
          isGroup(it) && it.text
            ? { ...it, id, children: it.children.map((c, k) => ({ ...c, id: `${id}~${k}` })) }
            : { ...it, id }
        list[i] = it
      }
      seen.add(it.id)
      if (isGroup(it) && !it.text) visit(it.children)
    }
  }
  visit(doc.items)
}

export const DEFAULT_FILL = '#4f46e5'

/**
 * An empty document with an artboard of the given size (square by default).
 * A growing one starts at that size and then follows the drawing.
 */
export function blankDoc(width = 512, height = width, grow = false): EditableDoc {
  const doc: EditableDoc = { viewBox: [0, 0, width, height], items: [] }
  if (grow) doc.artboard = 'grow'
  return doc
}

/** Wrap freshly-drawn subpaths as a path item. */
export function makePath(subPaths: SubPath[], fill: string = DEFAULT_FILL, name?: string): PathItem {
  return {
    kind: 'path',
    id: newId('p'),
    name,
    fill,
    fillRule: 'nonzero',
    subPaths,
    visible: true,
  }
}

/** A new empty group. */
export function makeGroup(children: DocItem[], name?: string): GroupItem {
  return { kind: 'group', id: newId('g'), name, children, visible: true, expanded: true }
}

/** Append an item on top of the stack. */
export function addItem(doc: EditableDoc, item: DocItem): EditableDoc {
  return { ...doc, items: [...doc.items, item] }
}

/** Replace one item anywhere in the tree. */
export function putItem(doc: EditableDoc, item: DocItem): EditableDoc {
  return { ...doc, items: replaceItem(doc.items, item.id, item) }
}

/** Patch fields on every selected leaf (groups forward the patch to children). */
export function patchSelected(
  doc: EditableDoc,
  ids: ReadonlySet<string>,
  patch: (item: PathItem) => PathItem,
): EditableDoc {
  const targets = new Set<string>()
  const collect = (list: readonly DocItem[], inherited: boolean) => {
    for (const it of list) {
      const on = inherited || ids.has(it.id)
      if (isGroup(it)) collect(it.children, on)
      else if (on && it.kind === 'path') targets.add(it.id)
    }
  }
  collect(doc.items, false)
  if (targets.size === 0) return doc
  const items = mapLeaves(doc.items, (it) => (it.kind === 'path' && targets.has(it.id) ? patch(it) : it))
  return items === doc.items ? doc : { ...doc, items }
}

/** A gradient as a CSS background, for a swatch: its colors and direction, not its exact geometry. */
export function gradientCss(g: GradientFill): string {
  const stops = g.stops
    .map((s) => {
      const alpha = Math.round((s.opacity ?? 1) * 100)
      return `color-mix(in srgb, ${s.color} ${alpha}%, transparent) ${Math.round(s.offset * 100)}%`
    })
    .join(', ')
  if (g.type === 'radial') return `radial-gradient(circle, ${stops})`
  const angle = Math.round((Math.atan2(g.y2 - g.y1, g.x2 - g.x1) * 180) / Math.PI) + 90
  return `linear-gradient(${angle}deg, ${stops})`
}

/** Recolor: a solid fill replaces any gradient the path carried, and the fills over it. */
export function setFill(doc: EditableDoc, ids: ReadonlySet<string>, fill: string): EditableDoc {
  const next = patchSelected(doc, ids, (it) => {
    const p: PathItem = { ...it, fill }
    delete p.gradient
    delete p.overlays
    return p
  })
  return syncTextFill(next, ids, fill)
}

/**
 * The eyedropper: paint every selected path (texts included) like `source`.
 * A selected text takes the colour into its style as well, like `setFill`, so
 * the next keystroke keeps it; the rest of its paint rides on its outlines.
 */
export function applyAppearance(
  doc: EditableDoc,
  ids: ReadonlySet<string>,
  source: PathItem,
  part: AppearancePart = 'all',
): EditableDoc {
  const next = patchSelected(doc, ids, (it) => withAppearance(it, source, part))
  return next === doc ? doc : syncTextFill(next, ids, source.fill)
}

/**
 * Recolouring a whole text writes its STYLE too, or the next relayout (any
 * keystroke) would paint it back in the colour it was typed in.
 */
function syncTextFill(doc: EditableDoc, ids: ReadonlySet<string>, fill: string): EditableDoc {
  let touched = false
  const map = (list: readonly DocItem[], on: boolean): DocItem[] =>
    list.map((it) => {
      if (!isGroup(it)) return it
      const sel = on || ids.has(it.id)
      if (it.text && sel) {
        touched = true
        return { ...it, text: styleRange(it.text, 0, Number.MAX_SAFE_INTEGER, { fill }) }
      }
      const kids = map(it.children, sel)
      return { ...it, children: kids }
    })
  const items = map(doc.items, false)
  return touched ? { ...doc, items } : doc
}

export function setGradient(doc: EditableDoc, ids: ReadonlySet<string>, gradient: GradientFill | null): EditableDoc {
  return patchSelected(doc, ids, (it) => {
    const next = { ...it }
    if (gradient) next.gradient = gradient
    else delete next.gradient
    return next
  })
}

export function setStroke(doc: EditableDoc, ids: ReadonlySet<string>, stroke: Stroke | null): EditableDoc {
  return patchSelected(doc, ids, (it) => {
    const next = { ...it }
    if (stroke) next.stroke = stroke
    else delete next.stroke
    return next
  })
}

export function setFillOpacity(doc: EditableDoc, ids: ReadonlySet<string>, opacity: number): EditableDoc {
  return patchSelected(doc, ids, (it) => {
    const next = { ...it }
    if (opacity >= 1) delete next.fillOpacity
    else next.fillOpacity = Math.max(0, opacity)
    return next
  })
}

export function setFillRule(doc: EditableDoc, ids: ReadonlySet<string>, fillRule: 'nonzero' | 'evenodd'): EditableDoc {
  return patchSelected(doc, ids, (it) => ({ ...it, fillRule }))
}

/** Toggle one item's own visibility (groups included). */
export function toggleVisible(doc: EditableDoc, id: string): EditableDoc {
  const item = findItem(doc.items, id)
  if (!item) return doc
  return putItem(doc, { ...item, visible: !item.visible })
}

/** Rename an item. */
export function renameItem(doc: EditableDoc, id: string, name: string): EditableDoc {
  const item = findItem(doc.items, id)
  if (!item) return doc
  const trimmed = name.trim()
  const next = { ...item }
  if (trimmed) next.name = trimmed
  else delete next.name
  // Raw markup is written out verbatim, so its name has to live in the markup.
  if (next.kind === 'raw') next.markup = withRootAttr(next.markup, 'data-name', trimmed || null)
  return putItem(doc, next)
}

/** Expand / collapse a group row in the layers list. */
export function toggleExpanded(doc: EditableDoc, id: string): EditableDoc {
  const item = findItem(doc.items, id)
  if (!item || !isGroup(item)) return doc
  return putItem(doc, { ...item, expanded: !item.expanded })
}

/**
 * Deep-copy the given items with fresh ids, offset slightly so the copy is
 * visibly on top of its original rather than hidden exactly behind it.
 */
export function duplicateItems(items: readonly DocItem[]): DocItem[] {
  const clone = (it: DocItem): DocItem => {
    if (isGroup(it)) {
      const id = newId(it.text ? 't' : 'g')
      // A text's glyph ids are derived from its own (see layoutGroup).
      if (it.text) return { ...it, id, children: it.children.map((c, i) => ({ ...clone(c), id: `${id}~${i}` })) }
      return { ...it, id, children: it.children.map(clone) }
    }
    if (it.kind === 'path') {
      const next: PathItem = {
        ...it,
        id: newId('p'),
        subPaths: it.subPaths.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((n) => ({ ...n })) })),
      }
      // A duplicate is an independent shape, not a second view of a traced
      // region — keeping `loops` would tie it to the original's shared edges.
      delete next.loops
      return next
    }
    return { ...it, id: newId('r') }
  }
  return items.map(clone)
}

/**
 * A human label for a layer row, and for the same item anywhere else (the
 * context menu, the boolean base): an unnamed row says what it is
 * ("Rectangle 4", "Line 9", "Clip group 2") rather than only "Path 4".
 */
export function itemLabel(item: DocItem, index: number): string {
  if (item.name) return item.name
  if (isGroup(item) && item.text) return textLabel(item.text)
  if (isGroup(item)) return item.clip ? `Clip group ${index}` : `Group ${index}`
  return leafLabel(item, index)
}

/**
 * The document's colors: fills, strokes and gradient stops, the one used by the
 * most paths first. The status bar counts this same list.
 */
export function docPalette(doc: EditableDoc): { color: string; count: number }[] {
  const counts = new Map<string, number>()
  walkItems(doc.items, (it) => {
    if (it.kind !== 'path') return
    const paints = it.gradient ? it.gradient.stops.map((s) => s.color) : [it.fill]
    if (it.stroke) paints.push(it.stroke.color)
    for (const key of new Set(paints.map((c) => c.trim().toLowerCase()))) {
      if (key !== 'none') counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  })
  return [...counts.entries()].map(([color, count]) => ({ color, count })).sort((a, b) => b.count - a.count)
}
