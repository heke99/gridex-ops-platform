// Nätägarens svar söker på ediel_metering_point_id. Varje väg som skapar eller
// ändrar en mätpunkt ska sätta fältet, och fel kontrollsiffra ska stoppa direkt.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  writes: [] as string[],
  rpc: [] as Array<{ name: string; args: Record<string, unknown> }>,
  rpcResult: null as unknown,
}))

function client() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
    rpc: async (name: string, args: Row) => {
      db.rpc.push({ name, args })
      return { data: db.rpcResult, error: null }
    },
    from: (table: string) => {
      const filters: Array<(row: Row) => boolean> = []
      let change: Row | null = null
      let added: Row | null = null
      const run = () => {
        if (added) { (db.tables[table] ??= []).push(added); db.writes.push(`insert ${table}`); return [added] }
        const rows = (db.tables[table] ?? []).filter(row => filters.every(filter => filter(row)))
        if (change) { rows.forEach(row => Object.assign(row, change)); if (rows.length) db.writes.push(`update ${table}`) }
        return rows
      }
      const one = async () => ({ data: run()[0] ?? null, error: null })
      const chain: Record<string, unknown> = {
        or: () => { filters.push(row => row.company_id == null || row.company_id === COMPANY); return chain },
        select: () => chain, order: () => chain, limit: () => chain,
        eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return chain },
        is: (key: string, value: unknown) => { filters.push(row => (row[key] ?? null) === value); return chain },
        in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return chain },
        insert: (row: Row) => { added = { id: 'new', ...row }; return chain },
        update: (row: Row) => { change = row; return chain },
        maybeSingle: one, single: one,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(resolve),
      }
      return chain
    },
  }
}

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: client() }))
vi.mock('@/lib/customer-operations/customerProcessEvents', () => ({
  emitCustomerProcessEvent: vi.fn(), emitFacilityLookupCompletedEvent: vi.fn(),
}))
vi.mock('@/lib/customer-operations/customerProcessNextStepEngine', () => ({ evaluateAndRunNextCustomerStep: vi.fn() }))

import { normalizeVerifiedMeteringPointIdentity, upsertMeteringPoint } from '@/lib/customer-operations/automation.part-2'
import { canonicalIdempotencyKey, onboardCustomerGraph, type CanonicalOnboardingCommand } from '@/lib/customers/canonicalOnboarding'
import { sanitizePortalCompletionBlockedFlash } from '@/lib/customer-portal/completionFlash'
import { externalContractErrorFlash } from '@/lib/external-contracts/publicIntakeFlash'
import { completeFacilityLookup } from '@/lib/facility/facilityLookupWorkflow'
import { gridOwnerSwitchBlockerLabel } from '@/lib/grid-owners/switchBlockerLabel'
import { saveMeteringPoint } from '@/lib/masterdata/db'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import type { MeteringPointInput } from '@/lib/masterdata/validators'
import {
  changedIdProblem, edielMeteringPointId, edielMeteringPointIdChange, hasWrongCheckDigit,
  METERING_POINT_CHECK_DIGIT_MESSAGE, METERING_POINT_ID_IN_USE_MESSAGE,
} from '@/lib/metering/edielMeteringPointId'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import { isTaskLikelyResolved } from '@/lib/operations/taskResolution'
import { createTenantContext } from '@/lib/tenant/context'
import { websiteCheckDigitError } from '@/lib/website/meteringPointCheckDigit'

const GOOD = '735999000000000013'
const OTHER = '735999000000000020'
const WRONG = '735999000000000018'
const COMPANY = 'a4430000-0000-4000-8000-000000000001'

const points = () => db.tables.metering_points ?? []

beforeEach(() => { db.tables = {}; db.writes = []; db.rpc = []; db.rpcResult = null })

describe('regeln', () => {
  it('ger bara ett värde för arton siffror med rätt kontrollsiffra', () => {
    expect(edielMeteringPointId(' 735999 00000000 0013 ')).toBe(GOOD)
    expect(edielMeteringPointId(WRONG)).toBeNull()
    expect(edielMeteringPointId('ABC-123')).toBeNull()
    expect(edielMeteringPointId(GOOD, GOOD)).toBe(GOOD)
    expect(edielMeteringPointId(GOOD, OTHER)).toBeNull()
    expect(hasWrongCheckDigit(WRONG)).toBe(true)
    expect(hasWrongCheckDigit('ABC-123')).toBe(false)
  })
  it('fyller tomt fält men skriver bara över när id:t ändras', () => {
    expect(edielMeteringPointIdChange(GOOD)).toEqual({ ediel_metering_point_id: GOOD })
    expect(edielMeteringPointIdChange(GOOD, { meter_point_id: GOOD })).toEqual({ ediel_metering_point_id: GOOD })
    expect(edielMeteringPointIdChange(GOOD, { meter_point_id: GOOD, ediel_metering_point_id: OTHER })).toEqual({})
    expect(edielMeteringPointIdChange(OTHER, { meter_point_id: GOOD, ediel_metering_point_id: GOOD })).toEqual({ ediel_metering_point_id: OTHER })
    expect(edielMeteringPointIdChange('ABC-123', { meter_point_id: GOOD, ediel_metering_point_id: GOOD })).toEqual({ ediel_metering_point_id: null })
  })
  it('fältets fel gäller nytt eller ändrat id', () => {
    expect(changedIdProblem(WRONG)).toBe('Kontrollera mätpunkts-id. Sista siffran stämmer inte.')
    expect(changedIdProblem(WRONG, WRONG)).toBeNull()
    expect(changedIdProblem(GOOD)).toBeNull()
  })
})

describe('kundkortet', () => {
  const input = (values: Partial<MeteringPointInput>) => ({
    company_id: COMPANY, customer_id: 'c', site_id: 's', meter_point_id: GOOD, site_facility_id: null, ediel_reference: null,
    status: 'active', measurement_type: 'consumption', reading_frequency: 'hourly', grid_owner_id: null, price_area_code: null,
    start_date: null, end_date: null, is_settlement_relevant: true, ...values,
  }) as MeteringPointInput
  const save = (values: Partial<MeteringPointInput>) => saveMeteringPoint(client() as never, input(values))

  it('sätter fältet på en ny mätpunkt', async () => {
    await save({})
    expect(points()[0]).toMatchObject({ meter_point_id: GOOD, ediel_metering_point_id: GOOD })
  })
  it('sparar inget när ett nytt id har fel kontrollsiffra', async () => {
    await expect(save({ meter_point_id: WRONG })).rejects.toThrow(METERING_POINT_CHECK_DIGIT_MESSAGE)
    expect(db.writes).toEqual([])
  })
  it('fyller ett tomt fält när en befintlig mätpunkt sparas', async () => {
    db.tables.metering_points = [{ id: 'p', company_id: COMPANY, meter_point_id: GOOD, ediel_metering_point_id: null }]
    await save({ id: 'p' })
    expect(points()[0].ediel_metering_point_id).toBe(GOOD)
  })
  it('låter en mätpunkt med fel siffra sparas med andra ändringar', async () => {
    db.tables.metering_points = [{ id: 'p', company_id: COMPANY, meter_point_id: WRONG, status: 'draft' }]
    await save({ id: 'p', meter_point_id: WRONG })
    expect(points()[0]).toMatchObject({ status: 'active', meter_point_id: WRONG })
    expect(points()[0].ediel_metering_point_id).toBeUndefined()
  })
  it('byter inte id medan ett byte pågår', async () => {
    db.tables.metering_points = [{ id: 'p', company_id: COMPANY, meter_point_id: GOOD, ediel_metering_point_id: GOOD }]
    db.tables.supplier_switch_requests = [{ id: 'sw', company_id: COMPANY, metering_point_id: 'p', status: 'submitted' }]
    await expect(save({ id: 'p', meter_point_id: OTHER })).rejects.toThrow(METERING_POINT_ID_IN_USE_MESSAGE)
    expect(db.writes).toEqual([])
    db.tables.supplier_switch_requests[0].status = 'completed'
    await save({ id: 'p', meter_point_id: OTHER })
    expect(points()[0]).toMatchObject({ meter_point_id: OTHER, ediel_metering_point_id: OTHER })
  })
})

describe('kundintag, import, hemsida och extern ansökan', () => {
  const run = (channel: CanonicalOnboardingCommand['channel'], id: string, extra: Partial<CanonicalOnboardingCommand> = {}) =>
    onboardCustomerGraph({
      company_id: COMPANY, channel, idempotency_key: canonicalIdempotencyKey({ channel, companyId: COMPANY, sourceId: 'x' }),
      customer: { full_name: 'Test' }, site: { facility_id: id }, metering_point: { meter_point_id: id, metering_point_id: id }, ...extra,
    }, createTenantContext({ companyId: COMPANY, actorType: 'system', actorId: 'test', sourceChannel: 'test' } as never))
  const committed = (created: boolean) => ({
    ok: true, code: 'customer_onboarding_committed', operation_id: 'o', customer_id: 'c', customer_number: '1',
    created_new_customer: created, metering_point_id: 'p', application_id: 'a',
  })

  it.each(['admin', 'import', 'website', 'external_contract', 'api', 'repair'] as const)('%s sätter fältet', async channel => {
    db.rpcResult = committed(true)
    await run(channel, GOOD)
    expect((db.rpc[0].args.p_command as Row).metering_point).toMatchObject({ ediel_metering_point_id: GOOD })
  })
  it.each(['admin', 'import', 'website', 'external_contract', 'api', 'repair'] as const)('%s stoppar fel siffra före skrivning', async channel => {
    await expect(run(channel, WRONG)).rejects.toThrow(METERING_POINT_CHECK_DIGIT_MESSAGE)
    expect(db.rpc).toEqual([])
  })
  it('fyller en befintlig mätpunkt utan att skriva över ett sparat värde', async () => {
    db.rpcResult = committed(false)
    db.tables.metering_points = [{ id: 'p', company_id: COMPANY, ediel_metering_point_id: null }]
    await run('admin', GOOD, { update_existing: true })
    expect((db.rpc[0].args.p_command as Row).metering_point).not.toHaveProperty('ediel_metering_point_id')
    expect(points()[0].ediel_metering_point_id).toBe(GOOD)
    points()[0].ediel_metering_point_id = OTHER
    await run('admin', GOOD, { update_existing: true })
    expect(points()[0].ediel_metering_point_id).toBe(OTHER)
  })
  it('ändrar inte ett meddelande från marknaden', async () => {
    db.rpcResult = { ...committed(true), site_id: 's' }
    await run('ediel_inbound', WRONG)
    expect((db.rpc[0].args.p_command as Row).metering_point).not.toHaveProperty('ediel_metering_point_id')
  })
  it('hemsidans API pekar ut fältet', () => {
    expect(websiteCheckDigitError({ metering_point: { meter_point_id: WRONG } }))
      .toMatchObject({ message: METERING_POINT_CHECK_DIGIT_MESSAGE, field: 'metering_point.meter_point_id', status: 422 })
    expect(websiteCheckDigitError({ site: { facility_id: GOOD } })).toBeNull()
  })
  it('portalen och avtalsformuläret visar felet i klartext', () => {
    expect(sanitizePortalCompletionBlockedFlash(METERING_POINT_CHECK_DIGIT_MESSAGE)).toBe(METERING_POINT_CHECK_DIGIT_MESSAGE)
    expect(externalContractErrorFlash(new Error(METERING_POINT_CHECK_DIGIT_MESSAGE))).toBe(METERING_POINT_CHECK_DIGIT_MESSAGE)
  })
})

describe('ärenden', () => {
  const upsert = () => upsertMeteringPoint({
    companyId: COMPANY, customerId: 'c', siteId: 's', meterPointId: GOOD, facilityId: GOOD,
    gridOwnerId: null, priceAreaCode: null, gridAreaCode: null,
  })
  it('nätägarens uppgifter sätter fältet på ny och befintlig mätpunkt', async () => {
    await upsert()
    expect(points()[0].ediel_metering_point_id).toBe(GOOD)
    points()[0].ediel_metering_point_id = null
    await upsert()
    expect(points()).toHaveLength(1)
    expect(points()[0].ediel_metering_point_id).toBe(GOOD)
    points()[0].ediel_metering_point_id = OTHER
    await upsert()
    expect(points()[0].ediel_metering_point_id).toBe(OTHER)
  })

  const lookup = (id: string) => completeFacilityLookup({
    companyId: COMPANY, requestId: 'r', source: 'manual', facilityId: id, meteringPointId: id, triggerNextStep: false,
  })
  beforeEach(() => {
    db.tables.grid_owner_information_requests = [{ id: 'r', company_id: COMPANY, customer_id: 'c', customer_site_id: 's', request_type: 'facility_lookup' }]
  })
  it('ett manuellt svar sätter fältet på den sparade mätpunkten', async () => {
    db.tables.metering_points = [{ id: 'p', company_id: COMPANY, meter_point_id: GOOD }]
    db.rpcResult = { ok: true, requestId: 'r', customerId: 'c', customerSiteId: 's', meteringPointRecordId: 'p' }
    await lookup(GOOD)
    expect(points()[0].ediel_metering_point_id).toBe(GOOD)
  })
  it('ett manuellt svar med fel siffra sparas inte', async () => {
    await expect(lookup(WRONG)).rejects.toThrow(METERING_POINT_CHECK_DIGIT_MESSAGE)
    expect(db.rpc).toEqual([])
  })
})

describe('byte förbereds automatiskt', () => {
  const prepare = (stored: string | null, reference: string) => {
    db.tables.metering_points = [{ id: 'p', company_id: COMPANY, customer_id: 'c', site_id: 's', meter_point_id: '',
      ediel_metering_point_id: stored, ediel_reference: reference, verification_status: 'verified' }]
    return normalizeVerifiedMeteringPointIdentity({ companyId: COMPANY, point: { ...points()[0] } as unknown as MeteringPointRow })
  }
  it.each([['en egen referens', 'REF-1'], ['ett annat giltigt nummer', OTHER]])('%s ändrar inte ett sparat Ediel-id', async (_, reference) => {
    await prepare(GOOD, reference)
    expect(points()[0]).toMatchObject({ meter_point_id: reference, ediel_metering_point_id: GOOD })
  })
  it('ett tomt fält fylls', async () => {
    await prepare(null, GOOD)
    expect(points()[0]).toMatchObject({ meter_point_id: GOOD, ediel_metering_point_id: GOOD })
  })
})

describe('nytt byte', () => {
  const site = { id: 's', customer_id: 'c', company_id: COMPANY } as CustomerSiteRow
  const point = (id: string) => ({ id: 'p', company_id: COMPANY, site_id: 's', customer_id: 'c', meter_point_id: id, status: 'active' }) as MeteringPointRow
  const issue = (id: string) => evaluateSiteSwitchReadiness({ site, meteringPoints: [point(id)], powersOfAttorney: [] })
    .issues.find(item => item.code === 'meter_point_id_missing')
  it('stoppas i klartext när ett befintligt id har fel siffra', () => {
    expect(issue(WRONG)).toMatchObject({ title: METERING_POINT_CHECK_DIGIT_MESSAGE, description: METERING_POINT_CHECK_DIGIT_MESSAGE, priority: 'critical' })
    expect(issue(GOOD)).toBeUndefined()
  })
  it('uppgiften ligger kvar tills id:t är rätt', () => {
    const task = { task_type: 'meter_point_id_missing', site_id: 's', customer_id: 'c' } as never
    const resolved = (id: string) => isTaskLikelyResolved({ task, sites: [site], meteringPoints: [point(id)], powersOfAttorney: [] } as never)
    expect(resolved(WRONG)).toBe(false)
    expect(resolved(GOOD)).toBe(true)
  })
  it('säger testläge när nätägaren är verifierad', async () => {
    db.tables.grid_owners = [{ id: 'g', company_id: null }, { id: 'annan', company_id: 'annat-bolag' }]
    const label = (gridOwnerId: string, switchHold?: 'company_test' | 'company_production_inactive', verificationStatus: 'verified' | 'needs_route' = 'verified') =>
      gridOwnerSwitchBlockerLabel({ verificationStatus, switchHold }, COMPANY, gridOwnerId)
    expect(await label('g', 'company_test')).toBe('produktionsläge (bolaget är i testläge, nätägaren är verifierad)')
    expect(await label('g', 'company_production_inactive')).toContain('aktiv Ediel-produktion')
    expect(await label('g')).toBe('verifierad nätägare')
    expect(await label('g', 'company_test', 'needs_route')).toBe('verifierad nätägare')
    expect(await label('annan', 'company_test')).toBe('verifierad nätägare')
    expect(await gridOwnerSwitchBlockerLabel(null, COMPANY, null)).toBe('verifierad nätägare')
  })
})
