// Header chip showing when the session was last saved, with a popover holding
// "Start fresh". It must be able to say "Not saved": when the browser refuses
// storage (private mode, blocked origin, full quota), claiming "Saved" would be
// worse than showing nothing.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Check, Loader2, RotateCcw } from '../ui/icons'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { announce } from '../../lib/announce'
import { getSaveStatus, subscribeSaveStatus } from '../../lib/persist/session'
import { Tooltip } from '../ui/Tooltip'
import { useStartFresh } from './useStartFresh'

const POPOVER_W = 268

/** How often the relative time re-renders. A minute's granularity needs no more. */
const TICK_MS = 30_000

function useSaveStatus() {
  return useSyncExternalStore(subscribeSaveStatus, getSaveStatus)
}

/** "just now" / "3 min ago" / "14:07". */
function ago(at: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 45) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

/** The same status and action as a row, for the mobile menu (the chip is hidden below md). */
export function SavedStatusRow({ className = '' }: { className?: string }) {
  const status = useSaveStatus()
  const fresh = useStartFresh()
  const [now, setNow] = useState(() => Date.now())

  // The mobile menu translates this row off-screen rather than unmounting it, so
  // it lives for the whole session: a `now` frozen at mount read every later save
  // as "just now" forever. Re-read it whenever the status changes, and tick like
  // the chip so the label ages while it is on screen.
  useEffect(() => {
    setNow(Date.now())
    if (status.savedAt === null) return
    const id = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(id)
  }, [status.savedAt])

  if (status.savedAt === null && !status.failed && !status.pending) return null

  return (
    <button {...fresh.buttonProps} className={`${className} ${fresh.armed ? 'text-bad' : 'text-ink-2'}`}>
      <span className="grid h-5 w-5 place-items-center">
        <RotateCcw size={16} />
      </span>
      {fresh.label}
      <span className={`ml-auto text-xs ${fresh.armed ? '' : status.failed ? 'text-warn' : 'font-normal text-muted'}`}>
        {fresh.armed
          ? 'Tap again'
          : status.failed
            ? 'Not saved'
            : status.pending
              ? 'Saving…'
              : `Saved ${ago(status.savedAt!, now)}`}
      </span>
    </button>
  )
}

/** The popover's "Start fresh". Its own component, so closing the popover takes the question back. */
function StartFreshButton() {
  const fresh = useStartFresh()
  return (
    <button
      {...fresh.buttonProps}
      className={`btn btn-secondary mt-3 h-9 w-full gap-2 text-sm ${fresh.armed ? 'border-bad text-bad' : ''}`}
    >
      <RotateCcw size={15} />
      {fresh.label}
    </button>
  )
}

/** Told once per failure: the header, and the chip with it, remounts between the app and the labs. */
let toldNotSaved = false

export function SavedChip({ className = '' }: { className?: string }) {
  const status = useSaveStatus()
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  // Not before `pos`: until then there is no card to focus.
  useDialogFocus(popRef, open && pos !== null, { modal: false })

  useEffect(() => {
    if (status.failed && !toldNotSaved) announce("Not saved. This browser isn't letting LogoLab store anything.")
    toldNotSaved = status.failed
  }, [status.failed])

  // Tick only while there is a timestamp to age.
  useEffect(() => {
    if (status.savedAt === null) return
    const id = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(id)
  }, [status.savedAt])

  useLayoutEffect(() => {
    if (!open) return
    const b = btnRef.current?.getBoundingClientRect()
    if (!b) return
    const left = Math.max(8, Math.min(b.right - POPOVER_W, window.innerWidth - POPOVER_W - 8))
    setPos({ left, top: b.bottom + 8 })
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (popRef.current?.contains(t) || btnRef.current?.contains(t)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    const close = () => setOpen(false)
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  // Nothing saved yet: hide the chip but keep its space, so the centred tab nav
  // doesn't shift when the first save lands.
  const idle = status.savedAt === null && !status.failed && !status.pending

  const label = status.failed ? 'Not saved' : status.pending ? 'Saving…' : 'Saved'
  const when = status.failed || status.pending ? null : ago(status.savedAt!, now)

  return (
    <>
      {/* Empty label while the popover is open or the chip is idle, so no bubble shows. */}
      <Tooltip
        label={
          idle || open
            ? ''
            : status.failed
              ? "This browser isn't letting LogoLab store anything"
              : status.pending
                ? 'Writing your work to this browser…'
                : `Last saved at ${new Date(status.savedAt!).toLocaleTimeString()}`
        }
        side="bottom"
      >
        <button
          ref={btnRef}
          type="button"
          aria-expanded={open}
          aria-hidden={idle}
          tabIndex={idle ? -1 : undefined}
          onClick={() => setOpen((o) => !o)}
          className={`flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs transition-colors ${
            idle
              ? 'invisible pointer-events-none'
              : status.failed
                ? 'text-warn hover:bg-surface-3'
                : open
                  ? 'bg-surface-3 text-ink-2'
                  : 'text-muted hover:bg-surface-3 hover:text-ink-2'
          } ${className}`}
        >
          {status.failed ? (
            <AlertTriangle size={15} className="shrink-0" />
          ) : status.pending ? (
            <Loader2 size={15} className="shrink-0 animate-spin" />
          ) : (
            <Check size={15} className="shrink-0 text-accent" />
          )}
          {/* Below 2xl the icon alone: with the word, the cluster outgrows its half
              of the header and pushes the tab nav off center. "Not saved" is worth
              that. From 2xl a hidden copy of the longest text keeps the width. */}
          <span className={`grid text-left ${status.failed ? '' : 'sr-only 2xl:not-sr-only'}`}>
            <span aria-hidden className="invisible col-start-1 row-start-1 hidden whitespace-nowrap 2xl:block">
              Saved 00 min ago
            </span>
            <span className="col-start-1 row-start-1 whitespace-nowrap">
              {label}
              {when && <span className="hidden 2xl:inline"> {when}</span>}
            </span>
          </span>
        </button>
      </Tooltip>

      {open &&
        !idle &&
        pos &&
        createPortal(
          <div
            ref={popRef}
            tabIndex={-1}
            role="dialog"
            aria-label="Saved session"
            className="fixed z-[55] rounded-xl border border-line bg-surface p-4 shadow-lg outline-none"
            style={{ left: pos.left, top: pos.top, width: POPOVER_W }}
          >
            {status.failed ? (
              <>
                <div className="flex items-center gap-2 text-sm font-semibold text-warn">
                  <AlertTriangle size={15} />
                  Not being saved
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">
                  This browser isn't letting LogoLab store anything, usually because of a private window or full
                  storage. Everything still works, but a reload will lose it. Download what you want to keep.
                </p>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <Check size={15} className="text-accent" />
                  Your work is saved
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">
                  Your logo, settings, traces and edits are stored in this browser and come back when you reload.{' '}
                  {status.savedAt && <>Last saved at {new Date(status.savedAt).toLocaleTimeString()}.</>} Nothing is
                  uploaded.
                </p>
              </>
            )}
            <p className="mt-3 border-t border-line pt-3 text-xs leading-relaxed text-muted">
              Start fresh discards the logo, your work and all settings, then reloads.
            </p>
            <StartFreshButton />
          </div>,
          document.body,
        )}
    </>
  )
}
