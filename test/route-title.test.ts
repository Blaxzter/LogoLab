import test from 'node:test'
import assert from 'node:assert/strict'
import { routeTitle } from '../src/lib/seo/routeTitle.ts'
import { ROUTE_PAGES } from '../src/lib/seo/routeCopy.ts'

test('a route with a page of its own keeps that page’s title', () => {
  for (const page of ROUTE_PAGES) assert.equal(routeTitle(page.path), page.title)
  assert.equal(routeTitle('/vectorize/'), routeTitle('/vectorize'))
})

test('every other route says where it is', () => {
  const home = routeTitle('/')
  for (const path of ['/impressum', '/datenschutz', '/labs', '/labs/ab', '/labs/bench/results'])
    assert.notEqual(routeTitle(path), home, path)
  assert.match(routeTitle('/labs/bench/results'), /Results \| LogoLab$/)
})
