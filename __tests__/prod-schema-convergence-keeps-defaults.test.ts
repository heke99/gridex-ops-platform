// r443: prod-konvergens behåller produktionens standardvärden
// 20261221400300 tar inte bort produktionens standardvärden som befintliga skrivvägar
// förlitar sig på (t.ex. TGT-testdataupserten utan data_key). Enda undantaget är
// customers.customer_number: prods gridex_generate_customer_number()-default fylls före
// BEFORE-triggern och hindrar mains per-bolagsnumrering (customers_assign_customer_number).
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'

const file = 'supabase/migrations/20261221400300_prod_schema_convergence_columns.sql'
const sql = fs.readFileSync(file, 'utf8')
const itemLines = sql.split('\n').filter((line) => line.startsWith('    ARRAY[$q$col$q$'))

// Kör migreringens egen repr-funktion och DO-block, men med bara de valda posterna.
function migrationWith(labels: string[]) {
  const start = sql.indexOf('  v_items text[] := ARRAY[\n') + '  v_items text[] := ARRAY[\n'.length
  const end = sql.indexOf('\n  ];\n', start)
  const items = sql.slice(start, end).split(/,\n(?=    ARRAY\[)/)
  const picked = items.filter((item) => labels.some((label) => item.includes(`$q$col:${label}$q$`)))
  expect(picked).toHaveLength(labels.length)
  return sql.slice(0, start) + picked.join(',\n') + sql.slice(end)
}

describe('prod-konvergens av kolumner behåller standardvärden', { timeout: 30_000 }, () => {
  it('tar bara bort standardvärdet för customers.customer_number och räknar 99 poster', () => {
    expect(sql.match(/ALTER COLUMN \w+ DROP DEFAULT/g)).toEqual(['ALTER COLUMN customer_number DROP DEFAULT'])
    expect(itemLines).toHaveLength(99)
    expect(sql).toContain('col-exact=99')
  })

  it('customer_number: prods default tas bort så att per-bolagstriggern numrerar; funktionen behålls', async () => {
    const db = new PGlite()
    try {
      await db.exec(`create sequence public.customer_number_seq;
        create function public.gridex_generate_customer_number() returns text language plpgsql as $f$
        begin return 'K' || lpad(nextval('public.customer_number_seq')::text, 8, '0'); end $f$;
        create function public.gridex_next_customer_number(p uuid) returns text language sql as $f$ select 'B-' || left(p::text, 4) $f$;
        create table public.customers (id serial primary key, company_id uuid not null,
          customer_number text default public.gridex_generate_customer_number());
        create function public.assign_nr() returns trigger language plpgsql as $f$
        begin if new.customer_number is null or btrim(new.customer_number) = '' then
          new.customer_number := public.gridex_next_customer_number(new.company_id); end if; return new; end $f$;
        create trigger customers_assign_customer_number before insert on public.customers
          for each row execute function public.assign_nr();`)
      const nr = async () => (await db.query<{ n: string }>(`insert into public.customers (company_id)
        values ('abcd0000-0000-4000-8000-000000000000') returning customer_number as n`)).rows[0].n
      expect(await nr()).toBe('K00000001')
      await db.exec(migrationWith(['public.customers.customer_number']))
      expect(await nr()).toBe('B-abcd')
      expect((await db.query(`select 1 from pg_proc where proname='gridex_generate_customer_number'`)).rows).toHaveLength(1)
      await db.exec(migrationWith(['public.customers.customer_number']))
    } finally {
      await db.close()
    }
  })

  it('sätter NOT NULL på ediel_tgt_test_data.data_key men behåller portal_payload, så upserten utan data_key fungerar', async () => {
    const db = new PGlite()
    try {
      await db.exec(`create table public.ediel_tgt_test_data (
        id uuid primary key default gen_random_uuid(), test_suite text not null, role_code text not null,
        test_case_code text not null, raw_text text not null, data_key text default 'portal_payload',
        unique (test_suite, role_code, test_case_code))`)
      await db.exec(`insert into public.ediel_tgt_test_data (test_suite, role_code, test_case_code, raw_text)
        values ('s', 'r', 'c0', 'x')`)
      await db.exec(migrationWith(['public.ediel_tgt_test_data.data_key']))
      const col = (await db.query<{ nullable: string; def: string | null }>(`select is_nullable as nullable,
        column_default as def from information_schema.columns
        where table_name='ediel_tgt_test_data' and column_name='data_key'`)).rows[0]
      expect(col).toEqual({ nullable: 'NO', def: "'portal_payload'::text" })
      // Samma form som lib/ediel/testing/tgtTestDataStore.ts: ingen data_key.
      await db.exec(`insert into public.ediel_tgt_test_data (test_suite, role_code, test_case_code, raw_text)
        values ('s', 'r', 'c1', 'y') on conflict (test_suite, role_code, test_case_code) do update set raw_text = excluded.raw_text`)
      const keys = (await db.query<{ k: string }>(`select data_key as k from public.ediel_tgt_test_data order by test_case_code`)).rows
      expect(keys.map((r) => r.k)).toEqual(['portal_payload', 'portal_payload'])
      // Omkörning är no-op (målhashen är dokumenterad).
      await db.exec(migrationWith(['public.ediel_tgt_test_data.data_key']))
    } finally {
      await db.close()
    }
  })

  it('är no-op mot mains form (NOT NULL utan standardvärde) och stoppar vid okänd form', async () => {
    const db = new PGlite()
    try {
      await db.exec(`create table public.ediel_tgt_test_data (id uuid primary key, data_key text not null)`)
      await db.exec(migrationWith(['public.ediel_tgt_test_data.data_key']))
      const def = (await db.query<{ def: string | null }>(`select column_default as def from information_schema.columns
        where table_name='ediel_tgt_test_data' and column_name='data_key'`)).rows[0].def
      expect(def).toBeNull()
      await db.exec(`alter table public.ediel_tgt_test_data alter column data_key drop not null,
        alter column data_key set default 'annat'`)
      await expect(db.exec(migrationWith(['public.ediel_tgt_test_data.data_key']))).rejects.toThrow(/prod_schema_convergence/)
    } finally {
      await db.close()
    }
  })
})
