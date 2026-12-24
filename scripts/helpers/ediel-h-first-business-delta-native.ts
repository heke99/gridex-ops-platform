// The only business change a first accepted Z04H may make. Used by ediel-at-z03h-z04h-supplier-native.test.ts.
import { createHash } from 'node:crypto'
import { expect } from 'vitest'
type Row = Record<string, unknown>
type Business = Record<'customers' | 'sites' | 'points' | 'contracts' | 'permissions' | 'activations' | 'periods' | 'confirmations'
  | 'transitions' | 'bilateral' | 'switches', Row[]>
type HFixture = Record<'companyId' | 'switchId' | 'customerId' | 'pointId' | 'contractId' | 'requestedStartDate' | 'actorUserId'
  | 'profileVersionId' | 'sourceHash' | 'siteId', unknown>
const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')
export function assertFirstHBusinessDelta(f: HFixture, original: { id: string; raw_payload?: string | null }, sourceId: string, raw: string,
  before: Business, after: Business, startedAt: number, completedAt: number) {
  for (const key of ['customers', 'sites', 'points', 'contracts', 'permissions', 'activations'] as const)
    expect(after[key], key).toEqual(before[key])
  for (const key of ['periods', 'confirmations', 'transitions', 'bilateral'] as const) {
    expect(after[key], key).toHaveLength(before[key].length + 1)
    expect(after[key], key).toEqual(expect.arrayContaining(before[key]))
    expect(before[key].filter(r => r.source_message_id === sourceId), key).toEqual([])
    expect(after[key].filter(r => r.source_message_id === sourceId), key).toHaveLength(1)
  }
  const period = after.periods.find(r => r.source_message_id === sourceId)!
  expect(period).toMatchObject({ company_id: f.companyId, source_message_id: sourceId,
    source_switch_request_id: f.switchId, customer_id: f.customerId, metering_point_id: f.pointId,
    contract_id: f.contractId, start_date: f.requestedStartDate, status: 'confirmed_by_grid_owner', market_state_version: 1 })
  expect(after.confirmations.find(r => r.source_message_id === sourceId)).toMatchObject({ company_id: f.companyId,
    period_id: period.id, switch_id: f.switchId, original_message_id: original.id,
    original_payload_hash: digest(original.raw_payload!), contract_id: f.contractId, confirmed_period: period })
  expect(after.transitions.find(r => r.source_message_id === sourceId)).toMatchObject({ company_id: f.companyId,
    payload_hash: digest(raw), source_code: 'Z04', qualified_switch_ids: [f.switchId], actor_user_id: f.actorUserId })
  expect(after.bilateral.find(r => r.source_message_id === sourceId)).toMatchObject({ company_id: f.companyId,
    payload_hash: digest(raw), profiles: [expect.objectContaining({ profileVersionId: f.profileVersionId,
      process: 'normal_start_h', sourceHash: f.sourceHash })] })
  expect(after.switches).toHaveLength(before.switches.length)
  expect(before.switches.filter(r => r.id === f.switchId)).toHaveLength(1)
  expect(after.switches.filter(r => r.id === f.switchId)).toHaveLength(1)
  expect(after.switches.filter(r => r.id !== f.switchId)).toEqual(before.switches.filter(r => r.id !== f.switchId))
  const prior = before.switches.find(r => r.id === f.switchId)!, current = after.switches.find(r => r.id === f.switchId)!
  expect(current).toMatchObject({ status: 'accepted', site_id: f.siteId, inbound_z04_message_id: sourceId,
    confirmed_start_date: f.requestedStartDate, updated_by: f.actorUserId })
  const updatedAt = Date.parse(String(current.updated_at))
  expect(Number.isFinite(updatedAt)).toBe(true)
  expect(updatedAt).toBeGreaterThanOrEqual(startedAt); expect(updatedAt).toBeLessThanOrEqual(completedAt)
  const allowed = new Set(['status', 'site_id', 'inbound_z04_message_id', 'confirmed_start_date', 'updated_by', 'updated_at'])
  const unchanged = (r: Row) => Object.fromEntries(Object.entries(r).filter(([key]) => !allowed.has(key)))
  expect(unchanged(current)).toEqual(unchanged(prior))
}
