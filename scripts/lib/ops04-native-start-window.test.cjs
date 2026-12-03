const assert = require('node:assert/strict')
const { test } = require('node:test')
const { delayUntilOps04NativeStart, waitForOps04NativeStart } = require('./ops04-native-start-window.cjs')

test('waits thirteen seconds from the observed winter failure and an equivalent summer start', () => {
  for (const instant of ['2026-11-28T22:59:49Z', '2026-07-28T21:59:49Z']) {
    assert.equal(delayUntilOps04NativeStart(Date.parse(instant)), 13_000)
  }
})

test('reserves six minutes and a small margin at the exact window edge', () => {
  assert.equal(delayUntilOps04NativeStart(Date.parse('2026-11-28T22:53:59.999Z')), 0)
  assert.equal(delayUntilOps04NativeStart(Date.parse('2026-11-28T22:54:00Z')), 362_000)
  assert.equal(delayUntilOps04NativeStart(Date.parse('2026-11-28T22:59:59.999Z')), 2_001)
  assert.equal(delayUntilOps04NativeStart(Date.parse('2026-11-28T23:00:00Z')), 0)
})

test('uses one bounded wait and verifies the real clock after a delayed wake', async () => {
  let now = Date.parse('2026-11-28T22:59:49Z')
  const delays = []
  const delay = await waitForOps04NativeStart(() => now, async ms => {
    delays.push(ms)
    now += ms + 8_000
  })
  assert.equal(delay, 13_000)
  assert.deepEqual(delays, [13_000])
})

test('fails closed when the clock does not advance through midnight during the wait', async () => {
  let waits = 0
  await assert.rejects(waitForOps04NativeStart(() => Date.parse('2026-11-28T22:59:49Z'), async () => { waits++ }),
    { message: 'ops04_native_start_window_unavailable' })
  assert.equal(waits, 1)
})

test('starts promptly in a safe window without touching a timer', async () => {
  const delay = await waitForOps04NativeStart(() => Date.parse('2026-11-28T12:00:00Z'), assert.fail)
  assert.equal(delay, 0)
})
