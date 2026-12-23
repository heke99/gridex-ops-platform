// One signed fullmakt document for several facilities of a customer, without
// weakening the protection against duplicates (20261231991100). Synthetic data.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), CUSTOMER = id(11), OTHER = id(12), HOME = id(21), GARAGE = id(22), DOCUMENT = 'a'.repeat(64)
const MIGRATION = readFileSync('supabase/migrations/20261231991100_one_signed_poa_document_for_several_facilities.sql', 'utf8')
let db: PGlite
const rows = async <T = Record<string, unknown>>(sql: string, values: unknown[] = []) => (await db.query<T>(sql, values)).rows
const register = (poa: number, site: string | null, more: { company?: string; customer?: string; hash?: string } = {}) => rows(
  `insert into public.powers_of_attorney(id, company_id, customer_id, site_id, customer_site_id, status, signed_at, document_hash) values ($1, $2, $3, $4, $4, 'signed', now(), $5)`,
  [id(poa), more.company ?? A, more.customer ?? CUSTOMER, site, more.hash ?? DOCUMENT])

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`set check_function_bodies = on;
    insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname = 'e035_process_after_write' on conflict do nothing;
    set row_security = on; alter role service_role bypassrls; set session_replication_role = replica;
    insert into public.companies(id, name, status) values ('${A}', 'Synt A', 'active'), ('${B}', 'Synt B', 'active');
    insert into public.customers(id, company_id, customer_type, full_name, status) values ('${CUSTOMER}', '${A}', 'private', 'Syntetisk Kund', 'active'), ('${OTHER}', '${B}', 'private', 'Syntetisk Kund', 'active');
    insert into public.customer_sites(id, company_id, customer_id, site_name) values ('${HOME}', '${A}', '${CUSTOMER}', 'Hem'), ('${GARAGE}', '${A}', '${CUSTOMER}', 'Garage');
    set session_replication_role = origin;`)
  // The fault: a second facility was refused.
  await db.exec('begin'); await register(1, HOME)
  await expect(register(2, GARAGE)).rejects.toThrow('ux_poa_company_customer_document_hash')
  await db.exec('rollback')
  await db.exec(MIGRATION)
}, 300_000)
beforeEach(async () => { await db.exec('begin; set local role service_role') })
afterEach(async () => { await db.exec('rollback; reset role') })

it('the same document is registered for a second facility, once per facility', async () => {
  await register(1, HOME); await register(2, GARAGE)
  await expect(register(3, GARAGE)).rejects.toThrow('ux_poa_company_customer_document_hash')
})
it('the document reaches the second facility also when it is filled in afterwards', async () => {
  await register(1, HOME); await register(2, GARAGE, { hash: 'b'.repeat(64) })
  await rows('update public.powers_of_attorney set document_hash = $2 where id = $1', [id(2), DOCUMENT])
  expect(await rows('select id from public.powers_of_attorney where document_hash = $1', [DOCUMENT])).toHaveLength(2)
})
it('a document for the whole customer is not registered again for one facility', async () => {
  await register(1, null)
  await expect(register(2, HOME)).rejects.toThrow('power_of_attorney_document_already_registered')
})
it('a document for one facility is not registered again for the whole customer', async () => {
  await register(1, HOME)
  await expect(register(2, null)).rejects.toThrow('power_of_attorney_document_already_registered')
})
it('a revoked document gets no new life at another facility', async () => {
  await register(1, HOME)
  await rows(`update public.powers_of_attorney set status = 'revoked' where id = $1`, [id(1)])
  await expect(register(2, GARAGE)).rejects.toThrow('power_of_attorney_document_ended')
})
it('another company is not affected', async () => {
  await register(1, null)
  await register(2, null, { company: B, customer: OTHER })
  expect(await rows('select id from public.powers_of_attorney where document_hash = $1', [DOCUMENT])).toHaveLength(2)
})
