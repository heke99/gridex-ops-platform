import { supabaseService } from '@/lib/supabase/service'
import {
  readCompanyBillingSettings,
  type BillingSettingsValues,
  type CompanyBillingSettingsView,
} from '@/lib/billing/billingSettingsModel'
import { readInvoiceReference, type InvoiceReferenceValues, type InvoiceReferenceView } from '@/lib/billing/invoiceReferenceModel'

/** Stable refusals of the native writer gridex_save_company_billing_settings_v1. */
export type BillingSettingsSaveErrorCode =
  | 'billing_settings_permission_denied'
  | 'billing_settings_revision_conflict'
  | 'billing_settings_invalid'
  | 'billing_settings_company_not_operational'
  | 'billing_settings_save_failed'

const NATIVE_CODES = new Set<BillingSettingsSaveErrorCode>([
  'billing_settings_permission_denied',
  'billing_settings_revision_conflict',
  'billing_settings_invalid',
  'billing_settings_company_not_operational',
])

export class BillingSettingsSaveError extends Error {
  constructor(readonly code: BillingSettingsSaveErrorCode) {
    super(code)
    this.name = 'BillingSettingsSaveError'
  }
}

/** The stored billing settings of exactly this company (server-side read, filtered by id). */
export async function loadCompanyBillingSettings(companyId: string): Promise<CompanyBillingSettingsView & { reference: InvoiceReferenceView }> {
  const { data, error } = await supabaseService
    .from('companies')
    .select('id,billing_settings,support_email,phone')
    .eq('id', companyId)
    .maybeSingle()
  if (error) throw error
  if (!data || data.id !== companyId) throw new Error('Bolaget hittades inte.')
  return { ...readCompanyBillingSettings(data.billing_settings), reference: readInvoiceReference(data) }
}

/**
 * Saves payment terms and invoice profile through the single native writer. The database checks the
 * actor's permission in exactly this company, validates, versions and writes the audit row in one
 * transaction. Callers pass the company from the server context only.
 */
export async function saveCompanyBillingSettings(input: {
  companyId: string
  actorUserId: string
  expectedRevision: number
  values: BillingSettingsValues
}): Promise<{ revision: number; changed: boolean; profileId: string }> {
  const { data, error } = await supabaseService.rpc('gridex_save_company_billing_settings_v1', {
    p_company_id: input.companyId,
    p_actor_user_id: input.actorUserId,
    p_expected_revision: input.expectedRevision,
    p_settings: {
      payment_terms_due_days: input.values.paymentTermsDueDays,
      distribution_method: input.values.distributionMethod,
      ocr_policy: input.values.ocrPolicy,
      payment_reference_policy: input.values.paymentReferencePolicy,
    },
  })
  if (error) {
    const code = error.message as BillingSettingsSaveErrorCode
    throw new BillingSettingsSaveError(NATIVE_CODES.has(code) ? code : 'billing_settings_save_failed')
  }
  const receipt = data as { revision?: unknown; changed?: unknown; profileId?: unknown } | null
  if (!receipt || typeof receipt.revision !== 'number' || typeof receipt.changed !== 'boolean' || typeof receipt.profileId !== 'string') {
    throw new BillingSettingsSaveError('billing_settings_save_failed')
  }
  return { revision: receipt.revision, changed: receipt.changed, profileId: receipt.profileId }
}

/** Sparar bolagets hänvisningar till fakturan. Fakturor och fakturafiler ändras inte. */
export async function saveCompanyInvoiceReference(input: {
  companyId: string
  actorUserId: string
  expectedRevision: number
  values: InvoiceReferenceValues
}): Promise<{ revision: number; changed: boolean }> {
  // Funktionen finns inte i de genererade typerna förrän nästa databasbild.
  const rpc = supabaseService.rpc as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>
  const { data, error } = await rpc.call(supabaseService, 'gridex_save_company_invoice_reference_v1', {
    p_company_id: input.companyId,
    p_actor_user_id: input.actorUserId,
    p_expected_revision: input.expectedRevision,
    p_reference: { information_url: input.values.informationUrl, terms_url: input.values.termsUrl, advice_contact: input.values.adviceContact },
  })
  if (error) {
    const code = error.message as BillingSettingsSaveErrorCode
    throw new BillingSettingsSaveError(NATIVE_CODES.has(code) ? code : 'billing_settings_save_failed')
  }
  const receipt = data as { revision?: unknown; changed?: unknown } | null
  if (typeof receipt?.revision !== 'number' || typeof receipt.changed !== 'boolean') throw new BillingSettingsSaveError('billing_settings_save_failed')
  return { revision: receipt.revision, changed: receipt.changed }
}
