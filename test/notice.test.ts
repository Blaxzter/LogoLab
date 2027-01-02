import test from 'node:test'
import assert from 'node:assert/strict'
import { dismissNotice, getNotice, notify, runNoticeAction, subscribeNotice } from '../src/lib/notice.ts'

test('a newer action replaces the older one, and with it the older undo', () => {
  const ran: string[] = []
  notify({ id: 'a', message: 'A', action: { label: 'Undo', run: () => ran.push('a') } })
  notify({ id: 'b', message: 'B', action: { label: 'Undo', run: () => ran.push('b') } })
  assert.equal(runNoticeAction('a'), false)
  assert.equal(runNoticeAction('b'), true)
  assert.equal(runNoticeAction('b'), false, 'an undo runs once')
  assert.deepEqual(ran, ['b'])
})

test('a timer for an old notice does not take a new one down', () => {
  let calls = 0
  const off = subscribeNotice(() => calls++)
  notify({ id: 'a', message: 'A' })
  notify({ id: 'b', message: 'B' })
  dismissNotice('a')
  assert.equal(getNotice()?.id, 'b')
  dismissNotice()
  assert.equal(getNotice(), null)
  off()
  assert.equal(calls, 3)
})
