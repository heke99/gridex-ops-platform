// r4456: SV.11, F01, B.Q22, R5.01, PV.01, KQ4, KQ7, IN.01, IN.09, IN.10, VA10
// Hela kedjan mot verklig SQL (hela schemat i PGlite): brevlådans lagring, tolkningen, den tekniska
// förvaringen, beslutet i databasen, kvittensmotorn, rutten och utkorgen. Ingenting sänds: nodemailer kastar.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { PGlite } from '@electric-sql/pglite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { ALIGNMENT } from './helpers/r443ProductionForm'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), OTHER = id(2), THIRD = id(3), OPERATOR = id(10), OUTSIDER = id(11), MAILBOX = id(20)
const io = vi.hoisted(() => ({ db: null as unknown as PGlite, fail: '', admin: true, plain: null as string | null, boundTo: null as string | null }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => { if (!io.admin) throw new Error('forbidden'); return { userId: '00000000-0000-4000-8000-000000000010' } } }))
vi.mock('@/lib/ediel/transport/smime', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/ediel/transport/smime')>()
  return { ...actual, unpackInboundSmimeIfNeeded: async (input: Parameters<typeof actual.unpackInboundSmimeIfNeeded>[0]) => io.plain === null ? actual.unpackInboundSmimeIfNeeded(input)
    : { detected: true, decryptedText: io.plain, encryptedPayloadRef: `inbound-smime://${createHash('sha256').update(io.boundTo ?? input.rawEmail ?? '').digest('hex').slice(0, 32)}`,
      securityStatus: 'decrypted' as const, validationError: null, matchedCertificateId: '00000000-0000-4000-8000-000000000050' } }
})
// Det vanliga APERAK-utkastet (buildAperakDraft) bär alltid en frist, svaret vid fel mottagare gör det inte.
// Alla svar går genom samma port, så proven skickar med fristen här för att pröva porten mot driftens villkor.
vi.mock('@/lib/ediel/core/atomicAckPersistence', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/ediel/core/atomicAckPersistence')>()
  return { ...actual, persistAtomicOutboundAck: (input: Parameters<typeof actual.persistAtomicOutboundAck>[0], authority: Parameters<typeof actual.persistAtomicOutboundAck>[1]) =>
    actual.persistAtomicOutboundAck({ ...input, ...(authority.ackFamily === 'APERAK' ? { ackDueAt: new Date(Date.now() + 1_800_000).toISOString() } : {}) }, authority) }
})
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db, { fault: ({ kind, target }) => { if (io.fail === `${kind}:${target}`) { io.fail = ''; throw new Error('connection lost') } } })
  const rpc = client.rpc.bind(client)
  // Provklienten saknar abortSignal på anrop.
  return { supabaseService: Object.assign(client, { rpc: (...input: Parameters<typeof rpc>) => { const call = rpc(...input); return Object.assign(call, { abortSignal: () => call }) } }) }
})

vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => pgliteServiceClient(() => io.db) }))
import { listUnattributedCases } from '@/lib/ediel/operations/unattributedNotices'
import WrongRecipientErasureSettings from '@/app/admin/ediel/settings/WrongRecipientErasureSettings'
import { resolveWrongRecipientNoticeAction } from '@/app/admin/ediel/unresolved/actions'
import { renderAlarmMail } from '@/lib/ediel/operations/alarmMail'
import { eraseAnsweredWrongRecipientContent, readWrongRecipientErasureSetting, saveWrongRecipientErasureSetting } from '@/lib/ediel/operations/wrongRecipientErasure'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { prodatAperakInvalidPrefix } from '@/lib/ediel/prodat/prodatAperakText'
import { processInboundEmailMessage } from '@/lib/inbound-mail/edielInboundProcessor'
import { storeMailboxFetchMessage } from '@/lib/inbound-mail/edielMailboxPoller.part-2'
import { removeWrongRecipientMail } from '@/lib/inbound-mail/removeWrongRecipientMail'

const SCOPE = 'a'.repeat(64)
const SENDER = '7350000000001', RECEIVER = '21660', WRONG = '7300000000099'
let reference = 0
let settingAtBirth: unknown[] = []
const z04 = (receiver = WRONG, patch: (wire: string) => string = wire => wire) => {
  const ref = `WR${reference += 1}`
  return patch(["UNA:+.? '", `UNB+UNOC:3+${SENDER}:14+${RECEIVER}:ZZ:SUB1+261210:1000+${ref}++23-DDQ-PRODAT'`,
    "UNH+M1+PRODAT:D:97A:UN:E2SE6A'", `BGM+Z04+DOC${ref}+9'`, "DTM+137:202612101000:203'", `NAD+FR+${SENDER}:160:SVK+++++++SE'`, `NAD+DO+${receiver}:160:SVK+++++++SE'`,
    "LIN+1++735999000000000001:::9'", "RFF+LI:OBJ1'", "LIN+2++735999000000000002:::9'", "RFF+LI:OBJ2'", "UNT+10+M1'", `UNZ+1+${ref}'`].join(''))
}
const rows = async <T,>(sql: string) => (await io.db.query<T>(sql)).rows
const seed = (sql: string) => io.db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
const mimeOf = (wire: string) => `Content-Type: application/edifact\r\n\r\n${wire}`

async function store(wire: string, mime = mimeOf(wire), uid?: number, letter = '', at = new Date()) {
  const [mailbox] = await rows<{ row: never }>(`select to_jsonb(m) row from ediel_mailboxes m where id='${MAILBOX}'`)
  const source = `From: sender@example.invalid\r\nTo: ediel@example.invalid\r\nMessage-ID: <${wire.match(/UNZ\+\d\+(\w+)/)![1]}${letter}@example.invalid>\r\nMIME-Version: 1.0\r\n${mime}`
  const stored = await storeMailboxFetchMessage({ mailbox: mailbox.row, actorUserId: OPERATOR, message: { source: Buffer.from(source), internalDate: at, uid },
    ...(uid ? { transport: { accountScope: SCOPE, folder: 'INBOX', uidValidity: 7 } } : {}) })
  return stored.id
}
async function receive(...input: Parameters<typeof store>) {
  const mail = await store(...input)
  expect(await processInboundEmailMessage({ inboundEmailMessageId: mail, actorUserId: OPERATOR })).toMatchObject({ status: 'manual_review', companyId: null })
  return mail
}
const originals = () => rows<{ id: string; company_id: string | null; raw_payload: string }>(`select id, company_id, raw_payload from ediel_messages where direction='inbound' and message_family='PRODAT'`)
async function answer(wire: string, mime?: string, uid?: number) {
  const mail = await receive(wire, mime, uid)
  const [original] = await originals()
  if (original) await processInboundEdielMessage({ actorUserId: OPERATOR, edielMessageId: original.id })
  return { mail, original }
}
const acks = (family = 'APERAK') => rows<{ id: string; company_id: string; raw_payload: string; ack_outcome: string; related_message_id: string }>(
  `select id, company_id, raw_payload, ack_outcome, related_message_id from ediel_messages where direction='outbound' and message_family='${family}'`)
const queue = () => rows(`select company_id, message_family, status, send_attempt_count from ediel_outbox order by message_family`)
const cases = () => rows<{ issue_type: string; status: string; cause: string | null; reason: string; company_id: string | null }>(
  `select issue_type, status, extracted_identifiers#>>'{responseRisk,cause}' cause, reason, company_id from ediel_unresolved_items order by issue_type desc`)
const notes = () => rows<{ message: string }>(`select message from ediel_message_events where message like 'APERAK skapades inte%'`)
const decide = (source: string, actor: string) => io.db.transaction(async tx => {
  await tx.exec('set local role service_role')
  return (await tx.query<{ d: { status: string; reason?: string } }>('select public.ediel_decide_prodat_wrong_recipient_v1($1,$2) d', [source, actor])).rows[0].d
}).catch((error: Error) => error.message)
const actorId = (company: string, value: string, extra = '') => `insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from${extra ? ',valid_to' : ''})
  values ('${company}','production','${id(company === COMPANY ? 40 : 41)}','EdielId','${value}',now()-interval '9 days'${extra})`

// Aktörsregistret. Påhittade aktörer och nummer.
const registered = (actor: number, org = '5599999999') => `insert into platform_market_actors(id,name,org_number) values ('${id(actor)}','Aktör','${org}');
  insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value) values ('${id(actor)}','EdielId','${WRONG}')`
const agent = (actor: number) => `insert into tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,is_enabled) values ('${OTHER}','production','${id(actor)}','ediel_transport_agent',false)`

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  // Går att köra om: samma resultat före och efter att schema.sql har fångat migreringen.
  for (const file of ['20261227200000_ediel_wrong_recipient_negative_aperak.sql', '20261227300000_ediel_wrong_recipient_erasure.sql', '20261231500000_ediel_wrong_recipient_log_redaction.sql', '20261231700000_ops_alarm_mail_wrong_recipient.sql', '20270120569001_wrong_recipient_contrl_review.sql']) {
    for (let pass = 0; pass < 2; pass += 1) await applyForwardMigration(io.db, file)
  }
  await applyForwardMigration(io.db, '20261231886000_ediel_tenant_tables_forced_row_security.sql')
  await applyForwardMigration(io.db, '20270120520000_last_resort_area_hold.sql')
  await applyForwardMigration(io.db, '20270120521000_ediel_outbox_contrl_order.sql')
  await applyForwardMigration(io.db, '20270120540200_ediel_wrong_recipient_answer_hold.sql')
  await applyForwardMigration(io.db, '20270120669001_wrong_recipient_resent_content.sql')
  await applyForwardMigration(io.db, '20270120666001_cases_outlive_customer_ending.sql')
  // Kolumnrätten på olösta meddelanden. Samma fil körs i drift.
  await applyForwardMigration(io.db, '20270120679280_ediel_unresolved_notice_columns.sql')
  // Driftens villkor för svarsfristen. Det saknas i schema.sql: utan det märks inte att ett svar aldrig kan sparas i drift.
  const ackDue = [...ALIGNMENT.matchAll(/\$q\$(CHECK \(\(\(ack_due_at IS NULL\)[^$]*)\$q\$/g)].at(-1)![1]
  await io.db.exec(`alter table ediel_messages add constraint ediel_messages_ack_due_requires_pending_ack ${ackDue}`)
  settingAtBirth = await rows('select enabled, updated_by from ediel_wrong_recipient_erasure_settings')
  const generator = createRequire(import.meta.url)('../scripts/generate-ediel-rule-edition-sql.cjs') as { buildEdition: (root: string) => unknown; renderBlock: (edition: unknown) => string }
  await io.db.exec(generator.renderBlock(generator.buildEdition(process.cwd())))
  await insertMigrationReferenceRows(io.db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog', 'gridex_ediel_ack_guide.editions', 'gridex_ediel_ack_guide.edition_extensions', 'gridex_ediel_ack_guide.err_reason_source_editions',
    'gridex_ediel_common_header.source_editions', 'public.ediel_rule_packs', 'public.ediel_rule_pack_sources'])
  await io.db.exec('select gridex_ediel_wire_namespace.inspect_legacy_v1()')
  const route = (n: number, family: string) => `insert into communication_routes(id,company_id,route_name,route_scope,environment_type,target_email,is_active,target_system) values ('${id(n)}','${COMPANY}','${family}','ediel_ack','production','sender@example.invalid',true,'production_ediel');
    insert into ediel_route_profiles(id,company_id,communication_route_id,environment,is_active,is_enabled,message_family,business_code,sender_ediel_id,sender_sub_address,receiver_ediel_id,application_reference,mailbox,smtp_host,smtp_port)
      values ('${id(n + 1)}','${COMPANY}','${id(n)}','production',true,true,'${family}','${family}','${RECEIVER}','SUB1','${SENDER}','23-DDQ-PRODAT','ediel@example.invalid','smtp.example.invalid',465);`
  await seed(`insert into auth.users(id,email) values ('${OPERATOR}','drift@example.test'),('${OUTSIDER}','annan@example.test');
    insert into user_profiles(id,email,user_status) values ('${OPERATOR}','drift@example.test','active'),('${OUTSIDER}','annan@example.test','active');
    insert into admin_users(user_id,role,is_active) values ('${OPERATOR}','super_admin',true);
    insert into permissions(key,name,is_active) select key, key, true from unnest(array['communication.read','communication.write','communication.send','ediel.send']) key on conflict do nothing;
    insert into companies(id,name,status,is_active) values ('${COMPANY}','A','active',true),('${OTHER}','B','active',true),('${THIRD}','C','active',true);
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key) values ('${COMPANY}','${OPERATOR}','active',true,now(),'operations'),('${OTHER}','${OUTSIDER}','active',true,now(),'operations'),('${THIRD}','${OUTSIDER}','active',true,now(),'operations');
    ${actorId(COMPANY, RECEIVER)};
    insert into ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,mailbox_type,is_active,is_shared_platform_mailbox) values ('${MAILBOX}',null,'production','Ediel','ediel@example.invalid','shared',true,true);
    ${route(21, 'CONTRL')} ${route(31, 'APERAK')}`)
}, 240_000)

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  Object.assign(io, { fail: '', admin: true, plain: null, boundTo: null })
  for (const [key, value] of Object.entries({ EDIEL_EMAIL_PROVIDER: 'strato', EMAIL_PROVIDER: 'resend', EDIEL_SMTP_FROM: 'ediel@example.invalid', EDIEL_SMTP_HOST: 'smtp.example.invalid',
    EDIEL_SMTP_PORT: '465', EDIEL_SMTP_USER: 'fixture', EDIEL_SMTP_PASS: 'fixture' })) vi.stubEnv(key, value)
})
afterEach(async () => {
  expect(delivery).not.toHaveBeenCalled()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  const tables = await rows<{ t: string }>(`select format('%I.%I', schemaname, tablename) t from pg_tables where schemaname in ('gridex_ediel_technical_ack','gridex_ediel_ack_replay')
    or schemaname='gridex_unattributed_intake' or (schemaname='gridex_ediel_common_header' and tablename<>'source_editions')`)
  await seed(`delete from ediel_manual_review_items; delete from ediel_outbox; delete from ediel_message_events; delete from ediel_messages; delete from inbound_ediel_parse_results; delete from inbound_email_attachments; delete from ediel_message_payloads;
    delete from inbound_email_messages; delete from ediel_unresolved_items; delete from audit_logs; delete from platform_actor_identifiers; delete from platform_market_actors; delete from tenant_counterparty_relations; delete from tenant_actor_roles;
    update companies set org_number=null,production_ediel_id=null; delete from gridex_ack_authority.source_correlations; delete from gridex_ack_authority.scope_outcomes; delete from ediel_ack_chains; delete from tenant_actor_identifiers where identifier_value<>'${RECEIVER}' or company_id<>'${COMPANY}';
    update communication_routes set is_active=true; update ediel_wrong_recipient_erasure_settings set enabled=false,updated_by=null,updated_at=null,reason=null;
    update ediel_mailboxes set locked_by=null,locked_at=null; ${tables.map(({ t }) => `delete from ${t}`).join('; ')}`)
}, 30_000)

describe('SV.11 rätt adress, fel juridisk mottagare', () => {
  it('svarar med ett negativt APERAK för hela meddelandet och underrättar avsändaren', async () => {
    const wire = z04(), { original } = await answer(wire)
    expect((await notes()).map(note => note.message)).toEqual([])
    const sent = await acks()
    expect(sent).toEqual([expect.objectContaining({ company_id: COMPANY, ack_outcome: 'negative', related_message_id: original.id })])
    const segments = sent[0].raw_payload.replace(/^UNA.{6}/, '').split("'")
    const all = (tag: string) => segments.filter(segment => segment.startsWith(`${tag}+`))
    expect(all('UNB')[0]).toContain(`+${RECEIVER}:ZZ:SUB1+${SENDER}:14+`)
    expect(all('BGM')).toEqual(['BGM+++27'])
    expect(all('ERC')).toEqual(['ERC+42::260'])
    expect(all('FTX')).toEqual([`FTX+AAO++208::260+${prodatAperakInvalidPrefix('208')} ${WRONG}`])
    expect(all('RFF')).toEqual([`RFF+ACW:DOCWR${reference}`])
    expect(all('NAD').map(segment => segment.split('+').slice(1, 3))).toEqual([['FR', `${WRONG}:160:SVK`], ['DO', `${SENDER}:160:SVK`]])
    expect(await acks('CONTRL')).toHaveLength(1)
    // Svaret väntar inte på något eget svar och får därför ingen frist.
    expect(await rows(`select contrl_status, aperak_status, ack_due_at from ediel_messages where direction='outbound' and message_family='APERAK'`))
      .toEqual([{ contrl_status: 'not_required', aperak_status: 'not_required', ack_due_at: null }])
    expect(await queue()).toEqual(['APERAK', 'CONTRL'].map(family => ({ company_id: COMPANY, message_family: family, status: 'queued', send_attempt_count: 0 })))
    // Originalet har inget bolag och inget sänds vidare.
    expect(await originals()).toEqual([{ id: original.id, company_id: null, raw_payload: wire }])
    const open = await cases()
    expect(open.map(({ issue_type, status, cause, company_id }) => [issue_type, status, cause, company_id])).toEqual([
      ['tenant_unresolved', 'open', 'wrong_recipient', null], ['ediel_wrong_recipient_notice', 'open', null, null]])
    expect(open[0].reason).toMatch(/^Fel mottagare, svar saknas\./)
    expect(open[1].reason).toContain(WRONG)
    // KQ4: fristen är 30 minuter från att mejlet nådde brevlådan.
    expect(await rows(`select (extracted_identifiers#>>'{responseRisk,dueAt}')::timestamptz = m.received_at + interval '30 minutes' ok from ediel_unresolved_items, inbound_email_messages m where issue_type='tenant_unresolved'`)).toEqual([{ ok: true }])
  }, 60_000)

  it('omkörning och avbrott ger fortfarande exakt ett svar', async () => {
    const mail = await receive(z04()), [original] = await originals()
    io.fail = 'rpc:ediel_create_outbound_ack_atomic_v1'
    const run = () => processInboundEdielMessage({ actorUserId: OPERATOR, edielMessageId: original.id })
    await run()
    // Avbrott efter beslutet men innan APERAK är sparat.
    io.fail = 'rpc:ediel_create_outbound_ack_scope_atomic_v2'
    await run()
    expect([io.fail, await acks()]).toEqual(['', []])
    io.fail = 'insert:ediel_outbox'
    await run(); await run(); await run()
    await processInboundEmailMessage({ inboundEmailMessageId: mail, actorUserId: OPERATOR })
    await run()
    expect(await acks()).toHaveLength(1)
    expect((await queue()).filter(item => (item as { message_family: string }).message_family === 'APERAK')).toHaveLength(1)
    expect((await cases()).map(item => item.issue_type)).toEqual(['tenant_unresolved', 'ediel_wrong_recipient_notice'])
    // Ett svar som redan har en köstatus ändras aldrig av en omkörning.
    await seed(`update ediel_outbox set status='failed' where message_family='APERAK'`)
    await run()
    expect(await rows(`select status from ediel_outbox where message_family='APERAK'`)).toEqual([{ status: 'failed' }])
  }, 60_000)

  it('larmmejlet säger att mottagaren är fel, inte att någon ska avgöra vem det gäller', async () => {
    await answer(z04())
    const alarms = await rows<{ kind: string }>('select * from gridex_ops_alarm_mail_queue_v1()')
    expect(alarms.map(alarm => alarm.kind)).toEqual(['wrong_recipient'])
    const { text } = renderAlarmMail(alarms as never)
    expect(text).toContain('ställt till en aktör som inte finns hos oss')
    expect(text).not.toContain('avgöra vem det gäller')
  }, 60_000)

  it('ändringen av larmkön stannar när köns innehåll är ett annat, och rör inga rättigheter', async () => {
    const queues = `select oid::regprocedure::text name, md5(prosrc) body, proacl::text acl, proowner::text owner from pg_proc where proname in ('gridex_ops_alarm_mail_queue_v1','gridex_ops_alarm_mail_queue_sources_v1') order by 1`
    const migration = readFileSync('supabase/migrations/20261231700000_ops_alarm_mail_wrong_recipient.sql', 'utf8')
    const before = await rows<{ name: string; body: string; acl: string }>(queues)
    const inner = before.find(queue => queue.name.includes('_sources_v1')) ?? before[0]
    const outer = before.find(queue => queue.name.includes('_queue_v1'))
    expect(outer?.acl).toContain('service_role=X')
    expect(outer?.acl).not.toMatch(/anon=|authenticated=|[{,]=X/)
    const replaceBody = async (from: string, to: string) => {
      const [{ sql }] = await rows<{ sql: string }>(`select pg_get_functiondef('${inner.name}'::regprocedure) sql`)
      expect(sql).toContain(from)
      await io.db.exec(sql.replace(from, () => to))
    }
    // 20270120541400 lade senare till mottagna leveranser först i samma kö. Den delen tas bort före och läggs tillbaka efter.
    const reception = readFileSync('supabase/migrations/20270120541400_supply_reception_alarm.sql', 'utf8')
    const receptionRows = /\$addition\$([\s\S]*?)\$addition\$/.exec(reception)![1]
    // Samma sak gäller larmen om osända meddelanden (20270120656001) och brevlådan (20270120656101).
    const parts = /    -- Utgående meddelanden som säkert är osända\.[\s\S]*?(?=    -- T24: nätföretagets besked inom 24 timmar)/
    const [{ sql: current }] = await rows<{ sql: string }>(`select pg_get_functiondef('${inner.name}'::regprocedure) sql`)
    const laterParts = parts.exec(current)?.[0] ?? ''
    const added = `WHEN i.extracted_identifiers #>> '{responseRisk,cause}' = 'wrong_recipient' THEN 'wrong_recipient' `
    await io.db.exec('begin')
    try {
      // Köns form före ändringen: samma resultat igen, med samma ägare och rättigheter.
      if (laterParts) await replaceBody(laterParts, '')
      await replaceBody(receptionRows, '')
      await replaceBody(added, '')
      await io.db.exec(migration)
      await io.db.exec(reception)
      if (laterParts) await replaceBody('    -- T24: nätföretagets besked inom 24 timmar', `${laterParts}    -- T24: nätföretagets besked inom 24 timmar`)
      expect(await rows(queues)).toEqual(before)
      if (laterParts) await replaceBody(laterParts, '')
      await replaceBody(receptionRows, '')
      await replaceBody(added, 'WHEN false THEN NULL ')
      await expect(io.db.exec(migration)).rejects.toThrow('ops_alarm_wrong_recipient_prerequisite_changed')
    } finally { await io.db.exec('rollback') }
    expect(await rows(queues)).toEqual(before)
  }, 60_000)

  it('ett fel när ärendet ska stängas rullar inte tillbaka att svaret är sänt', async () => {
    await answer(z04())
    await io.db.exec(`create or replace function prov_stopp() returns trigger language plpgsql as $$ begin raise exception 'prov_stopp'; end $$; create trigger prov_stopp before update on ediel_unresolved_items for each row execute function prov_stopp()`)
    try {
      await io.db.exec(`alter table ediel_messages disable trigger all; alter table ediel_messages enable trigger gridex_close_wrong_recipient_case; alter table ediel_messages enable trigger gridex_close_wrong_recipient_resent_case;
        update ediel_messages set message_sent_at=now() where message_family='APERAK'; alter table ediel_messages enable trigger all`)
    } finally { await io.db.exec('drop trigger prov_stopp on ediel_unresolved_items; alter table ediel_messages enable trigger all') }
    expect(await rows(`select message_sent_at is not null sent from ediel_messages where message_family='APERAK'`)).toEqual([{ sent: true }])
    expect((await cases()).map(item => item.status)).toEqual(['open', 'open'])
  }, 60_000)

  it('ärendet stängs när svaret är sänt, men uppgiften att underrätta avsändaren står kvar', async () => {
    await answer(z04())
    const [ack] = await acks()
    await io.db.exec(`alter table ediel_messages disable trigger all; alter table ediel_messages enable trigger gridex_close_wrong_recipient_case; alter table ediel_messages enable trigger gridex_close_wrong_recipient_resent_case;
      update ediel_messages set message_sent_at=now() where id='${ack.id}'; alter table ediel_messages enable trigger all`)
    expect((await cases()).map(item => [item.issue_type, item.status])).toEqual([['tenant_unresolved', 'resolved'], ['ediel_wrong_recipient_notice', 'open']])
  }, 60_000)

  it.each(['base64', 'quoted-printable'])('besvarar även ett mejl kodat med %s', async encoding => {
    const wire = z04()
    const body = encoding === 'base64' ? Buffer.from(wire).toString('base64').replace(/.{76}/g, '$&\r\n') : wire.replace(/=/g, '=3D').replace(/\+/g, '=2B').replace(/.{60}(?<!=.?)/g, '$&=\r\n')
    await answer(wire, `Content-Type: application/edifact\r\nContent-Transfer-Encoding: ${encoding}\r\n\r\n${body}\r\n`)
    expect(await acks()).toHaveLength(1)
    expect((await originals())[0].raw_payload).toBe(wire)
  }, 60_000)
})

describe('krypterade mejl', () => {
  const encrypted = 'Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name="smime.p7m"\r\nContent-Transfer-Encoding: base64\r\n\r\nMIIB\r\n'
  it('besvarar ett krypterat mejl när klartexten är bunden till mejlets byte', async () => {
    const wire = z04()
    io.plain = `Content-Type: application/edifact\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(wire).toString('base64')}\r\n`
    await answer(wire, encrypted)
    expect(await acks()).toHaveLength(1)
  }, 60_000)
  it.each(['annat mejl', 'annan klartext'])('inget svar när klartexten hör till %s', async kind => {
    const wire = z04()
    io.plain = mimeOf(wire)
    if (kind === 'annat mejl') io.boundTo = 'ett annat mejl'
    const mail = await (async () => {
      if (kind === 'annat mejl') return receive(wire, encrypted)
      await io.db.exec(`create or replace function public.prov_plain() returns trigger language plpgsql as $f$ begin if new.filename='smime.p7m' then new.raw_text := replace(new.raw_text,'DOC','DOX'); end if; return new; end $f$;
        create trigger a_prov_plain before insert on inbound_email_attachments for each row execute function public.prov_plain()`)
      try { return await receive(wire, encrypted) } finally { await io.db.exec('drop trigger a_prov_plain on inbound_email_attachments') }
    })()
    expect(mail).toBeTruthy()
    expect(await rows('select 1 from gridex_unattributed_intake.technical_births')).toEqual([])
    expect(await acks()).toEqual([])
    expect((await cases())[0]).toMatchObject({ status: 'open', cause: 'wrong_recipient' })
  }, 60_000)
})

describe('uppgiften att underrätta avsändaren', () => {
  it('avslutas bara av plattformens handläggare och rör inga andra ärenden', async () => {
    await answer(z04())
    const [open] = await rows<{ id: string }>(`select id from ediel_unresolved_items where issue_type='ediel_wrong_recipient_notice'`)
    const [other] = await rows<{ id: string }>(`select id from ediel_unresolved_items where issue_type<>'ediel_wrong_recipient_notice'`)
    const form = (value: string) => { const data = new FormData(); data.set('id', value); return data }
    io.admin = false
    await expect(resolveWrongRecipientNoticeAction(form(open.id))).rejects.toThrow('forbidden')
    io.admin = true
    await resolveWrongRecipientNoticeAction(form(other.id))
    expect((await cases()).map(item => item.status)).toEqual(['open', 'open'])
    await resolveWrongRecipientNoticeAction(form(open.id))
    expect(await rows(`select resolution_status, resolved_by from ediel_unresolved_items where status='resolved'`)).toEqual([{ resolution_status: 'sender_notified', resolved_by: OPERATOR }])
  }, 60_000)
})

describe('IN.10, VA10 när det inte är fel mottagare', () => {
  it('en registrerad aktör som inte har med våra bolag att göra får fortfarande det negativa svaret', async () => {
    await seed(`${registered(60)}; insert into platform_market_actors(id,name,org_number) values ('${id(61)}','Ombudet','5590000002'); ${agent(61)}; update companies set org_number='559000-0001' where id='${OTHER}'`)
    await answer(z04())
    expect(await acks()).toHaveLength(1)
  }, 60_000)

  it.each([
    ['ett kort nummer som bara ingår i vårt', '90000001', '559000-0001'],
    ['ett annat kort nummer', '90000002', '90000001'],
    ['inget nummer på någon sida', '', ''],
  ])('en registrerad aktör med %s får fortfarande det negativa svaret', async (_name, theirs, ours) => {
    await seed(`${registered(60, theirs)}; update companies set org_number='${ours}' where id='${OTHER}'`)
    await answer(z04())
    expect(await acks()).toHaveLength(1)
  }, 60_000)

  it.each([
    ['ett annat av våra bolag har id:t', actorId(OTHER, WRONG)],
    ['två av våra bolag har id:t', `${actorId(OTHER, WRONG)}; ${actorId(COMPANY, WRONG)}`],
    ['id:t har nyss gått ut hos oss', actorId(OTHER, WRONG, `,now()-interval '1 day'`)],
    ['registret visar bolagets egen aktör', `${registered(60)}; ${actorId(OTHER, '7399999999999').replace(id(41), id(60))}`],
    ['registret visar en aktör med en roll i bolaget', `${registered(60)}; insert into tenant_actor_roles(company_id,environment,actor_id,role_code) values ('${OTHER}','production','${id(60)}','supplier')`],
    ['registret visar ett av våra organisationsnummer', `${registered(60, '165590000001')}; update companies set org_number='559000-0001' where id='${OTHER}'`],
    ['registret visar vårt danska nummer med åtta siffror', `${registered(60, 'DK 90 00 00 01')}; update companies set org_number='90000001' where id='${OTHER}'`],
    ['registret visar vårt norska nummer med nio siffror', `${registered(60, '900 000 001')}; update companies set org_number='900000001' where id='${OTHER}'`],
    ['registret visar ett ombud för ett av bolagen', `${registered(60)}; ${agent(60)}`],
    ['registret visar ombudets andra id', `${registered(60, '5590000002')}; insert into platform_market_actors(id,name,org_number) values ('${id(61)}','Ombudet','559000-0002'); ${agent(61)}`],
  ])('inget svar när %s, bara ett ärende', async (_name, sql) => {
    await seed(sql)
    await answer(z04())
    expect(await acks()).toEqual([])
    const open = await cases()
    expect(open.filter(item => item.status === 'open' && item.issue_type === 'tenant_unresolved')).toHaveLength(1)
    expect(open.map(item => item.cause)).not.toContain('wrong_recipient')
    expect(open.map(item => item.issue_type)).not.toContain('ediel_wrong_recipient_notice')
  }, 60_000)

  it.each([false, true])('mottagaren blir vår innan svaret skapats: inget svar, beslut redan taget: %s', async decided => {
    await receive(z04())
    const [original] = await originals()
    if (decided) {
      // Första körningen beslutade men avbröts innan svaret skapades.
      io.fail = 'rpc:ediel_create_outbound_ack_atomic_v1'
      await processInboundEdielMessage({ actorUserId: OPERATOR, edielMessageId: original.id })
      await decide(original.id, OPERATOR)
      expect(await rows(`select status from gridex_ediel_common_header.sources`)).toEqual([{ status: 'ready' }])
    }
    await seed(actorId(OTHER, WRONG))
    await processInboundEdielMessage({ actorUserId: OPERATOR, edielMessageId: original.id })
    expect(await acks()).toEqual([])
  }, 60_000)

  it('utan konfigurerad rutt skapas inget svar och ärendet ligger kvar med orsaken', async () => {
    await seed(`update communication_routes set is_active=false where id='${id(31)}'`)
    await answer(z04())
    expect(await acks()).toEqual([])
    expect((await cases())[0]).toMatchObject({ issue_type: 'tenant_unresolved', status: 'open', cause: 'wrong_recipient' })
    expect(await notes()).toHaveLength(1)
  }, 60_000)

  it('ett meddelande enligt en utgåva som ännu inte finns i databasen ger inget svar, bara ett ärende', async () => {
    await answer(z04(WRONG, wire => wire.replace('E2SE6A', 'E2SE7A')))
    expect(await acks()).toEqual([])
    expect((await cases()).filter(item => item.status === 'open').length).toBeGreaterThan(0)
  }, 60_000)

  it('en regel som inte är aktiv ger inget svar', async () => {
    await receive(z04())
    const [original] = await originals()
    await io.db.exec('begin')
    try {
      await io.db.exec(`create or replace function gridex_ediel_rules.current_edition() returns jsonb language sql stable set search_path to 'pg_catalog' as $$
        select jsonb_set(edition, '{regler,PRODAT-MOTT-208-FEL-MOTTAGARE,perioder,0,lage}', '"logg"') from gridex_ediel_rules.editions order by published_at desc limit 1 $$`)
      await io.db.exec('set local role service_role')
      const { rows: [row] } = await io.db.query('select public.ediel_decide_prodat_wrong_recipient_v1($1,$2) d', [original.id, OPERATOR])
      expect(row).toEqual({ d: { status: 'held', reason: 'rule_not_active' } })
    } finally { await io.db.exec('rollback') }
  }, 60_000)
})

describe('korsbolag', () => {
  it('bolag B kan varken besluta om svaret eller läsa original, svar och ärende', async () => {
    const { original } = await answer(z04())
    expect(await decide(original.id, OUTSIDER)).toMatch(/actor|required/)
    expect(await acks()).toHaveLength(1)
    await io.db.exec('begin')
    try {
      await io.db.exec(`select set_config('request.jwt.claims','{"sub":"${OUTSIDER}","role":"authenticated"}',true); set local role authenticated; set local row_security = on`)
      for (const table of ['ediel_messages', 'ediel_unresolved_items', 'inbound_email_messages']) {
        expect((await io.db.query(`select id from ${table}`)).rows, table).toEqual([])
      }
      await expect(io.db.query('select id from ediel_outbox')).rejects.toThrow('permission denied')
    } finally { await io.db.exec('rollback') }
    expect(await rows(`select has_function_privilege(r,'public.ediel_decide_prodat_wrong_recipient_v1(uuid,uuid)','execute') ok from unnest(array['anon','authenticated']) r`)).toEqual([{ ok: false }, { ok: false }])
  }, 60_000)
})

describe('SV.11 och IN.09: innehållet tas bort när svaret är sänt, men inte loggen', () => {
  const OBJECT = '735999000000000001'
  const enable = () => saveWrongRecipientErasureSetting({ enabled: true, reason: 'Godkänt av ägaren', actorUserId: OPERATOR })
  const markSent = async (where = 'true', outbox = 'sent') => {
    await seed(`update ediel_outbox set status='${outbox}' where ediel_message_id in (select id from ediel_messages where direction='outbound' and ${where})`)
    await io.db.exec(`alter table ediel_messages disable trigger all; alter table ediel_messages enable trigger gridex_close_wrong_recipient_case; alter table ediel_messages enable trigger gridex_close_wrong_recipient_resent_case;
    update ediel_messages set message_sent_at=now(),status='sent' where direction='outbound' and ${where}; alter table ediel_messages enable trigger all`)
  }
  /** Tabellerna där meddelandets anläggning fortfarande går att läsa. */
  const traces = async () => {
    const tables = await rows<{ t: string }>(`select format('%I.%I', schemaname, tablename) t from pg_tables where schemaname not in ('pg_catalog','information_schema') order by 1`)
    const found: string[] = []
    for (const { t } of tables) if ((await rows(`select 1 from ${t} x where to_jsonb(x)::text like '%${OBJECT}%' limit 1`)).length) found.push(t)
    return found
  }
  const erase = async () => {
    const result = await eraseAnsweredWrongRecipientContent()
    expect(vi.mocked(console.warn).mock.calls.filter(([text]) => String(text).startsWith('[wrong-recipient-erasure]'))).toEqual([])
    return result.erased
  }
  /** Mätningen inför produktion räknar bara rader utan bolag som mottagningen inte håller (1.16e). */
  const unregistered = async () => (await rows<{ n: number }>('select gridex_unattributed_intake.unregistered_tenantless_messages_v1()::int n'))[0].n
  const mails = () => rows<Record<string, unknown>>(`select raw_email, raw_edifact_payload, body_text, body_html, match_status, raw_message_sha256 is not null hash, received_at is not null received, sender_ediel_id, receiver_ediel_id from inbound_email_messages`)

  it('är av från början, och sidan säger vad som tas bort och vad loggen behåller', async () => {
    expect(settingAtBirth).toEqual([{ enabled: false, updated_by: null }])
    const page = renderToStaticMarkup(createElement(WrongRecipientErasureSettings, { setting: await readWrongRecipientErasureSetting(), feedback: null }))
    expect(page).toContain('Borttagning: <strong>Av</strong>')
    expect(page).toContain('Innehållet tas då bort även ur ändringsloggen. Loggen behåller tid, avsändare, kontrollsumma och vårt svar.')
    expect(page).toContain('Bär mejlet även annat, till exempel text eller en bilaga, tas inget bort.')
  })

  it('rör ingenting när inställningen är av, och bara en plattformsadministratör slår på den', async () => {
    await answer(z04())
    await markSent()
    expect(await readWrongRecipientErasureSetting()).toMatchObject({ enabled: false })
    expect(await erase()).toBe(0)
    expect(await saveWrongRecipientErasureSetting({ enabled: true, reason: 'Godkänt av ägaren', actorUserId: OUTSIDER })).toBe('not_saved')
    expect(await saveWrongRecipientErasureSetting({ enabled: true, reason: 'nej', actorUserId: OPERATOR })).toBe('invalid')
    expect((await originals())[0].raw_payload).toContain(OBJECT)
    expect(await enable()).toBe('saved')
    expect(await readWrongRecipientErasureSetting()).toMatchObject({ enabled: true, reason: 'Godkänt av ägaren' })
    expect(await rows(`select action, actor_user_id, old_values->>'enabled' before, new_values->>'enabled' after from audit_logs where entity_type='ediel_wrong_recipient_erasure_settings'`))
      .toEqual([{ action: 'ediel_wrong_recipient_erasure_settings_update', actor_user_id: OPERATOR, before: 'false', after: 'true' }])
  }, 60_000)

  it.each([['inget svar är sänt', 'false'], ['bara CONTRL är sänt', `message_family='CONTRL'`], ['bara APERAK är sänt', `message_family='APERAK'`]])('tar inte bort något när %s', async (_label, where) => {
    await answer(z04())
    await enable()
    await markSent(where)
    expect(await erase()).toBe(0)
    expect((await originals())[0].raw_payload).toContain(OBJECT)
    expect((await mails())[0].raw_email).toContain(OBJECT)
  }, 60_000)

  it.each([['okrypterat', false], ['krypterat', true]])('tömmer ett %s meddelande överallt och behåller hash, tider, svar och händelser', async (_label, encrypted) => {
    const wire = z04()
    if (encrypted) io.plain = mimeOf(wire)
    const { mail, original } = await answer(wire, encrypted ? 'Content-Type: application/pkcs7-mime\r\n\r\nAAAA' : undefined)
    const before = await rows(`select immutable_payload_hash, message_received_at, sender_ediel_id, receiver_ediel_id, interchange_reference from ediel_messages where id='${original.id}'`)
    const events = (await rows(`select id from ediel_message_events`)).length
    const [reply] = await acks()
    await enable()
    await markSent()
    expect((await traces()).length).toBeGreaterThan(3)
    expect(await unregistered()).toBe(0)
    expect(await erase()).toBe(1)
    expect(await unregistered()).toBe(0)
    expect(await traces()).toEqual([])
    expect(await rows(`select message, payload->>'redactedLogRows' is not null counted from ediel_message_events where message like 'Innehållet är borttaget%'`))
      .toEqual([{ message: 'Innehållet är borttaget ur meddelandet, mejlet och ändringsloggen, för mottagaren var fel och svaret är sänt.', counted: true }])
    expect(await rows(`select immutable_payload_hash, message_received_at, sender_ediel_id, receiver_ediel_id, interchange_reference from ediel_messages where id='${original.id}'`)).toEqual(before)
    expect(await mails()).toEqual([{ raw_email: null, raw_edifact_payload: null, body_text: null, body_html: null, match_status: 'wrong_recipient_erased', hash: true, received: true, sender_ediel_id: SENDER, receiver_ediel_id: RECEIVER }])
    expect((await acks())[0]).toEqual(reply)
    expect((await cases()).map(item => [item.issue_type, item.status])).toEqual([['tenant_unresolved', 'resolved'], ['ediel_wrong_recipient_notice', 'open']])
    expect(await rows(`select message from ediel_message_events`)).toHaveLength(events + 1)
    // Omkörning gör inget mer, och ett tömt mejl kan inte få sitt innehåll tillbaka eller behandlas igen.
    expect(await erase()).toBe(0)
    expect(await processInboundEmailMessage({ inboundEmailMessageId: mail, actorUserId: OPERATOR })).toEqual({ status: 'manual_review', companyId: null, parseResultId: null })
    await expect(io.db.query(`update inbound_email_messages set raw_email='x' where id='${mail}'`)).rejects.toThrow()
    await expect(io.db.query(`update ediel_messages set raw_payload='x' where id='${original.id}'`)).rejects.toThrow()
    expect(await acks()).toHaveLength(1)
  }, 90_000)

  type LogRow = { id: string; entity_id: string; company_id: string | null; old_values: Record<string, unknown> | null; new_values: Record<string, unknown> | null } & Record<string, unknown>
  const log = async () => (await rows<{ l: LogRow }>('select to_jsonb(a) l from audit_logs a order by id')).map(row => row.l)
  const CONTENT = ['raw_payload', 'parsed_payload', 'validation_report']

  it('ändringsloggen behåller varje rad och allt utom innehållet, och andras rader är orörda', async () => {
    const { original } = await answer(z04())
    // Andra rader med samma innehåll: ett annat meddelande, ett annat bolag och en annan tabell.
    await io.db.exec(`insert into audit_logs(company_id,entity_type,entity_id,action,old_values,system_actor) values
      (null,'ediel_messages','${id(900)}','prov','{"raw_payload":"annat"}','prov'),('${OTHER}','ediel_messages','${id(901)}','prov','{"raw_payload":"annat bolag"}','prov'),
      (null,'annan_tabell','${original.id}','prov','{"raw_payload":"annan tabell"}','prov')`)
    await enable()
    await markSent()
    const before = await log()
    expect(await erase()).toBe(1)
    const after = await log(), ours = (row: LogRow) => row.entity_type === 'ediel_messages' && row.entity_id === original.id
    const byId = new Map(after.map(row => [row.id, row]))
    for (const row of before.filter(row => !ours(row))) expect(byId.get(row.id)).toEqual(row)
    const strip = (values: LogRow['old_values']) => values && Object.fromEntries(Object.entries(values).filter(([key]) => !CONTENT.includes(key)))
    for (const row of before.filter(ours)) {
      const now = byId.get(row.id)!
      expect({ ...now, old_values: strip(now.old_values), new_values: strip(now.new_values) }).toEqual({ ...row, old_values: strip(row.old_values), new_values: strip(row.new_values) })
      for (const values of [now.old_values, now.new_values]) if (values) expect(values.raw_payload).toEqual({ removed: true, rule: 'SV.11', reason: 'Meddelandet hade fel mottagare och svaret är sänt.',
        removedAt: expect.any(String), sha256: createHash('sha256').update(original.raw_payload).digest('hex') })
    }
    // Den enda nya raden om originalet är själva tömningen, och den saknar innehåll.
    const added = after.filter(row => ours(row) && !before.some(old => old.id === row.id))
    expect(added).toHaveLength(1)
    expect(added[0].old_values!.raw_payload).toMatchObject({ removed: true })
    expect(added[0].new_values).toMatchObject({ raw_payload: null, parsed_payload: {}, validation_report: {} })
    expect(await erase()).toBe(0)
    await rows(`select gridex_unattributed_intake.redact_wrong_recipient_log_v1('${original.id}')`)
    expect(await log()).toEqual(after)
  }, 90_000)

  it.each([['ändringsloggen nekar', `create trigger prov_stopp before update on audit_logs for each row execute function prov_stopp()`, 'audit_logs'],
    ['händelsen efteråt nekas', `create trigger prov_stopp before insert on ediel_message_events for each row execute function prov_stopp()`, 'ediel_message_events']])('allt är kvar när %s mitt i', async (_label, trigger, table) => {
    const { original } = await answer(z04())
    await enable()
    await markSent()
    const all = async () => ({ log: await log(), originals: await originals(), mails: await mails(), receipts: await rows('select * from gridex_unattributed_intake.wrong_recipient_erasures') })
    const before = await all()
    await io.db.exec(`create or replace function prov_stopp() returns trigger language plpgsql as $$ begin raise exception 'prov_stopp'; end $$; ${trigger}`)
    try { expect(await eraseAnsweredWrongRecipientContent()).toEqual({ erased: 0 }) } finally { await io.db.exec(`drop trigger prov_stopp on ${table}`) }
    expect(await all()).toEqual(before)
    vi.mocked(console.warn).mockClear()
    expect(await erase()).toBe(1)
    expect(await traces()).toEqual([])
    expect(original.raw_payload).toContain(OBJECT)
  }, 90_000)

  it('loggen kan inte rensas utan kvitto, inte av tjänsterollen och inte när meddelandet har loggats under ett bolag', async () => {
    const { original } = await answer(z04())
    const redact = `select gridex_unattributed_intake.redact_wrong_recipient_log_v1('${original.id}')`
    await expect(io.db.query(redact)).rejects.toThrow('ediel_wrong_recipient_log_receipt_required')
    expect(await rows(`select f, r from unnest(array['gridex_unattributed_intake.redact_wrong_recipient_log_v1(uuid)','gridex_unattributed_intake.redact_wrong_recipient_values_v1(jsonb,timestamptz)']) f,
      unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r,f,'execute')`)).toEqual([])
    await enable()
    await markSent()
    await io.db.exec(`insert into audit_logs(company_id,entity_type,entity_id,action,system_actor) values ('${OTHER}','ediel_messages','${original.id}','prov','prov')`)
    expect(await eraseAnsweredWrongRecipientContent()).toEqual({ erased: 0 })
    expect((await originals())[0].raw_payload).toContain(OBJECT)
  }, 60_000)

  it('spärren släpper inte igenom något annat än en tömning med kvitto', async () => {
    const { mail, original } = await answer(z04())
    const attempts = [`update ediel_messages set raw_payload=null,parsed_payload='{}',validation_report='{}' where id='${original.id}'`, `update inbound_email_messages set raw_email=null,raw_edifact_payload=null,body_text=null,body_html=null where id='${mail}'`,
      `update inbound_ediel_parse_results set raw_payload=null,parsed_payload='{}',validation_report='{}'`, `delete from inbound_email_messages where id='${mail}'`]
    for (const sql of attempts) await expect(io.db.query(sql), sql).rejects.toThrow()
    expect((await originals())[0].raw_payload).toContain(OBJECT)
    await enable()
    await markSent()
    expect(await erase()).toBe(1)
    for (const sql of [`delete from inbound_email_messages where id='${mail}'`, `delete from ediel_messages where id='${original.id}'`, `update inbound_email_messages set received_at=now()+interval '1 hour' where id='${mail}'`]) {
      await expect(io.db.query(sql), sql).rejects.toThrow()
    }
  }, 60_000)

  it('ett meddelande till vårt eget bolag eller med oklar part töms aldrig', async () => {
    await seed(actorId(OTHER, WRONG))
    await answer(z04())
    await enable()
    await markSent()
    expect(await erase()).toBe(0)
    expect((await mails())[0].raw_email).toContain(OBJECT)
  }, 60_000)

  const kept = () => rows<{ id: string; status: string; severity: string; reason: string }>(`select id, status, severity, reason from ediel_unresolved_items where issue_type='ediel_wrong_recipient_mail_kept'`)
  const wirePart = (wire: string) => `--b1\r\nContent-Type: application/edifact; name="m.edi"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(wire).toString('base64')}\r\n`
  const multipart = (wire: string, extra = '', after = '', preamble = '') => `Content-Type: multipart/mixed;\r\n boundary="b1"\r\n\r\n${preamble}${extra}${wirePart(wire)}--b1--\r\n${after}`
  const part = (type: string, body: string, encoding = '7bit') => `--b1\r\nContent-Type: ${type}\r\nContent-Transfer-Encoding: ${encoding}\r\n\r\n${body}\r\n`

  it.each<[string, (wire: string) => string]>([
    ['text i brevet', wire => multipart(wire, part('text/plain', 'Hej, ring mig om kunden.'))],
    ['kodad text i brevet', wire => multipart(wire, part('text/plain; charset=utf-8', Buffer.from('Avtal bifogas').toString('base64'), 'base64'))],
    ['en bilaga till', wire => multipart(wire, part('application/pdf; name="fullmakt.pdf"', Buffer.from('%PDF-1.4 fullmakt').toString('base64'), 'base64'))],
    ['en textbilaga', wire => multipart(wire, part('text/plain; name="avtal.txt"', 'Avtal mellan parterna'))],
    ['text efter sista delen', wire => multipart(wire, '', 'En sista hälsning')],
    ['text före första delen', wire => multipart(wire, '', '', 'Läs detta först\r\n')],
  ])('ett mejl som även bär %s töms inte: ärende, och brevet ligger kvar', async (_label, mime) => {
    const wire = z04(), { original } = await answer(wire, mime(wire), 41)
    expect(await acks()).toHaveLength(1)
    await enable()
    await markSent()
    expect(await erase()).toBe(0)
    expect(await erase()).toBe(0)
    expect(await kept()).toEqual([expect.objectContaining({ status: 'open', severity: 'warning', reason: expect.stringContaining('bär även annat') })])
    expect((await originals())[0].raw_payload).toBe(original.raw_payload)
    expect((await mails())[0].raw_email).not.toBeNull()
    expect(await rows('select 1 from gridex_unattributed_intake.wrong_recipient_erasures')).toEqual([])
    const form = new FormData()
    form.set('id', (await kept())[0].id)
    await resolveWrongRecipientNoticeAction(form)
    expect(await rows(`select resolution_status from ediel_unresolved_items where issue_type='ediel_wrong_recipient_mail_kept'`)).toEqual([{ resolution_status: 'mail_handled' }])
    expect(await erase()).toBe(0)
  }, 90_000)

  it('ett krypterat mejl med en annan bilaga i klartexten töms inte', async () => {
    const wire = z04()
    io.plain = multipart(wire, part('text/plain; name="avtal.txt"', 'Avtal mellan parterna'))
    await answer(wire, 'Content-Type: application/pkcs7-mime\r\n\r\nAAAA')
    expect(await acks()).toHaveLength(1)
    await enable()
    await markSent()
    expect(await erase()).toBe(0)
    expect(await kept()).toHaveLength(1)
  }, 60_000)

  it.each<[string, (wire: string) => string]>([
    ['en tom textdel', wire => multipart(wire, part('text/plain', '\r\n'), '\r\n', 'This is a multi-part message in MIME format.\r\n')],
    ['bara meddelandet, kodat', wire => multipart(wire)],
  ])('ett mejl i delar med %s töms', async (_label, mime) => {
    const wire = z04()
    await answer(wire, mime(wire))
    await enable()
    await markSent()
    expect(await erase()).toBe(1)
    expect(await kept()).toEqual([])
    expect(await traces()).toEqual([])
  }, 60_000)

  it.each([['bolagets id', actorId(OTHER, WRONG)], ['bolagets id i drift', `update companies set production_ediel_id='${WRONG}' where id='${OTHER}'`], ['aktörsregistret', `${registered(60)}; ${agent(60)}`]])(
    'har mottagaren blivit vår efter svaret, enligt %s, töms inget och det blir ett ärende', async (_label, sql) => {
      const { original } = await answer(z04())
      await enable()
      await markSent()
      await seed(sql)
      expect(await erase()).toBe(0)
      expect((await originals())[0].raw_payload).toBe(original.raw_payload)
      expect(await kept()).toEqual([expect.objectContaining({ status: 'open', severity: 'critical', reason: expect.stringContaining('numera hos oss') })])
    }, 60_000)

  it.each(['queued', 'sending', 'failed', 'delivery_uncertain'])('väntar när svarets körad är %s', async status => {
    const { original } = await answer(z04())
    await enable()
    await markSent('true', 'sent')
    await seed(`update ediel_outbox set status='${status}' where message_family='CONTRL'`)
    expect(await erase()).toBe(0)
    expect((await originals())[0].raw_payload).toBe(original.raw_payload)
    await seed(`update ediel_outbox set status='superseded' where message_family='CONTRL'`)
    expect(await erase()).toBe(1)
  }, 60_000)

  it('körad och svar går att uppdatera efter tömningen, men bara status och bara med rätt kvitto', async () => {
    await answer(z04())
    await enable()
    await markSent()
    expect(await erase()).toBe(1)
    const works = async (sql: string) => { await io.db.exec('begin'); try { return await io.db.query(sql).then(result => result.affectedRows, (error: Error) => error.message) } finally { await io.db.exec('rollback') } }
    for (const status of ['sent', 'failed', 'delivery_uncertain', 'superseded']) expect(await works(`update ediel_outbox set status='${status}'`), status).toBe(2)
    for (const company of ['null', `'${OTHER}'`]) {
      expect(await works(`update ediel_outbox set company_id=${company},status='queued' where company_id='${COMPANY}'`))
        .toBe('ediel_outbox_tenant_mismatch')
    }
    for (const family of ['APERAK', 'CONTRL']) for (const set of [`contrl_status='received'`, `status='acknowledged',acknowledged_at=now()`, `status='failed',failed_at=now(),failure_reason='prov'`]) {
      expect(await works(`update ediel_messages set ${set} where message_family='${family}'`), `${family} ${set}`).toBe(1)
    }
    // Ett sänt svar kan inte köas igen, få nytt innehåll, andra parter eller en annan rutt.
    for (const status of ['draft', 'prepared', 'queued', 'sending']) {
      expect(await rows(`update ediel_outbox set status='${status}' where company_id='${COMPANY}'
        returning status, blocked_reason, blocked_at is not null as timed`), status)
        .toEqual(Array(2).fill({ status: 'blocked', blocked_reason: 'ediel_wrong_recipient_answer_already_sent', timed: true }))
    }
    for (const family of ['APERAK', 'CONTRL']) for (const set of [`raw_payload=raw_payload||' '`, `receiver_ediel_id='7300000000001'`, `receiver_email='annan@example.invalid'`, `ack_outcome='${family === 'CONTRL' ? 'negative' : 'positive'}'`, `message_sent_at=now()+interval '1 day'`]) {
      expect(await works(`update ediel_messages set ${set} where message_family='${family}'`), `${family} ${set}`).toEqual(expect.any(String))
    }
    // Utan kvitto, eller med ett kvitto med en annan hash, gäller spärren som förut.
    for (const sql of [`update gridex_unattributed_intake.wrong_recipient_erasures set payload_sha256='${'0'.repeat(64)}'`, 'delete from gridex_unattributed_intake.wrong_recipient_erasures']) {
      await expect(io.db.query(sql)).rejects.toThrow('ediel_wrong_recipient_receipt_immutable')
      await io.db.exec('begin')
      try {
        await io.db.exec(`set local session_replication_role = replica; ${sql}; set local session_replication_role = origin`)
        await expect(io.db.query(`update ediel_messages set status='acknowledged' where message_family='APERAK'`)).rejects.toThrow()
      } finally { await io.db.exec('rollback') }
    }
    await expect(io.db.query('truncate gridex_unattributed_intake.wrong_recipient_erasures')).rejects.toThrow('ediel_wrong_recipient_receipt_immutable')
  }, 90_000)

  // Återskapa en äldre körad som redan är köad när spärren införs. I drift tar
  // gridex_claim_ediel_outbox_batch_v1 en rad i taget och en tom lista avslutar körningen.
  it.each(['tömt original', 'oläsligt kvitto', 'sänt svar med oläsligt kvitto'])('samma körning når nästa bolag efter %s', async mode => {
    await answer(z04())
    if (mode !== 'oläsligt kvitto') {
      await enable()
      await markSent()
      expect(await erase()).toBe(1)
    }
    const reason = mode === 'tömt original' ? 'ediel_wrong_recipient_answer_already_sent' : 'ediel_wrong_recipient_receipt_check_failed'
    await io.db.exec('begin')
    try {
      await seed(`update ediel_outbox set status='queued', priority=1 where company_id='${COMPANY}';
        insert into ediel_messages(id,company_id,direction,environment,message_family,message_code,immutable_payload_hash,rule_profile_version_id,rule_pack_checksum)
        values ('${id(80)}','${OTHER}','outbound','production','PRODAT','Z03',repeat('a',64),gen_random_uuid(),'syntetisk');
        insert into ediel_outbox(id,company_id,ediel_message_id,environment,message_family,lock_key,status,priority)
        values ('${id(81)}','${OTHER}','${id(80)}','production','PRODAT','annat bolag','queued',100)`)
      if (mode !== 'tömt original') await io.db.exec('alter table gridex_unattributed_intake.wrong_recipient_erasures rename to prov_lasfel')
      await io.db.exec('set local role service_role')
      await rows(`select gridex_note_ediel_outbox_batch_v1('{"kind":"start","runId":"${id(82)}","actorUserId":"${OPERATOR}","dispatchFenceVersion":1}')`)
      const claim = () => rows<{ items: { id: string; company_id: string; status: string; current_send_attempt_id: string }[] }>(
        `select gridex_claim_ediel_outbox_batch_v1('${id(82)}','prov')->'items' items`)
      const [{ items }] = await claim()
      expect(items).toMatchObject([{ id: id(81), company_id: OTHER, status: 'sending', current_send_attempt_id: expect.any(String) }])
      expect(await claim()).toEqual([{ items: [] }])
      await io.db.exec('reset role')
      expect(await rows(`select outbox_id,attempt_id,company_id from gridex_ediel_outbox_batches.items where run_id='${id(82)}'`))
        .toEqual([{ outbox_id: id(81), attempt_id: items[0].current_send_attempt_id, company_id: OTHER }])
      expect(await rows(`select status,blocked_reason,attempts,send_attempt_count,current_send_attempt_id from ediel_outbox where company_id='${COMPANY}'`))
        .toEqual(Array(2).fill({ status: 'blocked', blocked_reason: reason, attempts: 0, send_attempt_count: 0, current_send_attempt_id: null }))
      expect(await rows(`select company_id,status from ediel_manual_review_items where issue_type='${reason}'`))
        .toEqual(Array(2).fill({ company_id: COMPANY, status: 'open' }))
    } finally { await io.db.exec('rollback') }
  }, 90_000)

  it('ett tillfälligt läsfel i den första kontrollen räcker för att hålla svaret', async () => {
    await answer(z04())
    await markSent()
    await io.db.exec('begin')
    try {
      // Den andra läsningen skulle lyckas och hitta en tom kvittotabell.
      await io.db.exec(`create or replace function gridex_unattributed_intake.answered_before_erasure_v1(m public.ediel_messages)
        returns boolean language plpgsql as $$ begin raise exception 'prov_lasfel'; end $$;
        set local role service_role`)
      expect(await rows(`update ediel_outbox set status='sending',locked_at=now(),locked_by='prov',
        attempts=attempts+1,send_attempt_count=send_attempt_count+1,current_send_attempt_id=gen_random_uuid()
        where message_family='CONTRL' and company_id='${COMPANY}'
        returning status, blocked_reason, attempts, send_attempt_count, current_send_attempt_id,
          locked_at is null and locked_by is null as unlocked`))
        .toEqual([{ status: 'blocked', blocked_reason: 'ediel_wrong_recipient_receipt_check_failed', attempts: 0,
          send_attempt_count: 0, current_send_attempt_id: null, unlocked: true }])
    } finally { await io.db.exec('rollback') }
  }, 90_000)

  it('enskild hämtning lämnar bara ut en rad som verkligen blivit sending', async () => {
    await answer(z04())
    await enable()
    await markSent()
    expect(await erase()).toBe(1)
    await io.db.exec('begin')
    try {
      await seed(`update ediel_outbox set status='queued' where message_family='APERAK';
        update ediel_messages set rule_profile_version_id=gen_random_uuid(),rule_pack_checksum='syntetisk' where message_family='APERAK'`)
      await io.db.exec('set local role service_role')
      expect(await rows(`select status from claim_ediel_outbox_item((select id from ediel_outbox where message_family='APERAK'),'prov','${OPERATOR}')`)).toEqual([])
      expect(await rows(`select status from ediel_outbox where message_family='APERAK'`)).toEqual([{ status: 'blocked' }])
    } finally { await io.db.exec('rollback') }
  }, 90_000)

  it('håller bara de tömda svaren i en gemensam körning och skapar en uppgift per svar hos rätt bolag', async () => {
    const { original } = await answer(z04())
    await enable()
    await markSent()
    expect(await erase()).toBe(1)
    const third = THIRD
    await io.db.exec('begin')
    try {
      // Gridex äger svaren på det tömda originalet. De två uppdragsbolagen har egna svar.
      await seed(`insert into ediel_messages(id,company_id,direction,environment,message_family,message_code,related_message_id,immutable_payload_hash,rule_profile_version_id,rule_pack_checksum)
        select gen_random_uuid(),id,'outbound','production','APERAK','APERAK',gen_random_uuid(),repeat('a',64),gen_random_uuid(),'syntetisk'
        from companies where id in ('${OTHER}','${third}');
        insert into ediel_outbox(company_id,ediel_message_id,environment,message_family,lock_key,status)
        select company_id,id,environment,message_family,id::text,'queued' from ediel_messages where company_id in ('${OTHER}','${third}')`)
      await io.db.exec('set local role service_role')
      expect((await io.db.query(`update ediel_outbox set status='sending',locked_at=now(),locked_by='prov',
        current_send_attempt_id=gen_random_uuid(),attempts=attempts+1,send_attempt_count=send_attempt_count+1`)).affectedRows).toBe(4)
      expect(await rows(`select company_id,status,locked_at is null and locked_by is null and current_send_attempt_id is null as unlocked,
        attempts,send_attempt_count from ediel_outbox order by company_id`)).toEqual([
        ...Array(2).fill({ company_id: COMPANY, status: 'blocked', unlocked: true, attempts: 0, send_attempt_count: 0 }),
        ...[OTHER, third].map(company_id => ({ company_id, status: 'sending', unlocked: false, attempts: 1, send_attempt_count: 1 })),
      ])
      // Ett nytt köobjekt med eget lås eller ändrad miljö får inte kringgå kvittot.
      expect(await rows(`insert into ediel_outbox(company_id,ediel_message_id,message_family,lock_key,status,environment)
        select company_id,id,message_family,id::text,'queued','test' from ediel_messages where company_id='${COMPANY}' and direction='outbound'
        returning status`)).toEqual([{ status: 'blocked' }, { status: 'blocked' }])
      expect(await rows(`select gridex_claim_ediel_outbox_progress_v1(null,'${COMPANY}',10,'prov')->'items' as items`))
        .toEqual([{ items: [] }])
      expect(await rows(`select i.company_id,i.status,m.message_family,i.payload->>'originalMessageId' as source
        from ediel_manual_review_items i left join ediel_messages m on m.id=i.ediel_message_id and m.company_id=i.company_id
        where i.issue_type='ediel_wrong_recipient_answer_already_sent' and m.related_message_id='${original.id}' order by m.message_family`))
        .toEqual(['APERAK', 'CONTRL'].map(message_family => ({ company_id: COMPANY, status: 'open', message_family, source: original.id })))
      expect(await rows(`select company_id from ediel_manual_review_items where company_id in ('${OTHER}','${third}')`)).toEqual([])
    } finally { await io.db.exec('rollback') }
  }, 90_000)

  it('håller svaren även om uppgiften inte kan sparas', async () => {
    await answer(z04())
    await enable()
    await markSent()
    expect(await erase()).toBe(1)
    await io.db.exec('begin')
    try {
      await io.db.exec(`alter table ediel_manual_review_items add constraint prov_stopp check (false) not valid`)
      expect(await rows(`update ediel_outbox set status='queued' where company_id='${COMPANY}' returning status`))
        .toEqual([{ status: 'blocked' }, { status: 'blocked' }])
    } finally { await io.db.exec('rollback') }
  }, 90_000)

  it('håller raden och ber om kontroll när kvittot inte går att läsa', async () => {
    await io.db.exec('begin')
    try {
      await seed(`insert into ediel_messages(id,company_id,direction,message_family,message_code,related_message_id,rule_profile_version_id,rule_pack_checksum)
        values ('${id(70)}','${OTHER}','outbound','APERAK','APERAK',gen_random_uuid(),gen_random_uuid(),'syntetisk');
        insert into ediel_outbox(company_id,ediel_message_id,message_family,lock_key,status)
        values ('${OTHER}','${id(70)}','APERAK','prov','queued')`)
      await io.db.exec('alter table gridex_unattributed_intake.wrong_recipient_erasures rename to prov_lasfel')
      expect(await rows(`update ediel_outbox set status='sending' where company_id='${OTHER}' returning status, blocked_reason`))
        .toEqual([{ status: 'blocked', blocked_reason: 'ediel_wrong_recipient_receipt_check_failed' }])
      expect(await rows(`select issue_type,status from ediel_manual_review_items where company_id='${OTHER}' and ediel_message_id='${id(70)}'`))
        .toEqual([{ issue_type: 'ediel_wrong_recipient_receipt_check_failed', status: 'open' }])
    } finally { await io.db.exec('rollback') }
  }, 90_000)

  // Vårt negativa svar har en juridisk avsändare som inte är vår (den felaktiga mottagaren). Därför binds motpartens CONTRL
  // inte till svaret automatiskt, varken före eller efter tömningen. Mejlet sparas för manuell granskning.
  it.each([['utan tömning', false], ['efter tömningen', true]])('motpartens CONTRL på vårt svar tas emot likadant %s', async (_label, emptied) => {
    await answer(z04())
    await enable()
    await markSent()
    if (emptied) expect(await erase()).toBe(1)
    const [ack] = await acks(), unb = ack.raw_payload.split("'").find(segment => segment.startsWith('UNB+'))!.split('+')
    const mail = await store(`UNA:+.? 'UNB+UNOC:3+${unb[3]}+${unb[2]}+261224:1000+CTL1++${unb[7]}'UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+${unb[5]}+${unb[2]}+${unb[3]}+1'UNT+3+1'UNZ+1+CTL1'`)
    expect(await processInboundEmailMessage({ inboundEmailMessageId: mail, actorUserId: OPERATOR })).toMatchObject({ status: 'manual_review', companyId: null })
    expect(await rows(`select match_status, message_family, raw_email is not null kept from inbound_email_messages where id='${mail}'`)).toEqual([{ match_status: 'unassigned', message_family: 'CONTRL', kept: true }])
    // r4456: 12.9. Ingen automatisk kvittering och ingen ny sändning.
    const review = () => rows(`select company_id, issue_type, status, message_family, raw_payload, source_message_id, ediel_message_id
      from ediel_unresolved_items where inbound_email_message_id='${mail}'`)
    const expected = [{company_id:null,issue_type:'ediel_unmatched_ack',status:'open',message_family:'CONTRL',
      raw_payload:null,source_message_id:null,ediel_message_id:null}]
    expect(await review()).toEqual(expected)
    const listed = (await listUnattributedCases()).items.filter(item => item.mailId === mail)
    expect(listed).toMatchObject([{ issueType:'ediel_unmatched_ack',reason:expect.stringMatching(/CONTRL.*APERAK/),messageId:null }])
    const [item] = await rows(`select reason, raw_sender, raw_receiver, raw_interchange_reference, raw_payload, extracted_identifiers, candidate_company_ids, suggested_company_id
      from ediel_unresolved_items where inbound_email_message_id='${mail}'`)
    for(const secret of [SENDER, RECEIVER, WRONG, unb[5], 'example.invalid', '735999000000000001', COMPANY, OTHER, THIRD])
      expect(JSON.stringify({reason:listed[0].reason,item})).not.toContain(secret)
    await io.db.exec('begin')
    try {
      await io.db.exec(`select set_config('request.jwt.claims','{"sub":"${OUTSIDER}","role":"authenticated"}',true); set local role authenticated; set local row_security = on`)
      // RLS döljer ärendet även när alla tillåtna kolumner efterfrågas.
      expect(await rows(`select id, company_id, status, environment, issue_type, reason, message_code,
        inbound_email_message_id, source_message_id, ediel_message_id, created_at, updated_at, extracted_identifiers
        from ediel_unresolved_items where inbound_email_message_id='${mail}'`)).toEqual([])
      await expect(review()).rejects.toMatchObject({ code: '42501' })
    } finally { await io.db.exec('rollback') }
    await io.db.exec(`update inbound_email_messages set processing_status=processing_status where id='${mail}'`)
    expect(await review()).toEqual(expected)
    expect(await rows(`select contrl_status,status from ediel_messages where id='${ack.id}'`))
      .toEqual([{contrl_status:'not_required',status:'sent'}])
    expect(await queue()).toHaveLength(2)
    await seed(`update ediel_unresolved_items set reason='dold ${WRONG}' where inbound_email_message_id='${mail}'`)
    expect((await listUnattributedCases()).items.filter(item=>item.mailId===mail)).toEqual(listed)
    // Handläggaren kan spara utfallet på svaret.
    expect((await io.db.query(`update ediel_messages set contrl_status='received',status='acknowledged',acknowledged_at=now() where id='${ack.id}'`)).affectedRows).toBe(1)
    expect(await rows(`select contrl_status, status from ediel_messages where id='${ack.id}'`)).toEqual([{ contrl_status: 'received', status: 'acknowledged' }])
  }, 90_000)

  it('negativ CONTRL ger också ett ärende och ett avslutat ärende öppnas inte på nytt', async()=>{
    await answer(z04())
    await markSent()
    const [ack]=await acks(),unb=ack.raw_payload.split("'").find(segment=>segment.startsWith('UNB+'))!.split('+')
    const mail=await receive(`UNA:+.? 'UNB+UNOC:3+${unb[3]}+${unb[2]}+261224:1000+CTL1++${unb[7]}'UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+${unb[5]}+${unb[2]}+${unb[3]}+4'UNT+3+1'UNZ+1+CTL1'`)
    const states=()=>rows(`select status from ediel_unresolved_items where inbound_email_message_id='${mail}'`)
    expect(await states()).toEqual([{status:'open'}])
    await io.db.exec(`update ediel_unresolved_items set status='resolved',resolved_at=now() where inbound_email_message_id='${mail}';
      update inbound_email_messages set match_status=match_status where id='${mail}'`)
    expect(await states()).toEqual([{status:'resolved'}])
  },90_000)

  it.each(['inte sänt','annan referens','annat ombud','annan part','annan miljö'])('inget felaktigt CONTRL-ärende vid %s', async adverse => {
    await answer(z04())
    if (adverse !== 'inte sänt') await markSent()
    const [ack]=await acks(),unb=ack.raw_payload.split("'").find(segment=>segment.startsWith('UNB+'))!.split('+')
    const ref=adverse==='annan referens'?'UNRELATED':unb[5]
    const agent=adverse==='annat ombud'?unb[2]+ 'X':unb[2]
    const sender=adverse==='annan part'?'7350000000002:14':unb[3]
    const indicator=adverse==='annan miljö'?'++++1':''
    const mail=await store(`UNA:+.? 'UNB+UNOC:3+${sender}+${unb[2]}+261224:1000+CTL1++${unb[7]}${indicator}'UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+${ref}+${agent}+${unb[3]}+4'UNT+3+1'UNZ+1+CTL1'`)
    await processInboundEmailMessage({ inboundEmailMessageId:mail, actorUserId:OPERATOR })
    expect(await rows(`select id from ediel_unresolved_items where issue_type='ediel_unmatched_ack' and inbound_email_message_id='${mail}'`)).toEqual([])
  },90_000)

  describe('samma utväxling i ett andra mejl', () => {
    const run = async (original?: { id: string }) => { if (original) await processInboundEdielMessage({ actorUserId: OPERATOR, edielMessageId: original.id }) }
    const at = (seconds: number) => new Date(Date.now() - 100_000 + seconds * 1000)

    const CASES = ['wrong_recipient', 'interchange_file_rejected']
    const states = async () => (await cases()).filter(item => CASES.includes(item.cause!)).map(item => item.status)
    const inOrder = () => rows<{ id: string; emptied: boolean }>(`select m.id, m.raw_payload is null emptied from ediel_messages m join inbound_email_messages i on i.id=m.inbound_email_message_id where m.direction='inbound' order by i.received_at`)
    const contrls = () => rows<{ outcome: string }>(`select c.ack_outcome outcome from ediel_messages c join ediel_messages m on m.id=c.related_message_id join inbound_email_messages i on i.id=m.inbound_email_message_id
      where c.message_family='CONTRL' and c.direction='outbound' order by i.received_at`)

    // T 24-A-7 s. 13 och 25: ett nytt mejl med en redan använd referens får negativ CONTRL. Innehållet får ändå inte ligga kvar.
    it('båda i samma hämtning: ett APERAK, negativ CONTRL på det andra, båda ärendena stängs och båda mejlen och originalen töms', async () => {
      const wire = z04()
      await receive(wire, undefined, 41, '', at(1))
      await receive(wire, undefined, 42, 'b', at(2))
      const all = await inOrder()
      expect(all).toHaveLength(2)
      for (const original of all) await run(original)
      expect(await acks()).toHaveLength(1)
      expect(await contrls()).toEqual([{ outcome: 'positive' }, { outcome: 'negative' }])
      expect(await states()).toEqual(['open', 'open'])
      await enable()
      await markSent()
      expect(await states()).toEqual(['resolved', 'resolved'])
      expect(await erase()).toBe(2)
      expect(await traces()).toEqual([])
      expect((await inOrder()).map(original => original.emptied)).toEqual([true, true])
      expect(await rows('select is_copy from gridex_unattributed_intake.wrong_recipient_erasures')).toEqual([{ is_copy: false }, { is_copy: false }])
      // Breven får också tas bort ur brevlådan.
      await seed(`update ediel_mailboxes set locked_by='arbetare',locked_at='2026-12-24T10:00:00+00:00'`)
      expect(await rows(`select x->>'uid' uid from jsonb_array_elements(ediel_wrong_recipient_mail_due_v1('${MAILBOX}','arbetare','2026-12-24T10:00:00+00:00','${SCOPE}','INBOX',7,'{41,42}')) x order by 1`)).toEqual([{ uid: '41' }, { uid: '42' }])
      expect(await erase()).toBe(0)
    }, 90_000)

    it.each([['det första mejlets svar', 'first', ['resolved', 'open'], 1], ['det andra mejlets CONTRL', 'second', ['open', 'open'], 0]] as const)('bara %s är sänt: resten väntar', async (_label, sent, status, emptied) => {
      const wire = z04()
      await receive(wire, undefined, 41, '', at(1))
      await receive(wire, undefined, 42, 'b', at(2))
      const [first, second] = await inOrder()
      await run(first)
      await enable()
      await markSent(`related_message_id='${sent === 'first' ? first.id : second.id}'`)
      expect(await states()).toEqual(status)
      expect(await erase()).toBe(emptied)
      expect((await inOrder())[1].emptied).toBe(false)
      await markSent(`message_sent_at is null`)
      expect(await states()).toEqual(['resolved', 'resolved'])
      expect(await erase()).toBe(2 - emptied)
      expect(await traces()).toEqual([])
    }, 90_000)

    it.each([['efter svaret', false], ['efter tömningen', true]])('ett nytt mejl kommer %s: inget nytt APERAK, och det töms när dess CONTRL är sänd', async (_label, emptied) => {
      const wire = z04()
      await receive(wire, undefined, 41, '', at(1))
      await run((await originals())[0])
      await enable()
      await markSent()
      if (emptied) expect(await erase()).toBe(1)
      await receive(wire, undefined, 42, 'b', at(2))
      if (!emptied) for (const original of await originals()) await run(original)
      expect(await acks()).toHaveLength(1)
      expect(await contrls()).toEqual([{ outcome: 'positive' }, { outcome: 'negative' }])
      expect(await states()).toEqual(['resolved', 'open'])
      await markSent('message_sent_at is null')
      expect(await states()).toEqual(['resolved', 'resolved'])
      expect(await erase()).toBe(emptied ? 1 : 2)
      expect(await traces()).toEqual([])
      expect((await inOrder()).map(original => original.emptied)).toEqual([true, true])
    }, 90_000)

    it.each([['före svaret', 'before'], ['efter svaret', 'answered'], ['efter tömningen', 'emptied']] as const)('samma mejl läst en gång till %s: inget nytt svar, inget öppet ärende, och även den raden töms', async (_label, when) => {
      const wire = z04()
      const again = async () => {
        const mail = await store(wire, undefined, 42, '', at(2))
        expect(await processInboundEmailMessage({ inboundEmailMessageId: mail, actorUserId: OPERATOR })).toMatchObject({ status: 'processed', companyId: null })
        // Kopian är klar i brevlådan även när det första mejlets innehåll är tömt, men inte om innehållet var ett annat.
        await seed(`update ediel_mailboxes set locked_by='arbetare',locked_at='2026-12-24T10:00:00+00:00'`)
        const done = async () => (await io.db.transaction(async tx => {
          await tx.exec('set local role service_role')
          return tx.query<{ ok: boolean }>(`select gridex_can_acknowledge_verified_imap_source_v1($1,'arbetare','2026-12-24T10:00:00+00:00',$2,$3,'INBOX',7,42,$4) ok`,
            [MAILBOX, mail, SCOPE, sha256])
        })).rows[0].ok
        const [{ sha256 }] = await rows<{ sha256: string }>(`select raw_mailbox_bytes_sha256 sha256 from inbound_email_messages where id='${mail}'`)
        expect(await done()).toBe(true)
        if (when === 'emptied') {
          await seed(`update inbound_email_messages set match_payload=match_payload||'{"payloadSha256":"${'0'.repeat(64)}"}' where match_status='wrong_recipient_erased'`)
          expect(await done()).toBe(false)
        }
      }
      await receive(wire, undefined, 41, '', at(1))
      if (when === 'before') await again()
      await run((await originals())[0])
      await enable()
      await markSent()
      if (when === 'emptied') expect(await erase()).toBe(1)
      if (when !== 'before') await again()
      expect(await acks()).toHaveLength(1)
      expect(await contrls()).toEqual([{ outcome: 'positive' }])
      expect(await states()).toEqual(['resolved'])
      expect(await erase()).toBe(when === 'emptied' ? 1 : 2)
      expect(await traces()).toEqual([])
      expect(await rows('select is_copy from gridex_unattributed_intake.wrong_recipient_erasures order by 1')).toEqual([{ is_copy: false }, { is_copy: true }])
    }, 90_000)

    it('samma sekund och olika innehåll går inte att ordna: inget svar, men ett ärende per mejl som säger varför', async () => {
      const wire = z04(), when = new Date(1_798_102_000_000), changed = wire.replace('DTM+137:202612101000', 'DTM+137:202612101001')
      expect(changed).not.toBe(wire)
      for (const mail of [await store(wire, undefined, 41, '', when), await store(changed, undefined, 42, 'b', when)]) await processInboundEmailMessage({ inboundEmailMessageId: mail, actorUserId: OPERATOR })
      expect(await originals()).toEqual([])
      expect((await cases()).map(item => item.status)).toEqual(['open', 'open'])
      for (const item of await rows<{ reason: string }>('select reason from ediel_unresolved_items')) expect(item.reason).toContain('kom samma sekund')
    }, 60_000)

    // ENV-10 (T §4.2 och §2.1.2): en UNB-referens som redan mottagits från samma avsändare. Den senare avvisas med negativt CONTRL.
    it.each([[0, 1], [1, 0]])('samma fil två gånger samma sekund: den först sparade gäller och den andra får negativ CONTRL, i ordning %i %i', async (...order) => {
      const wire = z04(), when = new Date(1_798_102_000_000)
      const mails = [await store(wire, undefined, 41, '', when), await store(wire, undefined, 42, 'b', when)]
      for (const index of order) await processInboundEmailMessage({ inboundEmailMessageId: mails[index], actorUserId: OPERATOR })
      const state = await rows<{ id: string; match_status: string }>('select id, match_status from inbound_email_messages')
      expect(state.find(mail => mail.id === mails[0])?.match_status).toBe('unassigned')
      expect(state.find(mail => mail.id === mails[1])?.match_status).toBe('interchange_file_rejected')
      expect(await contrls()).toEqual([{ outcome: 'negative' }])
    }, 60_000)
  })

  it('ett original som inte går att tömma stoppar inte de andra', async () => {
    for (let n = 0; n < 2; n += 1) {
      await receive(z04(), undefined, undefined, '', new Date(Date.now() - 100_000 + n * 1000))
      for (const original of await originals()) await processInboundEdielMessage({ actorUserId: OPERATOR, edielMessageId: original.id })
    }
    await enable()
    await markSent()
    const [stuck] = await rows<{ source_id: string; mail_id: string }>('select source_id, mail_id from gridex_unattributed_intake.wrong_recipient_erasure_due_v1() order by ack_sent_at, source_id limit 1')
    await io.db.exec(`insert into audit_logs(company_id,entity_type,entity_id,action,system_actor) values ('${OTHER}','ediel_messages','${stuck.source_id}','prov','prov')`)
    const one = async () => (await rows<{ r: { erased: number; failures: unknown[] } }>('select ediel_erase_wrong_recipient_content_v1(1) r'))[0].r
    expect(await one()).toMatchObject({ erased: 0, failures: [{ sourceMessageId: stuck.source_id }] })
    expect(await one()).toMatchObject({ erased: 1, failures: [] })
    expect(await one()).toMatchObject({ erased: 0, failures: [{ sourceMessageId: stuck.source_id }] })
    expect(await rows('select inbound_email_message_id, attempts from gridex_unattributed_intake.wrong_recipient_erasure_failures')).toEqual([{ inbound_email_message_id: stuck.mail_id, attempts: 2 }])
  }, 90_000)

  describe('brevet i brevlådan', () => {
    const claim = { id: MAILBOX, locked_by: 'arbetare', locked_at: '2026-12-24T10:00:00+00:00' } as never
    const transport = { accountScope: SCOPE, folder: 'INBOX', uidValidity: 7 }
    const lock = () => seed(`update ediel_mailboxes set locked_by='arbetare',locked_at='2026-12-24T10:00:00+00:00'`)
    const mailbox = (letters: Map<number, string>, deletes = true) => ({
      fetchOne: async (uid: string) => ({ uid: Number(uid), source: Buffer.from(letters.get(Number(uid))!) }),
      search: async ({ uid }: { uid: string }) => [...letters.keys()].filter(key => uid === `${key}:${key}`),
      messageDelete: vi.fn(async (uid: string) => deletes && letters.delete(Number(uid))),
    })
    const letter = async () => (await rows<{ raw_email: string }>('select raw_email from inbound_email_messages'))[0].raw_email

    it('tas bort först när innehållet är tömt, och bara det brevet', async () => {
      await answer(z04(), undefined, 41)
      await lock()
      const letters = new Map([[41, await letter()], [42, 'ett annat brev']]), client = mailbox(letters)
      const remove = () => removeWrongRecipientMail({ client, claim, transport, known: [41, 42] })
      await enable()
      expect(await remove()).toEqual({ removed: [], failed: false })
      await markSent()
      expect(await remove()).toEqual({ removed: [], failed: false })
      expect(await erase()).toBe(1)
      // Blir mottagaren vår innan brevet är borta ligger det kvar.
      await seed(`update companies set production_ediel_id='${WRONG}' where id='${OTHER}'`)
      expect(await remove()).toEqual({ removed: [], failed: false })
      await seed('update companies set production_ediel_id=null')
      expect(await remove()).toEqual({ removed: [41], failed: false })
      expect([...letters.keys()]).toEqual([42])
      // Avbröts hämtningen efter borttagningen släpps bevakningen ändå, utan en ny borttagning.
      expect(await remove()).toEqual({ removed: [41], failed: false })
      expect(client.messageDelete).toHaveBeenCalledTimes(1)
      expect(await rows(`select 1 from ediel_message_events where message='Brevet är borttaget ur brevlådan.'`)).toHaveLength(1)
    }, 60_000)

    it('ligger kvar när byten inte stämmer, när borttagningen inte går igenom eller när inställningen har stängts av', async () => {
      await answer(z04(), undefined, 41)
      await lock()
      const original = await letter()
      await enable()
      await markSent()
      expect(await erase()).toBe(1)
      const other = mailbox(new Map([[41, 'ett annat brev']]))
      expect(await removeWrongRecipientMail({ client: other, claim, transport, known: [41] })).toEqual({ removed: [], failed: true })
      expect(other.messageDelete).not.toHaveBeenCalled()
      expect(await removeWrongRecipientMail({ client: mailbox(new Map([[41, original]]), false), claim, transport, known: [41] })).toEqual({ removed: [], failed: true })
      expect(await removeWrongRecipientMail({ client: mailbox(new Map([[41, original]])), claim: { id: MAILBOX, locked_by: 'annan', locked_at: '2026-12-24T10:00:00+00:00' } as never, transport, known: [41] })).toEqual({ removed: [], failed: true })
      expect(await saveWrongRecipientErasureSetting({ enabled: false, reason: 'Stängs av igen', actorUserId: OPERATOR })).toBe('saved')
      expect(await removeWrongRecipientMail({ client: mailbox(new Map([[41, original]])), claim, transport, known: [41] })).toEqual({ removed: [], failed: false })
    }, 60_000)
  })

  it('bara tjänsterollen kommer åt funktionerna och inställningen', async () => {
    expect(await rows(`select f, r from unnest(array['public.ediel_erase_wrong_recipient_content_v1(integer)','public.ediel_wrong_recipient_mail_due_v1(uuid,text,timestamptz,text,text,bigint,bigint[])',
      'public.ediel_confirm_wrong_recipient_mail_removed_v1(uuid,text,timestamptz,uuid)','public.ediel_set_wrong_recipient_erasure_v1(uuid,boolean,text)','public.ediel_read_wrong_recipient_erasure_v1()']) f, unnest(array['anon','authenticated']) r where has_function_privilege(r,f,'execute')`)).toEqual([])
    expect(await rows(`select r from unnest(array['anon','authenticated']) r where has_table_privilege(r,'public.ediel_wrong_recipient_erasure_settings','select')`)).toEqual([])
  })
})
