// API-70: the reservation command over actual DDL in PGlite. Concurrency under
// the guard lock was proven natively (two sessions, one last slot: one
// reservation, one support_attachment_quota_exceeded).
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const quotaMigration = readFileSync('supabase/migrations/20261020160633_customer_support_quota_atomic.sql', 'utf8')
const forward = readFileSync('supabase/migrations/20261201160100_customer_support_attachment_quota_reservation.sql', 'utf8')
const signature = 'public.gridex_reserve_customer_support_attachment_v1(uuid,uuid,uuid,uuid,text,text,text,integer,text,text)'
const company = '00000000-0000-4000-8000-00000000000a'
const customer = '00000000-0000-4000-8000-0000000000c1'
const otherCustomer = '00000000-0000-4000-8000-0000000000c2'
const supportCase = '00000000-0000-4000-8000-0000000000d1'
const plainCase = '00000000-0000-4000-8000-0000000000d2'
let db: PGlite

function table(name: string) {
  const start = schema.indexOf('CREATE TABLE ' + name + ' (')
  return schema.slice(start, schema.indexOf('\n);', start) + 3)
}
const reserve = (caseId: string, ref: string, customerId = customer) => db.query<{ row: Record<string, unknown> }>(
  `select ${signature.slice(0, signature.indexOf('('))}($1,$2,$3,null,$4,'a.pdf','application/pdf',10,repeat('b',64),$5) as row`,
  [company, customerId, caseId, 'support_attachment_' + ref, 'p/' + ref])

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table public.customers(id uuid primary key, company_id uuid not null, merged_into_customer_id uuid, unique(id, company_id));
    create table public.customer_cases(id uuid primary key, company_id uuid not null, customer_id uuid not null, metadata jsonb not null default '{}');`)
  await db.exec(table('public.customer_case_attachments'))
  await db.exec(quotaMigration.slice(quotaMigration.indexOf('create schema if not exists gridex_private;'), quotaMigration.indexOf('create function public.gridex_create_customer_support_case_v1')))
  await db.exec(forward)
}, 30_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`truncate public.customer_case_attachments, public.customer_cases, public.customers, gridex_private.customer_support_quota_guards;
    insert into public.customers values ('${customer}','${company}',null),('${otherCustomer}','${company}',null);
    insert into public.customer_cases values ('${supportCase}','${company}','${customer}','{"support_case":true}'),('${plainCase}','${company}','${customer}','{}');
    insert into public.customer_case_attachments(company_id,customer_id,customer_case_id,public_reference,file_name,detected_mime_type,byte_size,sha256,storage_path,visibility,uploaded_by_kind,scan_status)
    select '${company}','${customer}','${supportCase}','support_attachment_seed'||lpad(g::text,12,'0'),'f.pdf','application/pdf',1,repeat('a',64),'seed/'||g,
      case when g<=19 then 'customer' else 'internal' end, case when g<=19 then 'customer' else 'staff' end,'released' from generate_series(1,24) g;`)
})

describe('customer attachment quota reservation (API-70)', () => {
  it('reserves the last slot as a quarantined customer row and refuses the next', async () => {
    const { rows: [first] } = await reserve(supportCase, 'lastslot000000001')
    expect(first.row).toMatchObject({ scan_status: 'quarantined', uploaded_by_kind: 'customer', visibility: 'customer' })
    await expect(reserve(supportCase, 'overquota00000001')).rejects.toMatchObject({ message: 'support_attachment_quota_exceeded' })
    const { rows } = await db.query<{ n: number }>("select count(*)::int as n from public.customer_case_attachments where uploaded_by_kind='customer'")
    expect(rows[0].n).toBe(20)
  })
  it('only accepts the customer own support case', async () => {
    await expect(reserve(plainCase, 'plaincase00000001')).rejects.toMatchObject({ message: 'support_case_not_found' })
    await expect(reserve(supportCase, 'crosscust00000001', otherCustomer)).rejects.toMatchObject({ message: 'support_case_not_found' })
  })
  it('is a fixed-search-path definer executable only by service_role', async () => {
    const { rows: [proc] } = await db.query<{ prosecdef: boolean; proconfig: string[] }>(`select prosecdef, proconfig from pg_proc where oid='${signature}'::regprocedure`)
    expect(proc.prosecdef).toBe(true)
    expect(proc.proconfig).toContain('search_path=pg_catalog')
    const { rows: [grants] } = await db.query<Record<string, boolean>>(`select has_function_privilege('anon','${signature}','EXECUTE') as anon,
      has_function_privilege('authenticated','${signature}','EXECUTE') as auth, has_function_privilege('service_role','${signature}','EXECUTE') as service`)
    expect(grants).toEqual({ anon: false, auth: false, service: true })
  })
})
