import { createContext, Fragment, useCallback, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown } from '../../ui/icons'
import { Tooltip } from '../../ui/Tooltip'
import { Badge } from '../CaseRow'
import { LabSelect } from '../LabPage'
import { BENCH_BASE } from './benchRoute'
import { HEADLINE_TOOL, corpusInfo, corpusStatus, toolInfo } from './benchData'
import { HUB_PAGE, LOCAL_SOURCE, sourceUrl, type BenchSource } from './benchSource'

// The small pieces every /labs/bench tab shares.

/** Which source the page reads runs from, and which of its runs ship PNG renders. */
export interface BenchSourceState {
  source: BenchSource
  renders: (run: string) => boolean
}

const SourceContext = createContext<BenchSourceState>({ source: LOCAL_SOURCE, renders: () => true })
export const BenchSourceProvider = SourceContext.Provider

export function useBenchSource(): BenchSourceState {
  return useContext(SourceContext)
}

/** `(run, path) → URL` on the page's source: a tab asks by the local layout's path
 *  (`gt/<id>`, `<dir>/<tool>.png`, `manifests/<file>`) and never learns where it is. */
export function useRunUrl(): (run: string, path: string) => string {
  const { source, renders } = useContext(SourceContext)
  return useCallback((run: string, path: string) => sourceUrl(source, run, path, renders(run)), [source, renders])
}

/** Fetch a run file once per URL; `null` while loading or when it is missing. */
export function useFetched<T>(url: string | null, as: 'json' | 'text'): T | null {
  const [v, setV] = useState<T | null>(null)
  useEffect(() => {
    setV(null)
    if (!url) return
    let live = true
    fetch(url)
      .then((r) => (r.ok ? (as === 'json' ? r.json() : r.text()) : null))
      .then((x) => live && setV(x as T | null))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [url, as])
  return v
}

/** benchData's texts mark code with backticks: they also go into the dataset card's Markdown. */
export function Ticked({ text }: { text: string }) {
  return text.split(/`([^`]+)`/).map((part, i) =>
    // Split with one capture group alternates text, code, text, …
    i % 2 ? <code key={i}>{part}</code> : <Fragment key={i}>{part}</Fragment>,
  )
}

/** What a corpus's numbers can stand for, wherever one of its cases or scores is shown. */
export function CorpusBadge({ corpus }: { corpus: string }) {
  const status = corpusStatus(corpus)
  return <Badge tone={status === 'held out' ? 'ok' : 'warn'}>{status}</Badge>
}

export function ToolName({ tool }: { tool: string }) {
  const info = toolInfo(tool)
  return (
    <Tooltip
      label={
        <>
          <b>{tool}</b>: <Ticked text={info.blurb} />
        </>
      }
    >
      <span className="cursor-help whitespace-nowrap font-medium text-ink">
        {info.label}
        {tool === HEADLINE_TOOL && <span className="ml-1 text-accent">★</span>}
      </span>
    </Tooltip>
  )
}

export function Th({ children, hint, first }: { children: ReactNode; hint: string; first?: boolean }) {
  return (
    <th className={`px-2 py-1.5 text-right font-medium ${first ? 'border-l border-line' : ''}`}>
      <Tooltip label={hint} side="bottom">
        <span className="cursor-help whitespace-nowrap">{children}</span>
      </Tooltip>
    </th>
  )
}

export function SectionTitle({ title, note, right }: { title: string; note?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 flex flex-wrap items-end gap-x-4 gap-y-1">
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {note && <p className="max-w-[100ch] text-[0.7rem] leading-relaxed text-muted">{note}</p>}
      </div>
      {right && <div className="text-xs">{right}</div>}
    </div>
  )
}

/** A section that starts closed: the detail is there for whoever wants it, and out of the way
 *  of whoever doesn't. Most of what made the first version of this lab overwhelming was detail
 *  shown to everyone. */
export function More({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <details className="group rounded-lg border border-line bg-surface">
      <summary className="flex cursor-pointer select-none items-center gap-1.5 px-3 py-2 text-xs text-ink-2 [&::-webkit-details-marker]:hidden">
        <ChevronDown size={13} className="shrink-0 transition-transform group-open:rotate-180" />
        <b className="font-semibold">{title}</b>
        {note && <span className="text-muted">{note}</span>}
      </summary>
      <div className="border-t border-line p-3">{children}</div>
    </details>
  )
}

export function CorpusLine({ corpus, n }: { corpus: string; n: number }) {
  const info = corpusInfo(corpus)
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <b className="text-ink">{info.label}</b>
      <CorpusBadge corpus={corpus} />
      <span className="text-faint">
        {n} cases · {info.license}
      </span>
      {!info.heldOut && (
        <span className="text-warn">LogoLab was developed against these: read them as explanation, not evidence.</span>
      )}
      {info.seen && (
        <span className="text-warn">
          LogoLab’s tracer was measured on these during development, so they are not unseen.
        </span>
      )}
    </div>
  )
}

export function ToolSelect({
  label,
  value,
  tools,
  onChange,
}: {
  label: string
  value: string
  tools: string[]
  onChange: (t: string) => void
}) {
  return (
    <LabSelect
      label={label}
      value={value}
      onChange={onChange}
      options={tools.map((t) => ({ value: t, label: toolInfo(t).label }))}
    />
  )
}

/** In the place of a tab whose run could not be read. */
export function HowToRun() {
  const hub = useBenchSource().source.kind === 'hub'
  const commands = (
    <pre className="mt-3 overflow-x-auto rounded-lg border border-line bg-surface-2 p-3 font-mono text-xs">
      {`bash bench/compare/py/setup.sh            # vtracer, potrace, StarVector venv, pinned
.bench-tools/starvector-venv/Scripts/python.exe -I bench/compare/py/fetch_svgbench.py
node --experimental-strip-types bench/compare/run.ts --run my-run
pnpm dev                                   # then open /labs/bench`}
    </pre>
  )
  return (
    <div className="mx-auto max-w-3xl px-4 py-6 text-sm leading-relaxed text-ink-2">
      {hub ? (
        <>
          <h2 className="text-base font-semibold text-ink">The results could not be loaded</h2>
          <p className="mt-2">
            They come from the{' '}
            <a href={HUB_PAGE} target="_blank" rel="noreferrer" className="text-accent hover:underline">
              logolab-bench dataset
            </a>{' '}
            on Hugging Face, which did not answer. Check your connection and try again. The Overview is part of this
            site and works without it.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => location.reload()} className="btn btn-primary h-9 px-4 text-sm">
              Try again
            </button>
            <Link to={BENCH_BASE} className="btn btn-ghost h-9 px-4 text-sm">
              Read the Overview
            </Link>
          </div>
          <details className="mt-8 border-t border-line pt-3 text-xs text-muted">
            <summary className="cursor-pointer select-none">Make a run of your own from a checkout</summary>
            {commands}
          </details>
        </>
      ) : (
        <>
          <h2 className="text-base font-semibold text-ink">No run to read yet</h2>
          <p className="mt-2">
            A full run drives classic tracers and image-to-SVG models that need a GPU. Its results stay in{' '}
            <code>.bench-tools/results/</code>. To make one:
          </p>
          {commands}
        </>
      )}
    </div>
  )
}
