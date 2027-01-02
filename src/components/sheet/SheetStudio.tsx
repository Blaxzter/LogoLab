// The icon-sheet workspace: rail on the left, and a centre that is either the
// sheet with its crop boxes, the contact sheet of detected icons, or — when one
// is opened — the full vectorizer on that single icon.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Download,
  Grid2x2,
  Layers,
  Loader2,
  MousePointer2,
  Play,
  Scissors,
  SlidersHorizontal,
  Square,
} from '../ui/icons'
import { useCheckerClass, useStore } from '../../state/store'
import { overlayOpen } from '../../hooks/useDialogFocus'
import { usePanZoom } from '../../hooks/usePanZoom'
import { useSheetStore } from '../../state/sheetStore'
import { Button } from '../ui/Button'
import { Segmented } from '../ui/controls'
import { CheckerToggle } from '../ui/CheckerToggle'
import { ZoomControls } from '../ui/ZoomControls'
import { Sheet } from '../ui/Sheet'
import { Tooltip } from '../ui/Tooltip'
import { StudioActionBar, StudioDesktopToolbar, StudioTopBar } from '../studio/StudioBar'
import { LegalLinksInline } from '../legal/LegalFooter'
import { ReportFailureLink } from '../report/ReportIssue'
import { logError } from '../../lib/report/errorLog'
import { clearFailure, raiseFailure } from '../../lib/report/failureNotice'
import { announce } from '../../lib/announce'
import { downloadBlob } from '../../lib/export/download'
import { DETECT_DEFAULTS, estimateBackground, exportName } from '../../lib/sheet'
import { needsTrace } from '../../lib/sheet/resplit'
import type { ImageDataLike } from '../../lib/sheet'
import { SheetControls, SheetControlsBody } from './SheetControls'
import { SheetStage } from './SheetStage'
import { IconGrid } from './IconGrid'
import { IconStudio } from './IconStudio'
import { downloadLabel, plural, sheetCounts, traceLabel, traceLabelShort } from './counts'
import { buildSheetZip, isImageFile, NOT_AN_IMAGE, readSheetFile } from './sheetIo'

type View = 'sheet' | 'icons'

/** Luma below this is dark paper: what is drawn on it is light. */
const DARK_PAPER = 110

/**
 * The checkerboard that shows this sheet's icons: once the paper is gone, white
 * icons need the dark one. Only while the sheet is open, as the other tabs share
 * the setting and theirs belongs to the logo.
 */
function useSheetChecker(image: ImageDataLike | null) {
  const dark = useMemo(() => {
    if (!image) return null
    const paper = estimateBackground(image, DETECT_DEFAULTS.threshold)
    return paper.transparent ? null : 0.299 * paper.r + 0.587 * paper.g + 0.114 * paper.b < DARK_PAPER
  }, [image])
  useEffect(() => {
    if (dark === null) return
    const before = useStore.getState()
    before.autoChecker(dark)
    return () => {
      const now = useStore.getState()
      if (now.logo.originalSrc === before.logo.originalSrc) now.autoChecker(before.checkerDark)
    }
  }, [dark])
}

export function SheetStudio() {
  const checkerClass = useCheckerClass()
  const pz = usePanZoom({ maxScale: 24 })

  const source = useSheetStore((s) => s.source)
  const image = useSheetStore((s) => s.image)
  const background = useSheetStore((s) => s.background)
  const tiles = useSheetStore((s) => s.tiles)
  const grid = useSheetStore((s) => s.grid)
  const warnings = useSheetStore((s) => s.warnings)
  const detect = useSheetStore((s) => s.detect)
  const traceOptions = useSheetStore((s) => s.traceOptions)
  const colorMode = useSheetStore((s) => s.colorMode)
  const hiRes = useSheetStore((s) => s.hiRes)
  const gradientMode = useSheetStore((s) => s.gradientMode)
  const naming = useSheetStore((s) => s.naming)
  const ocr = useSheetStore((s) => s.ocr)
  const running = useSheetStore((s) => s.running)
  const selectedId = useSheetStore((s) => s.selectedId)
  // Actions are created once with the store, so these references are stable and
  // safe to use as effect/memo dependencies.
  const patchDetect = useSheetStore((s) => s.patchDetect)
  const setTraceOptions = useSheetStore((s) => s.setTraceOptions)
  const setColorMode = useSheetStore((s) => s.setColorMode)
  const setHiRes = useSheetStore((s) => s.setHiRes)
  const setGradientMode = useSheetStore((s) => s.setGradientMode)
  const setNaming = useSheetStore((s) => s.setNaming)
  const readCaptions = useSheetStore((s) => s.readCaptions)
  const setAllIncluded = useSheetStore((s) => s.setAllIncluded)
  const setSource = useSheetStore((s) => s.setSource)
  const updateTile = useSheetStore((s) => s.updateTile)
  const setTileRect = useSheetStore((s) => s.setTileRect)
  const addTile = useSheetStore((s) => s.addTile)
  const removeTile = useSheetStore((s) => s.removeTile)
  const undo = useSheetStore((s) => s.undo)
  const select = useSheetStore((s) => s.select)
  const traceAll = useSheetStore((s) => s.traceAll)
  const stopAll = useSheetStore((s) => s.stopAll)
  const clear = useSheetStore((s) => s.clear)

  const [view, setView] = useState<View>('icons')
  const [draw, setDraw] = useState(false)
  const [showTraced, setShowTraced] = useState(true)
  const [openId, setOpenId] = useState<string | null>(null)
  const [controlsOpen, setControlsOpen] = useState(false)
  const [exportSvg, setExportSvg] = useState(true)
  const [exportPng, setExportPng] = useState(false)
  const [transparentPng, setTransparentPng] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [replacing, setReplacing] = useState(false)
  const [replaceError, setReplaceError] = useState<string | null>(null)
  const replaceInput = useRef<HTMLInputElement | null>(null)

  useSheetChecker(image)

  const openIndex = tiles.findIndex((t) => t.id === openId)
  const openTile = openIndex >= 0 ? tiles[openIndex] : null
  // An icon that disappears under an open editor (re-detect, delete) closes it.
  useEffect(() => {
    if (openId && openIndex < 0) setOpenId(null)
  }, [openId, openIndex])

  const counts = useMemo(() => sheetCounts(tiles, { svg: exportSvg, png: exportPng }), [tiles, exportSvg, exportPng])
  const failed = tiles.filter((t) => t.status === 'error').length
  // The message of the first failed tile stands in for the batch in a report;
  // the session log beside it carries every one of them with its own stack.
  const firstFailure = tiles.find((t) => t.status === 'error')?.error

  const open = useCallback(
    (id: string) => {
      setOpenId(id)
      select(id)
    },
    [select],
  )

  const step = useCallback(
    (delta: number) => {
      if (openIndex < 0 || tiles.length === 0) return
      const next = tiles[(openIndex + delta + tiles.length) % tiles.length]
      setOpenId(next.id)
      select(next.id)
    },
    [openIndex, tiles, select],
  )

  // Back from an icon: to its card (or box), which was not there while it was open.
  const cameFrom = useRef<string | null>(null)
  useEffect(() => {
    if (openId) {
      cameFrom.current = openId
      return
    }
    const id = cameFrom.current
    cameFrom.current = null
    if (!id) return
    // The boxes appear a frame late, once the stage has measured itself.
    const timer = setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-tile="${CSS.escape(id)}"]`)
      el?.focus({ preventScroll: true })
      if (el?.closest('.scene-card')) el.scrollIntoView({ block: 'nearest' })
    }, 50)
    return () => clearTimeout(timer)
  }, [openId])

  // Delete removes the selected box while the sheet is on screen. (The icon
  // editor owns Delete for node editing, so it only applies out here.)
  useEffect(() => {
    if (openTile || view !== 'sheet') return
    const onKey = (e: KeyboardEvent) => {
      if (overlayOpen()) return
      const t = e.target
      if (t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)))
        return
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault()
        removeTile(selectedId)
      }
      if (e.key === 'Escape') select(null)
      if (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
        e.preventDefault()
        undo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openTile, view, selectedId, removeTile, select, undo])

  const onReplaceFile = async (file: File | undefined) => {
    if (!file) return
    if (!isImageFile(file)) {
      setReplaceError(NOT_AN_IMAGE)
      return
    }
    setReplaceError(null)
    clearFailure()
    setReplacing(true)
    // Called with `void`: an uncaught decode failure here was an unhandled
    // rejection — nothing on screen, and nothing for a report to pick up.
    try {
      const intake = await readSheetFile(file)
      setSource(intake.source, intake.image)
      setOpenId(null)
    } catch (err) {
      logError('sheet', err)
      setReplaceError("Could not read that file. It may be damaged, or in a format this browser can't open.")
      raiseFailure('the icon sheet', 'Could not read that file.', err)
    } finally {
      setReplacing(false)
    }
  }

  const onExport = useCallback(async () => {
    if (!image || exporting) return
    clearFailure()
    setExporting(true)
    try {
      const state = useSheetStore.getState()
      const items = state.tiles
        .filter((t) => t.included)
        .map((t) => ({
          tile: t,
          pixels: exportPng ? state.crop(t.id) : null,
          name: exportName(t.name, state.naming.prefix, state.naming.suffix),
        }))
      const blob = await buildSheetZip(items, { svg: exportSvg, png: exportPng, transparent: transparentPng })
      const base = (source?.fileName ?? 'sheet').replace(/\.[^.]+$/, '') || 'sheet'
      downloadBlob(blob, `${base}-icons.zip`)
      announce(
        `Zip with ${plural(sheetCounts(state.tiles, { svg: exportSvg, png: exportPng }).files, 'file')} downloaded.`,
      )
    } catch (err) {
      logError('sheet', err)
      raiseFailure('the icon sheet', 'Could not build the zip.', err)
    } finally {
      setExporting(false)
    }
  }, [image, exporting, exportPng, exportSvg, transparentPng, source])

  const tracePending = useCallback(
    () =>
      void traceAll(
        useSheetStore
          .getState()
          .tiles.filter(needsTrace)
          .map((t) => t.id),
      ),
    [traceAll],
  )

  const controlProps = useMemo(
    () => ({
      detect,
      onDetect: patchDetect,
      grid,
      warnings,
      tiles,
      counts,
      traceOptions,
      onTraceOptions: setTraceOptions,
      colorMode,
      onColorMode: setColorMode,
      hiRes,
      onHiRes: setHiRes,
      gradientMode,
      onGradientMode: setGradientMode,
      naming,
      onNaming: setNaming,
      ocr,
      onRetryCaptions: () => void readCaptions(),
      running,
      onTraceAll: () => void traceAll(),
      onTracePending: tracePending,
      onStop: stopAll,
      onSetAllIncluded: setAllIncluded,
      exportSvg,
      onExportSvg: setExportSvg,
      exportPng,
      onExportPng: setExportPng,
      transparentPng,
      onTransparentPng: setTransparentPng,
      exporting,
      onExport: () => void onExport(),
      onReplace: () => replaceInput.current?.click(),
      replaceError,
      replacing,
      onClear: clear,
    }),
    [
      detect,
      grid,
      warnings,
      tiles,
      counts,
      traceOptions,
      colorMode,
      hiRes,
      gradientMode,
      naming,
      ocr,
      running,
      exportSvg,
      exportPng,
      transparentPng,
      exporting,
      onExport,
      replaceError,
      replacing,
      tracePending,
      // Store actions: stable for the store's lifetime.
      patchDetect,
      setTraceOptions,
      setColorMode,
      setHiRes,
      setGradientMode,
      setNaming,
      readCaptions,
      traceAll,
      stopAll,
      setAllIncluded,
      clear,
    ],
  )

  if (!source || !image) return null

  // The next step: stop, trace what is missing, then download. One button for all
  // three, so the focus stays on it as they take turns.
  const done = !running && counts.included > 0 && counts.pending === 0
  const nextStep = running ? stopAll : done ? () => void onExport() : tracePending
  const nextIcon = (size: number) =>
    running ? (
      <Square size={size} />
    ) : !done ? (
      <Play size={size} />
    ) : exporting ? (
      <Loader2 size={size} className="animate-spin" />
    ) : (
      <Download size={size} />
    )
  const zipLabel = downloadLabel(counts, { svg: exportSvg, png: exportPng })
  const viewOptions = [
    {
      value: 'icons' as const,
      label: (
        <>
          <Grid2x2 size={13} /> Icons ({tiles.length})
        </>
      ),
    },
    {
      value: 'sheet' as const,
      label: (
        <>
          <Layers size={13} /> Sheet
        </>
      ),
    },
  ]
  const toolOptions = [
    {
      value: 'select' as const,
      title: 'Select and adjust boxes',
      ariaLabel: 'Select',
      label: (
        <>
          <MousePointer2 size={13} /> Select
        </>
      ),
    },
    {
      value: 'draw' as const,
      title: 'Drag on the sheet to add a box',
      ariaLabel: 'Draw',
      label: (
        <>
          <Scissors size={13} /> Draw
        </>
      ),
    },
  ]

  if (openTile) {
    return (
      <div className="flex h-full min-h-0 shrink-0 animate-in-fade">
        <IconStudio
          tile={openTile}
          image={image}
          background={background}
          index={openIndex}
          total={tiles.length}
          onBack={() => setOpenId(null)}
          onStep={step}
        />
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 shrink-0 animate-in-fade">
      <SheetControls source={source} {...controlProps} />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* ---------------------------------------------- toolbar (desktop) */}
        <StudioDesktopToolbar>
          <Segmented<View> ariaLabel="View" value={view} onChange={setView} options={viewOptions} />
          {view === 'sheet' ? (
            <Segmented<'select' | 'draw'>
              ariaLabel="Box tool"
              value={draw ? 'draw' : 'select'}
              onChange={(v) => setDraw(v === 'draw')}
              options={toolOptions}
            />
          ) : (
            <Segmented<'traced' | 'source'>
              ariaLabel="Show"
              value={showTraced ? 'traced' : 'source'}
              onChange={(v) => setShowTraced(v === 'traced')}
              options={[
                { value: 'traced', label: 'Traced' },
                { value: 'source', label: 'Source' },
              ]}
            />
          )}

          <div className="ml-auto flex items-center gap-2">
            {view === 'sheet' && <ZoomControls pz={pz} />}
            <CheckerToggle />
            <span className="h-5 w-px bg-line" aria-hidden />
            {!running && !done && counts.files > 0 && (
              <Tooltip label={zipLabel}>
                <Button
                  variant="secondary"
                  className="h-8 px-2.5 text-xs xl:px-3"
                  icon={exporting ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                  aria-label={zipLabel}
                  aria-disabled={exporting}
                  onClick={() => void onExport()}
                >
                  <span className="hidden xl:inline">{zipLabel}</span>
                </Button>
              </Tooltip>
            )}
            <Button
              variant={running ? 'secondary' : 'primary'}
              className="h-8 px-3 text-xs"
              icon={nextIcon(13)}
              disabled={!running && (done ? counts.files === 0 : counts.included === 0)}
              aria-disabled={done && exporting}
              onClick={nextStep}
            >
              {running ? (
                'Stop'
              ) : done ? (
                exporting ? (
                  'Zipping…'
                ) : (
                  zipLabel
                )
              ) : counts.traced === 0 ? (
                traceLabel(counts)
              ) : (
                <>
                  <span className="hidden xl:inline">{traceLabel(counts)}</span>
                  <span className="xl:hidden">{traceLabelShort(counts)}</span>
                </>
              )}
            </Button>
          </div>
        </StudioDesktopToolbar>

        {/* ------------------------------------------------ top strip (mobile) */}
        <StudioTopBar>
          <Segmented<View> ariaLabel="View" value={view} onChange={setView} options={viewOptions} />
          {view === 'sheet' && (
            <Segmented<'select' | 'draw'>
              ariaLabel="Box tool"
              value={draw ? 'draw' : 'select'}
              onChange={(v) => setDraw(v === 'draw')}
              options={toolOptions}
            />
          )}
          <CheckerToggle />
        </StudioTopBar>

        {/* -------------------------------------------------------- workspace */}
        <div className={`min-h-0 flex-1 ${view === 'icons' ? 'overflow-y-auto bg-bg' : 'overflow-hidden bg-bg-2'}`}>
          {view === 'sheet' ? (
            <SheetStage
              source={source}
              tiles={tiles}
              selectedId={selectedId}
              pz={pz}
              draw={draw}
              checkerClass={checkerClass}
              onSelect={select}
              onRectChange={setTileRect}
              onCreate={(rect) => addTile(rect)}
              onDelete={removeTile}
              onOpen={open}
            />
          ) : tiles.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <p className="text-sm font-medium text-ink">No icons found on this sheet</p>
              <p className="max-w-sm text-balance text-xs leading-relaxed text-muted">
                Lower the ink threshold if the art is faint, or switch the split to <strong>Grid</strong> and set how
                many rows and columns the sheet has. You can also draw boxes yourself in the <strong>Sheet</strong>{' '}
                view.
              </p>
              <Button
                variant="secondary"
                className="h-9 px-3 text-xs"
                icon={<Scissors size={14} />}
                onClick={() => {
                  setView('sheet')
                  setDraw(true)
                }}
              >
                Draw boxes
              </Button>
            </div>
          ) : (
            <IconGrid
              image={image}
              background={background}
              tiles={tiles}
              naming={naming}
              checkerClass={checkerClass}
              showTraced={showTraced}
              onOpen={open}
              onToggleInclude={(id, included) => updateTile(id, { included })}
              onRename={(id, name) => updateTile(id, { name, renamed: true })}
            />
          )}
        </div>

        {/* ------------------------------------------------ status (desktop) */}
        <footer className="hidden h-9 shrink-0 items-center gap-4 border-t border-line bg-surface px-3 font-mono text-xs tabular-nums text-muted lg:flex">
          <span className="flex shrink-0 items-center gap-2">
            {tiles.length} {tiles.length === 1 ? 'box' : 'boxes'} · {counts.included} included · {counts.traced} traced
            {failed > 0 && (
              <>
                <span className="text-bad">· {failed} failed</span>
                {/* One link for the batch, not one per tile: a sheet's failures
                    are usually the same failure repeated. */}
                <ReportFailureLink
                  what="the icon sheet"
                  error={firstFailure ?? new Error('Trace failed')}
                  className="text-bad"
                />
              </>
            )}
          </span>
          {running && (
            <span className="flex shrink-0 items-center gap-1.5 text-accent">
              <Loader2 size={12} className="animate-spin" />
              Tracing…
            </span>
          )}
          <LegalLinksInline className="mx-auto shrink-0" />
          <span className="hidden truncate xl:block">
            {view === 'sheet'
              ? draw
                ? 'Drag on the sheet to add a box'
                : 'Drag a box or its corners · double-click to open'
              : tiles.length > 0 && 'Click an icon to open it'}
          </span>
        </footer>

        {/* ----------------------------------------------- action bar (mobile) */}
        <StudioActionBar>
          <Button
            variant="secondary"
            className="h-10"
            icon={<SlidersHorizontal size={16} />}
            onClick={() => setControlsOpen(true)}
          >
            Settings
          </Button>
          <div className="flex-1" />
          {done && (
            <Button
              variant="secondary"
              className="h-10 whitespace-nowrap px-3"
              disabled={counts.retraceable === 0}
              onClick={() => void traceAll()}
            >
              {traceLabelShort(counts)}
            </Button>
          )}
          {!running && !done && counts.files > 0 && (
            <Tooltip label={zipLabel}>
              <Button
                variant="secondary"
                className="h-10 w-10 px-0"
                aria-label={zipLabel}
                aria-disabled={exporting}
                icon={exporting ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                onClick={() => void onExport()}
              />
            </Tooltip>
          )}
          <Button
            variant={running ? 'secondary' : 'primary'}
            className="h-10 whitespace-nowrap px-3"
            aria-label={done ? zipLabel : undefined}
            icon={nextIcon(15)}
            disabled={!running && (done ? counts.files === 0 : counts.included === 0)}
            aria-disabled={done && exporting}
            onClick={nextStep}
          >
            {running ? 'Stop' : done ? 'Download' : traceLabelShort(counts)}
          </Button>
        </StudioActionBar>
      </div>

      <Sheet
        open={controlsOpen}
        onClose={() => setControlsOpen(false)}
        title="Sheet settings"
        side="bottom"
        hideFrom="lg"
      >
        <SheetControlsBody source={source} {...controlProps} />
      </Sheet>

      <input
        ref={replaceInput}
        type="file"
        accept="image/*,.svg"
        className="hidden"
        onChange={(e) => {
          void onReplaceFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />
    </div>
  )
}
