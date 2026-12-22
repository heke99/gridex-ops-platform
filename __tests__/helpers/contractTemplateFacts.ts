// Synthetic contract facts (step D shape) for the template signing tests (step C).
// Invented companies and people only.
import type { ContractDocumentFacts } from '@/lib/customer-contracts/documentFacts'
import type { ContractDocumentCustomerKind, ContractDocumentProductKey } from '@/lib/contract-documents/registry'
import { poaValidityCustomerText } from '@/lib/customers/poaValidity'
import { CONTRACT_DOCUMENT_FIELDS, contractFieldAppliesTo } from '@/lib/contract-documents/fields'

export const FACTS_COMPANY_A = '00000000-0000-4000-8000-00000000000a'
export const FACTS_COMPANY_B = '00000000-0000-4000-8000-00000000000b'

type Options = {
  companyId?: string
  contractId?: string
  soleTrader?: boolean
  timeLimited?: boolean
  campaign?: ContractDocumentFacts['price']['campaign']
  noticeMonths?: number
  representativePersonalNumber?: string | null
  companyName?: string
}

const DYNAMIC: readonly string[] = ['kvartspris', 'timpris']

export function syntheticFacts(
  productKey: ContractDocumentProductKey,
  kind: ContractDocumentCustomerKind,
  options: Options = {},
): ContractDocumentFacts {
  const business = kind === 'business'
  const timeLimited = options.timeLimited ?? (productKey === 'fastpris' || productKey === 'mixpris_fast')
  const companyName = options.companyName ?? (options.companyId === FACTS_COMPANY_B ? 'Provström Syd AB' : 'Testkraft Norr AB')
  return {
    companyId: options.companyId ?? FACTS_COMPANY_A,
    contractId: options.contractId ?? '00000000-0000-4000-8000-0000000000c1',
    company: {
      legalName: companyName,
      brandName: companyName.split(' ')[0],
      kortnamn: companyName.split(' ')[0],
      organizationNumber: options.companyId === FACTS_COMPANY_B ? '559911-1118' : '559900-0006',
      postalAddress: 'Provgatan 1, 123 45 Teststad',
      address: { street: 'Provgatan 1', postalCode: '123 45', city: 'Teststad', country: 'SE' },
      supportEmail: 'kundservice@testkraft.example',
      website: 'www.testkraft.example',
      phone: '010-123 45 67',
      paymentTermsDays: 20,
      angerrattWebb: 'www.testkraft.example/angerratt',
      tingsratt: 'Teststads tingsrätt',
      betalningssatt: 'Faktura via bankgiro',
    },
    customer: {
      customerId: '00000000-0000-4000-8000-0000000000d1',
      kind,
      businessKind: business ? (options.soleTrader ? 'enskild_firma' : 'juridisk_person') : null,
      customerType: business ? 'business' : 'private',
      withdrawalRight: business ? (options.soleTrader ? 'sole_trader' : null) : 'consumer',
      name: business ? (options.soleTrader ? 'Exempelfirman Anna Andersson' : 'Exempelbolaget AB') : 'Cecilia Exempel',
      personalNumber: business ? null : '199003152346',
      organizationNumber: business ? (options.soleTrader ? '121212-1212' : '559922-2220') : null,
      address: { street: 'Kundvägen 2', postalCode: '234 56', city: 'Provby', country: 'SE' },
      phone: '070-000 00 00',
      email: 'kund@exempel.example',
      invoiceAddress: { street: 'Kundvägen 2', postalCode: '234 56', city: 'Provby', country: 'SE' },
      invoiceAddressDiffers: false,
      invoiceEmail: null,
    },
    representative: {
      required: business,
      name: business ? 'Bertil Exempel' : null,
      personalNumber: business ? (options.representativePersonalNumber === undefined ? null : options.representativePersonalNumber) : null,
    },
    site: {
      siteId: '00000000-0000-4000-8000-0000000000e1',
      address: { street: 'Kundvägen 2', postalCode: '234 56', city: 'Provby', country: 'SE' },
      addressParts: { street: 'Kundvägen 2', postalCode: '234 56', city: 'Provby' },
      facilityId: '735999000000000017',
      gridAreaId: 'TST',
      priceArea: 'SE3',
      annualConsumptionKwh: 18500,
      annualConsumptionSource: 'site',
      hasEstimatedAnnualConsumption: true,
    },
    contract: {
      contractNumber: 'AVT-2027-0001',
      contractType: productKey === 'fastpris' ? 'fixed' : 'variable_quarterly',
      status: 'draft',
      signed: false,
      product: { key: productKey, reason: null },
      termKind: timeLimited ? 'tidsbestamt' : 'tills_vidare',
      bindingMonths: timeLimited ? 24 : null,
      automaticRenewal: false,
      plannedStartOn: '2027-03-01',
      actualStartOn: null,
      endsOn: timeLimited ? '2029-02-28' : null,
      notice: options.noticeMonths ? { unit: 'months', months: options.noticeMonths } : { unit: 'days', days: 14 },
      vatRatePercent: '25',
      vatRateSource: 'contract_price_snapshot',
      quarterHourPriceConsent: DYNAMIC.includes(productKey)
        ? { required: true, basis: 'contract_type', interval: null }
        : { required: false },
    },
    price: {
      source: 'contract_price_snapshot',
      snapshotId: '00000000-0000-4000-8000-0000000000f1',
      fixedPriceOrePerKwh: productKey === 'fastpris' || productKey === 'mixpris_fast' ? 84.4 : null,
      markupOrePerKwh: productKey === 'fastpris' ? null : 2.48,
      monthlyFeeSek: 39.2,
      fixedSharePercent: productKey === 'mixpris_fast' ? 60 : null,
      managedSharePercent: productKey === 'mixpris_forvaltat' ? 70 : null,
      variableSharePercent: productKey === 'mixpris_fast' ? 40 : productKey === 'mixpris_forvaltat' ? 30 : null,
      // Every product whose templates print the purchase portfolio (the registry decides).
      portfolioId: contractFieldAppliesTo(CONTRACT_DOCUMENT_FIELDS['pris.inkopsportfolj'], productKey, kind) ? '00000000-0000-4000-8000-0000000000aa' : null,
      portfolioName: contractFieldAppliesTo(CONTRACT_DOCUMENT_FIELDS['pris.inkopsportfolj'], productKey, kind) ? 'Portfölj Stabil' : null,
      campaign: options.campaign ?? null,
    },
    powerOfAttorney: {
      required: true,
      validityChoice: null,
      validityText: poaValidityCustomerText(null),
      existing: null,
    },
    missing: {},
  }
}
