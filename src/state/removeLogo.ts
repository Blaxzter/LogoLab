// Clearing or replacing the logo, with the way back. Both take the trace and the
// editor's drawing with them, and neither asks first, so both say how to undo.

import { notify } from '../lib/notice'
import { useStore } from './store'

const ID = 'logo'

/**
 * A logo that comes or goes swaps the control that was pressed for another view,
 * and the focus falls to the start of the page: hand it to the view's heading.
 * Late enough for a closing dialog to have returned it to its trigger first.
 */
export function settleFocus(): void {
  setTimeout(() => {
    if (document.activeElement === document.body) document.getElementById('view-title')?.focus({ preventScroll: true })
  }, 60)
}

/** The undo, pressed in a notice that closes with it. */
const undoWith = (undo: () => void) => ({
  label: 'Undo',
  run: () => {
    undo()
    settleFocus()
  },
})

/** The Clear buttons: remove the logo and offer it back. */
export function removeLogo(): void {
  if (!useStore.getState().logo.src) return
  const undo = useStore.getState().clearLogo()
  notify({ id: ID, message: 'Logo cleared.', action: undoWith(undo) })
  settleFocus()
}

/**
 * Make room for a new logo; call it right before `setLogo`, then the returned
 * function. It offers the old one back only if there was work on it: swapping one
 * untouched upload for another is not a loss.
 */
export function replaceLogo(): () => void {
  const { logo, clearLogo } = useStore.getState()
  const worked = Boolean(logo.src && logo.src !== logo.originalSrc)
  const undo = clearLogo()
  return () => {
    if (worked) notify({ id: ID, message: 'Logo replaced.', action: undoWith(undo) })
  }
}
