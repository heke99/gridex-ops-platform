// OPS-075: 304 och cachen följer fingeravtrycket. Det måste ändras när en giltighetsgräns passeras samma dag.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { createPublicContractOfferCache } from '@/lib/website/publicContractOfferCache'

const id = (n: number) => `83000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2)
let db: PGlite
const read = async (company: string) => (await db.query<{ fingerprint: string }>(`select fingerprint from public.public_contract_feed_fingerprint_v1($1)`, [company])).rows[0].fingerprint
async function version(company: string, n: number, from: string, to: string, channel = 'website') {
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into public.tenant_contract_assignments(id, company_id, contract_product_version_id) values ($1, $2, $3)`, [id(n), company, id(n + 1)])
  await db.query(`insert into public.contract_publications(id, assignment_id, channel) values ($1, $2, $3)`, [id(n + 2), id(n), channel])
  await db.query(`insert into public.contract_publication_versions(id, contract_publication_id, version_number, contract_product_version_id, legal_bundle_version_id, customer_type, channel, valid_from, valid_to, content_sha256, status, energy_direction)
    values ($1, $2, 1, $3, $4, 'private', $5, now() + $6::interval, now() + $7::interval, $8, 'published', 'consumption')`, [id(n + 3), id(n + 2), id(n + 1), id(n + 4), channel, from, to, `x${n}`])
  await db.exec('set session_replication_role = origin')
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120679401_feed_fingerprint_follows_validity')
}, 180_000)
afterAll(async () => { await db?.close() })

it('byter fingeravtryck när erbjudandet går ut och när nästa börjar, bara för rätt bolag', async () => {
  await version(A, 10, '-1 hour', '3 seconds')
  await version(A, 20, '3 seconds', '1 year')
  await version(B, 30, '-1 hour', '1 year')
  const before = await read(A), other = await read(B)
  expect(await read(A)).toBe(before)
  const cache = createPublicContractOfferCache()
  const load = async () => cache.load({ companyId: A, customerType: null, feedEtag: await read(A) }, async () => [])
  expect((await load()).cache).toBe('miss')
  expect((await load()).cache).toBe('hit')
  await new Promise((resolve) => setTimeout(resolve, 3_200))
  const after = await read(A)
  expect(after).not.toBe(before)
  expect((await load()).cache).toBe('miss')
  // Därefter är det stabilt igen, och det andra bolaget är oförändrat.
  expect(await read(A)).toBe(after)
  expect(await read(B)).toBe(other)
}, 30_000)

it('en gräns i en annan kanal ändrar inte webbens fingeravtryck', async () => {
  const before = await read(B)
  await version(B, 40, '-1 minute', '1 year', 'internal')
  expect(await read(B)).toBe(before)
}, 30_000)
