const { setTimeout: sleep } = require('node:timers/promises')

const stockholmDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit',
})
const reservedRunMs = 6 * 60_000
const midnightMarginMs = 2_000

function delayUntilOps04NativeStart(now) {
  const day = stockholmDate.format(now)
  let firstNextDay = now + reservedRunMs
  if (stockholmDate.format(firstNextDay) === day) return 0

  // Find the next real civil-day boundary without assuming a UTC offset.
  let lastSameDay = now
  while (firstNextDay - lastSameDay > 1) {
    const middle = Math.floor((lastSameDay + firstNextDay) / 2)
    if (stockholmDate.format(middle) === day) lastSameDay = middle
    else firstNextDay = middle
  }
  return firstNextDay - now + midnightMarginMs
}

async function waitForOps04NativeStart(clock = Date.now, wait = sleep) {
  const delay = delayUntilOps04NativeStart(clock())
  if (delay > 0) {
    await wait(delay)
    if (delayUntilOps04NativeStart(clock()) > 0) throw new Error('ops04_native_start_window_unavailable')
  }
  return delay
}

if (require.main === module) {
  waitForOps04NativeStart().then(delay => {
    process.stdout.write(`OPS04 native start window ready (waited ${delay} ms)\n`)
  }).catch(error => {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  })
}

module.exports = { delayUntilOps04NativeStart, waitForOps04NativeStart }
