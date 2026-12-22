import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { useStore } from '../state/store'
import { replaceLogo, settleFocus } from '../state/removeLogo'
import { announce } from '../lib/announce'
import { logError } from '../lib/report/errorLog'
import { clearFailure, raiseFailure } from '../lib/report/failureNotice'
import { provideReportContext } from '../lib/report/reportContext'
import { loadLogoFile } from '../lib/image'

/** Put a decoded logo in place of the current one. Uploads and examples both end here. */
export function adoptLogo(patch: Parameters<ReturnType<typeof useStore.getState>['setLogo']>[0]): void {
  const offerUndo = replaceLogo()
  useStore.getState().setLogo(patch)
  offerUndo()
  // A question about the last file or trace is out of date now.
  clearFailure()
  announce(`${patch.fileName ?? 'Logo'} loaded.`)
  settleFocus()
}

/**
 * Shared logo-intake logic: validate a dropped/picked File, decode it and push
 * it into the store. Used by both the sidebar UploadDropzone and the big
 * center drop zones the panels show when no logo is loaded — so the accepted
 * formats and error messages stay in one place.
 */
export function useLogoUpload() {
  const [loading, setLoading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The decode error itself, so "Could not read that file" can be reported. */
  const [failure, setFailure] = useState<unknown>(null)
  /**
   * What was rejected (type and size), for the issue report. A failed upload
   * loads nothing, so this is the only context a report has. The file name is
   * left out on purpose: it is the user's business, not a diagnosis.
   */
  const rejected = useRef<{ type: string | null; extension: string | null; bytes: number } | null>(null)

  const handleFile = useCallback(async (file: File | undefined | null) => {
    if (!file) return
    setFailure(null)
    if (!/^image\//.test(file.type) && !/\.svg$/i.test(file.name)) {
      setError('That is not an image. Choose a PNG, SVG, JPG or WebP file.')
      return
    }
    setError(null)
    clearFailure()
    setLoading(true)
    try {
      // Decode FIRST: clearing up front meant a file this browser cannot read
      // had already thrown away the working logo, its trace and its edits.
      adoptLogo(await loadLogoFile(file))
    } catch (err) {
      // A format this browser cannot decode is the likeliest cause, and which
      // format that was is exactly what the message cannot say.
      logError('upload', err)
      rejected.current = {
        type: file.type || null,
        extension: /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? null,
        bytes: file.size,
      }
      setError("Could not read that file. It may be damaged, or in a format this browser can't open.")
      setFailure(err)
      raiseFailure('the uploader', 'Could not read that file.', err)
    } finally {
      setLoading(false)
    }
  }, [])

  // A logo that arrives another way (an example, an undo) answers the message.
  const upload = useStore((s) => s.logo.originalSrc)
  useEffect(() => {
    setError(null)
    setFailure(null)
  }, [upload])

  // Published only while a failure is on screen, so a report never describes
  // an earlier rejected upload.
  useEffect(() => {
    if (!failure) return
    return provideReportContext('upload', () => rejected.current)
  }, [failure])

  /** Spread on the element that takes the drop; `dragging` is true while a file is over it. */
  const dropProps = {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      setDragging(true)
    },
    onDragLeave: (e: DragEvent) => {
      // Also fires when the pointer crosses onto a child.
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      setDragging(false)
      void handleFile(e.dataTransfer.files?.[0])
    },
  }

  return { handleFile, loading, error, failure, dragging, dropProps }
}
