// What a screen reader is told when something happens away from the focus: a
// trace that finished, a background that was removed. One permanent live region
// (components/shell/LiveRegion) speaks it; regions inserted together with their
// text are skipped by some readers.

let text = ''
let turn = 0
const listeners = new Set<() => void>()

/** Say `message` politely. Outcomes only: progress ticks would talk over the user. */
export function announce(message: string): void {
  text = message
  turn++
  for (const l of listeners) l()
}

/** The message with a turn count, so the same words twice are still a change. */
export const getAnnouncement = (): string => `${turn}|${text}`

export function subscribeAnnouncements(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
