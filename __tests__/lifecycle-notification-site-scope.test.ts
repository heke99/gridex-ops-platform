import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  sent: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/email/emailEvents', () => ({
  triggerEmailEvent: vi.fn(async (input: Record<string, unknown>) => {
    state.sent.push(input)
    return [{ ok: true }]
  }),
}))

// In-memory PostgREST subset: eq/or(eq) filters, order desc, limit, maybeSingle.
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = []
      let orderKey: string | null = null
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (column: string, value: unknown) => { filters.push(row => row[column] === value); return builder },
        or: (expression: string) => {
          const alternatives = expression.split(',').map(part => {
            const [column, op, ...rest] = part.split('.')
            if (op !== 'eq') throw new Error(`unsupported ${part}`)
            return (row: Row) => row[column] === rest.join('.')
          })
          filters.push(row => alternatives.some(test => test(row)))
          return builder
        },
        in: (column: string, values: unknown[]) => { filters.push(row => values.includes(row[column])); return builder },
        order: (column: string) => { orderKey = column; return builder },
        limit: () => builder,
        maybeSingle: async () => {
          let rows = (state.tables[table] ?? []).filter(row => filters.every(test => test(row)))
          if (orderKey) rows = [...rows].sort((a, b) => String(b[orderKey!]).localeCompare(String(a[orderKey!])))
          return { data: rows[0] ?? null, error: null }
        },
        // Awaiting the builder itself returns the filtered list.
        then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
          Promise.resolve({ data: (state.tables[table] ?? []).filter(row => filters.every(test => test(row))), error: null }).then(resolve, reject),
        insert: (row: Row) => {
          const inserted = { id: `${table}-${(state.tables[table] ?? []).length + 1}`, ...row }
          state.tables[table] = [...(state.tables[table] ?? []), inserted]
          const result = { select: () => ({ single: async () => ({ data: { id: inserted.id }, error: null }) }) }
          return result
        },
      }
      return builder
    },
  },
}))

import { enqueueCustomerLifecycleNotification, notifyCustomerForLifecycleEvent } from '@/lib/customer-notifications/notificationOrchestrator'

const company = 'company-1'
const customer = 'customer-1'

beforeEach(() => {
  state.sent = []
  state.tables = {
    customers: [{ id: customer, company_id: company, email: 'kund@example.test', full_name: 'Anna Andersson', customer_number: 'K1' }],
    companies: [{ id: company, name: 'Elbolaget' }],
    customer_sites: [
      { id: '00000000-0000-4000-8000-00000000000a', company_id: company, facility_id: 'A' },
      { id: '00000000-0000-4000-8000-00000000000b', company_id: company, facility_id: 'B' },
    ],
    metering_points: [
      { id: 'mp-a', company_id: company, customer_id: customer, site_id: '00000000-0000-4000-8000-00000000000a', metering_point_id: 'MPA' },
      { id: 'mp-b', company_id: company, customer_id: customer, customer_site_id: '00000000-0000-4000-8000-00000000000b', metering_point_id: 'MPB' },
    ],
    customer_contracts: [
      { id: 'contract-b', company_id: company, customer_id: customer, site_id: '00000000-0000-4000-8000-00000000000b', metering_point_id: 'mp-b',
        contract_name: 'Avtal B', starts_at: '2027-01-01', created_at: '2026-11-01T10:00:00Z' },
      { id: 'contract-a', company_id: company, customer_id: customer, site_id: '00000000-0000-4000-8000-00000000000a', metering_point_id: 'mp-a',
        contract_name: 'Avtal A', starts_at: '2027-03-01', created_at: '2026-11-20T10:00:00Z' },
    ],
    customer_supply_periods: [
      { id: 'period-b', company_id: company, customer_id: customer, metering_point_id: 'mp-b', start_date: '2027-01-01' },
      { id: 'period-a', company_id: company, customer_id: customer, metering_point_id: 'mp-a', start_date: '2027-03-01' },
    ],
  }
})

describe('notifyCustomerForLifecycleEvent: anläggningens egna avtals- och startuppgifter', () => {
  it('använder avtal och leveransstart för anläggningen i Ediel-svaret, inte kundens senaste', async () => {
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.accepted',
      sourceEventId: 'ediel:msg-b:supplier_switch_accepted', siteId: '00000000-0000-4000-8000-00000000000b', meteringPointId: 'mp-b',
      contractId: null, payload: {},
    })
    const variables = state.sent[0]?.variables as Record<string, string>
    expect(variables.facility_id).toBe('B')
    expect(variables.contract_name).toBe('Avtal B')
    expect(variables.start_date).toBe('2027-01-01')
    expect((state.sent[0]?.metadata as Row).contract_id).toBe('contract-b')
  })

  it('väljer anläggningens avtal även när bara anläggningen är känd', async () => {
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.accepted',
      sourceEventId: 'ediel:msg-b2:supplier_switch_accepted', siteId: '00000000-0000-4000-8000-00000000000b', meteringPointId: null,
      contractId: null, payload: {},
    })
    const variables = state.sent[0]?.variables as Record<string, string>
    expect(variables.contract_name).toBe('Avtal B')
    expect(variables.start_date).toBe('2027-01-01')
  })

  it('tar leveransstart från anläggningens egen mätpunkt när bara anläggningen är känd och inget avtal matchar', async () => {
    // Inget avtal är kopplat till anläggning B; kundens senaste period gäller anläggning A.
    state.tables.customer_contracts = state.tables.customer_contracts.filter(row => row.id !== 'contract-b')
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.accepted',
      sourceEventId: 'ediel:msg-b3:supplier_switch_accepted', siteId: '00000000-0000-4000-8000-00000000000b', meteringPointId: null,
      contractId: null, payload: {},
    })
    const variables = state.sent[0]?.variables as Record<string, string>
    expect(variables.facility_id).toBe('B')
    expect(variables.start_date).toBe('2027-01-01')
    expect((state.sent[0]?.metadata as Row).supply_period_id).toBe('period-b')
    expect(variables.contract_name).not.toBe('Avtal A')
  })

  it('visar ingen annan anläggnings start när anläggningen saknar mätpunkt och avtal', async () => {
    state.tables.customer_sites.push({ id: '00000000-0000-4000-8000-00000000000c', company_id: company, facility_id: 'C' })
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.accepted',
      sourceEventId: 'ediel:msg-c3:supplier_switch_accepted', siteId: '00000000-0000-4000-8000-00000000000c', meteringPointId: null,
      contractId: null, payload: {},
    })
    const variables = state.sent[0]?.variables as Record<string, string>
    expect(variables.facility_id).toBe('C')
    expect(variables.start_date).toBe('')
    expect((state.sent[0]?.metadata as Row).supply_period_id).toBeNull()
  })

  it('en köad notis med uttryckligt avtal får avtalets egen leveransperiod när jobbet körs', async () => {
    // Som supplierSwitchOrchestration: anläggning och avtal, ingen mätpunkt i jobbet.
    await enqueueCustomerLifecycleNotification({
      companyId: company, customerId: customer, eventType: 'supplier_switch.accepted',
      sourceEventId: 'switch:req-b:accepted', siteId: null, meteringPointId: null,
      contractId: 'contract-b', payload: {},
    })
    const job = state.tables.customer_operation_jobs?.at(-1) as Row
    expect(job.job_type).toBe('dispatch_lifecycle_notification')
    const jobPayload = job.payload as Row
    expect(jobPayload.contract_id).toBe('contract-b')
    // Samma anrop som jobbhanteraren i automation.part-3.ts gör.
    await notifyCustomerForLifecycleEvent({
      companyId: job.company_id as string, customerId: job.customer_id as string,
      eventType: jobPayload.event_type as string, sourceEventId: jobPayload.source_event_id as string,
      siteId: job.customer_site_id as string | null, meteringPointId: job.metering_point_id as string | null,
      contractId: jobPayload.contract_id as string, payload: jobPayload.payload as Row,
    })
    const variables = state.sent[0]?.variables as Record<string, string>
    expect(variables.contract_name).toBe('Avtal B')
    expect(variables.start_date).toBe('2027-01-01')
    expect((state.sent[0]?.metadata as Row).supply_period_id).toBe('period-b')
  })

  it('behåller kundens senaste avtal när händelsen saknar anläggning', async () => {
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.accepted',
      sourceEventId: 'ediel:msg-c:supplier_switch_accepted', siteId: null, meteringPointId: null,
      contractId: null, payload: {},
    })
    const variables = state.sent[0]?.variables as Record<string, string>
    expect(variables.contract_name).toBe('Avtal A')
  })

  it('anger ångerfristens sista dag i svensk kalender', async () => {
    state.tables.customer_contracts[0].withdrawal_deadline_at = '2026-10-17T22:30:00+00:00' // 00:30 svensk tid 18 okt
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.requested',
      sourceEventId: 'ediel:msg-d:requested', siteId: '00000000-0000-4000-8000-00000000000b', meteringPointId: 'mp-b',
      contractId: 'contract-b', payload: {},
    })
    expect((state.sent[0]?.variables as Record<string, string>).cancellation_deadline).toBe('2026-10-18')
  })

  // Databasen sparar withdrawal_deadline_at = accepted_at + interval '14 days' (UTC).
  // Mejlet ska visa svensk signeringsdag + 14, även när fristen korsar sommar-/vintertid.
  it.each([
    // Signerat 2026-03-28 23:30 svensk tid (CET); sommartid börjar 2026-03-29.
    { stored: '2026-04-11T22:30:00+00:00', expected: '2026-04-11', label: 'mars 23:30 före sommartid' },
    // Signerat 2026-03-28 00:30 svensk tid (CET).
    { stored: '2026-04-10T23:30:00+00:00', expected: '2026-04-11', label: 'mars 00:30 före sommartid' },
    // Signerat 2026-10-24 23:30 svensk tid (CEST); vintertid börjar 2026-10-25.
    { stored: '2026-11-07T21:30:00+00:00', expected: '2026-11-07', label: 'oktober 23:30 före vintertid' },
    // Signerat 2026-10-24 00:30 svensk tid (CEST).
    { stored: '2026-11-06T22:30:00+00:00', expected: '2026-11-07', label: 'oktober 00:30 före vintertid' },
  ])('anger signeringsdag + 14 över tidsomställning ($label)', async ({ stored, expected }) => {
    state.tables.customer_contracts[0].withdrawal_deadline_at = stored
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.requested',
      sourceEventId: `ediel:dst:${stored}`, siteId: '00000000-0000-4000-8000-00000000000b', meteringPointId: 'mp-b',
      contractId: 'contract-b', payload: {},
    })
    expect((state.sent[0]?.variables as Record<string, string>).cancellation_deadline).toBe(expected)
  })

  it('räknar om en lagrad fristtidpunkt i händelsens payload på samma sätt', async () => {
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.requested',
      sourceEventId: 'ediel:dst:payload', siteId: '00000000-0000-4000-8000-00000000000b', meteringPointId: 'mp-b',
      contractId: 'contract-b', payload: { withdrawal_deadline_at: '2026-04-11T22:30:00+00:00' },
    })
    expect((state.sent[0]?.variables as Record<string, string>).cancellation_deadline).toBe('2026-04-11')
  })
})

describe('notifyCustomerForLifecycleEvent: uttryckligt avtals-id måste tillhöra samma kund och bolag', () => {
  it('använder inte en annan kunds avtal i samma bolag', async () => {
    state.tables.customer_contracts.push({ id: 'contract-other-customer', company_id: company, customer_id: 'customer-2',
      metering_point_id: 'mp-x', contract_name: 'Annan kunds avtal', starts_at: '2027-05-01',
      withdrawal_deadline_at: '2026-12-20T10:00:00Z', created_at: '2026-11-25T10:00:00Z' })
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.requested',
      sourceEventId: 'ediel:foreign-customer', siteId: null, meteringPointId: null,
      contractId: 'contract-other-customer', payload: {},
    })
    const variables = state.sent[0]?.variables as Record<string, string>
    expect(variables.contract_name).not.toBe('Annan kunds avtal')
    expect(variables.start_date).not.toBe('2027-05-01')
    expect(variables.cancellation_deadline).not.toBe('2026-12-20')
    expect((state.sent[0]?.metadata as Row).contract_id).not.toBe('contract-other-customer')
  })

  it('använder inte ett avtal från ett annat bolag', async () => {
    state.tables.customer_contracts.push({ id: 'contract-other-company', company_id: 'company-2', customer_id: customer,
      metering_point_id: 'mp-y', contract_name: 'Annat bolags avtal', starts_at: '2027-06-01',
      withdrawal_deadline_at: '2026-12-21T10:00:00Z', created_at: '2026-11-26T10:00:00Z' })
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.requested',
      sourceEventId: 'ediel:foreign-company', siteId: null, meteringPointId: null,
      contractId: 'contract-other-company', payload: {},
    })
    const variables = state.sent[0]?.variables as Record<string, string>
    expect(variables.contract_name).not.toBe('Annat bolags avtal')
    expect(variables.start_date).not.toBe('2027-06-01')
    expect((state.sent[0]?.metadata as Row).contract_id).not.toBe('contract-other-company')
  })
})
