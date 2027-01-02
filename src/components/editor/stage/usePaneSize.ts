// The stage pane's layout size in pixels, before any zoom transform.

import { useEffect, useRef, useState } from 'react'

export function usePaneSize() {
  const paneRef = useRef<HTMLDivElement | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = paneRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect
      if (r) setSize({ w: r.width, h: r.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return { paneRef, paneW: size.w, paneH: size.h }
}
