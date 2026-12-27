// r443: NOT NULL-konvergens
// Ägarbeslut 2026-12-21: main följer produktionens striktare NOT NULL på de individuellt
// verifierade kolumnerna. Framåtmigreringen körs i PGlite mot minimala tabeller med exakt de
// kolumner den listar (plus de kolumner backfillen läser); ett representativt urval verkliga
// kolumner får syntetiska rader. Del 1 och 2 (prods defaults och motiverade backfills) bevisas
// här; samma migrering mot hela schema.sql med verkliga triggrar finns i
// main-align-prod-not-null-canonical.test.ts. Prods default 'Gridex' på incoming_supplier_name tas
// bort, och gridex_create_supplier_switch_v1 kräver en ny leverantör (del 4).
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'

const migration = fs.readFileSync('supabase/migrations/20261223900000_main_align_prod_not_null.sql', 'utf8')
const schema = fs.readFileSync('supabase/schema.sql', 'utf8')
const COMPANY = 'a4430000-0000-4000-8000-000000000001'
const CUSTOMER = 'a4430000-0000-4000-8000-000000000020'

const listed = [...migration.matchAll(/ARRAY\['([a-z_0-9]+)', '([a-z_0-9]+)'\]/g)].map((m) => [m[1], m[2]] as const)
const tables = new Map<string, string[]>()
for (const [table, column] of listed) tables.set(table, [...(tables.get(table) ?? []), column])

// Representativt urval av verkliga kolumner (olika tabeller, typer och skrivvägar).
// Verkliga typer där migreringen jämför defaultuttryck eller backfillen läser andra kolumner.
const TYPES: Record<string, string> = {
  'company_memberships.invited_at': 'timestamptz', 'customers.possible_duplicate': 'boolean',
}
const AUX: Record<string, string[]> = {
  company_memberships: ['created_at timestamptz not null default now()'],
  customer_contracts: ['terms_version text', 'price_version text', 'campaign_version text', 'starts_at date',
    'expected_start_at date', 'confirmed_start_at date', 'actual_start_at date'],
  customers: ['intake_status text'],
}
// Prodkatalogens defaults (läst read-only 2026-12-21) för kolumnerna i del 1.
const PROD_DEFAULTS: Record<string, string> = {
  'company_memberships.invited_at': 'now()', 'customer_contracts.billing_level': "'customer'::text",
  'customer_contracts.contract_version': "'v1'::text", 'customer_contracts.start_status': "'start_date_missing'::text",
  'customers.duplicate_review_status': "'clear'::text", 'customers.intake_status': "'draft'::text",
}
// Prods vilseledande default som migreringen tar bort (F-9: samma bolag för varje tenant).
const PROD_DROPPED_DEFAULTS: Record<string, string> = { 'supplier_switch_requests.incoming_supplier_name': "'Gridex'::text" }

const SAMPLE: Record<string, Record<string, string>> = {
  billing_underlays: { customer_id: 'c1', readiness_status: 'not_checked' },
  company_invitations: { token: 't1', membership_role: 'member' },
  metering_values: { metering_point_id: 'mp1', read_at: '2026-12-01T00:00:00Z', value_status: 'current' },
  supplier_switch_requests: { customer_id: 'c1', site_id: 's1' },
  roles: { key: 'tenant_admin' },
}

// Kolumner som medvetet inte ingår: NULL-rader utan motiverad backfill, respektive de fem där
// NULL är sant i exakt ett tillstånd (20261223900100 ersätter NOT NULL med en CHECK).
const EXCLUDED = [
  ['customers', 'intake_status'], ['ediel_route_profiles', 'communication_route_id'],
  ['customer_invoices', 'partner_invoice_reference'], ['customer_addresses', 'street_1'],
  ['metering_values', 'customer_id'], ['customer_operation_tasks', 'customer_id'],
  ['ediel_business_expectations', 'due_at'],
] as const
// Tidigare uteslutna: prods default och backfill (del 1-2), rättade pgTAP-fixturer och
// ägarbeslutets strikta krav (mätpunkts-id i masterdata, ny leverantör i varje byte).
const ADDED = [
  ['company_memberships', 'invited_at'], ['customer_contracts', 'billing_level'],
  ['customer_contracts', 'contract_version'], ['customer_contracts', 'start_status'],
  ['customers', 'duplicate_review_status'], ['customer_contracts', 'customer_id'],
  ['supplier_switch_requests', 'metering_point_id'], ['ediel_messages', 'message_code'],
  ['metering_points', 'metering_point_id'], ['supplier_switch_requests', 'incoming_supplier_name'],
] as const
const T = 30_000

let db: PGlite | null = null
afterEach(async () => { await db?.close(); db = null })

async function harness(opts: { alreadyNotNull?: boolean } = {}) {
  db = new PGlite()
  for (const [table, columns] of tables) {
    const defs = columns.map((c) => {
      const key = `${table}.${c}`
      const prodExpr = PROD_DEFAULTS[key] ?? PROD_DROPPED_DEFAULTS[key]
      const prodDefault = opts.alreadyNotNull && prodExpr ? ` default ${prodExpr}` : ''
      return `"${c}" ${TYPES[key] ?? 'text'}${prodDefault}${opts.alreadyNotNull ? ' not null' : ''}`
    })
    const aux = (AUX[table] ?? []).map((d) => opts.alreadyNotNull && d === 'intake_status text' ? `${d} default 'draft'::text not null` : d)
    await db.exec(`create table public."${table}" (id serial primary key, ${[...defs, ...aux].join(', ')})`)
  }
  for (const [table, row] of Object.entries(SAMPLE)) {
    const values = Object.fromEntries((tables.get(table) ?? []).map((c) => [c, row[c] ?? `${table}.${c}`]))
    const cols = Object.keys(values)
    await db.query(
      `insert into public."${table}" (${cols.map((c) => `"${c}"`).join(',')}) values (${cols.map((_, i) => `$${i + 1}`).join(',')})`,
      cols.map((c) => values[c]),
    )
  }
  return db
}

async function notNullState(pg: PGlite) {
  const { rows } = await pg.query<{ rel: string; att: string; nn: boolean; xmin: string; dflt: string | null; dxmin: string | null }>(
    `select c.relname as rel, a.attname as att, a.attnotnull as nn, a.xmin::text as xmin,
            pg_get_expr(d.adbin, d.adrelid) as dflt, d.xmin::text as dxmin
       from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
       left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
      where n.nspname = 'public' and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.attname <> 'id'`)
  return new Map(rows.map((r) => [`${r.rel}.${r.att}`, r]))
}

// Rader som main:s skrivvägar lämnade (utelämnad kolumn utan default): NULL i del 1-kolumnerna.
async function seedOmittedRows(pg: PGlite) {
  await pg.exec(`insert into public.company_memberships (membership_role, metadata, created_at)
                   values ('viewer', '{}', '2026-03-04T05:06:07Z')`)
  await pg.exec(`insert into public.customer_contracts (${(tables.get('customer_contracts') ?? [])
    .filter((c) => !['billing_level', 'contract_version', 'start_status'].includes(c)).join(', ')})
    values (${(tables.get('customer_contracts') ?? []).filter((c) => !['billing_level', 'contract_version', 'start_status'].includes(c))
      .map((c) => `'${c}'`).join(', ')})`)
  await pg.exec(`insert into public.customers (${(tables.get('customers') ?? []).filter((c) => c !== 'duplicate_review_status')
    .map((c) => c).join(', ')}) values (${(tables.get('customers') ?? []).filter((c) => c !== 'duplicate_review_status')
      .map((c) => (c === 'possible_duplicate' ? 'false' : `'${c}'`)).join(', ')})`)
}

describe('r443 main align prod NOT NULL', () => {
  it('listar exakt de 79 verifierade kolumnerna och inga uteslutna', () => {
    expect(listed).toHaveLength(79)
    expect(new Set(listed.map(([t, c]) => `${t}.${c}`)).size).toBe(79)
    for (const [t, c] of EXCLUDED) expect(listed).not.toContainEqual([t, c])
    for (const [t, c] of ADDED) expect(listed).toContainEqual([t, c])
    expect(listed.length + EXCLUDED.length).toBe(86)
    expect(migration).toMatch(/^SET lock_timeout = '5s';$/m)
    expect(migration.trimEnd().endsWith('RESET lock_timeout;')).toBe(true)
  })

  it('ger main prods defaults och fyller bara entydiga NULL-rader före NOT NULL', async () => {
    const pg = await harness()
    await seedOmittedRows(pg)
    await pg.exec(migration)
    const after = await notNullState(pg)
    for (const [key, expr] of Object.entries(PROD_DEFAULTS)) expect(after.get(key)?.dflt).toBe(expr)
    expect(after.get('customers.intake_status')?.nn).toBe(false)
    const membership = (await pg.query<{ same: boolean }>(`select invited_at = created_at as same from public.company_memberships`)).rows
    expect(membership).toEqual([{ same: true }])
    expect((await pg.query(`select billing_level, contract_version, start_status from public.customer_contracts`)).rows)
      .toEqual([{ billing_level: 'customer', contract_version: 'v1', start_status: 'start_date_missing' }])
    expect((await pg.query(`select duplicate_review_status, intake_status from public.customers`)).rows)
      .toEqual([{ duplicate_review_status: 'clear', intake_status: null }])
    // En skrivväg som utelämnar kolumnerna får nu prods värden i stället för NULL.
    await pg.exec(`insert into public.company_memberships (membership_role, metadata) values ('viewer', '{}')`)
    expect((await pg.query(`select count(*)::int n from public.company_memberships where invited_at is null`)).rows).toEqual([{ n: 0 }])
    // Den transaktionslokala underhållsflaggan återställs.
    expect((await pg.query(`select coalesce(current_setting('gridex.system_actor_maintenance', true), '') v`)).rows).toEqual([{ v: '' }])
  }, T)

  it('fyller inte en tvetydig rad: avtal med terms_version, startdatum eller möjlig dubblett stoppar utan ändring', async () => {
    const pg = await harness()
    await seedOmittedRows(pg)
    await pg.exec(`update public.customer_contracts set terms_version = 'T2', starts_at = '2026-05-01'`)
    await pg.exec(`update public.customers set possible_duplicate = true`)
    await expect(pg.exec(migration)).rejects.toThrow(
      /r443_not_null_rows_present: public\.customer_contracts\.contract_version=1, public\.customer_contracts\.start_status=1, public\.customers\.duplicate_review_status=1/)
    const after = await notNullState(pg)
    for (const [t, c] of listed) expect(after.get(`${t}.${c}`)?.nn).toBe(false)
    // Del 1 och 2 rullas tillbaka med blocket.
    for (const key of Object.keys(PROD_DEFAULTS)) expect(after.get(key)?.dflt ?? null).toBeNull()
    expect((await pg.query(`select invited_at, (select billing_level from public.customer_contracts) bl from public.company_memberships`)).rows)
      .toEqual([{ invited_at: null, bl: null }])
  }, T)

  it('stoppar vid en avvikande befintlig default (drift)', async () => {
    const pg = await harness()
    await pg.exec(`alter table public.customer_contracts alter column billing_level set default 'site'`)
    await expect(pg.exec(migration)).rejects.toThrow(
      /r443_default_drift: public\.customer_contracts\.billing_level har 'site'::text, prod har 'customer'::text/)
  }, T)

  it('sätter NOT NULL när inga NULL-rader finns', async () => {
    const pg = await harness()
    const before = await notNullState(pg)
    for (const [t, c] of listed) expect(before.get(`${t}.${c}`)?.nn).toBe(false)
    await pg.exec(migration)
    const after = await notNullState(pg)
    for (const [t, c] of listed) expect(after.get(`${t}.${c}`)?.nn).toBe(true)
    await expect(pg.query(`insert into public.metering_values (metering_point_id, read_at, value_status) values ('mp2', null, 'current')`))
      .rejects.toThrow(/null value in column "read_at"/)
    expect((await pg.query(`select count(*)::int as n from public.roles`)).rows).toEqual([{ n: 1 }])
  }, T)

  it('stoppar utan ändring när en NULL-rad finns', async () => {
    const pg = await harness()
    await pg.exec(`insert into public.metering_values (metering_point_id, read_at, value_status) values ('mp2', null, 'current')`)
    await pg.exec(`insert into public.company_invitations (token, membership_role) values (null, 'member')`)
    await expect(pg.exec(migration)).rejects.toThrow(
      /r443_not_null_rows_present: public\.company_invitations\.token=1, public\.metering_values\.read_at=1/)
    const after = await notNullState(pg)
    for (const [t, c] of listed) expect(after.get(`${t}.${c}`)?.nn).toBe(false)
    // Även kolumner som räknades före NULL-raden lämnas orörda (billing_underlays sorteras först).
    expect(after.get('billing_underlays.customer_id')?.nn).toBe(false)
  }, T)

  it('är en no-op när kolumnerna redan är NOT NULL (prod), utom att Gridex-defaulten tas bort, och vid omkörning', async () => {
    const pg = await harness({ alreadyNotNull: true })
    const before = await notNullState(pg)
    expect(before.get('supplier_switch_requests.incoming_supplier_name')?.dflt).toBe("'Gridex'::text")
    await pg.exec(migration)
    const after = await notNullState(pg)
    for (const [key, row] of before) {
      expect(after.get(key)?.nn).toBe(row.nn)
      // DROP DEFAULT skriver om attributraden (atthasdef); övriga rader är orörda.
      if (key in PROD_DROPPED_DEFAULTS) {
        expect(after.get(key)?.dflt ?? null).toBeNull()
        continue
      }
      expect(after.get(key)?.xmin).toBe(row.xmin)
      expect(after.get(key)?.dxmin ?? null).toBe(row.dxmin ?? null)
    }
    // Utelämnad leverantör fyller inte längre i Gridex utan stoppas.
    await expect(pg.exec(`insert into public.supplier_switch_requests (customer_id, metering_point_id, site_id) values ('c2', 'mp2', 's2')`))
      .rejects.toThrow(/null value in column "incoming_supplier_name"/)
    for (const [t, c] of listed) expect(after.get(`${t}.${c}`)?.nn).toBe(true)
    await pg.close()
    db = null

    const fresh = await harness()
    await fresh.exec(migration)
    const once = await notNullState(fresh)
    await fresh.exec(migration)
    const twice = await notNullState(fresh)
    for (const [key, row] of once) {
      expect(twice.get(key)?.xmin).toBe(row.xmin)
      expect(twice.get(key)?.dxmin ?? null).toBe(row.dxmin ?? null)
    }
  }, T)

  it('stoppar vid en avvikande default på kolumnen vars prod-default tas bort (drift)', async () => {
    const pg = await harness()
    await pg.exec(`alter table public.supplier_switch_requests alter column incoming_supplier_name set default 'Acme'`)
    await expect(pg.exec(migration)).rejects.toThrow(
      /r443_default_drift: public\.supplier_switch_requests\.incoming_supplier_name har 'Acme'::text, väntat 'Gridex'::text eller ingen/)
    expect((await notNullState(pg)).get('supplier_switch_requests.incoming_supplier_name')?.dflt).toBe("'Acme'::text")
  }, T)

  it('del 4: gridex_create_supplier_switch_v1 är mains funktion plus kravet på ny leverantör', async () => {
    const start = migration.indexOf('CREATE OR REPLACE FUNCTION public.gridex_create_supplier_switch_v1(')
    const ddl = migration.slice(start, migration.indexOf('$_$;', start) + '$_$;'.length)
    const guard = /\n  -- r443: ett byte har alltid en ny leverantör[^\n]*\n  if nullif\(btrim\(p_request->>'incoming_supplier_name'\), ''\) is null then\n    raise exception 'supplier_switch_incoming_supplier_required' using errcode = '23502';\n  end if;\n/
    expect(ddl).toMatch(guard)
    // R19: prövningen av en skyddad kund (20261223570000) följer med, för begäran och för ett befintligt byte.
    const customerChecks = /\n(  -- R19 \(20261223570000\)[^\n]*\n)? +perform gridex_protected_customers\.assert_caller_v1\(p_company_id, [^\n]*\);/g
    expect(ddl.match(customerChecks)).toHaveLength(2)
    const schemaStart = schema.indexOf('CREATE FUNCTION public.gridex_create_supplier_switch_v1(')
    const schemaDdl = schema.slice(schemaStart, schema.indexOf('$_$;', schemaStart) + '$_$;'.length)
    // 25.23: 20270120661001 lägger senare till en rad som nekar id från ett annat bolag.
    const ownReferences = /  perform gridex_switch_references\.assert_own_v1\(p_company_id, [^\n]*\);\n\n?/g
    expect(schemaDdl.match(ownReferences)?.length ?? 0).toBeLessThanOrEqual(1)
    // Efter regenerering av schema.sql bär schemats funktion redan kravet; mains funktion är
    // densamma utan det.
    expect(ddl.replace(guard, '').replace(customerChecks, '').replace('CREATE OR REPLACE FUNCTION', 'CREATE FUNCTION')).toBe(schemaDdl.replace(ownReferences, '').replace(guard, '').replace(customerChecks, ''))

    const pg = new PGlite()
    db = pg
    await pg.exec(`create table public.supplier_switch_requests (id uuid primary key default gen_random_uuid(), company_id uuid not null,
        automation_key text, status text not null default 'draft', customer_id uuid not null, incoming_supplier_name text not null);
      create table public.supplier_switch_events (id serial primary key, switch_request_id uuid not null, event_type text,
        event_status text, message text, payload jsonb, company_id uuid, created_by uuid);
      create function public.gridex_assert_switch_writer_v1(p_company_id uuid) returns void language sql as $$ select $$;
      create schema gridex_protected_customers;
      create function gridex_protected_customers.assert_caller_v1(uuid, uuid) returns void language sql as $$ select $$;`)
    await pg.exec(ddl)
    const call = (request: Record<string, unknown>) => pg.query<{ r: { request: Record<string, unknown>; existing: boolean } }>(
      `select public.gridex_create_supplier_switch_v1($1, $2, '{}') r`, [COMPANY, JSON.stringify(request)])
    for (const incoming of [undefined, null, '', '   ']) {
      await expect(call({ customer_id: CUSTOMER, incoming_supplier_name: incoming })).rejects.toThrow(/supplier_switch_incoming_supplier_required/)
    }
    const { rows: [{ r }] } = await call({ customer_id: CUSTOMER, incoming_supplier_name: 'Egen Elhandel AB', automation_key: 'k1' })
    expect(r).toMatchObject({ existing: false, request: { company_id: COMPANY, incoming_supplier_name: 'Egen Elhandel AB', status: 'draft' } })
    // Ett befintligt öppet byte med samma nyckel returneras som förut.
    expect((await call({ customer_id: CUSTOMER, automation_key: 'k1' })).rows[0].r).toMatchObject({ existing: true })
    expect((await pg.query(`select count(*)::int n from public.supplier_switch_events`)).rows).toEqual([{ n: 1 }])
  }, T)

  it('stoppar när en listad kolumn saknas (drift)', async () => {
    const pg = await harness()
    await pg.exec(`alter table public.roles drop column key`)
    await expect(pg.exec(migration)).rejects.toThrow(/r443_not_null_column_missing: public\.roles\.key/)
  }, T)
})
