// The editor's front door.
//
// Routes in order of prominence: the drop zone, then paste / file for things
// you already have, then a blank artboard and the example drawings.

import { useRef, useState } from 'react'
import { ClipboardPaste, Code, ImageDown, Loader2, PenTool, X } from '../ui/icons'
import type { EditableDoc } from '../../lib/path/types'
import { parseSvg } from '../../lib/path/model'
import { useLogo } from '../../state/store'
import { ActionButton } from '../ui/ActionButton'
import { BlankArtboard } from './BlankArtboard'
import { EditorExampleGrid } from './EditorExamples'
import { adoptIds, blankDoc } from './editorDoc'

export interface EditorIntakeProps {
  onOpen: (doc: EditableDoc, name: string) => void
}

export function EditorIntake({ onOpen }: EditorIntakeProps) {
  const logo = useLogo()
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [pasting, setPasting] = useState(false)
  const [markup, setMarkup] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [markupError, setMarkupError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)

  /** Parse markup into a document, preserving the author's group structure; false when it isn't SVG. */
  const open = (svg: string, name: string): boolean => {
    const doc = parseSvg(svg, { preserveGroups: true })
    if (!doc) return false
    adoptIds(doc)
    onOpen(doc, name)
    return true
  }

  const openFile = async (file: File) => {
    setError(null)
    if (!/svg/i.test(file.type) && !/\.svg$/i.test(file.name)) {
      setError('The editor only opens SVG. Use Vectorize to turn a bitmap into one first.')
      return
    }
    setBusy(true)
    try {
      const text = await file.text()
      if (!open(text, file.name.replace(/\.svg$/i, ''))) {
        setError('That file isn’t valid SVG. Export it again, or paste its markup instead.')
      }
    } catch {
      setError('That file could not be read.')
    } finally {
      setBusy(false)
    }
  }

  const logoIsSvg = Boolean(logo.svgText && logo.isSvg)

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        const file = e.dataTransfer.files?.[0]
        if (file) void openFile(file)
      }}
      className="w-full flex-1"
    >
      <div className="canvas-ui mx-auto flex w-full max-w-4xl flex-col items-center gap-4 p-6 animate-in-fade">
        <header className="text-center">
          <h2 className="text-lg font-bold tracking-tight text-ink">SVG editor</h2>
          <p className="mt-1 text-sm text-muted">
            Draw, fix and rearrange vector artwork: nodes, shapes, layers and color. Everything stays in your browser.
          </p>
        </header>

        {/* The primary route, and the target for a drop anywhere on this page. */}
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className={`flex w-full flex-col items-center justify-center gap-4 rounded-xl border-2 border-dashed px-6 py-16 text-center transition-colors ${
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
            {busy ? <Loader2 size={26} className="animate-spin text-accent" /> : <PenTool size={26} />}
          </div>
          <div>
            <p className="text-base font-medium text-ink">{dragging ? 'Drop to open it' : 'Drop an SVG to edit'}</p>
            <p className="mt-1 max-w-md text-sm text-muted">
              Its groups, shapes and strokes become objects you can edit. Gradients and anything else are kept as they
              were.
            </p>
            <p className="mt-2 text-xs text-muted">
              Drop a file or <span className="font-medium text-muted">click to browse</span> · SVG only
            </p>
          </div>
        </button>

        {error && (
          <p role="alert" className="text-center text-sm text-bad">
            {error}
          </p>
        )}

        {/* The two routes that start from something you already have. */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <ActionButton
            label="Open the current logo"
            note="Brings the logo this app is working on into the editor."
            reason={
              logoIsSvg
                ? null
                : logo.src
                  ? 'The loaded logo is a bitmap. Trace it on the Vectorize tab first to get an SVG this editor can open.'
                  : 'No logo is loaded. Drop one on the Preview tab, or open an SVG file here.'
            }
            onClick={() => {
              if (logo.svgText && !open(logo.svgText, logo.fileName?.replace(/\.[^.]+$/, '') ?? 'logo')) {
                setError('The current logo could not be read as SVG.')
              }
            }}
            className="btn btn-secondary h-9 max-w-full text-xs"
          >
            <ImageDown size={15} className="shrink-0" />
            {/* A file name can be arbitrarily long; the button is not. */}
            <span className="truncate">
              {logoIsSvg && logo.fileName ? `Open ${logo.fileName}` : 'Open the current logo'}
            </span>
          </ActionButton>
          <ActionButton
            label={pasting ? 'Close the paste box' : 'Paste markup'}
            note={
              pasting
                ? 'Hides the box again.'
                : 'Opens a box to paste raw <svg> text from a design tool, a codebase or anywhere else.'
            }
            pressed={pasting}
            onClick={() => {
              setPasting((v) => !v)
              setMarkupError(null)
            }}
            className={`btn btn-secondary h-9 text-xs ${pasting ? 'is-active' : ''}`}
          >
            {pasting ? <X size={15} /> : <ClipboardPaste size={15} />}
            Paste markup
          </ActionButton>
        </div>

        {pasting && (
          <div className="w-full rounded-xl border border-line bg-surface p-3">
            <textarea
              value={markup}
              onChange={(e) => {
                setMarkup(e.target.value)
                setMarkupError(null)
              }}
              aria-label="SVG markup"
              aria-invalid={markupError !== null}
              placeholder="<svg viewBox=…"
              rows={5}
              spellCheck={false}
              autoFocus
              className="input mb-2 h-auto w-full resize-y py-1.5 font-mono text-[0.7rem]"
            />
            {markupError && (
              <p role="alert" className="mb-2 text-xs text-bad">
                {markupError}
              </p>
            )}
            <ActionButton
              label="Open markup"
              note="Parses the text above into an editable drawing."
              reason={markup.trim() ? null : 'The box above is empty. Paste some <svg> markup into it first.'}
              onClick={() => {
                if (open(markup, 'pasted')) return
                setMarkupError(
                  /<svg[\s>]/i.test(markup)
                    ? 'This SVG markup is incomplete. Check that the whole file was copied, up to </svg>.'
                    : 'This isn’t SVG markup. It should start with <svg.',
                )
              }}
              className="btn btn-primary h-9 w-full text-sm"
            >
              <Code size={15} />
              Open markup
            </ActionButton>
          </div>
        )}

        {/* Nothing to open: start from an empty artboard… */}
        <Divider>Or start from a blank artboard</Divider>
        <div className="w-full">
          <BlankArtboard onCreate={(w, h, grow) => onOpen(blankDoc(w, h, grow), 'drawing')} />
        </div>

        {/* …or from a drawing that already has something to pull on. */}
        <Divider>Or open an example</Divider>
        <div className="w-full">
          <EditorExampleGrid onOpen={onOpen} className="sm:grid-cols-2 lg:grid-cols-3" />
        </div>

        <input
          ref={fileRef}
          type="file"
          accept=".svg,image/svg+xml"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void openFile(f)
            e.target.value = ''
          }}
        />
      </div>
    </div>
  )
}

/** A titled rule between two ways in — the same one the other intakes use. */
function Divider({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-2 flex w-full items-center gap-3">
      <span className="h-px flex-1 bg-line" />
      <span className="text-xs font-medium uppercase tracking-wider text-muted">{children}</span>
      <span className="h-px flex-1 bg-line" />
    </div>
  )
}
