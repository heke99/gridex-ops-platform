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
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), OTHER = id(2), OPERATOR = id(10), OUTSIDER = id(11), MAILBOX = id(20)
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
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db, { fault: ({ kind, target }) => {
  if (io.fail === `${kind}:${target}`) { io.fail = ''; throw new Error('connection lost') }
} }) }))

import WrongRecipientErasureSettings from '@/app/admin/ediel/settings/WrongRecipientErasureSettings'
import { resolveWrongRecipientNoticeAction } from '@/app/admin/ediel/unresolved/actions'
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

async function receive(wire: string, mime = mimeOf(wire), uid?: number) {
  const [mailbox] = await rows<{ row: never }>(`select to_jsonb(m) row from ediel_mailboxes m where id='${MAILBOX}'`)
  const source = `From: sender@example.invalid\r\nTo: ediel@example.invalid\r\nMessage-ID: <${wire.match(/UNZ\+\d\+(\w+)/)![1]}@example.invalid>\r\nMIME-Version: 1.0\r\n${mime}`
  const stored = await storeMailboxFetchMessage({ mailbox: mailbox.row, actorUserId: OPERATOR, message: { source: Buffer.from(source), internalDate: new Date(), uid },
    ...(uid ? { transport: { accountScope: SCOPE, folder: 'INBOX', uidValidity: 7 } } : {}) })
  expect(await processInboundEmailMessage({ inboundEmailMessageId: stored.id, actorUserId: OPERATOR })).toMatchObject({ status: 'manual_review', companyId: null })
  return stored.id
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

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  // Går att köra om: samma resultat före och efter att schema.sql har fångat migreringen.
  for (const file of ['20261227200000_ediel_wrong_recipient_negative_aperak.sql', '20261227300000_ediel_wrong_recipient_erasure.sql', '20261231500000_ediel_wrong_recipient_log_redaction.sql']) {
    for (let pass = 0; pass < 2; pass += 1) await io.db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
  }
  settingAtBirth = await rows('select enabled, updated_by from ediel_wrong_recipient_erasure_settings')
  const generator = createRequire(import.meta.url)('../scripts/generate-ediel-rule-edition-sql.cjs') as { buildEdition: (root: string) => unknown; renderBlock: (edition: unknown) => string }
  await io.db.exec(generator.renderBlock(generator.buildEdition(process.cwd())))
  await insertMigrationReferenceRows(io.db, ['gridex_ediel_ack_guide.editions', 'gridex_ediel_ack_guide.edition_extensions', 'gridex_ediel_ack_guide.err_reason_source_editions',
    'gridex_ediel_common_header.source_editions', 'public.ediel_rule_packs', 'public.ediel_rule_pack_sources'])
  await io.db.exec('select gridex_ediel_wire_namespace.inspect_legacy_v1()')
  const route = (n: number, family: string) => `insert into communication_routes(id,company_id,route_name,route_scope,environment_type,target_email,is_active,target_system) values ('${id(n)}','${COMPANY}','${family}','ediel_ack','production','sender@example.invalid',true,'production_ediel');
    insert into ediel_route_profiles(id,company_id,communication_route_id,environment,is_active,is_enabled,message_family,business_code,sender_ediel_id,sender_sub_address,receiver_ediel_id,application_reference,mailbox,smtp_host,smtp_port)
      values ('${id(n + 1)}','${COMPANY}','${id(n)}','production',true,true,'${family}','${family}','${RECEIVER}','SUB1','${SENDER}','23-DDQ-PRODAT','ediel@example.invalid','smtp.example.invalid',465);`
  await seed(`insert into auth.users(id,email) values ('${OPERATOR}','drift@example.test'),('${OUTSIDER}','annan@example.test');
    insert into user_profiles(id,email,user_status) values ('${OPERATOR}','drift@example.test','active'),('${OUTSIDER}','annan@example.test','active');
    insert into admin_users(user_id,role,is_active) values ('${OPERATOR}','super_admin',true);
    insert into permissions(key,name,is_active) select key, key, true from unnest(array['communication.read','communication.write','communication.send','ediel.send']) key on conflict do nothing;
    insert into companies(id,name,status,is_active) values ('${COMPANY}','A','active',true),('${OTHER}','B','active',true);
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key) values ('${COMPANY}','${OPERATOR}','active',true,now(),'operations'),('${OTHER}','${OUTSIDER}','active',true,now(),'operations');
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
  await seed(`delete from ediel_outbox; delete from ediel_message_events; delete from ediel_messages; delete from inbound_ediel_parse_results; delete from inbound_email_attachments; delete from ediel_message_payloads;
    delete from inbound_email_messages; delete from ediel_unresolved_items; delete from audit_logs; delete from tenant_actor_identifiers where identifier_value<>'${RECEIVER}' or company_id<>'${COMPANY}';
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

  it('ärendet stängs när svaret är sänt, men uppgiften att underrätta avsändaren står kvar', async () => {
    await answer(z04())
    const [ack] = await acks()
    await io.db.exec(`alter table ediel_messages disable trigger all; alter table ediel_messages enable trigger gridex_close_wrong_recipient_case;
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
  it.each([
    ['ett annat av våra bolag har id:t', actorId(OTHER, WRONG)],
    ['två av våra bolag har id:t', `${actorId(OTHER, WRONG)}; ${actorId(COMPANY, WRONG)}`],
    ['id:t har nyss gått ut hos oss', actorId(OTHER, WRONG, `,now()-interval '1 day'`)],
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
  const markSent = (where = 'true') => io.db.exec(`alter table ediel_messages disable trigger all; alter table ediel_messages enable trigger gridex_close_wrong_recipient_case;
    update ediel_messages set message_sent_at=now(),status='sent' where direction='outbound' and ${where}; alter table ediel_messages enable trigger all`)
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
  const mails = () => rows<Record<string, unknown>>(`select raw_email, raw_edifact_payload, body_text, body_html, match_status, raw_message_sha256 is not null hash, received_at is not null received, sender_ediel_id, receiver_ediel_id from inbound_email_messages`)

  it('är av från början, och sidan säger vad som tas bort och vad loggen behåller', async () => {
    expect(settingAtBirth).toEqual([{ enabled: false, updated_by: null }])
    const page = renderToStaticMarkup(createElement(WrongRecipientErasureSettings, { setting: await readWrongRecipientErasureSetting(), feedback: null }))
    expect(page).toContain('Borttagning: <strong>Av</strong>')
    expect(page).toContain('Innehållet tas då bort även ur ändringsloggen. Loggen behåller tid, avsändare, kontrollsumma och vårt svar.')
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
    expect(await erase()).toBe(1)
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
