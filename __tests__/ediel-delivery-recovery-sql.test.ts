// Start with an inbound file and let the normal worker send the reply.
// Synthetic mailbox and storage. SQL fails both outbox writes after SMTP
// acceptance. Keep the transport journal and retry decisions in PostgreSQL.
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { applyForwardMigration } from './helpers/forwardMigration'
import { A, ACTOR, ID_A, SMTP_ENV, file, prepareSharedAddress, prodat, sharedAddress } from './helpers/sharedAddressStack'
import { POST } from '@/app/api/internal/inbound-mail/cron/route'
import { processEdielOutbox } from '@/lib/ediel/outbox/processEdielOutbox'

const stack = createNativeRestStack()
const io = vi.hoisted(() => ({
  sources: [] as { uid: number; source: Buffer }[],
  archive: new Map<string, Buffer>(),
  deliveries: [] as Buffer[],
}))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: async () => ACTOR }))
vi.mock('@/lib/inbound-mail/normalSwitchBirthProfile', () => ({ resolveNormalSwitchBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async original => {
  const actual = await original<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>()
  return { ...actual, pollEdielMailbox: async ({ mailbox }: Parameters<typeof actual.pollEdielMailbox>[0]) => {
    const ids = []
    for (const { uid, source } of io.sources.splice(0)) {
      const row = await actual.storeMailboxFetchMessage({ mailbox, message: { uid, source, internalDate: new Date() },
        transport: { accountScope: 'c'.repeat(64), folder: 'INBOX', uidValidity: 1 } })
      ids.push(row.id)
    }
    return { mailboxId: mailbox.id, mailboxName: mailbox.mailbox_name, companyId: mailbox.company_id, environment: mailbox.environment,
      outcome: 'complete', fetched: ids.length, stored: ids.length, deduped: 0, errors: [], inboundEmailMessageIds: ids, dedupedInboundEmailMessageIds: [] }
  } }
})
vi.mock('@/lib/supabase/service', async original => {
  const actual = await original<{ supabaseService: object }>()
  const storage = { from: () => ({
    upload: async (path: string, raw: Buffer) => { io.archive.set(path, Buffer.from(raw)); return { error: null } },
    download: async (path: string) => ({ data: new Blob([new Uint8Array(io.archive.get(path)!)]), error: null }),
  }) }
  return { ...actual, supabaseService: new Proxy(actual.supabaseService, { get(target, key) {
    if (key === 'storage') return storage
    const value = Reflect.get(target, key)
    return typeof value === 'function' ? value.bind(target) : value
  } }) }
})
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({
  async sendMail(mail: { envelope: { to: string[] }; raw: Buffer }) {
    io.deliveries.push(Buffer.from(mail.raw))
    expect(mail.envelope.to).toEqual(['motpart@example.invalid'])
    return { messageId: '<one@example.invalid>', response: '250 2.0.0 OK queued as SYNTHETIC',
      accepted: ['motpart@example.invalid'], rejected: [] }
  },
}) } }))

const s = sharedAddress(stack, io, request => POST(request as NextRequest))
const run = () => processEdielOutbox({ environment: 'production', actorUserId: ACTOR, allCompanies: true })
beforeAll(async () => {
  for (const [k, v] of Object.entries({ ...SMTP_ENV, EDIEL_SMTP_USER: SMTP_ENV.EDIEL_SMTP_FROM })) vi.stubEnv(k, v)
  await stack.start(async db => {
    await prepareSharedAddress(db)
    await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog',
      'gridex_ediel_common_header.source_editions', 'gridex_ediel_header_negative_birth.guide_extensions'])
    await applyForwardMigration(db, '20270120679001_answers_in_arrival_order')
    // ASCII test data has the same bytes in both encodings. PGlite lacks LATIN1.
    await db.exec(`do $$ declare f record; begin for f in select oid from pg_proc where prosrc ~ 'convert_(to|from)' and prosrc ~ '''LATIN1''' loop
      execute regexp_replace(pg_get_functiondef(f.oid), '''LATIN1''', '''UTF8''', 'g'); end loop; end $$`)
    // PGlite cannot execute the deeply nested content checks. Use the same
    // journal entry points as r4456-outbox-unsent-retry for this transport test.
    for (const [schema, journal] of [['gridex_ediel_transport', 'mutate_before_source_retry_v1'],
      ['gridex_outbound_dispatch', 'mutate_before_observed_clock_v1']]) {
      await db.exec(`create or replace function ${schema}.mutate_before_duplicate_protocol_v1(p_input jsonb) returns jsonb
        language sql security definer set search_path to 'pg_catalog' as 'select ${schema}.${journal}($1)'`)
    }
  })
}, 300_000)
afterAll(async () => { vi.unstubAllEnvs(); await stack.stop() })

it('keeps a delivered CONTRL out of automatic retries when both post-SMTP writes fail', async () => {
  s.deliver(file([prodat('1', ID_A)], 'FILE1'))
  await s.runJob()
  await s.seed("delete from ediel_outbox where message_family <> 'CONTRL'")
  const state = () => s.rows<{ id: string; company_id: string; status: string; send_attempt_count: number; current_send_attempt_id: string | null }>(`
    select id,company_id,status,send_attempt_count,current_send_attempt_id from ediel_outbox order by id`)
  const initial = await state()
  expect(initial).toMatchObject([{ company_id: A, status: 'queued', send_attempt_count: 0 }])
  expect(io.deliveries).toHaveLength(0)
  // Sequence increments survive rollback and prove which writes reached SQL.
  await stack.db().exec(`
    create sequence public.test_sent_failure;
    create sequence public.test_uncertain_failure;
    create function public.test_fail_sent_projection() returns trigger language plpgsql security definer as $$
    begin
      if new.status='sent' then perform nextval('public.test_sent_failure');
      else perform nextval('public.test_uncertain_failure'); end if;
      raise exception 'synthetic write outage';
    end $$;
    create trigger test_delivery_failure before update on public.ediel_outbox for each row
      when (old.status='sending' and new.status in ('sent','delivery_uncertain'))
      execute function public.test_fail_sent_projection();`)
  const result = await run()
  expect(io.deliveries, JSON.stringify(result)).toHaveLength(1)
  expect([...io.archive.values()].some(blob => blob.equals(io.deliveries[0]))).toBe(true)
  expect(result).toMatchObject({
    claimed: 1, processed: 1, sent: 0, failed: 0, deliveryUncertain: 1, stoppedBy: 'dependency_failure',
    results: [{ id: initial[0].id, status: 'delivery_uncertain', messageId: '<one@example.invalid>', persistenceFailed: true }],
  })
  expect(await s.rows(`select a.is_called sent,b.is_called uncertain from test_sent_failure a,test_uncertain_failure b`))
    .toEqual([{ sent: true, uncertain: true }])
  const [before] = await state()
  expect(before).toMatchObject({
    id: initial[0].id, company_id: A, status: 'sending', send_attempt_count: 1, current_send_attempt_id: expect.any(String),
  })
  const journal = () => s.rows(`select a.id,a.classification,a.entered_at,a.observed_at,a.provider_result
    from gridex_ediel_transport.attempts a join ediel_outbox o on o.company_id=a.company_id and o.ediel_message_id=a.message_id`)
  const evidence = await journal()
  expect(evidence).toMatchObject([{
    classification: 'accepted', entered_at: expect.anything(), observed_at: expect.anything(),
    provider_result: { smtpCode: 250, messageId: '<one@example.invalid>', queueId: 'SYNTHETIC' },
  }])
  await stack.db().exec('drop trigger test_delivery_failure on ediel_outbox')
  await s.seed("update ediel_outbox set locked_at=now()-interval '11 minutes' where status='sending'")
  // The stale claim is retired once. Healthy subsequent polls must find no work.
  for (const staleDeliveryUncertain of [1, 0, 0]) {
    expect(await run()).toMatchObject({
      claimed: 0, sent: 0, repaired: 0, stoppedBy: 'queue_empty', staleDeliveryUncertain,
    })
    expect(await state()).toEqual([{ ...before, status: 'delivery_uncertain' }])
    expect(await journal()).toEqual(evidence)
    expect(io.deliveries).toHaveLength(1)
  }
  expect(stack.unsupported).toEqual([])
}, 180_000)
