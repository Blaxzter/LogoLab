// A search candidate's worker thread (searchPool.ts): the same `runCandidate` the
// main thread would run, on the job it is posted, and the run posted back.

import { parentPort } from 'node:worker_threads'
import { DEFAULT_PLANAR_FIT } from '../lib/trace/planarFit/options.ts'
import { ensureImageData } from './runtime.ts'
import type { CandidateJob, JobReply } from './searchPool.ts'
import { runCandidate } from './trace.ts'

ensureImageData()

const port = parentPort
if (!port) throw new Error('searchWorker.ts runs as a worker thread (see searchPool.ts)')

// A job that cannot be deserialized has no seq to answer with: end the worker, and the
// pool sees it exit and traces that candidate in-thread.
port.on('messageerror', () => process.exit(1))

port.on('message', async ({ seq, job }: { seq: number; job: CandidateJob }) => {
  Object.assign(DEFAULT_PLANAR_FIT, job.fit)
  let reply: JobReply
  try {
    reply = { seq, ok: true, run: await runCandidate(job.src, job.req, job.id, job.maxDim) }
  } catch (e) {
    reply = { seq, ok: false, error: e instanceof Error ? e.message : String(e) }
  }
  // The raster the candidate was planned on goes back by transfer, not by copy —
  // unless its buffer cannot be transferred (a pooled Buffer slab), then it is copied.
  try {
    port.postMessage(reply, reply.ok ? [reply.run.run.pixels.data.buffer as ArrayBuffer] : [])
  } catch {
    port.postMessage(reply)
  }
})
