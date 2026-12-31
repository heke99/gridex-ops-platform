// r4456: 24.1, NY.53, NY.54, NY.63
// Samma PGlite, köer, klocka och delade brevlåda hela veckan. Inga återställningar mellan dygn.
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { agentChain, principals } from './helpers/agentSupplyChain'
import { gridex, MAILBOX, NETWORK, OPS_ADDRESS, smtpEnvironment } from './helpers/supplyReceptionStack'
import { inbox } from './helpers/weekMailbox'
import { installJourneyMigrations } from './helpers/collection13Journey'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { buildCancellationProspectiveZ04 } from '@/scripts/helpers/ediel-cancellation-prospective-source-2ea'
import { POST } from '@/app/api/internal/inbound-mail/cron/route'
import { processInboundEmailMessage } from '@/lib/inbound-mail/edielInboundProcessor'
import { claimQueuedInboundProcessingJobs, markInboundProcessingJobFinished } from '@/lib/inbound-mail/edielMailboxPoller.part-2'
import { listConfiguredEdielMailboxes, pollEdielMailbox, runInboundEdielMailEngine } from '@/lib/inbound-mail/edielMailboxPoller'
import { listEdielImapRetries } from '@/lib/inbound-mail/edielImapScan'
import { runEdielDriftAlarms } from '@/lib/ediel/ops/driftAlarms'
import { processEdielOutbox } from '@/lib/ediel/outbox/processEdielOutbox'
import { advanceSupplyMarketDeadlines } from '@/lib/ediel/flows/supplyMarketTransition'
import { originalEdielAckSmtpFrom } from '@/lib/ediel/config'
import type { EdielMessageRow } from '@/lib/ediel/types'

const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-12-28', end: '2027-01-01' })
type Account = Awaited<ReturnType<typeof chain.switchIn>>
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await stack.db().query<T>(sql, params)).rows
const time = (day: number, hour: number, minute = 0) => vi.setSystemTime(new Date(Date.UTC(2026, 11, 21 + day, hour, minute)))
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

const external = vi.hoisted(() => vi.fn(async () => { throw Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: external }) } }))
vi.mock('imapflow', () => import('./helpers/weekMailbox'))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))

// PGlite klarar inte djupet i SMTP-journalens anropskedja. Behåll riktiga köanspråk,
// rutter och sändbeslut. Bara transport och dess kvitto är lokala vid överlämningen.
const deliveries: { id: string; company: string; payload: string; at: string }[] = []
vi.mock('@/lib/ediel/transport', () => ({
  sendEdielMessageViaSmtp: async (message: EdielMessageRow) => {
    const { id, company_id: company, raw_payload: payload } = message
    if (!company || !payload || message.environment !== 'test' || message.receiver_email !== 'recipient@example.invalid'
      || await originalEdielAckSmtpFrom(message) !== OPS_ADDRESS) throw Error('unexpected_test_transport')
    const at = new Date().toISOString()
    deliveries.push({ id, company, payload, at })
    // En simulerad leverantör har inget externt journalunderlag. Sätt bara dess eget kvitto i provet.
    await stack.db().transaction(async tx => {
      await tx.exec('set local session_replication_role=replica')
      const result = await tx.query(`update ediel_messages set status='sent',message_sent_at=$3
        where id=$1 and company_id=$2 and environment='test' and direction='outbound' and message_sent_at is null
          and message_family in ('CONTRL','APERAK') returning id`, [id, company, at])
      expect(result.rows).toEqual([{ id }])
    })
    return { messageId: '<' + id + '@example.invalid>', dispatchObservedAt: at, delivery: 'new_acceptance' }
  },
}))
vi.mock('@/lib/ediel/outbox/projectSentSources', () => ({
  projectSentEdielSourceState: async ({ message, sentAt }: { message: EdielMessageRow; sentAt: string }) => {
    expect(deliveries.filter(d => d.id === message.id)).toEqual([
      { id: message.id, company: message.company_id, payload: message.raw_payload, at: sentAt },
    ])
  },
}))

function z04(a: Account) {
  return buildCancellationProspectiveZ04({
    external: a.point, receiver: NETWORK, sender: a.c.ediel, brpEdielId: a.c.brp,
    customerIdentity: { id: a.identity }, gridAreaCode: 'TES', caseReference: a.li, requestedStartDate: a.start,
  }).replace('+' + a.c.ediel + ':14+', '+' + gridex.ediel + ':14+')
}

// Affärsdelen i testmiljön går genom jobbets uttryckliga provläge. Cron används
// för efterkontrollen och under driftavbrottet, utan någon ändrad miljöspärr.
async function poll() {
  const result = await runInboundEdielMailEngine({
    environment: 'test', sharedOnly: true, actorUserId: gridex.actor, allowTestEnvironmentBusinessEffects: true,
  })
  expect(result.failedJobs).toBe(0)
  expect(result.debug.autoProcessErrors).toEqual([])
  expect(await rows('select locked_by,locked_at from ediel_mailboxes')).toEqual([{ locked_by: null, locked_at: null }])
  return result
}
async function cron() {
  const response = await POST(new NextRequest('https://ops.example.invalid/api/internal/inbound-mail/cron?environment=test',
    { method: 'POST', headers: { authorization: 'Bearer test-week' } }))
  const data = await response.json()
  expect(response.status, JSON.stringify(data)).toEqual(200)
  expect(data.result.failedJobs).toBe(0)
  expect(data.result.debug.autoProcessErrors).toEqual([])
  expect(await rows('select locked_by,locked_at from ediel_mailboxes')).toEqual([{ locked_by: null, locked_at: null }])
  return data.result
}
async function retries() {
  const [box] = await rows<{ metadata: Parameters<typeof listEdielImapRetries>[0] }>('select metadata from ediel_mailboxes')
  return listEdielImapRetries(box.metadata)
}
async function send(expected: number) {
  const before = deliveries.length
  const result = await processEdielOutbox({ environment: 'test', actorUserId: gridex.actor, allCompanies: true })
  expect(result, JSON.stringify(result)).toMatchObject({
    claimed: expected, sent: expected, failed: 0, blocked: 0, deliveryUncertain: 0, remainingReady: 0, stoppedBy: 'queue_empty',
  })
  expect(deliveries).toHaveLength(before + expected)
}
async function stopWorker() {
  const [mailbox] = await listConfiguredEdielMailboxes({ sharedOnly: true, environment: 'test' })
  const intake = await pollEdielMailbox({ mailbox, actorUserId: gridex.actor, trackUids: true, markSeen: true })
  expect(intake).toMatchObject({ stored: 1, outcome: 'complete' })
  const [job] = await claimQueuedInboundProcessingJobs('interrupted', 1, 'test')
  expect(job).toMatchObject({ status: 'processing', inbound_email_message_id: intake.inboundEmailMessageIds[0], attempts_count: 1 })
  const outcome = await processInboundEmailMessage({
    inboundEmailMessageId: intake.inboundEmailMessageIds[0], actorUserId: gridex.actor, expectedEnvironment: 'test',
    allowTestEnvironmentBusinessEffects: true,
  })
  expect(outcome).toMatchObject({ status: 'processed' })
  // Arbetaren försvinner efter att processorn sparat sitt resultat, innan jobbets slutkvitto.
  return { id: job.id, locked_by: job.locked_by!, locked_at: job.locked_at! }
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  vi.stubEnv('EDIEL_MAILBOX_' + MAILBOX.replaceAll('-', '_').toUpperCase() + '_PASSWORD', 'synthetic-only')
  vi.stubEnv('CRON_SECRET', 'test-week')
  vi.stubEnv('EDIEL_SMTP_USER', OPS_ADDRESS)
  vi.stubEnv('EDIEL_AUTOMATION_ACTOR_USER_ID', gridex.actor)
  let installed = Date.parse('2026-12-19T00:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++installed)
  try {
    await chain.start({ journey: true })
    await installJourneyMigrations(stack.db())
  } finally { clock.mockRestore() }
  time(0, 0)
  await stack.db().exec(`grant usage on schema extensions to anon, authenticated, service_role;
    set session_replication_role = replica;
    update ediel_mailboxes set imap_host='imap.example.invalid',username='${OPS_ADDRESS}',is_active=true,
      poll_interval_minutes=1,metadata='{"scope":"platform_shared"}' where id='${MAILBOX}';
    insert into admin_users(user_id,role,is_active) values ('${gridex.actor}','super_admin',true);
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at,role_key)
      select id,'${gridex.actor}','company_admin','active',true,now(),'company_admin' from companies where id <> '${gridex.id}';
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${gridex.actor}',company_id,permission_id,permission_key,effect,status,is_active from user_permissions where company_id <> '${gridex.id}';
    set session_replication_role = origin;`)
}, 300_000)
afterAll(async () => {
  vi.useRealTimers()
  await stack.stop()
  vi.unstubAllEnvs()
  expect(external).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

it('bevarar varje original och lämnar varje svar en gång efter avbrott', async () => {
  const start = Date.now()
  const people: Account[] = []
  for (const p of principals) people.push(await chain.switchIn(p))
  const [own, a, b, c] = people

  time(0, 7)
  const late = z04(a)
  time(0, 8)
  const first = inbox.deliver(z04(own))
  expect(await poll()).toMatchObject({ storedEmails: 1, processedJobs: 1 })
  expect(inbox.seen.size).toBe(0)
  await send(2)
  time(0, 8, 6)
  expect(await cron()).toMatchObject({ dedupedEmails: 1, processedJobs: 0 })
  expect(inbox.archived).toEqual([first])
  await send(0)

  // Det senare avsända svaret från B kommer före A. Avbrott mitt i jobbet.
  time(1, 8)
  const second = inbox.deliver(z04(b))
  const lost = await stopWorker()
  time(1, 8, 6)
  expect((await poll()).processedJobs).toBe(0)
  time(1, 8, 16)
  expect((await poll()).processedJobs).toBe(1)
  expect(await rows('select status,attempts_count,locked_by from inbound_processing_jobs where id=$1', [lost.id]))
    .toEqual([{ status: 'done', attempts_count: 2, locked_by: null }])
  expect(await markInboundProcessingJobFinished({
    jobId: lost.id, authority: { kind: 'claim', receipt: lost }, status: 'failed',
  })).toBe(false)
  time(1, 8, 35)
  await cron()
  expect(inbox.archived).toContain(second)
  await send(2)

  time(2, 8)
  const third = inbox.deliver(z04(c))
  inbox.interrupted = third
  expect((await poll()).results).toMatchObject([{ outcome: 'partial', stored: 0, errors: ['imap_scan_source_fetch_failed'] }])
  expect(await retries()).toMatchObject([{ uid: third, attempts: 1, reason: 'imap_scan_source_fetch_failed' }])
  expect(inbox.seen.has(third)).toBe(false)
  time(2, 8, 6)
  expect(await poll()).toMatchObject({ storedEmails: 1, processedJobs: 1 })
  await send(2)
  time(2, 8, 12)
  await cron()
  expect(inbox.archived).toContain(third)
  expect(await retries()).toEqual([])

  // Beskedet från A kommer flera dygn sent, tillsammans med en exakt kopia av måndagens brev.
  time(3, 22)
  inbox.offline = true
  const fourth = inbox.deliver(late)
  time(3, 22, 1)
  const fifth = inbox.duplicate(first)
  const drift = () => runEdielDriftAlarms({ environment: 'test' })
  for (const [day, hour] of [[3, 23], [4, 2], [4, 5]]) {
    time(day, hour)
    expect((await cron()).results).toMatchObject([{ outcome: 'failed', stored: 0 }])
    expect(await drift()).toMatchObject({
      unavailable: {}, failedWrites: 0, alarms: expect.arrayContaining([expect.objectContaining({ companyId: null, kind: 'poll_failed' })]),
    })
  }
  expect(await rows("select status,raise_count from ediel_drift_alarms where alarm_kind='poll_failed'"))
    .toEqual([{ status: 'open', raise_count: 3 }])
  expect(inbox.archived).toEqual([first, second, third])
  time(4, 6)
  inbox.offline = false
  expect(await poll()).toMatchObject({ storedEmails: 2, processedJobs: 2 })
  await send(2)
  time(4, 6, 6)
  await cron()
  expect((await drift()).alarms.map(row => row.kind)).not.toContain('poll_failed')
  expect(await rows("select status from ediel_drift_alarms where alarm_kind='poll_failed'")).toEqual([{ status: 'resolved' }])
  expect(inbox.archived).toEqual([first, second, third, fourth, fifth])
  expect(await retries()).toEqual([])

  // Teknisk Ediel-anvisning s. 43: samma mejl (lika Message-ID och innehåll) är ingen ny överföring, även när mejlservern
  // lämnar det igen flera dygn senare. Det första mejlet har redan sitt svar. Därför finns inget dubblettsvar att vänta på.
  expect(await rows('select company_id,processing_status,match_status from inbound_email_messages where imap_uid=$1', [fifth]))
    .toEqual([{ company_id: null, processing_status: 'processed', match_status: 'same_mail_again' }])
  expect(await rows(`select t.id from customer_operation_tasks t join inbound_email_messages m on m.id::text=t.metadata->>'inboundEmailMessageId' where m.imap_uid=$1
    union all select e.id from ediel_unresolved_items e join inbound_email_messages m on m.id=e.inbound_email_message_id where m.imap_uid=$1`, [fifth])).toEqual([])

  // A09. Samma tid och samma referens men olika innehåll ger ingen säker första mottagning.
  time(5, 8)
  // Två olika mejl, alltså två överföringar. En kopia av samma mejl får ett svar (r4456-file-contrl-every-family).
  const wire = z04(a), changed = wire.replace(/(BGM\+Z04\+[^+']+)/, '$1X')
  expect(changed).not.toBe(wire)
  const tied = inbox.deliver(wire), sibling = inbox.deliver(changed)
  expect(await poll()).toMatchObject({ storedEmails: 2, processedJobs: 2 })
  await send(0)
  time(6, 8)
  await cron()
  expect(await rows(`select m.imap_uid::int uid, j.status,j.review_owner,m.match_status, e.issue_type,e.status as issue_status
      from inbound_email_messages m join inbound_processing_jobs j on j.inbound_email_message_id=m.id
      join ediel_unresolved_items e on e.inbound_email_message_id=m.id
      where m.imap_uid >= $1 order by m.imap_uid`, [tied])).toEqual([tied, sibling].map(uid => ({
    uid, status: 'manual_review', review_owner: 'tenant_operations', match_status: 'interchange_reuse_review',
    issue_type: 'inbound_mail_processing_blocked', issue_status: 'open',
  })))
  expect([...inbox.seen]).toEqual([first, second, third, fourth, fifth])
  expect(inbox.archived).toEqual([...inbox.seen])
  expect((await retries()).map(entry => entry.uid)).toEqual([tied, sibling])
  time(7, 0)
  expect(Date.now() - start).toBe(7 * 86400_000)
  expect(await rows('select clock_timestamp() as at')).toEqual([{ at: new Date() }])
  for (const p of principals) await advanceSupplyMarketDeadlines({ companyId: p.id, actorUserId: p.actor, limit: 10 })
  await send(0)
  expect(await rows(`select imap_uid::int uid,raw_mailbox_bytes_sha256 digest,received_at from inbound_email_messages
    where mailbox_id=$1 and environment='test' order by imap_uid`, [MAILBOX]))
    .toEqual(inbox.letters.map(({ uid, source, internalDate }) => ({ uid, digest: hash(source), received_at: internalDate })))
  expect(await rows(`select m.imap_uid::int uid,r.classification,r.company_id from gridex_ediel_inbound_receptions.receptions r
    join inbound_email_messages m on m.id=r.inbound_email_message_id order by m.imap_uid`))
    .toEqual([own, b, c, a].map((person, i) => ({ uid: i + 1, company_id: person.c.id, classification: 'first_reception' })))
  expect(await rows(`select m.imap_uid::int uid, j.status,j.attempts_count
    from inbound_processing_jobs j join inbound_email_messages m on m.id=j.inbound_email_message_id
    where j.locked_by is null and j.locked_at is null and j.finished_at is not null order by m.imap_uid`))
    .toEqual(inbox.letters.map(({ uid }) => ({
      uid, status: uid <= fifth ? 'done' : 'manual_review', attempts_count: uid === second ? 2 : 1,
    })))
  expect(await rows(`select p.company_id,p.customer_id,p.status,p.contract_id,f.original_message_id,f.switch_id
    from customer_supply_periods p join gridex_received_sources.normal_switch_confirmations f
    on (p.id,p.company_id,p.source_message_id)=(f.period_id,f.company_id,f.source_message_id) order by p.company_id`))
    .toEqual(people.map(person => ({
      company_id: person.c.id, customer_id: person.customer, status: 'active', contract_id: person.contract,
      original_message_id: person.z03, switch_id: person.switchId,
    })))
  const sent = await rows<{ company_id: string; message_family: string; status: string; send_attempt_count: number;
    id: string; raw_payload: string }>(`select o.company_id,o.message_family,o.status,o.send_attempt_count,m.id,m.raw_payload
      from ediel_outbox o join ediel_messages m on (o.company_id,o.ediel_message_id)=(m.company_id,m.id)
      order by o.company_id,o.message_family`)
  expect(sent).toMatchObject(principals.flatMap(p => ['APERAK', 'CONTRL'].map(message_family => ({
    company_id: p.id, message_family, status: 'sent', send_attempt_count: 1,
  }))))
  for (const reply of sent) {
    expect(deliveries.filter(item => item.id === reply.id))
      .toMatchObject([{ company: reply.company_id, payload: reply.raw_payload }])
  }
  expect(deliveries).toHaveLength(8)
  expect(new Set(deliveries.map(d => hash(d.payload))).size).toBe(8)
}, 300_000)
