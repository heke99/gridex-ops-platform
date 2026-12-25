// r4456: TR.12, TR.15, NY.53
// Ett svar som säkert inte har lämnat oss försöks igen av sig självt. Riktig mottagning, utkorg, sändjournal, databas
// och anslutning. Bara e-postbiblioteket är lokalt, och alla uppgifter är påhittade.
import { createServer } from 'node:net'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { A, ACTOR, B, file, ID_A, ID_B, MEMBER_A, MEMBER_B, prepareSharedAddress, prodat, sharedAddress, SMTP_ENV } from './helpers/sharedAddressStack'

type Socket = { getSocket: (options: object, done: (error: Error | null) => void) => void }
const stack = createNativeRestStack()
const inbox = vi.hoisted(() => ({ sources: [] as Array<{ uid: number; source: Buffer }> }))
const server = vi.hoisted(() => ({ mode: 'accept' as 'accept' | 'connect' | 'lost', calls: [] as string[], fault: null as null | ((name: string, args: Record<string, unknown>) => object | null), archive: new Map<string, Buffer>(), archiveDown: false }))
vi.mock('nodemailer', () => ({ default: { createTransport: (options: Socket) => ({ sendMail: async (mail: { envelope?: { to: unknown }; raw?: Buffer; to?: string }) => {
  // Samma ordning som biblioteket: först anslutningen, sedan SMTP.
  if (server.mode === 'connect') await new Promise((resolve, reject) => options.getSocket(options, error => error ? reject(error) : resolve(null)))
  server.calls.push(String(mail.raw ?? ''))
  if (server.mode === 'lost') throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET', syscall: 'read', command: 'DATA' })
  return { messageId: `<prov-${server.calls.length}@example.invalid>`, response: '250 2.0.0 Ok: queued as PROV', accepted: ['motpart@example.invalid'], rejected: [] }
} }) } }))
vi.mock('@/lib/supabase/service', async original => {
  const actual = await original<{ supabaseService: object }>()
  return { ...actual, supabaseService: new Proxy(actual.supabaseService, { get(target, key) {
    if (key === 'storage') return { from: () => ({
      upload: async (path: string, raw: Buffer) => { if (!server.archiveDown) server.archive.set(path, raw); return { error: null } },
      download: async (path: string) => server.archiveDown ? { data: null, error: { name: 'StorageApiError', message: 'Bad Gateway', status: 502, statusCode: '502' } }
        : { data: new Blob([new Uint8Array(server.archive.get(path) ?? [])]), error: null },
    }) }
    const value = Reflect.get(target, key)
    if (key !== 'rpc') return typeof value === 'function' ? value.bind(target) : value
    return (name: string, args: Record<string, unknown>) => {
      const error = server.fault?.(name, args)
      if (!error) return value.call(target, name, args)
      // Svaret kan gå förlorat fast databasen har sparat anropet.
      const stored = (error as { stored?: boolean }).stored ? value.call(target, name, args) : null
      return Promise.resolve(stored).then(() => ({ data: null, error, status: 500 }))
    }
  } }) }
})
vi.mock('@/lib/ediel/outbox/projectSentSources', () => ({ projectSentEdielSourceState: async () => undefined }))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: async () => 'a2210000-0000-4000-8000-000000000013' }))
vi.mock('@/lib/inbound-mail/normalSwitchBirthProfile', () => ({ resolveNormalSwitchBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>()
  return { ...actual, pollEdielMailbox: async ({ mailbox: box }: Parameters<typeof actual.pollEdielMailbox>[0]) => {
    const stored: string[] = []
    for (const { uid, source } of inbox.sources.splice(0)) stored.push((await actual.storeMailboxFetchMessage({ mailbox: box, message: { uid, internalDate: new Date(Date.now() - 60_000 + uid * 1000), source },
      transport: { accountScope: 'c'.repeat(64), folder: 'INBOX', uidValidity: 1 } })).id)
    return { mailboxId: box.id, mailboxName: box.mailbox_name, companyId: box.company_id, environment: box.environment, outcome: 'complete', fetched: stored.length, stored: stored.length, deduped: 0, errors: [], inboundEmailMessageIds: stored, dedupedInboundEmailMessageIds: [] }
  } }
})

import { POST } from '@/app/api/internal/inbound-mail/cron/route'
import { processEdielOutbox } from '@/lib/ediel/outbox/processEdielOutbox'

const s = sharedAddress(stack, inbox, request => POST(request as NextRequest))
type Row = { id: string; company_id: string; message: string; status: string; last_error: string | null; attempts: number; wait: number | null; reference: string }
const queue = () => s.rows<Row>(`select o.id,o.company_id,o.ediel_message_id message,o.status,o.last_error,o.attempts,m.interchange_reference reference,
  round(extract(epoch from w.not_before-clock_timestamp())/60)::int wait from ediel_outbox o join ediel_messages m on m.id=o.ediel_message_id
  left join ediel_smtp_throttle_waits w on w.outbox_id=o.id order by o.priority,o.queued_at,o.id`)
const cases = () => s.rows(`select company_id,status,priority from customer_operation_tasks where task_type='ediel_outbox_unsent' order by company_id`)
const alarms = () => s.rows(`select company_id,status,severity from ediel_drift_alarms where alarm_kind='outbox_unsent' order by company_id`)
const run = () => processEdielOutbox({ environment: 'production', actorUserId: ACTOR, allCompanies: true })
/** Väntetiden har gått. */
const later = () => s.seed(`update ediel_smtp_throttle_waits set not_before=now()-interval '1 second'`)
/** Arbetaren dog. Raden är fortfarande tagen när tio minuter har gått. */
const abandoned = () => s.seed(`update ediel_outbox set locked_at=now()-interval '11 minutes' where status='sending'`)
async function answers(...companies: string[]) {
  companies.forEach((company, i) => s.deliver(file([prodat('1', company)], `FIL${i + 1}`)))
  await s.runJob()
  // Ett svar per bolag räcker; affärssvaren har sin egen ordning efter CONTRL.
  await s.seed(`delete from ediel_outbox where message_family<>'CONTRL'`)
  const rows = await queue()
  expect(rows.map(row => row.status)).toEqual(companies.map(() => 'queued'))
  return rows
}
let closedPort = ''

beforeAll(async () => {
  for (const [key, value] of Object.entries({ ...SMTP_ENV, EDIEL_SMTP_USER: SMTP_ENV.EDIEL_SMTP_FROM })) vi.stubEnv(key, value)
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve))
  closedPort = String((probe.address() as { port: number }).port)
  await new Promise(resolve => probe.close(resolve))
  await stack.start(async db => {
    await prepareSharedAddress(db)
    await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog', 'gridex_ediel_common_header.source_editions', 'gridex_ediel_header_negative_birth.guide_extensions'])
    await applyForwardMigration(db, '20270120656001_ediel_unsent_outbox_retry')
    // PGlite saknar omvandlingen till LATIN1. Provets filer är ren ASCII, så bytena är desamma i UTF8.
    await db.exec(`do $$ declare f record; begin for f in select oid from pg_proc where prosrc ~ 'convert_(to|from)' and prosrc ~ '''LATIN1''' loop
      execute regexp_replace(pg_get_functiondef(f.oid), '''LATIN1''', '''UTF8''', 'g'); end loop; end $$`)
    // PGlite har för liten stack för journalens drygt tjugo lager av innehållskontroller. De har egna prov och rör inte
    // försöket. Här går anropet direkt från det yttersta lagret, med omkön och väntetiderna, till de två journalerna.
    for (const [schema, journal] of [['gridex_ediel_transport', 'mutate_before_source_retry_v1'], ['gridex_outbound_dispatch', 'mutate_before_observed_clock_v1']]) {
      await db.exec(`create or replace function ${schema}.mutate_before_duplicate_protocol_v1(p_input jsonb) returns jsonb
        language sql security definer set search_path to 'pg_catalog' as 'select ${schema}.${journal}($1)'`)
    }
  })
}, 600_000)
afterAll(async () => { vi.unstubAllEnvs(); await stack.stop() })
beforeEach(async () => {
  server.mode = 'accept'; server.calls = []; server.fault = null; server.archiveDown = false
  vi.stubEnv('EDIEL_SMTP_HOST', SMTP_ENV.EDIEL_SMTP_HOST); vi.stubEnv('EDIEL_SMTP_PORT', SMTP_ENV.EDIEL_SMTP_PORT)
  await s.clear()
  await s.seed(`delete from customer_operation_tasks; delete from ediel_drift_alarms; delete from ediel_smtp_throttle_waits; delete from gridex_ediel_transport.reservations; delete from gridex_ediel_transport.attempts`)
}, 60_000)

it.each(['nekad anslutning', 'DNS-fel'])('%s köar om samma fil, avslutar körningen och sänder en gång när servern svarar', async kind => {
  const [first, second] = await answers(ID_A, ID_B)
  server.mode = 'connect'
  if (kind === 'nekad anslutning') { vi.stubEnv('EDIEL_SMTP_HOST', '127.0.0.1'); vi.stubEnv('EDIEL_SMTP_PORT', closedPort) }
  const stopped = await run()
  expect(stopped, JSON.stringify([stopped, await queue()])).toMatchObject({ claimed: 1, sent: 0, failed: 0, deliveryUncertain: 0, stoppedBy: 'smtp_unavailable' })
  expect(server.calls).toEqual([])
  const [waiting] = (await queue()).filter(row => row.id === first.id)
  expect(waiting).toMatchObject({ status: 'queued', wait: 1, reference: first.reference, message: first.message })
  expect(waiting.last_error).toMatch(/^ediel_smtp_connection_retry_wait: .*(ECONNREFUSED|ENOTFOUND|EAI_AGAIN)/)
  // Resten av kön har inte rörts.
  expect((await queue()).find(row => row.id === second.id)).toMatchObject({ status: 'queued', attempts: 0, last_error: null })

  server.mode = 'accept'
  expect(await run()).toMatchObject({ claimed: 1, sent: 1 })
  expect((await queue()).find(row => row.id === first.id)).toMatchObject({ status: 'queued' })
  await later()
  expect(await run()).toMatchObject({ claimed: 1, sent: 1 })
  await later()
  expect(await run()).toMatchObject({ claimed: 0 })
  expect(server.calls).toHaveLength(2)
  expect((await queue()).map(row => [row.status, row.reference])).toEqual([['sent', first.reference], ['sent', second.reference]])
}, 180_000)

it('en server som är borta länge ger ett brådskande ärende i rätt bolag, växande väntan och ingen förlorad fil', async () => {
  const [row] = await answers(ID_A)
  server.mode = 'connect'
  const waits: Array<number | null> = []
  for (let attempt = 1; attempt <= 7; attempt += 1) {
    await run()
    const [now] = await queue()
    expect(now).toMatchObject({ status: 'queued', message: row.message })
    waits.push(now.wait)
    expect(await cases()).toEqual(attempt < 3 ? [] : [{ company_id: A, status: 'open', priority: 'urgent' }])
    await later()
  }
  expect(waits).toEqual([1, 2, 4, 8, 8, 8, 8])
  expect(await alarms()).toEqual([{ company_id: A, status: 'open', severity: 'critical' }])
  expect(await s.rows(`select company_id,urgent from gridex_ops_alarm_mail_queue_v1() where kind='outbox_unsent'`)).toEqual([{ company_id: A, urgent: true }])
  expect(await s.visibleTo(MEMBER_A, 'customer_operation_tasks')).toContain('ediel_outbox_unsent')
  expect(await s.visibleTo(MEMBER_B, 'customer_operation_tasks')).not.toContain('ediel_outbox_unsent')
  server.mode = 'accept'
  expect(await run()).toMatchObject({ sent: 1 })
  expect(server.calls).toHaveLength(1)
  expect(await cases()).toEqual([{ company_id: A, status: 'done', priority: 'urgent' }])
  expect(await alarms()).toMatchObject([{ company_id: A, status: 'resolved' }])
}, 180_000)

it('ett tillfälligt databasfel före sändningen försöks fem gånger inom svarstiden och blir sedan ett ärende', async () => {
  const [row] = await answers(ID_B)
  server.fault = (name, args) => name === 'gridex_ediel_transport_attempt_v1' && (args.p_input as { action: string }).action === 'prepare'
    ? { code: '57014', message: 'canceling statement due to statement timeout' } : null
  const waits: number[] = []
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const result = await run()
    const [now] = await queue()
    if (attempt < 5) {
      expect(now, JSON.stringify(result)).toMatchObject({ status: 'queued', message: row.message })
      expect(result.stoppedBy).not.toBe('smtp_unavailable')
      waits.push(now.wait!)
      expect(await cases()).toEqual([])
    } else expect(now).toMatchObject({ status: 'failed' })
    await later()
  }
  expect(waits).toEqual([1, 2, 4, 8])
  // Kön körs var femte minut, så varje väntan kan bli upp till fem minuter längre.
  expect(waits.reduce((sum, wait) => sum + Math.ceil(wait / 5) * 5, 0)).toBeLessThanOrEqual(30)
  expect(await cases()).toEqual([{ company_id: B, status: 'open', priority: 'urgent' }])
  expect(await alarms()).toMatchObject([{ company_id: B, status: 'open' }])
  expect(await run()).toMatchObject({ claimed: 0 })
  expect(server.calls).toEqual([])

  // En handläggare köar om. Räkningen börjar på nytt och ärendet stängs när filen har sänts.
  await s.seed(`update ediel_outbox set status='queued',last_error=null where id='${row.id}'`)
  await run()
  expect((await queue())[0]).toMatchObject({ status: 'queued', wait: 1 })
  server.fault = null
  await later()
  expect(await run()).toMatchObject({ sent: 1 })
  expect(await cases()).toEqual([{ company_id: B, status: 'done', priority: 'urgent' }])
}, 180_000)

it('filarkivet svarar inte: raden väntar och sänds när arkivet är tillbaka', async () => {
  await answers(ID_A)
  server.archiveDown = true
  await run()
  expect(await queue()).toMatchObject([{ status: 'queued', wait: 1, last_error: expect.stringMatching(/^ediel_unsent_retry_wait: /) }])
  server.archiveDown = false
  await later()
  expect(await run()).toMatchObject({ sent: 1 })
}, 180_000)

it.each(['före', 'efter'])('journalen svarar inte när försöket ska börja, felet kom %s att det sparades: raden köas om', async when => {
  const [row] = await answers(ID_A)
  let failed = false
  server.fault = (name, args) => {
    if (failed || name !== 'gridex_ediel_transport_attempt_v1' || (args.p_input as { action: string }).action !== 'enter') return null
    failed = true
    return { code: '57014', message: 'canceling statement due to statement timeout', stored: when === 'efter' }
  }
  await run()
  expect(server.calls).toEqual([])
  expect((await queue())[0]).toMatchObject({ status: 'queued', wait: 1, message: row.message })
  await later()
  expect(await run()).toMatchObject({ sent: 1 })
  expect(server.calls).toHaveLength(1)
}, 180_000)

it('ett varaktigt fel försöks inte igen men blir ett ärende', async () => {
  await answers(ID_A)
  server.fault = name => name === 'gridex_ediel_transport_attempt_v1' ? { code: '23514', message: 'ediel_transport_binding_invalid' } : null
  await run()
  expect(await queue()).toMatchObject([{ status: 'failed', wait: null }])
  expect(await cases()).toEqual([{ company_id: A, status: 'open', priority: 'urgent' }])
  server.fault = null
  expect(await run()).toMatchObject({ claimed: 0 })
  expect(server.calls).toEqual([])
}, 180_000)

it('ett avbrott efter anslutningen kräver kontakt med motparten och köas aldrig om', async () => {
  await answers(ID_A)
  server.mode = 'lost'
  expect(await run()).toMatchObject({ deliveryUncertain: 1 })
  server.mode = 'accept'
  for (let i = 0; i < 2; i += 1) { await later(); await abandoned(); expect(await run()).toMatchObject({ claimed: 0 }) }
  expect(await queue()).toMatchObject([{ status: 'delivery_uncertain' }])
  expect(server.calls).toHaveLength(1)
}, 180_000)

/** Arbetaren dör i ett visst steg: varje anrop därefter saknar svar, och tio minuter senare tas raden igen. */
const dies = async (when: (name: string, args: Record<string, unknown>) => boolean) => {
  let dead = false
  server.fault = (name, args) => (dead ||= when(name, args)) && /transport_attempt|outbox|dispatch/.test(name) ? { code: '08006', message: 'connection failure' } : null
  await run().catch(() => null)
  server.fault = null
  await abandoned()
}
const action = (wanted: string) => (name: string, args: Record<string, unknown>) => name === 'gridex_ediel_transport_attempt_v1' && (args.p_input as { action: string }).action === wanted

it.each(['prepare', 'enter'])('arbetaren dör vid %s: raden köas om och filen sänds en gång', async step => {
  const [row] = await answers(ID_A)
  await dies(action(step))
  expect(server.calls).toEqual([])
  await run()
  expect((await queue())[0], JSON.stringify(await queue())).toMatchObject({ status: 'queued', message: row.message })
  await later()
  expect(await run()).toMatchObject({ sent: 1 })
  expect(server.calls).toHaveLength(1)
}, 180_000)

it('arbetaren dör sedan servern tagit emot filen: raden köas aldrig om', async () => {
  await answers(ID_A)
  await dies(action('observe'))
  expect(server.calls).toHaveLength(1)
  for (let i = 0; i < 2; i += 1) { await later(); await run() }
  expect((await queue())[0].status).toBe('delivery_uncertain')
  expect(server.calls).toHaveLength(1)
}, 180_000)

it('en arbetare som har förlorat raden får inte köa om den, och två arbetare sänder en gång', async () => {
  const [row] = await answers(ID_A)
  const retry = (company: string, attempt: string, worker: string) => s.rows<{ state: string }>(`select gridex_retry_unsent_ediel_outbox_v1($1,$2,$3,$4,'prov')->>'state' state`, [company, row.id, attempt, worker])
  const attempt = '00000000-0000-4000-8000-0000000000a1'
  await s.seed(`update ediel_outbox set status='sending',locked_by='ny',locked_at=now(),current_send_attempt_id='${attempt}' where id='${row.id}'`)
  expect(await retry(A, attempt, 'gammal')).toEqual([{ state: 'not_owned' }])
  expect(await retry(A, '00000000-0000-4000-8000-0000000000a2', 'ny')).toEqual([{ state: 'not_owned' }])
  expect(await retry(B, attempt, 'ny')).toEqual([{ state: 'not_owned' }])
  expect((await queue())[0].status).toBe('sending')
  await s.seed(`update ediel_outbox set status='queued',locked_by=null,locked_at=null,current_send_attempt_id=null where id='${row.id}'`)
  const runs = await Promise.all([run(), run()])
  expect(runs.reduce((sum, item) => sum + item.sent, 0)).toBe(1)
  expect(server.calls).toHaveLength(1)
}, 180_000)

it.each([
  ['pre_connect_negative', { error: { phase: 'before_implicit_tls', code: 'ECONNREFUSED' } }, 'queued'],
  ['unknown', { error: { code: 'ECONNRESET' } }, 'may_have_left'],
  ['utan utfall', null, 'may_have_left'],
])('journalen för Z08H, %s: raden köas bara om när filen säkert är osänd', async (classification, provider, expected) => {
  const [row] = await answers(ID_A)
  const attempt = '00000000-0000-4000-8000-0000000000b1', lane = 'gridex_outbound_dispatch'
  const event = (kind: string, facts: object) => `insert into ${lane}.events(message_id,attempt_id,company_id,environment,kind,facts) values ('${row.message}','${attempt}','${A}','production','${kind}','${JSON.stringify(facts)}');`
  await s.seed(`delete from ${lane}.events; delete from ${lane}.reservations; delete from ${lane}.attempts;
    update ediel_outbox set status='sending',locked_by='h',locked_at=now(),current_send_attempt_id='${attempt}' where id='${row.id}';
    insert into ${lane}.originals(message_id,company_id,environment,raw_payload,payload_hash,facts) values ('${row.message}','${A}','production','prov','prov','{}');
    insert into ${lane}.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding) values ('${attempt}','${row.message}','${A}','production','${ACTOR}','{"kind":"worker","sendAttemptId":"${attempt}"}','{}');
    insert into ${lane}.reservations values ('${row.message}','${attempt}','provider_call_entered');
    ${event('provider_call_entered', {})}${provider ? event('provider_result', { classification, provider }) : ''}`)
  const [answer] = await s.rows<{ result: object }>(`select gridex_retry_unsent_ediel_outbox_v1($1,$2,$3,'h','prov') result`, [A, row.id, attempt])
  expect(answer.result).toMatchObject(expected === 'queued' ? { state: 'queued', connection: true } : { state: expected })
  expect((await queue())[0].status).toBe(expected === 'queued' ? 'queued' : 'sending')
  expect(await s.rows(`select state from ${lane}.reservations`)).toEqual([{ state: expected === 'queued' ? 'released' : 'provider_call_entered' }])
}, 180_000)

it('en rad utan körjournal blir osäker leverans som förut', async () => {
  const [row] = await answers(ID_A)
  await s.seed(`update ediel_outbox set status='sending',locked_by='okänd',locked_at=now()-interval '11 minutes',current_send_attempt_id=gen_random_uuid() where id='${row.id}'`)
  await run()
  expect((await queue())[0].status).toBe('delivery_uncertain')
  expect(server.calls).toEqual([])
}, 180_000)

it('bara tjänsten får köa om', async () => {
  for (const role of ['anon', 'authenticated']) expect(await s.rows(`select has_function_privilege($1,'public.gridex_retry_unsent_ediel_outbox_v1(uuid,uuid,uuid,text,text)','execute') allowed,
    has_table_privilege($1,'gridex_ediel_transport.unsent_retries_v1','select') readable`, [role])).toEqual([{ allowed: false, readable: false }])
})
