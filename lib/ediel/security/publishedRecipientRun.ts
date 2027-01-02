import 'server-only'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { opensslRuntimeStatus } from './opensslRuntime'
import { planPublishedLookups } from './publishedRecipientBatch'
import { reviewPublishedRecipientBatch } from './publishedRecipientBatchReview'
import { executePublishedRecipients } from './publishedRecipientExecution'
import { loadPublishedRecipient } from './publishedRecipientPreview'
import { runRecipientCheck } from './recipientReviewer'

// Start no new recipient after this, so that the last one ends within five minutes.
// Counted from the start of the whole job, also when something else ran first.
const START_LIMIT_MS = 150_000
const MAX_PER_RUN = 12
// The directory or the database is probably down. The next run tries again.
const MAX_UNCLEAR_IN_A_ROW = 3

type RpcName = 'ediel_recipient_check_next_v1' | 'ediel_recipient_check_finish_v1' | 'ediel_recipient_check_overview_v1'
async function call(name: RpcName, args: Record<string, unknown>) {
  const { data, error }: { data: unknown; error: unknown } = await supabaseService.rpc(name as never, args as never)
  if (error) throw Error(name + '_failed')
  return data
}

const receiver = z.string().regex(/^[0-9]{5}$/)
const next = z.discriminatedUnion('status', [
  z.strictObject({ status: z.enum(['idle', 'busy', 'no_issuer', 'no_reviewer', 'no_company']) }),
  z.strictObject({ status: z.literal('claimed'), checkId: z.uuid(), receiver, companyId: z.uuid(), actorUserId: z.uuid() }),
])
type Claim = Extract<z.infer<typeof next>, { status: 'claimed' }>
type Outcome = { outcome: 'checked' | 'held' | 'unclear'; reason: string | null }

// What the read before the check says when there is nothing to look up.
const notSelected: Record<string, string> = { source: 'register_unclear', route: 'route_unclear', inventory: 'details_conflict', absent: 'no_certificate' }
// Nothing was decided about the grid owner. Worth another try the same day.
const technical = new Set(['not_confirmed', 'source_changed', 'stale', 'pending'])

/** The same check as before, for one recipient named by the database. The reason only
 * explains the result. Registration still requires every check in code and in SQL. */
async function check({ companyId, actorUserId, receiver: wanted }: Claim): Promise<Outcome> {
  const started = Date.now()
  const within = (limit: number) => { const elapsed = Date.now() - started; if (elapsed < 0 || elapsed >= limit) throw Error() }
  let reason: string | null = null
  let selected = false
  const result = await executePublishedRecipients(companyId, {
    async load(actor, company) {
      if (selected || actor !== actorUserId || company !== companyId) throw Error()
      const source = await loadPublishedRecipient(actor, company, wanted, why => { reason = why })
      const { batch } = source
      if (batch.companyId !== companyId || batch.routes.length !== 1 || batch.routes[0].receiverEdielId !== wanted ||
          planPublishedLookups(batch).flat().length !== 1) throw Error()
      selected = true
      within(60_000)
      return source
    },
    async reviewPublishedRecipientBatch(batch, observe) {
      let detail: string | null = null
      const report = await reviewPublishedRecipientBatch(batch, observe, (_receiver, why) => { detail = why })
      const held = report.rows[0]?.reason ?? null
      reason = held === 'comparison' ? detail ?? 'certificate_not_verified' : held
      within(120_000)
      return report
    },
  })
  if (!selected) {
    if (reason === 'existing') return { outcome: 'checked', reason }
    return reason === null ? { outcome: 'unclear', reason: 'not_finished' } : { outcome: 'held', reason: notSelected[reason] ?? reason }
  }
  const row = result.status === 'unavailable' ? null : result.rows[0]
  if (row?.status === 'checked' && row.receiverEdielId === wanted) return { outcome: 'checked', reason: null }
  // Ours, never the grid owner's. The database tries it again every hour without a limit.
  if (reason === 'check_unavailable') return { outcome: 'unclear', reason }
  if (!result.attempted && row?.status === 'held' && reason !== null && !technical.has(reason)) return { outcome: 'held', reason }
  return { outcome: 'unclear', reason: 'not_finished' }
}

/** One recipient at a time. The database hands out the next one, holds the lock against
 * a second run and decides when a held recipient may be tried again. */
export async function runRecipientChecks(person: string | null = null, started = Date.now()) {
  const count = { checked: 0, held: 0, unclear: 0 }
  const end = (stopped: string) => ({ ...count, stopped })
  // Without the program no certificate can be judged. Claim nobody, so that nobody is blamed.
  if (!(await opensslRuntimeStatus()).available) return end('check_unavailable')
  let unclear = 0
  for (let n = 0; n < MAX_PER_RUN; n++) {
    if (Date.now() - started >= START_LIMIT_MS) return end('time')
    const claim = next.parse(await call('ediel_recipient_check_next_v1', { p_person: person }))
    if (claim.status !== 'claimed') return end(claim.status)
    const { outcome, reason } = await runRecipientCheck(claim.checkId, () => check(claim)).catch((): Outcome => ({ outcome: 'unclear', reason: 'not_finished' }))
    if (await call('ediel_recipient_check_finish_v1', { p_check: claim.checkId, p_outcome: outcome, p_reason: reason }) !== true) return end('lost')
    count[outcome]++
    if (reason === 'check_unavailable') return end(reason)
    unclear = outcome === 'unclear' ? unclear + 1 : 0
    if (unclear >= MAX_UNCLEAR_IN_A_ROW) return end('unclear')
  }
  return end('enough')
}

const overview = z.strictObject({
  total: z.number().int().nonnegative(), done: z.number().int().nonnegative(), waiting: z.number().int().nonnegative(),
  issuer: z.boolean(), reviewer: z.boolean(), running: z.boolean(), lastAt: z.iso.datetime({ offset: true }).nullable(),
  attention: z.array(z.strictObject({ receiver: z.string().nullable(), name: z.string().nullable(), reason: z.string(), retry: z.boolean(),
    checkedAt: z.iso.datetime({ offset: true }).nullable() })),
}).refine(o => o.done + o.waiting + o.attention.length === o.total)
export type RecipientCheckOverview = z.infer<typeof overview>

/** Read only. The database checks that the person is a superadmin. */
export async function readRecipientCheckOverview(actor: string): Promise<RecipientCheckOverview> {
  return overview.parse(await call('ediel_recipient_check_overview_v1', { p_actor_user_id: z.uuid().parse(actor) }))
}
