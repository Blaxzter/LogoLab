// Main-thread client for the trace worker: a drop-in async replacement for
// traceImage() that runs the pipeline off-thread so the UI stays responsive.
// One worker per call; aborting, and what happens when the worker fails, are
// runWorkerJob's (lib/worker/workerJob.ts).

import type { EditableDoc } from '../path/types'
import type { VectorizeOptions } from '../../types'
import type { TraceProgress } from './types'
import type { StageAnalysis } from './explainStages.ts'
import { runWorkerJob } from '../worker/workerJob.ts'

/** True when this environment can run the trace off the main thread (the tracer is
 *  pure JS, so any environment with Web Workers). `options` is currently unused. */
export function canTraceOffThread(options: VectorizeOptions): boolean {
  void options
  return typeof Worker !== 'undefined'
}

/** The job, with a copy of the pixels to transfer: the caller's ImageData stays valid. */
function request(type: 'trace' | 'analyze', imageData: ImageData, options: VectorizeOptions) {
  const data = new Uint8ClampedArray(imageData.data)
  return {
    message: { type, image: { width: imageData.width, height: imageData.height, data }, options },
    transfer: [data.buffer],
  }
}

type TraceMessage =
  | { type: 'progress'; progress: TraceProgress }
  | {
      type: 'result'
      doc: EditableDoc
      preMergeLabels?: Int32Array
      preMergeWidth?: number
      preMergeHeight?: number
    }

export function traceImageOffThread(
  imageData: ImageData,
  options: VectorizeOptions,
  onProgress?: (p: TraceProgress) => void,
  signal?: AbortSignal,
  onPreMerge?: (pm: { labels: Int32Array; width: number; height: number }) => void,
): Promise<EditableDoc> {
  return runWorkerJob<EditableDoc, TraceMessage>({
    label: 'Trace worker',
    create: (Worker) => new Worker(new URL('./trace.worker.ts', import.meta.url), { type: 'module' }),
    request: () => request('trace', imageData, options),
    read: (msg) => {
      if (msg.type === 'progress') {
        onProgress?.(msg.progress)
        return null
      }
      if (msg.preMergeLabels && msg.preMergeWidth && msg.preMergeHeight) {
        onPreMerge?.({ labels: msg.preMergeLabels, width: msg.preMergeWidth, height: msg.preMergeHeight })
      }
      return { result: msg.doc }
    },
    signal,
  })
}

/** Stage visualisations + result for the "How it works" explainer (off-thread, explainStages.ts). */
export type OffThreadAnalysis = StageAnalysis

/**
 * Run the pipeline + intermediate stages off-thread for the explainer, so it
 * doesn't freeze the UI.
 */
export function analyzeImageOffThread(
  imageData: ImageData,
  options: VectorizeOptions,
  signal?: AbortSignal,
): Promise<OffThreadAnalysis> {
  return runWorkerJob<OffThreadAnalysis, OffThreadAnalysis>({
    label: 'Analyze worker',
    create: (Worker) => new Worker(new URL('./trace.worker.ts', import.meta.url), { type: 'module' }),
    request: () => request('analyze', imageData, options),
    read: (msg) => ({ result: msg }),
    signal,
  })
}
