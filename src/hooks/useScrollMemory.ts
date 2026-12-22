import { useLayoutEffect, type RefObject } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

/** Where each history entry was scrolled to, for this page load. */
const positions = new Map<string, number>()

/**
 * Every tab and lab renders into the same scrolling element, which the router
 * knows nothing about: without this a new page opens as far down as the last one
 * was left. A new page starts at the top; Back and Forward return to their place.
 *
 * @param reset anything else that swaps the page's content (a first logo).
 */
export function useScrollMemory(ref: RefObject<HTMLElement | null>, reset: unknown): void {
  const { key, pathname } = useLocation()
  const type = useNavigationType()
  // biome-ignore lint/correctness/useExhaustiveDependencies(reset): not read, only a reason to run again
  // biome-ignore lint/correctness/useExhaustiveDependencies(pathname): a new query on the same page keeps its place
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.scrollTop = type === 'POP' ? (positions.get(key) ?? 0) : 0
    const remember = () => positions.set(key, el.scrollTop)
    el.addEventListener('scroll', remember, { passive: true })
    return () => el.removeEventListener('scroll', remember)
  }, [ref, pathname, reset])
}
