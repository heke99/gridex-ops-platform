// AVT-020: a new price version on a signed contract takes effect only after a registered notice in time (20261222891300).
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const id = (n: number) => `89130000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2), consumer = id(3), business = id(4)
type Json = Record<string, unknown>
let db: PGlite, next = 0x100

async function insert(table: string, value: Json) {
  const columns = Object.keys(value).map((key) => `"${key}"`).join(',')
  await db.query(`insert into ${table}(${columns}) select ${columns} from jsonb_populate_record(null::${table}, $1::jsonb)`, [JSON.stringify(value)])
}
async function fixture(work: () => Promise<void>) {
  await db.exec('set session_replication_role = replica')
  try { await work() } finally { await db.exec('set session_replication_role = origin') }
}
async function contract(customer: string, status = 'active') {
  const contractId = id(next += 1)
  await fixture(() => insert('public.customer_contracts', { id: contractId, company_id: company, customer_id: customer, status, metadata: {} }))
  return contractId
}
/** What a price change writes: a version that applies from the given day. */
async function price(contractId: string, customer: string, validFrom: string, markup = 5, source = 'staff_price_change') {
  const snapshot = { snapshot_schema: 'gridex_contract_pricing_v8_area_bound', pricing_model: 'spot', price_area: 'SE3', spot_markup_ore_per_kwh: markup }
  await insert('public.contract_price_snapshots', { id: id(next += 1), company_id: company, contract_id: contractId, customer_id: customer, source, pricing_model: 'spot',
    base_price_components_snapshot: [{ source_type: 'spot', weight_percent: 100 }], price_components_snapshot: [], snapshot_json: snapshot, valid_from: validFrom, snapshot_quality: 'canonical', created_at: '2026-01-01T00:00:00Z' })
}
async function notice(contractId: string, customer: string, sent: string, effective: string, patch: Json = {}) {
  await fixture(() => insert('public.customer_legal_records', { id: id(next += 1), company_id: company, customer_id: customer, contract_id: contractId, kind: 'terms_change_notice', occurred_on: sent, due_by: effective,
    details: { effectiveOn: effective, noticeReference: 'VA-1', channel: 'email' }, legal_basis: 'SFS 2026:1281 12 kap. 17 §', legal_hold: false, created_at: '2026-12-01T00:00:00Z', ...patch }))
}
const refused = (work: Promise<unknown>) => expect(work).rejects.toThrow('contract_price_change_notice_required')

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec('set check_function_bodies = on')
  // The private schema is not part of the export; this function only rewrites fixed prices per price area.
  await db.exec('create function private.gridex_normalize_fixed_area_snapshot_v1(value jsonb) returns jsonb language sql immutable as $$ select value $$')
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
    where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace`)
  await fixture(async () => {
    for (const row of [company, otherCompany]) await insert('public.companies', { id: row, name: 'Syntetiskt bolag', status: 'active' })
    await insert('public.customers', { id: consumer, company_id: company, customer_type: 'private', status: 'active', metadata: {} })
    await insert('public.customers', { id: business, company_id: company, customer_type: 'business', status: 'active', metadata: {} })
  })
}, 240_000)
afterAll(async () => { await db?.close() })

describe('en ny prisversion på ett signerat avtal', () => {
  it('kunde sparas utan besked till kunden före spärren', async () => {
    const c = await contract(consumer)
    await price(c, consumer, '2026-01-01')
    await price(c, consumer, '2027-01-01', 9)
    await db.exec(readMigration('20261222891300_contract_price_change_requires_notice.sql'))
  })

  it('stoppas utan besked, för tidigt och när beskedet är återkallat eller saknar referens', async () => {
    const c = await contract(consumer)
    await price(c, consumer, '2026-01-01')
    await refused(price(c, consumer, '2027-02-17', 9))
    await notice(c, consumer, '2026-12-15', '2027-02-17', { closed_at: '2026-12-18T00:00:00Z' })
    await notice(c, consumer, '2026-12-16', '2027-02-17', { details: { noticeReference: ' ' } })
    await notice(c, consumer, '2026-12-17', '2027-02-17', { contract_id: id(0x99) })
    await refused(price(c, consumer, '2027-02-17', 9))
    await notice(c, consumer, '2026-12-17', '2027-02-17')
    await refused(price(c, consumer, '2027-02-16', 9))
    await price(c, consumer, '2027-02-17', 9)
  })

  it('kräver två månader för konsument och två veckor för företag, även om beskedet anger en tidigare dag', async () => {
    for (const [customer, allowed] of [[consumer, false], [business, true]] as const) {
      const c = await contract(customer)
      await price(c, customer, '2026-01-01')
      await notice(c, customer, '2026-12-17', '2026-12-31')
      if (allowed) await price(c, customer, '2026-12-31', 9)
      else await refused(price(c, customer, '2026-12-31', 9))
    }
  })

  it('rör inte första prisversionen eller ett avtal som inte är signerat', async () => {
    await price(await contract(consumer), consumer, '2026-01-01')
    const draft = await contract(consumer, 'draft')
    await price(draft, consumer, '2026-01-01')
    await price(draft, consumer, '2026-02-01', 9)
  })
})

// AVT-058: selling an invoice only moves the claim; no database path may move the signed contract to another party.
describe('byte av avtalspart', () => {
  it('ett signerat avtal kan inte flyttas till en annan kund', async () => {
    const c = await contract(consumer)
    await price(c, consumer, '2026-01-01')
    await expect(db.query('update public.customer_contracts set customer_id = $2 where id = $1', [c, business])).rejects.toThrow('signed_customer_contract_immutable:customer_id')
  })
})
