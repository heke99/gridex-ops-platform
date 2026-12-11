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
const portal = readFileSync('supabase/migrations/20261207110100_audit19_qualify_portal_retention_consumers.sql', 'utf8')
// PR #1292's later forward 20261207110100 appends five portal retention keys: 7075868e -> 9954ae92.
export const audit19PortalHelperHash = '9954ae92fd54eafb37e7dcade9420e6361e37851a33767a989ba3f537f66849c'
// P4 (20261207100300) then swaps only the gridex_audit_critical_row_change pin: a6cde9c6 -> 7075868e.
export const audit19P4HelperHash = '7075868e336cba380091c97b6ea4765f3d4e18ac744bb15b2181977baf7c0ded'
const p4 = readFileSync('supabase/migrations/20261207100300_audit19_requalify_p4_critical_row_change.sql', 'utf8')
// PR #1295 (20261207200200) then swaps only the erasure plan pin on top of 9954ae92: 9954ae92 -> 3b85cfa6.
export const audit19PlanRequalHelperHash = '3b85cfa69337f011d232a97079179bd1adc5b9dee4114dd65c7fecac847fc7f6'
const planRequal = readFileSync('supabase/migrations/20261207200200_audit19_requalify_erasure_plan_writer.sql', 'utf8')

// #1319 (20261208300000) then swaps the purge function pin and signature on top of 3b85cfa6: 3b85cfa6 -> 68cfb03e.
export const audit19PurgeBatchHelperHash = '68cfb03edd1fc9fb2e9fd4d4b08e801ac772a0cf217a9f3feaf354cded165b67'
const purgeBatch = readFileSync('supabase/migrations/20261208300000_retention_purge_batch_limit.sql', 'utf8')

// #1385 (20261213200150) then swaps only the withdrawal-case writer pin on top of 68cfb03e: 68cfb03e -> ff859cab.
export const audit19WithdrawalRequalHelperHash = 'ff859cabc65d6e5ea224936732752ececb00f6aacc6cc6371306e414d51b22ec'
const withdrawalRequal = readFileSync('supabase/migrations/20261213200150_audit19_requalify_withdrawal_case_writer.sql', 'utf8')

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

/** Returns the 68cfb03e helper if `captured` is the exact ff859cab post-image of 20261213200150. */
export function beforeAudit19WithdrawalRequal(captured: string) {
  if (hash(body(captured)) !== audit19WithdrawalRequalHelperHash) return captured
  const restored = reverse(captured, [[constant(withdrawalRequal, 'new_pin_0'), constant(withdrawalRequal, 'old_pin_0')]])
  if (hash(body(restored)) !== audit19PurgeBatchHelperHash) throw new Error('audit19 withdrawal requalify reversal is not 68cfb03e')
  return restored
}

/** Returns the 3b85cfa6 helper if `captured` is the exact 68cfb03e (or later ff859cab) post-image of 20261208300000. */
export function beforeAudit19PurgeBatchForward(input: string) {
  const captured = beforeAudit19WithdrawalRequal(input)
  if (hash(body(captured)) !== audit19PurgeBatchHelperHash) return captured
  const restored = reverse(captured, [
    [constant(purgeBatch, 'new_pin_0'), constant(purgeBatch, 'old_pin_0')],
    [constant(purgeBatch, 'new_sig_0'), constant(purgeBatch, 'old_sig_0')],
  ])
  if (hash(body(restored)) !== audit19PlanRequalHelperHash) throw new Error('audit19 purge batch reversal is not 3b85cfa6')
  return restored
}

/** Returns the 9954ae92 helper if `captured` is the exact 3b85cfa6 post-image of 20261207200200. */
export function beforeAudit19PlanRequal(input: string) {
  const captured = beforeAudit19PurgeBatchForward(input)
  if (hash(body(captured)) !== audit19PlanRequalHelperHash) return captured
  const restored = reverse(captured, [[constant(planRequal, 'new_pin_0'), constant(planRequal, 'old_pin_0')]])
  if (hash(body(restored)) !== audit19PortalHelperHash) throw new Error('audit19 erasure plan requalify reversal is not 9954ae92')
  return restored
}

/** Returns the P4 7075868e helper if `captured` is the exact 9954ae92 (or later 3b85cfa6) post-image of 20261207110100. */
export function beforeAudit19PortalForward(input: string) {
  const captured = beforeAudit19PlanRequal(input)
  if (hash(body(captured)) !== audit19PortalHelperHash) return captured
  const restored = reverse(captured, [
    [constant(portal, 'contracts_add'), constant(portal, 'contracts_end')],
    [constant(portal, 'signatures_add'), constant(portal, 'signatures_end')],
  ])
  if (hash(body(restored)) !== audit19P4HelperHash) throw new Error('audit19 portal reversal is not 7075868e')
  return restored
}

/** Returns the a6cde9c6 helper if `captured` is the exact P4 7075868e (or later 9954ae92) post-image. */
export function beforeAudit19P4Forward(input: string) {
  const captured = beforeAudit19PortalForward(input)
  if (hash(body(captured)) !== audit19P4HelperHash) return captured
  const restored = reverse(captured, [[constant(p4, 'new_pin'), constant(p4, 'old_pin')]])
  if (hash(body(restored)) !== audit19RequalHelperHash) throw new Error('audit19 P4 pin reversal is not a6cde9c6')
  return restored
}

/** Returns the helper definition before 20261206090000 if `captured` is its exact a6cde9c6 (or a later P4/portal) post-image. */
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
