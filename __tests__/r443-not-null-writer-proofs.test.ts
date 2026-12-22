// r443: NOT NULL-konvergens
// Bevis per kolumn för de 17 kolumner som först uteslöts: körs skrivvägen mot prodens
// kolumndefinition (NOT NULL och prodens default, läst read-only ur prodkatalogen 2026-12-21)
// i PGlite, stoppas den då? (20261223900100 byter NOT NULL mot en CHECK för de fem kolumner där
// NULL är sant i ett tillstånd; prod-not-null-truthful-state-checks.test.ts.) Kolumnlistor, UPDATE-satser, triggerfunktioner och
// funktionsutdrag läses ur supabase/schema.sql när testet körs, och app-skrivaren anropas med
// en falsk tjänsteklient. En utelämnad kolumn med prod-default stoppas inte. Tre
// pgTAP-fixturer bevisas mot samma definitioner.
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const pg = vi.hoisted(() => ({ db: null as import('@electric-sql/pglite').PGlite | null, errors: [] as string[] }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => ({
      // PostgREST-semantik: bara de skickade nycklarna, explicit null blir NULL.
      insert: async (rows: Array<Record<string, unknown>>) => {
        const keys = Object.keys(rows[0]).map((k) => `"${k}"`).join(', ')
        try {
          await pg.db!.query(`insert into public.${table} (${keys}) select ${keys} from json_populate_recordset(null::public.${table}, $1)`,
            [JSON.stringify(rows)])
          return { error: null }
        } catch (error) {
          pg.errors.push((error as Error).message)
          return { error: { message: (error as Error).message, code: '23502' } }
        }
      },
    }),
  },
}))

import { createRouteAdminTasks } from '@/lib/routes/routeDecisionEngine'

const T = 30_000
const schema = fs.readFileSync('supabase/schema.sql', 'utf8')
const COMPANY = 'a4430000-0000-4000-8000-000000000001'
const CUSTOMER = 'a4430000-0000-4000-8000-000000000020'

function functionSql(name: string) {
  const start = schema.indexOf(`CREATE FUNCTION ${name}(`)
  if (start < 0) throw new Error(`function_missing_${name}`)
  const tag = /AS (\$[A-Za-z_]*\$)/.exec(schema.slice(start))!
  const bodyStart = start + tag.index + tag[0].length
  const end = schema.indexOf(tag[1], bodyStart)
  return { ddl: `${schema.slice(start, end + tag[1].length)};`, body: schema.slice(bodyStart, end) }
}

function insertColumns(fn: string, table: string) {
  const lists = [...functionSql(fn).body.matchAll(new RegExp(`insert\\s+into\\s+public\\.${table}\\s*\\(([^)]*)\\)`, 'gi'))]
    .map((m) => m[1].split(',').map((c) => c.trim().toLowerCase()))
  if (lists.length === 0) throw new Error(`insert_missing_${fn}_${table}`)
  return lists
}

let db: PGlite
let n = 0
// En tabell med prodens definition av kolumnen; övriga kolumner i skrivvägens lista som text.
async function prodTable(table: string, columns: string[], prodColumn: string) {
  const ns = `p${++n}`
  const rest = columns.filter((c) => !prodColumn.startsWith(`${c} `)).map((c) => `"${c}" text`)
  await db.exec(`create schema ${ns}; create table ${ns}.${table} (${[...rest, prodColumn].join(', ')})`)
  return `${ns}.${table}`
}
async function insertListed(target: string, columns: string[]) {
  return db.query(`insert into ${target} (${columns.map((c) => `"${c}"`).join(', ')})
    values (${columns.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, columns.map((c) => `synthetic-${c}`))
}

beforeAll(async () => { db = new PGlite(); pg.db = db }, T)
afterAll(async () => { await db.close() })

describe('r443 utelämnad kolumn med prod-default stoppas inte i prod', () => {
  const cases = [
    { table: 'company_memberships', column: 'invited_at', def: 'invited_at timestamptz not null default now()',
      writers: ['public.canonical_change_tenant_user_access_v1_unchecked', 'public.gridex_grant_customer_data_purge_system_actor_v1',
        'public.gridex_grant_ediel_crl_source_system_actor_v1'] },
    ...([['billing_level', "'customer'"], ['contract_version', "'v1'"], ['start_status', "'start_date_missing'"]] as const).map(([column, d]) => ({
      table: 'customer_contracts', column, def: `${column} text not null default ${d}`,
      writers: ['public.gridex_create_internal_customer_contract_v1', 'public.gridex_create_partner_contract_v1',
        'public.gridex_create_website_customer_contract'] })),
    { table: 'customers', column: 'duplicate_review_status', def: "duplicate_review_status text not null default 'clear'",
      writers: ['public.gridex_create_partner_contract_v1'] },
    { table: 'customers', column: 'intake_status', def: "intake_status text not null default 'draft'",
      writers: ['public.gridex_create_partner_contract_v1'] },
  ]
  for (const c of cases) {
    it(`${c.table}.${c.column}: ${c.writers.length} skrivväg(ar) utelämnar kolumnen och får prodens default`, async () => {
      for (const writer of c.writers) {
        for (const columns of insertColumns(writer, c.table)) {
          expect(columns).not.toContain(c.column)
          const prod = await prodTable(c.table, columns, c.def)
          const [row] = (await insertListed(prod, columns)).rows as Array<Record<string, unknown>>
          expect(row[c.column]).not.toBeNull()
          // Main före r443 (ingen default, nullable) lämnade NULL: så uppstod stagings rader.
          const before = await prodTable(c.table, columns, `${c.column} ${c.def.split(' ')[1]}`)
          expect(((await insertListed(before, columns)).rows[0] as Record<string, unknown>)[c.column]).toBeNull()
        }
      }
    }, T)
  }
})

describe('r443 skrivvägar som stoppas i prod i dag', () => {
  it('customer_invoices.partner_invoice_reference: samlings- och prisseriefakturans utkast', async () => {
    for (const writer of ['public.gridex_prepare_consolidated_invoice_v1', 'gridex_billing_source.prepare_test_price_series_invoice_v1']) {
      const [columns] = insertColumns(writer, 'customer_invoices')
      expect(columns).not.toContain('partner_invoice_reference')
      const prod = await prodTable('customer_invoices', columns, 'partner_invoice_reference text not null')
      await expect(insertListed(prod, columns)).rejects.toThrow(/null value in column "partner_invoice_reference"/)
    }
  }, T)

  it('customer_addresses.street_1: gridex_anonymize_customer_v1 stoppas för varje kund med adress', async () => {
    const statement = /update public\.customer_addresses[\s\S]*?;/.exec(functionSql('public.gridex_anonymize_customer_v1').body)![0]
    expect(statement).toMatch(/street_1 = null, street_2 = null, postal_code = null, city = null/)
    await db.exec(`create schema anon; create table anon.customer_addresses (id serial primary key, company_id uuid, customer_id uuid,
      street_1 text not null, street_2 text, postal_code text, city text, is_active boolean not null default true,
      metadata jsonb not null default '{}', updated_at timestamptz not null default now());
      insert into anon.customer_addresses (company_id, customer_id, street_1, postal_code, city)
        values ('${COMPANY}', '${CUSTOMER}', 'Syntetgatan 1', '11111', 'Teststad');`)
    const run = statement.replace('public.customer_addresses', 'anon.customer_addresses')
      .replace('p_customer_id', `'${CUSTOMER}'::uuid`).replace('p_company_id', `'${COMPANY}'::uuid`)
    await expect(db.exec(run)).rejects.toThrow(/null value in column "street_1"/)
    // Utan adress (ingen rad) går anonymiseringen igenom.
    await db.exec(`delete from anon.customer_addresses`)
    await db.exec(run)
  }, T)

  it('metering_values.customer_id: periodattribueringens karantän i läget aktiv', async () => {
    await db.exec(`create table public.metering_period_attribution_settings (company_id uuid primary key, mode text);
      create table public.metering_values (id serial primary key, company_id uuid, metering_point_id uuid, customer_id uuid not null,
        permission_id uuid, supply_period_id uuid, period_start timestamptz, period_end timestamptz, status text,
        billing_status text not null default 'pending_match', billing_gate_status text not null default 'pending_match',
        billing_gate_reasons jsonb not null default '[]');
      create function public.gridex_metering_supply_period_match_v1(p_company_id uuid, p_metering_point_id uuid, p_start timestamptz, p_end timestamptz)
        returns jsonb language sql as $$ select '{"status":"missing"}'::jsonb $$;`)
    await db.exec(functionSql('public.gridex_metering_period_attribution_mode_v1').ddl)
    await db.exec(functionSql('public.gridex_metering_value_period_attribution_v1').ddl)
    await db.exec(`create trigger metering_values_period_attribution_tg before insert on public.metering_values
      for each row execute function public.gridex_metering_value_period_attribution_v1()`)
    const insert = `insert into public.metering_values (company_id, metering_point_id, customer_id, period_start, period_end, status)
      values ('${COMPANY}', gen_random_uuid(), '${CUSTOMER}', '2026-11-01T00:00:00Z', '2026-11-01T01:00:00Z', 'received')`
    await db.exec(insert) // läget logg (standard): raden lagras med kunden
    await db.exec(`insert into public.metering_period_attribution_settings values ('${COMPANY}', 'aktiv')`)
    await expect(db.exec(insert)).rejects.toThrow(/null value in column "customer_id"/)
  }, T)

  it('ediel_business_expectations.due_at: Z18 och Z08 (untimed_business_response) i mutate_v1', async () => {
    const body = functionSql('gridex_business_expectations.mutate_v1').body
    const start = body.indexOf(' due:=NULL;')
    const end = body.indexOf('RETURNING id INTO expected_id;', start) + 'RETURNING id INTO expected_id;'.length
    expect(start).toBeGreaterThan(0)
    const slice = body.slice(start, end)
    await db.exec(`create table public.ediel_messages (id uuid primary key, source_operation_id text, operation_id uuid);
      create schema gridex_ediel_transport; create table gridex_ediel_transport.attempts (id uuid, observed_at timestamptz);
      create table public.ediel_business_expectations (id uuid primary key default gen_random_uuid(), company_id uuid not null,
        environment text not null, source_message_id uuid not null, source_operation_id text not null, expected_family text not null,
        expected_code text not null, expected_subtype text, due_at timestamptz not null, status text not null default 'pending',
        metadata jsonb not null default '{}')`)
    const run = (code: string, plan: object) => db.exec(`DO $r443$
      DECLARE c uuid := '${COMPANY}'; env text := 'test'; mid uuid := gen_random_uuid(); m public.ediel_messages%rowtype;
        a gridex_ediel_transport.attempts%rowtype; plan jsonb := '${JSON.stringify(plan)}'; code text := '${code}';
        due timestamptz; offset_value integer; expected_id uuid; sealed_attempt uuid;
      BEGIN
        m.id := mid; m.source_operation_id := 'op-' || code; a.id := gen_random_uuid(); a.observed_at := '2026-12-01T09:00:00Z';
        ${slice}
      END $r443$`)
    const untimed = { offset: null, unit: null, timerKind: 'untimed_business_response', policy: {} }
    await expect(run('Z18', { ...untimed, expectedCode: 'Z15' })).rejects.toThrow(/null value in column "due_at"/)
    await expect(run('Z08', { ...untimed, expectedCode: 'Z05' })).rejects.toThrow(/null value in column "due_at"/)
    // Z01/Z13 har en frist och lagras.
    await run('Z01', { offset: 10, unit: 'minutes', timerKind: 'internal_sender_watch', deadlineSource: {}, expectedCode: 'Z02', policy: {} })
    expect((await db.query(`select expected_code, due_at from public.ediel_business_expectations`)).rows)
      .toEqual([{ expected_code: 'Z02', due_at: new Date('2026-12-01T09:10:00Z') }])
  }, T)

  it('customer_operation_tasks.customer_id: routeuppgifter utan kund förloras tyst', async () => {
    await db.exec(`create table public.customer_operation_tasks (id uuid primary key default gen_random_uuid(), company_id uuid,
      customer_id uuid not null, site_id uuid, metering_point_id uuid, task_type text not null, status text not null default 'open',
      priority text not null default 'normal', title text not null, description text, metadata jsonb not null default '{}',
      created_by uuid, updated_by uuid)`)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const decision = { routeScope: 'none', messageFamily: 'PRODAT', messageCode: 'Z03', decisionStatus: 'blocked', warnings: [],
      requiredAdminActions: [], decisionTrace: [],
      blockingReasons: [
        { code: 'missing_customer_id', message: 'customer_id saknas för processen.', source: 'preflight', severity: 'blocking' },
        { code: 'missing_route_profile', message: 'Routeprofil saknas.', source: 'route', severity: 'blocking' },
      ] }
    await expect(createRouteAdminTasks({ companyId: COMPANY, businessProcess: 'supplier_switch' } as never, decision as never)).resolves.toBeUndefined()
    expect(pg.errors.at(-1)).toMatch(/null value in column "customer_id"/)
    expect(warn).toHaveBeenCalledWith('[routeDecisionEngine] Kunde inte skapa admin tasks', expect.anything())
    expect((await db.query(`select count(*)::int n from public.customer_operation_tasks`)).rows).toEqual([{ n: 0 }])
    // Med kund lagras båda uppgifterna.
    await createRouteAdminTasks({ companyId: COMPANY, customerId: CUSTOMER, businessProcess: 'supplier_switch' } as never, decision as never)
    expect((await db.query(`select count(*)::int n from public.customer_operation_tasks`)).rows).toEqual([{ n: 2 }])
    warn.mockRestore()
  }, T)

  it('supplier_switch_requests.incoming_supplier_name: explicit null stoppas trots prodens default', async () => {
    await db.exec(`create schema sw; create table sw.supplier_switch_requests (id serial primary key, company_id uuid,
      incoming_supplier_name text not null default 'Gridex')`)
    // Admin-åtgärden skickade nyckeln även när riktningen manual saknade ny leverantör (kräver den nu,
    // r443-switch-incoming-supplier-required.test.ts).
    const explicitNull = () => db.query(`insert into sw.supplier_switch_requests (company_id, incoming_supplier_name)
      select company_id, incoming_supplier_name from json_populate_record(null::sw.supplier_switch_requests, $1)`,
      [JSON.stringify({ company_id: COMPANY, incoming_supplier_name: null })])
    await expect(explicitNull()).rejects.toThrow(/null value in column "incoming_supplier_name"/)
    // Att utelämna nyckeln ger prodens literal 'Gridex', som är fel bolag för varje annan tenant (F-9).
    const omitted = () => db.query(`insert into sw.supplier_switch_requests (company_id) values ('${COMPANY}') returning incoming_supplier_name`)
    expect((await omitted()).rows).toEqual([{ incoming_supplier_name: 'Gridex' }])
    // Efter 20261223900000 (defaulten borttagen, NOT NULL kvar) stoppas båda.
    await db.exec(`alter table sw.supplier_switch_requests alter column incoming_supplier_name drop default`)
    await expect(explicitNull()).rejects.toThrow(/null value in column "incoming_supplier_name"/)
    await expect(omitted()).rejects.toThrow(/null value in column "incoming_supplier_name"/)
  }, T)
})

describe('r443 pgTAP-fixturer mot prodens definitioner', () => {
  const fixture = (path: string) => fs.readFileSync(path, 'utf8')

  it('20261202110010: båda avtalen bär customer_id', async () => {
    const sql = /insert into public\.customer_contracts[\s\S]*?;/.exec(
      fixture('supabase/tests/20261202110010_invoice_approval_reviewed_selection_snapshot_test.sql'))![0]
    await db.exec(`create schema fx1; create table fx1.customer_contracts (id uuid primary key, company_id uuid not null,
      customer_id uuid not null, contract_name text, starts_at date, binding_months integer)`)
    const target = sql.replace('public.customer_contracts', 'fx1.customer_contracts')
    await expect(db.exec(target.replace('company_id,customer_id,', 'company_id,')
      .replace(/'a2000000-0000-4000-8000-00000000002[01]',/g, ''))).rejects.toThrow(/null value in column "customer_id"/)
    await db.exec(target)
    expect((await db.query(`select count(*)::int n from fx1.customer_contracts where customer_id is not null`)).rows).toEqual([{ n: 2 }])
  }, T)

  it('20261201220100: båda bytesinsättningarna bär metering_point_id och ny leverantör', async () => {
    const sqls = [...fixture('supabase/tests/20261201220100_supplier_switch_activation_sweep_holds_test.sql')
      .matchAll(/insert into public\.supplier_switch_requests[\s\S]*?;/g)].map((m) => m[0])
    expect(sqls).toHaveLength(2)
    await db.exec(`create schema fx2; create table fx2.supplier_switch_requests (id uuid primary key, company_id uuid, customer_id uuid,
      site_id uuid, metering_point_id uuid not null, status text, inbound_z04_message_id uuid, confirmed_start_date date,
      created_at timestamptz, incoming_supplier_name text not null)`)
    for (const sql of sqls) {
      const target = sql.replace('public.supplier_switch_requests', 'fx2.supplier_switch_requests')
      await expect(db.exec(target.replace('site_id, metering_point_id,', 'site_id,').replace(
        /gen_random_uuid\(\), gen_random_uuid\(\), gen_random_uuid\(\), 'Syntetisk/, "gen_random_uuid(), gen_random_uuid(), 'Syntetisk")))
        .rejects.toThrow(/null value in column "metering_point_id"/)
      await expect(db.exec(target.replace('metering_point_id, incoming_supplier_name,', 'metering_point_id,').replace(
        /, 'Syntetisk leverantör [AB]'/, ''))).rejects.toThrow(/null value in column "incoming_supplier_name"/)
      await db.exec(target)
    }
    expect((await db.query(`select count(distinct incoming_supplier_name)::int n from fx2.supplier_switch_requests`)).rows).toEqual([{ n: 2 }])
    expect((await db.query(`select count(*)::int n from fx2.supplier_switch_requests`)).rows).toEqual([{ n: 51 }])
  }, T)

  it('20261202080010: ediel_messages bär message_code', async () => {
    const sql = /insert into public\.ediel_messages[\s\S]*?;/.exec(
      fixture('supabase/tests/20261202080010_ediel_smtp_transient_refusal_retry_test.sql'))![0]
    await db.exec(`create schema fx3; create table fx3.ediel_messages (id uuid primary key, company_id uuid, environment text,
      direction text, message_family text, message_code text not null);
      create temporary table ids(k text primary key, v uuid);
      insert into ids select k, gen_random_uuid() from unnest(array['company','m1','m2','m3','m4']) k;
      create function pg_temp.id(text) returns uuid language sql as $$ select v from ids where k=$1 $$;`)
    const target = sql.replace('public.ediel_messages', 'fx3.ediel_messages')
    await expect(db.exec(target.replace(', message_code)', ')').replace(", 'UTILTS_UNKNOWN'", '')))
      .rejects.toThrow(/null value in column "message_code"/)
    await db.exec(target)
    expect((await db.query(`select count(*)::int n from fx3.ediel_messages`)).rows).toEqual([{ n: 4 }])
  }, T)
})
