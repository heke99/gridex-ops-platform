import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const state = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  sent: [] as Array<Record<string, unknown>>,
  errors: {} as Record<string, { code: string; message: string }>,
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
          if (state.errors[table]) return { data: null, error: state.errors[table] }
          let rows = (state.tables[table] ?? []).filter(row => filters.every(test => test(row)))
          if (orderKey) rows = [...rows].sort((a, b) => String(b[orderKey!]).localeCompare(String(a[orderKey!])))
          return { data: rows[0] ?? null, error: null }
        },
        // Awaiting the builder itself returns the filtered list.
        then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
          Promise.resolve(state.errors[table] ? { data: null, error: state.errors[table] } : { data: (state.tables[table] ?? []).filter(row => filters.every(test => test(row))), error: null }).then(resolve, reject),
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
  state.errors = {}
  state.tables = {
    customers: [{ id: customer, company_id: company, email: 'kund@example.test', full_name: 'Anna Andersson', customer_number: 'K1' }],
    companies: [{ id: company, name: 'Elbolaget' }],
    customer_sites: [
      { id: '00000000-0000-4000-8000-00000000000a', company_id: company, customer_id: customer, facility_id: 'A' },
      { id: '00000000-0000-4000-8000-00000000000b', company_id: company, customer_id: customer, facility_id: 'B' },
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

  it('anger mätpunkten när svaret bara pekar ut anläggningen, men gissar inte mellan flera', async () => {
    const site = '00000000-0000-4000-8000-00000000000b'
    const notify = (sourceEventId: string) => notifyCustomerForLifecycleEvent({ companyId: company, customerId: customer, eventType: 'supplier_switch.accepted', sourceEventId, siteId: site, payload: {} })
    await notify('ediel:site-only')
    expect(state.sent[0]).toMatchObject({ meteringPointId: 'mp-b', variables: { metering_point_id: 'MPB' } })
    state.tables.customer_contracts[0].metering_point_id = null
    state.tables.metering_points.push({ id: 'mp-c', company_id: company, customer_id: customer, site_id: site, metering_point_id: 'MPC' })
    await notify('ediel:site-with-two-points')
    expect(state.sent[1]).toMatchObject({ meteringPointId: null, variables: { metering_point_id: '' } })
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
    state.tables.customer_sites.push({ id: '00000000-0000-4000-8000-00000000000c', company_id: company, customer_id: customer, facility_id: 'C' })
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
    // 00:30 svensk tid 18 okt, en söndag: helgflytt enligt lag (1930:173) till måndag 19 okt.
    state.tables.customer_contracts[0].withdrawal_deadline_at = '2026-10-17T22:30:00+00:00'
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.requested',
      sourceEventId: 'ediel:msg-d:requested', siteId: '00000000-0000-4000-8000-00000000000b', meteringPointId: 'mp-b',
      contractId: 'contract-b', payload: {},
    })
    expect((state.sent[0]?.variables as Record<string, string>).cancellation_deadline).toBe('2026-10-19')
  })

  // Databasen sparar withdrawal_deadline_at = accepted_at + interval '14 days' (UTC).
  // Mejlet ska visa svensk signeringsdag + 14, även när fristen korsar sommar-/vintertid,
  // och dag 14 på lördag flyttas till måndag (lag 1930:173).
  it.each([
    // Signerat 2026-03-28 23:30 svensk tid (CET); sommartid börjar 2026-03-29.
    { stored: '2026-04-11T22:30:00+00:00', expected: '2026-04-13', label: 'mars 23:30 före sommartid' },
    // Signerat 2026-03-28 00:30 svensk tid (CET).
    { stored: '2026-04-10T23:30:00+00:00', expected: '2026-04-13', label: 'mars 00:30 före sommartid' },
    // Signerat 2026-10-24 23:30 svensk tid (CEST); vintertid börjar 2026-10-25.
    { stored: '2026-11-07T21:30:00+00:00', expected: '2026-11-09', label: 'oktober 23:30 före vintertid' },
    // Signerat 2026-10-24 00:30 svensk tid (CEST).
    { stored: '2026-11-06T22:30:00+00:00', expected: '2026-11-09', label: 'oktober 00:30 före vintertid' },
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
    expect((state.sent[0]?.variables as Record<string, string>).cancellation_deadline).toBe('2026-04-13')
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

const foreignSite = '00000000-0000-4000-8000-00000000000d'

function addOtherCustomerInSameCompany() {
  state.tables.customers.push({ id: 'customer-2', company_id: company, email: 'annan@example.test', full_name: 'Bo Berg' })
  state.tables.customer_sites.push({ id: foreignSite, company_id: company, customer_id: 'customer-2', facility_id: 'D', street: 'Annans väg 1' })
  state.tables.metering_points.push({ id: 'mp-d', company_id: company, customer_id: 'customer-2', site_id: foreignSite, metering_point_id: 'MPD' })
  state.tables.customer_contracts.push({ id: 'contract-d', company_id: company, customer_id: 'customer-2', site_id: foreignSite,
    metering_point_id: 'mp-d', contract_name: 'Annan kunds avtal', starts_at: '2027-07-01', created_at: '2026-11-30T10:00:00Z' })
  state.tables.customer_supply_periods.push({ id: 'period-d', company_id: company, customer_id: 'customer-2', metering_point_id: 'mp-d', start_date: '2027-07-01' })
}

describe('notifyCustomerForLifecycleEvent: anläggning och mätpunkt måste tillhöra notisens kund', () => {
  it('visar inte en annan kunds anläggning i samma bolag och faller inte tillbaka på annan data', async () => {
    addOtherCustomerInSameCompany()
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.accepted',
      sourceEventId: 'ediel:foreign-site', siteId: foreignSite, meteringPointId: null, contractId: null, payload: {},
    })
    const sent = state.sent[0] as Row
    const variables = sent.variables as Record<string, string>
    expect(variables.facility_id).toBe('')
    expect(variables.contract_name).toBe('Elavtal')
    expect(variables.start_date).toBe('')
    expect(sent.siteId).toBeNull()
    expect((sent.metadata as Row).contract_id).toBeNull()
    expect((sent.metadata as Row).supply_period_id).toBeNull()
  })

  it('en mätpunkt från en annan kund i samma bolag ger varken mätpunkts-id, avtal eller period', async () => {
    addOtherCustomerInSameCompany()
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.accepted',
      sourceEventId: 'ediel:foreign-point', siteId: null, meteringPointId: 'mp-d', contractId: null, payload: {},
    })
    const sent = state.sent[0] as Row
    const variables = sent.variables as Record<string, string>
    expect(variables.metering_point_id).toBe('')
    expect(variables.contract_name).toBe('Elavtal')
    expect(variables.start_date).toBe('')
    expect(sent.meteringPointId).toBeNull()
    expect((sent.metadata as Row).contract_id).toBeNull()
    expect((sent.metadata as Row).supply_period_id).toBeNull()
  })

  it('använder inte kundens senaste avtal från en annan anläggning när anläggnings-id inte är ett uuid', async () => {
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.accepted',
      sourceEventId: 'ediel:legacy-site', siteId: 'legacy-site-ref', meteringPointId: null, contractId: null, payload: {},
    })
    const sent = state.sent[0] as Row
    const variables = sent.variables as Record<string, string>
    expect(variables.contract_name).toBe('Elavtal')
    expect(variables.start_date).toBe('')
    expect((sent.metadata as Row).contract_id).toBeNull()
    expect((sent.metadata as Row).supply_period_id).toBeNull()
  })

  it('kastar vid ett oväntat fel i mätpunktsuppslaget i stället för att falla tillbaka', async () => {
    state.errors.metering_points = { code: 'XX000', message: 'internal' }
    await expect(notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.accepted',
      sourceEventId: 'ediel:point-error', siteId: null, meteringPointId: 'mp-b', contractId: null, payload: {},
    })).rejects.toMatchObject({ code: 'XX000' })
    await expect(notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.accepted',
      sourceEventId: 'ediel:site-point-error', siteId: '00000000-0000-4000-8000-00000000000c', meteringPointId: null, contractId: null, payload: {},
    })).rejects.toMatchObject({ code: 'XX000' })
    expect(state.sent).toHaveLength(0)
  })

  it('ett tolererat schemafel i mätpunktsuppslaget ger ingen leveransperiod', async () => {
    state.tables.customer_contracts = state.tables.customer_contracts.filter(row => row.id !== 'contract-b')
    state.errors.metering_points = { code: '42703', message: 'column does not exist' }
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.accepted',
      sourceEventId: 'ediel:point-tolerated', siteId: '00000000-0000-4000-8000-00000000000b', meteringPointId: null, contractId: null, payload: {},
    })
    const sent = state.sent[0] as Row
    expect((sent.variables as Record<string, string>).start_date).toBe('')
    expect((sent.metadata as Row).supply_period_id).toBeNull()
  })
})

describe('notifyCustomerForLifecycleEvent: orkestrerarens avgränsade metadata vinner över payload', () => {
  it('payload kan inte skriva över avtals-, period- eller händelsefält', async () => {
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.accepted',
      sourceEventId: 'ediel:payload-spoof', siteId: '00000000-0000-4000-8000-00000000000b', meteringPointId: 'mp-b', contractId: null,
      payload: { contract_id: 'contract-other-customer', supply_period_id: 'period-x', source_event_id: 'spoofed',
        source_event_type: 'spoofed', email_variable_contract: 'spoofed', extra_note: 'behålls' },
    })
    const metadata = (state.sent[0] as Row).metadata as Row
    expect(metadata.contract_id).toBe('contract-b')
    expect(metadata.supply_period_id).toBe('period-b')
    expect(metadata.source_event_id).toBe('ediel:payload-spoof')
    expect(metadata.source_event_type).toBe('supplier_switch.accepted')
    expect(metadata.email_variable_contract).toBe('switch.confirmed')
    expect(metadata.extra_note).toBe('behålls')
  })
})

describe('notifyCustomerForLifecycleEvent: ångerfristens slut-tidpunkt från ärendemotorn', () => {
  // assessWithdrawal ger slutet av sista svenska dagen (23:59:59.999 svensk tid).
  // En sådan dag som är lördag (t.ex. från databasens signeringsfunktion) flyttas till måndag.
  it.each([
    { deadline: '2026-11-07T22:59:59.999Z', expected: '2026-11-09' },
    { deadline: '2026-10-26T22:59:59.999Z', expected: '2026-10-26' },
    { deadline: '2026-05-18T21:59:59.999Z', expected: '2026-05-18' },
  ])('visar $expected för $deadline', async ({ deadline, expected }) => {
    await notifyCustomerForLifecycleEvent({
      companyId: company, customerId: customer, eventType: 'supplier_switch.requested',
      sourceEventId: `ediel:eod:${deadline}`, siteId: '00000000-0000-4000-8000-00000000000b', meteringPointId: 'mp-b',
      contractId: 'contract-b', payload: { cancellation_deadline: deadline },
    })
    expect((state.sent[0]?.variables as Record<string, string>).cancellation_deadline).toBe(expected)
  })
})

describe('notifyCustomerForLifecycleEvent: samma sista dag som ärendemotorn', () => {
  it('lagrad frist och motorns slut-tidpunkt ger samma helgflyttade dag', async () => {
    const { assessWithdrawal } = await import('@/lib/customer-cases/engine')
    const acceptedAt = '2026-10-24T10:00:00.000Z' // dag 14 är lördag 7 nov
    const engineDeadline = assessWithdrawal({
      caseType: 'withdrawal', agreementChannel: 'web', agreementCreatedAt: acceptedAt,
      withdrawalRequestedAt: acceptedAt, now: new Date(acceptedAt),
    }).withdrawalDeadlineAt
    const storedDeadline = new Date(new Date(acceptedAt).getTime() + 14 * 86_400_000).toISOString()
    for (const [index, deadline] of [engineDeadline, storedDeadline].entries()) {
      await notifyCustomerForLifecycleEvent({
        companyId: company, customerId: customer, eventType: 'supplier_switch.requested',
        sourceEventId: `ediel:consistent:${index}`, siteId: '00000000-0000-4000-8000-00000000000b', meteringPointId: 'mp-b',
        contractId: 'contract-b', payload: { withdrawal_deadline_at: deadline },
      })
    }
    expect(state.sent.map(row => (row.variables as Record<string, string>).cancellation_deadline)).toEqual(['2026-11-09', '2026-11-09'])
  })
})
