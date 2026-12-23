// gridex_company_operations_facts_v1 against the complete exported schema.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [A, B, ARCHIVED, OWNER, FORMER] = [1, 2, 3, 4, 5].map(id)
let db: PGlite

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec('set check_function_bodies = on')
  const has = async (table: string) => (await db.query<{ r: string | null }>('select to_regclass($1)::text r', [`public.${table}`])).rows[0].r !== null
  // Tables newer than the export: only the columns the function reads.
  if (!await has('contract_document_templates')) await db.exec(`
    create table public.contract_document_templates(id uuid primary key, company_id uuid, product_key text, customer_kind text);
    create table public.contract_document_template_versions(id uuid primary key, template_id uuid, company_id uuid, status text);`)
  if (!await has('company_payment_method_settings')) await db.exec('create table public.company_payment_method_settings(company_id uuid primary key, methods text[])')
  await db.exec(readFileSync('supabase/migrations/20261231943500_company_operations_facts.sql', 'utf8'))
  await db.exec(`
    set session_replication_role = replica;
    insert into public.companies(id, name, status, phone, website) values
      ('${A}','Bolag A','active','010','https://a.test'),('${B}','Bolag B','onboarding',' ',null),('${ARCHIVED}','Borta','archived',null,null);
    insert into public.company_memberships(company_id, user_id, role, membership_role, status, is_active, removed_at) values
      ('${A}','${OWNER}','owner','owner','active',true,null),('${B}','${FORMER}','owner','owner','active',true,now());
    insert into public.company_payment_method_settings(company_id, methods) values ('${A}', array['bankgiro','autogiro']);
    insert into public.contract_document_templates(id, company_id, product_key, customer_kind) values ('${id(20)}','${A}','fastpris','private');
    insert into public.contract_document_template_versions(id, template_id, company_id, status) values
      ('${id(21)}','${id(20)}','${A}','published'),('${id(22)}','${id(20)}','${A}','draft');
    insert into public.contract_offers(id, company_id, offer_version, name, slug, contract_type, customer_type, lifecycle_status, vat_rate, version_snapshot, commercial_snapshot, valid_to) values
      ('${id(30)}','${A}','v1','Mix','mix','mixed','private','published',0.25,'{}','{"spot_weight_percent":40,"hemligt":1}',null),
      ('${id(31)}','${A}','v1','Slut','slut','fixed','private','published',0.25,'{}','{}','2020-01-01'),
      ('${id(32)}','${A}','v1','Utkast','utkast','fixed','private','draft',0.25,'{}','{}',null);
    set session_replication_role = origin;`)
}, 300_000)
afterAll(async () => { await db?.close() })

describe('gridex_company_operations_facts_v1', () => {
  it('ger bara aktiva bolag och bolag under uppstart, varje bolag med sina egna uppgifter', async () => {
    const { rows } = await db.query<Record<string, unknown>>('select * from public.gridex_company_operations_facts_v1()')
    expect(rows).toEqual([
      expect.objectContaining({ company_id: A, has_owner: true, phone: '010', payment_method_count: 2,
        templates: [{ product_key: 'fastpris', customer_kind: 'private', version_id: id(21) }],
        offers: [{ id: id(30), name: 'Mix', contract_type: 'mixed', customer_type: 'private', snapshot: { spot_weight_percent: 40 } }] }),
      expect.objectContaining({ company_id: B, has_owner: false, phone: null, website: null, email_settings: null, payment_method_count: 0, templates: [], offers: [] }),
    ])
  })
  it('kan bara anropas av service_role', async () => {
    const { rows } = await db.query<{ role: string; ok: boolean }>(`select role, has_function_privilege(role, 'public.gridex_company_operations_facts_v1()', 'execute') ok
      from unnest(array['anon','authenticated','service_role']) role`)
    expect(Object.fromEntries(rows.map((row) => [row.role, row.ok]))).toEqual({ anon: false, authenticated: false, service_role: true })
  })
})
