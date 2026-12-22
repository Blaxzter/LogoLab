/* Collects the area files. Each exports GROUP, SCREENS and FLOWS; adding a screen means adding an
 * entry to one of them (see ../README.md). */
import { readdirSync } from 'node:fs'

const here = new URL('./', import.meta.url)
const files = readdirSync(here).filter((f) => f.endsWith('.mjs') && f !== 'index.mjs')
const areas = await Promise.all(files.map((f) => import(new URL(f, here).href)))
areas.sort((a, b) => a.GROUP.order - b.GROUP.order)

export const GROUPS = areas.map((a) => a.GROUP)
export const SCREENS = areas.flatMap((a) => a.SCREENS.map((s) => ({ group: a.GROUP.id, ...s })))
export const FLOWS = areas.flatMap((a) => a.FLOWS ?? [])
