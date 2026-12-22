// Samlad åtgärdsplan 2026-12-19, avsnitt 8.1 och 13 (2v): utan uttrycklig
// begäran om tidig start vid signeringen börjar leveransen till en konsument
// eller enskild firma tidigast dagen efter ångerfristens sista dag. Med begäran
// gäller kundens datum; ett aktiebolag påverkas inte. The canonical creator
// createSupplierSwitchRequest is called with an in-memory, company-filtering
// stand-in for the service client; the signing day 2026-12-11 has day 14 on
// juldagen, so the last withdrawal day is moved to Monday 2026-12-28.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'

type Row = Record<string, unknown>
const store = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, failTable: null as string | null, reads: [] as Array<{ table: string; filters: string[] }> }))

function splitTopLevel(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let current = ''
  for (const char of text) {
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    if (char === ',' && depth === 0) { parts.push(current); current = ''; continue }
    current += char
  }
  if (current) parts.push(current)
  return parts
}

function orPredicate(text: string): (row: Row) => boolean {
  const items = splitTopLevel(text).map((item): ((row: Row) => boolean) => {
    const nested = /^and\((.*)\)$/.exec(item)
    if (nested) {
      const parts = splitTopLevel(nested[1]).map(orPredicate)
      return row => parts.every(part => part(row))
    }
    const [name, op, ...rest] = item.split('.')
    const value = rest.join('.')
    if (op === 'is' && value === 'null') return row => row[name] == null
    if (op === 'eq') return row => String(row[name]) === value
    throw new Error(`unsupported or filter ${item}`)
  })
  return row => items.some(item => item(row))
}

function from(table: string) {
  const predicates: Array<(row: Row) => boolean> = []
  const filters: string[] = []
  store.reads.push({ table, filters })
  let single = false
  const run = () => {
    if (store.failTable === table) return { data: null, error: { message: 'synthetic read failure' } }
    const rows = (store.tables[table] ?? []).filter(row => predicates.every(predicate => predicate(row)))
    return { data: single ? rows[0] ?? null : rows, error: null }
  }
  const query: Record<string, unknown> = {
    select: () => query,
    eq: (name: string, value: unknown) => { filters.push(`${name}=${String(value)}`); predicates.push(row => row[name] === value); return query },
    in: (name: string, values: unknown[]) => { predicates.push(row => values.includes(row[name])); return query },
    or: (text: string) => { predicates.push(orPredicate(text)); return query },
    order: () => query,
    limit: () => query,
    maybeSingle: async () => { single = true; return run() },
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
  }
  return query
}

const servicePort = vi.hoisted(() => ({ event: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from,
    rpc: async (name: string) => {
      if (name === 'gridex_manual_supplier_start_floor_v1') return { data: null, error: null }
      if (name === 'gridex_supply_start_after_other_customer_v1') return { data: { open: false, earliestStartDate: null }, error: null }
      throw new Error(`undeclared service rpc ${name}`)
    },
  },
}))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: servicePort.event }))

import { createSupplierSwitchRequest } from '@/lib/operations/db.part-2'
import { calculateEarliestSwitchStartDate } from '@/lib/operations/switchStartDate'
import {
  EARLY_START_EVIDENCE_TYPE,
} from '@/lib/customer-legal/portalWithdrawal'
import {
  holdSupplyStartUntilWithdrawalEnds,
  resolveSupplyStartWithdrawalFloor,
  SUPPLY_START_WITHDRAWAL_CHECK_UNAVAILABLE,
} from '@/lib/customer-operations/supplyStartWithdrawalHold'

const A = '20000000-0000-4000-8000-00000000000a'
const B = '20000000-0000-4000-8000-00000000000b'
const consumer = '20000000-0000-4000-8000-000000000001'
const soleTrader = '20000000-0000-4000-8000-000000000002'
const limitedCompany = '20000000-0000-4000-8000-000000000003'
const siteId = '20000000-0000-4000-8000-000000000010'
const pointId = '20000000-0000-4000-8000-000000000011'
const contractId = '20000000-0000-4000-8000-000000000020'
const attempt = '20000000-0000-4000-8000-000000000030'
const SIGNED_AT = '2026-12-11T09:00:00.000Z'

function seed(customerId: string, patch: { earlyStart?: boolean; evidenceCompany?: string; contract?: Row } = {}) {
  store.tables = {
    customers: [
      { id: consumer, company_id: A, customer_type: 'private', org_number: null },
      { id: soleTrader, company_id: A, customer_type: 'business', org_number: '19800101-1234' },
      { id: limitedCompany, company_id: A, customer_type: 'business', org_number: '556677-8899' },
    ],
    customer_contracts: [{
      id: contractId, company_id: A, customer_id: customerId, status: 'signed', site_id: siteId, customer_site_id: siteId,
      signed_at: SIGNED_AT, withdrawal_deadline_at: null, metadata: { signature_request_id: attempt }, ...patch.contract,
    }],
    customer_contract_evidence: patch.earlyStart === undefined ? [] : [{
      company_id: patch.evidenceCompany ?? A, customer_contract_id: contractId, evidence_type: EARLY_START_EVIDENCE_TYPE,
      captured_at: '2026-12-11T08:59:00.000Z',
      evidence_snapshot: { signature_request_id: attempt, contract_id: contractId, company_id: A, requested: patch.earlyStart, text_version: 'synthetic' },
    }],
  }
}

function site(customerId: string, patch: Row = {}): CustomerSiteRow {
  return {
    id: siteId, customer_id: customerId, company_id: A, site_name: 'Syntetisk anläggning', facility_id: '735999100000000001',
    site_type: 'consumption', status: 'active', grid_owner_id: null, price_area_code: null, move_in_date: null,
    current_supplier_name: 'Syntetisk tidigare leverantör', current_supplier_org_number: null,
    current_supplier_contract_end_date: null, current_supplier_notice_period: null, current_supplier_response_status: null,
    created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...patch,
  } as unknown as CustomerSiteRow
}

function point(customerId: string): MeteringPointRow {
  return {
    id: pointId, company_id: A, customer_id: customerId, site_id: siteId, customer_site_id: siteId,
    meter_point_id: '735999100000000001', status: 'active',
  } as unknown as MeteringPointRow
}

function caller(currentSite: CustomerSiteRow) {
  const writes: Row[] = []
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: '20000000-0000-4000-8000-000000000099' } }, error: null }) },
    from(table: string) {
      const result = () => {
        if (table === 'electricity_suppliers') return { data: { id: 'own', name: 'Syntetiskt elbolag', company_id: A, org_number: null }, error: null }
        if (table === 'customer_sites') return { data: currentSite, error: null }
        if (table === 'customer_lifecycle_decisions' || table === 'customer_operation_tasks') return { data: [], error: null }
        throw new Error(`undeclared caller table ${table}`)
      }
      const query: Record<string, unknown> = {
        select: () => query, eq: () => query, in: () => query, or: () => query, order: () => query, limit: () => query,
        maybeSingle: async () => result(),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
      }
      return query
    },
    async rpc(name: string, args: Row) {
      if (name !== 'gridex_create_supplier_switch_v1') throw new Error(`undeclared caller rpc ${name}`)
      writes.push(args)
      return { data: { request: { id: 'created-switch', ...(args.p_request as Row) } }, error: null }
    },
  } as unknown as SupabaseClient
  return { client, writes }
}

async function create(customerId: string, options: { requestedStartDate?: string | null; requestType?: 'switch' | 'move_in'; site?: Row; contractId?: string | null } = {}) {
  const currentSite = site(customerId, options.site)
  const db = caller(currentSite)
  const request = await createSupplierSwitchRequest(db.client, {
    companyId: A, site: currentSite, meteringPoint: point(customerId), requestType: options.requestType ?? 'switch',
    requestedStartDate: options.requestedStartDate === undefined ? '2026-12-26' : options.requestedStartDate,
    contractId: options.contractId === undefined ? contractId : options.contractId,
    readiness: { customerId, siteId, siteName: 'Syntetisk anläggning', candidateMeteringPointId: pointId, latestPowerOfAttorneyId: null, isReady: true, issues: [] },
  })
  return { request: request as unknown as Row, payload: db.writes[0]?.p_request as Row }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-11T12:00:00.000Z'))
  store.failTable = null
  store.reads = []
  servicePort.event.mockReset()
})
afterEach(() => vi.useRealTimers())

describe('the start-date calculation knows the withdrawal floor', () => {
  it('moves a requested start inside the period to the day after it and says why', () => {
    const result = calculateEarliestSwitchStartDate({
      requestType: 'switch', requestedStartDate: '2026-12-26', today: '2026-12-11', marketLeadDays: 14, withdrawalEarliestStartDate: '2026-12-29',
    })
    expect(result).toMatchObject({ effectiveStartDate: '2026-12-29', earliestValidStartDate: '2026-12-29', requestedTooEarly: true, requestedHonored: false })
    expect(result.floors).toContainEqual({ source: 'withdrawal_period', date: '2026-12-29' })
    expect(result.reason).toMatch(/ångerfrist/)
  })

  it('also holds a move-in, which otherwise starts on the move-in day', () => {
    const result = calculateEarliestSwitchStartDate({
      requestType: 'move_in', moveInDate: '2026-12-15', today: '2026-12-11', withdrawalEarliestStartDate: '2026-12-29',
    })
    expect(result.effectiveStartDate).toBe('2026-12-29')
  })

  it('leaves a later requested day alone', () => {
    expect(calculateEarliestSwitchStartDate({
      requestType: 'switch', requestedStartDate: '2027-01-15', today: '2026-12-11', withdrawalEarliestStartDate: '2026-12-29',
    })).toMatchObject({ effectiveStartDate: '2027-01-15', requestedHonored: true })
  })

  it('moves only when the start is before the floor', () => {
    expect(holdSupplyStartUntilWithdrawalEnds('2026-12-20', { earliestStartDay: '2026-12-29' })).toEqual({ startDate: '2026-12-29', moved: true })
    expect(holdSupplyStartUntilWithdrawalEnds(null, { earliestStartDay: '2026-12-29' })).toEqual({ startDate: '2026-12-29', moved: true })
    expect(holdSupplyStartUntilWithdrawalEnds('2026-12-29', { earliestStartDay: '2026-12-29' })).toEqual({ startDate: '2026-12-29', moved: false })
    expect(holdSupplyStartUntilWithdrawalEnds('2026-12-20', { earliestStartDay: null })).toEqual({ startDate: '2026-12-20', moved: false })
  })
})

describe('the withdrawal floor for a customer and site', () => {
  it('a consumer without an early-start request starts the day after the holiday-shifted last day', async () => {
    seed(consumer)
    expect(await resolveSupplyStartWithdrawalFloor({ companyId: A, customerId: consumer, siteId, contractId })).toMatchObject({
      earliestStartDay: '2026-12-29', lastWithdrawalDay: '2026-12-28', holder: 'consumer', contractId, earlyStartRequested: false, unavailable: false,
    })
  })

  it('an explicit early-start request at signing removes the floor', async () => {
    seed(consumer, { earlyStart: true })
    expect(await resolveSupplyStartWithdrawalFloor({ companyId: A, customerId: consumer, siteId, contractId })).toMatchObject({
      earliestStartDay: null, earlyStartRequested: true, lastWithdrawalDay: '2026-12-28',
    })
  })

  it('a stored "no" is no request', async () => {
    seed(consumer, { earlyStart: false })
    expect((await resolveSupplyStartWithdrawalFloor({ companyId: A, customerId: consumer, siteId, contractId })).earliestStartDay).toBe('2026-12-29')
  })

  it('a sole trader is held like a consumer', async () => {
    seed(soleTrader)
    expect(await resolveSupplyStartWithdrawalFloor({ companyId: A, customerId: soleTrader, siteId, contractId })).toMatchObject({
      earliestStartDay: '2026-12-29', holder: 'sole_trader',
    })
  })

  it('a limited company has no withdrawal right and no floor', async () => {
    seed(limitedCompany)
    expect(await resolveSupplyStartWithdrawalFloor({ companyId: A, customerId: limitedCompany, siteId, contractId })).toMatchObject({
      earliestStartDay: null, holder: null, unavailable: false,
    })
  })

  it("another company's early-start evidence for the same contract id is ignored", async () => {
    seed(consumer, { earlyStart: true, evidenceCompany: B })
    expect((await resolveSupplyStartWithdrawalFloor({ companyId: A, customerId: consumer, siteId, contractId })).earliestStartDay).toBe('2026-12-29')
    expect(store.reads.filter(read => read.table === 'customer_contract_evidence').every(read => read.filters.includes(`company_id=${A}`))).toBe(true)
  })

  it("another company never sees this company's customer or contract", async () => {
    seed(consumer)
    expect(await resolveSupplyStartWithdrawalFloor({ companyId: B, customerId: consumer, siteId, contractId })).toMatchObject({
      earliestStartDay: null, unavailable: true,
    })
  })

  it('without an exact contract every signed contract at the site counts', async () => {
    seed(consumer)
    expect((await resolveSupplyStartWithdrawalFloor({ companyId: A, customerId: consumer, siteId, contractId: null })).earliestStartDay).toBe('2026-12-29')
  })

  it('after the period nothing is held', async () => {
    seed(consumer, { contract: { signed_at: '2026-11-20T09:00:00.000Z' } })
    expect((await resolveSupplyStartWithdrawalFloor({ companyId: A, customerId: consumer, siteId, contractId })).earliestStartDay).toBeNull()
  })

  it('an unreadable contract never gives an earlier start', async () => {
    seed(consumer)
    store.failTable = 'customer_contracts'
    expect(await resolveSupplyStartWithdrawalFloor({ companyId: A, customerId: consumer, siteId, contractId })).toMatchObject({ unavailable: true, earliestStartDay: null })
  })
})

describe('createSupplierSwitchRequest holds the start until the withdrawal period ends', () => {
  it('consumer without early start: the requested 2026-12-26 becomes 2026-12-29, with the reason recorded', async () => {
    seed(consumer)
    const { payload } = await create(consumer)
    expect(payload.requested_start_date).toBe('2026-12-29')
    expect(payload.status).toBe('queued')
    const evidence = (payload.metadata as Row).supply_start_withdrawal_hold as Row
    expect(evidence).toMatchObject({
      holder: 'consumer', contract_id: contractId, last_withdrawal_day: '2026-12-28', earliest_start_day: '2026-12-29',
      early_start_requested: false, requested_start_date: '2026-12-26', effective_start_date: '2026-12-29', moved: true,
    })
    expect(String(evidence.reason)).toMatch(/inte uttryckligen begärt tidig start/)
    expect((payload.validation_snapshot as Row).supplyStartWithdrawalHold).toEqual(evidence)
  })

  it('consumer with an explicit early-start request keeps the requested day', async () => {
    seed(consumer, { earlyStart: true })
    const { payload } = await create(consumer)
    expect(payload.requested_start_date).toBe('2026-12-26')
    expect((payload.metadata as Row).supply_start_withdrawal_hold).toMatchObject({ early_start_requested: true, moved: false })
  })

  it('sole trader without early start is held like a consumer', async () => {
    seed(soleTrader)
    expect((await create(soleTrader)).payload.requested_start_date).toBe('2026-12-29')
  })

  it('a limited company keeps the requested day', async () => {
    seed(limitedCompany)
    const { payload } = await create(limitedCompany)
    expect(payload.requested_start_date).toBe('2026-12-26')
    expect((payload.metadata as Row).supply_start_withdrawal_hold).toMatchObject({ holder: null, moved: false })
  })

  it("another company's early-start evidence does not release the hold", async () => {
    seed(consumer, { earlyStart: true, evidenceCompany: B })
    expect((await create(consumer)).payload.requested_start_date).toBe('2026-12-29')
  })

  it('a move-in for a consumer is held as well', async () => {
    seed(consumer)
    const { payload } = await create(consumer, { requestType: 'move_in', requestedStartDate: null, site: { move_in_date: '2026-12-15' } })
    expect(payload.requested_start_date).toBe('2026-12-29')
  })

  it('a creation without a requested day starts no earlier than the floor', async () => {
    seed(consumer)
    expect((await create(consumer, { requestedStartDate: null })).payload.requested_start_date).toBe('2026-12-29')
  })

  it('when the facts cannot be read the switch is created on hold, never with an early start', async () => {
    seed(consumer)
    store.failTable = 'customer_contracts'
    const { payload } = await create(consumer)
    expect(payload.status).toBe('manual_followup_required')
    expect(payload.lifecycle_blocked).toBe(true)
    expect(payload.lifecycle_block_source).toBe(SUPPLY_START_WITHDRAWAL_CHECK_UNAVAILABLE)
    expect((payload.metadata as Row).pending_review_reason).toBe(SUPPLY_START_WITHDRAWAL_CHECK_UNAVAILABLE)
  })
})
