// What the mockups make up when the user has not said: a name, a web address, a tint.

import { hexToRgb } from '../../lib/colorUtils.ts'
import { nameSlug } from '../../lib/export/iconSpec.ts'

const FALLBACK_NAME = 'Acme'

/** The brand as the mockups show it: `slug` is its host and handle. */
export function mockBrand(brandName: string): { name: string; slug: string } {
  const name = brandName.trim() || FALLBACK_NAME
  return { name, slug: nameSlug(name, '') || nameSlug(FALLBACK_NAME) }
}

/**
 * The color a mockup's own artwork (a profile banner, store screenshots) is
 * tinted with, as an rgba() by alpha: the card's, or indigo where that would
 * leave the artwork blank (a transparent or near-white card).
 */
export function mockTint(cardColor: string): (alpha: number) => string {
  const card = hexToRgb(cardColor)
  const { r, g, b } = card && Math.min(card.r, card.g, card.b) < 225 ? card : { r: 91, g: 91, b: 214 }
  return (alpha) => `rgba(${r},${g},${b},${alpha})`
}
