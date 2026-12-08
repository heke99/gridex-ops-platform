// ediel-defect: D6-Z03-FULLMAKT
// The application gate for Z03 (evaluateSiteSwitchReadiness, used by
// checkSupplierSwitchReadiness before a switch is created or dispatched)
// requires one fullmakt for the same company, customer, site and metering
// point, with supplier_switch in its signed scope, status signed (a website
// claim is pending_verification), not revoked and inside valid_from,
// valid_to/valid_until and expires_at at the evaluation time.
import { describe, expect, it } from 'vitest'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import type { PowerOfAttorneyRow } from '@/lib/operations/types'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = uuid(1), OTHER_COMPANY = uuid(2), CUSTOMER = uuid(3), SITE = uuid(4), POINT_A = uuid(5), POINT_B = uuid(6)
const NOW = new Date('2026-12-07T10:00:00.000Z')

const site = { id: SITE, company_id: COMPANY, customer_id: CUSTOMER, status: 'active', site_name: 'A', grid_owner_id: uuid(7),
  grid_area_code: 'ABC', price_area_code: 'SE3', move_in_date: '2026-12-01', current_supplier_name: 'Leverantör' } as CustomerSiteRow
const point = (id: string, status = 'active') => ({ id, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, status,
  meter_point_id: '735999000000000001', grid_owner_id: uuid(7), grid_area_code: 'ABC', price_area_code: 'SE3' }) as MeteringPointRow
const poa = (extra: Record<string, unknown> = {}) => ({ id: uuid(10), company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE,
  metering_point_id: POINT_A, scope: 'supplier_switch', signed_scope_snapshot: ['supplier_switch'], status: 'signed',
  accepted_at: '2026-12-01T10:00:00Z', signed_at: '2026-12-01T10:00:00Z', valid_from: '2026-12-01', valid_to: null,
  valid_until: null, expires_at: null, revoked_at: null, created_at: '2026-12-01T10:00:00Z', ...extra }) as unknown as PowerOfAttorneyRow

function evaluate(rows: PowerOfAttorneyRow[], options: { points?: MeteringPointRow[]; meteringPointId?: string | null; now?: Date } = {}) {
  const result = evaluateSiteSwitchReadiness({ site, meteringPoints: options.points ?? [point(POINT_A)], powersOfAttorney: rows,
    meteringPointId: options.meteringPointId, now: options.now ?? NOW })
  return { ready: result.isReady, codes: result.issues.map(issue => issue.code), poa: result.latestPowerOfAttorneyId }
}

describe('Z03 requires a valid fullmakt in the application gate', () => {
  it('is ready with a signed, current supplier_switch fullmakt for the exact site and point', () => {
    expect(evaluate([poa()])).toEqual({ ready: true, codes: [], poa: uuid(10) })
    expect(evaluate([poa({ metering_point_id: null, signed_scope_snapshot: [] })]).ready).toBe(true)
  })

  it('blocks a website claim awaiting verification', () => {
    expect(evaluate([poa({ status: 'pending_verification', signed_at: null })]).codes).toContain('power_of_attorney_not_signed')
  })

  it('does not let a fullmakt for another metering point authorize this one', () => {
    expect(evaluate([poa({ metering_point_id: POINT_B })]).codes).toContain('power_of_attorney_missing')
  })

  it('checks the selected switch point, not the first point at the site', () => {
    const points = [point(POINT_A), point(POINT_B)]
    expect(evaluate([poa({ metering_point_id: POINT_A })], { points, meteringPointId: POINT_B }).codes).toContain('power_of_attorney_missing')
    expect(evaluate([poa({ metering_point_id: POINT_B })], { points, meteringPointId: POINT_B }).ready).toBe(true)
  })

  it('does not accept a signed scope snapshot without supplier_switch', () => {
    expect(evaluate([poa({ signed_scope_snapshot: ['facility_information_lookup'] })]).codes).toContain('power_of_attorney_missing')
  })

  it.each([
    ['an object', { supplier_switch: true }], ['a string', 'supplier_switch'], ['null', null], ['missing', undefined],
  ])('blocks a signed scope snapshot that is %s, not an array', (_name, snapshot) => {
    expect(evaluate([poa({ signed_scope_snapshot: snapshot })]).codes).toContain('power_of_attorney_missing')
  })

  it('binds the fullmakt to the contract when the caller names it, like the database gate', () => {
    const CONTRACT = uuid(20)
    const run = (extra: Record<string, unknown>) => evaluateSiteSwitchReadiness({ site, meteringPoints: [point(POINT_A)],
      powersOfAttorney: [poa(extra)], contractId: CONTRACT, now: NOW }).issues.map(issue => issue.code)
    expect(run({ contract_id: CONTRACT })).toEqual([])
    expect(run({ customer_contract_id: CONTRACT })).toEqual([])
    expect(run({})).toContain('power_of_attorney_missing')
    expect(run({ contract_id: uuid(21) })).toContain('power_of_attorney_missing')
    expect(run({ contract_id: CONTRACT, customer_contract_id: uuid(21) })).toContain('power_of_attorney_missing')
  })

  it('does not accept another company, customer or site', () => {
    expect(evaluate([poa({ company_id: OTHER_COMPANY })]).codes).toContain('power_of_attorney_missing')
    expect(evaluate([poa({ customer_id: uuid(99) })]).codes).toContain('power_of_attorney_missing')
    expect(evaluate([poa({ site_id: uuid(98) })]).codes).toContain('power_of_attorney_missing')
  })

  it.each([
    ['revoked', { revoked_at: '2026-12-05T10:00:00Z' }],
    ['not yet valid', { valid_from: '2026-12-08' }],
    ['valid_to passed', { valid_to: '2026-12-06' }],
    ['valid_until passed', { valid_until: '2026-12-06' }],
    ['expires_at passed', { expires_at: '2026-12-07T09:59:59Z' }],
    ['draft', { status: 'draft' }],
  ])('blocks a fullmakt that is %s at the evaluation time', (_name, extra) => {
    expect(evaluate([poa(extra)]).codes).toContain('power_of_attorney_not_signed')
  })

  it('lets the newest matching fullmakt govern, so a later revocation is not bypassed by an older one', () => {
    const older = poa({ id: uuid(11), created_at: '2026-11-01T10:00:00Z' })
    const revoked = poa({ id: uuid(12), status: 'revoked', revoked_at: '2026-12-05T10:00:00Z', created_at: '2026-12-02T10:00:00Z' })
    expect(evaluate([older, revoked])).toMatchObject({ ready: false, poa: uuid(12) })
  })
})
