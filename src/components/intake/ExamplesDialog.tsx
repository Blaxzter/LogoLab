import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, Shapes, X } from '../ui/icons'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { adoptLogo } from '../../hooks/useLogoUpload'
import { loadLogoFile, prefersDarkChecker } from '../../lib/image'
import { Tooltip } from '../ui/Tooltip'
import type { VectorizeOptions } from '../../types'

interface Example {
  /** File under public/examples/. */
  file: string
  name: string
  /** One-liner: which part of LogoLab this one is good for showing off. */
  blurb: string
  /** Trace settings this example is meant to be seen with (the store's `traceHints`). */
  trace?: Partial<VectorizeOptions>
}

const EXAMPLES: Example[] = [
  { file: 'aurora.svg', name: 'Aurora', blurb: 'Gradient app icon. Preview it and export an icon set.' },
  { file: 'nebula.png', name: 'Nebula', blurb: 'PNG on a gradient background, a good test for the AI cutout.' },
  { file: 'orbit.svg', name: 'Orbit', blurb: 'Solid background. Try Cleanup’s By-color mode, holes and all.' },
  { file: 'petals.png', name: 'Petals', blurb: 'PNG on a solid background. Try Auto-remove, then Vectorize.' },
  { file: 'outline.svg', name: 'Outline', blurb: 'White line art. See how the Background card fixes it.' },
  {
    file: 'sketch.png',
    name: 'Sketch',
    blurb: 'Line art in one ink. Vectorize traces it as strokes with a width.',
    trace: { centerline: true },
  },
  {
    file: 'doodle.png',
    name: 'Doodle',
    blurb: 'Colored line art, traced as strokes with every line in its own ink.',
    trace: { centerline: true },
  },
  { file: 'summit.svg', name: 'Summit', blurb: 'One-color mark. Try Recolor & Invert.' },
  { file: 'bloom.svg', name: 'Bloom', blurb: 'Shapes in several colors. Good for Vectorize.' },
]

/** The badge on a card: the file's extension, as people say it. */
const fileFormat = (file: string) => {
  const ext = file.slice(file.lastIndexOf('.') + 1).toUpperCase()
  return ext === 'JPEG' ? 'JPG' : ext
}

const exampleUrl = (file: string) => `${import.meta.env.BASE_URL}examples/${file}`

/** Sidebar entry point: a button that opens a gallery of ready-made logos. */
export function TryExampleButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn btn-secondary w-full">
        <Shapes size={15} />
        Try an example logo
      </button>
      {open && <ExamplesDialog onClose={() => setOpen(false)} />}
    </>
  )
}

/**
 * How a swatch frames its image: `contain` shows the whole mark (a logo);
 * `cover` fills the square (a wide sheet would otherwise be a thin strip).
 */
export type ThumbFit = 'contain' | 'cover'

/**
 * An example's preview swatch. Picks its own checker per image: a light mark
 * gets the dark checker so it stays visible.
 */
function ExampleThumb({ url, busy, fit = 'contain' }: { url: string; busy: boolean; fit?: ThumbFit }) {
  const [dark, setDark] = useState(false)

  useEffect(() => {
    let alive = true
    const img = new Image()
    img.onload = () => {
      if (alive) setDark(prefersDarkChecker(img))
    }
    img.src = url
    return () => {
      alive = false
    }
  }, [url])

  return (
    <div
      className={`${dark ? 'checkerboard-dark' : 'checkerboard'} relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line`}
    >
      <img src={url} alt="" className={`h-full w-full ${fit === 'cover' ? 'object-cover' : 'object-contain p-1.5'}`} />
      {busy && (
        <div className="absolute inset-0 flex items-center justify-center bg-surface/70">
          <Loader2 size={18} className="animate-spin text-accent" />
        </div>
      )}
    </div>
  )
}

/** One gallery card: swatch, name, format badge, blurb. Also used by the icon sheet's gallery. */
export function ExampleCard({
  url,
  file,
  name,
  blurb,
  busy,
  disabled,
  onClick,
  fit,
}: {
  url: string
  /** File name; only its extension is shown. */
  file: string
  name: string
  blurb: string
  busy: boolean
  disabled: boolean
  onClick: () => void
  fit?: ThumbFit
}) {
  return (
    <button
      type="button"
      // Not `disabled`, which would drop the focus while the picked one loads.
      aria-disabled={disabled}
      onClick={() => !disabled && onClick()}
      className="scene-card group flex items-center gap-3 p-3 text-left aria-disabled:cursor-default aria-disabled:opacity-60"
    >
      <ExampleThumb url={url} busy={busy} fit={fit} />
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <p className="text-sm font-semibold text-ink">{name}</p>
          <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[0.6rem] font-medium uppercase tracking-wide text-muted">
            {fileFormat(file)}
          </span>
        </div>
        <p className="text-xs leading-snug text-muted">{blurb}</p>
      </div>
    </button>
  )
}

/**
 * Gallery of the bundled example logos; clicking a card loads it into the store.
 * Used in {@link ExamplesDialog} and inline in the panels' empty state.
 */
export function ExampleGrid({
  onPicked,
  className,
}: {
  onPicked?: () => void
  /** Grid column classes; defaults to a two-column layout. */
  className?: string
}) {
  const [loadingFile, setLoadingFile] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const pick = useCallback(
    async (ex: Example) => {
      if (loadingFile) return
      setError(null)
      setLoadingFile(ex.file)
      try {
        const res = await fetch(exampleUrl(ex.file))
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const blob = await res.blob()
        const file = new File([blob], ex.file, { type: blob.type || 'image/svg+xml' })
        // Decode before clearing, so a failure leaves the current logo alone.
        const patch = await loadLogoFile(file)
        adoptLogo({ ...patch, traceHints: ex.trace })
        onPicked?.()
      } catch {
        setError('Could not load that example. Check your connection and try again.')
        setLoadingFile(null)
      }
    },
    [loadingFile, onPicked],
  )

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      <div className={`grid gap-3 ${className ?? 'sm:grid-cols-2'}`}>
        {EXAMPLES.map((ex) => (
          <ExampleCard
            key={ex.file}
            url={exampleUrl(ex.file)}
            file={ex.file}
            name={ex.name}
            blurb={ex.blurb}
            busy={loadingFile === ex.file}
            disabled={!!loadingFile}
            onClick={() => void pick(ex)}
          />
        ))}
      </div>
    </div>
  )
}

function ExamplesDialog({ onClose }: { onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null)
  useDialogFocus(panelRef)

  // Capture phase + stopPropagation so Escape closes only this dialog, not an
  // open <Sheet> underneath it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        onClick={onClose}
        className="absolute inset-0 bg-ink/40 backdrop-blur-sm dark:bg-black/55"
      />

      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Example logos"
        className="panel animate-in-fade relative z-10 flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden outline-none"
      >
        <div className="flex items-start justify-between border-b border-line p-5">
          <div>
            <h2 className="text-base font-semibold text-ink">Example logos</h2>
            <p className="mt-1 text-sm text-muted">
              No logo handy? Load one of ours to try cleaning it up, vectorizing it and exporting an icon set.
            </p>
          </div>
          <Tooltip label="Close">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="btn btn-ghost -mr-1.5 -mt-1.5 h-8 w-8 shrink-0 px-0"
            >
              <X size={16} />
            </button>
          </Tooltip>
        </div>

        <div className="overflow-y-auto p-5">
          <ExampleGrid className="sm:grid-cols-2 lg:grid-cols-3" onPicked={onClose} />
        </div>
      </div>
    </div>,
    document.body,
  )
}
