// How downloads are written, remembered per browser: one small record in
// localStorage, read synchronously so the first menu already shows the user's
// choice. Every studio reads the same record, so a toggle set in Vectorize is set in
// the Editor too.
//
// "Selected … only" is the exception: it lasts for the session. Remembered, it turned
// a plain Download days later into a file holding one path, with nothing on the
// button to say so.

import { useSyncExternalStore } from 'react'
import { readLocal, writeLocal } from '../persist/local.ts'

export interface ExportPrefs {
  /** SVG: one `<path>` per shape instead of one per colour (separateShapes.ts). */
  separateShapes: boolean
  /** SVG / AI / PDF / DXF: only what is selected, when something is. Session only. */
  selectionOnly: boolean
  /** Cleanup PNG: cut away the transparent margin, keeping the trim padding. */
  cropToContent: boolean
}

export const DEFAULT_EXPORT_PREFS: ExportPrefs = {
  separateShapes: true,
  selectionOnly: false,
  cropToContent: false,
}

const KEY = 'export'
let current: ExportPrefs | null = null
const listeners = new Set<() => void>()

export function getExportPrefs(): ExportPrefs {
  if (!current) current = { ...readLocal(KEY, DEFAULT_EXPORT_PREFS), selectionOnly: false }
  return current
}

export function setExportPref<K extends keyof ExportPrefs>(key: K, value: ExportPrefs[K]): void {
  const prev = getExportPrefs()
  if (prev[key] === value) return
  current = { ...prev, [key]: value }
  const { selectionOnly: _session, ...kept } = current
  writeLocal(KEY, kept)
  for (const l of listeners) l()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** The export prefs and a setter; every component using it sees the same record. */
export function useExportPrefs(): [ExportPrefs, typeof setExportPref] {
  const prefs = useSyncExternalStore(subscribe, getExportPrefs, getExportPrefs)
  return [prefs, setExportPref]
}
