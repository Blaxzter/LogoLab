import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { LabCheck, LabPage, LabSelect } from '../LabPage'
import { useLabState } from '../useLabState'
import { useLabSearch } from '../useLabSearch'
import {
  HEADLINE_TOOL,
  corpusInfo,
  corpusStatus,
  toolInfo,
  type BenchResults,
  type RunInfo,
  type ToolFamily,
} from './benchData'
import { Article } from './Article'
import { BENCH_BASE, TAB_PARAMS, benchHref, patchParams, pickCorpus, tabFromSegment, type BenchTab } from './benchRoute'
import { CasesTab, type CaseMode } from './CasesTab'
import { CompareTab } from './CompareTab'
import { DataTab } from './DataTab'
import { ResultsTab } from './ResultsTab'
import { RunTab } from './RunTab'
import { SHOWCASE } from './showcase.generated'
import { HUB_SOURCE, LOCAL_SOURCE, hubSource, parseRunIndex } from './benchSource'
import { BenchSourceProvider, HowToRun, type BenchSourceState } from './ui'

/** Dev reads the local runs unless `?source=hub` asks for the published ones; a build has
 *  no local endpoint, so it always reads the hub. In dev, `?hub=<base url>` reads a hub
 *  layout from elsewhere — a staged publish (.bench-tools/hf-staging/<run>/) served with
 *  CORS — so a publish can be looked at before it is uploaded. */
function pickSource() {
  const q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams()
  if (!import.meta.env.DEV) return HUB_SOURCE
  const base = q.get('hub')
  if (base) return hubSource(base)
  return q.get('source') === 'hub' ? HUB_SOURCE : LOCAL_SOURCE
}

/**
 * /labs/bench — the vectorizer comparison. /benchmark redirects here.
 *
 * Overview is the argument, written for someone who has never seen the benchmark, and the
 * one tab that needs no run (it reads frozen examples, showcase.generated.ts). The other five
 * read a bench/compare run from a SOURCE (benchSource.ts): in `vite dev` the gitignored
 * .bench-tools/results/, served by scripts/benchPlugin.ts; on the hosted site the published
 * Hugging Face dataset (bench/compare/publishHf.ts), whose runs ship SVGs and no PNG renders.
 * `?source=hub` reads the hub from dev too. When the source has no runs (the dataset is not
 * published yet, the network is down) the tabs say how to make one, as they always did:
 *
 *   Results   who wins, by the picture and by the drawing: a short table, detail on request
 *   Compare   any two tools head to head, and the cases where the two kinds of score disagree
 *   Cases     every tool's SVG for one case, as a picture, as nodes and kinks, as a ΔE map
 *   Data      where each case comes from, and how every tool did on it, one row per case
 *   Run       versions, provenance, and the diff against another run
 *
 * Each tab shows the controls IT uses and no others. The first version put every control and
 * every table on one screen, and that was the complaint: too much data at once.
 *
 * Each tab is its own path (/labs/bench/results) and what it shows is in the query: see
 * benchRoute.ts for which key lives where and why.
 */

const TABS: { id: BenchTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'results', label: 'Results' },
  { id: 'compare', label: 'Compare' },
  { id: 'cases', label: 'Cases' },
  { id: 'data', label: 'Data' },
  { id: 'run', label: 'Run' },
]

const FAMILY_ORDER: ToolFamily[] = ['logolab', 'external', 'reference', 'ablation']

/** HOW the page draws, remembered per browser. WHAT it shows (tab, run, corpus, case) is the
 *  address; Compare's pair and Run's other run are both: the address when it names them, else
 *  the last ones used here. */
interface View {
  ablations: boolean
  metric: string
  box: number
  // Cases
  sortTool: string
  sortDir: 'worst' | 'best' | 'name'
  mode: CaseMode
  allTools: boolean
  // Compare
  a: string
  b: string
  x: string
  y: string
  // Run
  other: string
}

const DEFAULT_VIEW: View = {
  ablations: false,
  metric: 'meanDeltaE',
  box: 220,
  sortTool: HEADLINE_TOOL,
  sortDir: 'worst',
  mode: 'picture',
  allTools: false,
  a: HEADLINE_TOOL,
  b: 'vtracer-default',
  x: 'sbDino',
  y: 'chamfer',
  other: '',
}

type TabKey = 'a' | 'b' | 'other'

export default function BenchLab() {
  // v3: tab, run and corpus moved into the address; v2 still holds them and would keep them forever.
  const [view, setView] = useLabState<View>('lab:bench:v3', DEFAULT_VIEW)
  const segment = useParams().tab
  const routeTab = tabFromSegment(segment)
  const tab = routeTab ?? 'overview'
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [runs, setRuns] = useState<RunInfo[] | null>(null)
  const [runsError, setRunsError] = useState<string | null>(null)
  const [data, setData] = useState<BenchResults | null>(null)
  const [loading, setLoading] = useState(false)
  const [page, setPage] = useState(0)
  const search = useLabSearch(() => setPage(0))
  const [source] = useState(pickSource)
  const hub = source.kind === 'hub'

  // The run list. On the hub a missing dataset (404) or no network is not an error to show:
  // it is "nothing published yet", and the tabs fall back to saying how to make a run.
  useEffect(() => {
    let live = true
    fetch(source.runsUrl)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j: unknown) => live && setRuns(parseRunIndex(j)))
      .catch((e) => {
        if (!live) return
        if (hub) setRuns([])
        else setRunsError(String(e))
      })
    return () => {
      live = false
    }
  }, [source, hub])

  const sourceState = useMemo<BenchSourceState>(() => {
    const noRenders = new Set((runs ?? []).filter((r) => r.renders === false).map((r) => r.name))
    return { source, renders: (r: string) => !noRenders.has(r) }
  }, [source, runs])
  const available = !!runs && runs.length > 0

  // By default the run with the most tools, then the most rows: a smoke run is a run too,
  // but rarely the one you meant.
  const defaultRun = useMemo(() => {
    if (!runs?.length) return ''
    return [...runs].sort(
      (a, b) => b.tools.length - a.tools.length || b.rows - a.rows || (b.date ?? '').localeCompare(a.date ?? ''),
    )[0].name
  }, [runs])
  const runParam = params.get('run')
  const run = runParam && runs?.some((r) => r.name === runParam) ? runParam : defaultRun

  // A query change is `replace`: Back walks the tabs, not every dropdown you touched.
  const setQuery = (patch: Record<string, string | null>, defaults: Record<string, string> = {}) =>
    setParams((prev) => patchParams(prev, patch, defaults), { replace: true })

  // Compare's pair and Run's other run: the address when it names them, else the last ones
  // used in this browser. On their tab the address always names them, so a copied link shows
  // the same pair to whoever opens it; a linked pair becomes the remembered one.
  const tabValue = (k: TabKey) => params.get(k) ?? view[k]
  const tabValues = (t: BenchTab) => Object.fromEntries((TAB_PARAMS[t] ?? []).map((k) => [k, tabValue(k as TabKey)]))
  useEffect(() => {
    const keys = (TAB_PARAMS[tab] ?? []) as TabKey[]
    const adopt: Partial<View> = {}
    const fill: Record<string, string> = {}
    for (const k of keys) {
      const linked = params.get(k)
      if (linked) {
        if (linked !== view[k]) adopt[k] = linked
      } else if (view[k]) fill[k] = view[k]
    }
    if (Object.keys(adopt).length) setView(adopt)
    if (Object.keys(fill).length) setParams((prev) => patchParams(prev, fill), { replace: true })
  }, [tab, params, view, setView, setParams])

  useEffect(() => {
    if (!run) return
    let live = true
    setLoading(true)
    setRunsError(null)
    fetch(source.file(run, 'results.json'))
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j: BenchResults) => live && setData(j))
      .catch((e) => live && setRunsError(String(e)))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [run, source])

  // No `?corpus=` is the run's first corpus, which is also the first board on the Overview's
  // leaderboard: the two tabs start on the same corpus and share the one you pick.
  const corpora = data?.meta.corpora ?? []
  const corpus = pickCorpus(params.get('corpus'), corpora)
  const tools = useMemo(() => {
    const all = data?.meta.tools ?? []
    const shown = all.filter((t) => view.ablations || toolInfo(t).family !== 'ablation')
    return [...shown].sort(
      (a, b) =>
        FAMILY_ORDER.indexOf(toolInfo(a).family) - FAMILY_ORDER.indexOf(toolInfo(b).family) ||
        all.indexOf(a) - all.indexOf(b),
    )
  }, [data, view.ablations])

  // The search box's readout on Cases: cases in this corpus, and how many the query keeps.
  const caseCount = useMemo(() => {
    if (!data) return { matched: 0, total: 0 }
    const source = new Map(data.meta.cases.map((c) => [c.id, c.source]))
    const ids = new Set(data.rows.filter((r) => r.corpus === corpus).map((r) => r.caseId))
    let matched = 0
    for (const id of ids) if (search.match(id, source.get(id))) matched++
    return { matched, total: ids.size }
  }, [data, corpus, search.match])

  const go = (t: BenchTab) => navigate(benchHref(t, params, tabValues(t)))
  const openCase = (caseId: string) => {
    search.setQuery(caseId.slice(caseId.indexOf('/') + 1))
    setPage(0)
    go('cases')
  }
  // The Overview's article is about one corpus; its button opens that one, all of it.
  const exploreArticle = () => {
    search.setQuery('')
    setPage(0)
    navigate(benchHref('cases', patchParams(params, { corpus: SHOWCASE.corpus, q: null })))
  }

  const ready = available && data && corpus
  const status =
    tab === 'overview'
      ? `A frozen summary of run ${SHOWCASE.run}: ${SHOWCASE.cases} SVG-Bench emoji, ${SHOWCASE.summary.length} tools.${available ? '' : ' The other tabs read a benchmark run.'}`
      : runsError
        ? `Could not load benchmark results: ${runsError}`
        : !runs
          ? 'Looking for runs…'
          : runs.length === 0
            ? hub
              ? 'No published benchmark run could be loaded.'
              : 'No runs yet in .bench-tools/results/.'
            : loading || !data
              ? `Loading ${run}…`
              : `${run}${hub ? ' (Hugging Face)' : ''} · ${corpusInfo(corpus).label} · ${new Date(data.meta.date).toLocaleDateString()}`

  const dataTab = tab !== 'overview'
  const controls = (
    <>
      <div className="inline-flex flex-wrap rounded-md border border-line bg-surface-2 p-0.5" role="tablist">
        {/* Links, so a tab opens in a new tab and copies as an address like any page. */}
        {TABS.map((t) => (
          <Link
            key={t.id}
            to={benchHref(t.id, params, tabValues(t.id))}
            role="tab"
            aria-selected={tab === t.id}
            className={`rounded px-2.5 py-1 text-xs transition-colors ${tab === t.id ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
          >
            {t.label}
          </Link>
        ))}
      </div>
      {dataTab && runs && runs.length > 1 && tab !== 'run' && (
        <LabSelect
          label="Run"
          value={run}
          onChange={(v) => setQuery({ run: v }, { run: defaultRun })}
          hint={
            hub
              ? 'A run published to the logolab-bench dataset on Hugging Face.'
              : 'A directory under .bench-tools/results/ that holds a results.json.'
          }
          options={runs.map((r) => ({
            value: r.name,
            label: r.name,
            note: `${r.rows} rows${r.date ? ` · ${r.date.slice(0, 10)}` : ''}`,
          }))}
        />
      )}
      {dataTab && tab !== 'run' && corpora.length > 1 && (
        <LabSelect
          label="Corpus"
          value={corpus}
          onChange={(v) => {
            setPage(0)
            setQuery({ corpus: v }, { corpus: corpora[0] })
          }}
          hint="Held-out corpora are the evidence; the others (the tracer was measured or developed on them) explain it."
          options={corpora.map((c) => ({
            value: c,
            label: corpusInfo(c).label,
            group: { 'held out': 'Held out', 'seen in development': 'Seen in development', 'in-sample': 'In-sample' }[
              corpusStatus(c)
            ],
          }))}
        />
      )}
      {(tab === 'results' || tab === 'compare') && (
        <LabCheck
          label="Ablations"
          checked={view.ablations}
          onChange={(ablations) => setView({ ablations })}
          hint="Also show LogoLab configurations no user gets: the preset without its probes and the layering × gradients grid."
        />
      )}
    </>
  )

  // A path under /labs/bench that names no tab: the Overview, keeping the query.
  if (!routeTab) return <Navigate to={{ pathname: BENCH_BASE, search: location.search }} replace />

  return (
    <BenchSourceProvider value={sourceState}>
      <LabPage
        storageKey="lab:bench"
        title="Benchmark"
        subtitle="LogoLab against classic tracers and image-to-SVG models, scored against the authored SVG"
        about={<About />}
        controls={controls}
        viewControls={tab === 'cases'}
        wires={tab === 'cases' && view.mode === 'nodes'}
        search={
          tab === 'cases' && ready ? { state: search, matched: caseCount.matched, total: caseCount.total } : undefined
        }
        status={status}
        running={dataTab && (loading || (!runs && !runsError))}
        box={view.box}
        onBox={(box) => setView({ box })}
      >
        {tab === 'overview' ? (
          <Article onExplore={exploreArticle} />
        ) : runsError || runs?.length === 0 ? (
          <HowToRun />
        ) : ready ? (
          <>
            {tab === 'results' && (
              <ResultsTab
                data={data}
                corpus={corpus}
                tools={tools}
                metric={view.metric}
                onMetric={(metric) => setView({ metric })}
                onCase={openCase}
              />
            )}
            {tab === 'compare' && (
              <CompareTab
                data={data}
                run={run}
                corpus={corpus}
                tools={tools}
                view={{ a: tabValue('a'), b: tabValue('b'), x: view.x, y: view.y }}
                setView={({ a, b, ...rest }) => {
                  if (a !== undefined || b !== undefined) setQuery({ a: a ?? tabValue('a'), b: b ?? tabValue('b') })
                  setView({ ...rest, ...(a !== undefined && { a }), ...(b !== undefined && { b }) })
                }}
                onCase={openCase}
              />
            )}
            {tab === 'cases' && (
              <CasesTab
                data={data}
                run={run}
                corpus={corpus}
                tools={tools}
                view={{
                  metric: view.metric,
                  sortTool: view.sortTool,
                  sortDir: view.sortDir,
                  mode: view.mode,
                  allTools: view.allTools,
                }}
                setView={setView}
                match={search.match}
                named={`${corpus}/${search.q}`}
                page={page}
                setPage={setPage}
              />
            )}
            {tab === 'data' && (
              <DataTab
                data={data}
                run={run}
                corpus={corpus}
                tools={tools}
                metric={view.metric}
                onMetric={(metric) => setView({ metric })}
                onCase={openCase}
              />
            )}
            {tab === 'run' && runs && (
              <RunTab
                data={data}
                run={run}
                runs={runs}
                other={tabValue('other')}
                onOther={(other) => {
                  setQuery({ other })
                  setView({ other })
                }}
              />
            )}
          </>
        ) : null}
      </LabPage>
    </BenchSourceProvider>
  )
}

function About() {
  return (
    <>
      <p>
        Every tool traces the same rasters, and every output goes through the <b>same scorer</b>{' '}
        (bench/compare/score.ts): the truth gate’s geometry against the authored SVG, the shipped ΔE, and SVG-Bench’s
        own metrics so the numbers line up with the StarVector paper. Nothing on this page re-scores anything.
      </p>
      <p>
        Start with <b>Overview</b>. <b>Results</b> is the leaderboard, <b>Compare</b> puts two tools head to head and
        finds the cases where the picture and the drawing disagree, <b>Cases</b> shows every output as a picture, as
        nodes and kinks, or as a color-error map, <b>Data</b> lists every case with its source and license, and{' '}
        <b>Run</b> says what produced the numbers.
      </p>
      <p>
        The in-sample corpora were used to develop LogoLab, so they can explain a result but not support one. The kink
        count is LogoLab’s own measure, and the ms column is not comparable across tools.
      </p>
    </>
  )
}
