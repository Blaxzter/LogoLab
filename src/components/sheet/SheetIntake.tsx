// The "drop a sheet here" state.
//
// Not `PanelEmptyState`: that one always writes the app's working logo, and a
// sheet must not clobber the logo being prepared on the other tabs. The markup
// mirrors it; only the destination differs.

import { useRef, useState } from 'react'
import { ImageDown, Loader2, LayoutGrid } from '../ui/icons'
import { useLogo } from '../../state/store'
import { useSheetStore } from '../../state/sheetStore'
import { getImageData } from '../../lib/image'
import { clearFailure } from '../../lib/report/failureNotice'
import { isImageFile, NOT_AN_IMAGE, readSheetFile, SHEET_MAX_DIM } from './sheetIo'
import { SheetExampleGrid } from './SheetExamples'

export function SheetIntake() {
  const setSource = useSheetStore((s) => s.setSource)
  const logo = useLogo()
  const [dragging, setDragging] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const load = async (file: File | undefined | null) => {
    if (!file) return
    if (!isImageFile(file)) {
      setError(NOT_AN_IMAGE)
      return
    }
    setError(null)
    clearFailure()
    setLoading(true)
    try {
      const intake = await readSheetFile(file)
      setSource(intake.source, intake.image)
    } catch {
      setError("Could not read that file. It may be damaged, or in a format this browser can't open.")
    } finally {
      setLoading(false)
    }
  }

  /** Take whatever is already loaded on the other tabs as the sheet. */
  const openCurrentLogo = async () => {
    if (!logo.src) return
    setError(null)
    clearFailure()
    setLoading(true)
    let src: string | null = null
    try {
      const image = await getImageData(logo.src, SHEET_MAX_DIM, logo.isSvg ? logo.svgText : null)
      // The sheet gets its OWN copy of the bytes. Sharing the store's blob URL
      // left the sheet showing a broken image once the logo was replaced or
      // removed on another tab, because the store revokes that URL.
      const blob =
        logo.isSvg && logo.svgText
          ? new Blob([logo.svgText], { type: 'image/svg+xml' })
          : await (await fetch(logo.src)).blob()
      src = URL.createObjectURL(blob)
      setSource(
        {
          src,
          fileName: logo.fileName,
          width: image.width,
          height: image.height,
          svgText: logo.isSvg ? logo.svgText : null,
          owned: true,
        },
        image,
      )
    } catch {
      if (src) URL.revokeObjectURL(src)
      setError('Could not read the current image.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col items-center gap-4 p-6 animate-in-fade">
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          void load(e.dataTransfer.files?.[0])
        }}
        className={`flex w-full flex-col items-center justify-center gap-4 rounded-xl border-2 border-dashed px-6 py-20 text-center transition-colors ${
          dragging
            ? 'border-accent bg-accent-soft'
            : 'border-line-strong bg-surface-2 hover:border-faint hover:bg-surface-3'
        }`}
      >
        <div
          className={`flex h-14 w-14 items-center justify-center rounded-full transition-colors ${
            dragging ? 'bg-accent-soft text-accent' : 'bg-surface-3 text-muted'
          }`}
        >
          {loading ? <Loader2 size={26} className="animate-spin text-accent" /> : <LayoutGrid size={26} />}
        </div>
        <div>
          <p className="text-base font-medium text-ink">{dragging ? 'Drop to split it' : 'Drop an icon sheet'}</p>
          <p className="mt-1 max-w-md text-balance text-sm text-muted">
            One image with a set of icons on it, like the ones image models make. Each icon is found, cropped and traced
            to its own clean SVG.
          </p>
          <p className="mt-2 text-balance text-xs text-muted">
            Drop a file or <span className="font-medium text-muted">click to browse</span>&nbsp;·{' '}
            <span className="whitespace-nowrap">PNG, SVG, JPG, WebP</span>
          </p>
        </div>
      </button>

      {error && (
        <p role="alert" className="text-center text-sm text-bad">
          {error}
        </p>
      )}

      {logo.src && (
        <button
          type="button"
          onClick={() => void openCurrentLogo()}
          className="btn btn-secondary h-9 max-w-full text-xs"
        >
          <ImageDown size={15} className="shrink-0" />
          Use the loaded image ({logo.fileName ?? 'current logo'})
        </button>
      )}

      {/* No sheet handy? Start from a bundled one — same cards as the logo panels. */}
      <div className="w-full">
        <div className="mb-3 flex items-center gap-3">
          <span className="h-px flex-1 bg-line" />
          <span className="text-xs font-medium uppercase tracking-wider text-muted">
            Or start with an example sheet
          </span>
          <span className="h-px flex-1 bg-line" />
        </div>
        <SheetExampleGrid className="sm:grid-cols-2" />
      </div>

      <div className="w-full rounded-lg border border-line bg-surface p-4 text-sm leading-relaxed text-muted">
        <h2 className="mb-1 text-sm font-semibold text-ink">How it works</h2>
        <ol className="ml-4 list-decimal space-y-1">
          <li>
            LogoLab measures the sheet's paper color and groups the artwork on it into icons. Captions and titles are
            recognized and left out.
          </li>
          <li>
            Check the split in the <strong>Sheet</strong> view: drag or resize a box, or draw one that is missing.
          </li>
          <li>
            <strong>Trace</strong> runs the vectorizer over every icon, a few at a time.
          </li>
          <li>Open any icon for the full editor, then download the set as one zip.</li>
        </ol>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*,.svg"
        className="hidden"
        onChange={(e) => {
          void load(e.target.files?.[0])
          e.target.value = ''
        }}
      />
    </div>
  )
}
