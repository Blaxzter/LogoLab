// The vector download menu's options, shared by the Vectorize and Editor toolbars.

import type { ExportPrefs, setExportPref } from '../../lib/export/exportPrefs'
import type { MenuToggle } from './FormatMenu'

/**
 * "Separate shapes" (traces only: the Editor's paths are already what the user made
 * them) and "Selected … only". The selection toggle stays visible with nothing
 * selected, greyed, so the option can be found before it can be used.
 */
export function vectorExportToggles(
  prefs: ExportPrefs,
  set: typeof setExportPref,
  hasSelection: boolean,
  /** `selectionNoun`: what is selected, in the plural. */
  opts: { separateShapes?: boolean; selectionNoun?: string } = {},
): MenuToggle[] {
  const noun = opts.selectionNoun ?? 'paths'
  const out: MenuToggle[] = []
  if (opts.separateShapes !== false) {
    out.push({
      id: 'separate-shapes',
      label: 'Separate shapes',
      note: 'One path per shape, not per color, so an editor can pick each one alone. Shapes that touch stay together.',
      checked: prefs.separateShapes,
      onChange: (v) => set('separateShapes', v),
    })
  }
  out.push({
    id: 'selection-only',
    label: `Selected ${noun} only`,
    note: hasSelection
      ? `Download and Copy write only the selected ${noun}, in place on the same canvas.`
      : `Select some ${noun} first. Download and Copy then write only those.`,
    checked: prefs.selectionOnly,
    onChange: (v) => set('selectionOnly', v),
    disabled: !hasSelection,
  })
  return out
}

/** Whether a download made now writes only the selection (the toggle is on AND usable). */
export function exportsSelectionOnly(toggles: readonly MenuToggle[]): boolean {
  return toggles.some((t) => t.id === 'selection-only' && t.checked && !t.disabled)
}
