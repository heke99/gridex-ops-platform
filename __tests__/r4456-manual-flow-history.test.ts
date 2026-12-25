// r4456: 18.5. Run the card's SQL command against isolated synthetic customer histories.
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { functionDdl } from './helpers/canonicalPgliteSchema'

const db = new PGlite()
const companies = [randomUUID(), randomUUID(), randomUUID()]
const actor = randomUUID()
const tables = [
  'customer_contracts', 'customer_invoices', 'supplier_switch_requests', 'ediel_messages',
  'partner_exports', 'customer_operation_events', 'customer_blockers', 'communication_logs',
  'grid_owner_information_requests', 'powers_of_attorney', 'customer_documents',
]

beforeAll(async () => {
  await db.exec(`
    set check_function_bodies = on;
    create schema auth;
    create function auth.role() returns text language sql as $$select 'service_role'::text$$;
    create table customers(id uuid primary key, company_id uuid, is_test_data boolean, source text);
    create table customer_sites(id uuid primary key, customer_id uuid);
    create table metering_points(id uuid primary key, customer_id uuid, site_id uuid);
    create table manual_email_outbox(company_id uuid, request_id uuid);
    create table manual_inbound_messages(company_id uuid, request_id uuid);
    create table power_of_attorney_events(company_id uuid, power_of_attorney_id uuid);
    ${tables.map(name => `create table ${name} (id uuid primary key, company_id uuid, customer_id uuid,
        customer_site_id uuid, site_id uuid, metering_point_id uuid);`).join('\n')}
    ${functionDdl('public.gridex_delete_test_customer_v1')}
  `)
}, 30000)

afterAll(() => db.close())

it.each(companies)('preserves linked history for company %s', async company => {
  for (const kind of ['request', 'poa', 'document']) {
    const customer = randomUUID()
    const site = randomUUID()
    const parent = randomUUID()
    await db.query('insert into customers values ($1,$2,true,null)', [customer, company])
    if (kind === 'request') {
      // Only the site links this request to the customer.
      await db.query('insert into customer_sites values ($1,$2)', [site, customer])
      await db.query('insert into grid_owner_information_requests(id, company_id, customer_site_id) values ($1,$2,$3)', [parent, company, site])
      for (const child of ['manual_email_outbox', 'manual_inbound_messages']) {
        await db.query(`insert into ${child} values ($1,$2)`, [company, parent])
      }
    } else if (kind === 'poa') {
      await db.query('insert into powers_of_attorney(id,company_id,customer_id) values ($1,$2,$3)', [parent, company, customer])
      await db.query('insert into power_of_attorney_events values ($1,$2)', [company, parent])
    } else {
      await db.query('insert into customer_documents(id,company_id,customer_id) values ($1,$2,$3)', [parent, company, customer])
    }
    const remove = (scope: string) => db.query('select gridex_delete_test_customer_v1($1,$2,$3)', [scope, customer, actor])
    await expect(remove(companies.find(id => id !== company)!)).rejects.toThrow('customer_not_found_for_tenant')
    await expect(remove(company)).rejects.toThrow('customer_delete_protected_history')
    expect((await db.query('select id from customers where id=$1', [customer])).rows).toEqual([{ id: customer }])
  }
  for (const child of ['manual_email_outbox', 'manual_inbound_messages', 'power_of_attorney_events']) {
    expect((await db.query(`select * from ${child} where company_id=$1`, [company])).rows).toHaveLength(1)
  }
})
