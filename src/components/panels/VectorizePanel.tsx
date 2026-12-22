// Vectorize tab: the empty state until a logo is loaded, then the full-height
// vectorize studio.

import { useEffect } from 'react'
import { ImageOff } from '../ui/icons'
import { useLogo, useStore } from '../../state/store'
import { PanelEmptyState } from '../intake/PanelEmptyState'
import { VectorizeStudio } from '../vectorize/VectorizeStudio'

export default function VectorizePanel() {
  const logo = useLogo()
  const studioEpoch = useStore((s) => s.studioEpoch)

  // The start screen scrolls; where it was left would cut off the studio's top bar. Not a
  // layout effect: the browser's scroll anchoring would put the old position back.
  const hasLogo = Boolean(logo.src)
  useEffect(() => {
    if (hasLogo) document.querySelector('main')?.scrollTo(0, 0)
  }, [hasLogo])

  if (!logo.src) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <PanelEmptyState
          icon={<ImageOff size={26} />}
          title="No logo to vectorize"
          subtitle="Drop in a PNG, JPG or SVG, or load an example, to trace it into clean vector paths."
        />
      </div>
    )
  }

  // Only this studio persists: it owns the working logo. The sheet's per-tile
  // studios are persisted by the sheet store instead. Keyed on the epoch so a
  // removed logo takes its settings with it, even when the next upload lands
  // before React ever renders the empty state in between.
  return <VectorizeStudio key={studioEpoch} persist />
}
