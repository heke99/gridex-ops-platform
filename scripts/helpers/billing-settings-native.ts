// Native-test seed of a company's payment terms and invoice profile through the single OPS writer
// (saveCompanyBillingSettings -> gridex_save_company_billing_settings_v1, real permission oracle and audit row).
// Invoice preparation refuses a company without them (InvoiceBillingSettingsNotFrozenError) and the writer refuses
// terms under 20 days, so every native chain that prepares invoices saves them per company before preparing.
import { loadCompanyBillingSettings, saveCompanyBillingSettings } from '@/lib/billing/billingSettings'
import type { BillingSettingsValues } from '@/lib/billing/billingSettingsModel'
import { createCustomerRecordRetentionNativeUser as nativeUser } from '@/scripts/helpers/ediel-customer-record-retention-native-fixture'

export const NATIVE_BILLING_SETTINGS = {
  paymentTermsDueDays: 30,
  distributionMethod: 'customer_choice',
  ocrPolicy: 'invoice_number',
  paymentReferencePolicy: 'ocr',
} as const satisfies BillingSettingsValues

/** Saves the company's settings as a dedicated billing-settings manager of exactly that company; returns the writer receipt. */
export async function seedCompanyBillingSettingsNative(companyId: string, values: BillingSettingsValues = NATIVE_BILLING_SETTINGS) {
  const manager = await nativeUser(companyId, ['billing.settings.manage', 'billing_underlay.read'])
  const { revision } = await loadCompanyBillingSettings(companyId)
  const receipt = await saveCompanyBillingSettings({ companyId, actorUserId: manager.id, expectedRevision: revision, values })
  if (receipt.revision !== revision + 1 || receipt.profileId !== `ops:${companyId}:r${receipt.revision}`) {
    throw new Error(`billing_settings_seed_unexpected:${JSON.stringify(receipt)}`)
  }
  return { ...receipt, managerId: manager.id }
}
