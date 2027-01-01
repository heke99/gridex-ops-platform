// PROD-24, PROD-25, PROD-96, PROD-145, PROD-245 och PROD-256 mot hela schemat.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { captureBefore } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'

const id = (n: number) => `a5550000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1), other = id(2), customer = id(3), foreign = id(4), user = id(5), session = id(6), site = id(7)
const request = id(8), client = id(9), caseId = id(10), actor = id(11), log = id(12)
const files = [
  '20270120679600_usage_application_billed_once', '20270120679601_portal_reply_marks_request_received',
  '20270120679602_contract_closed_webhook', '20270120679603_support_message_receipt',
  '20270120679604_portal_closure_failed_notice',
]
let db: PGlite
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
/** Endast utgångsläget sås utan triggers och främmande nycklar. */
async function seed(sql: string) {
  await db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
}
async function asService<T>(sql: string, params: unknown[]) {
  return db.transaction(async tx => {
    await tx.exec('set local role service_role')
    return (await tx.query<{ r: T }>(sql, params)).rows[0]!.r
  })
}
const usage = (n: number, companyId: string, entity: string, key = 'api.website_application.created') =>
  `insert into public.platform_usage_events(id, company_id, entity_type, entity_id, event_key, is_billable, occurred_at)
   values ('${id(n)}', '${companyId}', 'website_customer_application', '${entity}', '${key}', true, '2026-12-0${n - 100}')`

beforeAll(async () => {
  db = await createFullCanonicalDatabase(captureBefore('20270120679600_usage_application_billed_once'))
  await db.exec('alter role service_role bypassrls; grant usage on schema public, extensions, auth to service_role;')
  await seed(`${usage(101, company, 'A1')}; ${usage(102, company, 'A1')}; ${usage(103, other, 'A1')}; ${usage(104, company, 'A2')}`)
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  await insertMigrationReferenceRows(db, ['gridex_ediel_retention.record_class_catalog'], file => file.startsWith('20261001012305_'))
  for (const file of files) await db.exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))
  await seed(`
    insert into public.companies(id, name) values ('${company}', 'Bolag A'), ('${other}', 'Bolag B');
    insert into public.customers(id, company_id, status, email) values ('${customer}', '${company}', 'active', 'kund@example.test'), ('${foreign}', '${other}', 'active', null);
    insert into auth.users(id) values ('${user}'), ('${actor}');
    insert into auth.sessions(id, user_id) values ('${session}', '${user}');
    insert into public.customer_portal_accounts(user_id, company_id, customer_id, status, is_active, role, match_method, activated_at)
      values ('${user}', '${company}', '${customer}', 'active', true, 'owner', 'manual', now());
    insert into public.customer_sites(id, company_id, customer_id) values ('${site}', '${company}', '${customer}');
    insert into public.company_memberships(company_id, user_id, status, is_active, role) values ('${company}', '${actor}', 'active', true, 'company_admin');
    insert into public.integration_api_clients(id, company_id, name, key_prefix, secret_hash) values ('${client}', '${company}', 'Test', 'prov', 'prov')`)
}, 120_000)
afterAll(async () => { await db.close() })

describe('PROD-24: en ansökan debiteras en gång', () => {
  it('räknar bara den första av gamla dubbletter och stoppar nya', async () => {
    expect((await rows<{ id: string }>(`select id from public.platform_usage_events where is_billable order by id`)).map(row => row.id))
      .toEqual([id(101), id(103), id(104)])
    await expect(db.exec(usage(105, company, 'A1'))).rejects.toThrow(/platform_usage_events_billable_application_uidx/)
  })
  it('släpper igenom en annan ansökan, ett annat bolag och andra händelser', async () => {
    await db.exec(`${usage(106, company, 'A3')}; ${usage(107, other, 'A3')};
      ${usage(108, company, 'A3', 'api.other')}; ${usage(109, company, 'A3', 'api.other')}`)
    expect((await rows(`select id from public.platform_usage_events where entity_id = 'A3' and is_billable`)).length).toBe(4)
  })
})

describe('PROD-145: svar på uppgiftsbegäran', () => {
  const submit = (intent: string, fields = '{"facility_id":"735999000000000010"}') => asService<{ receipt_id: string }>(
    'select public.gridex_submit_portal_request_fields_v1($1,$2,$3,$4,$5,$6,$7::jsonb) r', [user, session, company, request, site, intent, fields])
  beforeEach(() => seed(`delete from public.customer_info_requests; delete from public.customer_portal_completions; delete from gridex_private.portal_request_field_receipts;
    insert into public.customer_info_requests(id, company_id, customer_id, site_id, request_type, target_party_type, status, requested_data_categories, automation_origin)
    values ('${request}', '${company}', '${customer}', '${site}', 'website_customer_onboarding', 'customer', 'draft', '["facility_id"]', 'website_customer_application')`))
  it('markeras som mottaget i samma transaktion och kan inte besvaras två gånger', async () => {
    const first = await submit(id(20))
    expect(await rows('select status from public.customer_info_requests')).toEqual([{ status: 'received' }])
    expect(await submit(id(20))).toEqual(first)
    await expect(submit(id(21))).rejects.toThrow(/portal_reply_closed/)
    expect((await rows('select id from public.customer_portal_completions')).length).toBe(1)
  })
  it('lämnar begäran öppen när svaret är ogiltigt eller en vanlig komplettering skickas', async () => {
    await expect(submit(id(22), '{"facility_id":"x"}')).rejects.toThrow(/portal_reply_invalid/)
    await db.exec(`insert into public.customer_portal_completions(company_id, customer_id, completion_type) values ('${company}', '${customer}', 'missing_information')`)
    expect(await rows('select status from public.customer_info_requests')).toEqual([{ status: 'draft' }])
  })
})

describe('PROD-25: contract.closed', () => {
  const insertEvent = async (n: number, type: string, key: string) => {
    await db.exec(`insert into public.domain_events(id, company_id, event_type, aggregate_type, aggregate_id, payload)
      values ('${id(n)}', '${company}', '${type}', 'contract_product', 'p', '{"offer_id":"${id(30)}","reason":"slut"}');
      insert into public.event_outbox(company_id, domain_event_id, destination_type, destination_key) values ('${company}', '${id(n)}', 'webhook', '${key}')`)
    return (await rows<{ key: string; ref: string | null }>(`select o.destination_key key, e.payload->>'offer_reference' ref
      from public.event_outbox o join public.domain_events e on e.id = o.domain_event_id where e.id = $1`, [id(n)]))[0]
  }
  beforeAll(() => seed(`
    insert into public.contract_offers(id, company_id, name, slug, offer_version, vat_rate, contract_product_version_id) values ('${id(30)}', '${company}', 'Rörligt', 'rorligt', '1', 0.25, '${id(31)}');
    insert into public.public_contract_offers(id, company_id, public_name, energy_direction, vat_rate, contract_product_version_id, metadata)
      values ('${id(32)}', '${company}', 'Rörligt', 'consumption', 0.25, '${id(31)}', '{"offer_reference":"rorligt-1"}')`))
  it('köas där webhookarbetaren läser och bär den publika referensen', async () => {
    expect(await insertEvent(33, 'contract.closed', 'contract.closed')).toEqual({ key: 'webhook_fanout_v1', ref: 'rorligt-1' })
  })
  it('ändrar inte andra händelser', async () => {
    expect(await insertEvent(34, 'contract.created', 'webhook_fanout_v1')).toEqual({ key: 'webhook_fanout_v1', ref: null })
  })
})

describe('PROD-245 och PROD-256: supportmeddelanden', () => {
  const send = (key: string, message = 'Hej') =>
    asService<{ id: string }>('select public.gridex_add_customer_support_message_v2($1,$2,$3,$4,null,$5,$6) r', [company, customer, caseId, client, message, key])
  const updated = async () => (await rows<{ y: number }>('select extract(year from updated_at)::int y from public.customer_cases where id = $1', [caseId]))[0]!.y
  beforeEach(() => seed(`delete from public.customer_case_events; delete from public.customer_cases;
    insert into public.customer_cases(id, company_id, customer_id, title, status, source, metadata, updated_at)
    values ('${caseId}', '${company}', '${customer}', 'Fråga', 'open', 'tenant_support_customer_portal', '{"support_case":true}', '2020-01-01')`))
  it('flyttar upp ärendet när kunden skriver', async () => {
    await send('k1')
    expect(await updated()).toBeGreaterThan(2020)
  })
  it('en intern anteckning flyttar inte ärendet', async () => {
    await db.exec(`insert into public.customer_case_events(company_id, customer_case_id, customer_id, event_type, message, payload)
      values ('${company}', '${caseId}', '${customer}', 'support_internal_note', 'Internt', '{"visibility":"internal"}')`)
    expect(await updated()).toBe(2020)
  })
  it('samma nyckel ger samma meddelande, en ny nyckel ger ett nytt', async () => {
    const first = await send('k2')
    expect((await send('k2')).id).toBe(first.id)
    expect((await send('k3')).id).not.toBe(first.id)
    expect((await rows('select id from public.customer_case_events')).length).toBe(2)
    await expect(send('k2', 'Annat')).rejects.toThrow(/support_message_idempotency_conflict/)
  })
  it('samma nyckel från två kunder ger två meddelanden', async () => {
    await seed(`insert into public.customers(id, company_id, status) values ('${id(53)}', '${company}', 'active') on conflict do nothing;
      insert into public.customer_cases(id, company_id, customer_id, title, status, source, metadata)
        values ('${id(54)}', '${company}', '${id(53)}', 'Fråga', 'open', 'tenant_support_customer_portal', '{"support_case":true}')`)
    const first = await send('delad')
    const second = await asService<{ id: string; customer_id: string }>('select public.gridex_add_customer_support_message_v2($1,$2,$3,$4,null,$5,$6) r', [company, id(53), id(54), client, 'Hej', 'delad'])
    expect(second.id).not.toBe(first.id)
    expect(second.customer_id).toBe(id(53))
    expect((await send('delad')).id).toBe(first.id)
  })
  it('ett omförsök får sitt meddelande även när ärendet har avslutats, men nya nekas', async () => {
    const first = await send('före')
    await seed(`update public.customer_cases set status = 'closed' where id = '${caseId}'`)
    expect((await send('före')).id).toBe(first.id)
    await expect(send('efter')).rejects.toThrow(/support_case_closed/)
  })
  it('motprov: en anslutning som inte hör till bolaget kan inte spara meddelanden', async () => {
    await seed(`insert into public.companies(id, name) values ('${id(50)}', 'Bolag B') on conflict do nothing;
      insert into public.integration_api_clients(id, company_id, name, key_prefix, secret_hash) values ('${id(51)}', '${id(50)}', 'B', 'prov-b', 'prov') on conflict do nothing`)
    for (const [index, other] of [id(51), id(52)].entries()) {
      await expect(asService('select public.gridex_add_customer_support_message_v2($1,$2,$3,$4,null,$5,$6) r', [company, customer, caseId, other, 'Hej', `b${index}`]))
        .rejects.toThrow(/customer_support_message_receipts_client_fkey/)
    }
    expect(await rows('select id from public.customer_case_events')).toEqual([])
  })
})

describe('PROD-96: aviseringen om stängd portal kom aldrig fram', () => {
  const failed = () => rows<{ communication_log_id: string; retry_due: boolean }>(
    'select communication_log_id, retry_due from public.gridex_failed_portal_access_closure_notices_v1($1)', [company])
  const mail = (n: number, logId: string, status: string, to = 'kund@example.test') => `insert into public.tenant_email_outbox(id, company_id, customer_id, email_type, to_email, subject, html_body, status, communication_log_id, failed_at, created_at)
    values ('${id(n)}', '${company}', '${customer}', 'portal.access_closure_notice', '${to}', 'x', 'x', '${status}', '${logId}', ${status === 'failed' ? "now() - interval '1 day'" : 'null'}, now() - interval '2 days')`
  beforeEach(() => seed(`delete from public.tenant_email_outbox; delete from public.communication_logs; delete from public.customer_portal_access_closure_notices;
    delete from public.customer_info_requests; delete from public.customer_cases;
    update public.customers set status = 'terminated', ended_at = '2026-01-01', email = 'kund@example.test' where id = '${customer}';
    insert into public.customer_portal_access_closure_notices(company_id, customer_id, grace_anchor_at, communication_log_id, recorded_by)
      values ('${company}', '${customer}', '2026-01-01', '${log}', '${actor}')`))
  it('syns, väntar före nytt försök och får nytt mejl direkt när adressen ändrats', async () => {
    await seed(mail(40, log, 'failed'))
    expect(await failed()).toEqual([{ communication_log_id: log, retry_due: false }])
    await seed(`update public.customers set email = 'ny@example.test' where id = '${customer}'`)
    expect(await failed()).toEqual([{ communication_log_id: log, retry_due: true }])
    await seed(mail(41, id(42), 'queued', 'ny@example.test'))
    const replace = () => asService<Record<string, unknown>>('select public.gridex_replace_failed_portal_access_closure_notice_v1($1,$2,$3,$4,$5) r', [company, actor, customer, log, id(42)])
    expect(await replace()).toMatchObject({ duplicate: false })
    expect(await replace()).toMatchObject({ duplicate: true })
    expect(await failed()).toEqual([])
    expect(await rows(`select stage from public.gridex_portal_access_closure_status_v1('${company}')`)).toEqual([{ stage: 'notice_pending_delivery' }])
  })
  it('ett mejl som studsat stänger inte portalen, men ett som kom fram gör det', async () => {
    const stage = async () => (await rows<{ stage: string }>(`select stage from public.gridex_portal_access_closure_status_v1('${company}')`))[0]?.stage
    await seed(`${mail(45, log, 'sent')}; update public.tenant_email_outbox set sent_at = now() - interval '20 days';
      insert into public.communication_logs(id, company_id, customer_id, recipient_email, status, sent_at)
        values ('${log}', '${company}', '${customer}', 'kund@example.test', 'sent', now() - interval '20 days')`)
    expect(await stage()).toBe('closable')
    expect(await failed()).toEqual([])
    await seed(`update public.communication_logs set status = 'bounced', bounced_at = now() - interval '1 day' where id = '${log}'`)
    expect(await stage()).toBe('notice_pending_delivery')
    expect(await failed()).toEqual([{ communication_log_id: log, retry_due: false }])
    await asService('select public.gridex_close_ceased_portal_access_v1($1,$2,false) r', [company, actor])
    expect(await rows('select is_active from public.customer_portal_accounts')).toEqual([{ is_active: true }])
  })
  it('ett köat nytt mejl från en avbruten körning kan kopplas och räknas inte som ett försök', async () => {
    const state = () => rows('select retry_due, attempts, pending_communication_log_id pending from public.gridex_failed_portal_access_closure_notices_v1($1)', [company])
    await seed(`${mail(46, log, 'failed')}; ${mail(47, id(61), 'failed')}`)
    expect(await state()).toEqual([{ retry_due: false, attempts: 2, pending: null }])
    await seed(`insert into public.communication_logs(id, company_id, customer_id, recipient_email, status, metadata)
        values ('${id(60)}', '${company}', '${customer}', 'kund@example.test', 'queued', '{"replaces_communication_log_id":"${log}"}');
      ${mail(48, id(60), 'queued')}`)
    expect(await state()).toEqual([{ retry_due: false, attempts: 2, pending: id(60) }])
    expect(await asService('select public.gridex_replace_failed_portal_access_closure_notice_v1($1,$2,$3,$4,$5) r', [company, actor, customer, log, id(60)])).toMatchObject({ duplicate: false })
    expect(await state()).toEqual([])
  })
  it('ett mejl som väntar i kön räknas inte som misslyckat och kan inte bytas ut', async () => {
    await seed(mail(43, log, 'queued'))
    expect(await failed()).toEqual([])
    await expect(asService('select public.gridex_replace_failed_portal_access_closure_notice_v1($1,$2,$3,$4,$5) r', [company, actor, customer, log, id(44)]))
      .rejects.toThrow(/portal_retention_notice_not_failed/)
  })
})
