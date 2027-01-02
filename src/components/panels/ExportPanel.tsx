import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Download, ImageOff, Box, Sparkles, Layers } from '../ui/icons'
import { AgentSetupButton } from '../shell/AgentSetup'
import { useAppearance, useCheckerClass, useEnv, useLogo, useStore } from '../../state/store'
import type { ExportTarget, RenderIconOptions } from '../../types'
import { Field, TextField, Toggle } from '../ui/controls'
import { Button } from '../ui/Button'
import { CheckerToggle } from '../ui/CheckerToggle'
import { announce } from '../../lib/announce'
import { downloadBlob } from '../../lib/export/download'
import { loadRenderSource } from '../../lib/image'
import type { RenderSource } from '../../lib/image'
import {
  DEFAULT_TARGETS,
  MASKABLE_SAFE_DIAMETER,
  buildExportZip,
  iconLayout,
  nameSlug,
  opaqueFill,
  renderIcon,
  targetAppearance,
} from '../../lib/export/pwaExport'
import { PanelEmptyState } from '../intake/PanelEmptyState'
import { debounce, readLocal, writeLocal } from '../../lib/persist/local'

/* ----------------------------------------------------------------- constants */

const GROUP_ORDER = ['favicon', 'apple', 'android', 'maskable', 'windows'] as const
type Group = (typeof GROUP_ORDER)[number]

const GROUP_META: Record<Group, { title: string; blurb: string }> = {
  favicon: { title: 'Favicon', blurb: 'Icons for browser tabs and bookmarks, bundled into favicon.ico.' },
  apple: {
    title: 'Apple touch',
    blurb: 'Home screen icons on iPhone and iPad. Full squares: iOS rounds the corners.',
  },
  android: { title: 'Android / PWA', blurb: 'Standard icons for the installed app (purpose "any").' },
  maskable: { title: 'Maskable', blurb: 'Edge-to-edge icons that Android can crop to any shape.' },
  windows: { title: 'Windows tiles', blurb: 'Pinned Start menu tiles for older Windows and Edge.' },
}

/** The targets the live preview shows, each drawn at most `cap` px wide. */
const PREVIEW_TILES: { id: string; cap: number }[] = [
  { id: 'favicon-16', cap: 32 },
  { id: 'favicon-32', cap: 40 },
  { id: 'favicon-48', cap: 48 },
  { id: 'apple-180', cap: 96 },
  { id: 'android-192', cap: 96 },
  { id: 'android-512', cap: 112 },
  { id: 'maskable-512', cap: 112 },
]

/* --------------------------------------------------------------- preset logic */

type PresetKey = 'web' | 'pwa' | 'all'

/** Returns the set of target ids that a preset should enable. */
function presetIds(preset: PresetKey): Set<string> {
  if (preset === 'all') return new Set(DEFAULT_TARGETS.map((t) => t.id))
  if (preset === 'web') {
    return new Set([
      'favicon-16',
      'favicon-32',
      'favicon-48',
      'apple-180',
      'android-192',
      'android-512',
      'maskable-192',
      'maskable-512',
    ])
  }
  // Full PWA: all android + maskable + apple + favicon (no windows).
  return new Set(
    DEFAULT_TARGETS.filter(
      (t) => t.group === 'android' || t.group === 'maskable' || t.group === 'apple' || t.group === 'favicon',
    ).map((t) => t.id),
  )
}

const PRESET_KEYS: PresetKey[] = ['web', 'pwa', 'all']

function sameSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false
  for (const id of a) if (!b.has(id)) return false
  return true
}

/* --------------------------------------------------------------- persistence */

const LS_EXPORT = 'export'

interface StoredExport {
  /** Target ids the user has ticked. Ids, not the whole target list: the set of
   *  targets is the app's (a release may add one), the selection is the user's. */
  enabled: string[] | null
  includeManifest: boolean
  includeHtml: boolean
}

const storedExport = (): StoredExport =>
  readLocal<StoredExport>(LS_EXPORT, { enabled: null, includeManifest: true, includeHtml: true })

const saveExport = debounce((value: StoredExport) => writeLocal(LS_EXPORT, value), 250)

/** The default targets with a remembered selection applied over them. */
function restoredTargets(): ExportTarget[] {
  const { enabled } = storedExport()
  const picked = enabled ? new Set(enabled) : null
  return DEFAULT_TARGETS.map((t) => ({ ...t, enabled: picked ? picked.has(t.id) : t.enabled }))
}

/* ----------------------------------------------------------------- component */

export default function ExportPanel(): ReactNode {
  const logo = useLogo()
  const app = useAppearance()
  const env = useEnv()
  const setEnv = useStore((s) => s.setEnv)

  const [targets, setTargets] = useState<ExportTarget[]>(restoredTargets)
  const [includeManifest, setIncludeManifest] = useState(() => storedExport().includeManifest)
  const [includeHtml, setIncludeHtml] = useState(() => storedExport().includeHtml)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selectedCount = useMemo(() => targets.filter((t) => t.enabled).length, [targets])

  // The target selection is persisted so it survives a reload.
  useEffect(() => {
    saveExport({
      enabled: targets.filter((t) => t.enabled).map((t) => t.id),
      includeManifest,
      includeHtml,
    })
  }, [targets, includeManifest, includeHtml])

  // Which preset (if any) the current selection exactly equals, so its button
  // can render as selected. The preset sets are mutually distinct, so at most
  // one matches. (The default selection equals "web".)
  const activePreset = useMemo<PresetKey | null>(() => {
    const enabled = new Set(targets.filter((t) => t.enabled).map((t) => t.id))
    return PRESET_KEYS.find((p) => sameSet(enabled, presetIds(p))) ?? null
  }, [targets])

  const baseOpts = useMemo<Omit<RenderIconOptions, 'size'>>(
    () => ({
      background: app.cardColor,
      shape: app.cardShape,
      radiusPct: app.cardRadius,
      paddingPct: app.padding,
      scale: app.scale,
      tintColor: app.tintEnabled ? app.tintColor : null,
      invert: app.invert,
    }),
    [app.cardColor, app.cardShape, app.cardRadius, app.padding, app.scale, app.tintEnabled, app.tintColor, app.invert],
  )

  // A raster smaller than it gets drawn in the largest selected icon.
  const tooSmall = useMemo(() => {
    const { naturalWidth: w, naturalHeight: h } = logo
    if (logo.isSvg || !w || !h) return false
    return targets.some((t) => {
      if (!t.enabled) return false
      const drawn = iconLayout({ ...baseOpts, size: t.size, maskable: t.maskable }, w, h).content
      return drawn !== null && drawn.width > w
    })
  }, [logo, targets, baseOpts])

  const toggleTarget = useCallback((id: string) => {
    setTargets((prev) => prev.map((t) => (t.id === id ? { ...t, enabled: !t.enabled } : t)))
  }, [])

  const applyPreset = useCallback((preset: PresetKey) => {
    const ids = presetIds(preset)
    setTargets((prev) => prev.map((t) => ({ ...t, enabled: ids.has(t.id) })))
  }, [])

  const handleDownload = useCallback(async () => {
    if (!logo.src || selectedCount === 0 || busy) return
    setBusy(true)
    setError(null)
    try {
      const blob = await buildExportZip(logo.src, targets, baseOpts, {
        brandName: env.brandName,
        includeManifest,
        includeHtml,
        svgText: logo.isSvg ? logo.svgText : null,
      })
      const fileName = `${nameSlug(env.brandName) || 'app'}-icons.zip`
      downloadBlob(blob, fileName)
      announce(`Downloaded ${fileName} with ${selectedCount} ${selectedCount === 1 ? 'icon' : 'icons'}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed')
    } finally {
      setBusy(false)
    }
  }, [
    logo.src,
    logo.isSvg,
    logo.svgText,
    selectedCount,
    busy,
    targets,
    baseOpts,
    env.brandName,
    includeManifest,
    includeHtml,
  ])

  /* -------------------------------------------------------------- empty state */

  if (!logo.src) {
    return (
      <div className="mx-auto w-full max-w-5xl p-6">
        <PanelEmptyState
          icon={<ImageOff size={26} />}
          title="No logo yet"
          subtitle="Drop a logo here to get a full favicon and PWA icon set: every size, a real favicon.ico and a webmanifest, in one zip."
        />
      </div>
    )
  }

  /* ----------------------------------------------------------------- content */

  return (
    <div className="mx-auto w-full max-w-5xl p-6 animate-in-fade">
      <header className="mb-6">
        <h2 className="text-lg font-semibold text-ink">Export icons</h2>
        <p className="mt-1 text-pretty text-sm text-muted">
          A favicon and PWA icon set, ready to ship. Card, spacing and color come from your appearance settings.
        </p>
      </header>

      {/* The preview comes before the size lists in the DOM: below lg everything
          stacks, and the download must not sit under 17 switches. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px] lg:grid-rows-[auto_1fr]">
        {/* ---------------------------------------------------- presets, name */}
        <section className="panel flex flex-col gap-4 p-4">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="field-label">Presets</h3>
              <span className="text-xs text-muted">
                <span className="font-mono tabular-nums text-ink-2">{selectedCount}</span> selected
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                active={activePreset === 'web'}
                icon={<Sparkles size={15} />}
                onClick={() => applyPreset('web')}
              >
                Web essentials
              </Button>
              <Button
                variant="secondary"
                active={activePreset === 'pwa'}
                icon={<Box size={15} />}
                onClick={() => applyPreset('pwa')}
              >
                Full PWA
              </Button>
              <Button
                variant="secondary"
                active={activePreset === 'all'}
                icon={<Layers size={15} />}
                onClick={() => applyPreset('all')}
              >
                Everything
              </Button>
            </div>
          </div>
          <Field label="App name" hint="Used in the zip file name, the README and the web manifest.">
            <TextField
              value={env.brandName}
              onChange={(brandName) => setEnv({ brandName })}
              placeholder="App"
              maxLength={45}
            />
          </Field>
        </section>

        {/* ------------------------------------------------- preview, download */}
        <div className="flex flex-col gap-6 lg:sticky lg:top-6 lg:col-start-2 lg:row-span-2 lg:self-start">
          <section className="panel flex flex-col gap-4 p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-ink">Live preview</h3>
                <p className="mt-0.5 text-xs text-muted">A sample of sizes. Faded ones are off.</p>
              </div>
              <CheckerToggle />
            </div>

            <PreviewGrid
              src={logo.src}
              svgText={logo.isSvg ? logo.svgText : null}
              baseOpts={baseOpts}
              targets={targets}
            />

            {tooSmall && (
              <p className="rounded-md bg-surface-3 px-3 py-2 text-xs leading-snug text-muted">
                This logo is only {logo.naturalWidth} × {logo.naturalHeight} px, so large icons will look soft.{' '}
                <Link to="/vectorize" className="font-medium text-accent underline underline-offset-2">
                  Vectorize it first
                </Link>
                .
              </p>
            )}

            {error && (
              <p role="alert" className="rounded-md bg-[color:var(--color-bad)]/8 px-3 py-2 text-xs text-bad">
                {error}
              </p>
            )}

            {/* aria-disabled, not disabled: going disabled while it works would drop the focus. */}
            <Button
              variant="primary"
              block
              icon={<Download size={16} />}
              aria-disabled={busy || selectedCount === 0}
              onClick={handleDownload}
            >
              {busy
                ? 'Packaging…'
                : selectedCount === 0
                  ? 'Select at least one size'
                  : `Download .zip (${selectedCount})`}
            </Button>
          </section>

          <AgentCard className="max-lg:hidden" />
        </div>

        {/* ----------------------------------------------------------- sizes */}
        <div className="flex flex-col gap-6">
          {GROUP_ORDER.map((group) => {
            const items = targets.filter((t) => t.group === group)
            if (items.length === 0) return null
            return (
              <section key={group} className="panel p-4">
                <div className="mb-3">
                  <h3 className="text-sm font-semibold text-ink">{GROUP_META[group].title}</h3>
                  <p className="mt-0.5 text-xs text-muted">{GROUP_META[group].blurb}</p>
                </div>
                <ul className="flex flex-col divide-y divide-line">
                  {items.map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                      <Toggle checked={t.enabled} onChange={() => toggleTarget(t.id)} label={t.label} />
                      <span className="truncate font-mono text-[11px] text-muted max-sm:hidden">{t.fileName}</span>
                    </li>
                  ))}
                </ul>
                {group === 'maskable' && (
                  <p className="mt-3 rounded-md bg-surface-3 px-3 py-2 text-xs leading-snug text-muted">
                    These fill the whole square and keep your mark inside a larger safe zone, so no crop cuts it off.
                    The dashed circle in the preview is the part Android always keeps: the center 66%.
                  </p>
                )}
              </section>
            )
          })}

          {/* Options */}
          <section className="panel p-4">
            <h3 className="mb-3 text-sm font-semibold text-ink">Bundle options</h3>
            <div className="flex flex-col items-start gap-3">
              <Toggle checked={includeManifest} onChange={setIncludeManifest} label="Include manifest.webmanifest" />
              <Toggle checked={includeHtml} onChange={setIncludeHtml} label="Include HTML <head> snippet" />
            </div>
          </section>

          <AgentCard className="lg:hidden" />
        </div>
      </div>
    </div>
  )
}

/**
 * The same export, without the browser: LogoLab's MCP server hands the tracer
 * and this icon pipeline to a coding agent.
 */
function AgentCard({ className }: { className: string }): ReactNode {
  return (
    <section className={`panel p-4 ${className}`}>
      <h3 className="text-sm font-semibold text-ink">Do this from your editor</h3>
      <p className="mt-1 mb-3 text-xs text-muted">
        Let your AI agent trace an image and write the icon set straight into your project.
      </p>
      <AgentSetupButton className="w-full text-xs" />
    </section>
  )
}

/* --------------------------------------------------------------- PreviewGrid */

function PreviewGrid({
  src,
  svgText,
  baseOpts,
  targets,
}: {
  src: string
  svgText: string | null
  baseOpts: Omit<RenderIconOptions, 'size'>
  targets: ExportTarget[]
}): ReactNode {
  const [render, setRender] = useState<RenderSource | null>(null)

  useEffect(() => {
    let alive = true
    setRender(null)
    loadRenderSource(src, 1024, svgText)
      .then((rs) => {
        if (alive) setRender(rs)
      })
      .catch(() => {
        if (alive) setRender(null)
      })
    return () => {
      alive = false
    }
  }, [src, svgText])

  const opaque = useMemo(() => (render ? opaqueFill(render, baseOpts) : '#ffffff'), [render, baseOpts])

  return (
    // Flex-wrap (not a fixed grid) so each tile keeps its true pixel size and
    // wraps instead of overflowing the narrow panel.
    <div className="flex flex-wrap content-center justify-center gap-3">
      {PREVIEW_TILES.map(({ id, cap }) => {
        const target = targets.find((t) => t.id === id)
        return (
          target && <PreviewTile key={id} render={render} target={target} cap={cap} base={baseOpts} opaque={opaque} />
        )
      })}
    </div>
  )
}

function PreviewTile({
  render,
  target,
  cap,
  base,
  opaque,
}: {
  render: RenderSource | null
  target: ExportTarget
  cap: number
  base: Omit<RenderIconOptions, 'size'>
  opaque: string
}): ReactNode {
  const { size, group, maskable, enabled } = target
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !render) return
    const rendered = renderIcon(render.source, render.width, render.height, {
      ...targetAppearance(base, { group, maskable }, opaque),
      size,
    })
    canvas.width = rendered.width
    canvas.height = rendered.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(rendered, 0, 0)
  }, [render, size, group, maskable, base, opaque])

  const checkerClass = useCheckerClass()
  const display = Math.min(cap, size)

  return (
    <div className="flex shrink-0 flex-col items-center gap-1.5">
      <div
        className={`${checkerClass} relative flex shrink-0 items-center justify-center rounded-md border border-line transition-opacity ${enabled ? '' : 'opacity-35'}`}
        style={{ width: cap + 16, height: cap + 16 }}
      >
        <canvas
          ref={canvasRef}
          style={{
            width: display,
            height: display,
            imageRendering: size <= 48 ? 'pixelated' : 'auto',
          }}
        />
        {maskable && (
          // Dashed safe-zone circle overlaid on the maskable preview — Android's
          // real 66.7% crop, not the spec's ~80% (see MASKABLE_SAFE_DIAMETER).
          <span
            aria-hidden
            className="pointer-events-none absolute rounded-full border border-dashed border-accent/70"
            style={{ width: display * MASKABLE_SAFE_DIAMETER, height: display * MASKABLE_SAFE_DIAMETER }}
          />
        )}
      </div>
      <span className="font-mono text-[11px] tabular-nums text-muted">
        {maskable ? 'maskable ' : ''}
        {size}px
      </span>
    </div>
  )
}
