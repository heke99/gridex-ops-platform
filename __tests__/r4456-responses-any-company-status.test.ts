// r4456: NY.53, NY.58, NY.68
// Köns riktiga väg: ta raden, pröva bolaget, pröva igen före utskick. Databasens beslut är de riktiga.
// Utbytt är bara e-posten, ruttkontrollen och beredskapen. E-posten frågar databasens sista spärr, som i drift.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, smtp: vi.fn(), beforeSmtp: null as null | (() => Promise<unknown>) }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { pgliteServiceClient } = await import('./helpers/pgliteServiceClient')
  return { supabaseService: pgliteServiceClient(() => io.db) }
})
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: async (message: { id: string; company_id: string; environment: string }) => {
  const { rows } = await io.db.query<{ open: boolean }>('select gridex_ediel_responses.message_send_open_v1($1,$2,$3) as open', [message.company_id, message.environment, message.id])
  if (!rows[0].open) throw Object.assign(new Error('ediel_transport_actor_not_authorized'), { code: '42501' })
  io.smtp(message.id)
  const at = new Date().toISOString()
  await io.db.exec(`set session_replication_role = replica; update ediel_messages set status='sent',message_sent_at='${at}' where id='${message.id}'; set session_replication_role = origin;`)
  return { messageId: '<x@example.invalid>', dispatchObservedAt: at, delivery: 'new_acceptance' }
} }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))
vi.mock('@/lib/ediel/transport/smtpThrottle', () => ({ takeEdielSmtpToken: async () => ({ allowed: true, reason: 'token' }) }))
vi.mock('@/lib/ediel/outbox/projectSentSources', () => ({ projectSentEdielSourceState: async () => undefined }))
vi.mock('@/lib/ediel/outbox/readinessGuard', () => ({ getEdielOutboundReadinessBlocker: async () => null }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: async () => { await io.beforeSmtp?.(); return { fingerprint: 'prov' } } }))

import { claimEdielOutboxItemsWithProgress } from '@/lib/ediel/outbox/claimOutboxItems'
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { CLIENT_A, CLIENT_B, seed, uid } from './helpers/newBusinessGateDatabase'
import { AUTOMATION, business, createResponseDatabase, original, queue, response, setStatus } from './helpers/responseStatusDatabase'

const WORKER = 'arbetare'
type Row = { ediel_message_id: string; status: string; blocked_reason: string | null; company_status_snapshot: string | null; last_error: string | null }
const row = async (message: string) => (await io.db.query<Row>('select ediel_message_id,status,blocked_reason,company_status_snapshot,last_error from ediel_outbox where ediel_message_id=$1', [message])).rows[0]
const sent = () => io.smtp.mock.calls.map(call => call[0] as string).sort()

/** Ett varv i kön, som körningen gör det. */
async function drain(environment = 'production') {
  const claim = await claimEdielOutboxItemsWithProgress({ workerId: WORKER, environment })
  const results = []
  for (const item of claim.items) results.push(await sendOutboxItem({ actorUserId: AUTOMATION, outboxItemId: item.id, workerId: WORKER, alreadyClaimed: true }))
  return { ...claim, results }
}
/** Z04 och E66 med sina svar, och en ny affär av varje slag som är märkt som kvittens i utkorgen. */
async function world(environment: 'production' | 'test' = 'production') {
  const z04 = await original(io.db, 100, 'Z04', { environment }); await original(io.db, 200, 'E66', { environment })
  const responses = [await response(io.db, 101, 'CONTRL', 100, { environment }), await response(io.db, 102, 'APERAK', 100, { environment }),
    await response(io.db, 201, 'CONTRL', 200, { environment }), await response(io.db, 202, 'UTILTS/ERR', 200, { environment })]
  const businesses = [await business(io.db, 301, 'Z03', { environment, related: z04 }), await business(io.db, 302, 'Z13', { environment, related: z04 })]
  for (const [index, message] of responses.entries()) await queue(io.db, 500 + index, message)
  for (const [index, message] of businesses.entries()) await queue(io.db, 510 + index, message, { family: 'APERAK', code: 'APERAK', outcome: 'positive', source: z04 })
  return { responses, businesses }
}

beforeAll(async () => {
  io.db = await createResponseDatabase()
  // Kontrollerna av regelprofil och svarsunderlag är egna regler. Native-provet kör dem med äkta svar.
  await io.db.exec('alter table ediel_outbox disable trigger user')
}, 240_000)
afterAll(() => io.db?.close())
afterEach(async () => {
  io.smtp.mockClear(); io.beforeSmtp = null
  await seed(io.db, `delete from ediel_outbox; delete from ediel_send_locks; delete from company_capabilities; delete from gridex_ediel_technical_ack.sources; delete from gridex_ediel_technical_ack.replies;
    delete from gridex_ediel_wire_namespace.coverage; delete from ediel_messages; update companies set status='active',is_active=true`)
})

describe('NY.53, NY.58: bolaget är inte aktivt', () => {
  it.each(['paused', 'closed', 'suspended', 'archived', 'pending_deletion'])('%s: CONTRL, APERAK och UTILTS-ERR sänds en gång var, Z03 och Z13 stoppas', async (status) => {
    const { responses, businesses } = await world()
    await setStatus(io.db, CLIENT_A, status)
    const run = await drain()
    expect(run).toMatchObject({ claimed: 6, blocked: 2, results: Array(4).fill({ status: 'sent' }) })
    expect(sent()).toEqual([...responses].sort())
    for (const message of responses) expect(await row(message)).toMatchObject({ status: 'sent', blocked_reason: null })
    for (const message of businesses) expect(await row(message)).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: `tenant_${status}`, company_status_snapshot: status })
    expect(await drain()).toMatchObject({ claimed: 0, results: [] })
    expect(io.smtp).toHaveBeenCalledTimes(4)
  })
  it('en enstaka rad tas och sänds på samma villkor', async () => {
    const { responses, businesses } = await world()
    await seed(io.db, `update ediel_messages set rule_profile_version_id='${uid(77)}',rule_pack_checksum='prov' where direction='outbound'`)
    await setStatus(io.db, CLIENT_A, 'paused')
    expect(await sendOutboxItem({ actorUserId: AUTOMATION, outboxItemId: uid(501) })).toMatchObject({ status: 'sent' })
    expect(await sendOutboxItem({ actorUserId: AUTOMATION, outboxItemId: uid(510) })).toMatchObject({ status: 'blocked' })
    expect(sent()).toEqual([responses[1]])
    expect(await row(businesses[0])).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'tenant_paused' })
  })
  it('ett raderat testbolag sänder inget', async () => {
    const { responses } = await world()
    await setStatus(io.db, CLIENT_A, 'deleted_test_only')
    expect(await drain()).toMatchObject({ claimed: 6, blocked: 6 })
    expect(await row(responses[1])).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'tenant_deleted_test_only' })
  })
  it('ett svar utan inkommande original stoppas', async () => {
    await original(io.db, 100, 'Z04')
    const message = await response(io.db, 101, 'APERAK', 100, { related: null })
    await queue(io.db, 500, message)
    await setStatus(io.db, CLIENT_A, 'closed')
    expect((await drain()).results).toEqual([expect.objectContaining({ status: 'failed' })])
    expect(io.smtp).not.toHaveBeenCalled()
    expect(await row(message)).toMatchObject({ status: 'failed', last_error: '42501: ediel_transport_actor_not_authorized' })
  })
  it('ett svar från bolag A på bolag B:s original stoppas, och B:s egna affärer påverkas inte', async () => {
    await original(io.db, 100, 'Z04', { company: CLIENT_B })
    const foreign = await response(io.db, 101, 'APERAK', 100, { company: CLIENT_A }), own = await response(io.db, 102, 'APERAK', 100, { company: CLIENT_B })
    await queue(io.db, 500, foreign); await queue(io.db, 501, own)
    await setStatus(io.db, CLIENT_A, 'closed')
    await drain()
    expect(sent()).toEqual([own])
    expect((await row(foreign)).status).toBe('failed')
  })
  it('en rad som pekar på ett annat bolags svar stoppas redan när den tas', async () => {
    await original(io.db, 100, 'Z04', { company: CLIENT_B })
    const own = await response(io.db, 102, 'APERAK', 100, { company: CLIENT_B })
    await queue(io.db, 501, own)
    await seed(io.db, `update ediel_outbox set company_id='${CLIENT_A}'`)
    await setStatus(io.db, CLIENT_A, 'closed')
    expect(await drain()).toMatchObject({ claimed: 1, blocked: 1 })
    expect(await row(own)).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'tenant_closed' })
  })
})

describe('NY.68: bolaget är under test', () => {
  const TEST_READY = `insert into company_capabilities(company_id,capability_code,enabled,readiness_status) values ('${CLIENT_A}','ediel_test',true,'ready')`
  const lock = (environment: string) => seed(io.db, `insert into ediel_send_locks(company_id,lock_key,status,environment,locked,locked_reason) values ('${CLIENT_A}','prov','active','${environment}',true,'bolaget är under test')`)

  it('produktion är inte live och sändningen är låst: svaren går ut, affärerna stoppas', async () => {
    const { responses, businesses } = await world()
    await lock('production')
    expect(await drain()).toMatchObject({ claimed: 6, blocked: 2, results: Array(4).fill({ status: 'sent' }) })
    expect(sent()).toEqual([...responses].sort())
    for (const message of businesses) expect(await row(message)).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'capability_not_ready' })
  })
  it('sändningslåset stoppar affärer men inte svar', async () => {
    const { responses, businesses } = await world('test')
    await seed(io.db, TEST_READY); await lock('test')
    await drain('test')
    expect(sent()).toEqual([...responses].sort())
    for (const message of businesses) expect(await row(message)).toMatchObject({ status: 'blocked', last_error: 'bolaget är under test' })
  })
  it('bolaget pausas mellan kön och e-posten: svaren går ut, affärerna stoppas', async () => {
    const { responses, businesses } = await world('test')
    await seed(io.db, TEST_READY)
    io.beforeSmtp = () => setStatus(io.db, CLIENT_A, 'paused')
    expect(await drain('test')).toMatchObject({ claimed: 6, blocked: 0 })
    expect(sent()).toEqual([...responses].sort())
    for (const message of businesses) expect(await row(message)).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'tenant_paused' })
  })
  it('utan hinder går affärerna ut som förut', async () => {
    const { responses, businesses } = await world('test')
    await seed(io.db, TEST_READY)
    await drain('test')
    expect(sent()).toEqual([...responses, ...businesses].sort())
  })
})
