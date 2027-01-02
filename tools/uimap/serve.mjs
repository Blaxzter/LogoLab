/* Serves a built site the way a static host with pretty URLs does: `/x` answers `x.html`, an
 * unknown path answers `index.html`. `sw.js` is withheld: a service worker would answer the next
 * capture from its cache.
 *
 *   node tools/uimap/serve.mjs dist 5701
 */
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.webmanifest': 'application/manifest+json',
}

export function serve(dir, port = 0) {
  const root = resolve(dir)
  const isFile = (f) => (f === root || f.startsWith(root + sep)) && existsSync(f) && statSync(f).isFile()
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    if (path === '/sw.js') return void res.writeHead(404).end()
    const candidates = path === '/' ? ['/index.html'] : [path, `${path.replace(/\/$/, '')}.html`]
    let file = candidates.map((c) => join(root, c)).find(isFile)
    if (!file) {
      if (extname(path)) return void res.writeHead(404).end()
      file = join(root, 'index.html')
    }
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    })
    createReadStream(file).pipe(res)
  })
  return new Promise((done, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', () =>
      done({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }),
    )
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url } = await serve(process.argv[2] ?? 'dist', Number(process.argv[3] ?? 5701))
  console.log(url)
}
