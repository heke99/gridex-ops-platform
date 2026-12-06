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

const unreg = readFileSync('supabase/migrations/20261206090000_audit19_qualify_unregistered_audit_writers.sql', 'utf8')
const requal = readFileSync('supabase/migrations/20261206090100_audit19_requalify_changed_customer_writers.sql', 'utf8')
// P4 (20261207100300) then swaps only the gridex_audit_critical_row_change pin: a6cde9c6 -> 7075868e.
export const audit19P4HelperHash = '7075868e336cba380091c97b6ea4765f3d4e18ac744bb15b2181977baf7c0ded'
const p4 = readFileSync('supabase/migrations/20261207100300_audit19_requalify_p4_critical_row_change.sql', 'utf8')
// PR #1295 (20261207200200) then swaps only the erasure plan pin: 7075868e -> cce06369.
export const audit19PlanRequalHelperHash = 'cce06369ce1cffc73ab503ec60affe9aab7e08c168e96e87b9fbd205d2b2d5ca'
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

/** Returns the P4 7075868e helper if `captured` is the exact cce06369 post-image of 20261207200200. */
export function beforeAudit19PlanRequal(captured: string) {
  if (hash(body(captured)) !== audit19PlanRequalHelperHash) return captured
  const restored = reverse(captured, [[constant(planRequal, 'new_pin_0'), constant(planRequal, 'old_pin_0')]])
  if (hash(body(restored)) !== audit19P4HelperHash) throw new Error('audit19 erasure plan requalify reversal is not 7075868e')
  return restored
}

/** Returns the a6cde9c6 helper if `captured` is the exact P4 7075868e (or cce06369) post-image. */
export function beforeAudit19P4Forward(input: string) {
  const captured = beforeAudit19PlanRequal(input)
  if (hash(body(captured)) !== audit19P4HelperHash) return captured
  const restored = reverse(captured, [[constant(p4, 'new_pin'), constant(p4, 'old_pin')]])
  if (hash(body(restored)) !== audit19RequalHelperHash) throw new Error('audit19 P4 pin reversal is not a6cde9c6')
  return restored
}

/** Returns the helper definition before 20261206090000 if `captured` is its exact a6cde9c6 (or P4 7075868e) post-image. */
export function beforeAudit19UnregForwards(input: string) {
  const captured = beforeAudit19P4Forward(input)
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
