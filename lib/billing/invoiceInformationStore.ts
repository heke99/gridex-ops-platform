import { loadInvoiceCopySeller } from '@/lib/billing/invoiceCopyPdf'
import type { CompanyEnergyMix, InvoiceInformationCompany } from '@/lib/billing/invoiceLegalInformation'
import { isPublicCompanySlug, resolvePublicCompanySlug } from '@/lib/legal/publicLegalDocuments'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

type Row = Record<string, unknown>
type Read = PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
type Filtered = Read & { eq(column: string, value: unknown): Filtered; order(column: string, options: { ascending: boolean }): Filtered; maybeSingle(): Read }
/** The tables of 20261222890000 are not in the generated types yet; every read below is bound to one company. */
const companyTable = (table: 'company_energy_mixes' | 'company_invoice_information', companyId: string): Filtered =>
  (supabaseService.from.bind(supabaseService) as unknown as (name: string) => { select(columns: string): Filtered })(table)
    .select('*').eq('company_id', companyId)

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function number(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export type StoredEnergyMix = CompanyEnergyMix & { revision: number }

export type ComplaintContact = { contact: string | null; phone: string | null; email: string | null; address: string | null; description: string | null }

export type CompanyInvoiceInformation = {
  company: InvoiceInformationCompany
  orgNumber: string | null
  address: string | null
  website: string | null
  complaints: ComplaintContact
  energyMix: StoredEnergyMix[]
  /** The two latest ended years in which this company has issued invoices in Gridex. */
  salesYears: number[]
  /** 0 when the company has not saved any invoice information yet. */
  revision: number
}

/** Public company facts, invoice information and energy mix of exactly this company. No customer data. */
export async function loadCompanyInvoiceInformation(companyId: string): Promise<CompanyInvoiceInformation> {
  const thisYear = Number(stockholmDateForInstant(new Date().toISOString()).slice(0, 4))
  const [companyResult, settingsResult, mixResult, seller, ...sales] = await Promise.all([
    supabaseService.from('companies').select('id,slug,company_slug,phone,support_email,website,customer_service_hours,complaints_contact_name,'
      + 'complaints_email,complaints_phone,complaints_address_line_1,complaints_address_line_2,complaints_postal_code,complaints_city,complaints_description')
      .eq('id', companyId).maybeSingle(),
    companyTable('company_invoice_information', companyId).maybeSingle(),
    companyTable('company_energy_mixes', companyId).order('energy_year', { ascending: false }),
    loadInvoiceCopySeller(companyId),
    ...[thisYear - 1, thisYear - 2].map(year => supabaseService.from('customer_invoices').select('period_start').eq('company_id', companyId)
      .in('status', ['issued', 'sent', 'paid', 'overdue', 'credited']).gte('period_start', `${year}-01-01`).lte('period_start', `${year}-12-31`).limit(1)),
  ])
  for (const result of [companyResult, settingsResult, mixResult, ...sales]) if (result.error) throw result.error
  const company = companyResult.data as unknown as Row | null
  if (!company || company.id !== companyId) throw new Error('Bolaget hittades inte.')
  // The same rule as the public page: a slug it would not open is reported as missing.
  const slug = resolvePublicCompanySlug(company as { slug?: string | null; company_slug?: string | null })
  const settings = (settingsResult.data ?? {}) as Row
  const complaintAddress = [text(company.complaints_address_line_1), text(company.complaints_address_line_2),
    [text(company.complaints_postal_code), text(company.complaints_city)].filter(Boolean).join(' ') || null].filter(Boolean).join(', ')
  return {
    company: {
      legalName: seller?.legalName ?? null,
      slug: isPublicCompanySlug(slug) ? slug : null,
      phone: text(company.phone),
      email: text(company.support_email),
      serviceHours: text(company.customer_service_hours),
      otherServices: text(settings.other_services),
      compensationTerms: text(settings.compensation_terms),
      averageConsumerKwhPerYear: number(settings.average_consumer_kwh),
      averageBusinessKwhPerYear: number(settings.average_business_kwh),
      averageUserBasis: text(settings.average_user_basis),
    },
    orgNumber: seller?.orgNumber ?? null,
    address: seller?.addressLines.join(', ') || null,
    website: text(company.website),
    complaints: { contact: text(company.complaints_contact_name), phone: text(company.complaints_phone), email: text(company.complaints_email),
      address: complaintAddress || null, description: text(company.complaints_description) },
    energyMix: ((mixResult.data ?? []) as Row[]).map(row => ({
      year: Number(row.energy_year), revision: Number(row.revision), noSales: row.no_sales === true,
      fossilPercent: number(row.fossil_percent), renewablePercent: number(row.renewable_percent), nuclearPercent: number(row.nuclear_percent),
      co2GramsPerKwh: number(row.co2_g_per_kwh), nuclearWasteGramsPerKwh: number(row.nuclear_waste_g_per_kwh), guaranteesOfOriginPercent: number(row.guarantees_of_origin_percent),
      basis: row.disclosure_basis === 'residual_mix' || row.disclosure_basis === 'guarantees_of_origin' ? row.disclosure_basis : null, source: text(row.source),
    })),
    salesYears: sales.flatMap(result => (result.data ?? []).map(row => Number(String(row.period_start).slice(0, 4)))),
    revision: number(settings.revision) ?? 0,
  }
}

export const INVOICE_INFORMATION_SAVE_ERRORS = {
  invoice_information_permission_denied: 'Du saknar behörighet att ändra fakturainformationen för bolaget.',
  invoice_information_revision_conflict: 'Uppgifterna har ändrats av någon annan sedan sidan visades. Ladda om sidan och gör ändringen igen.',
  invoice_information_invalid: 'Uppgifterna kunde inte valideras. Kontrollera fälten och försök igen.',
  invoice_information_company_not_operational: 'Bolaget är inte i drift. Uppgifterna kan inte ändras just nu.',
  invoice_information_save_failed: 'Uppgifterna kunde inte sparas. Försök igen.',
} as const

export class InvoiceInformationSaveError extends Error {
  readonly code: keyof typeof INVOICE_INFORMATION_SAVE_ERRORS
  constructor(message: string | undefined) {
    const code = message && Object.hasOwn(INVOICE_INFORMATION_SAVE_ERRORS, message)
      ? message as keyof typeof INVOICE_INFORMATION_SAVE_ERRORS : 'invoice_information_save_failed'
    super(INVOICE_INFORMATION_SAVE_ERRORS[code])
    this.code = code
  }
}

async function save(name: string, args: Row): Promise<{ revision: number; changed: boolean }> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Row) => Read
  const { data, error } = await rpc(name, args)
  if (error) throw new InvoiceInformationSaveError(error.message)
  const receipt = data as { revision?: unknown; changed?: unknown } | null
  if (typeof receipt?.revision !== 'number' || typeof receipt.changed !== 'boolean') throw new InvoiceInformationSaveError(undefined)
  return { revision: receipt.revision, changed: receipt.changed }
}

type SaveScope = { companyId: string; actorUserId: string; expectedRevision: number }

export function saveCompanyEnergyMix(input: SaveScope & { mix: CompanyEnergyMix }) {
  const { mix } = input
  return save('gridex_save_company_energy_mix_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_energy_year: mix.year, p_expected_revision: input.expectedRevision,
    p_values: { no_sales: mix.noSales, renewable_percent: mix.renewablePercent, nuclear_percent: mix.nuclearPercent, fossil_percent: mix.fossilPercent,
      co2_g_per_kwh: mix.co2GramsPerKwh, nuclear_waste_g_per_kwh: mix.nuclearWasteGramsPerKwh, guarantees_of_origin_percent: mix.guaranteesOfOriginPercent,
      disclosure_basis: mix.basis, source: mix.source },
  })
}

export function saveCompanyInvoiceInformation(input: SaveScope & { values: Pick<InvoiceInformationCompany,
  'otherServices' | 'compensationTerms' | 'averageConsumerKwhPerYear' | 'averageBusinessKwhPerYear' | 'averageUserBasis'> }) {
  const { values } = input
  return save('gridex_save_company_invoice_information_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_expected_revision: input.expectedRevision,
    p_values: { other_services: values.otherServices, compensation_terms: values.compensationTerms, average_consumer_kwh: values.averageConsumerKwhPerYear,
      average_business_kwh: values.averageBusinessKwhPerYear, average_user_basis: values.averageUserBasis },
  })
}
