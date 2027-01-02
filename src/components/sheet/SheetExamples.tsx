// Ready-made icon sheets for the intake's empty state — the same pattern as the
// logo panels' `ExampleGrid`, but the pick lands in the sheet store, never on
// the working logo. The sheets are unedited image-model output (2048px WebP);
// each exercises a different part of the splitter.

import { useCallback, useState } from 'react'
import { useSheetStore } from '../../state/sheetStore'
import { clearFailure } from '../../lib/report/failureNotice'
import { ExampleCard } from '../intake/ExamplesDialog'
import { readSheetFile } from './sheetIo'

interface SheetExample {
  /** File under public/examples/sheets/. */
  file: string
  name: string
  /** One-liner: what this sheet shows off in the splitter. */
  blurb: string
}

export const SHEET_EXAMPLES: SheetExample[] = [
  {
    file: 'weather.webp',
    name: 'Weather',
    blurb: 'Black glyphs with a title and captions. The text rows are left out.',
  },
  {
    file: 'travel.webp',
    name: 'Travel',
    blurb: 'Sixteen flat color icons on cream paper, traced in color.',
  },
  {
    file: 'smart-home.webp',
    name: 'Smart home',
    blurb: 'White glyphs and captions on dark paper.',
  },
  {
    file: 'productivity.webp',
    name: 'Productivity',
    blurb: 'Thin line icons. Each is made of several pieces that get grouped back into one.',
  },
]

const MIME: Record<string, string> = {
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  svg: 'image/svg+xml',
}

const sheetUrl = (file: string) => `${import.meta.env.BASE_URL}examples/sheets/${file}`

/** The example-sheet cards; clicking one loads it as the sheet. */
export function SheetExampleGrid({ className }: { className?: string }) {
  const setSource = useSheetStore((s) => s.setSource)
  const [loadingFile, setLoadingFile] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const pick = useCallback(
    async (ex: SheetExample) => {
      if (loadingFile) return
      setError(null)
      clearFailure()
      setLoadingFile(ex.file)
      try {
        const res = await fetch(sheetUrl(ex.file))
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const blob = await res.blob()
        const ext = ex.file.slice(ex.file.lastIndexOf('.') + 1).toLowerCase()
        const file = new File([blob], ex.file, { type: blob.type || MIME[ext] || 'image/png' })
        const intake = await readSheetFile(file)
        // The intake unmounts on success (the studio takes over), so the busy
        // state only needs resetting on failure.
        setSource(intake.source, intake.image)
      } catch {
        setError('Could not load that sheet. Check your connection and try again.')
        setLoadingFile(null)
      }
    },
    [loadingFile, setSource],
  )

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      <div className={`grid gap-3 ${className ?? 'sm:grid-cols-2'}`}>
        {SHEET_EXAMPLES.map((ex) => (
          <ExampleCard
            key={ex.file}
            // A small copy: thin lines break up when 2048px are scaled to a card.
            url={sheetUrl(`thumbs/${ex.file}`)}
            file={ex.file}
            name={ex.name}
            blurb={ex.blurb}
            busy={loadingFile === ex.file}
            disabled={!!loadingFile}
            onClick={() => void pick(ex)}
            fit="cover"
          />
        ))}
      </div>
    </div>
  )
}
