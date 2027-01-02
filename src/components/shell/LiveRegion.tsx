import { useSyncExternalStore } from 'react'
import { getAnnouncement, subscribeAnnouncements } from '../../lib/announce'

/**
 * The app's polite live region; `announce()` puts words in it. Two lines used in
 * turn, because a reader stays silent when a region is set to the text it has.
 */
export function LiveRegion() {
  const [turn, text] = useSyncExternalStore(subscribeAnnouncements, getAnnouncement).split(/\|(.*)/s)
  const odd = Number(turn) % 2 === 1
  return (
    <div role="status" aria-live="polite" className="sr-only">
      <p>{odd ? text : ''}</p>
      <p>{odd ? '' : text}</p>
    </div>
  )
}
