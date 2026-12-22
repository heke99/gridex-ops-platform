// Slutgranskning 2026-12-22, P1: a trigger that runs as service_role called into a schema service_role may not use, so
// every direct status change of a contract was refused. This runs every migration of the wave on the complete schema
// and compares what service_role and staff can reach before and after.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { unreachableCalls } from './helpers/databaseReachability'
import { asRole, createWaveDatabase, insertFixture } from './helpers/waveDatabase'

const id = (n: number) => `99500000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
// Deliberate: staff never restore a terminated contract directly; only the server does, after a withdrawal.
const DELIBERATE = ['staff: public.gridex_enforce_customer_contract_state_v1 -> public.gridex_contract_restorable_after_withdrawal_v1()']

let db: PGlite, before: string[]
beforeAll(async () => {
  db = await createWaveDatabase(async (base) => { before = await unreachableCalls(base) })
  await insertFixture(db, 'public.companies', { id: id(1), name: 'Bolag', slug: 'bolag-995', status: 'active' })
  await insertFixture(db, 'public.customers', { id: id(2), company_id: id(1), customer_type: 'private', status: 'active' })
}, 300000)
afterAll(async () => { await db?.close() })

const contract = (n: number, status: string) => insertFixture(db, 'public.customer_contracts', { id: id(n), company_id: id(1), customer_id: id(2), status, contract_name: 'Elavtal',
  customer_contract_reference: `R${n}`, energy_direction: 'consumption', starts_at: '2026-01-01', contract_type: 'fixed',
  signed_at: '2026-01-01T00:00:00Z', locked_at: '2026-01-01T00:00:00Z', signature_snapshot_sha256: 'a'.repeat(64), signature_snapshot: { signed: true }, contract_product_version_id: id(3),
  contract_publication_version_id: id(4), legal_bundle_version_id: id(5), price_plan_version_id: id(6), contract_price_snapshot_id: id(7), created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' })
const change = (n: number, status: string) => asRole(db, 'service_role',
  `update public.customer_contracts set status = $2, ended_at = now(), status_reason_code = 'test' where id = $1 returning status`, [id(n), status])

describe('what the server and staff can reach in the database', () => {
  it('has no trigger or function in the wave that calls something its caller may not use', async () => {
    expect((await unreachableCalls(db)).filter(row => !before.includes(row) && !DELIBERATE.includes(row))).toEqual([])
  })

  it('lets the server change a contract status directly, with the same rules as before', async () => {
    // The other guards need complete signed contracts and catalogue data and have tests of their own.
    await db.exec('alter table public.customer_contracts disable trigger user; alter table public.customer_contracts enable trigger customer_contracts_state_machine_v1')
    for (const [n, from] of [[10, 'draft'], [11, 'pending_signature'], [12, 'signed'], [13, 'active'], [14, 'terminated']] as const) await contract(n, from)
    expect(await change(10, 'cancelled')).toEqual([{ status: 'cancelled' }])
    expect(await change(11, 'cancelled')).toEqual([{ status: 'cancelled' }])
    expect(await change(12, 'terminated')).toEqual([{ status: 'terminated' }])
    expect(await change(13, 'terminated')).toEqual([{ status: 'terminated' }])
    await expect(change(14, 'active')).rejects.toThrow('customer_contract_transition_not_allowed:terminated:active')
    await expect(change(14, 'signed')).rejects.toThrow('customer_contract_transition_not_allowed:terminated:signed')
    await expect(asRole(db, 'service_role', 'select gridex_billing_source.contract_restorable_after_withdrawal_v1($1, $2)', [id(1), id(14)]))
      .rejects.toThrow('permission denied for schema gridex_billing_source')
  })
})
