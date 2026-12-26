// r443: PROV.A14, B.Q3
// r4456: TR.37
// Rad 217. Hela kedjan går genom sina riktiga anropare mot verklig SQL (hela GEN-schemat i
// PGlite): brevlådans lagring, tolkningen som håller utbytet, beslutet på plattformens sida,
// kvittensmotorn, den tekniska rutten och utkorgen. Ingenting sänds: nodemailer kastar.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), OTHER = id(2), OPERATOR = id(10), OUTSIDER = id(11), MAILBOX = id(20), ROUTE = id(21), PROFILE = id(22)
const io = vi.hoisted(() => ({ db: null as unknown as PGlite, actor: '', fail: '', beforeTr37: false }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
class Redirect extends Error {}
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Redirect(url) } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: io.actor }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db, { fault: ({ kind, target }) => {
  if (io.fail === `${kind}:${target}`) { io.fail = ''; throw new Error('connection lost') }
} }) }))

// Planen kan vara gjord innan TR.37 blev aktiv. Bara tolkningens lägesval byts; beslutet är oförändrat.
vi.mock('@/lib/ediel/core/inboundServiceChecks', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/ediel/core/inboundServiceChecks')>()
  return { ...actual, applyInboundServiceCheckModes: (findings: Parameters<typeof actual.applyInboundServiceCheckModes>[0]) =>
    actual.applyInboundServiceCheckModes(findings, io.beforeTr37 ? { ...actual.INBOUND_SERVICE_CHECK_MODES, 'A-NUM-NOLLOR': 'logg' } : actual.INBOUND_SERVICE_CHECK_MODES) }
})

import { releaseHeldPackagingContrlAction } from '@/app/admin/ediel/unresolved/actions'
import { listHeldPackagingContrls } from '@/lib/ediel/ack/heldPackagingContrl'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { processInboundEmailMessage } from '@/lib/inbound-mail/edielInboundProcessor'
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { storeMailboxFetchMessage } from '@/lib/inbound-mail/edielMailboxPoller.part-2'
import { applyForwardMigration } from './helpers/forwardMigration'
import { applyPendingMigrations } from './helpers/pendingMigrations'

const SENDER = '7350000000001', RECEIVER = '21660'
let reference = 0
const multi = (patch: (wire: string) => string = wire => wire) => {
  const ref = `ICREF${reference += 1}`
  return patch(`UNA:+.? 'UNB+UNOC:3+${SENDER}:14+${RECEIVER}:ZZ:SUB1+261210:1000+${ref}++23-DDQ-UTILTS'` +
    [1, 2].map(n => `UNH+M${n}+UTILTS:D:02B:UN:E5SE5A'BGM+E66+DOC${ref}${n}+9'DTM+137:202612101000:203'IDE+24+TX${n}'SEQ+Z01+1'QTY+136:1:KWH'UNT+7+M${n}'`).join('') + `UNZ+2+${ref}'`)
}
const rows = async <T,>(sql: string) => (await io.db.query<T>(sql)).rows
const seed = (sql: string) => io.db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
const sha = (value: string) => createHash('sha256').update(value).digest('hex')

/** Tar emot ett original genom brevlådans lagring och låter tolkningen hålla det. Utan automatikens användare köas inget svar
 * vid mottagningen, så här prövas handläggarens väg. Den automatiska vägen prövas i r4456-file-contrl-every-family. */
async function receive(wire: string) {
  const [mailbox] = await rows<never>(`select to_jsonb(m) row from ediel_mailboxes m where id='${MAILBOX}'`)
  const source = `From: sender@example.invalid\r\nTo: ediel@example.invalid\r\nMessage-ID: <${sha(wire)}@example.invalid>\r\nContent-Type: application/edifact\r\n\r\n${wire}`
  const stored = await storeMailboxFetchMessage({ mailbox: (mailbox as { row: never }).row, actorUserId: OPERATOR, message: { source: Buffer.from(source), internalDate: new Date() } })
  expect(await processInboundEmailMessage({ inboundEmailMessageId: stored.id })).toMatchObject({ status: 'manual_review', companyId: null })
  return stored.id
}
const plan = async (mail: string) => (await rows<{ plan: { rawPayload: string; rawPayloadSha256: string; outcome: string; sent: boolean } }>(
  `select match_payload#>'{interchangeService,ombudContrl}' plan from inbound_email_messages where id='${mail}'`))[0].plan
async function release(mail: string, patch: Record<string, string> = {}) {
  const data = new FormData()
  for (const [key, value] of Object.entries({ inboundEmailMessageId: mail, planSha256: (await plan(mail)).rawPayloadSha256, decisionNote: 'Kontrollerad paketering', ...patch })) data.set(key, value)
  try { await releaseHeldPackagingContrlAction(data) } catch (error) {
      if (error instanceof Redirect) return new URL(error.message, 'https://ops.test').searchParams.get('message')
    throw error
  }
  return null
}
type Ack = { raw_payload: string; company_id: string; ack_outcome: string; status: string; related_message_id: string }
const acks = () => rows<Ack>(`select raw_payload, company_id, ack_outcome, status, related_message_id from ediel_messages where direction='outbound'`)
const queue = () => rows<{ company_id: string; status: string; message_family: string; ack_outcome: string; send_attempt_count: number }>(
  `select company_id, status, message_family, ack_outcome, send_attempt_count from ediel_outbox`)
const releases = () => rows<{ company_id: string; decided_by: string; outcome: string }>('select company_id, decided_by, outcome from ediel_packaging_contrl_releases')

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  for (const file of ['20261223310000_ediel_response_risk_notice', '20261223340000_ediel_held_packaging_contrl_release']) await applyForwardMigration(io.db, file)
  await applyPendingMigrations(io.db, '20270104')
  await io.db.exec(readFileSync('supabase/migrations/20261221200001_ediel_rule_edition_t26_anchor.sql', 'utf8'))
  await insertMigrationReferenceRows(io.db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog', 'gridex_ediel_ack_guide.editions', 'gridex_ediel_ack_guide.edition_extensions', 'gridex_ediel_ack_guide.err_reason_source_editions'])
  await io.db.exec('select gridex_ediel_wire_namespace.inspect_legacy_v1()')
  await seed(`insert into auth.users(id,email) values ('${OPERATOR}','drift@example.test'),('${OUTSIDER}','annan@example.test');
    insert into user_profiles(id,email,user_status) values ('${OPERATOR}','drift@example.test','active'),('${OUTSIDER}','annan@example.test','active');
    insert into admin_users(user_id,role,is_active) values ('${OPERATOR}','super_admin',true),('${OUTSIDER}','super_admin',true);
    insert into permissions(key,name,is_active) select key, key, true from unnest(array['communication.read','communication.write','communication.send','ediel.send']) key on conflict do nothing;
    insert into companies(id,name,status,is_active) values ('${COMPANY}','A','active',true),('${OTHER}','B','active',true);
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key) values ('${COMPANY}','${OPERATOR}','active',true,now(),'operations'),('${OTHER}','${OUTSIDER}','active',true,now(),'operations');
    insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values ('${COMPANY}','production','${id(40)}','EdielId','${RECEIVER}',now()-interval '1 day');
    insert into ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,mailbox_type,is_active,is_shared_platform_mailbox) values ('${MAILBOX}',null,'production','Ediel','ediel@example.invalid','shared',true,true);
    insert into communication_routes(id,company_id,route_name,route_scope,environment_type,target_email,is_active,target_system) values ('${ROUTE}','${COMPANY}','CONTRL','ediel_ack','production','sender@example.invalid',true,'production_ediel');
    insert into ediel_route_profiles(id,company_id,communication_route_id,environment,is_active,is_enabled,message_family,business_code,sender_ediel_id,sender_sub_address,receiver_ediel_id,application_reference,mailbox,smtp_host,smtp_port)
      values ('${PROFILE}','${COMPANY}','${ROUTE}','production',true,true,'CONTRL','CONTRL','${RECEIVER}','SUB1','${SENDER}','23-DDQ-UTILTS','ediel@example.invalid','smtp.example.invalid',465)`)
}, 240_000)

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  io.actor = OPERATOR
  io.fail = ''; io.beforeTr37 = false
  for (const [key, value] of Object.entries({ EDIEL_EMAIL_PROVIDER: 'strato', EMAIL_PROVIDER: 'resend', EDIEL_SMTP_FROM: 'ediel@example.invalid', EDIEL_SMTP_HOST: 'smtp.example.invalid', EDIEL_SMTP_PORT: '465', EDIEL_SMTP_USER: 'fixture', EDIEL_SMTP_PASS: 'fixture' })) vi.stubEnv(key, value)
})
afterEach(async () => {
  expect(delivery).not.toHaveBeenCalled()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await seed(`delete from ediel_packaging_contrl_releases; delete from ediel_outbox; delete from ediel_message_events; delete from ediel_messages; delete from inbound_ediel_parse_results;
    delete from inbound_email_messages; delete from ediel_unresolved_items; delete from audit_logs; delete from tenant_actor_identifiers where company_id='${OTHER}';
    delete from gridex_unattributed_intake.physical_claims; delete from gridex_unattributed_intake.technical_births; delete from gridex_unattributed_intake.parse_births; delete from gridex_unattributed_intake.raw_births`)
}, 30_000)

describe('PROV.A14 från hållen plan till exakt en köad CONTRL', () => {
  it('köar planens egna bytes en gång, även vid samtidiga beslut, omkörning och ny tolkning', async () => {
    const wire = multi(), mail = await receive(wire), planned = await plan(mail)
    expect(await acks()).toEqual([])
    expect(await listHeldPackagingContrls()).toEqual([expect.objectContaining({ inboundEmailMessageId: mail, senderEdielId: SENDER, receiverEdielId: RECEIVER, outcome: 'positive', released: false, queued: null })])
    expect(await rows(`select status, extracted_identifiers#>>'{responseRisk,cause}' cause from ediel_unresolved_items`)).toEqual([{ status: 'open', cause: 'interchange_file_content_held' }])

    for (const outcome of await Promise.all([release(mail), release(mail)])) expect(['queued', 'already_queued']).toContain(outcome)
    expect(await release(mail)).toBe('already_queued')
    await processInboundEmailMessage({ inboundEmailMessageId: mail, actorUserId: OPERATOR })
    const [ack] = await acks()
    await processInboundEdielMessage({ actorUserId: OPERATOR, edielMessageId: ack.related_message_id })

    expect(await acks()).toEqual([expect.objectContaining({ raw_payload: planned.rawPayload, company_id: COMPANY, ack_outcome: 'positive' })])
    expect(await queue()).toEqual([{ company_id: COMPANY, status: 'queued', message_family: 'CONTRL', ack_outcome: 'positive', send_attempt_count: 0 }])
    const segments = ack.raw_payload.split("'")
    expect(segments.filter(segment => segment.startsWith('UNH+'))).toHaveLength(1)
    expect(segments.filter(segment => segment.startsWith('UCI+'))).toEqual([expect.stringMatching(/\+1$/)])
    expect(await releases()).toEqual([{ company_id: COMPANY, decided_by: OPERATOR, outcome: 'positive' }])
    // Originalet är tekniskt: ingen juridisk part, ingen kund och ingen affärseffekt.
    expect(await rows(`select company_id, customer_id, raw_payload from ediel_messages where direction='inbound'`)).toEqual([{ company_id: null, customer_id: null, raw_payload: wire }])
    expect((await rows<{ company_id: null }>(`select company_id from inbound_email_messages`))).toEqual([{ company_id: null }])
    expect(await rows(`select status from ediel_unresolved_items`)).toEqual([{ status: 'resolved' }])
    expect(await rows(`select action, actor_user_id from audit_logs where entity_type='inbound_email_message'`)).toEqual([{ action: 'ediel_packaging_contrl_released', actor_user_id: OPERATOR }])
    expect((await listHeldPackagingContrls())[0]).toMatchObject({ released: true, queued: { outboxStatus: 'queued' } })
    // Köposten har ingen egen väg ut: den går genom den ordinarie sändvägen. NY.68: en kvittens stoppas inte av att
    // bolaget saknar godkännande för produktion. Den stannar här i nästa kontroll, eftersom provet saknar inloggning för brevlådan. Inget lämnar provet.
    const [item] = await rows<{ id: string }>('select id from ediel_outbox')
    expect(await sendOutboxItem({ actorUserId: OPERATOR, outboxItemId: item.id })).toMatchObject({ status: 'failed', messageId: null })
    expect(await rows('select status, blocked_reason, last_error from ediel_outbox')).toEqual([{ status: 'failed', blocked_reason: null, last_error: 'ediel_original_mailbox_smtp_custody_required' }])
    // Raden är osänd och försöks inte igen av sig själv, så någon får en uppgift om den.
    expect(await rows(`select company_id, task_type, status from customer_operation_tasks`)).toEqual([{ company_id: COMPANY, task_type: 'ediel_outbox_unsent', status: 'open' }])
    expect(delivery).not.toHaveBeenCalled()
  }, 60_000)

  it('köar en avvisande CONTRL när kuvertet är fel', async () => {
    const mail = await receive(multi(wire => wire.replace('UNZ+2', 'UNZ+1')))
    expect(await release(mail)).toBe('queued')
    expect(await acks()).toEqual([expect.objectContaining({ raw_payload: (await plan(mail)).rawPayload, ack_outcome: 'negative' })])
    expect((await acks())[0].raw_payload).toMatch(/UCI\+[^']*\+4'/)
    expect(await queue()).toHaveLength(1)
  }, 60_000)

  it('en positiv plan från tiden före TR.37 står kvar och köas, en ny plan för samma fel är negativ', async () => {
    const zero = (wire: string) => wire.replace('UNZ+2', 'UNZ+02')
    io.beforeTr37 = true
    const before = await receive(multi(zero))
    io.beforeTr37 = false
    expect(await plan(before)).toMatchObject({ outcome: 'positive' })
    expect(await release(before)).toBe('queued')
    expect(await acks()).toEqual([expect.objectContaining({ raw_payload: (await plan(before)).rawPayload, ack_outcome: 'positive' })])
    const after = await receive(multi(zero))
    expect(await plan(after)).toMatchObject({ outcome: 'negative' })
    expect(await release(after)).toBe('queued')
    expect((await acks()).map(ack => ack.ack_outcome).sort()).toEqual(['negative', 'positive'])
  }, 60_000)

  it.each(['rpc:ediel_record_technical_syntax_facet_v2', 'rpc:ediel_create_outbound_ack_atomic_v1', 'insert:ediel_outbox'])('ett avbrott vid %s fortsätter till exakt en köad CONTRL', async step => {
    const mail = await receive(multi())
    io.fail = step
    expect(await release(mail)).toBe('packaging_release_failed')
    expect(await queue()).toEqual([])
    expect(await release(mail)).toBe('queued')
    expect(await acks()).toHaveLength(1)
    expect(await queue()).toHaveLength(1)
    expect(await releases()).toHaveLength(1)
  }, 60_000)

  it('stoppar obehörig person, ändrad plan, saknad motivering och tvetydig mottagaradress utan spår i kön', async () => {
    const mail = await receive(multi())
    io.actor = OUTSIDER
    expect(await release(mail)).toBe('packaging_release_forbidden')
    io.actor = OPERATOR
    expect(await release(mail, { planSha256: 'a'.repeat(64) })).toBe('packaging_release_plan_changed')
    expect(await release(mail, { decisionNote: 'x' })).toBe('packaging_release_invalid')
    // Två bolag bakom samma tekniska adress: bolaget gissas aldrig.
    await seed(`insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values ('${OTHER}','production','${id(41)}','EdielId','${RECEIVER}',now()-interval '1 day')`)
    expect(await release(mail)).toBe('packaging_release_endpoint_not_unique')
    expect([await acks(), await queue(), await releases()]).toEqual([[], [], []])
    expect(await rows('select count(*)::int n from inbound_ediel_parse_results')).toEqual([{ n: 0 }])
  }, 60_000)

  it('använder en kvittensrutt skapad ur registret när ingen annan finns, med registrets adress', async () => {
    const REGISTRY = id(60), NET = id(61), OWN_ROUTE = id(62), OWN_PROFILE = id(63), address = 'utilts@motpart.example'
    await applyForwardMigration(io.db, '20270102213000_ediel_reply_routes_from_registry')
    await seed(`update ediel_route_profiles set is_enabled=false where id='${PROFILE}';
      insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,party_id,interchange_party_id,registry_market)
        values ('${REGISTRY}','${NET}','production','UTILTS','active',true,true,'smtp','${address}','${SENDER}','${SENDER}','EL');
      insert into communication_routes(id,company_id,route_name,route_scope,environment_type,target_email,is_active,target_system) values ('${OWN_ROUTE}','${COMPANY}','Kvittens UTILTS','ediel_ack','production','${address}',true,'production_ediel');
      insert into ediel_route_profiles(id,company_id,communication_route_id,environment,is_active,is_enabled,message_family,sender_ediel_id,sender_sub_address,receiver_ediel_id,mailbox,smtp_host,smtp_port,encryption_mode,transport_security_mode,tls_required,metadata)
        values ('${OWN_PROFILE}','${COMPANY}','${OWN_ROUTE}','production',true,true,'EDIEL_ACK','${RECEIVER}','SUB1','${SENDER}','ediel@example.invalid','smtp.example.invalid',465,'none','unencrypted',true,'{"replyFamily":"UTILTS","platform_actor_route_id":"${REGISTRY}"}')`)
    try {
      const mail = await receive(multi()); expect(await release(mail)).toBe('queued')
      expect(await rows(`select route_profile_id, receiver_email, application_reference, status from ediel_messages where direction='outbound'`)).toEqual([expect.objectContaining({ route_profile_id: OWN_PROFILE, receiver_email: address, application_reference: '23-DDQ-UTILTS' })])
      expect(await queue()).toEqual([{ company_id: COMPANY, status: 'queued', message_family: 'CONTRL', ack_outcome: 'positive', send_attempt_count: 0 }])
      await seed(`update platform_actor_routes set is_verified=false where id='${REGISTRY}'`)
      expect(await release(await receive(multi()))).not.toBe('queued'); expect(await acks()).toHaveLength(1)
    } finally {
      await seed(`delete from ediel_route_profiles where id='${OWN_PROFILE}'; delete from communication_routes where id='${OWN_ROUTE}'; delete from platform_actor_routes where id='${REGISTRY}'; update ediel_route_profiles set is_enabled=true where id='${PROFILE}'`)
    }
  }, 60_000)

  it('ett flerfaldigt original med en entydig adressägare blir bara ett tekniskt original, utan bolag och utan affär', async () => {
    const wire = multi(), mail = await receive(wire)
    const admitted = await io.db.transaction(async tx => {
      await tx.exec('set local role service_role')
      const parse = (await tx.query<{ id: string }>(`insert into public.inbound_ediel_parse_results(inbound_email_message_id,message_family,message_code,interchange_reference,sender_ediel_id,receiver_ediel_id,receiver_sub_address,application_reference,parsed_payload,raw_payload)
        values ($1,'UTILTS','E66',$2,'${SENDER}','${RECEIVER}','SUB1','23-DDQ-UTILTS',$3,$4) returning id`, [mail, `ICREF${reference}`, JSON.stringify({ rawPayload: wire }), wire])).rows[0].id
      return tx.query('select public.ediel_admit_unattributed_technical_source_v1($1,$2,$3,$4,$5)', [mail, parse, OPERATOR, sha(wire), 'production'])
    }).catch((error: Error) => error.message)
    expect(admitted).toMatchObject({ rows: [{ ediel_admit_unattributed_technical_source_v1: { companyId: null, technicalCompanyId: COMPANY, authorizesBusinessEffect: false } }] })
    expect(await acks()).toEqual([])
    expect(await rows(`select has_function_privilege(r, f, 'execute') ok from unnest(array['anon','authenticated']) r,
      unnest(array['gridex_release_held_packaging_contrl_v1(uuid,text,jsonb,text,uuid)','gridex_read_held_packaging_originals_v1(uuid,integer)']) f`)).toEqual(Array(4).fill({ ok: false }))
  }, 60_000)
})
