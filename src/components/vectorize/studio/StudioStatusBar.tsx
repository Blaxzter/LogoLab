// The desktop status bar: result stats, the ΔE readout, errors and hints.

import type { TraceScore } from '../../../lib/render/scoreOffThread'
import { LegalLinksInline } from '../../legal/LegalFooter'
import { ReportFailureLink } from '../../report/ReportIssue'
import { Tooltip } from '../../ui/Tooltip'
import { count } from './count'
import type { Tool, ViewMode } from './types'

/** Human-readable byte size ('842 B' / '12.4 KB' / '1.20 MB'). */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 2 : 1)} KB`
  return `${(kb / 1024).toFixed(2)} MB`
}

export function StudioStatusBar({
  stats,
  svgBytes,
  svgPaths,
  score,
  setViewMode,
  error,
  failure,
  tool,
}: {
  stats: { paths: number; nodes: number; colors: number } | null
  svgBytes: number
  /** `<path>` elements in the file, which the byte size describes too. */
  svgPaths: number
  score: TraceScore | null
  setViewMode: (v: ViewMode) => void
  error: string | null
  failure: unknown
  tool: Tool
}) {
  return (
    <footer className="@container hidden h-9 shrink-0 items-center gap-4 border-t border-line bg-surface px-3 font-mono text-xs tabular-nums text-muted lg:flex">
      {stats && (
        <span className="shrink-0">
          {count(svgPaths, 'path')} · {count(stats.nodes, 'node')} · {count(stats.colors, 'color')} ·{' '}
          {formatBytes(svgBytes)}
        </span>
      )}
      {/* The accuracy readout. A button because it and the Difference view
          are the same measurement. */}
      {score && (
        <Tooltip
          label={`Average color difference from the original: ${score.meanDeltaE.toFixed(
            2,
          )} ΔE, and 95% of pixels are under ${score.p95DeltaE.toFixed(
            2,
          )}. Below about 2.3 ΔE the eye can't tell two colors apart. Click to see where they differ.`}
        >
          <button
            type="button"
            onClick={() => setViewMode('difference')}
            className="shrink-0 rounded px-1 py-0.5 transition-colors hover:bg-surface-3 hover:text-ink"
          >
            ΔE {score.meanDeltaE.toFixed(2)}
          </button>
        </Tooltip>
      )}
      {error && (
        <span role="alert" className="flex min-w-0 items-center gap-2 text-bad">
          <span className="truncate">{error}</span>
          {failure != null && <ReportFailureLink what="the vectorizer" error={failure} />}
        </span>
      )}
      <LegalLinksInline className="mx-auto shrink-0" />
      {/* Only where all of it fits: a hint cut in half helps nobody. */}
      {!error && (
        <span className="hidden shrink-0 @min-[52rem]:block">
          {tool === 'node' ? (
            <>
              Drag nodes<span className="hidden @min-[64rem]:inline"> · double-click adds one</span> · Del deletes
            </>
          ) : tool === 'mark' ? (
            'Click a marker to remove it'
          ) : (
            'Scroll to zoom · drag to pan'
          )}
        </span>
      )}
    </footer>
  )
}
