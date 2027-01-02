'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { parseInvoiceReferenceForm, type InvoiceReferenceActionState } from '@/lib/billing/invoiceReferenceModel'
import { BillingSettingsSaveError, saveCompanyBillingSettings, saveCompanyInvoiceReference, type BillingSettingsSaveErrorCode } from '@/lib/billing/billingSettings'
import {
  BILLING_SETTINGS_PERMISSION,
  parseBillingSettingsForm,
  type BillingSettingsActionState,
} from '@/lib/billing/billingSettingsModel'
import {
  DueDayDeviationError,
  documentDueDayDeviation,
  revokeDueDayDeviation,
  type DueDayDeviationErrorCode,
} from '@/lib/billing/invoiceDueDayDeviations'

const FORBIDDEN = 'Du saknar behörighet att ändra faktureringsinställningar för bolaget.'

function settingsFailure(code: BillingSettingsSaveErrorCode) {
  if (code === 'billing_settings_invalid') return adminProblem('GX-BILLING-INPUT',SAVE_ERRORS[code],'input')
  if (code === 'billing_settings_save_failed') return adminProblem('GX-BILLING-SAVE',SAVE_ERRORS[code],'verify')
  return SAVE_ERRORS[code]
}

function deviationFailure(code: DueDayDeviationErrorCode) {
  if (code === 'invoice_due_day_deviation_failed') return adminProblem('GX-BILLING-DUE',DEVIATION_ERRORS[code],'verify')
  return DEVIATION_ERRORS[code]
}

const SAVE_ERRORS: Record<BillingSettingsSaveErrorCode, string> = {
  billing_settings_permission_denied: FORBIDDEN,
  billing_settings_revision_conflict: 'Inställningarna har ändrats av någon annan sedan sidan visades. Ladda om sidan och gör ändringen igen.',
  billing_settings_invalid: 'Inställningarna kunde inte valideras. Kontrollera fälten och försök igen.',
  billing_settings_company_not_operational: 'Bolaget är inte i drift. Inställningarna kan inte ändras just nu.',
  billing_settings_save_failed: 'Faktureringsinställningarna kunde inte sparas. Försök igen.',
}

/** Behörighet och bolag prövas på servern. Formuläret visar bara vilket bolag sidan gällde. */
async function settingsScope(formData: FormData): Promise<{ refusal: string } | { actor: Awaited<ReturnType<typeof requireAdminActionAccess>>; companyId: string }> {
  let actor: Awaited<ReturnType<typeof requireAdminActionAccess>>
  try {
    actor = await requireAdminActionAccess([BILLING_SETTINGS_PERMISSION])
  } catch {
    return { refusal: FORBIDDEN }
  }
  const { companyId } = await resolveAdminSelectedCompanyReadScope(actor, { allowMissing: true })
  if (!companyId) return { refusal: 'Välj ett bolag innan du ändrar faktureringsinställningar.' }
  const shown = formData.getAll('expected_company_id')
  if (shown.length !== 1 || shown[0] !== companyId) {
    return { refusal: 'Bolagsvalet har ändrats sedan sidan visades. Ladda om sidan och kontrollera inställningarna igen.' }
  }
  try {
    await requireCompanyOperationalForWrites(companyId)
  } catch (error) {
    return { refusal: error instanceof Error ? error.message : SAVE_ERRORS.billing_settings_company_not_operational }
  }
  return { actor, companyId }
}

/** Sparar hänvisningarna till fakturan. De används inte på någon faktura ännu. */
export async function saveInvoiceReferenceAction(
  _previous: InvoiceReferenceActionState,
  formData: FormData,
): Promise<InvoiceReferenceActionState> {
  const scope = await settingsScope(formData)
  if ('refusal' in scope) return { status: 'error', message: scope.refusal }
  const parsed = parseInvoiceReferenceForm(formData)
  if (!parsed.ok) return { status: 'error', message: 'Kontrollera de markerade fälten.', fieldErrors: parsed.fieldErrors }
  try {
    const receipt = await saveCompanyInvoiceReference({
      companyId: scope.companyId, actorUserId: scope.actor.userId, expectedRevision: parsed.expectedRevision, values: parsed.values,
    })
    if (!receipt.changed) return { status: 'unchanged', revision: receipt.revision, message: 'Inga ändringar att spara.' }
    revalidatePath('/admin/billing/settings')
    revalidatePath('/admin/operations/lagkrav')
    return { status: 'saved', revision: receipt.revision, message: 'Uppgifterna är sparade. De läggs inte på fakturan ännu.' }
  } catch (error) {
    return { status: 'error', message: settingsFailure(error instanceof BillingSettingsSaveError ? error.code : 'billing_settings_save_failed') }
  }
}

/**
 * Saves the selected company's payment terms and invoice profile. The company comes from the
 * server-validated selection only; the form's expected_company_id just proves the page showed the
 * same company. The native writer re-checks permission, validates, versions and audits.
 */
export async function saveBillingSettingsAction(
  _previous: BillingSettingsActionState,
  formData: FormData,
): Promise<BillingSettingsActionState> {
  const scope = await settingsScope(formData)
  if ('refusal' in scope) return { status: 'error', message: scope.refusal }
  const { actor, companyId } = scope

  const parsed = parseBillingSettingsForm(formData)
  if (!parsed.ok) return { status: 'error', message: 'Kontrollera de markerade fälten.', fieldErrors: parsed.fieldErrors }

  try {
    const receipt = await saveCompanyBillingSettings({
      companyId,
      actorUserId: actor.userId,
      expectedRevision: parsed.expectedRevision,
      values: parsed.values,
    })
    if (!receipt.changed) return { status: 'unchanged', revision: receipt.revision, message: 'Inga ändringar att spara.' }
    revalidatePath('/admin/billing/settings')
    revalidatePath('/admin/billing')
    return {
      status: 'saved',
      revision: receipt.revision,
      message: `Faktureringsinställningarna sparades (version ${receipt.revision}). De gäller fakturor som bereds från och med nu; redan beredda fakturor behåller sina värden.`,
    }
  } catch (error) {
    const code = error instanceof BillingSettingsSaveError ? error.code : 'billing_settings_save_failed'
    return { status: 'error', message: settingsFailure(code) }
  }
}

export type DueDayDeviationActionState = { status: 'idle' | 'saved' | 'error'; message: string }

const DEVIATION_ERRORS: Record<DueDayDeviationErrorCode, string> = {
  invoice_due_day_deviation_permission_denied: FORBIDDEN,
  invoice_due_day_deviation_invalid: 'Fyll i kund, grund (minst 10 tecken), dokumentreferens, dokumentationsdatum (inte i framtiden) och en giltighetsperiod där slutdatum inte är före startdatum.',
  invoice_due_day_deviation_customer_missing: 'Kunden finns inte i det valda bolaget.',
  invoice_due_day_deviation_overlap: 'Kunden har redan en aktiv dokumenterad avvikelse som överlappar perioden. Återkalla den först.',
  invoice_due_day_deviation_missing: 'Avvikelsen finns inte i det valda bolaget.',
  invoice_due_day_deviation_failed: 'Avvikelsen kunde inte sparas. Försök igen.',
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE = /^\d{4}-\d{2}-\d{2}$/

function field(formData: FormData, name: string) {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

// The documentation date as an instant that is never in the future: today means now, an earlier day means its noon.
function documentedAtInstant(date: string) {
  const now = new Date()
  return date === stockholmDateForInstant(now.toISOString()) ? now.toISOString() : `${date}T12:00:00Z`
}

async function deviationScope(formData: FormData): Promise<{ companyId: string; actorUserId: string } | DueDayDeviationActionState> {
  let actor: Awaited<ReturnType<typeof requireAdminActionAccess>>
  try {
    actor = await requireAdminActionAccess([BILLING_SETTINGS_PERMISSION])
  } catch {
    return { status: 'error', message: FORBIDDEN }
  }
  const { companyId } = await resolveAdminSelectedCompanyReadScope(actor, { allowMissing: true })
  if (!companyId) return { status: 'error', message: 'Välj ett bolag först.' }
  const shown = formData.getAll('expected_company_id')
  if (shown.length !== 1 || shown[0] !== companyId) {
    return { status: 'error', message: adminProblem('GX-BILLING-D23', 'Bolagsvalet har ändrats sedan sidan visades. Ladda om sidan och försök igen.', 'access') }
  }
  try {
    await requireCompanyOperationalForWrites(companyId)
  } catch (error) {
    return { status: 'error', message: error instanceof Error ? error.message : DEVIATION_ERRORS.invoice_due_day_deviation_failed }
  }
  return { companyId, actorUserId: actor.userId }
}

/**
 * Documents a customer's deviation from the consumer 28th main rule (Elhandel 2025 K 4.1). The 20-day minimum from
 * the send date still applies. The company comes from the server selection; the native command re-checks permission.
 */
export async function documentDueDayDeviationAction(
  _previous: DueDayDeviationActionState,
  formData: FormData,
): Promise<DueDayDeviationActionState> {
  const scope = await deviationScope(formData)
  if ('status' in scope) return scope
  const customerId = field(formData, 'customer_id')
  const documentedOn = field(formData, 'documented_at')
  const validFrom = field(formData, 'valid_from')
  const validTo = field(formData, 'valid_to')
  const basis = field(formData, 'basis')
  const documentReference = field(formData, 'document_reference')
  if (!UUID.test(customerId) || !DATE.test(documentedOn) || !DATE.test(validFrom) || !DATE.test(validTo) ||
      basis.length < 10 || documentReference.length < 3 || validTo < validFrom) {
    return { status: 'error', message: DEVIATION_ERRORS.invoice_due_day_deviation_invalid }
  }
  try {
    await documentDueDayDeviation({ ...scope, customerId, basis, documentReference,
      documentedAt: documentedAtInstant(documentedOn), validFrom, validTo })
  } catch (error) {
    return { status: 'error', message: deviationFailure(error instanceof DueDayDeviationError ? error.code : 'invoice_due_day_deviation_failed') }
  }
  revalidatePath('/admin/billing/settings')
  return { status: 'saved', message: 'Avvikelsen är dokumenterad. Den gäller fakturor som skickas inom perioden.' }
}

export async function revokeDueDayDeviationAction(
  _previous: DueDayDeviationActionState,
  formData: FormData,
): Promise<DueDayDeviationActionState> {
  const scope = await deviationScope(formData)
  if ('status' in scope) return scope
  const deviationId = field(formData, 'deviation_id')
  const reason = field(formData, 'reason')
  if (!UUID.test(deviationId) || reason.length < 3) {
    return { status: 'error', message: 'Ange en anledning (minst 3 tecken) för att återkalla avvikelsen.' }
  }
  try {
    await revokeDueDayDeviation({ ...scope, deviationId, reason })
  } catch (error) {
    return { status: 'error', message: deviationFailure(error instanceof DueDayDeviationError ? error.code : 'invoice_due_day_deviation_failed') }
  }
  revalidatePath('/admin/billing/settings')
  return { status: 'saved', message: 'Avvikelsen är återkallad. Fakturor som skickas härefter flyttas till den 28:e.' }
}
