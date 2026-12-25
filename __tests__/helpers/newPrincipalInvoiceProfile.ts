import { expect } from 'vitest'
import { saveBillingSettingsAction } from '@/app/admin/billing/settings/actions'
import { loadCompanyBillingSettings } from '@/lib/billing/billingSettings'
import { IDLE_BILLING_SETTINGS_STATE } from '@/lib/billing/billingSettingsModel'

/** Kör med det nya bolaget valt i admin, innan första fakturaunderlaget bereds. */
export async function configureNewPrincipalInvoiceProfile(company: string) {
  const before = await loadCompanyBillingSettings(company)
  expect(before.missing).toContain('invoice_profile_id')

  const form = new FormData()
  form.set('expected_company_id', company)
  form.set('expected_revision', String(before.revision))
  form.set('payment_terms_due_days', '30')
  form.set('distribution_method', 'customer_choice')
  form.set('ocr_policy', 'invoice_number')
  form.set('payment_reference_policy', 'ocr')

  const result = await saveBillingSettingsAction(IDLE_BILLING_SETTINGS_STATE, form)
  expect(result, result.message).toMatchObject({ status: 'saved', revision: before.revision + 1 })
  const saved = await loadCompanyBillingSettings(company)
  expect(saved).toMatchObject({
    revision: result.revision,
    missing: [],
    values: {
      paymentTermsDueDays: 30,
      distributionMethod: 'customer_choice',
      ocrPolicy: 'invoice_number',
      paymentReferencePolicy: 'ocr',
    },
  })
  expect(saved.profileId).toBeTruthy()
}
