// What the browser's icon export writes besides the pixels: names, colors, links
// and which files must be opaque. The MCP server shares iconSpec.ts, so its
// defaults are pinned here too.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_TARGETS,
  buildHtmlSnippet,
  buildManifest,
  nameSlug,
  shortAppName,
  targetAppearance,
} from '../src/lib/export/iconSpec.ts'
import { buildReadme } from '../src/lib/export/pwaExport.ts'
import { mockBrand, mockTint } from '../src/components/scenes/mock.ts'

const only = (...ids: string[]) => DEFAULT_TARGETS.map((t) => ({ ...t, enabled: ids.includes(t.id) }))

test('a company name keeps its letters in the file name', () => {
  assert.equal(nameSlug('Petal & Söhne GmbH'), 'petal-sohne-gmbh')
  assert.equal(nameSlug('Straße Øre Łódź'), 'strasse-ore-lodz')
  assert.equal(nameSlug('  Café! '), 'cafe')
  assert.equal(nameSlug('日本'), '')
  assert.equal(nameSlug('Müller & Söhne', ''), 'mullersohne')
})

test('the short name is cut between words', () => {
  assert.equal(shortAppName('Petal & Söhne GmbH'), 'Petal')
  assert.equal(shortAppName('Aurora Labs International'), 'Aurora Labs')
  assert.equal(shortAppName('Exactly Dozen more'), 'Exactly')
  assert.equal(shortAppName('Twelve Chars and more'), 'Twelve Chars')
  assert.equal(shortAppName('Donaudampfschiff'), 'Donaudampfsc')
  assert.equal(shortAppName(' Bloom '), 'Bloom')
  assert.equal(shortAppName(''), '')
})

test('the manifest says "App" for a missing name, never a made-up brand', () => {
  const manifest = JSON.parse(buildManifest(' ', DEFAULT_TARGETS, {}, shortAppName(' ')))
  assert.equal(manifest.name, 'App')
  assert.equal(manifest.short_name, 'App')
})

test('without the new arguments the manifest and the snippet are what the MCP server always wrote', () => {
  assert.equal(JSON.parse(buildManifest('Petal & Söhne GmbH', DEFAULT_TARGETS)).short_name, 'Petal & Söhn')
  const snippet = buildHtmlSnippet(only('android-192'))
  assert.match(snippet, /favicon\.ico/)
  assert.match(snippet, /manifest\.webmanifest/)
})

test('the snippet links only what is in the zip', () => {
  const snippet = buildHtmlSnippet(only('android-192'), { themeColor: '#112233' }, { ico: false, manifest: false })
  assert.doesNotMatch(snippet, /favicon\.ico|manifest\.webmanifest/)
  assert.match(snippet, /<meta name="theme-color" content="#112233">/)
})

test('the README names only what is in the zip', () => {
  const bare = buildReadme(
    { brandName: '', includeManifest: false, includeHtml: false },
    only('android-192').filter((t) => t.enabled),
  )
  assert.match(bare, /^App icon set/)
  assert.doesNotMatch(bare, /favicon\.ico|manifest\.webmanifest|head-snippet|maskable/i)

  const full = buildReadme(
    { brandName: 'Bloom', includeManifest: true, includeHtml: true },
    DEFAULT_TARGETS.filter((t) => t.enabled),
  )
  for (const part of [/^Bloom icon set/, /\/favicon\.ico/, /\/manifest\.webmanifest/, /2\. Paste/, /Maskable icons/])
    assert.match(full, part)
})

test('apple and maskable icons are filled, everything else keeps the card as chosen', () => {
  const base = {
    background: 'transparent',
    shape: 'rounded',
    radiusPct: 24,
    paddingPct: 10,
    scale: 0.85,
  } as const
  const apple = targetAppearance(base, { group: 'apple', maskable: false }, '#000000')
  assert.deepEqual(apple, { ...base, background: '#000000', shape: 'square', maskable: false })
  const maskable = targetAppearance(base, { group: 'maskable', maskable: true }, '#000000')
  assert.deepEqual(maskable, { ...base, background: '#000000', maskable: true })
  const android = targetAppearance(base, { group: 'android', maskable: false }, '#000000')
  assert.deepEqual(android, { ...base, maskable: false })
})

test('the mockups agree on a name and an address, whatever was typed', () => {
  assert.deepEqual(mockBrand('  '), { name: 'Acme', slug: 'acme' })
  assert.deepEqual(mockBrand(' Müller & Söhne '), { name: 'Müller & Söhne', slug: 'mullersohne' })
  assert.deepEqual(mockBrand('日本'), { name: '日本', slug: 'acme' })
})

test('a white or transparent card does not leave the mockup artwork blank', () => {
  const indigo = 'rgba(91,91,214,0.5)'
  assert.equal(mockTint('#ffffff')(0.5), indigo)
  assert.equal(mockTint('#e6e8ec')(0.5), indigo)
  assert.equal(mockTint('transparent')(0.5), indigo)
  assert.equal(mockTint('#eab308')(0.5), 'rgba(234,179,8,0.5)')
})
