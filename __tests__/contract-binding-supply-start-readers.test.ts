// masterplan-free: QB22 (owner decision 2026-12-20): the portal commitment and the
// fixed-price binding review read the same binding end as the contract store and the notice
// receipt (contractBindingEndsOn). Existing contracts keep the start each reader used before.
// Two companies.
import { describe, expect, it } from 'vitest'
import { fixedPriceBindingEndedReview } from '@/lib/billing/underlayContractCoverage'
import { contractCommitment } from '@/lib/customer-contracts/commitment'
import { contractBindingEndsOn } from '@/lib/customer-contracts/contractTerm'

const companyA = 'a6700000-0000-4000-8000-00000000000a'
const companyB = 'b6700000-0000-4000-8000-00000000000b'

const contract = (companyId: string, basis: string | null, extra: Record<string, unknown> = {}) => ({
  id: `contract-${companyId.slice(0, 1)}`, company_id: companyId, status: 'active', contract_type: 'fixed',
  binding_months: 12, ends_at: null, starts_at: '2027-03-01', binding_start_basis: basis, ...extra,
})

describe('QB22: the portal commitment shows the shared binding end', () => {
  it('a supply-start contract binds from its Ediel-confirmed start; an existing one keeps its planning start', () => {
    for (const companyId of [companyA, companyB]) {
      const fresh = contract(companyId, 'supply_start', { ediel_confirmed_start_at: '2027-05-01' })
      const existing = contract(companyId, null, { ediel_confirmed_start_at: '2027-05-01' })
      expect(contractCommitment(fresh, '2027-06-01').bindingEndsOn).toBe('2028-05-01')
      expect(contractCommitment(fresh, '2027-06-01').bindingEndsOn).toBe(contractBindingEndsOn(fresh, 'planning'))
      expect(contractCommitment(existing, '2027-06-01').bindingEndsOn).toBe('2028-03-01')
    }
  })

  it('a supply-start contract with only a requested start is binding until that start plus its own length', () => {
    const fresh = contract(companyA, 'supply_start', { starts_at: null, requested_start_date: '2027-04-10', binding_months: 24 })
    const existing = contract(companyB, null, { starts_at: null, requested_start_date: '2027-04-10', binding_months: 24 })
    expect(contractCommitment(fresh, '2027-06-01')).toMatchObject({ binding: true, bindingEndsOn: '2029-04-10' })
    expect(contractCommitment(existing, '2027-06-01')).toMatchObject({ binding: true, bindingEndsOn: null })
  })
})

describe('QB22: the fixed-price binding review uses the shared binding end', () => {
  const snapshot = { pricing_model: 'fixed', valid_from: '2027-03-01' }

  it('a supply-start contract is held from its moved binding end; an existing one keeps its start', () => {
    const fresh = contract(companyA, 'supply_start', { actual_start_date: '2027-04-15' })
    const existing = contract(companyB, null, { starts_at: null, requested_start_date: '2027-04-15' })
    expect(fixedPriceBindingEndedReview(fresh, snapshot, '2028-04-15T00:00:00+02:00')).toBeNull()
    expect(fixedPriceBindingEndedReview(fresh, snapshot, '2028-04-16T00:00:00+02:00')).toMatch(/löpte ut 2028-04-14/)
    expect(contractBindingEndsOn(fresh, 'confirmed_then_planning')).toBe('2028-04-15')
    // An existing contract without a confirmed or planned start has no binding end, as before.
    expect(fixedPriceBindingEndedReview(existing, snapshot, '2029-01-01T00:00:00+01:00')).toBeNull()
    const requested = contract(companyB, 'supply_start', { starts_at: null, requested_start_date: '2027-04-15', binding_months: 6 })
    expect(fixedPriceBindingEndedReview(requested, snapshot, '2027-10-16T00:00:00+02:00')).toMatch(/löpte ut 2027-10-14/)
  })
})

describe('F2: a contract without automatic renewal and without an end date', () => {
  it('is held after its binding until a price version applies from the binding end; one with a stored end date is not affected', () => {
    const after = '2028-04-01T00:00:00+02:00'
    const runsOn = contract(companyA, 'supply_start', { auto_renew_enabled: false })
    expect(fixedPriceBindingEndedReview(runsOn, { pricing_model: 'fixed', valid_from: '2027-03-01' }, after)).toMatch(/^fixed_price_binding_ended/)
    expect(fixedPriceBindingEndedReview(runsOn, { pricing_model: 'fixed', valid_from: '2028-03-01' }, after)).toBeNull()
    expect(fixedPriceBindingEndedReview({ ...runsOn, ends_at: '2028-03-01' }, { pricing_model: 'fixed', valid_from: '2027-03-01' }, after)).toBeNull()
  })
})

describe('QB25 P1: the fixed share of a mixed contract ends with the binding too', () => {
  const mixed = (companyId: string, extra: Record<string, unknown> = {}) =>
    contract(companyId, null, { contract_type: 'mixed', ...extra })
  const price = (weights: Record<string, number>, extra: Record<string, unknown> = {}) => ({
    pricing_model: 'mixed', valid_from: '2027-03-01',
    base_price_components_snapshot: Object.entries(weights).map(([source_type, weight_percent]) => ({ source_type, weight_percent })), ...extra,
  })
  const AFTER = '2028-04-01T00:00:00+02:00'

  it('holds the period after the binding end with a Swedish reason that says why and what to do', () => {
    for (const companyId of [companyA, companyB]) {
      const review = fixedPriceBindingEndedReview(mixed(companyId), price({ spot: 40, fixed: 60 }), AFTER)
      expect(review).toMatch(/^fixed_price_binding_ended: .*fasta andelen.*mixavtalet/)
      expect(review).toMatch(/Kom överens med kunden om ett nytt avtal/)
      expect(review).toMatch(/Övriga avtal påverkas inte/)
    }
  })

  it('says that the whole period waits, also the days before the binding end, for fixed and mixed', () => {
    const fixed = { pricing_model: 'fixed', valid_from: '2027-03-15' }
    const midMonth = { starts_at: '2027-03-15', confirmed_start_date: '2027-03-15' }
    for (const review of [
      fixedPriceBindingEndedReview(contract(companyA, null, { contract_type: 'fixed', ...midMonth }), fixed, AFTER),
      fixedPriceBindingEndedReview(mixed(companyB, midMonth), price({ spot: 40, fixed: 60 }, { valid_from: '2027-03-15' }), AFTER),
    ]) {
      expect(review).toMatch(/Hela perioden väntar, även dagar till och med 2028-03-14/)
      expect(review).toMatch(/tills priset från och med 2028-03-15 är registrerat/)
    }
  })

  it('reads the fixed share from the frozen snapshot JSON too', () => {
    const json = { pricing_model: 'mixed', valid_from: '2027-03-01',
      snapshot_json: { portfolio_method: { mix_shares: { spot_weight_percent: 50, portfolio_weight_percent: 0, fixed_weight_percent: 50 } } } }
    expect(fixedPriceBindingEndedReview(mixed(companyA), json, AFTER)).toMatch(/^fixed_price_binding_ended/)
  })

  it('leaves the binding time, no binding, no fixed share, a fixed term and a new price version alone', () => {
    const shares = price({ spot: 40, fixed: 60 })
    expect(fixedPriceBindingEndedReview(mixed(companyA), shares, '2028-03-01T00:00:00+01:00')).toBeNull()
    expect(fixedPriceBindingEndedReview(mixed(companyA, { binding_months: null }), shares, AFTER)).toBeNull()
    expect(fixedPriceBindingEndedReview(mixed(companyA), price({ spot: 40, portfolio: 60, fixed: 0 }), AFTER)).toBeNull()
    expect(fixedPriceBindingEndedReview(mixed(companyA, { ends_at: '2028-03-01' }), shares, AFTER)).toBeNull()
    expect(fixedPriceBindingEndedReview(mixed(companyA), { ...shares, valid_from: '2028-03-01' }, AFTER)).toBeNull()
  })
})
