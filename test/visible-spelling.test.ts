// The app is written in US English. Comments may spell as they like; what a user
// reads may not.
//
//   node --test test/visible-spelling.test.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const SOURCES = [
  'src/components',
  'src/lib/seo',
  'src/lib/report',
  'src/state',
  'src/landing',
  'src/lib/traceInput/bestSettings.ts',
  'src/lib/export/vectorFormats.ts',
]
const BRITISH =
  /colour|neighbour|behaviour|favourite|\bcentre|\bgrey|(posteri|recogni|organi|optimi|customi|minimi|maximi|normali)s(e|ing|ation)/i

const filesOf = (path: string): string[] =>
  statSync(path).isDirectory()
    ? readdirSync(path, { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.tsx?$/.test(f) && !f.includes('.generated.'))
        .map((f) => join(path, f))
    : [path]

/** String literals and JSX text that read as prose: several words, or one capitalised label. */
function prose(file: string): string[] {
  const kind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, kind)
  const out: string[] = []
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) || ts.isLiteralTypeNode(n)) return
    if (ts.isStringLiteralLike(n) || ts.isJsxText(n) || ts.isTemplateLiteralToken(n)) {
      const text = n.text.trim()
      if (/\s/.test(text) || /^[A-Z]/.test(text)) out.push(text)
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  return out
}

for (const path of SOURCES) {
  test(`US spelling in what ${path} shows`, () => {
    for (const file of filesOf(path))
      for (const text of prose(file)) assert.doesNotMatch(text, BRITISH, `${file} spells the British way`)
  })
}
