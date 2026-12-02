// The published `logolab` npm package is a COMPILE of the app's own source tree —
// packages/mcp has no sources of its own, it points tsc at src/mcp/server.ts and
// takes whatever that reaches (see packages/mcp/tsconfig.build.json).
//
//   node --test test/mcp-package.test.ts
//
// That is what keeps the server and the app from drifting apart, and it is also
// the failure mode: the server's dependency list is decided by IMPORTS, in files
// nobody edits with npm in mind. Add `import { X } from 'some-package'` anywhere
// in src/lib/trace and the app keeps working, the checkout keeps working, the
// build keeps passing — and `npx -y logolab` breaks for everyone, at runtime,
// with ERR_MODULE_NOT_FOUND, because that package was a devDependency of the app
// and was never declared by the package that ships.
//
// So this walks the real import graph from the real entry point and asserts the
// two things a green typecheck cannot:
//
//   1. every external package the server can reach is DECLARED by packages/mcp
//   2. the versions it declares still match the app's, so a bump in one place
//      cannot leave the published server pinned to the other
//
// It reads the graph rather than a list, so it covers dynamic imports (the mono
// path's `await import(...)` of an optional decoder), the lazy `createRequire(...)`
// that loads the optional sharp decoder, and a worker thread's entry
// (`new URL('./searchWorker.ts', import.meta.url)`) — the ones a static import
// list would miss precisely because they are the ones that only fail in production.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ENTRY = join(ROOT, 'src', 'mcp', 'server.ts')

const readJson = (p: string): Record<string, any> => JSON.parse(readFileSync(p, 'utf8'))
/** packages/mcp/tsconfig.build.json is JSONC — drop whole-line comments. */
const readJsonc = (p: string): Record<string, any> =>
  JSON.parse(
    readFileSync(p, 'utf8')
      .split('\n')
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n'),
  )

const appPkg = readJson(join(ROOT, 'package.json'))
const mcpPkg = readJson(join(ROOT, 'packages', 'mcp', 'package.json'))

/** Comments hold prose with quotes in it; strip them before matching specifiers. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '')
}

/** Every module specifier in `src`, however it is written. */
function specifiers(src: string): string[] {
  const code = stripComments(src)
  const out: string[] = []
  const patterns = [
    /\bfrom\s*['"]([^'"]+)['"]/g, // static import/export
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g, // dynamic import()
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g, // createRequire(...)(…)
    /\bnew\s+URL\s*\(\s*['"](\.[^'"]+\.ts)['"]\s*,\s*import\.meta\.url\s*\)/g, // a worker thread's entry
  ]
  for (const re of patterns) {
    let m: RegExpExecArray | null
    while ((m = re.exec(code))) out.push(m[1])
  }
  return out
}

/** Walk the graph from `entry`, collecting local files and external packages. */
function closure(entry: string): { files: Set<string>; external: Set<string> } {
  const files = new Set<string>()
  const external = new Set<string>()
  const queue = [entry]
  while (queue.length) {
    const file = queue.pop()!
    if (files.has(file)) continue
    files.add(file)
    for (const spec of specifiers(readFileSync(file, 'utf8'))) {
      if (spec.startsWith('node:')) continue
      if (!spec.startsWith('.')) {
        // "@scope/name/deep/path.js" → "@scope/name"; "zod/v4" → "zod"
        const parts = spec.split('/')
        external.add(spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0])
        continue
      }
      const base = resolve(dirname(file), spec)
      const hit = [base, `${base}.ts`, join(base, 'index.ts')].find((c) => existsSync(c) && c.endsWith('.ts'))
      if (hit) queue.push(hit)
    }
  }
  return { files, external }
}

test('the server graph reaches only packages the published one declares', () => {
  const { external } = closure(ENTRY)
  const declared = new Set([...Object.keys(mcpPkg.dependencies ?? {}), ...Object.keys(mcpPkg.peerDependencies ?? {})])
  const undeclared = [...external].filter((p) => !declared.has(p)).sort()
  assert.deepEqual(
    undeclared,
    [],
    `src/mcp/server.ts reaches ${undeclared.join(', ')}, which packages/mcp/package.json does not ship. ` +
      `Either declare it there (and in the app's package.json), or keep it out of the server's import graph.`,
  )
})

test('every declared package is actually reachable — no dead weight in the tarball', () => {
  const { external } = closure(ENTRY)
  const unused = Object.keys(mcpPkg.dependencies ?? {})
    .filter((p) => !external.has(p))
    .sort()
  assert.deepEqual(unused, [], `packages/mcp declares ${unused.join(', ')}, which the server never imports.`)
})

test('the published versions match the app’s', () => {
  const appDeps: Record<string, string> = { ...appPkg.dependencies, ...appPkg.devDependencies }
  const mine: Record<string, string> = { ...mcpPkg.dependencies, ...mcpPkg.peerDependencies }
  for (const [name, range] of Object.entries(mine)) {
    assert.equal(
      range,
      appDeps[name],
      `${name} is "${range}" in packages/mcp but "${appDeps[name]}" in the app. ` +
        `The checkout runs the app's copy and the release runs this one — they have to be the same package.`,
    )
  }
})

// The version is DERIVED (runtime.ts `packageVersion`), not written down a second
// time, so this cannot drift the way a constant would. What it can still do is
// resolve the wrong manifest: `projectRoot()` is the repo root from a checkout —
// whose package.json is the private app — and the package root once installed.
// This pins the checkout branch; the published branch is covered by actually
// running the built server (see the packaging checks in the release workflow).
test('the version the server reports is the version that ships', async () => {
  const { packageVersion } = await import('../src/mcp/runtime.ts')
  assert.equal(
    packageVersion(),
    mcpPkg.version,
    'the server resolved a version that is not the one packages/mcp publishes — ' +
      'packageVersion() is reading the wrong manifest.',
  )
})

test('the version is not hard-coded anywhere in the server', () => {
  const hardcoded = readFileSync(ENTRY, 'utf8').match(/const VERSION = ['"][\d.]+['"]/)
  assert.equal(hardcoded, null, 'VERSION went back to a literal; derive it from the manifest instead.')
})

test('bin points at what the build actually emits', () => {
  const tsconfig = readJsonc(join(ROOT, 'packages', 'mcp', 'tsconfig.build.json'))
  const { rootDir, outDir } = tsconfig.compilerOptions
  const pkgDir = join(ROOT, 'packages', 'mcp')
  // Where tsc will put the compiled entry, derived the way tsc derives it.
  const emitted = join(resolve(pkgDir, outDir), relative(resolve(pkgDir, rootDir), ENTRY)).replace(/\.ts$/, '.js')
  assert.equal(
    resolve(pkgDir, mcpPkg.bin.logolab),
    emitted,
    'packages/mcp "bin" does not name the file tsconfig.build.json emits for src/mcp/server.ts.',
  )
})

// tsc emits what the entry IMPORTS, and a worker thread's entry is imported by nothing — it
// is named by a URL. It is emitted only because tsconfig.build.json `include`s its
// directory; move it out and the package ships a server whose search workers fail
// to load (and fall back to one thread, so nothing else notices).
test('every worker entry the server names is one the build emits', () => {
  const tsconfig = readJsonc(join(ROOT, 'packages', 'mcp', 'tsconfig.build.json'))
  const pkgDir = join(ROOT, 'packages', 'mcp')
  const roots = (tsconfig.include as string[]).map((g) => {
    assert.match(g, /\/\*\*\/\*\.ts$/, `include "${g}" is not a <dir>/**/*.ts glob this test can read`)
    return resolve(pkgDir, g.replace(/\/\*\*\/\*\.ts$/, ''))
  })
  const { files } = closure(ENTRY)
  const workers: string[] = []
  for (const file of files) {
    const code = stripComments(readFileSync(file, 'utf8'))
    // Node's workers only: the tracer's Web Workers (traceOffThread.ts) are the browser's.
    if (!/['"]node:worker_threads['"]/.test(code)) continue
    for (const m of code.matchAll(/\bnew\s+URL\s*\(\s*['"](\.[^'"]+\.ts)['"]\s*,\s*import\.meta\.url\s*\)/g)) {
      workers.push(resolve(dirname(file), m[1]))
    }
  }
  assert.ok(
    workers.some((w) => w.endsWith(join('src', 'mcp', 'searchWorker.ts'))),
    'the search worker is reached',
  )
  for (const w of workers) {
    assert.ok(existsSync(w), `${relative(ROOT, w)} does not exist`)
    assert.ok(
      roots.some((r) => !relative(r, w).startsWith('..')),
      `${relative(ROOT, w)} is a worker entry outside tsconfig.build.json's include, so it is never emitted`,
    )
  }
})

test('the tarball ships the build, and nothing else', () => {
  assert.deepEqual(mcpPkg.files, ['dist'])
  assert.equal(mcpPkg.type, 'module', 'the compiled output is ESM')
  // The app is private and must stay that way; only packages/mcp is published.
  assert.equal(appPkg.private, true)
  assert.notEqual(appPkg.name, mcpPkg.name, 'two workspace projects cannot share a name')
})

// The official MCP registry lists the package from packages/mcp/server.json,
// and proves we own it by reading `mcpName` out of the PUBLISHED package.json.
// A drift between the two is not caught by anything until the registry step of
// a release fails — after npm already has the version, which cannot be reused.
test('the MCP registry entry names this package, at this version', () => {
  const server = readJson(join(ROOT, 'packages/mcp/server.json'))
  assert.equal(server.name, mcpPkg.mcpName, 'server.json name must equal package.json mcpName')
  assert.equal(server.version, mcpPkg.version, 'server.json version must equal the package version')
  const [npm] = server.packages
  assert.equal(npm.identifier, mcpPkg.name)
  assert.equal(npm.version, mcpPkg.version)
  assert.ok(server.description.length <= 100, 'the registry rejects a description over 100 characters')
})
