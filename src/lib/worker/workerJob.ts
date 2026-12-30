// One job in one Web Worker: started, answered, terminated. Shared by the trace, analyze and
// score clients, so a worker that fails is handled and named the same way everywhere.
//
// One worker per job on purpose: aborting is `terminate()`, which is instant, and no state
// survives from one job to the next.
//
// The failure this file exists for: a worker whose SCRIPT does not load fires a plain `error`
// event with no message at all. Dropped connection, a 404, the host's HTML fallback in place of
// a file an older deploy had, a content security policy: all the same event (measured in Chrome,
// docs/vectorization-benchmarks.md §52). So on that event the script is fetched once by hand to
// see which it was, and what can pass is tried again.

/**
 * - `unreachable`: the script could not be downloaded, several times over.
 * - `outdated`: the server answers, but has no such script any more (a newer build is live).
 * - `blocked`: the script is there and the worker still does not start.
 * - `memory`: an allocation failed inside the job.
 * - `unreadable`: a message could not be deserialized (`messageerror`).
 * - `threw`: the job's own code failed; the message is the thrown one.
 */
export type WorkerFailureKind = 'unreachable' | 'outdated' | 'blocked' | 'memory' | 'unreadable' | 'threw'

export class WorkerFailure extends Error {
  readonly kind: WorkerFailureKind
  constructor(kind: WorkerFailureKind, message: string) {
    super(message)
    this.name = 'WorkerFailure'
    this.kind = kind
  }
}

/** What a worker posts when its job fails. `name` and `stack` are the thrown error's own. */
export interface WorkerErrorMessage {
  type: 'error'
  name?: string
  message: string
  stack?: string
}

/** For the worker's side: the message that reports a caught error to `runWorkerJob`. */
export function workerError(err: unknown): WorkerErrorMessage {
  return err instanceof Error
    ? { type: 'error', name: err.name, message: err.message, stack: err.stack }
    : { type: 'error', message: String(err) }
}

type WorkerConstructor = new (url: string | URL, options?: WorkerOptions) => Worker

export interface WorkerJob<T, M> {
  /** For messages: `Trace worker`. */
  label: string
  /**
   * Creates the worker with the constructor it is GIVEN. Name the parameter `Worker` and keep
   * `new Worker(new URL('./x.worker.ts', import.meta.url), …)` literal: that text is what the
   * bundler looks for. Being given the constructor is how the script's built URL is learned.
   */
  create: (Worker: WorkerConstructor) => Worker
  /** Called once per attempt: a transferred buffer is gone after the first. */
  request: () => { message: unknown; transfer: Transferable[] }
  /** Reads one message: the result to finish with, or null to keep listening (progress). */
  read: (message: M) => { result: T } | null
  signal?: AbortSignal
}

/** Waits before the second and third attempt. The list's length is what bounds the retries. */
export const RETRY_DELAYS_MS: readonly number[] = [400, 1500]

/** How long the check of the script may take before it counts as unreachable. */
const INSPECT_TIMEOUT_MS = 10_000

/** Internal: the worker's script did not load. Never leaves `runWorkerJob`. */
class ScriptNotLoaded extends Error {
  readonly url: string
  constructor(url: string) {
    super('script not loaded')
    this.url = url
  }
}

const aborted = () => new DOMException('Aborted', 'AbortError')

/** Chrome "Array buffer allocation failed", Firefox and Safari "out of memory". Not "Invalid
 *  typed array length", which is as often a bug in the caller. */
const isMemoryMessage = (text: string) => /allocation failed|out of memory|allocation size overflow/i.test(text)

function jobError(label: string, { name, message, stack }: Omit<WorkerErrorMessage, 'type'>): WorkerFailure {
  if (isMemoryMessage(message)) return new WorkerFailure('memory', `${label} ran out of memory: ${message}`)
  const err = new WorkerFailure('threw', message || `${label} failed without a message`)
  // The report should read as the error that was thrown, where it was thrown.
  if (name) err.name = name
  if (stack) err.stack = stack
  return err
}

function attempt<T, M>(job: WorkerJob<T, M>): Promise<T> {
  const { label, signal } = job
  return new Promise<T>((resolve, reject) => {
    let url = ''
    let answered = false
    // A function, not an arrow: it is called with `new`, and returns the real worker.
    function Recording(scriptUrl: string | URL, options?: WorkerOptions) {
      url = String(scriptUrl)
      return new Worker(scriptUrl, options)
    }
    let worker: Worker
    try {
      worker = job.create(Recording as unknown as WorkerConstructor)
    } catch (err) {
      reject(new WorkerFailure('blocked', `${label} could not be created: ${String(err)}`))
      return
    }
    const finish = (settle: () => void) => {
      worker.terminate()
      signal?.removeEventListener('abort', onAbort)
      settle()
    }
    const onAbort = () => finish(() => reject(aborted()))
    signal?.addEventListener('abort', onAbort)

    worker.onmessage = (e: MessageEvent) => {
      answered = true
      const message = e.data as { type?: string }
      if (message.type === 'error') {
        finish(() => reject(jobError(label, message as WorkerErrorMessage)))
        return
      }
      const read = job.read(message as M)
      if (read) finish(() => resolve(read.result))
    }
    worker.onmessageerror = () =>
      finish(() => reject(new WorkerFailure('unreadable', `${label} sent an answer the browser could not read`)))
    worker.onerror = (e) => {
      if (e.message) finish(() => reject(jobError(label, { message: e.message.replace(/^Uncaught /, '') })))
      else if (answered) finish(() => reject(jobError(label, { message: '' })))
      else finish(() => reject(new ScriptNotLoaded(url)))
    }

    try {
      const { message, transfer } = job.request()
      worker.postMessage(message, transfer)
    } catch (err) {
      finish(() => reject(jobError(label, workerError(err))))
    }
  })
}

/** What the script's URL answers now: is it still a script? `detail` is for the report. */
async function inspect(
  url: string,
  signal?: AbortSignal,
): Promise<{ found: 'script' | 'gone' | 'unreachable'; detail: string }> {
  const controller = new AbortController()
  const stop = () => controller.abort()
  signal?.addEventListener('abort', stop)
  const timer = setTimeout(stop, INSPECT_TIMEOUT_MS)
  try {
    // `reload` replaces a bad copy in the HTTP cache. The body is read to the end because a
    // download that breaks off halfway is a dropped connection too.
    const res = await fetch(url, { cache: 'reload', signal: controller.signal })
    const type = res.headers.get('content-type') ?? 'no content type'
    await res.arrayBuffer()
    const detail = `answered ${res.status} ${type}`
    if (res.status === 404 || res.status === 410) return { found: 'gone', detail }
    if (!res.ok) return { found: 'unreachable', detail }
    // A single-page host answers a file it does not have with 200 and the app's HTML.
    return { found: /^text\/html/i.test(type) ? 'gone' : 'script', detail }
  } catch (err) {
    return {
      found: 'unreachable',
      detail: `could not be fetched (${err instanceof Error ? err.message : String(err)})`,
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(aborted())
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort)
  })
}

/** The state a report needs to tell the load failures apart. No query, no origin: just the file. */
function circumstances(url: string): { file: string; state: string } {
  const online = typeof navigator === 'undefined' ? undefined : navigator.onLine
  const controlled = typeof navigator === 'undefined' ? false : Boolean(navigator.serviceWorker?.controller)
  return {
    file: url.replace(/[?#].*$/, '').replace(/^.*\//, '') || 'its script',
    state: `browser ${online === false ? 'offline' : 'online'}, service worker ${controlled ? 'active' : 'none'}`,
  }
}

/**
 * Run a job. Rejects with an `AbortError` as soon as `signal` fires, wherever it is (in the
 * worker, waiting to retry, checking the script), and otherwise with a `WorkerFailure`.
 *
 * Only a script that did not load is retried, at most `RETRY_DELAYS_MS.length` times: a job that
 * ran and failed would fail the same way again. A script the server no longer has is not
 * retried either; only a reload gets the page a build that exists.
 */
export async function runWorkerJob<T, M>(job: WorkerJob<T, M>): Promise<T> {
  const { label, signal } = job
  for (let tries = 1; ; tries++) {
    if (signal?.aborted) throw aborted()
    try {
      return await attempt(job)
    } catch (err) {
      if (!(err instanceof ScriptNotLoaded)) throw err
      const { found, detail } = await inspect(err.url, signal)
      if (signal?.aborted) throw aborted()
      if (found === 'gone' || tries > RETRY_DELAYS_MS.length) {
        const kind = found === 'gone' ? 'outdated' : found === 'script' ? 'blocked' : 'unreachable'
        const { file, state } = circumstances(err.url)
        const count = `${tries} ${tries === 1 ? 'try' : 'tries'}`
        throw new WorkerFailure(kind, `${label} did not start (${kind}): ${file} ${detail}; ${count}, ${state}`)
      }
      // The script is there now, so whatever was in the way has passed: no reason to wait.
      if (found !== 'script') await pause(RETRY_DELAYS_MS[tries - 1], signal)
    }
  }
}
