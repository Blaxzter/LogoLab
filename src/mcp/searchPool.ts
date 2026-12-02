// The search's candidates, traced side by side (issue #70).
//
// `search` traces every way the request leaves open — mono, flat, gradients — and
// they do not depend on one another, so each one goes to its own worker thread and
// the search costs about its slowest candidate instead of their sum. The worker runs
// the very same `runCandidate` (searchWorker.ts), so a candidate is byte-identical
// wherever it ran; `test/mcp-search.test.ts` holds both ways to that.
//
// Three things that are easy to undo:
//
//  * A worker is REF'd only while it holds a job. Idle, it is unref'd so the MCP
//    server and `logolab call` exit when their work is done; unref'd while busy, a
//    one-shot `call` would exit with the candidates still in flight. The first unref
//    comes after the listeners are attached, or attaching them refs it again.
//  * A job carries `DEFAULT_PLANAR_FIT`. It is the one module-level default anything
//    mutates (the benchmark's `--fit`), and a worker loads its own copy of the
//    module — without it a `--fit` run would measure the unpatched fit on every
//    searched case and say nothing about it.
//  * A worker that DIES is not a candidate that failed. Its job rejects with
//    `SearchWorkerDied`, the caller traces that candidate in-thread instead (and
//    says so on stderr), and the next job gets a new worker — so a worker that cannot
//    even start (a packaging slip in the published build) costs the speed-up, never
//    the search. A candidate that THROWS is still dropped, as it always was.

import { availableParallelism } from 'node:os'
import { Worker } from 'node:worker_threads'
import { DEFAULT_PLANAR_FIT } from '../lib/trace/planarFit/options.ts'
import type { PlanarFitOptions } from '../lib/trace/planarFit/options.ts'
import type { CandidateId } from '../lib/traceInput/bestSettings.ts'
import type { LoadedSource } from './image.ts'
import type { CandidateRun, TraceRequest } from './trace.ts'

/** One candidate to trace, as posted to a worker. */
export interface CandidateJob {
  src: LoadedSource
  req: TraceRequest
  id: CandidateId
  maxDim?: number
  /** The main thread's planar fit defaults, applied in the worker before it traces. */
  fit: PlanarFitOptions
}

/** The worker went away (crashed, could not load, was terminated) before it answered. */
export class SearchWorkerDied extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SearchWorkerDied'
  }
}

export type JobReply = { seq: number; ok: true; run: CandidateRun } | { seq: number; ok: false; error: string }

/**
 * At most this many candidates trace at once. A search has three at most, and the
 * cap is the core count so a small machine is not oversubscribed. `LOGOLAB_SEARCH_THREADS`
 * overrides it — `1` runs the candidates one after another in this thread, as before
 * — for a benchmark that already runs one process per core.
 */
export function searchThreads(candidates: number): number {
  const env = process.env.LOGOLAB_SEARCH_THREADS
  const asked = env != null && env.trim() !== '' ? Number.parseInt(env, 10) : Number.NaN
  const cap = Number.isFinite(asked) && asked >= 0 ? asked : availableParallelism()
  return Math.max(1, Math.min(candidates, cap))
}

/** The worker entry beside this file: `.ts` from a checkout, `.js` in the published package. */
function workerUrl(): URL {
  const url = new URL('./searchWorker.ts', import.meta.url)
  if (!import.meta.url.endsWith('.ts')) url.pathname = url.pathname.replace(/\.ts$/, '.js')
  return url
}

interface Slot {
  worker: Worker
  /**
   * Taken by a job. Set the moment `acquire` hands the slot out, not when the job is
   * posted: two candidates acquire in the same tick, and the second must not be handed
   * the worker the first is about to post to (its promise would never settle).
   */
  busy: boolean
  /** The job it holds: settle it when the worker answers, or dies. */
  pending: { seq: number; resolve: (r: CandidateRun) => void; reject: (e: Error) => void } | null
  /** Ends the worker once it has sat idle for `IDLE_MS` (unref'd: it never holds the process). */
  reaper: ReturnType<typeof setTimeout> | null
}

/**
 * How long an idle worker is kept. A worker that has traced holds ~100 MB the MCP
 * server would otherwise carry between calls; a batch of calls comes seconds apart,
 * and a worker that was let go costs ~0.2 s to start again.
 */
export const IDLE_MS = 60_000
let idleMs = IDLE_MS

const slots: Slot[] = []
const waiting: Array<() => void> = []
let seqNo = 0

function spawn(): Slot {
  const worker = new Worker(workerUrl())
  const slot: Slot = { worker, busy: false, pending: null, reaper: null }
  // 'error' and 'exit' both arrive for one crash, and a closed pool has already let go
  // of the slot: whichever comes first settles the job, the rest find nothing to do.
  const fail = (err: Error): void => {
    if (slot.reaper) clearTimeout(slot.reaper)
    const i = slots.indexOf(slot)
    if (i >= 0) slots.splice(i, 1)
    slot.busy = true
    const p = slot.pending
    slot.pending = null
    p?.reject(err)
    waiting.shift()?.()
  }
  worker.on('message', (msg: JobReply) => {
    const p = slot.pending
    if (!p || p.seq !== msg.seq) return
    slot.pending = null
    if (msg.ok) p.resolve(msg.run)
    else p.reject(new Error(msg.error))
    release(slot)
  })
  worker.on('error', (e: Error) => fail(new SearchWorkerDied(`search worker failed: ${e.message}`)))
  // A reply that cannot be deserialized never arrives as a 'message': without this the
  // job would wait for ever, holding the process open. The worker is ended, so its
  // 'exit' finds the slot already let go.
  worker.on('messageerror', (e: Error) => {
    fail(new SearchWorkerDied(`search worker's reply could not be read: ${e.message}`))
    void worker.terminate()
  })
  worker.on('exit', (code) => fail(new SearchWorkerDied(`search worker exited (code ${code})`)))
  // AFTER the listeners: adding a 'message' listener refs the worker again, and a
  // warmed worker the search ends up not needing would then hold the process open.
  worker.unref()
  slots.push(slot)
  idle(slot)
  return slot
}

/** The job is done: the worker no longer holds the process, and the next job may take it. */
function release(slot: Slot): void {
  slot.busy = false
  slot.worker.unref()
  idle(slot)
  waiting.shift()?.()
}

/** The slot is free: let its worker go if nothing takes it within `IDLE_MS`. */
function idle(slot: Slot): void {
  if (slot.reaper) clearTimeout(slot.reaper)
  slot.reaper = setTimeout(() => {
    slot.reaper = null
    if (slot.busy) return
    const i = slots.indexOf(slot)
    if (i >= 0) slots.splice(i, 1)
    slot.busy = true
    void slot.worker.terminate()
  }, idleMs)
  slot.reaper.unref()
}

/** A free worker: an idle one, a new one while under `limit`, else the next to come free. */
async function acquire(limit: number): Promise<Slot> {
  for (;;) {
    const slot = slots.find((s) => !s.busy) ?? (slots.length < limit ? spawn() : null)
    if (slot) {
      slot.busy = true
      if (slot.reaper) clearTimeout(slot.reaper)
      slot.reaper = null
      return slot
    }
    await new Promise<void>((r) => waiting.push(r))
  }
}

/**
 * Start up to `limit` workers now, so they load the tracer (~0.2 s from a checkout)
 * while the main thread is still planning, instead of after.
 */
export function warmSearchPool(limit: number): void {
  while (slots.length < limit) spawn()
}

/** Trace one candidate on a worker thread, with at most `limit` workers busy at once. */
export async function runCandidateOffThread(
  src: LoadedSource,
  req: TraceRequest,
  id: CandidateId,
  maxDim: number | undefined,
  limit: number,
): Promise<CandidateRun> {
  const slot = await acquire(limit)
  // It died between being handed out and now: nobody would ever answer this job.
  if (!slots.includes(slot)) throw new SearchWorkerDied('search worker exited before its job was posted')
  const seq = ++seqNo
  const job: CandidateJob = { src, req, id, maxDim, fit: { ...DEFAULT_PLANAR_FIT } }
  return new Promise<CandidateRun>((resolve, reject) => {
    slot.pending = { seq, resolve, reject }
    slot.worker.ref()
    try {
      slot.worker.postMessage({ seq, job })
    } catch (e) {
      // The job could not be cloned, so nothing was posted and the worker is free again.
      // The candidate can still be traced in-thread, where nothing is cloned.
      slot.pending = null
      release(slot)
      reject(new SearchWorkerDied(`search job could not be posted: ${e instanceof Error ? e.message : String(e)}`))
    }
  })
}

/** Workers alive now, busy or idle (tests). */
export function searchPoolSize(): number {
  return slots.length
}

/** Change how long an idle worker is kept, from the next time one goes idle (tests). */
export function setSearchIdleMs(ms: number): void {
  idleMs = ms
}

/** Stop every worker (tests; a server shutting down needs nothing, they are unref'd). */
export async function closeSearchPool(): Promise<void> {
  const all = slots.splice(0)
  for (const s of all) if (s.reaper) clearTimeout(s.reaper)
  await Promise.all(all.map((s) => s.worker.terminate()))
}
