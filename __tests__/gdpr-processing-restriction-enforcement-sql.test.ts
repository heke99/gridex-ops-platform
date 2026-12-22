// finding: GDPR-RESTRICT-02 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// Begränsning (art. 18) stoppar annan behandling i databasens centrala
// köer: e-post till kund och nätägare, partnerexport, fakturaexport (post och
// fil), Ediel-utkö och kundautomationens jobb. Ett dokumenterat art. 18.2-
// undantag för behandlingen släpper igenom den; andra kunder och bolag påverkas inte.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, RESTRICTION_ENFORCEMENT, asServiceRole, createGdprDatabase,
} from './helpers/gdprErasureDatabase'

const id = (n: number) => `33000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2), handler = id(3)
const restrictedCustomer = id(10), freeCustomer = id(11), foreignCustomer = id(12)

let db: PGlite

async function run<T>(sql: string, params: unknown[] = []) {
  await db.exec('savepoint step')
  try {
    const result = await db.query<T>(sql, params)
    await db.exec('release savepoint step')
    return result
  } catch (error) {
    await db.exec('rollback to savepoint step; release savepoint step')
    throw error
  }
}

const refused = { code: '42501', message: 'customer_processing_restricted' }

async function restrict(customerId: string, operations: string[], companyId = company) {
  const { rows } = await run<{ r: { restrictionId: string } }>(
    'select public.gridex_apply_customer_processing_restriction_v1($1, $2, $3, $4) as r', [companyId, customerId, handler, {
      gridexRole: 'controller', requestChannel: 'customer', reasonCode: 'objection_pending',
      reason: 'Invändning mot behandlingen prövas.', categories: ['contact_channels'], operations,
      reassessmentResponsible: handler, reassessmentDue: new Date(Date.now() + 86_400_000 * 14).toISOString().slice(0, 10),
    }])
  return rows[0].r.restrictionId
}

const insertEmail = (customerId: string, companyId = company) => run(`insert into public.tenant_email_outbox(company_id, customer_id, email_type,
  to_email, subject, html_body) values($1, $2, 'customer_notice', 'eva@example.test', 'Hej', '<p>Hej</p>')`, [companyId, customerId])

beforeAll(async () => {
  db = await createGdprDatabase({
    forwards: [...ERASURE_FORWARDS, PROCESSING_RESTRICTIONS, RESTRICTION_ENFORCEMENT],
    extraTables: ['customer_operation_tasks', 'tenant_email_outbox', 'manual_email_outbox', 'grid_owner_information_requests',
      'ediel_messages', 'ediel_outbox', 'partner_exports', 'invoice_export_items', 'customer_operation_jobs'],
  })
  await db.query(`insert into public.companies(id, name) values($1, 'A'), ($2, 'B')`, [company, otherCompany])
  await db.query(`insert into public.test_actor_grants values ($1, $2, 'customers.erasure.execute'), ($1, $3, 'customers.erasure.execute')`,
    [handler, company, otherCompany])
  await db.exec(asServiceRole)
}, 60_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec('begin')
  for (const [customerId, companyId, number] of [[restrictedCustomer, company, 'E-1'], [freeCustomer, company, 'E-2'], [foreignCustomer, otherCompany, 'E-3']]) {
    await db.query(`insert into public.customers(id, company_id, customer_number, name, full_name, customer_type, status)
      values($1, $2, $3, 'Eva Ek', 'Eva Ek', 'private', 'active')`, [customerId, companyId, number])
  }
})
afterEach(async () => { await db.exec('rollback') })

describe('GDPR-RESTRICT-02: kommunikation', () => {
  it('stoppar e-post till kunden men inte till andra kunder eller bolag', async () => {
    await restrict(restrictedCustomer, ['communications'])
    await expect(insertEmail(restrictedCustomer)).rejects.toMatchObject({ ...refused, detail: 'communications' })
    await expect(insertEmail(freeCustomer)).resolves.toBeTruthy()
    await expect(insertEmail(foreignCustomer, otherCompany)).resolves.toBeTruthy()
    await expect(run(`insert into public.tenant_email_outbox(company_id, email_type, to_email, subject, html_body)
      values($1, 'staff_invite', 'staff@example.test', 'Hej', '<p>Hej</p>')`, [company])).resolves.toBeTruthy()
  })

  it('ett art. 18.2-undantag för kommunikation släpper igenom e-posten', async () => {
    const restrictionId = await restrict(restrictedCustomer, ['communications', 'customer_export'])
    await run(`select public.gridex_record_customer_restriction_exception_v1($1, $2, $3, $4)`, [company, restrictionId, handler,
      { operation: 'communications', ground: 'legal_claims', documentation: 'Skriftligt svar i tvist krävs.', evidenceReference: 'T-1' }])
    await expect(insertEmail(restrictedCustomer)).resolves.toBeTruthy()
  })

  it('stoppar e-post till nätägaren om kunden i en informationsbegäran', async () => {
    await restrict(restrictedCustomer, ['communications'])
    const request = await db.query<{ id: string }>(`insert into public.grid_owner_information_requests(company_id, customer_id)
      values($1, $2) returning id`, [company, restrictedCustomer])
    await expect(run(`insert into public.manual_email_outbox(company_id, request_id, to_email, subject, idempotency_key)
      values($1, $2, 'natagare@example.test', 'Begäran', 'k-1')`, [company, request.rows[0].id])).rejects.toMatchObject(refused)
  })
})

describe('GDPR-RESTRICT-02: exporter och Ediel', () => {
  it('stoppar partnerexport', async () => {
    await restrict(restrictedCustomer, ['partner_export'])
    await expect(run(`insert into public.partner_exports(company_id, customer_id, target_system, adapter_key, payload_version) values($1, $2, 'partner', 'gridex_billing_partner_v1', 'partner_export_v4c')`,
      [company, restrictedCustomer])).rejects.toMatchObject({ ...refused, detail: 'partner_export' })
    await expect(run(`insert into public.partner_exports(company_id, customer_id, target_system, adapter_key, payload_version) values($1, $2, 'partner', 'gridex_billing_partner_v1', 'partner_export_v4c')`,
      [company, freeCustomer])).resolves.toBeTruthy()
  })

  it('stoppar fakturaexportposten och att den knyts till en exportfil', async () => {
    const item = await db.query<{ id: string }>(`insert into public.invoice_export_items(company_id, export_run_id, customer_id)
      values($1, gen_random_uuid(), $2) returning id`, [company, restrictedCustomer])
    await restrict(restrictedCustomer, ['invoice_export'])
    await expect(run(`insert into public.invoice_export_items(company_id, export_run_id, customer_id) values($1, gen_random_uuid(), $2)`,
      [company, restrictedCustomer])).rejects.toMatchObject({ ...refused, detail: 'invoice_export' })
    await expect(run(`update public.invoice_export_items set export_file_id = gen_random_uuid() where id = $1`, [item.rows[0].id]))
      .rejects.toMatchObject(refused)
    await expect(run(`update public.invoice_export_items set status = 'failed' where id = $1`, [item.rows[0].id])).resolves.toBeTruthy()
  })

  it('stoppar Ediel-utkö för meddelanden om kunden', async () => {
    await restrict(restrictedCustomer, ['ediel_outbound'])
    const message = await db.query<{ id: string }>(`insert into public.ediel_messages(company_id, customer_id, direction, message_family, message_code)
      values($1, $2, 'outbound', 'PRODAT', 'Z13') returning id`, [company, restrictedCustomer])
    await expect(run(`insert into public.ediel_outbox(company_id, ediel_message_id, lock_key) values($1, $2, 'lk-1')`,
      [company, message.rows[0].id])).rejects.toMatchObject({ ...refused, detail: 'ediel_outbound' })
    const free = await db.query<{ id: string }>(`insert into public.ediel_messages(company_id, customer_id, direction, message_family, message_code)
      values($1, $2, 'outbound', 'PRODAT', 'Z13') returning id`, [company, freeCustomer])
    await expect(run(`insert into public.ediel_outbox(company_id, ediel_message_id, lock_key) values($1, $2, 'lk-2')`,
      [company, free.rows[0].id])).resolves.toBeTruthy()
  })
})

describe('GDPR-RESTRICT-02: bakgrundsjobb', () => {
  it('stoppar nya kundautomationsjobb', async () => {
    await restrict(restrictedCustomer, ['background_jobs'])
    await expect(run(`insert into public.customer_operation_jobs(company_id, customer_id, job_type, idempotency_key)
      values($1, $2, 'grid_owner_lookup', 'j-1')`, [company, restrictedCustomer])).rejects.toMatchObject({ ...refused, detail: 'background_jobs' })
    await expect(run(`insert into public.customer_operation_jobs(company_id, customer_id, job_type, idempotency_key)
      values($1, $2, 'grid_owner_lookup', 'j-2')`, [company, freeCustomer])).resolves.toBeTruthy()
  })

  it('en begränsning av andra behandlingar stoppar inte jobben', async () => {
    await restrict(restrictedCustomer, ['communications'])
    await expect(run(`insert into public.customer_operation_jobs(company_id, customer_id, job_type, idempotency_key)
      values($1, $2, 'grid_owner_lookup', 'j-3')`, [company, restrictedCustomer])).resolves.toBeTruthy()
  })
})
