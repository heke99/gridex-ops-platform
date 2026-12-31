import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import type { PowerOfAttorneyRow, SupplierSwitchRequestRow } from '@/lib/operations/types'

const io = vi.hoisted(() => ({
  permission: vi.fn(), snapshot: vi.fn(), initial: vi.fn(), queue: vi.fn(), tasks: vi.fn(), genericTasks: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: io.permission,
  isPlatformAdminContext: (access: { isPlatformAdmin: boolean }) => access.isPlatformAdmin,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => ({ insert: async () => ({ error: null }) }) } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => db() }))
vi.mock('@/lib/operations/db', () => ({
  getSupplierSwitchRequestById: async () => request,
  findCustomerSiteById: async () => site,
  listMeteringPointsForSite: async () => [otherPoint, point],
  listPowersOfAttorneyByCustomerId: async () => [otherPoa, poa],
  updateSupplierSwitchValidationSnapshot: io.snapshot,
  createSupplierSwitchEvent: vi.fn(),
  syncCustomerOperationsForCustomer: io.genericTasks,
  syncOperationTasksFromReadiness: io.tasks,
}))
vi.mock('@/app/admin/cis/actions', () => ({ queueSupplierSwitchOutboundAction: io.queue }))
vi.mock('@/app/admin/customers/[id]/switch-actions', () => ({ prepareInitialSwitchEdielFromCustomerAction: io.initial }))
vi.mock('@/app/admin/ediel/actions', () => ({ prepareSwitchZ03Action: vi.fn() }))
vi.mock('@/components/admin/CustomerName', () => ({ default: () => 'Testkund' }))
vi.mock('@/lib/http/apiError', async original => ({ ...await original<Record<string, unknown>>(), traceApiError: vi.fn() }))

import { validateSupplierSwitchBeforeProcessingAction } from '@/app/admin/operations/actions'
import SupplierSwitchBusinessView from '@/components/admin/customers/SupplierSwitchBusinessView'
import * as prepare from '@/app/admin/operations/switches/prepare-outbound-action'
import type { OutboundRequestRow } from '@/lib/cis/types'
import { evaluateSignedSwitchReadiness, evaluateSwitchRequestReadiness, switchPreparation } from '@/lib/operations/switchRequestReadiness'
import { signedSwitchStart } from '@/lib/operations/switchStartIntent'

const today = new Date('2027-01-03T10:00:00Z')
const selected = '2027-02-25'
const identity = { company_id: 'company', customer_id: 'customer' }
const site = { ...identity, id: 'site', move_in_date: null, current_supplier_unknown: true } as CustomerSiteRow
const point = {
  ...identity, id: 'point', site_id: site.id, meter_point_id: '735999000000000001', status: 'active',
  grid_owner_id: 'grid', grid_area_code: 'AAA', price_area_code: 'SE3',
} as MeteringPointRow
const otherPoint = { ...point, id: 'other-point' }
const contract = {
  ...identity, id: 'contract', site_id: site.id, metering_point_id: point.id, status: 'signed',
  requested_start_mode: 'specific_date', requested_start_date: selected,
}
const request = {
  ...identity, id: 'switch', site_id: site.id, customer_site_id: site.id, metering_point_id: point.id,
  contract_id: contract.id, customer_contract_id: contract.id, request_type: 'switch', status: 'queued',
  requested_start_date: selected, power_of_attorney_id: 'poa',
} as SupplierSwitchRequestRow
const outbound = {
  ...identity, id: 'queue', source_id: request.id, site_id: site.id, metering_point_id: point.id,
  source_type: 'supplier_switch_request', request_type: 'supplier_switch', status: 'queued', attempts_count: 0, sent_at: null,
} as OutboundRequestRow
const poa = {
  ...identity, id: 'poa', site_id: site.id, contract_id: contract.id, metering_point_id: point.id,
  scope: 'supplier_switch', signed_scope_snapshot: ['supplier_switch'], status: 'signed',
  signed_at: '2026-12-01', created_at: '2026-12-01',
} as PowerOfAttorneyRow & { contract_id: string; metering_point_id: string }
const otherPoa = { ...poa, id: 'other-poa', contract_id: 'other-contract', metering_point_id: otherPoint.id, created_at: '2026-12-02' }
const input = { request, site, meteringPoints: [otherPoint, point], powersOfAttorney: [otherPoa, poa], now: today }

function db(row: Record<string, unknown> | null = contract) {
  return {
    auth: { getUser: async () => ({ data: { user: { id: 'user' } } }) },
    from: (table: string) => {
      expect(table).toBe('customer_contracts')
      const filters = new Map<string, string>()
      const query = {
        select: () => query,
        eq: (key: string, value: string) => { filters.set(key, value); return query },
        or: () => query,
        maybeSingle: async () => {
          expect(Object.fromEntries(filters)).toEqual({ ...identity, id: contract.id, status: 'signed' })
          return { data: row, error: null }
        },
      }
      return query
    },
  } as unknown as SupabaseClient
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('React', React)
  io.permission.mockResolvedValue({ companyId: identity.company_id, userId: 'user', isPlatformAdmin: false })
  io.snapshot.mockResolvedValue(request)
})

afterEach(() => { vi.unstubAllGlobals() })

describe('Inkommande byte i handläggarens ärende', () => {
  it('Kontrollera uppgifter sparar exakt punkt och fullmakt utan att skapa en inflyttningsuppgift', async () => {
    vi.useFakeTimers({ now: today })
    try {
      const form = new FormData()
      form.set('request_id', request.id)
      await validateSupplierSwitchBeforeProcessingAction(form)
      expect(io.permission).toHaveBeenCalledWith(['masterdata.write'])
      expect(io.snapshot.mock.calls[0][1].validationSnapshot).toMatchObject({
        matchedMeteringPointId: point.id, latestPowerOfAttorneyId: poa.id, isReady: true, issueCodes: [],
      })
      expect(io.tasks).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ isReady: true, issues: [] }), identity.company_id)
      expect(io.genericTasks).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })

  it.each([{ companyId: 'other', userId: 'user' }, { companyId: 'company', userId: 'other' }])(
    'Kontrollera uppgifter lämnar ärendet oförändrat vid annan aktör eller annat valt bolag (%#)', async access => {
      io.permission.mockResolvedValueOnce({ ...access, isPlatformAdmin: false })
      const form = new FormData()
      form.set('request_id', request.id)
      const expected = access.userId === 'user' ? 'Leverantörsbytet hittades inte' : 'Unauthorized'
      await expect(validateSupplierSwitchBeforeProcessingAction(form)).rejects.toThrow(expected)
      expect(io.snapshot).not.toHaveBeenCalled()
      expect(io.tasks).not.toHaveBeenCalled()
    },
  )

  it('visar förberedelse för köad begäran utan meddelande', async () => {
    const { readiness } = await evaluateSwitchRequestReadiness(db(), input)
    const html = renderToStaticMarkup(React.createElement(SupplierSwitchBusinessView, {
      request, readiness, site, gridOwner: null, retrySelection: null, activation: null,
      outboundRequest: outbound, preparation: switchPreparation(request, outbound), recalculatedDate: null, stage: 'awaiting_dispatch',
      canManage: false, canActivate: false, canQueue: true,
    }))
    expect(html).toMatch(/Anmäl (?:leverantörsbyte|inflyttning)<\/button>/)
    expect(html).toContain('name="switch_request_id" value="switch"')
    expect(html).not.toContain('Begäran är förberedd')
  })

  it('förbereder första meddelandet i stället för en ny köpost och behåller medlemskapsfelet', async () => {
    const form = new FormData()
    form.set('switch_request_id', request.id)
    io.initial.mockRejectedValueOnce(Error('Forbidden'))
    const result = await prepare.prepareInitialSwitchOutboundAction(null, form)
    expect(io.initial).toHaveBeenCalledWith(form)
    expect(io.queue).not.toHaveBeenCalled()
    expect(result?.error).toContain('aktivt medlemskap')
  })
})

describe('Samma styrkta uppgifter i kundkort, vy och server', () => {
  it('väljer rätt mätpunkt och rätt fullmakt för avtalet när det finns flera på anläggningen', async () => {
    const intent = await signedSwitchStart(db(), {
      companyId: identity.company_id, customerId: identity.customer_id, siteId: site.id, pointId: point.id, contractId: contract.id,
    })
    if (!intent) throw new Error('Det signerade avtalet saknas.')
    const intake = evaluateSignedSwitchReadiness({ ...input, intent, pointId: point.id })
    const { readiness, plan, contractId } = await evaluateSwitchRequestReadiness(db(), input)
    expect(readiness).toEqual(intake)
    expect(readiness).toMatchObject({ isReady: true, candidateMeteringPointId: point.id, latestPowerOfAttorneyId: poa.id })
    expect(plan?.date).toBe(selected)
    expect(contractId).toBe(contract.id)
    expect(site.move_in_date).toBeNull()
  })

  it.each([
    { contract_id: null, customer_contract_id: null },
    { customer_contract_id: 'other-contract' },
    { company_id: 'other' },
    { customer_id: 'other' },
    { customer_site_id: 'other' },
  ])('lånar aldrig avtal från annat ärende vid %o', async change => {
    const { readiness, plan } = await evaluateSwitchRequestReadiness(db(), { ...input, request: { ...request, ...change } })
    expect(plan).toBeNull()
    expect(readiness.isReady).toBe(false)
    expect(readiness.issues[0].code).toBe('switch_contract_missing')
    expect(readiness.issues.map(i => i.code)).not.toContain('move_in_date_missing')
  })

  it.each([null, { ...contract, status: 'draft' }, { ...contract, site_id: 'other' },
    { ...contract, customer_id: 'other' }, { ...contract, metering_point_id: otherPoint.id }, { ...contract, id: 'other-contract' },
  ])('underkänner saknat eller felbundet avtal även om historiskt inflyttningsdatum finns (%#)', async row => {
    const { readiness } = await evaluateSwitchRequestReadiness(db(row), { ...input, site: { ...site, move_in_date: '2021-06-02' } })
    expect(readiness.isReady).toBe(false)
    expect(readiness.issues[0].code).toBe('switch_contract_missing')
  })

  it.each([
    [{ ...otherPoa }, 'power_of_attorney_missing'],
    [{ ...poa, metering_point_id: otherPoint.id }, 'power_of_attorney_missing'],
    [{ ...poa, signed_scope_snapshot: ['facility_information_lookup'] }, 'power_of_attorney_missing'],
    [{ ...poa, company_id: 'other-company' }, 'power_of_attorney_missing'],
    [{ ...poa, valid_to: '2026-12-30' }, 'power_of_attorney_not_signed'],
    [{ ...poa, accepted_at: '2027-01-03T10:00:01Z' }, 'power_of_attorney_not_signed'],
    [{ ...poa, signed_at: null }, 'power_of_attorney_not_signed'],
    [{ ...poa, revoked_at: '2027-01-02' }, 'power_of_attorney_not_signed'],
  ] as const)('kräver rätt omfattning och giltig fullmakt (%#)', async (power, code) => {
    const { readiness } = await evaluateSwitchRequestReadiness(db(), { ...input, powersOfAttorney: [power] })
    expect(readiness.isReady).toBe(false)
    expect(readiness.issues.map(i => i.code)).toContain(code)
  })

  it('ersätter inte en felaktig referens i ärendet med en annan giltig fullmakt', async () => {
    const { readiness } = await evaluateSwitchRequestReadiness(db(), { ...input, request: { ...request, power_of_attorney_id: otherPoa.id } })
    expect(readiness.isReady).toBe(false)
    expect(readiness.issues[0].code).toBe('power_of_attorney_missing')
  })

  it('en nyare återkallelse för samma avtal gäller framför tidigare giltig fullmakt', async () => {
    const revoked = { ...poa, id: 'revoked', created_at: '2027-01-01', status: 'revoked' as const }
    const { readiness } = await evaluateSwitchRequestReadiness(db(), { ...input, powersOfAttorney: [poa, revoked] })
    expect(readiness).toMatchObject({ isReady: false, latestPowerOfAttorneyId: revoked.id })
  })

  it.each([[], [otherPoint], [{ ...point, customer_id: 'other' }], [{ ...point, company_id: 'other' }],
    [{ ...point, customer_site_id: 'other' }]].map(points => ({ points })))('ersätter inte ärendets mätpunkt (%#)', async ({ points }) => {
    const { readiness } = await evaluateSwitchRequestReadiness(db(), { ...input, meteringPoints: points })
    expect(readiness.candidateMeteringPointId).toBeNull()
    expect(readiness.issues.map(i => i.code)).toContain('metering_point_missing')
  })

  it('inflytt kräver fortfarande inflyttningsdatum', async () => {
    const move = { ...input, request: { ...request, request_type: 'move_in' as const } }
    const { readiness } = await evaluateSwitchRequestReadiness(db(), move)
    expect(readiness.issues.map(i => i.code)).toContain('move_in_date_missing')
    expect((await evaluateSwitchRequestReadiness(db(), { ...move, site: { ...site, move_in_date: selected } })).readiness.isReady).toBe(true)
  })

  it('snarast räknas om vid svensk midnatt men valt datum flyttas inte', async () => {
    const date = '2027-01-17'
    const expired = { ...input, now: new Date('2027-01-03T23:01:00Z'), request: { ...request, requested_start_date: date } }
    const chosen = await evaluateSwitchRequestReadiness(db({ ...contract, requested_start_date: date }), expired)
    expect(chosen.plan).toMatchObject({ date, review: { code: 'supplier_switch_send_window_expired' } })
    expect(chosen.readiness.issues[0].code).toBe('switch_start_date_invalid')
    const asap = await evaluateSwitchRequestReadiness(db({ ...contract, requested_start_date: date, requested_start_mode: 'earliest_possible' }), expired)
    expect(asap.plan).toMatchObject({ date: '2027-01-18', review: null })
    expect(asap.readiness.isReady).toBe(true)
    expect(expired.request.requested_start_date).toBe(date)
  })

  it.each([null, '2027-02-31', '2027-02-28'])('tar inte ett saknat eller avvikande datum (%s)', async requested_start_date => {
    const { readiness } = await evaluateSwitchRequestReadiness(db({ ...contract, requested_start_date }), input)
    expect(readiness.isReady).toBe(false)
    expect(readiness.issues[0].code).toBe('switch_start_date_invalid')
  })

  it.each([
    ['2027-01-03', '2027-01-22'], ['2027-01-18', '2027-01-02'], ['2027-01-18', '2027-01-22'],
  ])('snarast med avvikande ärendedatum %s och avtalsdatum %s får inte flyttas utan stöd', async (stored, agreed) => {
    const { readiness } = await evaluateSwitchRequestReadiness(db({
      ...contract, requested_start_mode: 'earliest_possible', requested_start_date: agreed,
    }), { ...input, request: { ...request, requested_start_date: stored } })
    expect(readiness.isReady).toBe(false)
    expect(readiness.issues[0].code).toBe('switch_start_date_invalid')
  })

  it('begär inte ett nytt kunddatum på ett redan förberett meddelande', async () => {
    const { readiness, plan } = await evaluateSwitchRequestReadiness(db(), {
      ...input, request: { ...request, status: 'prepared', outbound_z03_message_id: 'message' }, now: new Date('2027-02-25'),
    })
    expect(readiness.isReady).toBe(true)
    expect(plan).toBeNull()
  })

  it('behåller stopp efter försök, spärr, svar, annat flöde eller befintligt meddelande', () => {
    expect(switchPreparation(request, null).initial).toBe(true)
    expect(switchPreparation(request, outbound)).toMatchObject({ initial: true, queuedOnly: true, hasMessage: false })
    expect(switchPreparation({ ...request, outbound_z03_message_id: 'message' }, outbound)).toMatchObject({ initial: false, queuedOnly: false, hasMessage: true })
    expect(switchPreparation(request, outbound, true).initial).toBe(false)
    for (const change of [{ lifecycle_blocked: true }, { paused_at: '2027-01-02' }, { inbound_z04_message_id: 'z04' },
      { status: 'manual_followup_required' as const }, { status: 'submitted' as const }, { prodat_reason: 'Z25' }, { z03_variant: 'LK' }]) {
      expect(switchPreparation({ ...request, ...change }, outbound).initial).toBe(false)
    }
    for (const change of [{ attempts_count: 1 }, { company_id: 'other' }, { metering_point_id: 'other' },
      { status: 'failed' as const }, { sent_at: '2027-01-02' }, { response_payload: { edielMessageId: 'message' } }]) {
      expect(switchPreparation(request, { ...outbound, ...change }).initial).toBe(false)
    }
  })
})
