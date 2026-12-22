// The Editor tab: intake until a document is open, then the full-height studio.
//
// The tab shows the app's working logo — whatever Cleanup, Vectorize or an
// upload last put there — whenever that is an SVG. It can also open things that
// are not the logo yet (a dropped SVG, pasted markup, a blank artboard, an
// example); those become the logo once edited. The open document persists across
// reloads in its own IndexedDB slot.
//
// Edits flow into the working logo automatically (debounced). Only changes do,
// never opening: see the `doc !== opened` guard in `onChange`. Empty artboards
// and markup identical to the current logo are skipped as well.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { EditableDoc } from '../../lib/path/types'
import { docStats, parseSvg, serializeDoc } from '../../lib/path/model'
import { keepAcrossClear, useStore } from '../../state/store'
import { debounce } from '../../lib/persist/local'
import { claim, saveSlot, SLOTS, type StoredEditor } from '../../lib/persist/session'
import { EditorIntake } from '../editor/EditorIntake'
import { SvgEditorStudio } from '../editor/SvgEditorStudio'
import { adoptIds, repairIds } from '../editor/editorDoc'

/** The document the studio opens with. Edits flow out through `onChange`; keep
 *  this object stable while open, because the studio re-seeds its history (and
 *  drops undo) whenever `initialDoc` changes identity. */
type OpenDoc = { doc: EditableDoc; name: string }

/**
 * What the tab is showing, and the working logo (`assetKey`) it last saw. When
 * the logo's key has moved on since, another tab changed it and the editor
 * follows; while it hasn't, the editor keeps what it has open — including a
 * dropped file that isn't the logo, or the intake after Close.
 */
type EditorSession = { open: OpenDoc | null; seenKey: string; seenEpoch: number }

/** Debounce for pushing edits into the logo, so a node drag is one apply rather
 *  than one per pointer move (each apply reserializes every path). */
const APPLY_MS = 500

/**
 * The tab's state, kept at module scope as well as in React state.
 *
 * This panel is a lazy route, so every tab switch unmounts it, and the stored
 * session can't stand in: the boot payload is claim-once and the first mount
 * already took it. Without this slot, leaving the tab and coming back would drop
 * the drawing and show the intake screen.
 */
let session: EditorSession | null = null

const storeSession = (s: EditorSession, ms: number) =>
  saveSlot(
    SLOTS.editor,
    s.open ? ({ ...s.open, seenKey: s.seenKey } satisfies Omit<StoredEditor, 'v'>) : null,
    s.open ? ms : 0,
  )

/** An edit is waiting out `APPLY_MS` and has not reached the logo yet. */
let unwritten = false

/** The undo of a Clear put `session` back: the panel has to open it again, and finish a write the Clear cut off. */
let revived: { unwritten: boolean } | null = null

// The logo alone would bring a drawing back as outlines: its live text and the
// names of its layers are only in the session.
keepAcrossClear(() => {
  const kept = session
  const pending = unwritten
  return () => {
    if (!kept) return
    // The store restores the logo right after this, and counts that as one more epoch.
    session = { ...kept, seenEpoch: useStore.getState().studioEpoch + 1 }
    revived = { unwritten: pending }
    storeSession(session, 0)
  }
})

/**
 * Opened documents whose edits this tab has already written into the logo.
 * Coming back to such a document (undo to the start) is then a change the logo
 * must follow; coming back to one never written (Esc on a first drag) is not.
 */
const wroteFor = new WeakSet<EditableDoc>()

/**
 * Bring a session up to the current working logo: if another tab changed it, or
 * Clear ran (the epoch — clearing an empty logo leaves the key as it was), open that.
 */
function follow(prev: EditorSession | null): EditorSession {
  const { logo, assetKey, studioEpoch } = useStore.getState()
  if (prev && prev.seenKey === assetKey && prev.seenEpoch === studioEpoch) return prev
  const name = logo.fileName?.replace(/\.[^.]+$/, '') ?? 'logo'
  const doc = logo.isSvg && logo.svgText ? parseSvg(logo.svgText, { preserveGroups: true }) : null
  if (doc) adoptIds(doc)
  // A bitmap logo (or none) leaves nothing to edit: back to the intake, which says why.
  return { open: doc ? { doc, name } : null, seenKey: assetKey, seenEpoch: studioEpoch }
}

function initialSession(): EditorSession {
  if (session) return follow(session)
  const stored = claim('editor')
  const { assetKey } = useStore.getState()
  // A record from before the tabs shared the logo has no key: take it as current.
  if (stored) {
    // The id counter starts from zero on every page load; without this the
    // first shape drawn after a reload reused an id the restored drawing
    // already had (two layers sharing one id, edits landing on the wrong one).
    adoptIds(stored.doc)
    repairIds(stored.doc)
    return follow({
      open: { doc: stored.doc, name: stored.name },
      seenKey: stored.seenKey ?? assetKey,
      // The epoch counts Clears in this page load only; a Clear before the
      // reload already dropped the stored drawing.
      seenEpoch: useStore.getState().studioEpoch,
    })
  }
  return follow(null)
}

export default function EditorPanel() {
  // Resolved during render so the studio mounts with the document in hand. Into
  // the module slot at once: React may throw a first render away and start over
  // with fresh refs, and the stored drawing can be claimed only once — the second
  // render then opened the logo's SVG instead, with every text as outlines.
  const initial = useRef<EditorSession | null>(null)
  if (!initial.current) initial.current = session = initialSession()

  const [state, setStateRaw] = useState<EditorSession>(initial.current)
  // Mirrored into the module slot (and storage) so the next mount finds it.
  const setState = useCallback((next: EditorSession) => {
    session = next
    setStateRaw(next)
    storeSession(next, 900)
  }, [])

  // Nothing to show: a stored drawing that the logo has moved on from goes too
  // (an open one is stored by the studio's first `onChange`).
  useEffect(() => {
    if (session && !session.open) storeSession(session, 0)
  }, [])

  const setProcessedSvg = useStore((s) => s.setProcessedSvg)
  // The document the studio was seeded with, for the debounced write to record.
  const openedRef = useRef<EditableDoc | null>(null)

  const applyToLogo = useRef(
    debounce((doc: EditableDoc) => {
      unwritten = false
      // An empty artboard is a place to draw, not a logo.
      if (docStats(doc).paths === 0) return
      const svgText = serializeDoc(doc, 2)
      // Cheap secondary check only; it can't replace the `doc !== opened` guard
      // because the same drawing serializes differently after a parse round-trip.
      if (useStore.getState().logo.svgText === svgText) return
      setProcessedSvg(svgText, doc.viewBox[2], doc.viewBox[3])
      if (openedRef.current) wroteFor.add(openedRef.current)
      // Our own write: the key moved, but the editor already shows this drawing.
      // Stored too: a slot left on the old key reads, after a reload, as "the
      // logo changed elsewhere" and reopens the drawing from its SVG — which
      // is outlines only, so live text would come back as shapes.
      if (session) {
        session = { ...session, seenKey: useStore.getState().assetKey }
        if (session.open) storeSession(session, 0)
      }
    }, APPLY_MS),
  ).current

  // Apply any pending edit on unmount rather than letting it land later.
  useEffect(() => () => applyToLogo.flush(), [applyToLogo])

  // The working logo can change while this tab is open too (Clear in the header, and its undo).
  const assetKey = useStore((s) => s.assetKey)
  const studioEpoch = useStore((s) => s.studioEpoch)
  useEffect(() => {
    const cur = session ?? initial.current!
    const next = follow(cur)
    const back = revived
    revived = null
    if (next === cur && !back) return
    // An edit still waiting belongs to the drawing that just went: writing it
    // would undo the Clear half a second later.
    unwritten = false
    applyToLogo.cancel()
    // The brought-back drawing is ahead of the logo: its seed is a change to follow.
    if (next === cur && back?.unwritten && next.open) wroteFor.add(next.open.doc)
    setState(next)
  }, [assetKey, studioEpoch, setState, applyToLogo])

  const open = state.open
  const name = open?.name ?? 'drawing'
  // The start screen scrolls; the studio must not open where it was left. Not a
  // layout effect, for the reason in VectorizePanel.
  const hasDrawing = open !== null
  useEffect(() => {
    if (hasDrawing) document.querySelector('main')?.scrollTo(0, 0)
  }, [hasDrawing])
  // The document the studio was seeded with; `onChange` fires once with this
  // exact object before any edit.
  const opened = open?.doc ?? null
  openedRef.current = opened
  const onChange = useCallback(
    (doc: EditableDoc) => {
      // Not setState: re-seeding the studio with its own output would drop undo.
      session = {
        open: { doc, name },
        seenKey: session?.seenKey ?? useStore.getState().assetKey,
        seenEpoch: session?.seenEpoch ?? useStore.getState().studioEpoch,
      }
      storeSession(session, 900)
      // Don't treat the initial seed firing as an edit: a parseSvg → serializeDoc
      // round-trip yields different markup for the same drawing, so applying it
      // would reissue the working image, bump `assetKey` and drop the trace and
      // cleanup keyed to it. Don't swap this for a text comparison against
      // `logo.svgText` either; that doesn't survive the round-trip.
      if (doc !== opened || wroteFor.has(doc)) {
        unwritten = true
        applyToLogo(doc)
      }
      // Back on the seed after edits already reached the logo (undo to the
      // start): the logo follows, above. Back on it before any did (Esc on a
      // first drag, whose preview frames armed the write): drop the pending
      // write, or the cancelled edit lands in the logo half a second later.
      else {
        unwritten = false
        applyToLogo.cancel()
      }
    },
    [name, opened, applyToLogo],
  )

  // Closing shows the intake until the logo changes again; the logo the drawing
  // produced stays as the working image.
  const close = useCallback(() => {
    applyToLogo.flush()
    const { assetKey, studioEpoch } = useStore.getState()
    setState({ open: null, seenKey: assetKey, seenEpoch: studioEpoch })
  }, [setState, applyToLogo])

  if (!open) {
    return (
      <EditorIntake
        onOpen={(doc, openName) => {
          const { assetKey, studioEpoch } = useStore.getState()
          setState({ open: { doc, name: openName }, seenKey: assetKey, seenEpoch: studioEpoch })
        }}
      />
    )
  }

  // Rendered as the route's direct child with no wrapper: the studio sizes itself
  // against <main>, and an intervening flex box makes its height negotiable,
  // which the canvas's ResizeObserver then fights. Keyed on the document so a
  // logo changed elsewhere re-seeds the studio.
  return (
    <SvgEditorStudio
      key={keyOf(open.doc)}
      initialDoc={open.doc}
      fileName={open.name}
      onClose={close}
      onChange={onChange}
    />
  )
}

/** A stable per-document key (the studio already re-seeds on a new `initialDoc`; this resets its local UI too). */
const docKeys = new WeakMap<EditableDoc, number>()
let nextDocKey = 0
function keyOf(doc: EditableDoc): number {
  let k = docKeys.get(doc)
  if (k === undefined) docKeys.set(doc, (k = ++nextDocKey))
  return k
}
