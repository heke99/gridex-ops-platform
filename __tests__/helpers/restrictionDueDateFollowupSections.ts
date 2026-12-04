import { readFileSync } from 'node:fs'

/** The forward migration 20261203120000 reviewed by PR #1285. */
export const FOLLOWUP_MIGRATION = '20261203120000_restriction_sender_identity_due_date_consumer_followup.sql'

/**
 * One delimited section (N1, B1, B2, N3) of the forward migration, executed verbatim. Each suite applies the
 * sections whose predecessors it installs; the whole file is applied in order by the native stack.
 */
export function followupSection(name: 'N1' | 'B1' | 'B2' | 'N3'): string {
  const text = readFileSync(`supabase/migrations/${FOLLOWUP_MIGRATION}`, 'utf8')
  const start = text.indexOf(`-- ==== section: ${name} ====\n`)
  const end = text.indexOf('\n-- ==== ', start + 10)
  if (start < 0 || end < 0) throw new Error(`Missing migration section ${name}`)
  return text.slice(start, end)
}
