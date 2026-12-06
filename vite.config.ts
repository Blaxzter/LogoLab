import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defaultClientConditions, defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { serviceWorker } from './scripts/swPlugin'
import { routePages } from './scripts/routePages'
import { benchResults } from './scripts/benchPlugin'

// Browsers map `*.localhost` to loopback themselves, so the branded hostname
// works in the address bar without touching the hosts file. The OS resolver does
// NOT — binding the server to it fails with ENOTFOUND on Windows — so we listen
// on the loopback IP and only *open* the branded URL.
const DEV_HOST = 'logolabs.localhost'
const DEV_PORT = 5646

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url))

/**
 * What the footer says this build IS.
 *
 * The version comes from `packages/mcp/package.json` because that is the one
 * place it lives — the npm package reads it too (`packageVersion` in
 * src/mcp/runtime.ts), and the release workflow refuses a tag that disagrees
 * with it, so a single number covers the site and the package alike.
 *
 * The date and the commit come from git, which is what makes the footer useful
 * in a bug report: "v0.1.1" alone cannot tell you whether the tab has the fix
 * you shipped an hour ago. Everything here is best-effort — a build from a
 * tarball or a checkout with no git has no commit to name, and the site must
 * still build — so each lookup falls back rather than throwing.
 */
function buildStamp(): { version: string; date: string; commit: string } {
  const git = (...args: string[]): string => {
    try {
      return execFileSync('git', args, { cwd: fileURLToPath(new URL('.', import.meta.url)) })
        .toString()
        .trim()
    } catch {
      return ''
    }
  }
  let version = ''
  try {
    version = (JSON.parse(readFileSync(page('packages/mcp/package.json'), 'utf8')) as { version: string }).version
  } catch {
    version = ''
  }
  // Committer date, not author date: a rebased or cherry-picked commit ships
  // when it lands, not when it was written. ISO, so the browser can localise it.
  return {
    version,
    date: git('log', '-1', '--format=%cI') || new Date().toISOString(),
    commit: git('rev-parse', '--short', 'HEAD'),
  }
}

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  // The service worker is emitted at build time only (see src/pwa/swPlugin.ts);
  // in dev, src/pwa/register.ts actively unregisters any worker instead, so a
  // preview build tested on this host can't go on serving its precache over the
  // dev server.
  plugins: [react(), tailwindcss(), serviceWorker(), routePages(), benchResults()],
  // The MCP install dialog (src/components/shell/AgentSetup.tsx) prints a command that
  // names this checkout. `vite dev` IS the checkout, so fill it in; a hosted build
  // has no idea where the user cloned it, and the dialog asks instead.
  define: {
    __LOGOLAB_ROOT__: JSON.stringify(command === 'serve' ? process.cwd().replace(/\\/g, '/') : ''),
    __LOGOLAB_BUILD__: JSON.stringify(buildStamp()),
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      // Three entries: the app (index.html, which the build turns into app.html and one page per
      // route), the landing page (landing.html, served as the built index.html at `/`) and the
      // template of the comparison pages (compare.html, filled once per page); see
      // scripts/routePages.ts. The vectorizer's harnesses used to be standalone HTML pages here;
      // they are now lazily-loaded React routes under /labs (LAB_VIEWS in
      // src/components/shell/navItems.tsx, wired up in App.tsx). React.lazy keeps them out of the
      // main bundle just as separate entries did — the corpora, the scoring modules and the
      // fixtures they import all land in their own chunks.
      input: { index: page('index.html'), landing: page('landing.html'), compare: page('compare.html') },
    },
  },
  // Transformers.js is loaded lazily (dynamic import in src/lib/cleanup/aiRemove.ts) and
  // pulls Node-only optional deps (onnxruntime-node, sharp). Excluding it from
  // dep pre-bundling keeps Vite from trying to crawl those during dev/build; the
  // browser runtime fetches its WASM from the CDN on demand. (The AI upscaler in
  // src/lib/traceInput/aiUpscale.ts loads the same runtime straight from that CDN instead —
  // bundling onnxruntime-web made Vite emit its 13 + 24 MB WASM binaries as assets.)
  //
  // harfbuzzjs (the editor's text shaping) finds its WASM through
  // `new URL('harfbuzz.wasm', import.meta.url)`; pre-bundling moves the module
  // away from the file and the URL 404s in dev, so it is served as is.
  optimizeDeps: {
    exclude: ['@huggingface/transformers', 'harfbuzzjs'],
  },
  // …and Transformers.js must not make Vite emit them either. Its default ORT entry
  // (`ort.webgpu.bundle.min.mjs`) keeps a `new URL('ort-wasm-simd-threaded.asyncify.wasm',
  // import.meta.url)` fallback, which Vite turns into a 25.6 MB asset — past Workers'
  // 25 MiB per-file limit, so the deploy fails (ORT 1.31). The fallback is dead code:
  // Transformers.js sets `wasmPaths` to the CDN before ORT loads. This condition is
  // ORT's own switch to the build that has no such reference and loads its WASM from
  // `wasmPaths` alone.
  resolve: {
    conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions],
  },
  server: {
    host: '127.0.0.1',
    port: DEV_PORT,
    // Fail loudly instead of hopping to another port — the opened URL below and
    // the VS Code build task both assume this exact address.
    strictPort: true,
    open: `http://${DEV_HOST}:${DEV_PORT}/`,
    watch: {
      // Don't watch/reload on test & screenshot artifacts or dropped-in image
      // assets (binary files can be locked mid-write and crash the watcher). `.bench-tools`
      // holds the comparison runs and the HF staging (tens of thousands of files, GBs): the
      // bench plugin reads them on request, and crawling them kept the dev server from answering.
      ignored: [
        '**/.playwright-mcp/**',
        '**/.bench-tools/**',
        '**/assets/**',
        '**/*.png',
        '**/*.webp',
        '**/*.yml',
        '**/*.log',
        '**/dist/**',
      ],
    },
  },
}))
