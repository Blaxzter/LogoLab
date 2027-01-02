// An <svg> copied out of a page's markup gets the namespace a file needs.
//
//   node --test test/svg-namespace.test.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withSvgNamespace } from '../src/lib/image.ts'

const NS = 'xmlns="http://www.w3.org/2000/svg"'

test('markup without a namespace gets one', () => {
  assert.equal(withSvgNamespace('<svg viewBox="0 0 1 1"><g/></svg>'), `<svg ${NS} viewBox="0 0 1 1"><g/></svg>`)
  assert.equal(withSvgNamespace('<?xml version="1.0"?>\n<svg>'), `<?xml version="1.0"?>\n<svg ${NS}>`)
})

test('a prefix declaration is not the namespace', () => {
  const xlink = 'xmlns:xlink="http://www.w3.org/1999/xlink"'
  assert.equal(withSvgNamespace(`<svg ${xlink}>`), `<svg ${NS} ${xlink}>`)
})

test('markup that has it is untouched, also across lines and before nested svgs', () => {
  for (const s of [`<svg ${NS}/>`, `<svg\n  width="1"\n  ${NS}>`, `<svg ${NS}><svg x="1"/></svg>`])
    assert.equal(withSvgNamespace(s), s)
})
