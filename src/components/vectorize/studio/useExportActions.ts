// A host's Apply / Download (SVG, AI, DXF) / Copy for the traced SVG, and the badges they leave behind.

import { useEffect, useState } from 'react'
import { downloadVector } from '../../../lib/export/download'
import type { VectorFormat } from '../../../lib/export/vectorFormats'
import { docWithOnly } from '../../../lib/path/docTree'
import { serializeTrace } from '../../../lib/path/model'
import type { EditableDoc } from '../../../lib/path/types'

export function useExportActions({
  svgText,
  derivedDoc,
  fileName,
  apply,
  setError,
  setFailure,
  onlyId,
  separateShapes,
}: {
  svgText: string | null
  derivedDoc: EditableDoc | null
  /** Export only this path (the menu's "Selected path only"), or everything when null. */
  onlyId: string | null
  separateShapes: boolean
  fileName: string | null
  /** Where a host's Apply sends the SVG; absent when the trace is published as it changes. */
  apply?: (svgText: string, width: number, height: number) => void
  setError: (message: string | null) => void
  setFailure: (failure: unknown) => void
}) {
  const [copied, setCopied] = useState(false)
  const [applied, setApplied] = useState(false)

  // Reset the "Applied" badge whenever the output changes.
  useEffect(() => {
    setApplied(false)
  }, [svgText])

  /** What Download and Copy write: the whole trace, or the selected path alone. */
  const exported = (): { doc: EditableDoc; svg: string } | null => {
    if (!svgText || !derivedDoc) return null
    const part = onlyId ? docWithOnly(derivedDoc, new Set([onlyId])) : null
    return part ? { doc: part, svg: serializeTrace(part, { separateShapes }) } : { doc: derivedDoc, svg: svgText }
  }

  const onDownload = (format: VectorFormat = 'svg') => {
    const out = exported()
    if (!out) return
    const base = (fileName?.replace(/\.[^.]+$/, '') || 'logo').trim() || 'logo'
    downloadVector(format, out.doc, out.svg, base)
  }

  const onApply = () => {
    if (!svgText || !derivedDoc || !apply) return
    const [, , w, h] = derivedDoc.viewBox
    apply(svgText, w, h)
    setApplied(true)
  }

  const onCopy = async () => {
    const out = exported()
    if (!out) return
    try {
      await navigator.clipboard.writeText(out.svg)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setError('The browser blocked copying to the clipboard.')
      setFailure(null)
    }
  }

  return { copied, applied, onDownload, onApply, onCopy }
}
