// Cleanup tab: the shared drop-zone empty state until a logo is loaded, then the
// full-height cleanup studio (removal controls, painting canvas, status bar)
// takes over the whole viewport. Mirrors VectorizePanel.

import { useEffect, useRef } from 'react'
import { Eraser } from '../ui/icons'
import { useLogo } from '../../state/store'
import { PanelEmptyState } from '../intake/PanelEmptyState'
import { CleanupStudio } from '../cleanup/CleanupStudio'

export default function CleanupPanel() {
  const logo = useLogo()
  const empty = !logo.src
  const introRef = useRef<HTMLDivElement>(null)

  // The examples can be a scroll away on a phone; the studio that replaces them
  // starts at the top. Only as an image arrives, not when a tab is opened.
  const pageRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (empty) pageRef.current = introRef.current?.closest('main') ?? null
    else pageRef.current?.scrollTo(0, 0)
  }, [empty])

  if (empty) {
    return (
      <div ref={introRef} className="mx-auto max-w-5xl p-6">
        <PanelEmptyState
          icon={<Eraser size={26} />}
          title="No image to clean up"
          subtitle="Drop in a PNG or JPG logo, or load an example, to remove its background."
        />
      </div>
    )
  }

  return <CleanupStudio />
}
