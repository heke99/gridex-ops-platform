import { describe, expect, it } from 'vitest'
import { automaticSwitchRequestType, parseSupplyStartType, resolveSupplyStartType, siteRequestedStartDate, supplyStartSiteFields, supplyStartTypeConflict } from '@/lib/operations/supplyStartType'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'

const SITE = '10000000-0000-4000-8000-000000000001', CUSTOMER = '20000000-0000-4000-8000-000000000001', COMPANY = '30000000-0000-4000-8000-000000000001'
const site = (extra: Record<string, unknown> = {}) => ({
  id: SITE, customer_id: CUSTOMER, company_id: COMPANY, site_name: 'Bostad', facility_id: '735999000000000001',
  grid_owner_id: 'owner', grid_area_code: 'STH', price_area_code: 'SE3', current_supplier_name: 'Nuvarande Elbolag', current_supplier_unknown: false,
  move_in_date: null, metadata: {}, ...extra,
})
const readiness = (row: ReturnType<typeof site>) => evaluateSiteSwitchReadiness({ requireSupplyStartType: true,
  site: row as never,
  meteringPoints: [{ id: 'mp', site_id: SITE, customer_id: CUSTOMER, company_id: COMPANY, status: 'active', meter_point_id: '735999000000000001' }] as never,
  powersOfAttorney: [{ id: 'poa', customer_id: CUSTOMER, company_id: COMPANY, site_id: SITE, scope: 'supplier_switch', signed_scope_snapshot: ['supplier_switch'],
    status: 'signed', signed_at: '2026-01-01T00:00:00Z', valid_from: '2026-01-01', valid_to: null, created_at: '2026-01-01T00:00:00Z' }] as never,
  now: new Date('2026-12-20T10:00:00Z'),
})

describe('the type of supply start is one explicit choice', () => {
  it('keeps the wished start of a switch apart from the move-in date', () => {
    const fields = supplyStartSiteFields({ type: 'switch', moveInDate: '2027-02-01', requestedStartDate: '2027-02-01' })
    expect(fields).toEqual({ move_in_date: null, metadata: { process_type: 'supplier_switch_existing_site', requested_start_date: '2027-02-01' } })
    expect(siteRequestedStartDate(fields)).toBe('2027-02-01')
    expect(automaticSwitchRequestType(fields)).toEqual({ requestType: 'switch', blocker: null })
  })

  it('stores a move-in with its date', () => {
    const fields = supplyStartSiteFields({ type: 'move_in', moveInDate: '2027-02-01', requestedStartDate: '2027-03-01' })
    expect(fields).toEqual({ move_in_date: '2027-02-01', metadata: { process_type: 'move_in', requested_start_date: null } })
    expect(siteRequestedStartDate(fields)).toBe('2027-02-01')
    expect(automaticSwitchRequestType(fields).requestType).toBe('move_in')
  })

  it.each([
    [{}, 'switch'],
    [{ move_in_date: '2027-02-01', moved_from_street: 'Gamla vägen 1' }, 'move_in'],
    [{ move_in_date: '2027-02-01' }, null],
    [{ move_in_date: '2027-02-01', current_supplier_name: 'Elbolaget' }, null],
    [{ moved_from_street: 'Gamla vägen 1' }, null],
  ])('reads older rows carefully: %j -> %s', (row, type) => {
    expect(resolveSupplyStartType(row).type).toBe(type)
  })

  it('never turns an unknown word into a type', () => {
    expect(parseSupplyStartType('constructor')).toBeNull()
    expect(parseSupplyStartType('utflytt')).toBeNull()
    expect(parseSupplyStartType('Byte')).toBe('switch')
  })

  it('never sends a takeover or an unclear row automatically', () => {
    expect(automaticSwitchRequestType({ metadata: { process_type: 'takeover' }, move_in_date: '2027-02-01' }).blocker?.code).toBe('supply_start_takeover_manual')
    expect(automaticSwitchRequestType({ move_in_date: '2027-02-01' }).blocker?.code).toBe('supply_start_type_unclear')
  })

  it('stops an unsent request of another type than the chosen one', () => {
    expect(supplyStartTypeConflict({ metadata: { process_type: 'supplier_switch_existing_site' } }, { request_type: 'move_in' })?.code).toBe('supply_start_type_conflict')
    expect(supplyStartTypeConflict({ metadata: { process_type: 'move_in' } }, { request_type: 'move_in' })).toBeNull()
    expect(supplyStartTypeConflict({}, { request_type: 'move_in' })).toBeNull()
  })
})

describe('readiness follows the chosen type', () => {
  it('starts an ordinary switch without a move-in date', () => {
    expect(readiness(site({ metadata: { process_type: 'supplier_switch_existing_site' } }))).toMatchObject({ isReady: true, issues: [] })
    expect(readiness(site())).toMatchObject({ isReady: true, issues: [] })
  })
  it('lets staff see a missing current supplier without blocking', () => {
    const result = readiness(site({ current_supplier_name: null }))
    expect(result.isReady).toBe(true)
    expect(result.issues.map((issue) => issue.code)).toEqual(['current_supplier_missing'])
  })
  it('blocks a move-in without a date and an older row nobody has classified', () => {
    expect(readiness(site({ metadata: { process_type: 'move_in' } }))).toMatchObject({ isReady: false, issues: [{ code: 'move_in_date_missing' }] })
    expect(readiness(site({ move_in_date: '2027-02-01' }))).toMatchObject({ isReady: false, issues: [{ code: 'supply_start_type_unclear' }] })
  })
})
