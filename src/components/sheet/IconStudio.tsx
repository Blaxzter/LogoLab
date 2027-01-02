// One icon of the sheet, in the real vectorizer.
//
// No fork and no second tracer: this crops the tile to its own image and hands it
// to `VectorizeStudio` with a different source, a different Apply, and its own
// trace parameters. Everything the studio can do to a logo — node editing,
// markers, palette, undo — it does here to one icon of the sheet.
//
// The bar above it says which icon is open and moves between icons. It is not in
// the studio's toolbar, which has no room left for it on a laptop.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, ImageDown, Loader2 } from '../ui/icons'
import { useNavigate } from 'react-router-dom'
import { VectorizeStudio, type VectorizeSource } from '../vectorize/VectorizeStudio'
import { Tooltip } from '../ui/Tooltip'
import { canvasToBlob, imageDataToCanvas } from '../../lib/image'
import { notify } from '../../lib/notice'
import { cropTile, exportName, toImageData, type ImageDataLike, type Rect, type SheetBackground } from '../../lib/sheet'
import { planTileBase } from '../../lib/sheet/plan'
import { planTileTrace, tileTraceInput } from '../../lib/sheet/traceTile'
import { serializeTrace } from '../../lib/path/model'
import { useStore } from '../../state/store'
import { useSheetStore, type SheetIcon } from '../../state/sheetStore'
import type { EditableDoc } from '../../lib/path/types'
import type { VectorizeOptions } from '../../types'
import { trackDocs, trackOptions } from './iconEdits'

/** How long the studio's live edits settle before they are written back. */
const SYNC_MS = 350

export interface IconStudioProps {
  tile: SheetIcon
  image: ImageDataLike
  background: SheetBackground | null
  index: number
  total: number
  onBack: () => void
  onStep: (delta: number) => void
}

const cutTile = (image: ImageDataLike, rect: Rect, background: SheetBackground | null) =>
  cropTile(
    image,
    rect,
    background && !background.transparent ? { r: background.r, g: background.g, b: background.b, a: 255 } : null,
  )

export function IconStudio({ tile, image, background, index, total, onBack, onStep }: IconStudioProps) {
  const navigate = useNavigate()
  const naming = useSheetStore((s) => s.naming)
  /** What this icon's files are called — the sheet's prefix and suffix included. */
  const fileStem = exportName(tile.name, naming.prefix, naming.suffix)

  // The card that was clicked is gone, and the focus with it.
  const backRef = useRef<HTMLButtonElement>(null)
  useEffect(() => backRef.current?.focus({ preventScroll: true }), [])

  /** Push this icon into the app's working logo, for the Cleanup / Export tabs. */
  const sendToLogo = async () => {
    const pixels = cutTile(image, tile.rect, background)
    const blob = await canvasToBlob(imageDataToCanvas(toImageData(pixels)), 'image/png')
    const url = URL.createObjectURL(blob)
    const { logo, clearLogo, setLogo } = useStore.getState()
    const undo = clearLogo()
    setLogo({
      src: url,
      originalSrc: url,
      fileName: `${fileStem}.png`,
      mime: 'image/png',
      isSvg: false,
      svgText: null,
      naturalWidth: pixels.width,
      naturalHeight: pixels.height,
    })
    // Offered for an untouched logo too: on this tab nobody expects to lose one.
    if (logo.src) notify({ id: 'logo', message: 'Logo replaced by this icon.', action: { label: 'Undo', run: undo } })
    navigate('/cleanup')
  }

  return (
    <div className="flex h-full w-full min-w-0 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-surface px-2 lg:px-3">
        <button
          ref={backRef}
          type="button"
          onClick={onBack}
          className="btn btn-ghost h-8 shrink-0 gap-1.5 px-2 text-xs"
        >
          <ArrowLeft size={14} />
          All icons
        </button>
        <span className="h-5 w-px shrink-0 bg-line" aria-hidden />
        <div className="flex shrink-0 items-center">
          <Tooltip label="Previous icon" side="bottom">
            <button
              type="button"
              onClick={() => onStep(-1)}
              disabled={total < 2}
              aria-label="Previous icon"
              className="btn btn-ghost h-8 w-8 px-0"
            >
              <ChevronLeft size={15} />
            </button>
          </Tooltip>
          <span className="min-w-10 px-1 text-center font-mono text-xs tabular-nums text-muted">
            {index + 1}/{total}
          </span>
          <Tooltip label="Next icon" side="bottom">
            <button
              type="button"
              onClick={() => onStep(1)}
              disabled={total < 2}
              aria-label="Next icon"
              className="btn btn-ghost h-8 w-8 px-0"
            >
              <ChevronRight size={15} />
            </button>
          </Tooltip>
        </div>
        <h2 className="min-w-0 truncate text-sm font-medium text-ink">{fileStem}</h2>
        <Tooltip label="Makes this crop of the sheet the logo on the other tabs, and opens Cleanup" side="bottom">
          <button
            type="button"
            onClick={() => void sendToLogo()}
            aria-label="Use as logo"
            className="btn btn-ghost ml-auto h-8 shrink-0 gap-1.5 px-2 text-xs"
          >
            <ImageDown size={15} />
            <span className="hidden sm:inline">Use as logo</span>
          </button>
        </Tooltip>
      </div>
      <div className="min-h-0 flex-1">
        {/* Remounting per tile is deliberate: each icon gets its own undo history,
            its own trace state and its own seeded document. */}
        <IconVectorizer
          key={tile.id}
          tile={tile}
          image={image}
          background={background}
          fileStem={fileStem}
          onBack={onBack}
        />
      </div>
    </div>
  )
}

function IconVectorizer({
  tile,
  image,
  background,
  fileStem,
  onBack,
}: Pick<IconStudioProps, 'tile' | 'image' | 'background' | 'onBack'> & { fileStem: string }) {
  const { traceOptions, colorMode, hiRes, gradientMode, setTileDoc, updateTile } = useSheetStore.getState()

  const pixels = useMemo(() => cutTile(image, tile.rect, background), [image, tile.rect, background])

  /**
   * The studio re-traces whenever a control moves, so it must start from the
   * same pixels the batch used — the enlarged crop. The native crop would
   * re-trace the icon at lower quality as soon as a slider moved.
   */
  // biome-ignore lint/correctness/useExhaustiveDependencies: planned once per opened tile; later control changes must not re-plan it
  const plan = useMemo(
    () =>
      planTileTrace(pixels, tile.opts ?? traceOptions, {
        colorMode: tile.opts ? tile.opts.mode : colorMode,
        gradientMode: tile.opts ? 'flat' : gradientMode,
        background,
        hiRes,
      }),
    [pixels],
  )
  const traceInput = useMemo(() => tileTraceInput(pixels, plan.scale), [pixels, plan.scale])
  /** The color this icon has on the sheet as one ink, also when its trace starts in Color. */
  // biome-ignore lint/correctness/useExhaustiveDependencies: planned once per opened tile, like the plan
  const ink = useMemo(
    () => plan.recolor ?? planTileBase(pixels, traceOptions, { colorMode: 'mono', background }).recolor,
    [pixels, plan],
  )

  // The studio takes its image as a URL (it decodes and re-rasterizes at the
  // trace cap), so the crop is materialized as a blob URL — owned and revoked
  // here, since nothing downstream knows it exists.
  const [source, setSource] = useState<VectorizeSource | null>(null)
  const [cutError, setCutError] = useState<string | null>(null)
  useEffect(() => {
    let url: string | null = null
    let cancelled = false
    void (async () => {
      try {
        // The crop is a plain {width,height,data}; putImageData needs a real
        // ImageData.
        const blob = await canvasToBlob(imageDataToCanvas(toImageData(traceInput)), 'image/png')
        if (cancelled) return
        url = URL.createObjectURL(blob)
        setSource({
          src: url,
          isSvg: false,
          svgText: null,
          naturalWidth: traceInput.width,
          naturalHeight: traceInput.height,
          fileName: `${fileStem}.png`,
        })
      } catch (err) {
        if (!cancelled) setCutError(err instanceof Error ? err.message : 'Could not cut this icon out of the sheet.')
      }
    })()
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [traceInput, fileStem])

  /**
   * The controls must describe the document on screen. The batch decides color
   * vs mono per tile, so open on this tile's resolved options (or, for a tile
   * the batch never reached, on the decision the batch would make).
   */
  const [opened] = useState(() => {
    const options = tile.opts ?? tile.resolved ?? plan.opts
    return {
      doc: tile.doc,
      resolved: tile.resolved,
      options,
      ownOptions: trackOptions(options, tile.opts !== null),
      follow: trackDocs(tile),
    }
  })
  const options = useRef(opened.options)
  const landed = useRef(false)

  // Live node edits fire on every drag frame; writing each one into the sheet
  // store would rebuild the whole tile array per frame. Settle first.
  const syncTimer = useRef<number | null>(null)
  const latest = useRef<(() => void) | null>(null)
  const flush = useCallback(() => {
    if (syncTimer.current !== null) window.clearTimeout(syncTimer.current)
    syncTimer.current = null
    latest.current?.()
    latest.current = null
  }, [])
  const onResult = useCallback(
    (result: { doc: EditableDoc; stats: SheetIcon['stats'] } | null) => {
      if (!result) return
      landed.current = true
      const next = opened.follow(result.doc, options.current.mode === 'mono' ? ink : null)
      if (!next) return
      const resolved = next.fresh ? options.current : opened.resolved
      // Written one path per color whatever the studio's Separate shapes says,
      // like every batch-traced tile (traceTile.ts).
      latest.current = () =>
        setTileDoc(tile.id, { ...next, svg: serializeTrace(next.doc), stats: result.stats, resolved })
      if (syncTimer.current !== null) window.clearTimeout(syncTimer.current)
      syncTimer.current = window.setTimeout(flush, SYNC_MS)
    },
    [opened, ink, setTileDoc, tile.id, flush],
  )
  useEffect(() => flush, [flush])

  const onOptionsChange = useCallback(
    (opts: VectorizeOptions) => {
      options.current = opts
      const own = opened.ownOptions(opts, !opened.doc && !landed.current)
      const now = useSheetStore.getState().tiles.find((t) => t.id === tile.id)
      if (now && now.opts !== own) updateTile(tile.id, { opts: own })
    },
    [opened, updateTile, tile.id],
  )

  if (!source) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted">
        {cutError ? (
          <>
            <p role="alert" className="text-bad">
              {cutError}
            </p>
            <button type="button" onClick={onBack} className="btn btn-secondary h-8 gap-1.5 px-3 text-xs">
              <ArrowLeft size={14} />
              Back to all icons
            </button>
          </>
        ) : (
          <span className="flex items-center gap-2">
            <Loader2 size={16} className="animate-spin text-accent" />
            Cutting the icon…
          </span>
        )}
      </div>
    )
  }

  return (
    <VectorizeStudio
      source={source}
      initialDoc={opened.doc}
      initialOptions={opened.options}
      onOptionsChange={onOptionsChange}
      onResult={onResult}
      monoInk={ink}
      onApply={() => onBack()}
      applyLabel="Done"
      appliedLabel="Saved"
    />
  )
}
