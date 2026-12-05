import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// The genuine CI capture (supabase/schema.sql) carries the audit19 helper after
// 20261206090000 (33 appended writer keys) and 20261206090100 (two requalified pins):
// 41ae39d2 -> c7b52c76 -> a6cde9c6. Tests that start from an earlier helper rebuild
// 41ae39d2 by reversing exactly those constants, read from the actual migrations,
// and every step is checked by full prosrc hash.
export const audit19PurgeHelperHash = '41ae39d2187e75bf75e2f9ba2308060f88ffb1e20bc22e4c543e0fb097f13029'
export const audit19UnregHelperHash = 'c7b52c76878aa5432c8cb7ecb667a5440a7fad89cbfd9bd4c356f05e08e904c7'
export const audit19RequalHelperHash = 'a6cde9c6e7a7681fab5745a15625963b6d12b59441d04d8a2bf21d4e31706391'
// PR #1295 20261207200200 requalifies the erasure plan pin: a6cde9c6 -> 6d976b27.
export const audit19PlanRequalHelperHash = '6d976b278e91410cbeaaf8fe9513014333af2d2862b8d9f7aff68d4eaf465281'

const unreg = readFileSync('supabase/migrations/20261206090000_audit19_qualify_unregistered_audit_writers.sql', 'utf8')
const requal = readFileSync('supabase/migrations/20261206090100_audit19_requalify_changed_customer_writers.sql', 'utf8')
const planRequal = readFileSync('supabase/migrations/20261207200200_audit19_requalify_erasure_plan_writer.sql', 'utf8')

function hash(value: string) { return createHash('sha256').update(value).digest('hex') }
function body(sql: string) {
  const delimiter = /\bAS\s+(\$[^$]*\$)/i.exec(sql)
  if (!delimiter) throw new Error('Missing body')
  const start = delimiter.index + delimiter[0].length
  return sql.slice(start, sql.indexOf(delimiter[1] + ';', start))
}
function constant(sql: string, name: string) {
  const match = new RegExp(`\\b${name} constant text:='((?:[^']|'')*)';`).exec(sql)
  if (!match) throw new Error('Missing audit19 forward constant: ' + name)
  return match[1].replace(/''/g, "'")
}
function reverse(source: string, pairs: Array<[string, string]>) {
  let restored = source
  for (const [added, original] of pairs) {
    if (restored.split(added).length !== 2) throw new Error('audit19 forward change not unique')
    restored = restored.replace(added, () => original)
  }
  return restored
}

/** Returns the a6cde9c6 helper definition if `captured` is the exact 6d976b27 post-image of 20261207200200. */
export function beforeAudit19PlanRequal(captured: string) {
  if (hash(body(captured)) !== audit19PlanRequalHelperHash) return captured
  const restored = reverse(captured, [[constant(planRequal, 'new_pin_0'), constant(planRequal, 'old_pin_0')]])
  if (hash(body(restored)) !== audit19RequalHelperHash) throw new Error('audit19 erasure plan requalify reversal is not a6cde9c6')
  return restored
}

/** Returns the helper definition before 20261206090000 if `captured` is its exact a6cde9c6 (or 6d976b27) post-image. */
export function beforeAudit19UnregForwards(captured: string) {
  captured = beforeAudit19PlanRequal(captured)
  if (hash(body(captured)) !== audit19RequalHelperHash) return captured
  const afterUnreg = reverse(captured, [
    [constant(requal, 'new_pin_0'), constant(requal, 'old_pin_0')],
    [constant(requal, 'new_pin_1'), constant(requal, 'old_pin_1')],
  ])
  if (hash(body(afterUnreg)) !== audit19UnregHelperHash) throw new Error('audit19 requalify reversal is not c7b52c76')
  const restored = reverse(afterUnreg, [
    [constant(unreg, 'contracts_add'), constant(unreg, 'contracts_end')],
    [constant(unreg, 'signatures_add'), constant(unreg, 'signatures_end')],
  ])
  if (hash(body(restored)) !== audit19PurgeHelperHash) throw new Error('audit19 unregistered-writer reversal is not 41ae39d2')
  return restored
}
