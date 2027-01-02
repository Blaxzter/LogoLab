// Whether Space is held down (Space-to-pan), tracked at the window.

import { useEffect, useState } from 'react'
import { overlayOpen } from '../../../hooks/useDialogFocus'

export function useSpaceHeld(): boolean {
  const [spaceHeld, setSpaceHeld] = useState(false)

  // Space-to-pan. Tracked at the window so it works wherever the pointer is,
  // and released on blur so alt-tabbing away can't leave it stuck on.
  useEffect(() => {
    // Space presses the button that has the focus, if the keyboard put it there.
    // A button merely clicked keeps the focus too, and there Space has to pan,
    // not press the tool again. (`:focus-visible` can't tell: it turns on with
    // this very key press.)
    let tabbed = false
    const pointer = () => {
      tabbed = false
    }
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Tab') tabbed = true
      if (e.code !== 'Space' || isTypingTarget(e.target) || overlayOpen()) return
      if (tabbed && isPressable(e.target)) return
      e.preventDefault()
      setSpaceHeld(true)
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceHeld(false)
    }
    const blur = () => setSpaceHeld(false)
    window.addEventListener('pointerdown', pointer, true)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('pointerdown', pointer, true)
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [])

  return spaceHeld
}

/** A control that Space presses. */
const isPressable = (t: EventTarget | null): boolean =>
  t instanceof Element &&
  t.closest('button, a[href], summary, [role="button"], [role="menuitem"], [role="option"]') !== null

/** Focus is in a text field, where Space (and every shortcut) belongs to the field. */
export function isTypingTarget(t: EventTarget | null): boolean {
  return (
    t instanceof HTMLElement &&
    (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')
  )
}
