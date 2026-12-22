// The one notice an action leaves behind, usually with the way back:
// "Logo cleared. Undo". Shown by the toast stack (components/shell/Toasts).
//
// One at a time: a newer action replaces it, and with it the older undo.

export interface Notice {
  /** Raising the same id again replaces the notice and restarts its time. */
  id: string
  message: string
  /** 'error': it did not work, so no check mark. */
  tone?: 'error'
  action?: { label: string; run: () => void }
  /** ms on screen. The stack holds it while the pointer or the focus is on it. */
  ms: number
}

const DEFAULT_MS = 10_000

let current: Notice | null = null
const listeners = new Set<() => void>()

const set = (next: Notice | null) => {
  if (current === next) return
  current = next
  for (const l of listeners) l()
}

export function notify(notice: Omit<Notice, 'ms'> & { ms?: number }): void {
  set({ ms: DEFAULT_MS, ...notice })
}

/** Take a notice down. With an id, only if that one is still up. */
export function dismissNotice(id?: string): void {
  if (!id || current?.id === id) set(null)
}

/** Run the notice's action, if it is still offered; true when there was one. */
export function runNoticeAction(id: string): boolean {
  if (current?.id !== id || !current.action) return false
  const { run } = current.action
  set(null)
  run()
  return true
}

export const getNotice = (): Notice | null => current

export function subscribeNotice(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
