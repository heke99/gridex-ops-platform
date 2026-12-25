// scenario: EDIEL02.03
// Original (6bcfdd59): revision 1 (12 kWh) of a bound E66 observation was committed by
// gridex_consume_utilts_metering_v1, its response was held while revision 2 (18 kWh) committed, and the
// released first call then failed with atomic_metering_projection_missing_or_ambiguous because the
// readback only accepted revision_status='current'. The real normalizeAndStoreMeteringValue runs here in
// that exact order against a filter-checking table port. On the pre-fix file (834400c03^) the first case
// fails with that same error.
import { beforeEach, expect, it, vi } from 'vitest'
import { boundFixtureContract } from './helpers/utiltsBoundFixture'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ rpc: vi.fn(), event: vi.fn(), metering: [] as Row[], normalized: [] as Row[] }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => {} }))
vi.mock('@/lib/events/domainEvents', () => ({ emitDomainEvent: db.event }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { async rpc(name: string, args: Row) {
  if (name !== 'gridex_metering_supply_period_match_v1') return db.rpc(name, args)
  expect(args).toEqual({ p_company_id: 'tenant-a', p_metering_point_id: 'point-a', p_start: o.periodStart, p_end: o.periodEnd })
  return { data: { status: 'matched', customerId: 'customer-a', supplyPeriodId: 'period-a' }, error: null }
}, from(table: string) {
  const filters: Array<[string, unknown]> = []
  let max = Infinity
  const query = {
    select: () => query,
    eq(column: string, value: unknown) { filters.push([column, value]); return query },
    limit(value: number) { max = value; return query },
    then(done: (r: { data: Row[]; error: null }) => unknown) {
      const rows: Record<string, Row[]> = {
        metering_points: [{ id: 'point-a', company_id: 'tenant-a', customer_id: 'customer-a', site_id: 'site-a', customer_site_id: 'site-a', grid_owner_id: 'owner-a' }],
        metering_values: db.metering, normalized_metering_values: db.normalized,
      }
      if (!rows[table]) throw new Error(`unexpected table ${table}`)
      return Promise.resolve({ data: rows[table].filter(row => filters.every(([c, v]) => row[c] === v)).slice(0, max), error: null }).then(done)
    },
  }
  return query
} } }))
import { normalizeAndStoreMeteringValue, type NormalizedMeteringValueInput } from '@/lib/metering/normalizeMeteringValues'

const revision1 = boundFixtureContract('REV-1', 12)
const revision2 = boundFixtureContract('REV-2', 18)
const o = revision1.observations[0]
const key = ['tenant-a', 'point-a', o.periodStart, o.periodEnd, 'default-register', 'default-product', o.direction, o.unit].join('|')
const input = (source: 'rev1' | 'rev2'): NormalizedMeteringValueInput => {
  const contract = source === 'rev1' ? revision1 : revision2
  const value = contract.observations[0]
  return { companyId: 'tenant-a', meteringPointId: 'point-a', customerId: 'customer-a', siteId: 'site-a', customerSiteId: 'site-a', gridOwnerId: 'owner-a',
    periodStart: value.periodStart, periodEnd: value.periodEnd, quantityKwh: value.quantity, registerCode: value.registerCode, productCode: value.productCode,
    direction: value.direction, unit: value.unit, sourceType: 'ediel_utilts', sourceMessageId: source, sourceTransactionReference: contract.transactionId,
    immutableAttribution: true, boundObservationOrdinal: value.ordinal, boundContract: contract }
}
/** What the atomic SQL commits: a new metering revision, its current projection, and the replaced predecessor. */
function commit(source: 'rev1' | 'rev2', tamper?: (successor: Row) => void) {
  const first = source === 'rev1'
  const meter: Row = { id: `meter-${source}`, company_id: 'tenant-a', metering_point_id: 'point-a', customer_id: 'customer-a', canonical_dedupe_key: key,
    previous_value_id: first ? null : 'meter-rev1', source_ediel_message_id: source,
    source_transaction_reference: first ? revision1.transactionId : revision2.transactionId, revision_number: first ? 1 : 2, value_kwh: first ? 12 : 18 }
  if (!first) Object.assign(db.normalized[0], { revision_status: 'replaced', status: 'replaced', replaced_by_value_id: meter.id })
  db.metering.push(meter)
  db.normalized.push({ id: `normalized-${source}`, company_id: 'tenant-a', revision_status: 'current', status: 'stored', source_metering_value_id: meter.id,
    source_message_id: source, source_transaction_reference: meter.source_transaction_reference, quantity_kwh: meter.value_kwh })
  if (!first) tamper?.(meter)
  return { data: meter, error: null }
}
async function race(tamper?: (successor: Row) => void) {
  let committed!: () => void, release!: () => void
  const firstCommitted = new Promise<void>(resolve => { committed = resolve })
  const held = new Promise<void>(resolve => { release = resolve })
  db.rpc.mockImplementation(async (name: string, args: { p_source_message_id: string }) => {
    expect(name).toBe('gridex_consume_utilts_metering_v1')
    if (args.p_source_message_id === 'rev2') return commit('rev2', tamper)
    const response = commit('rev1'); committed(); await held; return response
  })
  const first = normalizeAndStoreMeteringValue(input('rev1'))
  await firstCommitted
  const second = await normalizeAndStoreMeteringValue(input('rev2'))
  release()
  return { first, second }
}

beforeEach(() => { vi.resetAllMocks(); db.metering.length = 0; db.normalized.length = 0 })

it('reports the committed revision 1 as stored after revision 2 became current, and only revision 2 is current', async () => {
  const { first, second } = await race()
  expect(second).toMatchObject({ status: 'stored', meteringValueId: 'meter-rev2', normalizedMeteringValueId: 'normalized-rev2' })
  await expect(first).resolves.toMatchObject({ status: 'stored', meteringValueId: 'meter-rev1', normalizedMeteringValueId: 'normalized-rev1' })
  expect(db.normalized.map(row => [row.quantity_kwh, row.revision_status])).toEqual([[12, 'replaced'], [18, 'current']])
  // Each revision reports its own event once; the earlier source is kept, not rewritten.
  expect(db.event.mock.calls.map(([event]) => [event.idempotencyKey, event.payload.quantity_kwh])).toEqual([
    ['metering-values-updated:meter-rev2', 18], ['metering-values-updated:meter-rev1', 12]])
})

it('still fails closed when the replacing revision does not chain back to revision 1', async () => {
  const { first } = await race(successor => { successor.previous_value_id = 'meter-unrelated' })
  await expect(first).rejects.toThrow('atomic_metering_projection_missing_or_ambiguous')
  expect(db.event.mock.calls.map(([event]) => event.idempotencyKey)).toEqual(['metering-values-updated:meter-rev2'])
})

it('still fails closed when the replaced projection belongs to another source message', async () => {
  const { first } = await race(() => { db.normalized[0].source_message_id = 'foreign-source' })
  await expect(first).rejects.toThrow('atomic_metering_projection_missing_or_ambiguous')
})
