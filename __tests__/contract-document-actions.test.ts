// masterplan-free: plan 20261219 avtalsmallar step D (staff contract fields for the templates).
// Two companies. The representative action and the manual contract form fields check the
// permission, the company of the customer, contract and portfolio, and the field rules.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeRead, Row } from './helpers/twoTenantTableFake'

const A = 'a7430000-0000-4000-8000-00000000000a'
const B = 'b7430000-0000-4000-8000-00000000000b'
const PORTFOLIO_A = 'c7430000-0000-4000-8000-00000000000a'
const PORTFOLIO_B = 'c7430000-0000-4000-8000-00000000000b'
const PORTFOLIO_A_PAUSED = 'c7430000-0000-4000-8000-0000000000aa'

const io = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  log: [] as FakeRead[],
  updates: [] as Array<{ table: string; values: Row; filters: Array<[string, string, unknown]> }>,
  guard: { userId: 'staff-a', companyIds: [] as string[], permissions: ['contracts.write'] },
  created: vi.fn(),
  events: vi.fn(),
  denyPermission: false,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`) } }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: vi.fn(async (permissions: string[]) => {
    if (io.denyPermission || !permissions.every((p) => io.guard.permissions.includes(p))) throw new Error('Du saknar behörighet.')
    return io.guard
  }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'staff-a' } } }) } })),
}))
vi.mock('@/lib/supabase/service', async () => {
  const { twoTenantFrom } = await import('./helpers/twoTenantTableFake')
  const read = twoTenantFrom(() => io.tables, io.log)
  return {
    supabaseService: {
      from(table: string) {
        return {
          select: (...args: unknown[]) => (read(table) as unknown as { select: (...a: unknown[]) => unknown }).select(...args),
          update(values: Row) {
            const filters: Array<[string, string, unknown]> = []
            const builder = {
              eq(column: string, value: unknown) { filters.push(['eq', column, value]); return builder },
              is(column: string, value: unknown) { filters.push(['is', column, value]); return builder },
              select() {
                io.updates.push({ table, values, filters })
                const rows = (io.tables[table] ?? []).filter((row) => filters.every(([op, column, value]) =>
                  op === 'eq' ? row[column] === value : (row[column] ?? null) === value))
                for (const row of rows) Object.assign(row, values)
                return Promise.resolve({ data: rows.map((row) => ({ id: row.id })), error: null })
              },
            }
            return builder
          },
        }
      },
    },
  }
})
vi.mock('@/lib/tenant/entityGuards', async (original) => ({
  ...await original<typeof import('@/lib/tenant/entityGuards')>(),
  loadCustomerTenantContext: vi.fn(async (customerId: string, guard: { companyIds: string[] }) => {
    const customer = io.tables.customers.find((row) => row.id === customerId)
    if (!customer) throw new Error('Kunden hittades inte.')
    if (!guard.companyIds.includes(String(customer.company_id))) throw new Error('Kunden tillhör ett annat bolag.')
    return { customer, companyId: customer.company_id }
  }),
}))
vi.mock('@/lib/customer-contracts/db', async (original) => ({
  ...await original<typeof import('@/lib/customer-contracts/db')>(),
  getCustomerContractById: vi.fn(async (id: string, options: { companyId: string }) =>
    io.tables.customer_contracts.find((row) => row.id === id && row.company_id === options.companyId) ?? null),
  addCustomerContractEvent: vi.fn(async (input: unknown) => { io.events(input); return {} }),
  createCustomerContract: vi.fn(async (input: unknown) => { io.created(input); throw new Error('CREATE_CAPTURED') }),
}))
vi.mock('@/lib/customer-contracts/signingMethod', async (original) => ({
  ...await original<typeof import('@/lib/customer-contracts/signingMethod')>(),
  resolveContractSigningChoice: (input: { method: string }) => ({
    ok: true, createStatus: 'draft', importSignedAgreement: input.method === 'import', signedDate: '2026-12-01', errors: {},
  }),
}))

import { createContractAction, setContractBusinessRepresentativeAction } from '@/components/admin/customers/contracts/actions'

function contract(id: string, companyId: string, customerId: string, extra: Row = {}): Row {
  return { id, company_id: companyId, customer_id: customerId, status: 'draft', signed_at: null, locked_at: null, business_representative_name: null, business_representative_personal_number: null, ...extra }
}

beforeEach(() => {
  io.log.length = 0
  io.updates.length = 0
  io.created.mockReset()
  io.events.mockReset()
  io.denyPermission = false
  io.guard = { userId: 'staff-a', companyIds: [A], permissions: ['contracts.write'] }
  io.tables = {
    customers: [
      { id: 'cust-ab', company_id: A, customer_type: 'business', status: 'active' },
      { id: 'cust-private', company_id: A, customer_type: 'private', status: 'active' },
      { id: 'cust-assoc', company_id: A, customer_type: 'association', status: 'active' },
      { id: 'cust-b', company_id: B, customer_type: 'business', status: 'active' },
    ],
    customer_contracts: [
      contract('ct-ab', A, 'cust-ab'),
      contract('ct-private', A, 'cust-private'),
      contract('ct-assoc', A, 'cust-assoc'),
      contract('ct-ab-signed', A, 'cust-ab', { status: 'signed', signed_at: '2026-12-01T10:00:00Z' }),
      contract('ct-b', B, 'cust-b'),
    ],
    portfolios: [
      { id: PORTFOLIO_A, company_id: A, status: 'active' },
      { id: PORTFOLIO_A_PAUSED, company_id: A, status: 'paused' },
      { id: PORTFOLIO_B, company_id: B, status: 'active' },
    ],
  }
})

function representativeForm(customerId: string, contractId: string, name: string, personalNumber = ''): FormData {
  const form = new FormData()
  form.set('customer_id', customerId)
  form.set('customer_contract_id', contractId)
  form.set('business_representative_name', name)
  form.set('business_representative_personal_number', personalNumber)
  return form
}

describe('setContractBusinessRepresentativeAction', () => {
  it('stores the name and the canonical 12-digit personal number on an unsigned business contract in its company', async () => {
    await expect(setContractBusinessRepresentativeAction(representativeForm('cust-ab', 'ct-ab', '  Bo   Ek ', '811218-9876'))).resolves.toEqual({ status: 'saved' })
    expect(io.updates).toHaveLength(1)
    expect(io.updates[0].filters).toEqual(expect.arrayContaining([['eq', 'company_id', A], ['eq', 'id', 'ct-ab'], ['eq', 'customer_id', 'cust-ab'], ['is', 'signed_at', null]]))
    expect(io.tables.customer_contracts.find((row) => row.id === 'ct-ab')).toMatchObject({
      business_representative_name: 'Bo Ek', business_representative_personal_number: '198112189876', updated_by: 'staff-a',
    })
    const event = io.events.mock.calls[0][0] as Row
    expect(event).toMatchObject({ companyId: A, customerContractId: 'ct-ab', eventType: 'updated' })
    expect(JSON.stringify(event)).not.toContain('9876')
  })

  it('treats an association as a business customer and clears the representative when both fields are empty', async () => {
    await expect(setContractBusinessRepresentativeAction(representativeForm('cust-assoc', 'ct-assoc', 'Förening Ordförande'))).resolves.toEqual({ status: 'saved' })
    await expect(setContractBusinessRepresentativeAction(representativeForm('cust-assoc', 'ct-assoc', ''))).resolves.toEqual({ status: 'saved' })
    expect(io.tables.customer_contracts.find((row) => row.id === 'ct-assoc')).toMatchObject({ business_representative_name: null, business_representative_personal_number: null })
  })

  it.each([
    ['a private customer', 'cust-private', 'ct-private', 'Anna', '', 'bara för företagskunder'],
    ['a personal number without a name', 'cust-ab', 'ct-ab', '', '198112189876', 'namn när personnummer'],
    ['an invalid personal number', 'cust-ab', 'ct-ab', 'Bo Ek', '198112189875', 'inte giltigt'],
    ['a one-character name', 'cust-ab', 'ct-ab', 'B', '', '2–200 tecken'],
    ['a signed contract', 'cust-ab', 'ct-ab-signed', 'Bo Ek', '', 'Signerat avtal kan inte ändras'],
  ])('refuses %s without writing', async (_label, customerId, contractId, name, personalNumber, message) => {
    const result = await setContractBusinessRepresentativeAction(representativeForm(customerId, contractId, name, personalNumber))
    expect(result.status).toBe('invalid')
    expect(result.status === 'invalid' && result.message).toContain(message)
    expect(io.updates).toEqual([])
  })

  it('requires contracts.write', async () => {
    io.guard.permissions = ['customers.read']
    await expect(setContractBusinessRepresentativeAction(representativeForm('cust-ab', 'ct-ab', 'Bo Ek'))).rejects.toThrow('behörighet')
    expect(io.updates).toEqual([])
  })

  it('refuses another company’s customer, and a contract of another company named with an own customer', async () => {
    await expect(setContractBusinessRepresentativeAction(representativeForm('cust-b', 'ct-b', 'Bo Ek'))).rejects.toThrow('annat bolag')
    await expect(setContractBusinessRepresentativeAction(representativeForm('cust-ab', 'ct-b', 'Bo Ek'))).rejects.toThrow('tillhör inte kunden eller bolaget')
    expect(io.updates).toEqual([])
    expect(io.tables.customer_contracts.find((row) => row.id === 'ct-b')?.business_representative_name).toBeNull()
  })
})

function manualForm(fields: Record<string, string>): FormData {
  const form = new FormData()
  form.set('customer_id', 'cust-ab')
  form.set('contract_name', 'Syntetiskt manuellt avtal')
  form.set('contract_type', 'variable_monthly')
  form.set('spot_markup_ore_per_kwh', '5')
  form.set('signing_method', 'link')
  for (const [key, value] of Object.entries(fields)) form.set(key, value)
  return form
}

async function created(fields: Record<string, string>): Promise<Row> {
  await expect(createContractAction(manualForm(fields))).rejects.toThrow('CREATE_CAPTURED')
  return io.created.mock.calls[0][0] as Row
}

describe('createContractAction: template fields', () => {
  it('sends discount months, notice days and the representative to the contract command', async () => {
    const input = await created({
      discount_value: '20', discount_unit: 'sek_month', discount_months: '6', notice_days: '30',
      business_representative_name: 'Bo Ek', business_representative_personal_number: '8112189876',
    })
    expect(input).toMatchObject({
      discountMonths: 6, noticeDays: 30, mixShares: null,
      businessRepresentativeName: 'Bo Ek', businessRepresentativePersonalNumber: '198112189876',
    })
    expect((input.priceSnapshot as Row).discountMonths).toBe(6)
  })

  it('sends no months when the field is empty, so the command refuses a discount with its own message', async () => {
    expect(await created({ discount_value: '20', discount_unit: 'sek_month', discount_months: '' })).toMatchObject({ discountMonths: null, noticeDays: null })
  })

  it('sends the mix shares and the company portfolio for a mixed contract; the variable share is the rest', async () => {
    const input = await created({ contract_type: 'mixed', fixed_price_ore_per_kwh: '80', fixed_share_percent: '40', managed_share_percent: '0', portfolio_id: PORTFOLIO_A })
    expect(input.mixShares).toEqual({ spotPercent: 60, portfolioPercent: 0, fixedPercent: 40, portfolioId: PORTFOLIO_A })
    expect((input.priceSnapshot as Row).portfolio_method).toEqual({
      portfolio_id: PORTFOLIO_A, mix_shares: { spot_weight_percent: 60, portfolio_weight_percent: 0, fixed_weight_percent: 40 },
    })
  })

  it.each([
    [{ discount_months: '6.5' }, 'discount_months', 'hela tal'],
    [{ discount_months: '121' }, 'discount_months', 'mellan 1 och 120'],
    [{ notice_days: '3651' }, 'notice_days', 'mellan 0 och 3650'],
    [{ contract_type: 'mixed', fixed_price_ore_per_kwh: '80', fixed_share_percent: '60', managed_share_percent: '50', portfolio_id: PORTFOLIO_A }, 'managed_share_percent', 'högst 100'],
    [{ contract_type: 'mixed', fixed_share_percent: '0', managed_share_percent: '0', portfolio_id: PORTFOLIO_A }, 'fixed_share_percent', 'minst två'],
    [{ contract_type: 'mixed', fixed_share_percent: '40', managed_share_percent: '0', portfolio_id: PORTFOLIO_A }, 'fixed_price_ore_per_kwh', 'fast pris'],
    [{ contract_type: 'mixed', managed_share_percent: '50' }, 'portfolio_id', 'kräver en portfölj'],
    [{ contract_type: 'mixed', managed_share_percent: '50', portfolio_id: PORTFOLIO_B }, 'portfolio_id', 'aktiv portfölj i bolaget'],
    [{ contract_type: 'mixed', managed_share_percent: '50', portfolio_id: PORTFOLIO_A_PAUSED }, 'portfolio_id', 'aktiv portfölj i bolaget'],
    [{ contract_type: 'portfolio', managed_share_percent: '80', portfolio_id: PORTFOLIO_A }, 'managed_share_percent', '100 procent förvaltat'],
    [{ customer_id: 'cust-private', business_representative_name: 'Anna' }, 'business_representative_name', 'bara för företagskunder'],
  ])('refuses %j before creating anything', async (fields, field, message) => {
    const result = await createContractAction(manualForm(fields as Record<string, string>))
    expect(result).toMatchObject({ status: 'invalid', field })
    expect((result as { message: string }).message).toContain(message)
    expect(io.created).not.toHaveBeenCalled()
  })

  it('still enforces the quarter-hour consent for an imported Kvartspris agreement', async () => {
    // N37: an upload also says how the contract was sold, for a site whose facility id is known.
    const uploaded = { sales_channel: 'company_premises', customer_id: 'cust-ab', site_id: 'site-ab' }
    io.tables.customer_sites = [{ id: 'site-ab', company_id: A, customer_id: 'cust-ab', facility_id: '735999000000000017' }]
    const result = await createContractAction(manualForm({ contract_type: 'variable_quarterly', signing_method: 'import' }))
    expect(result).toMatchObject({ status: 'invalid', field: 'dynamic_price_consent' })
    expect(io.created).not.toHaveBeenCalled()
    expect(await created({ contract_type: 'variable_quarterly', signing_method: 'import', dynamic_price_consent: 'yes', ...uploaded })).toMatchObject({ contractType: 'variable_quarterly' })
  })

  it('reads the customer type and portfolio within the customer’s company only', async () => {
    await created({ contract_type: 'mixed', managed_share_percent: '50', portfolio_id: PORTFOLIO_A, business_representative_name: 'Bo Ek' })
    for (const read of io.log.filter((entry) => ['customers', 'portfolios'].includes(entry.table))) {
      expect(read.filters).toContainEqual(['eq', 'company_id', A])
    }
  })
})

describe('loadManualContractFormOptions', () => {
  it('returns the customer kind and only the company’s active portfolios', async () => {
    const { loadManualContractFormOptions } = await import('@/lib/customer-contracts/documentFields')
    io.tables.portfolios.push({ id: 'c7430000-0000-4000-8000-0000000000a2', company_id: A, status: 'active', name: 'Alfa Bas', code: 'BAS' })
    expect(await loadManualContractFormOptions({ companyId: A, customerId: 'cust-ab' })).toEqual({
      customerKind: 'business',
      portfolioOptions: [
        { id: PORTFOLIO_A, label: PORTFOLIO_A },
        { id: 'c7430000-0000-4000-8000-0000000000a2', label: 'Alfa Bas (BAS)' },
      ],
    })
    expect(await loadManualContractFormOptions({ companyId: A, customerId: 'cust-private' })).toMatchObject({ customerKind: 'private' })
    expect(await loadManualContractFormOptions({ companyId: A, customerId: 'cust-b' })).toMatchObject({ customerKind: null })
    expect(await loadManualContractFormOptions({ companyId: null, customerId: 'cust-ab' })).toEqual({ customerKind: null, portfolioOptions: [] })
  })
})
