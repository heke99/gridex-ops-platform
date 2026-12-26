// r4456: NY.54, TR.32, TR.34, TR.37, R5.20, PROV.A14, ACK-FRIST-30MIN
// En mottagen fil med flera meddelanden prövas som helhet innan den delas. Ett fel stoppar alla dess meddelanden
// och ger ett synligt ärende. En felfri fil delas, och varje del behandlas vidare utan att räknas som dubblett av
// sin egen fil. Riktig jobbrutt, motor, processor, sidor, klienter, RLS och databas (supabase/schema.sql i PGlite)
// och den riktiga veckokontrollen. Bara hämtningen från brevlådan är ersatt. Endast syntetiska uppgifter.
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { ruleEditionBlock } from './helpers/smodeDb'
import { applyE66Series } from './helpers/e66SeriesMigrations'
import { applyForwardMigration } from './helpers/forwardMigration'

const stack = createNativeRestStack()
const inbox = vi.hoisted(() => ({ sources: [] as Array<{ uid: number; source: Buffer; companyId: string | null }>, attribute: (async () => undefined) as (mail: string, company: string) => Promise<void> }))
const id = (n: number) => `a2200000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(1), companyB = id(2), memberA = id(12), memberB = id(15), actor = id(13), operator = id(14), mailbox = id(20)
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: async () => 'a2200000-0000-4000-8000-000000000013' }))
// Regelpaketens rader läggs in av migreringar och finns inte i schemaexporten. Här finns ett provpaket.
vi.mock('@/lib/inbound-mail/normalSwitchBirthProfile', () => ({ resolveNormalSwitchBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>()
  return { ...actual, pollEdielMailbox: async ({ mailbox: box }: Parameters<typeof actual.pollEdielMailbox>[0]) => {
    const stored: Array<{ id: string; deduped: boolean }> = []
    for (const { uid, source, companyId } of inbox.sources.splice(0)) {
      const row = await actual.storeMailboxFetchMessage({ mailbox: box, message: { uid, internalDate: new Date(Date.now() - 60_000 + uid * 1000), source },
      transport: { accountScope: 'c'.repeat(64), folder: 'INBOX', uidValidity: 1 } })
      if (companyId) await inbox.attribute(row.id, companyId)
      stored.push(row)
    }
    return { mailboxId: box.id, mailboxName: box.mailbox_name, companyId: box.company_id, environment: box.environment, outcome: 'complete',
      fetched: stored.length, stored: stored.length, deduped: 0, errors: [], inboundEmailMessageIds: stored.map(row => row.id), dedupedInboundEmailMessageIds: [] }
  } }
})

import { POST } from '@/app/api/internal/inbound-mail/cron/route'
import { reprocessInboundEmailAction, resolveInboundManualReviewAction } from '@/app/admin/inbound-mail/actions'
import { splitReceivedInterchange } from '@/lib/inbound-mail/edielInboundProcessor'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { checkInterchangeFile, planOmbudContrl } from '@/lib/ediel/ack/ombudContrl'
import { applyInboundServiceCheckModes, checkInboundInterchangeService } from '@/lib/ediel/core/inboundServiceChecks'
import { findInterchangeReferenceReuse } from '@/lib/inbound-mail/interchangeReferenceReuse'

const gate = readFileSync('scripts/sql/tenant-isolation-invariants.sql', 'utf8').replace(/^\\set.*$/gm, '')
type Mail = { id: string; company_id: string | null; split_parent_id: string | null; processing_status: string; match_status: string; error_message: string | null; raw_edifact_payload: string; plan: Record<string, unknown> | null; check: { outcome: string; issues: Array<{ code: string }> } | null }
type Case = { id: string; company_id: string | null; status: string; issue_type: string; severity: string; environment: string; reason: string; mail: string | null; due: string | null; everything: string }
const rows = async <T,>(sql: string, params: unknown[] = []) => (await stack.db().query<T>(sql, params)).rows
const mails = () => rows<Mail>(`select id, company_id, split_parent_id, processing_status, match_status, error_message, raw_edifact_payload,
  match_payload->'interchangeService'->'ombudContrl' plan, match_payload->'interchangeService'->'fileCheck' "check" from inbound_email_messages order by created_at, id`)
const files = async () => (await mails()).filter(row => !row.split_parent_id)
const parts = async () => (await mails()).filter(row => row.split_parent_id)
const cases = () => rows<Case>(`select id, company_id, status, issue_type, severity, environment, reason, inbound_email_message_id mail,
  extracted_identifiers#>>'{responseRisk,dueAt}' due, to_jsonb(i)::text everything from ediel_unresolved_items i order by created_at, id`)
const blockedCases = () => rows<{ mail: string; company_id: string | null; cause: string | null }>(`select inbound_email_message_id mail, company_id, extracted_identifiers#>>'{responseRisk,cause}' cause from ediel_unresolved_items where issue_type = 'inbound_mail_processing_blocked' order by created_at, id`)
type Original = { id: string; company_id: string | null; direction: string; message_family: string; status: string; processing_status: string; mail: string | null; raw_payload: string }
const originals = () => rows<Original>(`select id, company_id, direction, message_family, status, processing_status, inbound_email_message_id mail, raw_payload from ediel_messages where direction = 'inbound' order by created_at, id`)
const outbound = () => rows<Original>(`select id, company_id, message_family, raw_payload from ediel_messages where direction = 'outbound'`)
const events = (message: string) => rows<{ event_type: string }>('select event_type from ediel_message_events where ediel_message_id = $1', [message])
const parsed = () => rows<{ n: number }>('select count(*)::int n from inbound_ediel_parse_results').then(result => result[0].n)
/** Bara provets utgångsläge. Raderna som prövas skrivs alltid av den riktiga koden. */
const seed = (sql: string) => stack.db().exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)

const A = '33333', B = '44444', UNKNOWN = '55555'
/** Ett fullständigt Z04. `LIN` utelämnas för ett brott mot katalogens struktur. */
const prodat = (reference: string, receiver: string, over: { count?: string | number; type?: string; without?: 'LIN' | 'DTM+137' } = {}) => {
  const point = `73599910000000000${reference}`
  const body = [`UNH+${reference}+${over.type ?? 'PRODAT:D:97A:UN:E2SE6A'}`, `BGM+Z04+DOK${reference}+9+AB`, 'DTM+137:202612220800:203', 'DTM+ZZZ:1:805',
    'NAD+FR+11111:160:SVK+++++++SE', `NAD+DO+${receiver}:160:SVK+++++++SE`, `LIN+1++${point}:::9`, 'DTM+92:202702010000:203', 'DTM+354:15:806', 'QTY+31:1000:KWH',
    'CCI++Z13', 'CAV+Z22', 'CCI++Z04', 'CAV+Z03', 'CCI++Z07', 'CAV+E22', 'CCI++Z12', 'CAV+:::D', 'CCI++Z15', 'CAV+D', 'CCI++Z14', 'CAV+:::L917:8716867000030',
    `RFF+MG:MATARE-${reference}`, `RFF+Z05:TES`, `RFF+LI:ARENDE-${reference}`, `NAD+UD+KUND-${reference}::89++Provnamn+Provgatan+Provstad++12345+SE`,
    `NAD+IT+${point}::9+++Provgatan+Provstad++12345+SE`, `NAD+Z02+66666:160:SVK`].filter(segment => !over.without || !segment.startsWith(over.without))
  return [...body, `UNT+${over.count ?? body.length + 1}+${reference}`, ''].join("'")
}
const file = (messages: string[], over: { count?: string | number; reference?: string; endReference?: string } = {}) => {
  const reference = over.reference ?? 'FIL1'
  return `UNA:+.? 'UNB+UNOC:3+11111:ZZ+22222:ZZ+261222:0800+${reference}++23-DDQ-PRODAT'${messages.join('')}UNZ+${over.count ?? messages.length}+${over.endReference ?? reference}'`
}
inbox.attribute = (mail, company) => seed(`update inbound_email_messages set company_id = '${company}' where id = '${mail}'`).then(() => undefined)
let serial = 0
/** Lägger ett råmejl i brevlådan. Jobbet hämtar och sparar det med den riktiga mottagningen. */
function deliver(payload: string, companyId: string | null = null) {
  serial += 1
  inbox.sources.push({ uid: serial, companyId, source: Buffer.from(['From: avsandare@example.invalid', 'To: ediel@example.invalid', 'Subject: Prov', `Message-ID: <fil-${serial}@example.invalid>`,
    'Content-Type: text/plain; charset=utf-8', '', payload].join('\r\n')) })
}
type Run = { ok: boolean; result: { edielMessageIds: string[]; debug: { autoProcessErrors: string[]; autoProcessedEdielMessages: number } } }
async function runJob(): Promise<Run['result']> {
  await seed('update ediel_mailboxes set last_polled_at = null, locked_at = null, locked_by = null')
  const response = await POST(new NextRequest('https://ops.example.invalid/api/internal/inbound-mail/cron?environment=production', { method: 'POST', headers: { authorization: 'Bearer prov' } }))
  const body = await response.json() as Run
  expect(response.status, JSON.stringify(body)).toBe(200)
  return body.result
}
/** F-3-raderna ur den riktiga veckokontrollen. */
async function f3(): Promise<string[]> {
  try { await stack.db().exec(gate) } catch (error) {
    const message = (error as Error).message
    if (!message.startsWith('Tenant isolation invariants failed')) throw error
    return message.split('\n').filter(line => line.includes('F-3:')).map(line => line.replace(/^\s*-\s*/, ''))
  } finally { await stack.db().exec('rollback').catch(() => undefined) }
  return []
}
const breakCase = () => stack.db().exec(`create or replace function public.prov_stop() returns trigger language plpgsql as $f$ begin raise exception 'prov: kan inte sparas'; end $f$;
  create trigger prov_stop before insert on ediel_unresolved_items for each row execute function public.prov_stop()`)
const repairCase = () => stack.db().exec('drop trigger if exists prov_stop on ediel_unresolved_items')
const casePage = async () => renderToStaticMarkup(await (await import('@/app/admin/ediel/unresolved/page')).default({}) as ReactElement)
const mailPage = async (mail: string) => renderToStaticMarkup(await (await import('@/app/admin/inbound-mail/[id]/page')).default({ params: Promise.resolve({ id: mail }) }) as ReactElement)
/** Vad en inloggad användare ser genom RLS, med användarens egen session. */
async function visibleTo(user: string, table: string): Promise<string> {
  return await stack.db().transaction(async tx => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: 'authenticated', sub: user, aud: 'authenticated' })])
    await tx.exec('set local role authenticated; set local row_security = on')
    return JSON.stringify((await tx.query(`select * from ${table}`)).rows)
  })
}
const STOPPED = 'interchange_file_rejected'
const NOT_SENT = 'Svaret (CONTRL) har ännu inte gått ut. Fristen är 30 minuter.'
/** Filen är hållen med sina fel, och inget av dess meddelanden har lämnat ett spår hos något bolag. */
async function expectStopped(code: string) {
  const [mail, ...others] = await mails()
  expect(others).toEqual([])
  expect(mail).toMatchObject({ company_id: null, processing_status: 'manual_review', match_status: STOPPED, plan: { status: 'planned', outcome: 'negative', sent: false }, check: { outcome: 'rejected' } })
  expect(mail.check!.issues.map(issue => issue.code)).toContain(code)
  expect(String(mail.plan!.rawPayload)).toMatch(/UCI\+FIL1\+11111:ZZ\+22222:ZZ\+4/)
  expect(await originals()).toEqual([])
  expect(await outbound()).toEqual([])
  expect(await parsed()).toBe(0)
  const items = await cases()
  expect(items).toHaveLength(1)
  expect(items[0]).toMatchObject({ company_id: null, status: 'open', severity: 'critical', environment: 'production', mail: mail.id, issue_type: 'inbound_mail_processing_blocked' })
  expect(items[0].reason).toContain('Inget av dem har behandlats')
  expect(items[0].reason).toContain(NOT_SENT)
  expect(items[0].everything).not.toMatch(/DOK\d|33333|44444|735999|a2200000-0000-4000-8000-00000000000[12]"/)
  expect(await f3()).toEqual([])
  return { mail, item: items[0] }
}

beforeAll(async () => {
  vi.stubEnv('CRON_SECRET', 'prov')
  await stack.start(async db => {
    const company = (company: string, name: string, legal: string, actorId: string, n: number) => `
insert into public.companies(id, name, status, lifecycle_status, is_active) values ('${company}', '${name}', 'active', 'active', true);
insert into public.tenant_ediel_profiles(company_id, environment, market, is_enabled, valid_from) values ('${company}', 'production', 'electricity', true, now() - interval '2 days');
insert into public.tenant_actor_identifiers(company_id, environment, actor_id, identifier_type, identifier_value, valid_from) values ('${company}', 'production', '${actorId}', 'EdielId', '${legal}', now() - interval '2 days');
insert into public.tenant_actor_roles(company_id, environment, actor_id, role_code, valid_from) values ('${company}', 'production', '${actorId}', 'electricity_supplier', now() - interval '2 days');
insert into public.tenant_counterparty_relations(id, company_id, environment, counterparty_actor_id, relation_type, is_enabled, valid_from, edi_agreement_reference, edi_agreement_signed_on, mandate_roles, svk_approved_on)
  values ('${id(n)}', '${company}', 'production', '${id(50)}', 'ediel_transport_agent', true, now() - interval '2 days', 'EDI-1', '2020-01-01', '{electricity_supplier}', '2020-01-01');`
    await applyPendingMigrations(db, '20270104')
    // Svarskontrollen läser den gällande fristen även när filens CONTRL hålls.
    await db.exec(ruleEditionBlock(readFileSync('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql', 'utf8')))
    await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
    await applyForwardMigration(db, '20270120602000_ediel_prodat_receive_every_subtype')
    await applyE66Series(db)
    // Så är Supabase uppsatt: rollerna får använda tilläggen (pgcrypto) i extensions.
    await db.exec('grant usage on schema extensions to anon, authenticated, service_role')
    await db.exec(`set session_replication_role = replica;
${company(companyA, 'Bolag Alfa', A, id(40), 60)}${company(companyB, 'Bolag Beta', B, id(41), 61)}
insert into public.platform_actor_identifiers(actor_id, identifier_type, identifier_value, source) values ('${id(50)}', 'EdielId', '22222', 'manual');
insert into auth.users(id, email_confirmed_at) select u::uuid, now() from unnest(array['${memberA}','${memberB}','${actor}','${operator}']) u;
insert into public.user_profiles(id, user_status) select u::uuid, 'active' from unnest(array['${memberA}','${memberB}','${actor}','${operator}']) u;
insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at) values ('${companyA}', '${memberA}', 'admin', 'active', true, now()),
  ('${companyB}', '${memberB}', 'admin', 'active', true, now()), ('${companyA}', '${operator}', 'admin', 'active', true, now()),
  ('${companyA}', '${actor}', 'admin', 'active', true, now()), ('${companyB}', '${actor}', 'admin', 'active', true, now());
insert into public.roles(id, key, name, scope) values ('${id(30)}', 'company_admin', 'Bolagsadmin', 'company');
insert into public.permissions(key, name) select k, k from unnest(array['ediel.read','ediel.write','ediel.send','communication.read','communication.write','communication.send','metering.read','metering.write','customers.write']) k on conflict do nothing;
insert into public.role_permissions(role_id, role_key, permission_id, permission_key) select '${id(30)}', 'company_admin', p.id, p.key from public.permissions p where p.key ~ '^(ediel|communication|metering|customers)[.]';
insert into public.user_roles(company_id, user_id, role, role_id) values ('${companyA}', '${memberA}', 'company_admin', '${id(30)}'), ('${companyB}', '${memberB}', 'company_admin', '${id(30)}'),
  ('${companyA}', '${actor}', 'company_admin', '${id(30)}'), ('${companyB}', '${actor}', 'company_admin', '${id(30)}');
insert into public.admin_users(user_id, role, is_active) values ('${actor}', 'platform_admin', true), ('${operator}', 'platform_admin', true);
insert into public.ediel_mailboxes(id, environment, mailbox_name, email_address, is_active, is_shared_platform_mailbox, poll_interval_minutes, imap_host, username, metadata)
  values ('${mailbox}', 'production', 'Gemensam', 'ediel@example.invalid', true, true, 1, 'imap.example.invalid', 'ediel@example.invalid', '{"scope":"platform_shared"}');
insert into public.ediel_rule_packs(id, market, family, guide_version, guide_revision, unh_association_code, valid_from, status, source_document, source_hash)
  values ('${id(70)}', 'electricity', 'PRODAT', 'prov', '1', 'E2SE6A', '2020-01-01', 'active', 'prov', repeat('a', 64));
insert into public.ediel_message_profiles(rule_pack_id, message_code, transaction_subtype, direction, business_process, profile_key, profile) values ('${id(70)}', 'Z04', 'L', 'inbound', 'prov', 'prov-z04', '{"family":"PRODAT"}');
insert into gridex_ediel_readiness.source_editions(source_version, input_manifest, catalog) values (repeat('b', 64), '{}',
  '[{"family":"PRODAT","code":"Z04","transactionReasonCode":"Z22","subtype":"L","direction":"both","applicationReferences":["23-DDQ-PRODAT"],"senderRoles":["grid_owner"],"receiverRoles":["supplier"]}]');
insert into public.platform_table_classification(table_name, kind, rationale) values ('ediel_messages','tenant','prov'),('ediel_message_events','tenant','prov'),('ediel_unresolved_items','tenant','prov') on conflict do nothing;
set session_replication_role = origin;`)
  })
}, 600_000)
afterAll(async () => { vi.unstubAllEnvs(); await stack.stop() })
beforeEach(async () => {
  stack.unsupported.length = 0
  inbox.sources = []
  await repairCase()
  await seed(`delete from ediel_unresolved_items; delete from ediel_message_events; delete from ediel_messages; delete from inbound_ediel_parse_results; delete from inbound_processing_jobs;
    delete from inbound_email_attachments; delete from inbound_email_messages; delete from audit_logs`)
}, 60_000)

describe('en felfri fil till flera bolag', () => {
  it('delas, och varje del är en egen mottagning som inte räknas som dubblett av sin egen fil', async () => {
    deliver(file([prodat('1', A), prodat('2', A), prodat('3', B)]))
    const run = await runJob()
    const [mail] = await files()
    expect(mail).toMatchObject({ company_id: null, match_status: 'interchange_split_per_unh' })
    const children = await parts()
    expect(children.map(row => row.company_id).sort()).toEqual([companyA, companyA, companyB])
    expect(children.map(row => row.match_status)).not.toContain('interchange_reuse_review')
    for (const child of children) expect(await findInterchangeReferenceReuse({ inboundEmailMessageId: child.id, environment: 'production', senderEdielId: '11111',
      interchangeReference: 'FIL1', requireSuccessfulRead: true })).toEqual([])
    const messages = await originals()
    expect(messages).toHaveLength(3)
    // Hämtaren behandlar delarnas original vidare, vart och ett en gång.
    expect([...run.edielMessageIds].sort()).toEqual(messages.map(row => row.id).sort())
    const failures = run.debug.autoProcessErrors.length
      ? await rows("select message from ediel_message_events where event_status='error' and payload->>'answerReviewTask'='failed'") : []
    expect(run.debug.autoProcessErrors, JSON.stringify(failures)).toEqual([])
    expect(run.debug.autoProcessedEdielMessages).toBe(3)
    for (const message of messages) expect((await events(message.id)).length, message.id).toBeGreaterThan(0)
    expect((await parts()).map(row => row.match_status)).not.toContain('protocol_response_held')
    // Inget bolag har själv adressen här, så filens CONTRL hålls med ett enda ärende på filen (NY.54). Ingen del får en egen.
    expect(await blockedCases()).toEqual([{ mail: mail.id, company_id: null, cause: 'interchange_file_contrl_held' }])
    expect((await outbound()).filter(row => row.message_family === 'CONTRL')).toEqual([])
    expect(await f3()).toEqual([])

    // Varje bolag ser bara sina egna meddelanden, aldrig filen eller det andra bolagets del.
    for (const [user, own, foreign] of [[memberA, ['DOK1', 'DOK2'], ['DOK3', B]], [memberB, ['DOK3'], ['DOK1', 'DOK2', A]]] as const) {
      const seen = await visibleTo(user, 'ediel_messages') + await visibleTo(user, 'inbound_email_messages') + await visibleTo(user, 'ediel_unresolved_items')
      for (const text of own) expect(seen).toContain(text)
      for (const text of foreign) expect(seen).not.toContain(text)
      expect(seen).not.toContain('UNZ+3')
    }
  }, 120_000)

  it('behandlar delen med känt bolag och lämnar delen med okänd mottagare till plattformen', async () => {
    deliver(file([prodat('1', A), prodat('2', UNKNOWN)]))
    const run = await runJob()
    const children = await parts()
    expect(children.map(row => row.company_id)).toEqual([companyA])
    const own = (await originals()).filter(row => row.company_id === companyA)
    expect(own.map(row => row.mail)).toEqual([children[0].id])
    expect(run.edielMessageIds).toContain(own[0].id)
    expect(run.debug.autoProcessedEdielMessages).toBe(1)
    const [mail] = await files()
    expect(mail).toMatchObject({ company_id: null, processing_status: 'manual_review', match_status: 'interchange_split_per_unh' })
    expect((await cases()).filter(item => item.mail === mail.id || item.everything.includes(mail.id)).length).toBeGreaterThan(0)
    expect(await visibleTo(memberA, 'ediel_messages') + await visibleTo(memberA, 'ediel_unresolved_items') + await visibleTo(memberA, 'inbound_email_messages')).not.toMatch(/DOK2|55555/)
    // Delen är ensam om filens referens. Den får ändå ingen CONTRL för hela filen.
    expect((await outbound()).filter(row => row.message_family === 'CONTRL')).toEqual([])
  }, 120_000)

  it('sparar ett original per meddelande när hela filen gäller ett bolag', async () => {
    deliver(file([prodat('1', A), prodat('2', A), prodat('3', A)]))
    const run = await runJob()
    expect((await files()).map(row => [row.company_id, row.match_status])).toEqual([[null, 'interchange_split_per_unh']])
    expect((await parts()).map(row => row.company_id)).toEqual([companyA, companyA, companyA])
    expect((await originals()).map(row => [row.company_id, /DOK\d/.exec(row.raw_payload)?.[0]])).toEqual([[companyA, 'DOK1'], [companyA, 'DOK2'], [companyA, 'DOK3']])
    expect(run.debug).toMatchObject({ autoProcessedEdielMessages: 3, autoProcessErrors: [] })
  }, 120_000)

  it('behandlar inget meddelande när en del inte går att skapa', async () => {
    await stack.db().exec(`create or replace function public.prov_stop() returns trigger language plpgsql as $f$ begin raise exception 'prov: kan inte sparas'; end $f$;
      create trigger prov_stop before insert on inbound_email_messages for each row when (new.split_parent_id is not null and new.company_id = '${companyB}') execute function public.prov_stop()`)
    try {
      deliver(file([prodat('1', A), prodat('2', B)]))
      const run = await runJob()
      expect(run.edielMessageIds).toEqual([])
      expect(await originals()).toEqual([])
      expect((await files()).map(row => [row.company_id, row.processing_status, row.match_status])).toEqual([[null, 'manual_review', 'interchange_split_mixed_tenants']])
      expect((await cases()).map(item => [item.company_id, item.status])).toEqual([[null, 'open']])
    } finally { await stack.db().exec('drop trigger prov_stop on inbound_email_messages') }
  }, 120_000)

  it('hittar samma fil en andra gång på filen själv, medan den första filens delar står kvar', async () => {
    const payload = file([prodat('1', A), prodat('2', A), prodat('3', B)])
    deliver(payload)
    await runJob()
    const first = await originals()
    expect(first).toHaveLength(3)
    deliver(payload)
    await runJob()
    const [original, duplicate] = await files()
    expect(original.match_status).toBe('interchange_split_per_unh')
    expect(duplicate).toMatchObject({ company_id: null, processing_status: 'manual_review', match_status: STOPPED, plan: { outcome: 'negative', sent: false } })
    expect(await originals()).toEqual(first)
    expect((await parts()).map(row => row.split_parent_id)).toEqual([original.id, original.id, original.id])
    // Den första filens kvittens väntar på en ägare till adressen (NY.54). Dubbletten är ett eget ärende.
    expect(await blockedCases()).toEqual([{ mail: original.id, company_id: null, cause: 'interchange_file_contrl_held' }, { mail: duplicate.id, company_id: null, cause: STOPPED }])
    // En del i den första filen är fortfarande ingen dubblett. En del i den andra vore det.
    const look = { environment: 'production' as const, senderEdielId: '11111', interchangeReference: 'FIL1', requireSuccessfulRead: true }
    for (const part of await parts()) expect(await findInterchangeReferenceReuse({ ...look, inboundEmailMessageId: part.id })).toEqual([])
    await seed(`update inbound_email_messages set split_parent_id = '${duplicate.id}' where id = '${(await parts())[0].id}'`)
    const [moved] = (await parts()).filter(part => part.split_parent_id === duplicate.id)
    expect(await findInterchangeReferenceReuse({ ...look, inboundEmailMessageId: moved.id })).toEqual([expect.objectContaining({ defectId: 'A-UNB-DUBBLETT' })])
  }, 120_000)
})

describe('en fil med fel', () => {
  it.each([
    ['fel antal meddelanden i UNZ', file([prodat('1', A), prodat('2', A), prodat('3', B)], { count: 1 }), 'unz_count_mismatch'],
    ['inledande nolla i UNZ', file([prodat('1', A), prodat('2', B)], { count: '02' }), 'unz_count_leading_zero'],
    ['UNZ har en annan referens än UNB', file([prodat('1', A), prodat('2', B)], { endReference: 'FIL9' }), 'unz_unb_reference_mismatch'],
    ['fel antal segment i det andra meddelandet', file([prodat('1', A), prodat('2', B, { count: 5 })]), 'unt_count_mismatch'],
    ['ett obligatoriskt segment saknas i det sista meddelandet', file([prodat('1', A), prodat('2', B, { without: 'LIN' })]), 'UNSM_MESSAGE_STRUCTURE_INVALID'],
    ['ett känt fel och ett meddelande utan katalog', file([prodat('1', A), prodat('2', B, { type: 'PRODAT:D:96B:UN:E2SE6A' })], { count: 1 }), 'unz_count_mismatch'],
  ])('stoppar alla meddelanden: %s', async (_name, payload, code) => {
    deliver(payload)
    const run = await runJob()
    expect(run.edielMessageIds).toEqual([])
    const { mail, item } = await expectStopped(code)
    expect(mail.error_message).toBe(item.reason)
    expect(new Date(item.due!).getTime()).toBeGreaterThan(Date.now())
    // Bolagen ser varken filen, ärendet eller dess svarsplan.
    for (const user of [memberA, memberB]) for (const table of ['inbound_email_messages', 'ediel_unresolved_items', 'ediel_messages']) expect(await visibleTo(user, table)).toBe('[]')
    // Plattformens ärendesida visar vad som hänt och leder till mejlet.
    stack.signIn(operator, companyA)
    const html = await casePage()
    expect(html).toContain('Inget av dem har behandlats')
    expect(html).toContain(NOT_SENT)
    expect(html).toContain(`href="/admin/inbound-mail/${mail.id}"`)
    expect(stack.unsupported).toEqual([])
  }, 120_000)

  it('håller en fil vars katalog saknas, utan att gissa ett svar', async () => {
    deliver(file([prodat('1', A), prodat('2', B, { type: 'PRODAT:D:96B:UN:E2SE6A' })]))
    await runJob()
    const [mail, ...others] = await mails()
    expect(others).toEqual([])
    expect(mail).toMatchObject({ company_id: null, processing_status: 'manual_review', match_status: STOPPED, plan: { status: 'held', sent: false }, check: { outcome: 'unavailable', issues: [] } })
    expect(await originals()).toEqual([])
    expect((await cases()).map(item => item.reason)).toEqual([expect.stringContaining('Minst ett meddelande har en version som inte kan prövas')])
  }, 120_000)

  it('ger samma enda ärende när filen körs om, och skapar det i nästa körning om det inte gick att spara', async () => {
    deliver(file([prodat('1', A), prodat('2', B)], { count: 1 }))
    await breakCase()
    await runJob()
    expect(await cases()).toEqual([])
    const [waiting] = await mails()
    // Utan ärende är filen inte avslutad: jobbet väntar på nästa försök och inget är delat.
    expect(waiting.match_status).not.toBe(STOPPED)
    expect(await rows('select status from inbound_processing_jobs')).toEqual([{ status: 'retry' }])
    expect(await originals()).toEqual([])
    await repairCase()
    await seed(`update inbound_processing_jobs set started_at = null, finished_at = null, updated_at = now() - interval '1 day'`)
    await runJob()
    const { mail } = await expectStopped('unz_count_mismatch')
    const before = await cases()
    stack.signIn(operator, companyA)
    const form = new FormData()
    form.set('id', mail.id)
    await expect(reprocessInboundEmailAction(form)).rejects.toMatchObject({ digest: expect.stringContaining(mail.id) })
    expect(await cases()).toEqual(before)
    await expectStopped('unz_count_mismatch')
  }, 120_000)

  it('avslutar ärendet när granskningen avslutas på mejlets sida', async () => {
    deliver(file([prodat('1', A), prodat('2', B)], { count: 1 }))
    await runJob()
    const { mail } = await expectStopped('unz_count_mismatch')
    stack.signIn(operator, companyA)
    const jobId = /name="job_id" value="([^"]+)"/.exec(await mailPage(mail.id))?.[1]
    expect(jobId, 'formuläret för granskning finns på mejlets sida').toBeTruthy()
    const form = new FormData()
    form.set('job_id', String(jobId)); form.set('inbound_email_message_id', mail.id); form.set('resolution', 'Kontrollerat i provet'); form.set('next_status', 'done')
    await resolveInboundManualReviewAction(form)
    expect((await cases()).map(item => item.status)).toEqual(['resolved'])
    expect(await f3()).toEqual([])
  }, 120_000)

  it('låter bolaget behålla ett mejl vars alla meddelanden är dess egna', async () => {
    deliver(file([prodat('1', A), prodat('2', A)], { count: 1 }), companyA)
    await runJob()
    expect(await originals()).toEqual([])
    expect((await mails()).map(row => [row.company_id, row.processing_status, row.match_status])).toEqual([[companyA, 'manual_review', STOPPED]])
    expect((await cases()).map(item => [item.company_id, item.status])).toEqual([[companyA, 'open']])
    const page = await casePage()
    expect(page.split(NOT_SENT)).toHaveLength(2)
    expect(page).toContain(`/admin/inbound-mail/${(await mails())[0].id}`)
    // Ärenderader och hela mejl läses bara av plattformen, inte av bolagets egna användare.
    for (const user of [memberA, memberB]) for (const table of ['inbound_email_messages', 'ediel_unresolved_items']) expect(await visibleTo(user, table)).toBe('[]')
    expect(await f3()).toEqual([])
  }, 120_000)

  it('tar bort bolaget från ett mejl som även gäller någon annan', async () => {
    deliver(file([prodat('1', A), prodat('2', B)], { count: 1 }), companyA)
    await runJob()
    await expectStopped('unz_count_mismatch')
    for (const user of [memberA, memberB]) for (const table of ['inbound_email_messages', 'ediel_unresolved_items']) expect(await visibleTo(user, table)).toBe('[]')
    expect(await rows(`select company_id, new_values->>'match_status' reason from audit_logs where action = 'inbound_email_tenant_attribution_cleared'`)).toEqual([{ company_id: null, reason: STOPPED }])
  }, 120_000)
})

describe('prövningen av hela filen', () => {
  const contrl = (reference: string) => `UNH+${reference}+CONTRL:2:2:UN:EDIEL2'UCI+EGEN1+22222:ZZ+11111:ZZ+8'UNT+3+${reference}'`
  const plan = (payload: string) => planOmbudContrl({ rawPayload: payload, serviceChecks: applyInboundServiceCheckModes(checkInboundInterchangeService(payload)), interchangeReference: 'SVAR1', messageReference: '1' })
  it('prövar varje meddelande mot sin egen katalog och låter ett känt fel avgöra före en okänd katalog', () => {
    expect(plan(file([prodat('1', A), prodat('2', B)]))).toMatchObject({ status: 'planned', outcome: 'positive' })
    expect(plan(file([prodat('1', A), prodat('2', B, { without: 'LIN' })]))).toMatchObject({ status: 'planned', outcome: 'negative' })
    const unknown = prodat('2', B, { type: 'PRODAT:D:96B:UN:E2SE6A' })
    expect(plan(file([prodat('1', A), unknown]))).toEqual({ status: 'held', reason: 'ediel_unsm_directory_source_unavailable' })
    expect(plan(file([prodat('1', A), unknown], { count: 1 }))).toMatchObject({ status: 'planned', outcome: 'negative' })
    expect(plan(file([prodat('1', A, { without: 'LIN' }), unknown]))).toMatchObject({ status: 'planned', outcome: 'negative' })
  })
  it.each([
    ['inledande nolla', { count: '02' }, 'unz_count_leading_zero'],
    ['fel antal', { count: 1 }, 'unz_count_mismatch'],
    ['fel referens', { endReference: 'FIL9' }, 'unz_unb_reference_mismatch'],
  ])('dömer filen och inte delarna när felet sitter i UNZ: %s', (_name, over, code) => {
    const payload = file([prodat('1', A), prodat('2', B)], over)
    // Delarna får ett eget UNZ och ser felfria ut var för sig. Felet syns bara i filen.
    const outcomes = splitReceivedInterchange(parseEdifactPayload(payload)).map(part => plan(part.rawPayload))
    expect(outcomes).toEqual([expect.objectContaining({ outcome: 'positive' }), expect.objectContaining({ outcome: 'positive' })])
    const checked = checkInterchangeFile(payload, applyInboundServiceCheckModes(checkInboundInterchangeService(payload)))
    expect(checked.outcome).toBe('rejected')
    expect(checked.issues.map(issue => issue.code)).toContain(code)
    expect(plan(payload)).toMatchObject({ status: 'planned', outcome: 'negative' })
  })
  it('ändrar inte prövningen av en fil med ett meddelande', () => {
    expect(plan(file([prodat('1', A)]))).toMatchObject({ status: 'planned', outcome: 'positive' })
    expect(plan(file([prodat('1', A, { type: 'PRODAT:D:96B:UN:E2SE6A' })]))).toMatchObject({ status: 'planned', outcome: 'positive' })
    expect(plan(file([prodat('1', A)], { count: 2 }))).toMatchObject({ status: 'planned', outcome: 'negative' })
  })
  it('stoppar även en fil som börjar med en CONTRL, men besvarar aldrig en fil av bara CONTRL', async () => {
    deliver(file([contrl('1'), prodat('2', A)], { count: 1 }))
    await runJob()
    // Svaret gäller filens PRODAT. CONTRL i filen besvaras aldrig för sig.
    await expectStopped('unz_count_mismatch')
    await seed('delete from ediel_unresolved_items; delete from inbound_processing_jobs; delete from inbound_email_messages')
    deliver(file([contrl('1'), contrl('2')], { count: 1 }))
    await runJob()
    expect((await cases()).map(item => item.issue_type)).not.toContain('inbound_mail_processing_blocked')
    expect((await mails()).map(row => row.plan?.status ?? null)).not.toContain('planned')
  }, 120_000)
})
