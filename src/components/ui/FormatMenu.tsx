// The download-format picker: a button that opens SVG / AI / DXF. Studios put
// it beside their one-click "Download SVG" as a caret, or (on a phone bar with
// no room for two) as the download button itself. Below the formats it can carry
// export TOGGLES (separate shapes, selection only, crop): they apply to the
// one-click download too, so they live where that button's caret opens. Last, one
// LINK to where else the result can go.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Tooltip } from './Tooltip'
import { placeDropdown } from './menuPlace'
import { ArrowRight, Check } from './icons'
import { VECTOR_FORMATS, type VectorFormat } from '../../lib/export/vectorFormats'

const MENU_W = 300

/** An export option shown as a checkbox under the formats. Picking it keeps the menu open. */
export interface MenuToggle {
  id: string
  label: string
  /** What it does, in a line. */
  note: string
  checked: boolean
  onChange: (checked: boolean) => void
  /** Greyed out, with the note saying why (e.g. nothing is selected). */
  disabled?: boolean
}

/** The row under everything else that leads to another page. */
export interface MenuLink {
  label: string
  note: string
  onPick: () => void
}

type Entry =
  | { kind: 'format'; id: VectorFormat }
  | { kind: 'toggle'; toggle: MenuToggle }
  | { kind: 'link'; link: MenuLink }

export function FormatMenu({
  label,
  onPick,
  disabled,
  className,
  footnote,
  toggles = [],
  formats = true,
  link,
  children,
}: {
  /** Tooltip and accessible name of the trigger. */
  label: string
  onPick?: (format: VectorFormat) => void
  disabled?: boolean
  className?: string
  /** A line under the formats — what one of them will leave out. */
  footnote?: string | null
  /** Export options under the formats. */
  toggles?: readonly MenuToggle[]
  /** List the vector formats (off for a raster download that only has options). */
  formats?: boolean
  link?: MenuLink
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<ReturnType<typeof placeDropdown> | null>(null)
  const [cursor, setCursor] = useState(0)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!open) {
      setPos(null)
      return
    }
    const b = triggerRef.current?.getBoundingClientRect()
    const menu = menuRef.current
    if (!b || !menu) return
    setPos(placeDropdown(b, MENU_W, menu.offsetHeight, window.innerWidth, window.innerHeight))
    setCursor(0)
  }, [open])

  // Once placed: the menu is measured hidden first, and a hidden element takes no focus.
  useLayoutEffect(() => {
    if (open && pos) menuRef.current?.focus()
  }, [open, pos])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (!menuRef.current?.contains(t) && !triggerRef.current?.contains(t)) setOpen(false)
    }
    const close = () => setOpen(false)
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  const pick = (format: VectorFormat) => {
    setOpen(false)
    triggerRef.current?.focus()
    onPick?.(format)
  }

  const follow = (l: MenuLink) => {
    setOpen(false)
    l.onPick()
  }

  const entries: Entry[] = [
    ...(formats ? VECTOR_FORMATS.map((f): Entry => ({ kind: 'format', id: f.id })) : []),
    ...toggles.map((t): Entry => ({ kind: 'toggle', toggle: t })),
    ...(link ? [{ kind: 'link', link } as const] : []),
  ]
  const entryId = (e: Entry) =>
    e.kind === 'format' ? `format-${e.id}` : e.kind === 'toggle' ? `export-opt-${e.toggle.id}` : 'export-link'
  const activate = (e: Entry) => {
    if (e.kind === 'format') pick(e.id)
    else if (e.kind === 'link') follow(e.link)
    else if (!e.toggle.disabled) e.toggle.onChange(!e.toggle.checked)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const n = entries.length
    if (n === 0) return
    if (e.key === 'ArrowDown') setCursor((c) => (c + 1) % n)
    else if (e.key === 'ArrowUp') setCursor((c) => (c - 1 + n) % n)
    else if (e.key === 'Home') setCursor(0)
    else if (e.key === 'End') setCursor(n - 1)
    else if (e.key === 'Enter' || e.key === ' ') {
      const at = entries[Math.min(cursor, n - 1)]
      if (at) activate(at)
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      setOpen(false)
      if (e.key === 'Escape') triggerRef.current?.focus()
      if (e.key === 'Tab') return
    } else return
    e.preventDefault()
    // The studio behind has window-level keys of its own (Escape, Delete).
    e.stopPropagation()
  }

  return (
    <>
      {/* An empty label while open, so the bubble can't sit over the menu it opened. */}
      <Tooltip label={open ? '' : label} side="bottom">
        <button
          ref={triggerRef}
          type="button"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen((o) => !o)}
          className={className}
        >
          {children}
        </button>
      </Tooltip>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            tabIndex={-1}
            aria-label={formats ? 'Download format' : 'Download options'}
            aria-activedescendant={entries[cursor] ? entryId(entries[cursor]) : undefined}
            onKeyDown={onKeyDown}
            className="fixed z-[55] overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-lg outline-none"
            style={{
              left: pos?.left ?? 0,
              top: pos?.top ?? 0,
              maxHeight: pos?.maxHeight,
              width: MENU_W,
              visibility: pos ? 'visible' : 'hidden',
            }}
          >
            {(formats ? VECTOR_FORMATS : []).map((f, i) => (
              <button
                key={f.id}
                id={`format-${f.id}`}
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => pick(f.id)}
                onPointerEnter={() => setCursor(i)}
                className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-ink transition-colors ${
                  i === cursor ? 'bg-surface-3' : ''
                }`}
              >
                <span className="min-w-0 flex-1">
                  <EntryText label={f.label} note={f.note} />
                </span>
                <span className="mt-0.5 shrink-0 self-start rounded border border-line px-1 font-mono text-[0.7rem] text-muted">
                  .{f.ext}
                </span>
              </button>
            ))}
            {toggles.length > 0 && (
              <div className={formats ? 'mt-1 border-t border-line pt-1' : ''}>
                {toggles.map((t, k) => {
                  const i = (formats ? VECTOR_FORMATS.length : 0) + k
                  return (
                    <button
                      key={t.id}
                      id={`export-opt-${t.id}`}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={t.checked}
                      aria-disabled={t.disabled || undefined}
                      tabIndex={-1}
                      onClick={() => !t.disabled && t.onChange(!t.checked)}
                      onPointerEnter={() => setCursor(i)}
                      className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                        i === cursor ? 'bg-surface-3' : ''
                      } ${t.disabled ? 'cursor-not-allowed text-muted opacity-70' : 'text-ink'}`}
                    >
                      <span
                        aria-hidden
                        className={`mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                          t.checked && !t.disabled ? 'border-accent bg-accent text-accent-fg' : 'border-control'
                        }`}
                      >
                        {t.checked && !t.disabled && <Check size={10} strokeWidth={3} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <EntryText label={t.label} note={t.note} />
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
            {footnote && (
              <p className="mt-1 border-t border-line px-2 pt-1.5 pb-1 text-xs leading-snug text-muted">{footnote}</p>
            )}
            {link && (
              <div className="mt-1 border-t border-line pt-1">
                <button
                  id="export-link"
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => follow(link)}
                  onPointerEnter={() => setCursor(entries.length - 1)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-ink transition-colors ${
                    cursor === entries.length - 1 ? 'bg-surface-3' : ''
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    <EntryText label={link.label} note={link.note} />
                  </span>
                  <ArrowRight size={14} className="shrink-0 text-muted" />
                </button>
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  )
}

function EntryText({ label, note }: { label: string; note: string }) {
  return (
    <>
      <span className="block text-[0.8125rem] font-medium">{label}</span>
      <span className="block text-xs leading-snug text-muted">{note}</span>
    </>
  )
}
