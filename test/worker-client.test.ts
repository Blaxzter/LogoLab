// What the page does when a worker does not do its job.
//
//   node --test test/worker-client.test.ts
//
// Issue #77 was one line, "Error: Trace worker failed", from a phone. It is what the client said
// for an `error` event without a message, and that event is what every browser fires when the
// worker's SCRIPT does not load: dropped connection, a file an older deploy had, a blocked
// worker. The three want different things from the user, and one of them only a second try.
//
// The clients are driven through a fake `Worker` and a fake `fetch`. The events are shaped like
// the ones recorded in Chrome, Firefox and WebKit (docs/vectorization-benchmarks.md §52): a load
// failure is a plain Event with no `message` at all, a throw is one with it.

import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { traceImageOffThread } from '../src/lib/trace/traceOffThread.ts'
import { scoreOffThread } from '../src/lib/render/scoreOffThread.ts'
import type { VectorizeOptions } from '../src/types.ts'
import type { EditableDoc } from '../src/lib/path/types.ts'

type Behaviour = (worker: FakeWorker) => void

class FakeWorker {
  static made: FakeWorker[] = []
  /** What each worker does once it is given its job; the last one repeats. */
  static script: Behaviour[] = []

  url: string
  terminated = false
  posted: { message: { image: { data: Uint8ClampedArray } }; transfer: Transferable[] }[] = []
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: ((e: { message?: string }) => void) | null = null
  onmessageerror: ((e: object) => void) | null = null

  constructor(url: string | URL) {
    this.url = String(url)
    FakeWorker.made.push(this)
  }

  postMessage(message: { image: { data: Uint8ClampedArray } }, transfer: Transferable[]) {
    this.posted.push({ message, transfer })
    const { script, made } = FakeWorker
    const act = script[Math.min(made.length, script.length) - 1]
    queueMicrotask(() => {
      if (!this.terminated) act(this)
    })
  }

  terminate() {
    this.terminated = true
  }
}

const doc = { viewBox: [0, 0, 2, 2], items: [] } as unknown as EditableDoc
const answers: Behaviour = (w) => w.onmessage?.({ data: { type: 'result', doc } })
const doesNotLoad: Behaviour = (w) => w.onerror?.({})
const silent: Behaviour = () => {}

let fetched: string[] = []
/** What the script's URL answers when the page looks. */
let server: (init?: RequestInit) => Promise<Response>
const answering =
  (type: string, status = 200) =>
  async () =>
    new Response('body', { status, headers: { 'Content-Type': type } })
const dropped = async () => {
  throw new TypeError('Failed to fetch')
}

const real = { Worker: globalThis.Worker, fetch: globalThis.fetch }
beforeEach(() => {
  FakeWorker.made = []
  fetched = []
  server = dropped
  globalThis.Worker = FakeWorker as unknown as typeof Worker
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    fetched.push(String(url))
    return server(init)
  }) as typeof fetch
})
afterEach(() => {
  globalThis.Worker = real.Worker
  globalThis.fetch = real.fetch
})

const image = () => ({ width: 2, height: 2, data: new Uint8ClampedArray(16).fill(7) }) as unknown as ImageData
const trace = (signal?: AbortSignal) => traceImageOffThread(image(), {} as VectorizeOptions, undefined, signal)
/** The rejection, or a failed test when the job settles any other way. */
const failure = (job: Promise<unknown>) =>
  job.then(
    () => assert.fail('the job succeeded'),
    (err: Error & { kind?: string }) => err,
  )

test('a trace that works is one worker, terminated, and no extra request', async () => {
  FakeWorker.script = [answers]
  assert.equal(await trace(), doc)
  assert.equal(FakeWorker.made.length, 1)
  assert.equal(FakeWorker.made[0].terminated, true)
  assert.deepEqual(fetched, [])
})

test('a worker script lost to a dropped connection is loaded again', async () => {
  FakeWorker.script = [doesNotLoad, answers]
  server = answering('text/javascript')
  assert.equal(await trace(), doc)
  assert.equal(FakeWorker.made.length, 2)
  assert.equal(fetched[0], FakeWorker.made[0].url, 'the file that was looked at is the one that failed')
  const [first, second] = FakeWorker.made.map((w) => w.posted[0])
  assert.notEqual(second.transfer[0], first.transfer[0], 'the first buffer was transferred away')
  assert.deepEqual([...second.message.image.data], [...image().data])
})

test('…but not for ever: three tries, then the connection is named', async () => {
  FakeWorker.script = [doesNotLoad]
  const err = await failure(trace())
  assert.equal(err.kind, 'unreachable')
  assert.match(err.message, /trace\.worker/)
  assert.match(err.message, /Failed to fetch/)
  assert.equal(FakeWorker.made.length, 3)
  assert.ok(FakeWorker.made.every((w) => w.terminated))
})

test('a script the server no longer has is a new version, not something to retry', async () => {
  FakeWorker.script = [doesNotLoad]
  // The single-page fallback: the app's HTML, status 200, for any missing file.
  server = answering('text/html')
  const spa = await failure(trace())
  assert.equal(spa.kind, 'outdated')
  assert.match(spa.message, /answered 200 text\/html/)
  assert.equal(FakeWorker.made.length, 1, 'only a reload can fix this')

  server = answering('text/plain', 404)
  assert.equal((await failure(trace())).kind, 'outdated')
})

test('a server having a bad moment is not a new version', async () => {
  FakeWorker.script = [doesNotLoad, answers]
  server = answering('text/html', 503)
  assert.equal(await trace(), doc)
})

test('a script that is there and still does not start is blocked', async () => {
  FakeWorker.script = [doesNotLoad]
  server = answering('text/javascript')
  assert.equal((await failure(trace())).kind, 'blocked')
  assert.equal(FakeWorker.made.length, 3)
})

test('a job that threw is reported as thrown, once', async () => {
  const stack = 'TypeError: x is not a function\n    at fit (trace.worker.js:1:2)'
  FakeWorker.script = [
    (w) => w.onmessage?.({ data: { type: 'error', name: 'TypeError', message: 'x is not a function', stack } }),
  ]
  const err = await failure(trace())
  assert.equal(err.name, 'TypeError')
  assert.equal(err.message, 'x is not a function')
  assert.equal(err.stack, stack, 'where it was thrown, not where the page heard about it')
  assert.equal(err.kind, 'threw')

  FakeWorker.script = [(w) => w.onerror?.({ message: 'Uncaught Error: boom' })]
  FakeWorker.made = []
  assert.equal((await failure(trace())).message, 'Error: boom')
  assert.equal(FakeWorker.made.length, 1, 'the same job would throw again')
  assert.deepEqual(fetched, [])
})

test('running out of memory is named, however it arrives', async () => {
  FakeWorker.script = [
    (w) => w.onmessage?.({ data: { type: 'error', name: 'RangeError', message: 'Array buffer allocation failed' } }),
  ]
  assert.equal((await failure(trace())).kind, 'memory')
  FakeWorker.script = [(w) => w.onerror?.({ message: 'Uncaught RangeError: Array buffer allocation failed' })]
  assert.equal((await failure(trace())).kind, 'memory')
  // A bad length is as often a bug as a shortage.
  FakeWorker.script = [(w) => w.onmessage?.({ data: { type: 'error', message: 'Invalid typed array length: -1' } })]
  assert.equal((await failure(trace())).kind, 'threw')
})

test('an answer that cannot be read ends the job instead of hanging it', { timeout: 2000 }, async () => {
  FakeWorker.script = [(w) => w.onmessageerror?.({})]
  assert.equal((await failure(trace())).kind, 'unreadable')
  assert.equal(FakeWorker.made[0].terminated, true)
})

test('a worker that spoke and then died without a message did load', async () => {
  FakeWorker.script = [
    (w) => {
      w.onmessage?.({ data: { type: 'progress', progress: { label: '', fraction: 0 } } })
      w.onerror?.({})
    },
  ]
  assert.equal((await failure(trace())).kind, 'threw')
  assert.equal(FakeWorker.made.length, 1)
})

test('a worker the browser refuses to create is a failure, not a throw into nowhere', async () => {
  globalThis.Worker = class {
    constructor() {
      throw new DOMException('denied', 'SecurityError')
    }
  } as unknown as typeof Worker
  assert.equal((await failure(trace())).kind, 'blocked')
})

/** Abort while the job is in a given phase: it must settle at once and start nothing more. */
async function abortedDuring(phase: () => boolean) {
  const controller = new AbortController()
  const job = failure(trace(controller.signal))
  while (!phase()) await new Promise((r) => setTimeout(r, 1))
  const made = FakeWorker.made.length
  const at = performance.now()
  controller.abort()
  const err = await job
  assert.equal(err.name, 'AbortError')
  assert.ok(performance.now() - at < 100, 'aborting is instant')
  assert.ok(FakeWorker.made.every((w) => w.terminated))
  await new Promise((r) => setTimeout(r, 500)) // past the first retry delay
  assert.equal(FakeWorker.made.length, made, 'nothing starts after an abort')
}

test('stop while it runs', async () => {
  FakeWorker.script = [silent]
  await abortedDuring(() => FakeWorker.made.length === 1)
})

test('stop while the script is being looked at', async () => {
  FakeWorker.script = [doesNotLoad]
  server = (init) =>
    new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
  await abortedDuring(() => fetched.length === 1)
})

test('stop while waiting to try again', async () => {
  FakeWorker.script = [doesNotLoad]
  let answered = false
  server = async () => {
    setTimeout(() => (answered = true), 20)
    return dropped()
  }
  await abortedDuring(() => answered)
})

test('a signal that fired already starts nothing', async () => {
  FakeWorker.script = [answers]
  assert.equal((await failure(trace(AbortSignal.abort()))).name, 'AbortError')
  assert.equal(FakeWorker.made.length, 0)
})

test('the score has the same client', async () => {
  const scored = { meanDeltaE: 1, p95DeltaE: 2, width: 2, height: 2, heat: 0, de: 0, render: 0, source: 0 }
  FakeWorker.script = [doesNotLoad, (w) => w.onmessage?.({ data: { type: 'result', ...scored } })]
  server = answering('text/javascript')
  assert.deepEqual(await scoreOffThread(doc, image(), 1), scored)
  FakeWorker.script = [doesNotLoad]
  server = answering('text/html')
  const err = await failure(scoreOffThread(doc, image(), 1))
  assert.equal(err.kind, 'outdated')
  assert.match(err.message, /fidelity\.worker/)
})
