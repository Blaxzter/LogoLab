// The same input traces to the same bits on Windows and on Linux (issue #73, benchmarks §48).
//
//   node --test test/deterministic-math.test.ts
//
// Three things: the sRGB curve is arithmetic (src/lib/srgb.ts), one trace with the boundary solve
// on hashes to a constant, and no other power whose last bits depend on the platform sits on the
// trace path. CI runs this on Linux, so a constant blessed on a Windows checkout is checked on
// both.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { ensureImageData, loadPng } from '../bench/nodeHarness.ts'
import { srgbToLab } from '../src/lib/trace/lab.ts'
import { DEFAULT_VECTORIZE_OPTIONS, traceImage } from '../src/lib/trace/index.ts'
import { LINEAR_LEVELS, levelToLinear, srgbToLinear } from '../src/lib/srgb.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sha = (x: string | Float64Array): string => createHash('sha256').update(x).digest('hex').slice(0, 16)

test('the sRGB curve is exact at 0 and 1, monotone, and x^2.4 to the last few bits', () => {
  assert.equal(srgbToLinear(0), 0)
  assert.equal(srgbToLinear(1), 1)
  assert.deepEqual(srgbToLab(0, 0, 0), [0, 0, 0])
  let prev = -1
  for (let i = 0; i <= 20000; i++) {
    const c = i / 20000
    const got = srgbToLinear(c)
    const want = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
    assert.ok(Math.abs(got - want) <= 1e-15, `srgbToLinear(${c}) = ${got}, x^2.4 gives ${want}`)
    assert.ok(got > prev, `not increasing at ${c}`)
    prev = got
  }
})

test('a pixel level is a lookup of the same curve, and anything else is the curve itself', () => {
  for (let v = 0; v < 256; v++) assert.equal(levelToLinear(v), srgbToLinear(v / 255))
  assert.equal(levelToLinear(127.5), srgbToLinear(127.5 / 255))
  assert.equal(levelToLinear(300), srgbToLinear(300 / 255))
  assert.equal(levelToLinear(-1), srgbToLinear(-1 / 255))
})

test('the sRGB curve has the same bits on every platform', () => {
  // Only + - * / in there, so this holds on arm64 as well.
  assert.equal(sha(LINEAR_LEVELS), '7fb2d091d8267ac6')
  assert.equal(sha(Float64Array.from({ length: 50001 }, (_, i) => srgbToLinear(i / 50000))), '315b336a43506339')
})

// arm64 builds of V8 return other last bits for sin, cos, atan2, acos, exp and log, which the
// fitters use (§48.4), so there this trace is still its own.
test('nebula with gradients off, boundary solve on, hashes the same on Windows and Linux', {
  skip: process.arch !== 'x64' && `blessed on x64, this is ${process.arch}`,
}, async () => {
  ensureImageData()
  const doc = await traceImage(loadPng('public/examples/nebula.png') as unknown as ImageData, {
    ...DEFAULT_VECTORIZE_OPTIONS,
    gradients: false,
  })
  assert.equal(
    sha(JSON.stringify(doc)),
    'f97d44362fe5d94c',
    'The trace of nebula moved, or its document has a new field. If you changed the tracer, put the new hash here: CI then checks it on Linux. ' +
      'If it passes on one platform and fails on the other, something on the trace path is platform-dependent.',
  )
})

// ---- no other power on the trace path ----------------------------------------------------------

/** Powers that are exact on every platform; the last test pins them. */
const EXACT = new Set([
  // Whole powers of ten up to 10^12, and whole powers of two.
  'src/lib/path/pathData.ts: 10 ** p',
  'src/mcp/render.ts: 2 ** Math.ceil(Math.log2(capped))',
])

const parse = (file: string, code = readFileSync(file, 'utf8')): ts.SourceFile =>
  ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)

/** Every `pow` and every `**` in a file whose result is the C library's: all but a plain square. */
function powers(source: ts.SourceFile): string[] {
  const out: string[] = []
  const visit = (n: ts.Node): void => {
    if ((ts.isIdentifier(n) || ts.isStringLiteralLike(n)) && n.text === 'pow') out.push(n.parent.getText())
    if (ts.isBinaryExpression(n)) {
      const op = n.operatorToken.kind
      const power = op === ts.SyntaxKind.AsteriskAsteriskToken || op === ts.SyntaxKind.AsteriskAsteriskEqualsToken
      if (power && !(ts.isNumericLiteral(n.right) && n.right.text === '2')) out.push(n.getText())
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  return out
}

/** The files `entries` reach through relative imports, dynamic imports and worker URLs. */
function reach(entries: string[]): string[] {
  const seen = new Set<string>()
  const queue = [...entries]
  while (queue.length) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const visit = (n: ts.Node): void => {
      if (ts.isStringLiteralLike(n) && n.text.startsWith('.')) {
        const base = resolve(dirname(file), n.text)
        const hit = [base, `${base}.ts`, join(base, 'index.ts')].find((c) => c.endsWith('.ts') && existsSync(c))
        if (hit) queue.push(hit)
      }
      ts.forEachChild(n, visit)
    }
    visit(parse(file))
  }
  return [...seen].sort()
}

test('the power finder sees every spelling, and leaves squares, comments and strings alone', () => {
  const found = (code: string): number => powers(parse('x.ts', code)).length
  for (const code of [
    'Math.pow(x, 3)',
    "Math['pow'](x, 2)",
    'const { pow } = Math',
    'x ** 3',
    'x ** 2.4',
    'x ** n',
    'x **= 3',
  ])
    assert.equal(found(code), 1, code)
  for (const code of ['x ** 2', '// x ** 3, Math.pow', '/** **bold** */ const a = `**b**`', 'x * x * x'])
    assert.equal(found(code), 0, code)
})

test('no platform-dependent power on the trace path', () => {
  const dirs = ['trace', 'path', 'traceInput', 'png', 'render', 'sheet'].map((d) => join(ROOT, 'src', 'lib', d))
  const files = reach([
    ...dirs.flatMap((d) =>
      readdirSync(d, { recursive: true, encoding: 'utf8' })
        .filter((f) => f.endsWith('.ts'))
        .map((f) => join(d, f)),
    ),
    join(ROOT, 'src', 'mcp', 'server.ts'),
    join(ROOT, 'bench', 'genControlPreviews.ts'),
    join(ROOT, 'bench', 'color.ts'),
  ])
  const name = (f: string): string => relative(ROOT, f).split(sep).join('/')
  for (const must of ['src/lib/srgb.ts', 'src/lib/colorUtils.ts', 'src/mcp/logoProbe.ts', 'bench/previewScenes.ts'])
    assert.ok(files.map(name).includes(must), `the walk lost ${must}`)
  const found = files.flatMap((f) => powers(parse(f)).map((p) => `${name(f)}: ${p}`))
  assert.deepEqual(
    found.filter((p) => !EXACT.has(p)),
    [],
    'The last bits of these depend on the platform. Write the product out, or use src/lib/srgb.ts.',
  )
})

test('the powers that are allowed are exact', () => {
  for (let p = 0; p <= 12; p++) assert.equal(10 ** p, Number(`1e${p}`))
  for (let p = 0, v = 1; p <= 30; p++, v *= 2) assert.equal(2 ** p, v)
  const two = Number('2')
  for (let i = 0; i < 20000; i++) {
    const x = ((i * 7919) % 20011) / 77.7 - 128
    assert.equal(x ** two, x * x)
  }
})
