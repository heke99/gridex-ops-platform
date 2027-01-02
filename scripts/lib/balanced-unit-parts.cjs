'use strict'

const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

// Files under ten seconds are not listed in ordinary-unit-durations.json. This is about their mean with loading.
const usualSeconds = 2
const digest = (text) => createHash('sha256').update(text).digest('hex')

/**
 * Every file belongs to exactly one part. The slowest file goes first, always to the part with the
 * least time so far. Measured seconds only balance the parts: a file that is not listed gets the
 * usual weight and still runs. The same checkout always gives the same parts.
 * @param {readonly string[]} files repository paths
 * @param {number} count
 * @returns {string[][]}
 */
function balancedParts(files, count) {
  const measured = new Map(Object.entries(JSON.parse(fs.readFileSync(path.join(__dirname, 'ordinary-unit-durations.json'), 'utf8'))))
  const weight = (file) => {
    const seconds = measured.get(file)
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : usualSeconds
  }
  const order = files.map((file) => ({ file, seconds: weight(file), key: digest(file) }))
    .sort((a, b) => b.seconds - a.seconds || (a.key < b.key ? -1 : 1))
  const parts = Array.from({ length: count }, () => ({ seconds: 0, files: [] }))
  for (const { file, seconds } of order) {
    const part = parts.reduce((least, next) => (next.seconds < least.seconds ? next : least))
    part.files.push(file)
    part.seconds += seconds
  }
  return parts.map((part) => part.files)
}

module.exports = { balancedParts }
