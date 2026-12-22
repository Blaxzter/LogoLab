// Explains an empty trace on the canvas, with a one-click fix when there is one.

import { useMemo, type RefObject } from 'react'
import { isPaper } from '../../../lib/path/paper'
import type { EditableDoc } from '../../../lib/path/types'
import type { InkColorMode, InkModePlan } from '../../../lib/traceInput/ink'
import type { VectorizeOptions } from '../../../types'
import type { SetOpts } from './types'
import type { useInkDecision } from './useInkDecision'

export interface EmptyNotice {
  text: string
  action?: { label: string; run: () => void }
}

export function useEmptyNotice({
  busy,
  derivedDoc,
  edited,
  inkPlan,
  monoGuide,
  opts,
  setOpts,
  colorMode,
  setColorMode,
  colorModeRef,
  useMeasuredCut,
  applyInkDecision,
}: {
  busy: boolean
  derivedDoc: EditableDoc | null
  /** Hand edits: an empty document may be what the user made of the trace. */
  edited: boolean
  inkPlan: InkModePlan | null
  monoGuide: ReturnType<typeof useInkDecision>['monoGuide']
  opts: VectorizeOptions
  setOpts: SetOpts
  colorMode: InkColorMode
  setColorMode: (m: InkColorMode) => void
  colorModeRef: RefObject<InkColorMode>
  useMeasuredCut: () => void
  applyInkDecision: (mode: InkColorMode) => void
}) {
  /**
   * The trace came back empty: explain it on the canvas, where the user is
   * looking, with a one-click fix when there is one. The controls already flag
   * dead settings; this covers what slips through.
   */
  // biome-ignore lint/correctness/useExhaustiveDependencies(colorModeRef): a ref, read when the code runs
  // biome-ignore lint/correctness/useExhaustiveDependencies(setColorMode): a state setter, stable
  // biome-ignore lint/correctness/useExhaustiveDependencies(setOpts): a state setter, stable
  return useMemo((): EmptyNotice | null => {
    if (busy || !derivedDoc || edited) return null
    // The paper alone (an opaque ground, `path/paper.ts`) is a blank page, not a trace.
    if (derivedDoc.items.some((it) => !isPaper(it) && !(it.kind === 'raw' && it.inert))) return null

    // Nothing in the source to begin with; no setting recovers that.
    if (inkPlan?.inks === 0) {
      return {
        text: 'This image looks empty. Every pixel matches the background, so there is nothing to trace.',
      }
    }

    // A mono cut with all the ink on the wrong side of it. The probe knows
    // which side works, so the fix is one button rather than an instruction.
    if (opts.mode === 'mono' && monoGuide) {
      const here = opts.invert ? monoGuide.fracOn : monoGuide.fracOff
      const there = opts.invert ? monoGuide.fracOff : monoGuide.fracOn
      // Only where the image reads the other way round: with Invert already right,
      // it is the threshold that is off, and flipping would trace the ground.
      if (here === 0 && there > 0 && inkPlan?.invert !== (opts.invert ?? false)) {
        return {
          text: `This cut selects no pixels, so nothing was traced. Inverted, it would select ${
            there < 0.01 ? (there * 100).toFixed(1) : Math.round(there * 100)
          }% of the visible pixels.`,
          action: {
            label: 'Flip Invert',
            run: () => setOpts((o) => ({ ...o, invert: !o.invert })),
          },
        }
      }
      if (here === 0) {
        return {
          text: 'This threshold selects no pixels, so nothing was traced.',
          action: inkPlan ? { label: `Use the measured cut (${inkPlan.threshold})`, run: useMeasuredCut } : undefined,
        }
      }
    }

    // Everything else: say so plainly rather than guess at a cause.
    return {
      text: 'The trace came back empty. Nothing in the image matched these settings.',
      action:
        colorMode !== 'auto'
          ? {
              label: 'Use what the image reads as',
              run: () => {
                setColorMode('auto')
                colorModeRef.current = 'auto'
                applyInkDecision('auto')
              },
            }
          : undefined,
    }
  }, [
    busy,
    derivedDoc,
    edited,
    inkPlan,
    monoGuide,
    opts.mode,
    opts.invert,
    colorMode,
    useMeasuredCut,
    applyInkDecision,
  ])
}
