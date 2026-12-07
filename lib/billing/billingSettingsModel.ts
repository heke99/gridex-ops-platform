/**
 * Tenant billing configuration (payment terms and invoice profile) as OPS stores it in
 * companies.billing_settings, and as the canonical readiness owner resolves it before it freezes
 * billing_configuration_v1 on an underlay. Pure and client-safe: no database access here.
 * See docs/billing/billing-configuration.md.
 */

type JsonRecord = Record<string, unknown>

export const BILLING_SETTINGS_PERMISSION = 'billing.settings.manage'
/** Owner decision 2026-12-02: at least 20 days for every invoice, regardless of provider. */
export const PAYMENT_TERMS_MIN_DAYS = 20
export const PAYMENT_TERMS_MAX_DAYS = 90

export const DISTRIBUTION_METHOD_OPTIONS = {
  customer_choice: 'Enligt kundens avtal (e-post eller brev)',
  email: 'Endast e-post',
  postal: 'Endast brev',
} as const
export const OCR_POLICY_OPTIONS = {
  invoice_number: 'OCR-referensen skapas från fakturanumret',
  provider: 'Fakturapartnern skapar OCR-referensen',
} as const
export const PAYMENT_REFERENCE_POLICY_OPTIONS = {
  ocr: 'Kunden betalar med OCR-referens',
  invoice_number: 'Kunden anger fakturanumret',
} as const

export type DistributionMethod = keyof typeof DISTRIBUTION_METHOD_OPTIONS
export type OcrPolicy = keyof typeof OCR_POLICY_OPTIONS
export type PaymentReferencePolicy = keyof typeof PAYMENT_REFERENCE_POLICY_OPTIONS

export type BillingSettingsValues = {
  paymentTermsDueDays: number
  distributionMethod: DistributionMethod
  ocrPolicy: OcrPolicy
  paymentReferencePolicy: PaymentReferencePolicy
}

export type BillingSettingsField = keyof BillingSettingsValues | 'expectedRevision'
export type BillingSettingsFieldErrors = Partial<Record<BillingSettingsField, string>>

export type BillingSettingsActionState = {
  status: 'idle' | 'saved' | 'unchanged' | 'error'
  message: string
  revision?: number
  fieldErrors?: BillingSettingsFieldErrors
}

export const IDLE_BILLING_SETTINGS_STATE: BillingSettingsActionState = { status: 'idle', message: '' }

export type BillingSettingsMissingField =
  | 'payment_terms'
  | 'invoice_profile_id'
  | 'distribution_method'
  | 'ocr_policy'
  | 'payment_reference_policy'

export const BILLING_SETTINGS_MISSING_LABELS: Record<BillingSettingsMissingField, string> = {
  payment_terms: 'Betalvillkor (antal dagar)',
  invoice_profile_id: 'Sparad fakturaprofil',
  distribution_method: 'Hur fakturor skickas',
  ocr_policy: 'Hur OCR-referensen skapas',
  payment_reference_policy: 'Betalningsreferens',
}

function object(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

function readPath(source: JsonRecord, path: string): unknown {
  return path.split('.').reduce<unknown>((current, key) => object(current)[key], source)
}

function firstText(sources: JsonRecord[], paths: string[]): string | null {
  for (const source of sources) {
    for (const path of paths) {
      const value = readPath(source, path)
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
  }
  return null
}

function firstNumber(sources: JsonRecord[], paths: string[]): number | null {
  for (const source of sources) {
    for (const path of paths) {
      const raw = readPath(source, path)
      const value = typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && raw.trim()
          ? Number(raw)
          : Number.NaN
      if (Number.isFinite(value)) return value
    }
  }
  return null
}

/**
 * The payment terms and invoice profile the readiness owner freezes. Sources are read in order
 * (company billing_settings first, then the matching provider connection settings); within a source
 * the keys OPS saves come before older aliases. Field order is part of the frozen hash: do not reorder.
 */
export function resolveBillingTermsAndProfile(sources: JsonRecord[], providerStatus: string | null) {
  const paymentTerms = {
    dueDays: firstNumber(sources, [
      'payment_terms.due_days',
      'invoice_profile.payment_terms.due_days',
      'payment_terms_due_days',
      'due_days',
    ]),
    defaulted: false,
  }
  const billingProfileBase = {
    profileId: firstText(sources, [
      'invoice_profile.id',
      'invoice_profile.profile_id',
      'invoice_profile_id',
      'billing_profile_id',
    ]),
    status: firstText(sources, [
      'invoice_profile.status',
      'invoice_profile_status',
    ]) ?? providerStatus,
    distributionMethod: firstText(sources, [
      'invoice_profile.distribution_method',
      'distribution_method',
      'invoice_distribution_method',
      'default_preferred_channel',
    ]),
    ocrPolicy: firstText(sources, [
      'invoice_profile.ocr_policy',
      'ocr_policy',
      'default_ocr_policy',
    ]),
    paymentReferencePolicy: firstText(sources, [
      'invoice_profile.payment_reference_policy',
      'payment_reference_policy',
      'reference_policy',
      'default_payment_code',
    ]),
  }
  return { paymentTerms, billingProfileBase }
}

/** Whole days within the allowed payment terms (20–90). */
export function allowedPaymentTermsDays(days: unknown): days is number {
  return typeof days === 'number' && Number.isInteger(days) && days >= PAYMENT_TERMS_MIN_DAYS && days <= PAYMENT_TERMS_MAX_DAYS
}

/** What the company's own billing settings lack before the readiness owner can freeze them. */
export function billingSettingsMissingFields(billingSettings: unknown): BillingSettingsMissingField[] {
  const { paymentTerms, billingProfileBase } = resolveBillingTermsAndProfile([object(billingSettings)], null)
  const missing: BillingSettingsMissingField[] = []
  if (!allowedPaymentTermsDays(paymentTerms.dueDays)) missing.push('payment_terms')
  if (!billingProfileBase.profileId) missing.push('invoice_profile_id')
  if (!billingProfileBase.distributionMethod) missing.push('distribution_method')
  if (!billingProfileBase.ocrPolicy) missing.push('ocr_policy')
  if (!billingProfileBase.paymentReferencePolicy) missing.push('payment_reference_policy')
  return missing
}

function oneOf<T extends string>(options: Record<T, string>, value: unknown): T | null {
  return typeof value === 'string' && Object.hasOwn(options, value) ? value as T : null
}

export type CompanyBillingSettingsView = {
  revision: number
  savedAt: string | null
  values: { [K in keyof BillingSettingsValues]: BillingSettingsValues[K] | null } | null
  profileId: string | null
  missing: BillingSettingsMissingField[]
  consolidationIssuerConfigured: boolean
}

/** The company's stored settings as the OPS page shows them (prefill, revision, missing fields). */
export function readCompanyBillingSettings(billingSettings: unknown): CompanyBillingSettingsView {
  const settings = object(billingSettings)
  const revisionNumber = readPath(settings, 'settings_revision.number')
  const savedAt = readPath(settings, 'settings_revision.saved_at')
  const { paymentTerms, billingProfileBase } = resolveBillingTermsAndProfile([settings], null)
  const dueDays = allowedPaymentTermsDays(paymentTerms.dueDays) ? paymentTerms.dueDays : null
  const values = {
    paymentTermsDueDays: dueDays,
    distributionMethod: oneOf(DISTRIBUTION_METHOD_OPTIONS, billingProfileBase.distributionMethod),
    ocrPolicy: oneOf(OCR_POLICY_OPTIONS, billingProfileBase.ocrPolicy),
    paymentReferencePolicy: oneOf(PAYMENT_REFERENCE_POLICY_OPTIONS, billingProfileBase.paymentReferencePolicy),
  }
  const consolidation = object(readPath(settings, 'invoice_profile.consolidation'))
  return {
    revision: typeof revisionNumber === 'number' && Number.isSafeInteger(revisionNumber) && revisionNumber > 0 ? revisionNumber : 0,
    savedAt: typeof savedAt === 'string' ? savedAt : null,
    values: Object.values(values).every(value => value === null) ? null : values,
    profileId: billingProfileBase.profileId,
    missing: billingSettingsMissingFields(settings),
    consolidationIssuerConfigured: typeof consolidation.issuer_series_key === 'string' && consolidation.issuer_series_key.trim() !== '' &&
      typeof consolidation.issuer_company_id === 'string' && consolidation.issuer_company_id.trim() !== '',
  }
}

function single(formData: FormData, name: string): string | null {
  const values = formData.getAll(name)
  return values.length === 1 && typeof values[0] === 'string' ? values[0].trim() : null
}

/** Server-side validation of the OPS form. The company is never read from the form. */
export function parseBillingSettingsForm(formData: FormData):
  | { ok: true; expectedRevision: number; values: BillingSettingsValues }
  | { ok: false; fieldErrors: BillingSettingsFieldErrors } {
  const fieldErrors: BillingSettingsFieldErrors = {}

  const revisionText = single(formData, 'expected_revision')
  const expectedRevision = revisionText !== null && /^[0-9]{1,9}$/.test(revisionText) ? Number(revisionText) : null
  if (expectedRevision === null) fieldErrors.expectedRevision = 'Sidan saknar giltig version av inställningarna. Ladda om sidan.'

  const daysText = single(formData, 'payment_terms_due_days')
  const days = daysText !== null && /^[0-9]{1,2}$/.test(daysText) ? Number(daysText) : null
  if (days === null || days < PAYMENT_TERMS_MIN_DAYS || days > PAYMENT_TERMS_MAX_DAYS) {
    fieldErrors.paymentTermsDueDays = `Ange betalvillkor som hela dagar, minst ${PAYMENT_TERMS_MIN_DAYS} och högst ${PAYMENT_TERMS_MAX_DAYS}.`
  }

  const distributionMethod = oneOf(DISTRIBUTION_METHOD_OPTIONS, single(formData, 'distribution_method'))
  if (!distributionMethod) fieldErrors.distributionMethod = 'Välj hur fakturor skickas.'
  const ocrPolicy = oneOf(OCR_POLICY_OPTIONS, single(formData, 'ocr_policy'))
  if (!ocrPolicy) fieldErrors.ocrPolicy = 'Välj hur OCR-referensen skapas.'
  const paymentReferencePolicy = oneOf(PAYMENT_REFERENCE_POLICY_OPTIONS, single(formData, 'payment_reference_policy'))
  if (!paymentReferencePolicy) fieldErrors.paymentReferencePolicy = 'Välj vilken betalningsreferens kunden anger.'

  if (expectedRevision === null || days === null || Object.keys(fieldErrors).length > 0 ||
      !distributionMethod || !ocrPolicy || !paymentReferencePolicy) {
    return { ok: false, fieldErrors }
  }
  return { ok: true, expectedRevision, values: { paymentTermsDueDays: days, distributionMethod, ocrPolicy, paymentReferencePolicy } }
}
