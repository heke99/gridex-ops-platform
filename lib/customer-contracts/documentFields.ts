/**
 * Plan 20261219 avtalsmallar, step D: the staff contract form fields the contract
 * templates need, parsed and validated on the server. The form (ContractForms.tsx) only
 * renders them; every rule is enforced here and again by the database where it can be
 * (customer_contracts check constraints, migration 20261231740000).
 *
 *   discount_months                       whole months 1..120 (empty: none)
 *   notice_days                           whole days 0..3650 (empty: notice in months)
 *   fixed_share_percent / managed_share_percent / portfolio_id
 *                                         mixed: shares 0..100, the variable (spot) share is
 *                                         the rest, at least two positive shares, an active
 *                                         portfolio of the same company;
 *                                         portfolio: 100 % managed, same portfolio rule
 *   business_representative_name / business_representative_personal_number
 *                                         business customers only; name 2..200 characters,
 *                                         optional personal number (stored as 12 digits),
 *                                         a personal number only together with a name
 */
import { MAX_NOTICE_DAYS } from '@/lib/customer-contracts/contractTerm'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { canonicalSwedishPersonalNumber } from '@/lib/validation/customerFields'

export const DISCOUNT_MONTHS_MAX = 120
export const REPRESENTATIVE_NAME_MIN = 2
export const REPRESENTATIVE_NAME_MAX = 200

export type DocumentFieldInvalid = { ok: false; field: string; message: string }
type Parsed<T> = { ok: true; value: T } | DocumentFieldInvalid

export type ContractMixShares = {
  spotPercent: number
  portfolioPercent: number
  fixedPercent: number
  portfolioId: string
}

export type BusinessRepresentative = { name: string | null; personalNumber: string | null }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function raw(formData: FormData, field: string): string {
  const value = formData.get(field)
  return typeof value === 'string' ? value.trim() : ''
}

/** A whole number within bounds; empty is null. "6.5", "6 mån" and "1e1" are refused, never rounded. */
export function strictWholeNumber(formData: FormData, field: string, bounds: { min: number; max: number; label: string }): Parsed<number | null> {
  const text = raw(formData, field)
  if (!text) return { ok: true, value: null }
  if (!/^\d+$/.test(text)) return { ok: false, field, message: `${bounds.label} anges i hela tal.` }
  const value = Number(text)
  if (value < bounds.min || value > bounds.max) {
    return { ok: false, field, message: `${bounds.label} ska vara mellan ${bounds.min} och ${bounds.max}.` }
  }
  return { ok: true, value }
}

export function parseDiscountMonths(formData: FormData): Parsed<number | null> {
  return strictWholeNumber(formData, 'discount_months', { min: 1, max: DISCOUNT_MONTHS_MAX, label: 'Rabattens längd (månader)' })
}

export function parseNoticeDays(formData: FormData): Parsed<number | null> {
  return strictWholeNumber(formData, 'notice_days', { min: 0, max: MAX_NOTICE_DAYS, label: 'Uppsägningstid (dagar)' })
}

function percentField(formData: FormData, field: string, label: string): Parsed<number | null> {
  const text = raw(formData, field).replace(',', '.')
  if (!text) return { ok: true, value: null }
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return { ok: false, field, message: `${label} anges i procent, 0–100.` }
  const value = Number(text)
  if (value > 100) return { ok: false, field, message: `${label} kan vara högst 100 procent.` }
  return { ok: true, value }
}

/**
 * Mix shares for a mixed or portfolio contract (null for every other type). The
 * variable (spot) share is 100 minus the fixed and managed shares; the catalog's
 * rules apply: a mix has at least two positive shares, a portfolio contract is
 * 100 % managed, a fixed share needs a fixed price.
 */
export function parseContractMixShares(formData: FormData, input: {
  contractType: string
  fixedPriceOrePerKwh: number | null
}): Parsed<ContractMixShares | null> {
  if (input.contractType !== 'mixed' && input.contractType !== 'portfolio') return { ok: true, value: null }
  const fixed = percentField(formData, 'fixed_share_percent', 'Fast andel')
  if (!fixed.ok) return fixed
  const managed = percentField(formData, 'managed_share_percent', 'Förvaltad andel')
  if (!managed.ok) return managed
  const portfolioIdText = raw(formData, 'portfolio_id')
  const portfolioId = portfolioIdText ? portfolioIdText : null
  if (portfolioId && !UUID.test(portfolioId)) return { ok: false, field: 'portfolio_id', message: 'Välj en portfölj i listan.' }
  if (!portfolioId) return { ok: false, field: 'portfolio_id', message: 'Mix- och portföljavtal kräver en portfölj.' }
  if (input.contractType === 'portfolio') {
    if ((fixed.value ?? 0) !== 0 || (managed.value ?? 100) !== 100) {
      return { ok: false, field: 'managed_share_percent', message: 'Ett portföljavtal är 100 procent förvaltat. Använd mixavtal för flera prisdelar.' }
    }
    return { ok: true, value: { spotPercent: 0, portfolioPercent: 100, fixedPercent: 0, portfolioId } }
  }
  const fixedPercent = fixed.value ?? 0
  const portfolioPercent = managed.value ?? 0
  const spotPercent = Math.round((100 - fixedPercent - portfolioPercent) * 100) / 100
  if (spotPercent < 0) {
    return { ok: false, field: 'managed_share_percent', message: 'Fast och förvaltad andel kan tillsammans vara högst 100 procent.' }
  }
  if ([spotPercent, portfolioPercent, fixedPercent].filter((share) => share > 0).length < 2) {
    return { ok: false, field: 'fixed_share_percent', message: 'Ett mixavtal måste innehålla minst två positiva prisandelar (rörlig, fast eller förvaltad).' }
  }
  if (fixedPercent > 0 && (input.fixedPriceOrePerKwh === null || input.fixedPriceOrePerKwh === undefined)) {
    return { ok: false, field: 'fixed_price_ore_per_kwh', message: 'En fast andel kräver ett fast pris (öre/kWh).' }
  }
  return { ok: true, value: { spotPercent, portfolioPercent, fixedPercent, portfolioId } }
}

/** True when the portfolio is an active portfolio of this company. */
export async function isActiveCompanyPortfolio(companyId: string, portfolioId: string): Promise<boolean> {
  const { data, error } = await tenantSelect(companyId, 'portfolios', 'id,company_id,status')
    .eq('id', portfolioId)
    .maybeSingle()
  if (error) throw error
  const row = data as { company_id?: unknown; status?: unknown } | null
  return Boolean(row && row.company_id === companyId && row.status === 'active')
}

export function isBusinessCustomerType(customerType: unknown): boolean {
  return customerType === 'business' || customerType === 'association'
}

/**
 * The business representative from the form. Empty fields are no representative.
 * Only a business customer may have one (owner decision: no BankID or ID check).
 */
export function parseBusinessRepresentative(formData: FormData, input: {
  customerType: unknown
  today?: Date
}): Parsed<BusinessRepresentative> {
  const nameText = raw(formData, 'business_representative_name').replace(/\s+/g, ' ')
  const numberText = raw(formData, 'business_representative_personal_number')
  if (!nameText && !numberText) return { ok: true, value: { name: null, personalNumber: null } }
  if (!isBusinessCustomerType(input.customerType)) {
    return { ok: false, field: 'business_representative_name', message: 'Företrädare anges bara för företagskunder.' }
  }
  if (!nameText) {
    return { ok: false, field: 'business_representative_name', message: 'Ange företrädarens namn när personnummer anges.' }
  }
  if (nameText.length < REPRESENTATIVE_NAME_MIN || nameText.length > REPRESENTATIVE_NAME_MAX || /[\p{Cc}]/u.test(nameText)) {
    return { ok: false, field: 'business_representative_name', message: `Företrädarens namn ska vara ${REPRESENTATIVE_NAME_MIN}–${REPRESENTATIVE_NAME_MAX} tecken.` }
  }
  if (!numberText) return { ok: true, value: { name: nameText, personalNumber: null } }
  const personalNumber = canonicalSwedishPersonalNumber(numberText, input.today ?? new Date())
  if (!personalNumber) {
    return { ok: false, field: 'business_representative_personal_number', message: 'Företrädarens personnummer är inte giltigt.' }
  }
  return { ok: true, value: { name: nameText, personalNumber } }
}

/** The customer's type within this company (null when the customer is not in it). */
export async function companyCustomerType(companyId: string, customerId: string): Promise<string | null> {
  const { data, error } = await tenantSelect(companyId, 'customers', 'id,company_id,customer_type')
    .eq('id', customerId)
    .maybeSingle()
  if (error) throw error
  const row = data as { company_id?: unknown; customer_type?: unknown } | null
  return row && row.company_id === companyId && typeof row.customer_type === 'string' ? row.customer_type : null
}

export type StaffContractDocumentFields = {
  discountMonths: number | null
  noticeDays: number | null
  mixShares: ContractMixShares | null
  representative: BusinessRepresentative
}

/**
 * Every template field of the staff contract form, validated for this company and
 * customer: whole numbers, shares, a portfolio that is active in this company and a
 * representative only for a business customer.
 */
export async function parseStaffContractDocumentFields(formData: FormData, input: {
  companyId: string
  customerId: string
  contractType: string
  fixedPriceOrePerKwh: number | null
  today?: Date
}): Promise<Parsed<StaffContractDocumentFields>> {
  const discountMonths = parseDiscountMonths(formData)
  if (!discountMonths.ok) return discountMonths
  const noticeDays = parseNoticeDays(formData)
  if (!noticeDays.ok) return noticeDays
  const mix = parseContractMixShares(formData, { contractType: input.contractType, fixedPriceOrePerKwh: input.fixedPriceOrePerKwh })
  if (!mix.ok) return mix
  if (mix.value && !(await isActiveCompanyPortfolio(input.companyId, mix.value.portfolioId))) {
    return { ok: false, field: 'portfolio_id', message: 'Portföljen finns inte som aktiv portfölj i bolaget.' }
  }
  const hasRepresentative = raw(formData, 'business_representative_name') !== '' || raw(formData, 'business_representative_personal_number') !== ''
  const customerType = hasRepresentative ? await companyCustomerType(input.companyId, input.customerId) : null
  const representative = parseBusinessRepresentative(formData, { customerType, today: input.today })
  if (!representative.ok) return representative
  return {
    ok: true,
    value: { discountMonths: discountMonths.value, noticeDays: noticeDays.value, mixShares: mix.value, representative: representative.value },
  }
}

/** The mix shares and portfolio frozen on an unsigned contract's price snapshot, if complete. */
export function storedContractMixShares(snapshot: unknown): ContractMixShares | null {
  const method = snapshot && typeof snapshot === 'object' ? (snapshot as Record<string, unknown>).portfolio_method : null
  if (!method || typeof method !== 'object') return null
  const { portfolio_id: portfolioId, mix_shares: shares } = method as Record<string, unknown>
  if (typeof portfolioId !== 'string' || !UUID.test(portfolioId) || !shares || typeof shares !== 'object') return null
  const read = (key: string) => {
    const value = (shares as Record<string, unknown>)[key]
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null
  }
  const spotPercent = read('spot_weight_percent')
  const portfolioPercent = read('portfolio_weight_percent')
  const fixedPercent = read('fixed_weight_percent')
  if (spotPercent === null || portfolioPercent === null || fixedPercent === null) return null
  return { spotPercent, portfolioPercent, fixedPercent, portfolioId }
}

/** The partial portfolio method stored on the contract's price snapshot for the documents. */
export function mixSharesSnapshot(shares: ContractMixShares | null): Record<string, unknown> {
  if (!shares) return {}
  return {
    portfolio_method: {
      portfolio_id: shares.portfolioId,
      mix_shares: {
        spot_weight_percent: shares.spotPercent,
        portfolio_weight_percent: shares.portfolioPercent,
        fixed_weight_percent: shares.fixedPercent,
      },
    },
  }
}

export type ManualContractFormOptions = {
  /** private or business (business and association); null when unknown. */
  customerKind: 'private' | 'business' | null
  /** Active portfolios of the company, for the mixed/portfolio select. */
  portfolioOptions: Array<{ id: string; label: string }>
}

/** What the staff manual contract form needs to show the template fields, within one company. */
export async function loadManualContractFormOptions(input: { companyId: string | null | undefined; customerId: string }): Promise<ManualContractFormOptions> {
  if (!input.companyId) return { customerKind: null, portfolioOptions: [] }
  const [customerType, portfolios] = await Promise.all([
    companyCustomerType(input.companyId, input.customerId),
    tenantSelect(input.companyId, 'portfolios', 'id,company_id,code,name,status').eq('status', 'active').order('name', { ascending: true }),
  ])
  if (portfolios.error) throw portfolios.error
  const rows = (Array.isArray(portfolios.data) ? portfolios.data : []) as Array<{ id?: unknown; company_id?: unknown; code?: unknown; name?: unknown }>
  return {
    customerKind: customerType === 'private' ? 'private' : isBusinessCustomerType(customerType) ? 'business' : null,
    portfolioOptions: rows
      .filter((row) => row.company_id === input.companyId && typeof row.id === 'string')
      .map((row) => ({
        id: row.id as string,
        label: [typeof row.name === 'string' ? row.name : null, typeof row.code === 'string' ? `(${row.code})` : null].filter(Boolean).join(' ') || (row.id as string),
      })),
  }
}
