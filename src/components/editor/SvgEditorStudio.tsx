// The SVG editor: toolbar + canvas + layers rail + properties rail, over one
// undoable EditableDoc.
//
// This component (through `useEditorModel`) owns the document, the selection
// and the keyboard; the stage owns pointer gestures and the panels own their
// controls. The keyboard lives here rather than on the canvas so shortcuts
// (notably Delete) also work while focus is in the layers list.

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { EditableDoc } from '../../lib/path/types'
import {
  ancestorsOf,
  docWithOnly,
  findItem,
  isGroup,
  isText,
  topLevelSelection,
  walkItems,
} from '../../lib/path/docTree'
import { parseNodeKey, replaceIn } from '../../lib/editor/nodeEdit'
import { insertNode } from '../../lib/path/geometry'
import { downloadVector } from '../../lib/export/download'
import { useExportPrefs } from '../../lib/export/exportPrefs'
import { vectorExportToggles } from '../ui/exportToggles'
import { unsupportedItemCount, type VectorFormat } from '../../lib/export/vectorFormats'
import { EditorStage } from './EditorStage'
import { booleanBase } from '../../lib/editor/booleanOrder'
import type { BooleanOp } from '../../lib/editor/boolean'
import { layerRows, type LayerNumbers } from '../../lib/editor/layerRows'
import { announce } from '../../lib/announce'
import { notify } from '../../lib/notice'
import { useIsMobile, useIsStudioCompact } from '../../hooks/useIsMobile'
import { StudioActionBar } from '../studio/StudioBar'
import { Button } from '../ui/Button'
import { Layers, SlidersHorizontal } from '../ui/icons'
import { Sheet } from '../ui/Sheet'
import { itemLabel, toggleVisible } from './editorDoc'
import { setSelectedNodesKind } from './selectionOps'
import { leadPath, type SameWhat } from '../../lib/editor/paintMatch'
import { pathReach } from '../../lib/editor/simplify'
import { SimplifyPanel } from './studio/SimplifyPanel'
import { ContextMenu } from '../ui/ContextMenu'
import { editorMenu, type EditorAction, type MenuTarget } from './studio/editorMenu'
import type { StageMenuTarget } from './stage/useStageGestures'
import { actionReasons } from './studio/actionReasons'
import { DownloadButton, type DownloadButtonProps } from './studio/DownloadButton'
import { EditorStatusBar } from './studio/EditorStatusBar'
import { EditorToolbar } from './studio/EditorToolbar'
import { LayersPanel, LayersRail, type LayersPanelProps } from './studio/LayersRail'
import { PropertiesPanel, PropertiesRail, type PropertiesPanelProps } from './studio/PropertiesRail'
import { canPaste, selectAllIds, useEditorModel } from './studio/useEditorModel'

export interface SvgEditorStudioProps {
  /** The document to open. */
  initialDoc: EditableDoc
  /** Suggested download name (without extension). */
  fileName?: string
  /** Leave the editor and go back to the intake screen. */
  onClose: () => void
  /**
   * Fires whenever the document changes, including once with the document it
   * opens with.
   *
   * Don't feed edits back through `initialDoc`: that prop re-seeds the history
   * on identity change, which would wipe undo on every edit.
   */
  onChange?: (doc: EditableDoc) => void
}

export function SvgEditorStudio({ initialDoc, fileName = 'drawing', onClose, onChange }: SvgEditorStudioProps) {
  const {
    history,
    undo,
    redo,
    selection,
    setSelection,
    nodeSel,
    setNodeSel,
    tool,
    setTool,
    snap,
    setSnap,
    showGrid,
    setShowGrid,
    penPathId,
    setPenPathId,
    enteredGroupId,
    setEnteredGroupId,
    pz,
    boardView,
    checkerClass,
    previewDoc,
    railDoc,
    commit,
    preview,
    commitLive,
    pickTool,
    box,
    stats,
    buildSvg,
    activePathId,
    text,
    textAs,
    setTextAs,
    simplify,
    ops,
  } = useEditorModel(initialDoc, onChange)

  /* ------------------------------------------------------------ export */

  const [exportPrefs, setExportPref] = useExportPrefs()
  /** The whole drawing, or only the selection when the menu's "Selected … only" is on. */
  const exportDoc = (): EditableDoc =>
    (exportPrefs.selectionOnly && selection.size > 0 ? docWithOnly(previewDoc, selection) : null) ?? previewDoc
  const download = (format: VectorFormat = 'svg') => {
    const d = exportDoc()
    downloadVector(format, d, buildSvg(d), fileName)
  }
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(buildSvg(exportDoc()))
      setCopied(true)
      announce('SVG markup copied.')
    } catch {
      notify({ id: 'editor-copy', tone: 'error', message: 'The browser blocked copying to the clipboard.' })
    }
  }
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])
  const exportToggles = vectorExportToggles(exportPrefs, setExportPref, selection.size > 0, {
    separateShapes: false,
    selectionNoun: 'objects',
  })

  /* -------------------------------------------------------------- drop */

  /** A file is being dragged over the studio. */
  const [dropping, setDropping] = useState(false)
  const dropFile = async (file: File) => {
    const text = /svg/i.test(file.type) || /\.svg$/i.test(file.name) ? await file.text().catch(() => null) : null
    if (text === null) {
      notify({
        id: 'editor-drop',
        tone: 'error',
        message: 'Only SVG files can go into a drawing. Trace a bitmap in Vectorize first.',
      })
    } else if (!ops.pasteText(text)) {
      notify({ id: 'editor-drop', tone: 'error', message: `${file.name} isn’t valid SVG.` })
    }
  }

  /* ------------------------------------------------------------ render */

  // Below `lg` the properties, and on a phone the layers too, open from the bar under the canvas.
  const compact = useIsStudioCompact()
  const phone = useIsMobile()
  const [sheet, setSheet] = useState<'layers' | 'properties' | null>(null)

  const selectedCount = topLevelSelection(previewDoc.items, selection).length

  // Selection counts in a single tree walk (a lookup per id is quadratic after
  // Ctrl+A on a large traced document).
  const sel = useMemo(() => {
    let paths = 0
    let groups = 0
    let clipGroups = 0
    let other = 0
    walkItems(previewDoc.items, (it) => {
      if (!selection.has(it.id)) return
      if (isGroup(it)) {
        groups++
        if (it.clip) clipGroups++
      } else if (it.kind === 'path') paths++
      else other++
    })
    return { paths, groups, clipGroups, other }
  }, [previewDoc.items, selection])

  /** The one path the single-path operations act on, or null. */
  const activePath = useMemo(() => {
    if (!activePathId) return null
    const it = findItem(previewDoc.items, activePathId)
    return it && it.kind === 'path' ? it : null
  }, [activePathId, previewDoc.items])

  /** The text the Text panel shows: the open one, else the first selected. */
  const panelText = useMemo(() => {
    const id =
      text.edit?.id ??
      [...selection].find((s) => {
        const it = findItem(previewDoc.items, s)
        return it && isText(it)
      })
    const it = id ? findItem(previewDoc.items, id) : null
    return it && isText(it) ? it.text : null
  }, [text.edit, selection, previewDoc.items])
  const hasText = useMemo(() => {
    let found = false
    walkItems(previewDoc.items, (it) => {
      if (isText(it) && it.visible) found = true
    })
    return found
  }, [previewDoc.items])

  // The layers list and the base's label number the unnamed layers alike.
  const [layerNumbers] = useState<LayerNumbers>(() => new Map())

  // The boolean base: marked on the canvas and named in the Shape section, so
  // it is never a guess what Subtract cuts from.
  const base = useMemo(() => {
    if (tool !== 'select') return null
    const id = booleanBase(previewDoc, selection)
    if (!id) return null
    const row = layerRows(previewDoc.items, layerNumbers).find((r) => r.item.id === id)
    return { id, label: row ? itemLabel(row.item, row.number) : 'the first shape' }
  }, [tool, previewDoc, selection, layerNumbers])

  /* ------------------------------------------------- hover + context menu */

  // The canvas and the layers list echo each other's hover.
  const [canvasHover, setCanvasHover] = useState<string | null>(null)
  const [railHover, setRailHover] = useState<string | null>(null)

  const [menu, setMenu] = useState<{
    target: MenuTarget
    at: { x: number; y: number }
    segment?: { pathId: string; sub: number; seg: number; t: number }
    rename?: () => void
  } | null>(null)
  const openStageMenu = useCallback((target: StageMenuTarget, at: { x: number; y: number }) => {
    if (target.kind === 'segment') {
      const { kind: _, ...segment } = target
      setMenu({ target: { kind: 'segment' }, at, segment })
    } else setMenu({ target: target.kind === 'items' ? { kind: 'items', from: 'canvas' } : target, at })
  }, [])
  const openRowMenu = useCallback((_id: string, at: { x: number; y: number }, rename: () => void) => {
    setMenu({ target: { kind: 'items', from: 'layers' }, at, rename })
  }, [])

  // What Outline stroke and Simplify would act on, walking into selected groups.
  const reach = useMemo(() => pathReach(previewDoc.items, selection), [previewDoc.items, selection])

  const why = actionReasons({
    // An open Simplify preview is itself a step to take back.
    canUndo: history.canUndo || simplify.view !== null,
    canRedo: history.canRedo || simplify.view !== null,
    selection,
    nodeSel,
    selectedCount,
    sel,
    activePath,
    canPaste: canPaste(),
    hasPaint: leadPath(previewDoc, selection) !== null,
    reach,
  })

  const menuEntries = useMemo(() => {
    if (!menu) return []
    const top = topLevelSelection(previewDoc.items, selection)
    const items = top.map((id) => findItem(previewDoc.items, id))
    const one = items.length === 1 ? items[0] : null
    let hasSelText = false
    for (const it of items) {
      if (!it) continue
      walkItems([it], (c) => {
        if (isText(c)) hasSelText = true
      })
    }
    const nodeKinds = { smooth: 0, corner: 0 }
    for (const k of nodeSel) {
      const ref = parseNodeKey(k)
      const it = findItem(previewDoc.items, ref.itemId)
      const node = it?.kind === 'path' ? it.subPaths[ref.sub]?.nodes[ref.idx] : null
      if (node) nodeKinds[node.kind]++
    }
    return editorMenu(menu.target, {
      why,
      selectedCount: top.length,
      single: !one ? null : isText(one) ? 'text' : isGroup(one) ? 'group' : one.kind === 'path' ? 'path' : 'other',
      hasText: hasSelText,
      allHidden: items.length > 0 && items.every((it) => it && !it.visible),
      enteredGroup: enteredGroupId !== null,
      nodeTool: tool === 'node',
      showGrid,
      snapOn: snap.enabled,
      nodeKinds,
    })
  }, [menu, previewDoc.items, selection, nodeSel, why, enteredGroupId, tool, showGrid, snap.enabled])

  const run = (action: EditorAction) => {
    const top = topLevelSelection(previewDoc.items, selection)
    switch (action) {
      case 'editNodes':
      case 'editText':
        if (top.length === 1) ops.editNodes(top[0])
        break
      case 'enterGroup':
        if (top.length === 1) {
          setEnteredGroupId(top[0])
          setSelection(new Set())
        }
        break
      case 'leaveGroup':
        setEnteredGroupId(null)
        break
      case 'doneNodes':
        ops.exitNodes()
        break
      case 'rename':
        menu?.rename?.()
        break
      case 'toggleHidden': {
        // One undo step for the whole selection, every item to the same state.
        const show = top.every((id) => findItem(previewDoc.items, id)?.visible === false)
        let next = previewDoc
        for (const id of top) {
          if (findItem(next.items, id)?.visible !== show) next = toggleVisible(next, id)
        }
        if (next !== previewDoc) commit(next)
        break
      }
      case 'copy':
        ops.copyToClipboard()
        break
      case 'cut':
        ops.cutToClipboard()
        break
      case 'paste':
        ops.pasteFromClipboard()
        break
      case 'duplicate':
        ops.duplicateSelection()
        break
      case 'delete':
        ops.deleteSelection()
        break
      case 'group':
        ops.doGroup()
        break
      case 'ungroup':
        ops.doUngroup()
        break
      case 'releaseClip':
        ops.doReleaseClip()
        break
      case 'front':
      case 'forward':
      case 'backward':
      case 'back':
        ops.reorder(action)
        break
      case 'flipX':
        ops.flip('x')
        break
      case 'flipY':
        ops.flip('y')
        break
      case 'bool:add':
      case 'bool:subtract':
      case 'bool:intersect':
      case 'bool:xor':
      case 'bool:divide':
        void ops.doBoolean(action.slice(5) as BooleanOp)
        break
      case 'combine':
        ops.doCombine()
        break
      case 'split':
        ops.doSplit()
        break
      case 'reverse':
        ops.doReverse()
        break
      case 'convertText':
        void ops.convertText()
        break
      case 'outlineStroke':
        void ops.doOutlineStroke()
        break
      case 'simplify':
        simplify.begin()
        break
      case 'same:fill':
      case 'same:stroke':
      case 'same:fillStroke':
      case 'same:appearance':
        ops.selectSame(action.slice(5) as SameWhat)
        break
      case 'selectAll':
        setSelection(selectAllIds(previewDoc))
        break
      case 'undo':
        undo()
        break
      case 'redo':
        redo()
        break
      case 'toggleSnap':
        setSnap((v) => ({ ...v, enabled: !v.enabled }))
        break
      case 'toggleGrid':
        setShowGrid((g) => !g)
        break
      case 'smooth':
      case 'corner': {
        const next = setSelectedNodesKind(previewDoc, nodeSel, action)
        if (next) commit(next)
        break
      }
      case 'breakNode':
        ops.doBreak()
        break
      case 'join':
        ops.doJoin()
        break
      case 'addNode': {
        const seg = menu?.segment
        const it = seg ? findItem(previewDoc.items, seg.pathId) : null
        if (seg && it?.kind === 'path') {
          commit({ ...previewDoc, items: replaceIn(previewDoc.items, insertNode(it, seg.sub, seg.seg, seg.t)) })
        }
        break
      }
    }
  }

  const downloadProps: DownloadButtonProps = {
    onDownload: download,
    toggles: exportToggles,
    svgOnlyItems: unsupportedItemCount(previewDoc),
  }
  const layers: LayersPanelProps = {
    railDoc,
    layerNumbers,
    selection,
    why,
    selectRows: ops.selectRows,
    rowToggleVisible: ops.rowToggleVisible,
    rowToggleExpanded: ops.rowToggleExpanded,
    rowRename: ops.rowRename,
    doMove: ops.doMove,
    rowDelete: ops.rowDelete,
    doGroup: ops.doGroup,
    doUngroup: ops.doUngroup,
    reorder: ops.reorder,
    duplicateSelection: ops.duplicateSelection,
    deleteSelection: ops.deleteSelection,
    hoverId: canvasHover,
    onHover: setRailHover,
    onRowMenu: openRowMenu,
  }
  const properties: PropertiesPanelProps = {
    previewDoc,
    selection,
    selectedCount,
    box,
    why,
    commit,
    commitLive,
    setGeometry: ops.setGeometry,
    align: ops.align,
    distribute: ops.distribute,
    flip: ops.flip,
    doReverse: ops.doReverse,
    doSplit: ops.doSplit,
    doCombine: ops.doCombine,
    doOutlineStroke: ops.doOutlineStroke,
    beginSimplify: () => {
      // Its panel and the live preview are on the canvas, under the sheet.
      setSheet(null)
      simplify.begin()
    },
    simplifying: simplify.view !== null,
    doBoolean: ops.doBoolean,
    selectSame: ops.selectSame,
    panelText,
    baseLabel: base?.label ?? null,
    text,
    convertText: ops.convertText,
    doBreak: ops.doBreak,
    doJoin: ops.doJoin,
  }

  return (
    <div
      className="canvas-ui flex h-full min-h-0 w-full shrink-0 flex-col animate-in-fade"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDropping(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false)
      }}
      onDrop={(e) => {
        setDropping(false)
        const file = e.dataTransfer.files[0]
        if (!file) return
        e.preventDefault()
        void dropFile(file)
      }}
    >
      <EditorToolbar
        tool={tool}
        pickTool={pickTool}
        undo={undo}
        redo={redo}
        why={why}
        snap={snap}
        setSnap={setSnap}
        showGrid={showGrid}
        setShowGrid={setShowGrid}
        enteredGroupId={enteredGroupId}
        setEnteredGroupId={setEnteredGroupId}
        pz={pz}
        copy={() => void copy()}
        copied={copied}
        download={compact ? null : downloadProps}
        compact={compact}
        hasText={hasText}
        textAs={textAs}
        setTextAs={setTextAs}
        onClose={onClose}
      />

      {/* Body */}
      <div className="flex min-h-0 flex-1">
        {!phone && <LayersRail {...layers} pathCount={stats.paths} />}

        <div className="relative min-w-0 flex-1 bg-bg">
          <EditorStage
            doc={previewDoc}
            pz={pz}
            boardView={boardView}
            tool={tool}
            selection={selection}
            nodeSel={nodeSel}
            snap={snap}
            showGrid={showGrid}
            checkerClass={checkerClass}
            penPathId={penPathId}
            enteredGroupId={enteredGroupId}
            onEnterGroup={setEnteredGroupId}
            onEditNodes={ops.editNodes}
            onExitNodes={ops.exitNodes}
            text={text}
            baseId={base?.id ?? null}
            undo={undo}
            redo={redo}
            railHoverId={railHover}
            onHoverChange={setCanvasHover}
            onMenu={openStageMenu}
            onSelectionChange={(ids) => {
              setSelection(ids)
              // Keep the selected nodes of shapes that stay selected: shift-adding
              // a second shape in node editing must not drop the first one's.
              setNodeSel((prev) => {
                const kept = [...prev].filter((k) => {
                  const id = parseNodeKey(k).itemId
                  // A node of a path inside a selected group is still in play.
                  return ids.has(id) || ancestorsOf(previewDoc.items, id).some((g) => ids.has(g.id))
                })
                return kept.length === prev.size ? prev : new Set(kept)
              })
            }}
            onNodeSelChange={setNodeSel}
            onDocChange={preview}
            onDocCommit={commit}
            onPenPathChange={setPenPathId}
            onToolDone={() => setTool('select')}
          />
          {dropping && (
            <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-accent bg-accent-soft/80">
              <span className="rounded-lg bg-surface px-3 py-1.5 text-sm font-medium text-ink shadow-sm">
                Drop an SVG to add it to the drawing
              </span>
            </div>
          )}
          {simplify.view && (
            <SimplifyPanel
              view={simplify.view}
              setPercent={simplify.setPercent}
              apply={simplify.apply}
              cancel={simplify.cancel}
            />
          )}
        </div>

        {!compact && <PropertiesRail {...properties} />}
      </div>

      {/* Status */}
      <EditorStatusBar
        stats={stats}
        viewBox={previewDoc.viewBox}
        grow={previewDoc.artboard === 'grow'}
        tool={tool}
        hasSelection={selection.size > 0}
      />

      <StudioActionBar>
        {phone && (
          <Button variant="secondary" className="h-10" icon={<Layers size={16} />} onClick={() => setSheet('layers')}>
            Layers
          </Button>
        )}
        <Button
          variant="secondary"
          className="h-10"
          icon={<SlidersHorizontal size={16} />}
          onClick={() => setSheet('properties')}
        >
          Properties
        </Button>
        <div className="flex-1" />
        <DownloadButton {...downloadProps} large />
      </StudioActionBar>

      {phone && (
        <Sheet
          open={sheet === 'layers'}
          onClose={() => setSheet(null)}
          title="Layers"
          side="bottom"
          hideFrom="md"
          className="pb-safe"
        >
          <LayersPanel {...layers} />
        </Sheet>
      )}
      {compact && (
        <Sheet
          open={sheet === 'properties'}
          onClose={() => setSheet(null)}
          title="Properties"
          side="bottom"
          hideFrom="lg"
        >
          <div className="pb-safe min-h-0 flex-1 overflow-y-auto">
            <PropertiesPanel {...properties} />
          </div>
        </Sheet>
      )}

      {menu && menuEntries.length > 0 && (
        <ContextMenu
          at={menu.at}
          label={menu.target.kind === 'canvas' ? 'Canvas' : menu.target.kind === 'items' ? 'Selection' : 'Nodes'}
          onClose={() => setMenu(null)}
          entries={menuEntries.map((e, i) =>
            e.kind === 'sep'
              ? e
              : {
                  kind: 'item',
                  id: `${e.action}-${i}`,
                  label: e.label,
                  shortcut: e.shortcut,
                  reason: e.reason,
                  danger: e.danger,
                  checked: e.checked,
                  onSelect: () => run(e.action),
                },
          )}
        />
      )}
    </div>
  )
}
