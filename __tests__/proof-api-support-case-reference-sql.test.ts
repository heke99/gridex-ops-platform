// finding: API-74
// Every support case row gets the same stored public reference that the list
// computes, so the stored-reference-only detail lookup never loses older cases.
// PGlite has no pgcrypto; extensions.digest(text,'sha256') is shimmed with the
// built-in sha256 over the UTF-8 bytes, which is what pgcrypto digests.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { supportCaseReference } from '@/lib/customer-service/supportConversation'

const migration = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/20261122165500_backfill_customer_support_case_references.sql'), 'utf8')
const company = '00000000-0000-4000-8000-000000000001'
let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema extensions;
    create function extensions.digest(data text, algorithm text) returns bytea language sql immutable as $$
      select case when algorithm = 'sha256' then sha256(convert_to(data, 'UTF8')) end $$;
    create role anon; create role authenticated;
    create table public.customer_cases (id uuid primary key default gen_random_uuid(), company_id uuid not null, metadata jsonb not null default '{}');
    insert into public.customer_cases (company_id, metadata)
      select '${company}', jsonb_build_object('support_case', 'true') from generate_series(1, 3);`)
  await db.exec(migration)
})
afterAll(async () => { await db?.close() })

it('backfills existing support cases with the reference the list computes', async () => {
  const { rows } = await db.query<{ id: string; ref: string | null }>(`select id, metadata->>'support_public_reference' as ref from public.customer_cases`)
  expect(rows).toHaveLength(3)
  for (const row of rows) expect(row.ref).toBe(supportCaseReference(company, row.id))
})

it('fills the reference for a new write path that omits it, and leaves non-support cases alone', async () => {
  const { rows: [created] } = await db.query<{ id: string; ref: string | null }>(`insert into public.customer_cases (company_id, metadata)
    values ($1, '{"support_case":"true"}') returning id, metadata->>'support_public_reference' as ref`, [company])
  expect(created.ref).toBe(supportCaseReference(company, created.id))
  const { rows: [other] } = await db.query<{ ref: string | null }>(`insert into public.customer_cases (company_id, metadata)
    values ($1, '{}') returning metadata->>'support_public_reference' as ref`, [company])
  expect(other.ref).toBeNull()
})
