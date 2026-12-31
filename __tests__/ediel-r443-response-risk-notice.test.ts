// r443: R-ALLM-X-063
// Rad 188. Kvittensklockorna och de hållna originalen går genom sina riktiga anropare mot
// verklig SQL (hela GEN-schemat i PGlite). En händelse ger exakt en avisering.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => pgliteServiceClient(() => io.db) }))
// Svepet av aktörstestärenden provas i r4456-actor-test-watch*.test.ts.
vi.mock('@/lib/ediel/sla/actorTestWatch', () => ({ sweepActorTestWatch: async () => ({ opened: 0, closed: 0, failed: 0 }) }))
vi.mock('@/lib/customer-operations/automationConfig', () => ({ validateAutomationUserConfig: vi.fn() }))

import { validateAutomationUserConfig } from '@/lib/customer-operations/automationConfig'
import { GET } from '@/app/api/cron/ediel/ack-deadlines/route'
import { createAckTimersForMessage } from '@/lib/ediel/sla/createAckTimers'
import { checkAckDeadlines } from '@/lib/ediel/sla/checkAckDeadlines'
import { listUnattributedNotices } from '@/lib/ediel/operations/unattributedNotices'
import { updateInboundEmailProcessingStatus } from '@/lib/inbound-mail/inboundStatusUpdater'
import { resolveInboundTenantFromIdentifiers } from '@/lib/ediel/tenant/resolveInboundTenant'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { applyForwardMigration } from './helpers/forwardMigration'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), OTHER = id(2), ACTOR = id(10), OPERATOR = id(11), COLLEAGUE = id(12), MAIL = id(30)
const RECEIVED = '2026-11-18T10:04:00.000500Z'
const RAW = "UNB+UNOC:3+11111:ZZ+22222:ZZ+261118:1100+X'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z04+X+9'UNT+3+1'UNZ+1+X'"
let serial = 100

const rows = async <T,>(sql: string) => (await io.db.query<T>(sql)).rows
type Task = { company_id: string; status: string; priority: string; title: string; description: string; assigned_to: string | null; due: string; answer: string; level: string }
const tasks = () => rows<Task>(`select company_id, status, priority, title, description, assigned_to, to_json(due_at)#>>'{}' due,
  metadata->>'answer' answer, metadata->>'level' level from customer_operation_tasks where task_type='ediel_response_risk' order by metadata->>'answer', company_id`)
type Item = { company_id: string | null; issue_type: string; severity: string; reason: string; cause: string; due: string | null }
const items = () => rows<Item>(`select company_id, issue_type, severity, reason, extracted_identifiers#>>'{responseRisk,cause}' cause,
  extracted_identifiers#>>'{responseRisk,dueAt}' due from ediel_unresolved_items order by created_at`)
/** Fixture rows only; every row under test is written by the real caller. */
const seed = (sql: string) => io.db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)

async function original(input: { company?: string; environment?: string; receivedAt?: string; family?: string; code?: string; raw?: string } = {}) {
  const messageId = id(serial += 1)
  const row = { id: messageId, company_id: input.company ?? COMPANY, environment: input.environment ?? 'production', direction: 'inbound', message_standard: 'edifact',
    message_family: input.family ?? 'PRODAT', message_code: input.code ?? 'Z04', raw_payload: input.raw ?? RAW, message_received_at: input.receivedAt ?? RECEIVED, status: 'received' }
  await seed(`insert into ediel_messages(${Object.keys(row).join(',')}) values (${Object.values(row).map(value => `'${String(value).replaceAll("'", "''")}'`).join(',')})`)
  await createAckTimersForMessage({ actorUserId: ACTOR, message: row as unknown as EdielMessageRow })
  return messageId
}
const sweep = (time: string, companyId?: string) => checkAckDeadlines({ actorUserId: ACTOR, companyId, now: `2026-11-18T10:${time}Z` })
const sent = (source: string, family: string, at: string) => seed(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,message_sent_at,related_message_id)
  values ('${id(serial += 1)}','${COMPANY}','production','outbound','edifact','${family}','${family}','sent','${at}','${source}')`)

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  // Cronen prövar också återkallelsebevakningarna (20261223320000).
  for (const file of ['20261223310000_ediel_response_risk_notice', '20261223320000_ediel_withdrawal_watch', '20270120571001_last_resort_area_retry']) await applyForwardMigration(io.db, file)
  await applyForwardMigration(io.db, '20270120680340_ack_deadline_text')
  // Reference data that migrations insert and the schema export leaves out.
  await io.db.exec(readFileSync('supabase/migrations/20261221200001_ediel_rule_edition_t26_anchor.sql', 'utf8'))
  await io.db.exec(`insert into gridex_correction_process.epochs(table_name) values ('customer_operation_tasks');
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture')`)
  await seed(`insert into auth.users(id,email) values ('${ACTOR}','bot@example.test'),('${OPERATOR}','drift@example.test'),('${COLLEAGUE}','annan@example.test');
    insert into user_profiles(id,email,user_status) values ('${ACTOR}','bot@example.test','active'),('${OPERATOR}','Drift@example.test','active'),('${COLLEAGUE}','annan@example.test','active');
    insert into companies(id,name,operations_contact) values ('${COMPANY}','A','{"email":" drift@example.test "}'),('${OTHER}','B','{}');
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key) values
      ('${COMPANY}','${OPERATOR}','active',true,now(),'operations'),('${COMPANY}','${COLLEAGUE}','active',true,now(),'operations')`)
}, 240_000)

beforeEach(async () => {
  vi.mocked(validateAutomationUserConfig).mockResolvedValue({ ok: true, userId: ACTOR, issue: null, message: null } as never)
  await seed(`delete from customer_operation_tasks; delete from ediel_unresolved_items; delete from ediel_sla_timers; delete from ediel_message_events;
    delete from ediel_messages; delete from inbound_email_messages; update company_memberships set status='active'`)
}, 30_000)
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('hotad svarstid', () => {
  it('anger tidsfristen i klartext också när familj och kod båda är APERAK', async () => {
    const message = await original()
    await seed(`update ediel_messages set message_family='APERAK',message_code='APERAK' where id='${message}'`)
    await sweep('29:01')
    const alerts = await tasks()
    expect(alerts.map(task => task.answer)).toEqual(['APERAK', 'CONTRL'])
    for (const alert of alerts) {
      expect(alert.title + alert.description).not.toMatch(/APERAK|CONTRL/)
      expect(alert.description).toContain('Svaret ska skickas senast 2026-11-18')
    }
  }, 30_000)

  it('tilldelar driftkontakten exakt en uppgift per uteblivet svar, även vid omkörning, samtidiga svep och två CONTRL-klockor', async () => {
    const message = await original()
    await sweep('24:59.999999')
    expect(await tasks()).toEqual([])
    // Avsändarklockan (UNB 11.00 svensk tid) når kritisk nivå 10.25, mottagningsklockan 10.29.00,000500.
    await Promise.all([sweep('25:00'), sweep('25:00')])
    await sweep('25:01')
    expect(await tasks()).toEqual([expect.objectContaining({ company_id: COMPANY, status: 'open', priority: 'critical', answer: 'CONTRL',
      title: 'Svarstiden går snart ut. Mottagningskvittot har inte skickats', assigned_to: OPERATOR, due: '2026-11-18T10:30:00+00:00', level: 'critical' })])
    expect((await tasks())[0].description).toContain('2026-11-18 11:30:00 svensk tid')
    await sweep('29:01')
    expect((await tasks()).map(task => [task.answer, task.due])).toEqual([['APERAK', '2026-11-18T10:34:00.0005+00:00'], ['CONTRL', '2026-11-18T10:30:00+00:00']])
    // Fristen går ut: den öppna uppgiften säger det, men ingen ny avisering skapas.
    await sweep('45:00')
    expect((await tasks()).map(task => [task.answer, task.title, task.level])).toEqual([
      ['APERAK', 'Svarstiden har gått ut. Beskedet om meddelandets innehåll har inte skickats', 'expired'], ['CONTRL', 'Svarstiden har gått ut. Mottagningskvittot har inte skickats', 'expired']])
    expect(await rows(`select count(*)::int n from customer_operation_tasks where metadata->>'edielMessageId'='${message}'`)).toEqual([{ n: 2 }])
  }, 30_000)

  it('stänger uppgiften när svaret är sänt och aviserar inte om svaret kom i tid', async () => {
    const late = await original()
    await sweep('26:00')
    expect(await tasks()).toHaveLength(1)
    await sent(late, 'CONTRL', '2026-11-18T10:26:30Z')
    await sweep('27:00')
    expect((await tasks()).map(task => [task.answer, task.status])).toEqual([['CONTRL', 'done']])
    await seed('delete from customer_operation_tasks; delete from ediel_sla_timers')
    const inTime = await original({ receivedAt: '2026-11-18T10:00:00Z' })
    await sent(inTime, 'CONTRL', '2026-11-18T10:01:00Z')
    await sweep('20:00')
    await sweep('24:00')
    // Normaltiden på tre minuter är passerad men är inte svarsfristen.
    expect(await tasks()).toEqual([])
  }, 30_000)

  // r4456: SV.05, SV.06. En hållen serie har fått CONTRL men inget APERAK.
  it.each(['S05', 'E31'])('larmar om APERAK för en hållen %s, svarar aldrig själv och stänger inte larmet av CONTRL', async code => {
    const raw = `UNB+UNOC:3+11111:ZZ+22222:ZZ+261118:1100+X'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+${code}::260+X+9'IDE+24+ONE'UNT+4+1'UNZ+1+X'`
    const message = await original({ family: 'UTILTS', code, raw })
    await seed(`insert into ediel_ack_transaction_results(company_id,environment,source_message_id,source_transaction_id,syntax_result,guide_validation_result,processability_result,disposition,planned_response_type)
      values ('${COMPANY}','production','${message}','ONE','positive','positive','pending','internal_review','none')`)
    await sent(message, 'CONTRL', '2026-11-18T10:05:00Z')
    await sweep('28:00')
    expect(await tasks()).toEqual([])
    await sweep('29:01')
    expect(await tasks()).toEqual([expect.objectContaining({ company_id: COMPANY, status: 'open', answer: 'APERAK', title: 'Svarstiden går snart ut. Beskedet om meddelandets innehåll har inte skickats', assigned_to: OPERATOR })])
    await sweep('45:00')
    expect(await tasks()).toEqual([expect.objectContaining({ answer: 'APERAK', status: 'open', title: 'Svarstiden har gått ut. Beskedet om meddelandets innehåll har inte skickats', level: 'expired' })])
    expect((await tasks())[0].description).toContain('Svaret på mätvärdesmeddelandet ska skickas senast')
    expect((await tasks())[0].description).not.toMatch(/UTILTS|APERAK|CONTRL/)
    expect(await rows(`select message_family from ediel_messages where direction='outbound'`)).toEqual([{ message_family: 'CONTRL' }])
    expect(await rows('select 1 from ediel_outbox')).toEqual([])
    await seed('delete from ediel_ack_transaction_results')
  }, 30_000)

  it('gissar aldrig en ansvarig och blandar inte bolag', async () => {
    await original({ company: OTHER, environment: 'test' })
    await original()
    await io.db.exec(`update company_memberships set status='suspended' where user_id='${OPERATOR}'`)
    await sweep('26:00')
    const result = await tasks()
    expect(result.map(task => [task.company_id, task.assigned_to, task.priority])).toEqual([[COMPANY, null, 'critical'], [OTHER, null, 'high']])
    expect(result.every(task => task.description.includes('saknar ansvarig'))).toBe(true)
    expect(result[1].title).toContain('(test)')
  }, 30_000)

  it('sveps varje minut av den behöriga cronen och larmar när bevakningen inte kan köras', async () => {
    vi.stubEnv('CRON_SECRET', 'secret')
    vi.stubEnv('EDIEL_CRON_SECRET', '')
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-18T10:25:30Z') })
    await original()
    const call = (token: string) => GET(new NextRequest('https://ops.test/api/cron/ediel/ack-deadlines', { headers: { authorization: `Bearer ${token}` } }))
    expect((await call('wrong')).status).toBe(401)
    expect(await tasks()).toEqual([])
    expect((await call('secret')).status).toBe(200)
    expect((await call('secret')).status).toBe(200)
    expect(await tasks()).toHaveLength(1)
    vi.mocked(validateAutomationUserConfig).mockResolvedValue({ ok: false, userId: null, issue: 'missing', message: 'x' } as never)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect((await call('secret')).status).toBe(503)
    const crons = JSON.parse(readFileSync('vercel.json', 'utf8')).crons
    expect(crons).toContainEqual({ path: '/api/cron/ediel/ack-deadlines', schedule: '* * * * *' })
  }, 30_000)
})

describe('oklar part och saknat mandat', () => {
  const mail = (patch: Record<string, string> = {}) => {
    const row = { id: MAIL, environment: 'production', received_at: RECEIVED, raw_edifact_payload: RAW, message_family: 'PRODAT', message_code: 'Z04', processing_status: 'received', ...patch }
    return seed(`insert into inbound_email_messages(${Object.keys(row).join(',')}) values (${Object.values(row).map(value => value === 'NULL' ? 'null' : `'${value.replaceAll("'", "''")}'`).join(',')})`)
  }
  const hold = (matchStatus: string, matchPayload: Record<string, unknown> = {}) => updateInboundEmailProcessingStatus({
    inboundEmailMessageId: MAIL, companyId: null, status: 'manual_review', matchStatus, matchPayload })

  it('aviserar plattformen exakt en gång när mottagaren är oklar', async () => {
    await mail()
    await hold('unassigned', { tenant: { shared: {} } })
    await hold('unassigned', { tenant: { shared: {} } })
    await hold('technical_only_unattributed')
    expect(await items()).toEqual([{ company_id: null, issue_type: 'ediel_response_risk', severity: 'critical', cause: 'party_unclear',
      reason: expect.stringContaining('Mottagande part är oklar'), due: '2026-11-18T10:34:00.0005+00:00' }])
    expect(await tasks()).toEqual([])
  }, 30_000)

  it('visar aviseringen i plattformens lista tills originalet har fått sitt bolag', async () => {
    await mail()
    await hold('unassigned', { tenant: { shared: {} } })
    expect(await listUnattributedNotices()).toEqual([expect.objectContaining({ messageCode: 'Z04', environment: 'production',
      reason: expect.stringContaining('Mottagande part är oklar'), dueAt: '2026-11-18T10:34:00.0005+00:00' })])
    await updateInboundEmailProcessingStatus({ inboundEmailMessageId: MAIL, companyId: COMPANY, status: 'processed', matchStatus: 'matched' })
    expect(await listUnattributedNotices()).toEqual([])
    expect(await rows('select status, resolved_at is not null closed from ediel_unresolved_items')).toEqual([{ status: 'resolved', closed: true }])
  }, 30_000)

  it('säger att mandatet saknas och använder den tekniska incident som redan finns', async () => {
    await mail()
    await seed(`insert into ediel_unresolved_items(company_id,issue_type,severity,status,reason,extracted_identifiers)
      values (null,'tenant_unresolved','warning','open','Teknisk incident.','{"inboundEmailMessageId":"${MAIL}"}')`)
    await hold('unassigned', { tenant: { shared: { identityHold: 'mandate_missing' } } })
    await hold('technical_only_unattributed')
    expect(await items()).toEqual([expect.objectContaining({ issue_type: 'tenant_unresolved', severity: 'critical', cause: 'mandate_missing',
      reason: expect.stringMatching(/^Ombudets mandat .* Teknisk incident\.$/) })])
  }, 30_000)

  it('upptäcker i registret att ombudet saknar avtal eller mandat för meddelandets roll', async () => {
    const legal = id(40), agent = id(41)
    await seed(`insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) values ('${COMPANY}','production','electricity',true,now()-interval '2 days');
      insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values ('${COMPANY}','production','${legal}','EdielId','33333',now()-interval '2 days');
      insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${COMPANY}','production','${legal}','electricity_supplier',now()-interval '2 days'),
        ('${COMPANY}','production','${legal}','energy_service_company',now()-interval '2 days');
      insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,source) values ('${agent}','EdielId','22222','manual');
      insert into tenant_counterparty_relations(id,company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,edi_agreement_reference,edi_agreement_signed_on,mandate_roles,svk_approved_on)
        values ('${id(42)}','${COMPANY}','production','${agent}','ediel_transport_agent',true,now()-interval '2 days','EDI-1','2020-01-01','{electricity_supplier}','2020-01-01')`)
    const resolve = () => resolveInboundTenantFromIdentifiers({ environment: 'production', senderEdielId: '11111', receiverEdielId: '22222', marketActorEdielId: '33333', messageFamily: 'PRODAT', messageCode: 'Z04' })
    try {
      expect(await resolve()).toMatchObject({ status: 'resolved', companyId: COMPANY })
      await seed(`update tenant_counterparty_relations set mandate_roles='{energy_service_company}'`)
      expect(await resolve()).toMatchObject({ status: 'unresolved', companyId: null, identityHold: 'mandate_missing' })
      await seed(`update tenant_counterparty_relations set mandate_roles='{}'`)
      expect(await resolve()).toMatchObject({ status: 'unresolved', companyId: null, identityHold: 'mandate_missing' })
      // Utan rollen är det parten som är oklar, inte mandatet.
      await seed(`update tenant_counterparty_relations set mandate_roles='{energy_service_company}'; delete from tenant_actor_roles where role_code='electricity_supplier'`)
      expect(await resolve()).not.toHaveProperty('identityHold')
    } finally {
      await seed('delete from tenant_counterparty_relations; delete from tenant_actor_roles; delete from tenant_actor_identifiers; delete from platform_actor_identifiers; delete from tenant_ediel_profiles')
    }
  }, 30_000)

  it.each([['kvittens', { message_family: 'CONTRL' }], ['mejl utan EDIFACT', { raw_edifact_payload: 'NULL' }]])('aviserar inte för %s', async (_name, patch) => {
    await mail(patch)
    await hold('unassigned')
    expect(await items()).toEqual([])
  }, 30_000)

  it('aviseringen är plattformens: ingen klientroll kan köra funktionerna', async () => {
    expect(await rows(`select bool_or(has_function_privilege(r, f, 'execute')) ok from unnest(array['anon','authenticated']) r,
      unnest(array['gridex_notify_ediel_ack_deadline_v1()','gridex_notify_unattributed_ediel_original_v1()','gridex_company_operations_contact_user_v1(uuid,text)']) f`)).toEqual([{ ok: false }])
  })
})
