// r443: NOT NULL-konvergens
// 20261223900100 byter prods NOT NULL mot en CHECK som tillåter NULL bara i det tillstånd där
// NULL är sant. Minimala tabeller med de kolumner tillstånden läser, i prodläge (NOT NULL) och
// mainläge (nullable). De verkliga skrivvägarna körs där det går: periodattribueringens trigger
// och mutate_v1:s utdrag läses ur schema.sql, routebeslutets uppgifter skrivs av
// createRouteAdminTasks, anonymiseringens UPDATE läses ur schema.sql och retentionsrensningen
// bygger sin UPDATE med katalograden ur migreringen. Varje NULL utanför tillståndet avvisas,
// befintliga rader utanför tillståndet stoppar migreringen utan ändring och omkörning är en no-op.
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it, vi } from 'vitest'

const pg = vi.hoisted(() => ({ db: null as import('@electric-sql/pglite').PGlite | null }))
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
          return { error: { message: (error as Error).message } }
        }
      },
    }),
  },
}))

import { createRouteAdminTasks } from '@/lib/routes/routeDecisionEngine'

const T = 30_000
const migration = fs.readFileSync('supabase/migrations/20261223900100_prod_not_null_truthful_state_checks.sql', 'utf8')
const notNullMigration = fs.readFileSync('supabase/migrations/20261223900000_main_align_prod_not_null.sql', 'utf8')
const schema = fs.readFileSync('supabase/schema.sql', 'utf8')
const COMPANY = 'a4430000-0000-4000-8000-000000000001'
const CUSTOMER = 'a4430000-0000-4000-8000-000000000020'

const RULES = [
  ['metering_values', 'customer_id', 'metering_values_customer_id_state_check'],
  ['customer_operation_tasks', 'customer_id', 'customer_operation_tasks_customer_id_state_check'],
  ['customer_invoices', 'partner_invoice_reference', 'customer_invoices_partner_invoice_reference_state_check'],
  ['ediel_business_expectations', 'due_at', 'ediel_business_expectations_due_at_state_check'],
  ['customer_addresses', 'street_1', 'customer_addresses_street_1_state_check'],
] as const

function functionSql(name: string) {
  const start = schema.indexOf(`CREATE FUNCTION ${name}(`)
  if (start < 0) throw new Error(`function_missing_${name}`)
  const tag = /AS (\$[A-Za-z_]*\$)/.exec(schema.slice(start))!
  const bodyStart = start + tag.index + tag[0].length
  const end = schema.indexOf(tag[1], bodyStart)
  return { ddl: `${schema.slice(start, end + tag[1].length)};`, body: schema.slice(bodyStart, end) }
}

const open: PGlite[] = []
afterEach(async () => { for (const d of open.splice(0)) await d.close(); pg.db = null })

async function harness(mode: 'prod' | 'main') {
  const db = new PGlite()
  open.push(db)
  pg.db = db
  const nn = mode === 'prod' ? ' not null' : ''
  await db.exec(`
    create table public.metering_period_attribution_settings (company_id uuid primary key, mode text);
    create table public.metering_values (id serial primary key, company_id uuid, metering_point_id uuid, customer_id uuid${nn},
      permission_id uuid, supply_period_id uuid, period_start timestamptz, period_end timestamptz, status text,
      billing_status text not null default 'pending_match', billing_gate_status text not null default 'pending_match',
      billing_gate_reasons jsonb not null default '[]');
    create function public.gridex_metering_supply_period_match_v1(p_company_id uuid, p_metering_point_id uuid, p_start timestamptz, p_end timestamptz)
      returns jsonb language sql as $$ select '{"status":"missing"}'::jsonb $$;
    create table public.customer_operation_tasks (id uuid primary key default gen_random_uuid(), company_id uuid,
      customer_id uuid${nn}, site_id uuid, metering_point_id uuid, task_type text not null, status text not null default 'open',
      priority text not null default 'normal', title text not null, description text, metadata jsonb not null default '{}',
      created_by uuid, updated_by uuid);
    create table public.customer_invoices (id uuid primary key default gen_random_uuid(), company_id uuid not null, customer_id uuid,
      partner_export_id uuid, partner_invoice_reference text${nn}, invoice_export_item_id uuid, canonical_export_item_id uuid,
      source_system text not null default 'manual', status text not null default 'draft', metadata jsonb not null default '{}');
    create table public.ediel_messages (id uuid primary key, source_operation_id text, operation_id uuid);
    create schema gridex_ediel_transport; create table gridex_ediel_transport.attempts (id uuid, observed_at timestamptz);
    create table public.ediel_business_expectations (id uuid primary key default gen_random_uuid(), company_id uuid not null,
      environment text not null, source_message_id uuid not null, source_operation_id text not null, expected_family text not null,
      expected_code text not null, expected_subtype text, due_at timestamptz${nn}, status text not null default 'pending',
      metadata jsonb not null default '{}', updated_at timestamptz not null default now());
    create table public.customer_addresses (id serial primary key, company_id uuid, customer_id uuid, street_1 text${nn},
      street_2 text, postal_code text, city text, municipality text, is_active boolean not null default true,
      metadata jsonb not null default '{}', updated_at timestamptz not null default now());`)
  return db
}

async function state(pgdb: PGlite) {
  const { rows } = await pgdb.query<{ k: string; nn: boolean; con: string | null; valid: boolean | null; cxmin: string | null }>(`
    select c.relname || '.' || a.attname k, a.attnotnull nn, k.conname con, k.convalidated valid, k.xmin::text cxmin
      from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      left join pg_constraint k on k.conrelid = c.oid and k.contype = 'c'
     where (c.relname, a.attname) in (${RULES.map(([t, col]) => `('${t}', '${col}')`).join(', ')})
     order by 1`)
  return rows
}

async function installWriters(pgdb: PGlite) {
  await pgdb.exec(functionSql('public.gridex_metering_period_attribution_mode_v1').ddl)
  await pgdb.exec(functionSql('public.gridex_metering_value_period_attribution_v1').ddl)
  await pgdb.exec(`create trigger metering_values_period_attribution_tg before insert on public.metering_values
    for each row execute function public.gridex_metering_value_period_attribution_v1()`)
}

// mutate_v1:s utdrag från fristberäkningen till INSERT, med samma lokala variabler.
function runExpectation(pgdb: PGlite, code: string, plan: object) {
  const body = functionSql('gridex_business_expectations.mutate_v1').body
  const start = body.indexOf(' due:=NULL;')
  const end = body.indexOf('RETURNING id INTO expected_id;', start) + 'RETURNING id INTO expected_id;'.length
  return pgdb.exec(`DO $r443$
    DECLARE c uuid := '${COMPANY}'; env text := 'test'; mid uuid := gen_random_uuid(); m public.ediel_messages%rowtype;
      a gridex_ediel_transport.attempts%rowtype; plan jsonb := '${JSON.stringify(plan)}'; code text := '${code}';
      due timestamptz; offset_value integer; expected_id uuid; sealed_attempt uuid;
    BEGIN
      m.id := mid; m.source_operation_id := 'op-' || code; a.id := gen_random_uuid(); a.observed_at := '2026-12-01T09:00:00Z';
      ${body.slice(start, end)}
    END $r443$`)
}

const untimed = { offset: null, unit: null, timerKind: 'untimed_business_response', policy: {} }
const routeDecision = { routeScope: 'none', messageFamily: 'PRODAT', messageCode: 'Z03', decisionStatus: 'blocked', warnings: [],
  requiredAdminActions: [], decisionTrace: [],
  blockingReasons: [
    { code: 'missing_customer_id', message: 'customer_id saknas för processen.', source: 'preflight', severity: 'blocking' },
    { code: 'missing_route_profile', message: 'Routeprofil saknas.', source: 'route', severity: 'blocking' },
  ] }

describe('r443 20261223900100: CHECK för det tillstånd där NULL är sant', () => {
  it('listar exakt de fem kolumner som 20261223900000 lämnar hit', () => {
    const listed = [...migration.matchAll(/ARRAY\['([a-z_0-9]+)', '([a-z_0-9]+)', '([a-z_0-9]+)',/g)].map((m) => [m[1], m[2], m[3]])
    expect(listed).toEqual(RULES.map((r) => [...r]))
    for (const [t, c] of RULES) expect(notNullMigration).not.toMatch(new RegExp(`ARRAY\\['${t}', '${c}'\\]`))
    for (const rule of RULES) expect(rule[2].length).toBeLessThan(64)
    expect(migration).toMatch(/^SET lock_timeout = '5s';$/m)
    expect(migration.trimEnd().endsWith('RESET lock_timeout;')).toBe(true)
  })

  it('prod: NOT NULL byts mot validerad CHECK; de sanna skrivvägarna går igenom, annan NULL avvisas', async () => {
    const d = await harness('prod')
    await installWriters(d)
    // I dag stoppar prod karantänen (bevisat i r443-not-null-writer-proofs).
    await d.exec(`insert into public.metering_period_attribution_settings values ('${COMPANY}', 'aktiv')`)
    const quarantine = `insert into public.metering_values (company_id, metering_point_id, customer_id, period_start, period_end, status)
      values ('${COMPANY}', gen_random_uuid(), '${CUSTOMER}', '2026-11-01T00:00:00Z', '2026-11-01T01:00:00Z', 'received')`
    await expect(d.exec(quarantine)).rejects.toThrow(/null value in column "customer_id"/)

    await d.exec(migration)
    expect(await state(d)).toEqual([
      expect.objectContaining({ k: 'customer_addresses.street_1', nn: false, con: 'customer_addresses_street_1_state_check', valid: true }),
      expect.objectContaining({ k: 'customer_invoices.partner_invoice_reference', nn: false,
        con: 'customer_invoices_partner_invoice_reference_state_check', valid: true }),
      expect.objectContaining({ k: 'customer_operation_tasks.customer_id', nn: false,
        con: 'customer_operation_tasks_customer_id_state_check', valid: true }),
      expect.objectContaining({ k: 'ediel_business_expectations.due_at', nn: false,
        con: 'ediel_business_expectations_due_at_state_check', valid: true }),
      expect.objectContaining({ k: 'metering_values.customer_id', nn: false, con: 'metering_values_customer_id_state_check', valid: true }),
    ])

    // metering_values: triggerns karantän lagras; varje annan NULL-kund avvisas.
    await d.exec(quarantine)
    expect((await d.query(`select customer_id, status, supply_period_id, billing_gate_status from public.metering_values`)).rows)
      .toEqual([{ customer_id: null, status: 'quarantined', supply_period_id: null, billing_gate_status: 'blocked' }])
    await d.exec(`delete from public.metering_period_attribution_settings`) // läget logg: triggern rör inte kunden
    for (const [status, extra] of [['received', ''], [null, ''], ['quarantined', ', supply_period_id'], ['quarantined', ', permission_id']] as const) {
      await expect(d.query(`insert into public.metering_values (company_id, metering_point_id, customer_id, status${extra})
        values ($1, gen_random_uuid(), null, $2${extra ? ', gen_random_uuid()' : ''})`, [COMPANY, status]))
        .rejects.toThrow(/metering_values_customer_id_state_check/)
    }
    await expect(d.exec(`insert into public.metering_values (company_id, metering_point_id, customer_id, status)
      values (null, gen_random_uuid(), null, 'quarantined')`)).rejects.toThrow(/metering_values_customer_id_state_check/)

    // customer_operation_tasks: routebeslutets adminuppgifter utan kund lagras.
    await createRouteAdminTasks({ companyId: COMPANY, businessProcess: 'supplier_switch' } as never, routeDecision as never)
    expect((await d.query(`select task_type, customer_id from public.customer_operation_tasks order by task_type`)).rows).toEqual([
      { task_type: 'route_missing_customer_id', customer_id: null }, { task_type: 'route_missing_route_profile', customer_id: null }])
    for (const [company, type, source] of [[COMPANY, 'contract_end_notice', 'routeDecisionEngine'], [COMPANY, 'route_x', 'manual'],
      [COMPANY, 'route_x', null], [null, 'route_x', 'routeDecisionEngine']] as const) {
      await expect(d.query(`insert into public.customer_operation_tasks (company_id, customer_id, task_type, title, metadata)
        values ($1, null, $2, 't', jsonb_strip_nulls(jsonb_build_object('source', $3::text)))`, [company, type, source]))
        .rejects.toThrow(/customer_operation_tasks_customer_id_state_check/)
    }

    // customer_invoices: samlings- och prisseriefakturans utkast skrivs utan exportkolumner.
    for (const [writer, source] of [['public.gridex_prepare_consolidated_invoice_v1', 'invoice_group_v1'],
      ['gridex_billing_source.prepare_test_price_series_invoice_v1', 'invoice_price_series_test_v1']] as const) {
      const body = functionSql(writer).body
      const columns = /insert\s+into\s+public\.customer_invoices\s*\(([^)]*)\)/i.exec(body)![1].split(',').map((c) => c.trim().toLowerCase())
      for (const c of ['partner_invoice_reference', 'partner_export_id', 'invoice_export_item_id', 'canonical_export_item_id']) {
        expect(columns).not.toContain(c)
      }
      expect(body).toContain(`'${source}'`)
      await d.query(`insert into public.customer_invoices (company_id, customer_id, source_system) values ($1, $2, $3)`, [COMPANY, CUSTOMER, source])
    }
    for (const [source, exportColumn] of [['manual', null], ['canonical_invoice_export', null], ['invoice_group_v1', 'invoice_export_item_id'],
      ['invoice_group_v1', 'partner_export_id'], ['invoice_price_series_test_v1', 'canonical_export_item_id']] as const) {
      await expect(d.query(`insert into public.customer_invoices (company_id, source_system${exportColumn ? `, ${exportColumn}` : ''})
        values ($1, $2${exportColumn ? ', gen_random_uuid()' : ''})`, [COMPANY, source]))
        .rejects.toThrow(/customer_invoices_partner_invoice_reference_state_check/)
    }
    // En exportpost med referens går igenom.
    await d.query(`insert into public.customer_invoices (company_id, source_system, invoice_export_item_id, partner_invoice_reference)
      values ($1, 'canonical_invoice_export', gen_random_uuid(), 'pending:x')`, [COMPANY])

    // ediel_business_expectations: Z18 och Z08 i mutate_v1 lagras utan frist.
    await runExpectation(d, 'Z18', { ...untimed, expectedCode: 'Z15' })
    await runExpectation(d, 'Z08', { ...untimed, expectedCode: 'Z05' })
    await runExpectation(d, 'Z01', { offset: 10, unit: 'minutes', timerKind: 'internal_sender_watch', deadlineSource: {}, expectedCode: 'Z02', policy: {} })
    expect((await d.query(`select expected_code, expected_subtype, due_at from public.ediel_business_expectations order by expected_code`)).rows)
      .toEqual([{ expected_code: 'Z02', expected_subtype: null, due_at: new Date('2026-12-01T09:10:00Z') },
        { expected_code: 'Z05', expected_subtype: 'L', due_at: null }, { expected_code: 'Z15', expected_subtype: null, due_at: null }])
    // Avslutet sammanfogar metadata (||) och behåller tillståndet.
    await d.exec(`update public.ediel_business_expectations set status = 'fulfilled', metadata = metadata || '{"resolvedBy":"x"}' where due_at is null`)
    await expect(d.exec(`update public.ediel_business_expectations set metadata = '{}' where expected_code = 'Z15'`))
      .rejects.toThrow(/ediel_business_expectations_due_at_state_check/)
    for (const [family, code, subtype, timer] of [['PRODAT', 'Z02', null, 'untimed_business_response'],
      ['PRODAT', 'Z15', null, 'internal_sender_watch'], ['PRODAT', 'Z15', 'L', 'untimed_business_response'],
      ['PRODAT', 'Z05', null, 'untimed_business_response'], ['UTILTS', 'Z15', null, 'untimed_business_response'],
      ['PRODAT', 'Z15', null, null]] as const) {
      await expect(d.query(`insert into public.ediel_business_expectations (company_id, environment, source_message_id, source_operation_id,
        expected_family, expected_code, expected_subtype, metadata) values ($1, 'test', gen_random_uuid(), 'op', $2, $3, $4,
        jsonb_strip_nulls(jsonb_build_object('timerKind', $5::text)))`, [COMPANY, family, code, subtype, timer]))
        .rejects.toThrow(/ediel_business_expectations_due_at_state_check/)
    }

    // customer_addresses: anonymiseringens UPDATE ur schema.sql går igenom.
    await d.exec(`insert into public.customer_addresses (company_id, customer_id, street_1, postal_code, city, metadata)
      values ('${COMPANY}', '${CUSTOMER}', 'Syntetgatan 1', '11111', 'Teststad', '{"source":"fixture"}')`)
    const anonymize = /update public\.customer_addresses[\s\S]*?;/.exec(functionSql('public.gridex_anonymize_customer_v1').body)![0]
    await d.exec(anonymize.replace('p_customer_id', `'${CUSTOMER}'::uuid`).replace('p_company_id', `'${COMPANY}'::uuid`))
    expect((await d.query(`select street_1, city, is_active, metadata from public.customer_addresses`)).rows)
      .toEqual([{ street_1: null, city: null, is_active: false, metadata: {} }])
    // Återaktivering eller ny adressdata utan gata avvisas.
    await expect(d.exec(`update public.customer_addresses set is_active = true`)).rejects.toThrow(/customer_addresses_street_1_state_check/)
    await expect(d.exec(`update public.customer_addresses set city = 'Teststad'`)).rejects.toThrow(/customer_addresses_street_1_state_check/)
    for (const values of [`null, null, null, true, '{}'`, `null, '11111', null, false, '{}'`, `'c/o', null, null, false, '{}'`,
      `null, null, null, false, '{"k":1}'`]) {
      await expect(d.exec(`insert into public.customer_addresses (company_id, customer_id, street_1, street_2, postal_code, city, is_active, metadata)
        values ('${COMPANY}', '${CUSTOMER}', null, ${values})`)).rejects.toThrow(/customer_addresses_street_1_state_check/)
    }
  }, T)

  it('retentionsrensningen av en inaktiv historisk adress går igenom med katalogens redaktion', async () => {
    const d = await harness('prod')
    await d.exec(migration)
    const tuple = /\('customer_address_history',[^\n]*?'::jsonb\)/.exec(
      fs.readFileSync('supabase/migrations/20261004205603_staff_customer_retention_read_prerequisite.sql', 'utf8'))![0]
    const assignment = /SELECT string_agg\(format\('([^']+)',key,spec\.source_table,d\.retention_class,key\)/.exec(
      functionSql('public.ediel_begin_customer_record_retention_v1').body)![1]
    await d.exec(`create schema gridex_ediel_retention;
      create table gridex_ediel_retention.record_class_catalog (retention_class text primary key, source_table text not null,
        permission_key text not null, operation text not null, redaction jsonb not null);
      insert into gridex_ediel_retention.record_class_catalog values ${tuple};`)
    await d.exec(functionSql('gridex_ediel_retention.record_redacted_v1').ddl)
    await d.exec(`insert into public.customer_addresses (company_id, customer_id, street_1, street_2, postal_code, city, municipality, is_active, metadata)
      values ('${COMPANY}', '${CUSTOMER}', 'Gamla gatan 2', 'c/o Test', '22222', 'Förr', 'Kommun', false, '{"source":"fixture"}')`)
    const { rows: [{ sql }] } = await d.query<{ sql: string }>(`select string_agg(format($1, key, 'customer_addresses', 'customer_address_history', key), ',') sql
      from gridex_ediel_retention.record_class_catalog, jsonb_object_keys(redaction) key where retention_class = 'customer_address_history'`, [assignment])
    await d.exec(`update public.customer_addresses r set ${sql} where id = 1`)
    expect((await d.query(`select street_1, street_2, postal_code, city, municipality, is_active, metadata from public.customer_addresses`)).rows)
      .toEqual([{ street_1: null, street_2: null, postal_code: null, city: null, municipality: null, is_active: false, metadata: {} }])
    // En aktiv adress kan inte rensas så (retentionen håller den också).
    await d.exec(`insert into public.customer_addresses (company_id, customer_id, street_1, is_active) values ('${COMPANY}', '${CUSTOMER}', 'Ny gata 3', true)`)
    await expect(d.exec(`update public.customer_addresses r set ${sql} where id = 2`)).rejects.toThrow(/customer_addresses_street_1_state_check/)
  }, T)

  it('main: befintliga rader utanför tillståndet stoppar migreringen utan ändring', async () => {
    const d = await harness('main')
    await d.exec(`insert into public.metering_values (company_id, metering_point_id, customer_id, status) values ('${COMPANY}', gen_random_uuid(), null, 'received');
      insert into public.customer_addresses (company_id, customer_id, street_1, city, is_active) values ('${COMPANY}', '${CUSTOMER}', null, 'Teststad', false);
      insert into public.customer_addresses (company_id, customer_id, street_1, is_active) values ('${COMPANY}', '${CUSTOMER}', null, false);`)
    const before = await state(d)
    await expect(d.exec(migration)).rejects.toThrow(
      /r443_truthful_null_rows_present: public\.metering_values\.customer_id=1, public\.customer_addresses\.street_1=1/)
    expect(await state(d)).toEqual(before)
    expect(before.every((r) => r.con === null && r.nn === false)).toBe(true)
    // Rättas raden (karantänens tillstånd) går migreringen igenom; den andra adressen är redan rensad.
    await d.exec(`update public.metering_values set status = 'quarantined'; delete from public.customer_addresses where city is not null`)
    await d.exec(migration)
    expect((await state(d)).map((r) => `${r.k}:${r.nn}:${r.valid}`))
      .toEqual(RULES.map(([t, c]) => `${t}.${c}:false:true`).sort())
  }, T)

  it('är en no-op vid omkörning och stoppar vid en avvikande CHECK med samma namn', async () => {
    const d = await harness('prod')
    await d.exec(migration)
    const once = await state(d)
    await d.exec(migration)
    expect(await state(d)).toEqual(once)
    expect((await d.query(`select count(*)::int n from pg_constraint where conname = 'r443_state_check_probe'`)).rows).toEqual([{ n: 0 }])

    const drift = await harness('prod')
    await drift.exec(`alter table public.customer_addresses add constraint customer_addresses_street_1_state_check
      check (street_1 is not null or is_active is false)`)
    await expect(drift.exec(migration)).rejects.toThrow(/r443_check_drift: public\.customer_addresses\.customer_addresses_street_1_state_check/)
    const after = await state(drift)
    expect(after.filter((r) => r.k !== 'customer_addresses.street_1').every((r) => r.nn && r.con === null)).toBe(true)
    expect((await drift.query(`select count(*)::int n from pg_constraint where conname = 'r443_state_check_probe'`)).rows).toEqual([{ n: 0 }])
  }, T)

  it('stoppar när en kolumn som tillståndet läser saknas', async () => {
    const d = await harness('main')
    await d.exec(`alter table public.customer_invoices drop column canonical_export_item_id`)
    await expect(d.exec(migration)).rejects.toThrow(/canonical_export_item_id/)
    const e = await harness('main')
    await e.exec(`alter table public.customer_addresses drop column street_1`)
    await expect(e.exec(migration)).rejects.toThrow(/r443_not_null_column_missing: public\.customer_addresses\.street_1/)
  }, T)
})
