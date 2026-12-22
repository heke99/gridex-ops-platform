// masterplan-free: plan 20261219 avtalsmallar step D (contract facts for the templates).
// Two companies in one evaluated in-memory Data API: a read without the company filter
// would return the other company's rows instead of passing silently.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeRead, Row } from './helpers/twoTenantTableFake'

vi.mock('server-only', () => ({}))

const io = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, log: [] as FakeRead[] }))

vi.mock('@/lib/supabase/service', async () => {
  const { twoTenantFrom } = await import('./helpers/twoTenantTableFake')
  return { supabaseService: { from: twoTenantFrom(() => io.tables, io.log) } }
})

import {
  contractCampaignPeriod,
  contractVatRatePercent,
  loadContractDocumentFacts,
  sameContractDocumentAddress,
} from '@/lib/customer-contracts/documentFacts'
import { poaPurposeLabels } from '@/lib/customers/poaPurposes'
import { poaValidityCustomerText } from '@/lib/customers/poaValidity'

const A = 'a7410000-0000-4000-8000-00000000000a'
const B = 'b7410000-0000-4000-8000-00000000000b'
const POA_CHOICE = { schema: 'gridex_poa_validity_choice_v1', starts: 'on_signing', start_date: null, ends: 'months', months: 24, end_date: null }

function contract(id: string, companyId: string, customerId: string, extra: Row = {}): Row {
  return {
    id, company_id: companyId, customer_id: customerId, customer_site_id: `site-${customerId}`, site_id: null,
    contract_number: `${id}-no`, status: 'draft', starts_at: '2026-03-29', expected_start_at: null, actual_start_date: null,
    ends_at: null, binding_months: 12, auto_renew_enabled: true, notice_months: 1, notice_days: null, vat_rate: 0.25,
    contract_price_snapshot_id: null, price_snapshot: {}, contract_offer_id: null, contract_product_version_id: 'cpv-1',
    business_representative_name: null, business_representative_personal_number: null, discount_months: null,
    ...extra,
  }
}

function customer(id: string, companyId: string, extra: Row): Row {
  return { id, company_id: companyId, email: `${id}@example.test`, phone: '0701234567', invoice_email: null, ...extra }
}

function site(customerId: string, companyId: string, extra: Row = {}): Row {
  return {
    id: `site-${customerId}`, company_id: companyId, customer_id: customerId, street: 'Elgatan 1', postal_code: '11122', city: 'Stockholm',
    country: 'SE', facility_id: `7359990000000${customerId.length}`, grid_area_code: 'STH', price_area_code: 'SE3', annual_consumption_kwh: 12000, ...extra,
  }
}

const mixJson = (spot: number, portfolio: number, fixed: number, portfolioId: string | null = null) => ({
  portfolio_method: { portfolio_id: portfolioId, mix_shares: { spot_weight_percent: spot, portfolio_weight_percent: portfolio, fixed_weight_percent: fixed } },
})

beforeEach(() => {
  io.log.length = 0
  io.tables = {
    companies: [
      {
        id: A, name: 'Alfa El', legal_name: 'Alfa Elhandel AB', org_number: '559111-1111', address_line_1: 'Alfagatan 1', postal_code: '111 11', city: 'Stockholm',
        support_email: 'kund@alfa.test', website: 'https://alfa.test', phone: null, branding: {}, billing_settings: { payment_terms: { due_days: 30 } },
        contract_withdrawal_info_url: 'https://alfa.test/angerratt', contract_district_court: 'Stockholms tingsrätt', contract_payment_method: 'Faktura via bankgiro',
      },
      { id: B, name: 'Beta Energi', legal_name: 'Beta Energi AB', org_number: '559222-2222', support_email: 'kund@beta.test', website: 'https://beta.test', phone: '0811111', branding: {}, billing_settings: { payment_terms: { due_days: 20 } } },
    ],
    customers: [
      customer('cust-private', A, { customer_type: 'private', full_name: 'Anna Andersson', personal_number: '198112189876', billing_street: 'Fakturavägen 9', billing_postal_code: '22233', billing_city: 'Lund' }),
      customer('cust-ab', A, { customer_type: 'business', company_name: 'Alfa Kund AB', org_number: '5566778899' }),
      customer('cust-ef', A, { customer_type: 'business', company_name: 'Eriks Firma', org_number: '8112189876' }),
      customer('cust-assoc', A, { customer_type: 'association', company_name: 'Föreningen', org_number: '8024001235' }),
      customer('cust-b', B, { customer_type: 'private', full_name: 'Beta Kund', personal_number: '198112189876' }),
    ],
    customer_addresses: [
      { company_id: A, customer_id: 'cust-private', type: 'registered', is_active: true, street_1: 'Elgatan 1', postal_code: '11122', city: 'Stockholm', country: 'SE', created_at: '2026-01-01' },
      { company_id: B, customer_id: 'cust-private', type: 'registered', is_active: true, street_1: 'Fel bolag 1', postal_code: '99999', city: 'Fel', country: 'SE', created_at: '2026-06-01' },
    ],
    customer_sites: [
      site('cust-private', A), site('cust-ab', A, { annual_consumption_kwh: null }), site('cust-ef', A), site('cust-assoc', A), site('cust-b', B),
    ],
    metering_points: [
      { id: 'mp-ab', company_id: A, customer_id: 'cust-ab', meter_point_id: '735999000000000099', grid_area_code: 'STH', price_area_code: 'SE3', estimated_annual_consumption_kwh: 45000 },
    ],
    portfolios: [
      { id: 'port-a', company_id: A, name: 'Alfa Förvaltning' },
      { id: 'port-b', company_id: B, name: 'Beta Förvaltning' },
    ],
    contract_product_versions: [{ id: 'cpv-1', power_of_attorney_required: true }],
    contract_offers: [
      { id: 'offer-a', company_id: A, fixed_price_ore_per_kwh: 120, monthly_fee_sek: 59, vat_rate: 0.25, discount_value: 99, discount_unit: 'sek_month', discount_months: 12 },
    ],
    contract_price_snapshots: [
      {
        id: 'snap-a', company_id: A, contract_id: 'ct-private', invoice_delivery_method: 'e_invoice',
        snapshot_json: {
          fixed_price_ore_per_kwh: 89.5, monthly_fee_sek: 39, vat_rate: 25,
          price_components_snapshot: [{
            component_type: 'campaign_discount', amount: 10, unit: 'ore_per_kwh',
            metadata: { duration_months: 3, campaign_name: 'Vårkampanj', starts_on_mode: 'contract_start' },
          }],
        },
      },
      // Company B has a snapshot row with the id the company A contract points to.
      { id: 'snap-b', company_id: B, contract_id: 'ct-fixed-b', snapshot_json: { fixed_price_ore_per_kwh: 1 } },
    ],
    customer_contract_signature_requests: [
      { id: 'sr-a', company_id: A, customer_contract_id: 'ct-private', poa_validity_choice: POA_CHOICE, created_at: '2026-03-01T10:00:00Z' },
    ],
    powers_of_attorney: [
      { id: 'poa-a', company_id: A, customer_contract_id: 'ct-private', status: 'active', valid_from: '2026-03-01', valid_to: '2028-02-29', revoked_at: null, signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'], created_at: '2026-03-01' },
      { id: 'poa-wrong-company', company_id: B, customer_contract_id: 'ct-private', status: 'active', valid_from: '2026-06-01', valid_to: '2027-06-01', revoked_at: null, signed_scope_snapshot: ['move_out'], created_at: '2026-06-01' },
    ],
    customer_contracts: [
      contract('ct-private', A, 'cust-private', {
        contract_type: 'fixed', contract_price_snapshot_id: 'snap-a', contract_offer_id: 'offer-a', fixed_price_ore_per_kwh: 95, monthly_fee_sek: 49,
      }),
      contract('ct-ab', A, 'cust-ab', {
        contract_type: 'mixed', metering_point_id: 'mp-ab', price_snapshot: { ...mixJson(30, 70, 0, 'port-a'), spot_markup_ore_per_kwh: 4.5 },
        business_representative_name: 'Bo Ek', notice_days: 30, notice_months: null,
      }),
      contract('ct-ef', A, 'cust-ef', { contract_type: 'variable_quarterly', vat_rate: 25, business_representative_name: 'Erik Ek', business_representative_personal_number: '198112189876' }),
      contract('ct-assoc', A, 'cust-assoc', { contract_type: 'mixed', price_snapshot: mixJson(50, 0, 50), fixed_price_ore_per_kwh: 70 }),
      contract('ct-foreign-portfolio', A, 'cust-ab', { contract_type: 'portfolio', price_snapshot: mixJson(20, 80, 0, 'port-b') }),
      contract('ct-wrong-snapshot', A, 'cust-private', { contract_type: 'fixed', contract_price_snapshot_id: 'snap-b', fixed_price_ore_per_kwh: 77 }),
      contract('ct-fixed-b', B, 'cust-b', { contract_type: 'fixed', fixed_price_ore_per_kwh: 55 }),
    ],
  }
})

function expectOnlyCompanyReads(companyId: string) {
  const tenantTables = io.log.filter((read) => !['companies', 'contract_product_versions'].includes(read.table))
  expect(tenantTables.length).toBeGreaterThan(0)
  for (const read of tenantTables) {
    expect(read.filters, read.table).toContainEqual(['eq', 'company_id', companyId])
    for (const row of read.returned) expect(row.company_id, read.table).toBe(companyId)
  }
  for (const read of io.log.filter((entry) => entry.table === 'companies')) {
    expect(read.filters).toContainEqual(['eq', 'id', companyId])
  }
}

describe('loadContractDocumentFacts: tenant isolation', () => {
  it('returns null for another company’s contract and reads only that company', async () => {
    expect(await loadContractDocumentFacts({ companyId: A, contractId: 'ct-fixed-b' })).toBeNull()
    expect(await loadContractDocumentFacts({ companyId: B, contractId: 'ct-private' })).toBeNull()
    expect(io.log.every((read) => read.returned.every((row) => row.company_id !== A || read.table !== 'customer_contracts'))).toBe(true)
  })

  it('reads every fact of a company A contract within company A only', async () => {
    const facts = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-private' })
    expect(facts?.customer.address?.city).toBe('Stockholm')
    expect(facts?.powerOfAttorney.existing?.id).toBe('poa-a')
    expectOnlyCompanyReads(A)
  })

  it('never uses a snapshot row of another company, even when the contract points at it', async () => {
    const facts = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-wrong-snapshot' })
    expect(facts?.price.snapshotId).toBeNull()
    expect(facts?.price.fixedPriceOrePerKwh).toBe(77)
    expect(facts?.price.source).toBe('contract')
  })

  it('resolves the portfolio name only within the contract’s company', async () => {
    const own = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-ab' })
    expect(own?.price).toMatchObject({ portfolioId: 'port-a', portfolioName: 'Alfa Förvaltning' })
    const foreign = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-foreign-portfolio' })
    expect(foreign?.price).toMatchObject({ portfolioId: 'port-b', portfolioName: null })
    expect(foreign?.missing['price.portfolioName']).toBe('Portföljen finns inte i bolaget.')
  })
})

describe('loadContractDocumentFacts: B2C fixed price from the bound snapshot', () => {
  it('prefers the bound snapshot over the contract columns and the live offer', async () => {
    const facts = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-private' })
    expect(facts?.price).toMatchObject({
      source: 'contract_price_snapshot', snapshotId: 'snap-a', fixedPriceOrePerKwh: 89.5, monthlyFeeSek: 39,
      fixedSharePercent: null, managedSharePercent: null, variableSharePercent: null,
    })
    expect(facts?.price.campaign).toEqual({
      name: 'Vårkampanj', value: 10, unit: 'ore_per_kwh', months: 3, periodStartOn: '2026-03-29', periodEndOn: '2026-05-31',
    })
  })

  it('returns the company, customer, site, term and fullmakt facts', async () => {
    const facts = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-private' })
    expect(facts?.company).toEqual({
      legalName: 'Alfa Elhandel AB', brandName: 'Alfa El', kortnamn: 'Alfa El', organizationNumber: '559111-1111',
      postalAddress: 'Alfagatan 1, 111 11 Stockholm', address: { street: 'Alfagatan 1', postalCode: '111 11', city: 'Stockholm', country: 'SE' },
      supportEmail: 'kund@alfa.test', website: 'https://alfa.test', phone: null, paymentTermsDays: 30,
      angerrattWebb: 'https://alfa.test/angerratt', tingsratt: 'Stockholms tingsrätt', betalningssatt: 'Faktura via bankgiro',
    })
    expect(facts?.missing['company.phone']).toBe('Bolagets telefonnummer saknas. Lagen kräver att det står i avtalet. Fyll i fältet Telefon under Bolagsinställningar.')
    expect(facts?.customer).toMatchObject({
      kind: 'private', businessKind: null, withdrawalRight: 'consumer', name: 'Anna Andersson', personalNumber: '198112189876',
      organizationNumber: null, address: { street: 'Elgatan 1', postalCode: '11122', city: 'Stockholm', country: 'SE' },
      invoiceAddress: { street: 'Fakturavägen 9', postalCode: '22233', city: 'Lund', country: 'SE' }, invoiceAddressDiffers: true,
    })
    expect(facts?.representative).toEqual({ required: false, name: null, personalNumber: null })
    expect(facts?.site).toMatchObject({ facilityId: expect.any(String), gridAreaId: 'STH', priceArea: 'SE3', annualConsumptionKwh: 12000, annualConsumptionSource: 'site', hasEstimatedAnnualConsumption: true })
    expect(facts?.contract).toMatchObject({
      contractNumber: 'ct-private-no', product: { key: 'fastpris', reason: null }, termKind: 'tills_vidare', bindingMonths: 12,
      plannedStartOn: '2026-03-29', endsOn: null, notice: { unit: 'months', months: 1 }, vatRatePercent: '25', vatRateSource: 'contract_price_snapshot',
      quarterHourPriceConsent: { required: false },
    })
    expect(facts?.powerOfAttorney).toEqual({
      required: true,
      validityChoice: POA_CHOICE,
      validityText: poaValidityCustomerText(POA_CHOICE as never),
      existing: {
        id: 'poa-a', status: 'active', validFrom: '2026-03-01', validTo: '2028-02-29',
        scopes: ['supplier_switch', 'facility_information_lookup'],
        purposeLabels: poaPurposeLabels(['supplier_switch', 'facility_information_lookup']),
        periodText: expect.stringContaining('2028-02-29'),
      },
    })
  })
})

describe('loadContractDocumentFacts: business customers', () => {
  it('B2B AB: juridisk person, mixpris förvaltat from the frozen contract snapshot, representative and notice days', async () => {
    const facts = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-ab' })
    expect(facts?.customer).toMatchObject({ kind: 'business', businessKind: 'juridisk_person', withdrawalRight: null, name: 'Alfa Kund AB', organizationNumber: '5566778899', personalNumber: null })
    expect(facts?.representative).toEqual({ required: true, name: 'Bo Ek', personalNumber: null })
    expect(facts?.missing['representative.personalNumber']).toContain('valfritt')
    expect(facts?.contract.product).toEqual({ key: 'mixpris_forvaltat', reason: null })
    expect(facts?.contract.notice).toEqual({ unit: 'days', days: 30 })
    expect(facts?.price).toMatchObject({ source: 'contract_snapshot', variableSharePercent: 30, managedSharePercent: 70, fixedSharePercent: 0, markupOrePerKwh: 4.5 })
    expect(facts?.site).toMatchObject({ annualConsumptionKwh: 45000, annualConsumptionSource: 'metering_point' })
  })

  it('enskild firma: business template kind with the sole trader withdrawal right; kvartspris needs consent; VAT stored as percent', async () => {
    const facts = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-ef' })
    expect(facts?.customer).toMatchObject({ kind: 'business', businessKind: 'enskild_firma', withdrawalRight: 'sole_trader' })
    expect(facts?.representative).toEqual({ required: true, name: 'Erik Ek', personalNumber: '198112189876' })
    expect(facts?.contract.product).toEqual({ key: 'kvartspris', reason: null })
    expect(facts?.contract.quarterHourPriceConsent.required).toBe(true)
    expect(facts?.contract).toMatchObject({ vatRatePercent: '25', vatRateSource: 'contract' })
  })

  it('association: business, juridisk person (no withdrawal right); mixpris fast', async () => {
    const facts = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-assoc' })
    expect(facts?.customer).toMatchObject({ kind: 'business', businessKind: 'juridisk_person', withdrawalRight: null })
    expect(facts?.contract.product).toEqual({ key: 'mixpris_fast', reason: null })
    expect(facts?.price).toMatchObject({ fixedSharePercent: 50, variableSharePercent: 50, managedSharePercent: 0, fixedPriceOrePerKwh: 70 })
    expect(facts?.missing['representative.name']).toBe('Företrädarens namn krävs för ett företagsavtal.')
  })
})

describe('loadContractDocumentFacts: product key per contract type', () => {
  it.each([
    ['fixed', {}, 'fastpris'],
    ['variable_hourly', {}, 'timpris'],
    ['variable_quarterly', {}, 'kvartspris'],
    ['variable_monthly', {}, 'rorligt_manadspris'],
    ['mixed', mixJson(60, 0, 40), 'mixpris_fast'],
    ['mixed', mixJson(60, 40, 0, 'port-a'), 'mixpris_forvaltat'],
    ['portfolio', mixJson(25, 75, 0, 'port-a'), 'mixpris_forvaltat'],
    ['portfolio', mixJson(0, 100, 0, 'port-a'), 'portfoljpris'],
    ['mixed', mixJson(40, 30, 30, 'port-a'), null],
  ])('%s %j → %s', async (contractType, snapshot, key) => {
    io.tables.customer_contracts.push(contract('ct-each', A, 'cust-private', { contract_type: contractType, price_snapshot: snapshot }))
    const facts = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-each' })
    expect(facts?.contract.product.key).toBe(key)
    if (key === null) expect(facts?.missing['contract.product']).toContain('stöds inte av mallarna')
  })
})

describe('loadContractDocumentFacts: company settings for the templates', () => {
  it('reads a company without the template settings as null with a reason, never another company’s values', async () => {
    io.tables.customer_contracts.push(contract('ct-b-private', B, 'cust-b', { contract_type: 'fixed', fixed_price_ore_per_kwh: 55 }))
    const facts = await loadContractDocumentFacts({ companyId: B, contractId: 'ct-b-private' })
    expect(facts?.company).toMatchObject({ kortnamn: 'Beta Energi', angerrattWebb: null, tingsratt: null, betalningssatt: null, address: null })
    expect(facts?.missing['company.angerrattWebb']).toBe('Bolaget har ingen webbadress till information om ångerrätt.')
    expect(facts?.missing['company.tingsratt']).toBe('Bolaget har ingen tingsrätt för tvister med företagskunder.')
    expect(facts?.missing['company.betalningssatt']).toBe('Bolaget har inget betalningssätt för avtalen.')
    expect(facts?.missing['company.address']).toBe('Bolagets gatuadress, postnummer och ort saknas.')
    expectOnlyCompanyReads(B)
  })

  it('kortnamn falls back to the legal name when the company has no brand name', async () => {
    io.tables.companies[0] = { ...io.tables.companies[0], name: ' ', branding: {} }
    const facts = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-private' })
    expect(facts?.company).toMatchObject({ brandName: null, kortnamn: 'Alfa Elhandel AB' })
  })

  describe('a contract with direct debit as delivery method', () => {
    const consent = (over: Record<string, unknown> = {}) => ({
      id: 'pm-1', company_id: A, customer_id: 'cust-private', method: 'direct_debit', status: 'active', consent_status: 'confirmed', ...over,
    })
    const withRows = async (rows: Record<string, unknown>[]) => {
      io.tables.contract_price_snapshots[0] = { ...io.tables.contract_price_snapshots[0], invoice_delivery_method: 'direct_debit' }
      io.tables.customer_payment_method_changes = rows
      return loadContractDocumentFacts({ companyId: A, contractId: 'ct-private' })
    }
    const companyText = () => io.tables.companies[0].contract_payment_method

    it('prints Autogiro only with a registered consent', async () => {
      expect((await withRows([consent()]))?.company.betalningssatt).toBe('Autogiro')
      expect((await withRows([consent({ status: 'requested' })]))?.company.betalningssatt).toBe('Autogiro')
    })

    it.each([
      ['no registered choice', []],
      ['a consent that is awaited', [consent({ status: 'awaiting_consent', consent_status: 'awaiting' })]],
      ['a refused consent', [consent({ status: 'failed', consent_status: 'refused' })]],
      ['an autogiro that is replaced by another method', [consent({ status: 'replaced' })]],
      ['another customer\'s consent', [consent({ customer_id: 'cust-ef' })]],
      ['another company\'s consent', [consent({ company_id: B })]],
    ])('prints the company\'s list with %s', async (_name, rows) => {
      const facts = await withRows(rows)
      expect(companyText()).toBeTruthy()
      expect(facts?.company.betalningssatt).toBe(companyText())
    })
  })

  it('takes the company address from the snapshot frozen on the contract before the live company row', async () => {
    io.tables.customer_contracts[0] = {
      ...io.tables.customer_contracts[0],
      tenant_legal_party_snapshot: { postal_address: { address_line_1: 'Låstgatan 2', postal_code: '222 22', city: 'Lund', country_code: 'SE', formatted: 'Låstgatan 2, 222 22 Lund, SE' } },
    }
    const facts = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-private' })
    expect(facts?.company.address).toEqual({ street: 'Låstgatan 2', postalCode: '222 22', city: 'Lund', country: 'SE' })
  })
})

describe('loadContractDocumentFacts: invoice address and annual consumption conditions', () => {
  it('invoiceAddressDiffers is false when the invoice address is the customer address written differently', async () => {
    io.tables.customer_contracts[0] = {
      ...io.tables.customer_contracts[0],
      billing_street: '  ELGATAN  1 ', billing_postal_code: '111 22', billing_city: 'stockholm', billing_country: 'se',
    }
    const facts = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-private' })
    expect(facts?.customer.invoiceAddress?.street).toBe('ELGATAN  1')
    expect(facts?.customer.invoiceAddressDiffers).toBe(false)
  })

  it('invoiceAddressDiffers is false without a separate invoice address, and false when the customer address is unknown', async () => {
    io.tables.customers[0] = { ...io.tables.customers[0], billing_street: null, billing_postal_code: null, billing_city: null }
    const same = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-private' })
    expect(same?.customer).toMatchObject({ invoiceAddress: { street: 'Elgatan 1' }, invoiceAddressDiffers: false })

    io.tables.customer_addresses = io.tables.customer_addresses.filter((row) => row.company_id !== A)
    io.tables.customer_contracts[0] = { ...io.tables.customer_contracts[0], billing_street: 'Annan väg 3', billing_postal_code: '33344', billing_city: 'Umeå' }
    const unknown = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-private' })
    expect(unknown?.customer).toMatchObject({ address: null, invoiceAddress: { street: 'Annan väg 3' }, invoiceAddressDiffers: false })
  })

  it('hasEstimatedAnnualConsumption is false when neither the site nor the metering point has one', async () => {
    io.tables.customer_sites = io.tables.customer_sites.map((row) => (row.customer_id === 'cust-ef' ? { ...row, annual_consumption_kwh: null } : row))
    const facts = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-ef' })
    expect(facts?.site).toMatchObject({ annualConsumptionKwh: null, annualConsumptionSource: null, hasEstimatedAnnualConsumption: false })
  })

  it('plan §11.1: keeps the stored facility address parts when one is missing, and the ids may be missing', async () => {
    io.tables.customer_sites = io.tables.customer_sites.map((row) => (row.customer_id === 'cust-ef'
      ? { ...row, postal_code: null, facility_id: null, grid_area_code: null, price_area_code: null } : row))
    const facts = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-ef' })
    expect(facts?.site).toMatchObject({ address: null, addressParts: { street: 'Elgatan 1', postalCode: null, city: 'Stockholm' } })
    const complete = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-private' })
    expect(complete?.site.addressParts).toEqual({ street: 'Elgatan 1', postalCode: '11122', city: 'Stockholm' })
  })
})

describe('sameContractDocumentAddress', () => {
  const base = { street: 'Storgatan 1 A', postalCode: '111 22', city: 'Stockholm', country: 'SE' }
  it.each([
    [{ street: 'storgatan 1a', postalCode: '11122', city: 'STOCKHOLM', country: 'se' }, true],
    [{ street: 'Storgatan 1 A.', postalCode: '111 22', city: 'Stockholm', country: 'Sverige' }, true],
    [{ ...base, street: 'Storgatan 1 B' }, false],
    [{ ...base, postalCode: '111 23' }, false],
    [{ ...base, city: 'Solna' }, false],
    [{ ...base, country: 'NO' }, false],
  ])('%j → %s', (other, expected) => {
    expect(sameContractDocumentAddress(base, other)).toBe(expected)
  })
})

describe('contractVatRatePercent (validated by the template step’s normaliseVatRatePercent)', () => {
  it.each([
    [{ vat_rate: 0.25 }, '25'], [{ vat_rate: 0.12 }, '12'], [{ vat_rate: 0.065 }, '6.5'], [{ vat_rate: '0.06' }, '6'],
    [{ vat_rate: 25 }, '25'], [{ vat_rate: '25,0' }, '25'], [{ vat_rate: 0 }, '0'],
    [{ vat_rate: 0.25, vat_rate_percent: 25 }, '25'], [{ vat_rate_percent: '12.5' }, '12.5'],
  ])('%j → %s', (row, expected) => {
    expect(contractVatRatePercent(row)).toEqual({ present: true, percent: expected, reason: null })
  })

  it.each([
    [{ vat_rate: 1 }, 'Momssatsen 1 kan vara 1 % eller 100 %; ange den i procent.'],
    [{ vat_rate: 250 }, 'Momssatsen måste ligga mellan 0 och 100 procent.'],
    [{ vat_rate: -0.25 }, 'Momssatsen måste ligga mellan 0 och 100 procent.'],
    [{ vat_rate_percent: 0.25 }, 'Momssatsen ska anges i procent (till exempel 25), inte som andel (0,25).'],
    [{ vat_rate: 'moms' }, 'Momssatsen moms är inget tal.'],
  ])('%j is refused', (row, reason) => {
    expect(contractVatRatePercent(row)).toEqual({ present: true, percent: null, reason })
  })

  it('reports an absent rate', () => {
    expect(contractVatRatePercent({})).toEqual({ present: false, percent: null, reason: null })
    expect(contractVatRatePercent({ vat_rate: null, vat_rate_percent: '' })).toEqual({ present: false, percent: null, reason: null })
  })

  it('the loader never falls back past a refused rate to a less authoritative layer', async () => {
    io.tables.contract_price_snapshots[0] = { ...io.tables.contract_price_snapshots[0], snapshot_json: { fixed_price_ore_per_kwh: 89.5, vat_rate: 1 } }
    const facts = await loadContractDocumentFacts({ companyId: A, contractId: 'ct-private' })
    expect(facts?.contract).toMatchObject({ vatRatePercent: null, vatRateSource: 'contract_price_snapshot' })
    expect(facts?.missing['contract.vatRatePercent']).toBe('Momssatsen 1 kan vara 1 % eller 100 %; ange den i procent.')
  })
})

describe('contractCampaignPeriod (Stockholm dates, as billing applies the campaign)', () => {
  it('counts whole calendar months from the start, across the spring and autumn DST change', () => {
    expect(contractCampaignPeriod({ startOn: '2026-03-29', months: 1 })).toEqual({ periodStartOn: '2026-03-29', periodEndOn: '2026-03-31' })
    expect(contractCampaignPeriod({ startOn: '2026-10-25', months: 2 })).toEqual({ periodStartOn: '2026-10-25', periodEndOn: '2026-11-30' })
  })

  it('reads an instant as its Stockholm calendar date on both DST days', () => {
    expect(contractCampaignPeriod({ startOn: '2026-03-28T23:30:00Z', months: 1 })?.periodStartOn).toBe('2026-03-29')
    expect(contractCampaignPeriod({ startOn: '2026-10-24T22:30:00Z', months: 1 })?.periodStartOn).toBe('2026-10-25')
    expect(contractCampaignPeriod({ startOn: '2026-10-25T22:30:00Z', months: 1 })?.periodStartOn).toBe('2026-10-25')
  })

  it('crosses the year, starts a mid-month calendar_month campaign next month and honours an explicit start', () => {
    expect(contractCampaignPeriod({ startOn: '2026-11-15', months: 3 })).toEqual({ periodStartOn: '2026-11-15', periodEndOn: '2027-01-31' })
    expect(contractCampaignPeriod({ startOn: '2026-12-15', months: 2, startsOnMode: 'calendar_month' })).toEqual({ periodStartOn: '2027-01-01', periodEndOn: '2027-02-28' })
    expect(contractCampaignPeriod({ startOn: '2026-05-10', months: 1, startsOnMode: 'explicit', explicitStartOn: '2026-07-01' })).toEqual({ periodStartOn: '2026-07-01', periodEndOn: '2026-07-31' })
  })

  it('returns null without a start or whole months', () => {
    expect(contractCampaignPeriod({ startOn: null, months: 3 })).toBeNull()
    expect(contractCampaignPeriod({ startOn: '2026-05-10', months: 0 })).toBeNull()
    expect(contractCampaignPeriod({ startOn: '2026-05-10', months: 1.5 })).toBeNull()
  })
})
