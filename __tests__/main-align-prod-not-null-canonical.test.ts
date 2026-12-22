// r443: NOT NULL-konvergens
// 20261223900000 mot hela schema.sql: del 2:s backfill passerar de verkliga triggrarna
// (systemaktörsskydden på company_memberships, avtals- och kundvakterna, revision och
// korrigeringsprocessen), sätter NOT NULL och är en no-op vid omkörning. Raderna motsvarar
// stagings NULL-rader: systemaktörens och en vanlig användares medlemskap utan invited_at,
// ett avtalsutkast utan billing_level/contract_version/start_status och en kund utan
// duplicate_review_status.
import fs from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const migration = fs.readFileSync('supabase/migrations/20261223900000_main_align_prod_not_null.sql', 'utf8')
const COMPANY = 'a4430000-0000-4000-8000-000000000001'
const USER = 'a4430000-0000-4000-8000-000000000010'
const PURGE_ACTOR = '7e5e0000-0000-4000-8000-00000000d0a1'
const CUSTOMER = 'a4430000-0000-4000-8000-000000000020'
const CONTRACT = 'a4430000-0000-4000-8000-000000000030'

describe('r443 NOT NULL-konvergens mot hela schema.sql', () => {
  let db: PGlite
  // När schema.sql har regenererats efter migreringen är kolumnerna redan NOT NULL med prods
  // defaults: raderna kan då inte lämnas NULL, och migreringen ska vara en ren no-op.
  let regenerated = false

  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    regenerated = (await db.query<{ nn: boolean }>(`select attnotnull nn from pg_attribute
      where attrelid = 'public.company_memberships'::regclass and attname = 'invited_at'`)).rows[0].nn
    // Schemaexporten saknar stagings seedade register som triggrarna läser.
    // Som i wipe-flagged-test-customers-sql: prod registrerar varje producenttabell för
    // korrigeringsprocessen och faktajournalens retentionsklass.
    await db.exec(`insert into gridex_correction_process.epochs(table_name)
      select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
      where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace`)
    await db.exec(`insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture')`)
    // Retentionsregistrets rader så som den senaste migreringen seedar dem (läses ur filen).
    await db.exec(/INSERT INTO gridex_ediel_retention\.record_class_catalog VALUES[\s\S]*?;\n/.exec(
      fs.readFileSync('supabase/migrations/20261004205603_staff_customer_retention_read_prerequisite.sql', 'utf8'))![0])
    // Raderna skrivs som main:s skrivvägar lämnade dem (kolumnen utelämnad, ingen default).
    await db.exec(`set session_replication_role = replica;
      insert into public.companies(id, name, status, is_active) values ('${COMPANY}', 'r443 tenant', 'active', true);
      insert into auth.users(id) values ('${USER}'), ('${PURGE_ACTOR}');
      insert into public.company_memberships(company_id, user_id, role, membership_role, role_key, status, is_active, accepted_at, created_at)
        values ('${COMPANY}', '${PURGE_ACTOR}', 'viewer', 'viewer', 'viewer', 'active', true, now(), '2026-01-02T03:04:05Z'),
               ('${COMPANY}', '${USER}', 'tenant_admin', 'admin', 'tenant_admin', 'active', true, now(), '2026-02-03T04:05:06Z');
      insert into public.customers(id, company_id, customer_number, name, customer_type) values
        ('${CUSTOMER}', '${COMPANY}', 'R443-1', 'r443 kund', 'private');
      insert into public.customer_contracts(id, company_id, customer_id, contract_name, status) values
        ('${CONTRACT}', '${COMPANY}', '${CUSTOMER}', 'r443 utkast', 'draft');
      set session_replication_role = origin;`)
  }, 300_000)

  afterAll(async () => { await db?.close() })

  it('fyller raderna genom de verkliga triggrarna, sätter NOT NULL och är en no-op vid omkörning', async () => {
    const nulls = await db.query<{ k: string; n: number }>(`
      select 'invited_at' k, count(*)::int n from public.company_memberships where invited_at is null
      union all select 'contract', count(*)::int from public.customer_contracts
        where billing_level is null and contract_version is null and start_status is null
      union all select 'customer', count(*)::int from public.customers where duplicate_review_status is null`)
    const rows = async () => (await db.query(`select
      (select jsonb_agg(to_jsonb(m) order by m.user_id) from public.company_memberships m) memberships,
      (select jsonb_agg(to_jsonb(c)) from public.customer_contracts c) contracts,
      (select jsonb_agg(to_jsonb(k)) from public.customers k) customers`)).rows[0]
    if (regenerated) {
      expect(nulls.rows).toEqual([{ k: 'invited_at', n: 0 }, { k: 'contract', n: 0 }, { k: 'customer', n: 0 }])
      const seeded = await rows()
      await db.exec(migration)
      expect(await rows()).toEqual(seeded)
    } else {
      expect(nulls.rows).toEqual([{ k: 'invited_at', n: 2 }, { k: 'contract', n: 1 }, { k: 'customer', n: 1 }])
      await db.exec(migration)
      expect((await db.query(`select user_id::text, invited_at = created_at as same from public.company_memberships order by user_id`)).rows)
        .toEqual([{ user_id: PURGE_ACTOR, same: true }, { user_id: USER, same: true }])
    }
    expect((await db.query(`select billing_level, contract_version, start_status from public.customer_contracts`)).rows)
      .toEqual([{ billing_level: 'customer', contract_version: 'v1', start_status: 'start_date_missing' }])
    expect((await db.query(`select duplicate_review_status from public.customers`)).rows).toEqual([{ duplicate_review_status: 'clear' }])
    // Systemaktörsskyddet gäller igen efter blocket: flaggan är återställd.
    await expect(db.exec(`update public.company_memberships set metadata = '{"r443":1}' where user_id = '${PURGE_ACTOR}'`))
      .rejects.toThrow(/customer_data_purge_system_actor_membership_protected/)

    const state = async () => (await db.query<{ k: string; nn: boolean; dflt: string | null; xmin: string }>(`
      select c.relname || '.' || a.attname k, a.attnotnull nn, pg_get_expr(d.adbin, d.adrelid) dflt, a.xmin::text xmin
        from pg_attribute a join pg_class c on c.oid = a.attrelid
        join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
        left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
       where (c.relname, a.attname) in (('company_memberships','invited_at'), ('customer_contracts','billing_level'),
         ('customer_contracts','contract_version'), ('customer_contracts','start_status'), ('customer_contracts','customer_id'),
         ('customers','duplicate_review_status'), ('customers','intake_status'), ('ediel_messages','message_code'),
         ('metering_points','metering_point_id'), ('supplier_switch_requests','incoming_supplier_name'),
         ('supplier_switch_requests','metering_point_id'))
       order by 1`)).rows
    const once = await state()
    expect(once.map(({ k, nn, dflt }) => [k, nn, dflt])).toEqual([
      ['company_memberships.invited_at', true, 'now()'],
      ['customer_contracts.billing_level', true, "'customer'::text"],
      ['customer_contracts.contract_version', true, "'v1'::text"],
      ['customer_contracts.customer_id', true, null],
      ['customer_contracts.start_status', true, "'start_date_missing'::text"],
      ['customers.duplicate_review_status', true, "'clear'::text"],
      ['customers.intake_status', false, "'draft'::text"],
      ['ediel_messages.message_code', true, null],
      ['metering_points.metering_point_id', true, null],
      ['supplier_switch_requests.incoming_supplier_name', true, null],
      ['supplier_switch_requests.metering_point_id', true, null],
    ])
    await db.exec(migration)
    expect(await state()).toEqual(once)
  }, 120_000)
})
