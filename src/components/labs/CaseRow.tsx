import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Crosshair, Loader2 } from '../ui/icons'
import { usePanZoom } from '../../hooks/usePanZoom'
import { ZoomControls } from '../ui/ZoomControls'
import { Tooltip } from '../ui/Tooltip'
import { LabZoomContext } from './LabPage'
import type { Focus } from './abFocus'

/** One corpus case: a heading with badges, a horizontal strip of panels, and whatever
 *  the page hangs underneath (a gate table, a paint-model list, a diagnostic note).
 *
 *  Each row owns ITS OWN camera: the panels of one case pan and zoom in lockstep (that
 *  is the whole point of side-by-side judging), but zooming into this case leaves every
 *  other row framed as it was — a page-global camera meant inspecting one junction
 *  flung the art of every other case off-screen. The pill in the row header controls
 *  (and shows) this row's zoom; wheel / drag / pinch / double-click work per row too. */
export function CaseRow({
  title,
  note,
  badges,
  right,
  children,
  footer,
  focus,
  focused = false,
}: {
  title: string
  note?: ReactNode
  badges?: ReactNode
  right?: ReactNode
  children: ReactNode
  footer?: ReactNode
  /** The place worth looking at: the header gets a button that zooms there. */
  focus?: Focus | null
  /** Open there, and follow when this is switched on or off. */
  focused?: boolean
}) {
  const pz = usePanZoom({ maxScale: MAX_ZOOM })
  const claimed = useRef(false)
  const { frame, reset } = pz
  const [fx, fy, fs] = [focus?.x, focus?.y, focus?.size]
  const wasFocused = useRef(false)
  useEffect(() => {
    if (!focused || fx === undefined || fy === undefined || fs === undefined) {
      if (wasFocused.current) reset()
      wasFocused.current = false
      return undefined
    }
    wasFocused.current = true
    // The row's first panel registers the box a render after this one.
    let timer = 0
    const go = (left: number): void => {
      if (!frame(fx, fy, fs) && left > 0) timer = window.setTimeout(() => go(left - 1), 30)
    }
    go(20)
    return () => window.clearTimeout(timer)
  }, [focused, fx, fy, fs, frame, reset])
  return (
    <section className="border-b border-line px-4 py-4">
      <div className="mb-2.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {note && <span className="text-[0.7rem] text-muted">{note}</span>}
        {badges}
        <span className="ml-auto flex items-center gap-2">
          {right && <span className="text-[0.7rem] text-faint">{right}</span>}
          {focus && (
            <Tooltip label="Zoom to where the two traces differ most">
              <button
                type="button"
                aria-label="Zoom to change"
                onClick={() => frame(focus.x, focus.y, focus.size)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-line-strong bg-surface/90 text-ink-2 shadow-xs transition-colors hover:bg-surface-3 hover:text-ink"
              >
                <Crosshair size={15} />
              </button>
            </Tooltip>
          )}
          <ZoomControls pz={pz} />
        </span>
      </div>
      {/* items-stretch: every cell in a line takes the tallest cell's height. Inside a cell
          (see Panel) the caption then fills whatever is left above the box — so the LABELS
          line up at the top and the BOXES line up at the bottom, however many lines a note
          wraps to. Top-aligning the cells instead would push a box down under a 3-line note;
          bottom-aligning them would ragged the labels. */}
      <LabZoomContext.Provider value={{ pz, claimed }}>
        <div className="flex flex-wrap items-stretch gap-3">{children}</div>
        {footer}
      </LabZoomContext.Provider>
    </section>
  )
}

/** Deepest zoom a row allows. The art is vector and every marker is drawn at a constant
 *  screen size, so depth costs nothing; at 40× an 8° kink on a gentle curve still read as
 *  smooth. */
export const MAX_ZOOM = 400

export type BadgeTone = 'ok' | 'warn' | 'bad' | 'neutral' | 'accent'

const BADGE_TONE: Record<BadgeTone, string> = {
  ok: 'bg-good/12 text-good',
  warn: 'bg-warn/12 text-warn',
  bad: 'bg-bad/12 text-bad',
  neutral: 'bg-surface-3 text-muted',
  accent: 'bg-accent-soft text-accent',
}

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wide ${BADGE_TONE[tone]}`}>
      {children}
    </span>
  )
}

/** The row placeholder shown while its case is being traced — keeps the page's shape
 *  stable so finished rows don't jump around underneath the cursor. */
export function PendingRow({ title, note }: { title: string; note?: ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-4">
      <div className="mb-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {note && <span className="text-[0.7rem] text-muted">{note}</span>}
        <Badge tone="accent">
          <span className="flex items-center gap-1">
            <Loader2 size={9} className="animate-spin" />
            tracing
          </span>
        </Badge>
      </div>
      <div className="flex flex-wrap items-start gap-3">
        <div className="lab-box animate-pulse rounded-lg border border-line bg-surface-3" />
      </div>
    </section>
  )
}

/** A boxed note under a row. `bad` = this case cannot be scored; `warn` = a caveat;
 *  `ok` = a reassurance; `info` = a diagnostic that is explicitly NOT a gate. */
export function NoteBox({ tone, children }: { tone: 'ok' | 'warn' | 'bad' | 'info'; children: ReactNode }) {
  const cls = {
    ok: 'border-good/30 bg-good/8 text-good',
    warn: 'border-warn/30 bg-warn/8 text-warn',
    bad: 'border-bad/30 bg-bad/8 text-bad',
    info: 'border-line bg-surface-2 text-ink-2',
  }[tone]
  return (
    <div className={`lab-prose mt-2 rounded-md border px-2.5 py-1.5 text-[0.7rem] leading-relaxed ${cls}`}>
      {children}
    </div>
  )
}
