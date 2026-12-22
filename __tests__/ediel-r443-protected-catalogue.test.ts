// r443: R19, G2-SKYDDAD-ID
// Den andra säkerhetsgranskningen (794b499a4b): en egen session når en skyddad kund även genom meddelanden, avtal,
// byten, utskick och funktioner. Listan tas fram ur databasens katalog efter alla migreringar, så en ny läsbar
// tabell, vy eller funktion stoppas här tills den har radregeln eller ett granskat skäl i
// fixtures/protected-customer-catalogue.json. Svepningen skriver en märkt rad i varje tabell och läser allt som
// vanlig medarbetare. Samma svepning körs mot en riktig Postgres med psql (fixtures/protected-customer-sweep.sql).
import fs from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import reviewed from './fixtures/protected-customer-catalogue.json'

const names = (groups: { reason: string; names: string[] }[]) => groups.flatMap(group => group.names.map(name => name.includes('.') && !name.includes('(') || /^\w+\.\w+\(/.test(name) ? name : `public.${name}`)).sort()
const TABLES = names(reviewed.tables), FUNCTIONS = names(reviewed.functions)
let db: PGlite
const column = async (sql: string) => (await db.query<{ name: string }>(sql)).rows.map(row => row.name)
const READABLE = `pg_class c join pg_namespace n on n.oid = c.relnamespace where (n.nspname = 'public' or n.nspname like 'gridex%') and has_schema_privilege('authenticated', n.oid, 'usage')
  and has_any_column_privilege('authenticated', c.oid, 'select')`

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  const migrations = fs.readdirSync('supabase/migrations').filter(name => /^\d{14}_.*\.sql$/.test(name) && name >= '20261222').sort()
  for (const name of migrations) await db.exec(fs.readFileSync(`supabase/migrations/${name}`, 'utf8'))
  await db.exec(fs.readFileSync(`supabase/migrations/${migrations.find(name => name.startsWith('20261223570000'))}`, 'utf8'))
}, 600_000)
afterAll(async () => { await db.close() })

describe('varje läsbar tabell, vy och funktion är prövad (R19)', { timeout: 60_000 }, () => {
  it('en tabell har radregeln, saknar tillåtande läsregel eller har ett granskat skäl', async () => {
    const open = await column(`select n.nspname || '.' || c.relname as name from ${READABLE} and c.relkind in ('r', 'p', 'f', 'm')
      and (not c.relrowsecurity or exists (select from pg_policy p where p.polrelid = c.oid and p.polpermissive and p.polcmd in ('r', '*')
        and (p.polroles = '{0}' or (select oid from pg_roles where rolname = 'authenticated') = any (p.polroles))))
      and not exists (select from pg_policy p where p.polrelid = c.oid and p.polname = 'protected_customer_select_guard' and not p.polpermissive) order by 1`)
    expect(open.filter(name => !TABLES.includes(name)), 'Lägg till protected_customer_select_guard, ta bort läsrätten eller för in tabellen med skäl').toEqual([])
    expect(TABLES.filter(name => !open.includes(name)), 'Behövs inte längre i listan').toEqual([])
  })

  it('en vy läser med den inloggades rättigheter', async () => {
    expect(await column(`select n.nspname || '.' || c.relname as name from ${READABLE} and c.relkind = 'v' and coalesce(array_to_string(c.reloptions, ',') !~ 'security_invoker=(true|on)', true)`)).toEqual([])
  })

  it('en funktion med höjd behörighet prövar kunden, svarar utan uppgifter eller har ett granskat skäl', async () => {
    const open = await column(`select n.nspname || '.' || p.proname || '(' || replace(oidvectortypes(p.proargtypes), ', ', ',') || ')' as name
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.prokind = 'f' and p.prosecdef and p.prorettype <> 'trigger'::regtype
        and (n.nspname = 'public' or n.nspname like 'gridex%') and has_schema_privilege('authenticated', n.oid, 'usage') and has_function_privilege('authenticated', p.oid, 'execute')
        and p.prosrc !~ 'gridex_protected_customers\\.' and pg_get_function_result(p.oid) !~ '^(SETOF )?(boolean|void|uuid|integer|bigint|text\\[\\])$' order by 1`)
    expect(open.filter(name => !FUNCTIONS.includes(name)), 'Utelämna kunden med gridex_protected_customers.hidden_from_caller_v1(), neka med assert_caller_v1() eller för in funktionen med skäl').toEqual([])
    expect(FUNCTIONS.filter(name => !open.includes(name)), 'Behövs inte längre i listan').toEqual([])
  })

  it('varje undantag har ett skäl och står en gång', () => {
    for (const group of [...reviewed.tables, ...reviewed.functions]) expect(group.reason.length).toBeGreaterThan(20)
    expect([new Set(TABLES).size, new Set(FUNCTIONS).size]).toEqual([TABLES.length, FUNCTIONS.length])
  })
})

describe('svepning med en märkt skyddad kund (R19)', { timeout: 300_000 }, () => {
  type Result = { reader: string; kind: string; name: string; protected_hit: boolean; neighbour_hit: boolean; error: string | null }
  let results: Result[] = []
  const seen = (reader: string, kind: string, key: 'protected_hit' | 'neighbour_hit') => results.filter(row => row.reader === reader && row.kind === kind && row[key]).map(row => row.name).sort()

  beforeAll(async () => {
    await db.exec(fs.readFileSync('__tests__/fixtures/protected-customer-sweep.sql', 'utf8'))
    for (const [reader, role] of [['ordinary', 'authenticated'], ['handler', 'authenticated'], ['anon', 'anon']]) {
      await db.exec(reader === 'anon' ? `select set_config('request.jwt.claims', '{"role":"anon"}', false), set_config('request.jwt.claim.sub', '', false)` : `select sweep.sign_in('${reader}')`)
      await db.exec(`set role ${role}`)
      await db.exec(`select sweep.read_relations('${reader}'); select sweep.read_functions('${reader}')`)
      await db.exec('reset role')
    }
    results = (await db.query<Result>('select * from sweep.result')).rows
  }, 600_000)

  it('den skyddade kunden finns i varje tabell med radregeln', async () => {
    const errors = (await db.query<{ name: string; error: string }>(`select name, error from sweep.fill_error where who = 'skyddad' and name like 'public.%'`)).rows
    expect(errors.filter(row => !row.error.includes('duplicate key'))).toEqual([])
    const empty: string[] = []
    for (const name of await column(`select c.oid::regclass::text as name from pg_policy p join pg_class c on c.oid = p.polrelid where p.polname = 'protected_customer_select_guard'`)) {
      if ((await db.query(`select 1 from ${name} limit 1`)).rows.length === 0) empty.push(name)
    }
    expect(empty).toEqual([])
  })

  it('en vanlig medarbetare ser inte märkningen någonstans', () => {
    const allowed = (name: string) => TABLES.includes(name) || FUNCTIONS.includes(name)
    expect(seen('ordinary', 'table', 'protected_hit').filter(name => !allowed(name))).toEqual([])
    expect(seen('ordinary', 'function', 'protected_hit').filter(name => !allowed(name))).toEqual([])
    // Vyer över företagsuppgifter: marknadens aktörer, avtalsutbud och bolagets egna texter.
    expect(seen('ordinary', 'view', 'protected_hit').filter(name => !/actor|grid_owner|tenant_|spot_|contract_catalog/.test(name))).toEqual([])
    expect(results.filter(row => row.reader === 'anon' && row.protected_hit).map(row => row.name).filter(name => !allowed(name) && !/actor|grid_owner|tenant_|spot_|public_contract/.test(name))).toEqual([])
  })

  it('en vanlig kund syns som förut, och den behöriga handläggaren ser båda', () => {
    const daily = ['customers', 'customer_sites', 'metering_points', 'customer_contracts', 'customer_contract_documents', 'customer_invoices', 'customer_invoice_lines', 'ediel_messages', 'outbound_requests',
      'supplier_switch_requests', 'supplier_switch_events', 'grid_owner_information_requests', 'grid_owner_data_requests', 'manual_email_outbox', 'manual_inbound_messages', 'customer_operation_tasks', 'customer_events',
      'customer_cases', 'powers_of_attorney', 'billing_underlays', 'metering_values', 'energy_sharing_cases'].map(name => `public.${name}`)
    for (const name of daily) {
      expect([name, seen('ordinary', 'table', 'neighbour_hit').includes(name) || !results.some(row => row.name === name)]).toEqual([name, true])
      expect([name, seen('ordinary', 'table', 'protected_hit').includes(name)]).toEqual([name, false])
      expect([name, seen('handler', 'table', 'protected_hit').includes(name)]).toEqual([name, seen('ordinary', 'table', 'neighbour_hit').includes(name)])
    }
    const functions = ['gridex_customer_portfolio_expiring_poa(uuid,integer)', 'gridex_read_staff_e66_import_progress_v1(uuid,uuid)', 'ediel_read_contract_original_source_v1(uuid,uuid,uuid)',
      'ediel_read_signed_brp_declaration_v1(uuid,uuid,uuid,boolean)', 'ediel_read_supply_rescission_artifact_v1(uuid,uuid,uuid,boolean)', 'gridex_list_legacy_facility_domain_events_v1(uuid,uuid,integer)',
      'gridex_create_supplier_switch_v1(uuid,jsonb,jsonb)', 'gridex_get_customer_card(uuid)', 'gridex_customer_list_summary(uuid,integer)', 'gridex_get_work_queue(uuid,integer)']
    for (const name of functions) {
      const hit = (reader: string, key: 'protected_hit' | 'neighbour_hit') => results.some(row => row.reader === reader && row.kind === 'function' && row.name.endsWith(`.${name}`) && row[key])
      expect([name, hit('ordinary', 'neighbour_hit'), hit('ordinary', 'protected_hit'), hit('handler', 'protected_hit')]).toEqual([name, true, false, true])
    }
  })

  it('filen i lagringen öppnas inte med en känd sökväg, och en sammanslagen kundpost döljs också', async () => {
    // The helper accepts ordinary version 4 ids only, so the two customers get one each.
    const [company, person, neighbour] = ['7b000000-0000-4000-8000-000000000001', '7b000000-0000-4000-8000-000000000002', '7b000000-0000-4000-8000-000000000003']
    await db.exec(`set session_replication_role = replica;
      insert into public.companies(id, name, status, lifecycle_status, is_active) values ('${company}', 'Lagringsbolaget', 'active', 'active', true);
      insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at) select '${company}', sweep.id('x', u), 'admin', 'active', true, now() from unnest(array['ordinary', 'handler']) u;
      insert into public.user_roles(user_id, company_id, role, role_id) select sweep.id('x', u), '${company}', 'svep_' || u, sweep.id('role', u) from unnest(array['ordinary', 'handler']) u;
      insert into public.customers(id, company_id, customer_type, status) values ('${person}', '${company}', 'private', 'active'), ('${neighbour}', '${company}', 'private', 'active');
      insert into public.customers(id, company_id, customer_type, status, full_name, merged_into_customer_id) values ('7b000000-0000-4000-8000-000000000004', '${company}', 'private', 'archived', 'Äldre post om samma person', '${person}');
      insert into public.customer_protected_identities(company_id, customer_id, evidence_reference, evidence_date, registered_by) values ('${company}', '${person}', 'U-2', '2026-12-01', sweep.id('x', 'handler'));
      set session_replication_role = origin`)
    const opens = async (reader: string, customer: string) => {
      await db.exec(`select sweep.sign_in('${reader}'); set role authenticated`)
      try { return (await db.query<{ ok: boolean }>(`select gridex_private.customer_document_path_allows('companies/${company}/customers/${customer}/customer/power_of_attorney/fil.pdf', 'read') as ok`)).rows[0].ok }
      finally { await db.exec('reset role') }
    }
    expect([await opens('ordinary', person), await opens('ordinary', neighbour), await opens('handler', person)]).toEqual([false, true, true])
    const customers = async (reader: string) => {
      await db.exec(`select sweep.sign_in('${reader}'); set role authenticated`)
      try { return await column(`select id::text as name from public.customers where company_id = '${company}' order by 1`) } finally { await db.exec('reset role') }
    }
    expect(await customers('ordinary')).toEqual([neighbour])
    expect(await customers('handler')).toHaveLength(3)
  })
})
