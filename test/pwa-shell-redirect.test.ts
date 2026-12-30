// The one service-worker bug that takes the whole site down.
//
//   node --test test/pwa-shell-redirect.test.ts
//
// A navigation may only be answered with a response that was not redirected.
// Hand `event.respondWith()` a redirected one and the browser does not fall back
// to the network — it fails the navigation, and the user gets Chrome's "This
// site can't be reached / ERR_FAILED" on every route, for as long as the worker
// is installed.
//
// Which is exactly what shipped. The shell is precached under `/index.html`, and
// the production host (Cloudflare Workers Assets) answers `/index.html` with a
// 307 to `/` to normalise the pretty URL. `cache.add` follows that redirect and
// stores a 200 with `redirected` set, and the navigate branch served it to every
// navigation from then on.
//
// Nothing about that is visible from outside the browser: the origin still
// answers 200 to every URL, the build is green, and the dev server and `vite
// preview` both serve `/index.html` directly, so it reproduces only against a
// host that redirects. Hence this test, which drives the REAL src/pwa/sw.js
// against a fetch that redirects the way production does.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** A response that reports itself as having followed a redirect. */
function redirectedTo(url: string, body: string, type = 'text/html'): Response {
  const response = new Response(body, { status: 200, headers: { 'Content-Type': type } })
  Object.defineProperty(response, 'redirected', { value: true })
  Object.defineProperty(response, 'url', { value: url })
  return response
}

/** Minimum viable CacheStorage: enough of the surface sw.js actually uses. */
class FakeCache {
  entries = new Map<string, Response>()

  fetchImpl: (request: Request) => Promise<Response>

  constructor(fetchImpl: (request: Request) => Promise<Response>) {
    this.fetchImpl = fetchImpl
  }

  /**
   * The real `Cache.add`: fetch, following redirects, and store the result under
   * the REQUEST's url. It does not reject a response that followed a redirect
   * and it does not strip the flag — which is the whole bug, so the fake has to
   * be faithful here or the test passes for the wrong reason.
   */
  async add(request: Request | string) {
    const req = typeof request === 'string' ? new Request(`https://logolab.test${request}`) : request
    const response = await this.fetchImpl(req)
    if (!response.ok) throw new TypeError('cache.add: not ok')
    await this.put(new URL(req.url).pathname, response)
  }

  async put(request: Request | string, response: Response) {
    this.entries.set(typeof request === 'string' ? request : new URL(request.url).pathname, response)
  }

  async match(request: Request | string) {
    const key = typeof request === 'string' ? request : new URL(request.url).pathname
    return this.entries.get(key)
  }

  async keys() {
    return [...this.entries.keys()].map((url) => new Request(`https://logolab.test${url}`))
  }

  async delete(request: Request | string) {
    return this.entries.delete(typeof request === 'string' ? request : new URL(request.url).pathname)
  }
}

class FakeCaches {
  caches = new Map<string, FakeCache>()
  fetchImpl: (request: Request) => Promise<Response> = async () => new Response(null, { status: 504 })

  async open(name: string) {
    let cache = this.caches.get(name)
    if (!cache) this.caches.set(name, (cache = new FakeCache((r) => this.fetchImpl(r))))
    return cache
  }

  async keys() {
    return [...this.caches.keys()]
  }

  async delete(name: string) {
    return this.caches.delete(name)
  }

  async match(request: Request | string, options?: { cacheName?: string }) {
    const named = options?.cacheName ? [this.caches.get(options.cacheName)] : [...this.caches.values()]
    for (const cache of named) {
      const hit = await cache?.match(request)
      if (hit) return hit
    }
    return undefined
  }
}

interface Harness {
  install: () => Promise<void>
  navigate: (path: string) => Promise<Response | undefined>
  /** A fetch the page makes for a file: a script, a worker, an image. */
  load: (path: string) => Promise<Response | undefined>
  cachesApi: FakeCaches
  precacheName: string
  fetched: string[]
}

/**
 * Load the real worker source, fill in the two placeholders the build plugin
 * fills in, and run it against fakes.
 */
function loadWorker(options: { precache: string[]; fetch: (request: Request) => Promise<Response> }): Harness {
  const source = readFileSync(fileURLToPath(new URL('../src/pwa/sw.js', import.meta.url)), 'utf8')
    .replace(/^const BUILD = '__BUILD_ID__'$/m, `const BUILD = ${JSON.stringify('testbuild')}`)
    .replace(/^const PRECACHE_URLS = __PRECACHE__$/m, `const PRECACHE_URLS = ${JSON.stringify(options.precache)}`)
  assert.ok(!source.includes('__BUILD_ID__'), 'BUILD placeholder moved; update this test')
  assert.ok(!source.includes('__PRECACHE__'), 'PRECACHE placeholder moved; update this test')

  const listeners = new Map<string, (event: unknown) => void>()
  const fetched: string[] = []
  const cachesApi = new FakeCaches()

  const self = {
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      listeners.set(type, handler)
    },
    location: { origin: 'https://logolab.test' },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
  }

  const fetchImpl = async (request: Request | string) => {
    const req = typeof request === 'string' ? new Request(`https://logolab.test${request}`) : request
    fetched.push(new URL(req.url).pathname)
    return options.fetch(req)
  }
  cachesApi.fetchImpl = fetchImpl

  // A worker resolves a relative URL against its scope; node's Request wants an
  // absolute one, so give the worker source a constructor that does the same.
  const ScopedRequest = new Proxy(Request, {
    construct: (target, [input, init]: [RequestInfo, RequestInit?]) =>
      new target(typeof input === 'string' ? new URL(input, 'https://logolab.test').href : input, init),
  })

  new Function('self', 'caches', 'fetch', 'Request', source)(self, cachesApi, fetchImpl, ScopedRequest)

  return {
    cachesApi,
    fetched,
    precacheName: 'logolab-precache-testbuild',
    install: async () => {
      let waited: Promise<unknown> = Promise.resolve()
      listeners.get('install')?.({ waitUntil: (p: Promise<unknown>) => (waited = p) })
      await waited
    },
    navigate: async (path: string) => {
      const request = new Request(`https://logolab.test${path}`)
      Object.defineProperty(request, 'mode', { value: 'navigate' })
      let answer: Promise<Response> | undefined
      listeners.get('fetch')?.({ request, respondWith: (p: Promise<Response>) => (answer = p) })
      return answer ? await answer : undefined
    },
    load: async (path: string) => {
      const request = new Request(`https://logolab.test${path}`)
      let answer: Promise<Response> | undefined
      listeners.get('fetch')?.({ request, respondWith: (p: Promise<Response>) => (answer = p) })
      return answer ? await answer : undefined
    },
  }
}

/**
 * Production's behaviour: `/index.html` is normalised to `/` and `/app.html` to `/app` with a
 * 307. `/` is the landing page; every other route is the app.
 */
const cloudflareLike = async (request: Request) => {
  const path = new URL(request.url).pathname
  if (path === '/index.html') return redirectedTo('https://logolab.test/', '<!doctype html>landing')
  if (path === '/app.html') return redirectedTo('https://logolab.test/app', '<!doctype html>shell')
  if (path === '/')
    return new Response('<!doctype html>landing', { status: 200, headers: { 'Content-Type': 'text/html' } })
  return new Response('<!doctype html>shell', {
    status: 200,
    headers: { 'Content-Type': 'text/html' },
  })
}

test('the precached shell is stored without the redirect it followed', async () => {
  const worker = loadWorker({ precache: ['/index.html', '/app.html'], fetch: cloudflareLike })
  await worker.install()

  const shell = await worker.cachesApi.match('/app.html', { cacheName: worker.precacheName })
  assert.ok(shell, 'the shell was not precached at all')
  assert.equal(shell.status, 200)
  assert.equal(
    shell.redirected,
    false,
    'the shell was cached as a redirected response — every navigation will fail with ERR_FAILED',
  )
})

test('a navigation is answered with a response it is legal to answer with', async () => {
  const worker = loadWorker({ precache: ['/index.html', '/app.html'], fetch: cloudflareLike })
  await worker.install()

  for (const route of ['/', '/vectorize', '/sheet']) {
    const response = await worker.navigate(route)
    assert.ok(response, `no response for ${route}`)
    assert.equal(response.status, 200)
    assert.equal(response.redirected, false, `${route} was answered with a redirected response`)
  }
})

test('a redirected shell cached by an older worker is not served, it is bypassed', async () => {
  // Recovery, not prevention: this entry is already on disk in the wild. The
  // worker must not hand it to a navigation even though it is a valid 200.
  const worker = loadWorker({ precache: [], fetch: cloudflareLike })
  await worker.install()
  const precache = await worker.cachesApi.open(worker.precacheName)
  await precache.put('/app.html', redirectedTo('https://logolab.test/app', '<!doctype html>stale'))

  const response = await worker.navigate('/vectorize')
  assert.ok(response)
  assert.equal(
    response.redirected,
    false,
    'the stale redirected shell was served — the site stays unreachable after the fix ships',
  )
  assert.ok(
    worker.fetched.includes('/vectorize'),
    'the worker should fall through to the network rather than serve a shell it cannot serve',
  )
})

test('an offline navigation with nothing cached still answers, rather than hanging', async () => {
  const worker = loadWorker({
    precache: [],
    fetch: async () => {
      throw new TypeError('offline')
    },
  })
  await worker.install()

  const response = await worker.navigate('/')
  assert.ok(response)
  assert.equal(response.status, 503)
})

test('opening a file directly is not answered with the shell', async () => {
  // /sitemap.xml typed into the address bar is a navigation too. Answered with
  // the shell, it showed the app instead of the file, to anyone who had visited.
  const worker = loadWorker({ precache: ['/index.html', '/app.html'], fetch: cloudflareLike })
  await worker.install()

  for (const file of ['/sitemap.xml', '/robots.txt', '/llms.txt']) {
    assert.equal(await worker.navigate(file), undefined, `${file} was answered by the worker`)
  }
  assert.ok(await worker.navigate('/vectorize'), 'a route must still get the shell')
})

test('`/` is the landing page, every other route the app shell', async () => {
  let online = true
  const worker = loadWorker({
    precache: ['/index.html', '/app.html'],
    fetch: async (request) => {
      if (!online) throw new TypeError('offline')
      return cloudflareLike(request)
    },
  })
  await worker.install()

  // Online: straight from the network, so a deploy of the landing page shows at once.
  assert.equal(await (await worker.navigate('/'))!.text(), '<!doctype html>landing')
  // An app route is answered from the precached shell, never with the landing page.
  assert.equal(await (await worker.navigate('/vectorize'))!.text(), '<!doctype html>shell')

  online = false
  const offline = await worker.navigate('/')
  assert.ok(offline)
  assert.equal(offline.redirected, false)
  assert.equal(
    await offline.text(),
    '<!doctype html>landing',
    'offline, `/` should fall back to the cached landing page',
  )
})

test('a comparison page is a page of the site, not an app route', async () => {
  // /compare and /compare/<tool> are static pages the build writes (scripts/routePages.ts).
  // Answered from the app shell, they would open the app's not-found screen.
  const worker = loadWorker({
    precache: ['/index.html', '/app.html'],
    fetch: async (request) => {
      const path = new URL(request.url).pathname
      if (path.startsWith('/compare'))
        return new Response(`<!doctype html>page ${path}`, { status: 200, headers: { 'Content-Type': 'text/html' } })
      return cloudflareLike(request)
    },
  })
  await worker.install()
  for (const path of ['/compare', '/compare/vectorizer-ai', '/compare/inkscape-trace-bitmap']) {
    assert.equal(await (await worker.navigate(path))!.text(), `<!doctype html>page ${path}`)
  }
  // Not a prefix match: an app route that merely starts with the word stays the app's.
  assert.equal(await (await worker.navigate('/comparex'))!.text(), '<!doctype html>shell')
})

// The host answers a file it does not have with 200 and the app's HTML. Stored under a script's
// URL that is as bad as the redirected shell, only quieter: every trace failed with "Trace worker
// failed", through every reload, until the next build (issue #77).

const TRACER = '/assets/trace.worker-abc.js'
const script = () => new Response('/* tracer */', { status: 200, headers: { 'Content-Type': 'text/javascript' } })

test('HTML answered in place of a script is not precached', async () => {
  let deployed = false
  const worker = loadWorker({
    precache: ['/app.html', TRACER],
    fetch: async (request) =>
      deployed && new URL(request.url).pathname === TRACER ? script() : cloudflareLike(request),
  })
  await worker.install()
  assert.equal(await worker.cachesApi.match(TRACER), undefined, 'the fallback page was stored as the tracer')
  assert.ok(await worker.cachesApi.match('/app.html'), 'a page that IS html is still stored')

  // The file is there a moment later, and the page gets it.
  deployed = true
  assert.equal(await (await worker.load(TRACER))!.text(), '/* tracer */')
})

test('HTML already cached under a script by an older worker is not served', async () => {
  const worker = loadWorker({ precache: [], fetch: async () => script() })
  await worker.install()
  const precache = await worker.cachesApi.open(worker.precacheName)
  await precache.put(TRACER, new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }))
  assert.equal(await (await worker.load(TRACER))!.text(), '/* tracer */')
})
