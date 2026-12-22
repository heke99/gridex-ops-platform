import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemorySupabase } from './helpers/memorySupabase'

const io = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof import('./helpers/memorySupabase').createMemorySupabase> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: new Proxy({}, { get: (_target, key) => (io.db.client as unknown as Record<PropertyKey, unknown>)[key] }) }))

import { ensureFacilityMeteringPoint, siteNeedsPreparation } from '@/lib/customer-operations/siteSwitchPreparation'
import { intakeNextStep } from '@/lib/customers/intakeNextStep'
import { optionalFeeLinesError, resolveIntakeOptionalFeeLines, submittedOptionalFeeLines } from '@/lib/customers/intakeOptionalFees'
import { openSwitchProgress } from '@/lib/operations/openSwitchProgress'
import { websiteApplicationPayloadToIntakeRow } from '@/lib/website/applicationCustomerIntakeRow'

const COMPANY = '00000000-0000-4000-8000-000000000001', CUSTOMER = '00000000-0000-4000-8000-000000000002', FACILITY = '735999100000000010'
const site = (values = {}) => ({ id: 'site-1', company_id: COMPANY, customer_id: CUSTOMER, facility_id: FACILITY, ...values })
const ensure = (values = {}) => ensureFacilityMeteringPoint({ companyId: COMPANY, customerId: CUSTOMER, site: site(values) })

beforeEach(() => { io.db = createMemorySupabase() })

describe('N4: an anläggnings-ID is the metering point', () => {
  it('creates the point once', async () => {
    expect(await ensure()).toMatchObject({ status: 'created', blocker: null })
    expect(await ensure()).toMatchObject({ status: 'exists' })
    expect(io.db.rows('metering_points')).toMatchObject([{ meter_point_id: FACILITY, company_id: COMPANY, customer_id: CUSTOMER, site_id: 'site-1' }])
  })

  it('keeps a metering point staff has already registered', async () => {
    io.db.rows('metering_points').push({ id: 'mp', company_id: COMPANY, site_id: 'site-1', meter_point_id: 'EGET-ID' })
    expect(await ensure()).toMatchObject({ status: 'exists', meteringPointId: 'mp' })
    expect(io.db.rows('metering_points')).toHaveLength(1)
  })

  it('refuses an id that is not a Swedish facility id and says why', async () => {
    expect(await ensure({ facility_id: '735999100000000011' })).toMatchObject({ status: 'blocked', blocker: { code: 'facility_id_invalid' } })
    expect(io.db.rows('metering_points')).toEqual([])
  })

  it('needs no preparation when everything is there', () => {
    const facts = { grid_owner_id: 'g', grid_area_code: 'SYN', price_area_code: 'SE3' }
    expect(siteNeedsPreparation(site(facts), [{ id: 'mp', meter_point_id: FACILITY }])).toBe(false)
    expect(siteNeedsPreparation(site(facts), [])).toBe(true)
    expect(siteNeedsPreparation(site({ ...facts, facility_id: null, street: 'Exempelgatan 1', postal_code: '123 45', city: 'Ort' }), [])).toBe(true)
  })
})

describe('N5: "waiting for an answer" is only said when something was sent', () => {
  it.each([
    [{ status: 'manual_followup_required', metadata: { supplier_switch_blockers: [{ code: 'x', message: 'Fullmakt saknas.' }] } }, 'held'],
    [{ status: 'queued' }, 'not_sent'],
    [{ status: 'submitted', submitted_at: '2026-12-01' }, 'sent'],
  ])('%j -> %s', (request, state) => { expect(openSwitchProgress(request).state).toBe(state) })

  it('names the obstacle right after the registration', () => {
    expect(intakeNextStep({ state: 'needs_contract_or_poa', adminMessage: 'Granska.', blockers: [{ code: 'x', message: 'Fullmakt saknas.', source: 's' }] } as never))
      .toEqual({ status: 'action_needed', messages: ['Fullmakt saknas.'] })
    expect(intakeNextStep({ state: 'facility_lookup_waiting_response', adminMessage: '', blockers: [] } as never)?.status).toBe('waiting')
  })
})

describe('N22: a removed add-on stays removed', () => {
  const catalog = [{ id: 'a', label: 'Trygghet', amount: 10, unit: 'sek_month' }]
  it('tells an emptied field from a field that was never filled in', () => {
    expect(submittedOptionalFeeLines({ value: '', prefilledFromOfferId: 'offer', offerId: 'offer' })).toEqual([])
    expect(submittedOptionalFeeLines({ value: '', prefilledFromOfferId: null, offerId: 'offer' })).toBeNull()
    expect(submittedOptionalFeeLines({ value: '', prefilledFromOfferId: 'other', offerId: 'offer' })).toBeNull()
    expect(resolveIntakeOptionalFeeLines([], catalog)).toEqual([])
    expect(resolveIntakeOptionalFeeLines(null, catalog)).toEqual(catalog)
  })
  it('refuses a fee that cannot be read instead of dropping it', () => {
    expect(optionalFeeLinesError(submittedOptionalFeeLines({ value: 'Trygghet | tio | kr/mån', prefilledFromOfferId: null, offerId: null }))).toContain('Trygghet')
    expect(optionalFeeLinesError(submittedOptionalFeeLines({ value: 'Trygghet | 10,50 | kr/mån', prefilledFromOfferId: null, offerId: null }))).toBeNull()
  })
})

it('a customer created from a website application keeps the type and the wished start', () => {
  expect(websiteApplicationPayloadToIntakeRow({ customer: { first_name: 'Syntetisk' }, site: { start_type: 'switch' }, contract: { requested_start_date: '2027-02-01' } }))
    .toMatchObject({ intake_flow_type: 'switch', start_date: '2027-02-01' })
})
