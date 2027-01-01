import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { seedCaptureCatalogs } from './helpers/captureCatalogs'
import { CLIENT_A, seed, uid } from './helpers/newBusinessGateDatabase'
import { AUTOMATION, business, createResponseDatabase, queue } from './helpers/responseStatusDatabase'
import { claimEdielOutboxItem, claimEdielOutboxItemsWithProgress } from '@/lib/ediel/outbox/claimOutboxItems'
import { processEdielOutbox } from '@/lib/ediel/outbox/processEdielOutbox'
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { OWN_SEND_DEADLINE_PASSED } from '@/lib/ediel/outbox/ownSendDeadline'

// Riktiga köanrop, försök, stoppknapp, frist och bolagsbeslut. Ingen anslutning till en e-postserver.
const io = vi.hoisted(() => ({ db: null as unknown as PGlite, smtp: vi.fn(),
  stop: null as null | 'claim' | 'route', press: null as unknown as () => Promise<void> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { pgliteServiceClient } = await import('./helpers/pgliteServiceClient')
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { ...client, rpc: async (...args: Parameters<typeof client.rpc>) => {
    const result = await client.rpc(...args)
    if (io.stop === 'claim' && ['gridex_claim_ediel_outbox_batch_v1', 'claim_ediel_outbox_item'].includes(args[0])) {
      io.stop = null
      await io.press()
    }
    return result
  } } }
})
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: async (message: { id: string }) => {
  io.smtp(message.id)
  const at = new Date().toISOString()
  await seed(io.db, `update ediel_messages set status='sent',message_sent_at='${at}' where id='${message.id}'`)
  return { messageId: '<prov@example.invalid>', dispatchObservedAt: at, delivery: 'new_acceptance' }
} }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))
vi.mock('@/lib/ediel/transport/smtpThrottle', () => ({ takeEdielSmtpToken: async () => ({ allowed: true }) }))
vi.mock('@/lib/ediel/outbox/projectSentSources', () => ({ projectSentEdielSourceState: async () => undefined }))
vi.mock('@/lib/ediel/outbox/readinessGuard', () => ({ getEdielOutboundReadinessBlocker: async () => null }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: async () => {
  if (io.stop === 'route') { io.stop = null; await io.press() }
  return { fingerprint: 'prov' }
} }))

let rev = 0
async function pause(on: boolean) {
  await io.db.transaction(async tx => {
    await tx.exec(`set local "request.jwt.claims"='{"sub":"${AUTOMATION}","role":"authenticated"}'; set local role authenticated`)
    await tx.query('select public.gridex_set_outbound_pause_v1($1,$2,true,$3)', [on, rev, 'Lokalt köprov'])
  })
  rev++
}
beforeAll(async () => {
  io.db = await createResponseDatabase()
  io.press = () => pause(true)
  await seedCaptureCatalogs(io.db)
  await seed(io.db, `insert into company_capabilities(company_id,capability_code,enabled,readiness_status)
    values ('${CLIENT_A}','ediel_test',true,'ready')`)
  await applyForwardMigration(io.db, '20270120680658_shared_outbound_pause.sql')
  await applyForwardMigration(io.db, '20270120680664_ediel_shared_pause.sql')
}, 240_000)
afterAll(async () => { await io.db?.close() })

const work = () => processEdielOutbox({ actorUserId: AUTOMATION, allCompanies: true, environment: 'test', limit: 3 })
const row = async (id: string) => (await io.db.query(
  'select status, attempts, send_attempt_count, locked_at, locked_by, current_send_attempt_id, blocked_reason, last_error from ediel_outbox where id=$1', [id])).rows[0]
const queued = { status: 'queued', attempts: 0, send_attempt_count: 0, locked_at: null, locked_by: null,
  current_send_attempt_id: null, blocked_reason: null, last_error: null }
async function enqueue(n: number, expired = false) {
  const message = await business(io.db, n, 'Z03', { environment: 'test' })
  const id = await queue(io.db, n + 100, message)
  const when = new Date(Date.now() + (expired ? -1 : 21) * 86400000).toISOString().slice(0, 10).replaceAll('-', '')
  await seed(io.db, `
    update ediel_messages set rule_profile_version_id='${uid(223)}',rule_pack_checksum=repeat('1',64),
      created_at=now()-interval '30 days',raw_payload=replace(raw_payload,'UNT+',$dtm$CCI++Z13'CAV+Z22'DTM+92:${when}0000:203'UNT+$dtm$) where id='${message}';
    update ediel_messages set immutable_payload_hash=encode(sha256(convert_to(raw_payload,'UTF8')),'hex') where id='${message}';
    update ediel_outbox set current_send_attempt_id=null,immutable_payload_hash=(select immutable_payload_hash from ediel_messages where id='${message}') where id='${id}'`)
  return { id, message }
}
it('lämnar kön orörd, sänder en gång efter hävning och håller ett meddelande vars frist löpt ut', async () => {
  const a = await enqueue(801)
  const b = await enqueue(802, true)
  await pause(true)
  await io.db.transaction(async tx => {
    await tx.exec('set local role service_role')
    for (const fn of ['gridex_ediel_transport_attempt_v1', 'gridex_outbound_dispatch_v1']) {
      for (const action of ['prepare', 'enter']) {
        const input = { action, messageId: a.message, actorUserId: AUTOMATION, companyId: CLIENT_A,
          environment: 'test', attemptId: uid(5001) }
        const { rows } = await tx.query(`select public.${fn}($1::jsonb) as receipt`, [JSON.stringify(input)])
        expect(rows).toMatchObject([{ receipt: { proceed: false, state: 'platform_outbound_paused' } }])
      }
    }
  })
  expect(await work()).toMatchObject({ claimed: 0, blocked: 0, sent: 0, remainingReady: 2 })
  expect(await claimEdielOutboxItem({ outboxItemId: a.id, workerId: 'prov', actorUserId: AUTOMATION })).toBeNull()
  expect(await row(a.id)).toEqual(queued)
  expect(await row(b.id)).toEqual(queued)
  expect(io.smtp).not.toHaveBeenCalled()
  await pause(false)
  const run = await work()
  expect([run, await row(a.id), await row(b.id)]).toMatchObject([
    { sent: 1, failed: 1 }, { status: 'sent', attempts: 1, send_attempt_count: 1 },
    { status: 'failed', last_error: expect.stringContaining(OWN_SEND_DEADLINE_PASSED) },
  ])
  expect(await work()).toMatchObject({ claimed: 0 })
  expect(io.smtp.mock.calls).toEqual([[a.message]])
}, 120_000)

it.each(['claim','direct','send','route'] as const)('lämnar tillbaka raden vid sent stopp (%s)', async step => {
  io.smtp.mockClear()
  const { id, message } = await enqueue(810 + ['claim','direct','send','route'].indexOf(step))
  if (step === 'send') {
    const [item] = (await claimEdielOutboxItemsWithProgress({ workerId: 'prov', companyId: CLIENT_A, environment: 'test' })).items
    await pause(true)
    expect(await sendOutboxItem({ outboxItemId: id, alreadyClaimed: true, actorUserId: AUTOMATION,
      workerId: 'prov', sendAttemptId: item.current_send_attempt_id })).toMatchObject({ error: 'platform_outbound_paused' })
  } else if (step === 'direct') {
    io.stop = 'claim'
    expect(await claimEdielOutboxItem({ outboxItemId: id, workerId: 'prov', actorUserId: AUTOMATION })).toBeNull()
  } else {
    io.stop = step
    const run = await work()
    expect(run).toMatchObject({ claimed: 0, blocked: 0, failed: 0, sent: 0, remainingReady: 1 })
    expect((await io.db.query('select outcome from gridex_ediel_outbox_batches.items where run_id=$1', [run.runId])).rows)
      .toEqual([{ outcome: 'released_unstarted' }])
  }
  expect(await row(id)).toEqual(queued)
  expect(io.smtp).not.toHaveBeenCalled()
  await pause(false)
  expect(await work()).toMatchObject({ sent: 1 })
  expect(await work()).toMatchObject({ sent: 0 })
  expect(await row(id)).toMatchObject({ status: 'sent', attempts: 1, send_attempt_count: 1 })
  expect(io.smtp.mock.calls).toEqual([[message]])
}, 120_000)

it('behåller tidigare försök och låter inte en gammal arbetare lämna tillbaka den nya raden', async () => {
  const { releasePausedEdielClaim } = await import('@/lib/ediel/outbox/sharedPause')
  const { id } = await enqueue(850)
  await seed(io.db, `update ediel_outbox set attempts=2,send_attempt_count=1 where id='${id}'`)
  const take = async () => (await claimEdielOutboxItemsWithProgress({
    workerId: 'samma-arbetare', companyId: CLIENT_A, environment: 'test',
  })).items[0]
  const first = await take()
  const release = () => releasePausedEdielClaim({ companyId: CLIENT_A, outboxId: id, workerId: 'samma-arbetare',
    attemptId: first.current_send_attempt_id!, attempts: first.attempts, sendAttemptCount: first.send_attempt_count })
  await pause(true)
  await release()
  expect(await row(id)).toEqual({ ...queued, attempts: 2, send_attempt_count: 1 })
  await pause(false)
  const next = await take()
  expect(next.current_send_attempt_id).not.toBe(first.current_send_attempt_id)
  await expect(release()).rejects.toThrow('ediel_outbox_unsent_release_claim_lost')
  expect(await row(id)).toMatchObject({ status: 'sending', attempts: 3, send_attempt_count: 2,
    current_send_attempt_id: next.current_send_attempt_id })
}, 120_000)
