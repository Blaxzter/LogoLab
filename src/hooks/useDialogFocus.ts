// Keyboard focus for everything that opens over the page: into the panel on
// open, held inside while a modal is open, back to where it was on close.

import { useEffect, type RefObject } from 'react'

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]'

/** Open modals, the topmost last: only that one holds Tab. */
const modals: HTMLElement[] = []

const tabStops = (panel: HTMLElement): HTMLElement[] =>
  [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.tabIndex >= 0 && el.getClientRects().length > 0 && !el.closest('[inert]'),
  )

/**
 * Whether a menu or a modal dialog is open over the page. A studio's window-level
 * shortcuts check it, or Delete pressed in a dialog deletes the shape behind it.
 */
export const overlayOpen = (): boolean =>
  document.querySelector('[role="menu"], [role="dialog"][aria-modal="true"]:not([inert])') !== null

/**
 * @param panel the dialog element; give it `tabIndex={-1}` and `outline-none`. A
 *   `data-autofocus` control inside takes the focus instead of the panel.
 * @param open false while a dialog that stays mounted is closed.
 * @param modal hold Tab inside. Off for popovers, which close on a click elsewhere.
 */
export function useDialogFocus(panel: RefObject<HTMLElement | null>, open = true, { modal = true } = {}): void {
  useEffect(() => {
    const el = panel.current
    if (!open || !el) return
    const before = document.activeElement as HTMLElement | null
    if (!el.contains(before)) (el.querySelector<HTMLElement>('[data-autofocus]') ?? el).focus({ preventScroll: true })

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || modals.at(-1) !== el) return
      const stops = tabStops(el)
      const at = document.activeElement
      const first = stops[0]
      const last = stops.at(-1)
      if (!first || !last) {
        e.preventDefault()
        el.focus()
      } else if (!el.contains(at) || (e.shiftKey ? at === first || at === el : at === last)) {
        // Past either end, or the focused control has gone: wrap into the panel.
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
    }
    if (modal) {
      modals.push(el)
      document.addEventListener('keydown', onKey)
    }
    return () => {
      if (modal) {
        document.removeEventListener('keydown', onKey)
        modals.splice(modals.lastIndexOf(el), 1)
      }
      // Only when the focus was in here (or went down with it): a popover closed
      // by a click on a text field must not take the focus back from it.
      const now = document.activeElement
      if (before?.isConnected && (!now || now === document.body || el.contains(now)))
        before.focus({ preventScroll: true })
    }
  }, [panel, open, modal])
}
