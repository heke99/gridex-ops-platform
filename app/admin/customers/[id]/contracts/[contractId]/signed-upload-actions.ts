'use server'

import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { MASTERDATA_PERMISSIONS } from '@/lib/admin/masterdataPermissions'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import { contractHasSupplierSwitchPoa, registerAgreementPowerOfAttorney } from '@/lib/customer-contracts/agreementPowerOfAttorney'
import { AgreementPoaError, parseAgreementPoaForm, type AgreementPoaChoice, type AgreementPoaField } from '@/lib/customer-contracts/agreementPowerOfAttorneyForm'
import {
  importSignedAgreementForContractWithCopy,
  type SignedAgreementCopyOutcome,
} from '@/lib/customer-contracts/importSignedAgreement'
import { salesChannelErrorFrom, type SalesChannelField } from '@/lib/customer-contracts/salesChannel'
import { FACILITY_ID_OR_POA_REQUIRED_MESSAGE, facilityIdKnownOrPoaCovers, registerSalesChannelFromForm } from '@/lib/customer-contracts/salesChannelStore'
import { resolveContractSigningChoice, todayInStockholm } from '@/lib/customer-contracts/signingMethod'
import { STAFF_DYNAMIC_PRICE_CONSENT_REQUIRED_MESSAGE } from '@/lib/customer-legal/dynamicPriceConsent'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { loadCustomerTenantContext } from '@/lib/tenant/entityGuards'
import { isUuid } from '@/lib/validation/uuid'

// Plan §11 (phase 1): a manually registered customer's existing, still
// unsigned contract gets its signed PDF from the customer card. The contract
// is read in its own company and customer on the staff client; the bytes go
// through the canonical signed-agreement import (company-bound object key,
// sha256, gridex_finalize_admin_imported_signed_agreement_v1), which moves the
// contract to signed. Signing then starts the existing switch job
// (customer_contracts_signed_operation_v1) and the customer gets one copy of
// the archived PDF (QB23). Each upload is written to audit_logs.

export type UploadSignedAgreementField = 'signed_agreement_file' | 'signed_date' | 'dynamic_price_consent' | SalesChannelField | AgreementPoaField

export type UploadSignedAgreementState =
  | { status: 'idle' }
  | { status: 'imported'; message: string; copy: SignedAgreementCopyOutcome['status']; poaWarning?: { message: string; href: string } }
  | { status: 'refused'; message: string; field?: UploadSignedAgreementField }

const PERMISSION = ['contracts.write']
const UPLOADABLE_STATUSES = new Set(['draft', 'pending_signature', 'signature_failed'])

const INVALID = 'Begäran kunde inte kontrolleras. Ladda om kundkortet och försök igen.'
const FORBIDDEN = 'Du saknar behörighet att registrera ett signerat avtal för den här kunden.'
const POA_FORBIDDEN = 'Du saknar behörighet att registrera fullmakter. Ta bort kryssen för fullmakten, eller be en kollega med behörighet att registrera avtalet.'
const POA_SITE_REQUIRED = 'Avtalet behöver en anläggning innan fullmakten kan registreras. Välj anläggning på avtalet och försök igen.'
const POA_NOT_REGISTERED = 'Avtalet är signerat, men fullmakten i avtalet kunde inte registreras. Kontrollera under Dokument om den finns där. Ladda annars upp den signerade PDF-filen som fullmakt, eller skicka en fullmaktslänk till kunden.'
const SWITCH_POA_MISSING = 'Avtalet gäller, men leverantörsbytet kan inte starta utan kundens fullmakt att byta elleverantör. Skicka en fullmaktslänk till kunden.'
const NOT_FOUND = 'Avtalet hittades inte för den här kunden.'
const ALREADY_SIGNED = 'Avtalet är redan signerat. Ett annat signerat avtal kan inte registreras på det.'
const STATE_INVALID = 'Ett signerat avtal kan bara registreras på ett utkast eller ett avtal som väntar på signering.'
const NOT_PDF = 'Filen är inte en läsbar PDF. Ladda upp det signerade avtalet som PDF.'
const NEEDS_RECONCILIATION = 'Avtalets pris- och villkorsuppgifter behöver stämmas av innan ett signerat avtal kan registreras.'
const FAILED = 'Det signerade avtalet kunde inte registreras. Kontrollera avtalets status på kundkortet innan du försöker igen.'

function field(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message)
  return String(error)
}

function refusalFor(error: unknown): { message: string; code: string; field?: UploadSignedAgreementField } {
  const sales = salesChannelErrorFrom(error)
  if (sales) return { message: sales.message, code: `sales_channel_${sales.key}`, field: sales.field }
  const text = errorText(error)
  if (text.includes(FACILITY_ID_OR_POA_REQUIRED_MESSAGE)) return { message: FACILITY_ID_OR_POA_REQUIRED_MESSAGE, code: 'facility_id_or_poa_required' }
  if (text.includes('dynamic_price_consent_required')) {
    return { message: STAFF_DYNAMIC_PRICE_CONSENT_REQUIRED_MESSAGE, code: 'dynamic_price_consent_required', field: 'dynamic_price_consent' }
  }
  if (text.includes('admin_signed_contract_import_contract_already_finalized')) return { message: ALREADY_SIGNED, code: 'already_finalized' }
  if (text.includes('admin_signed_contract_import_state_invalid')) return { message: STATE_INVALID, code: 'state_invalid' }
  if (text.includes('admin_signed_contract_import_manual_binding_requires_reconciliation')) {
    return { message: NEEDS_RECONCILIATION, code: 'manual_binding_requires_reconciliation' }
  }
  if (text.includes('admin_signed_contract_import_pdf_required')) return { message: NOT_PDF, code: 'pdf_required', field: 'signed_agreement_file' }
  if (text.includes('contract_permission_denied') || text.includes('admin_signed_contract_import_actor_required')) {
    return { message: FORBIDDEN, code: 'permission_denied' }
  }
  if (text.includes('admin_signed_contract_import_contract_not_found_for_tenant')) return { message: NOT_FOUND, code: 'contract_not_found' }
  return { message: FAILED, code: 'import_failed' }
}

function copyText(copy: SignedAgreementCopyOutcome): string {
  switch (copy.status) {
    case 'queued':
      return `En kopia av det signerade avtalet har köats till ${copy.recipient}.`
    case 'duplicate':
      return `En kopia har redan skickats eller köats till ${copy.recipient}.`
    case 'held':
      return copy.message
    case 'not_sent':
      return `Ingen kopia skickades till kunden: ${copy.message}`
    default:
      return 'Kopian till kunden kunde inte skickas just nu. Skicka den från avtalet senare.'
  }
}

async function startsAsPdf(file: File): Promise<boolean> {
  const head = Buffer.from(await file.slice(0, 5).arrayBuffer()).toString('latin1')
  return head === '%PDF-'
}

export async function uploadSignedAgreementForContractAction(
  _previous: UploadSignedAgreementState,
  formData: FormData,
): Promise<UploadSignedAgreementState> {
  const customerId = field(formData, 'customer_id')
  const contractId = field(formData, 'customer_contract_id')
  if (!isUuid(customerId) || !isUuid(contractId)) return { status: 'refused', message: INVALID }

  let companyId: string
  let actorUserId: string
  try {
    const guard = await requireAdminActionAccess(PERMISSION)
    ;({ companyId } = await loadCustomerTenantContext(customerId, guard))
    // Re-resolved in the customer's company: a permission held elsewhere never counts here.
    const scoped = await requireCompanyOperationalActionAccess(companyId, PERMISSION)
    actorUserId = scoped.userId
  } catch (error) {
    unstable_rethrow(error)
    return { status: 'refused', message: FORBIDDEN }
  }

  const supabase = await createSupabaseServerClient()
  const { data: contract, error: contractError } = await supabase
    .from('customer_contracts')
    .select('id, company_id, customer_id, status, signed_at, site_id, customer_site_id, metering_point_id')
    .eq('id', contractId)
    .eq('company_id', companyId)
    .eq('customer_id', customerId)
    .maybeSingle()
  if (contractError) {
    console.error('[contracts] signed upload contract read failed', { contractId, code: contractError.code ?? null })
    return { status: 'refused', message: FAILED }
  }
  if (!contract || contract.company_id !== companyId || contract.customer_id !== customerId) {
    return { status: 'refused', message: NOT_FOUND }
  }
  if (contract.signed_at || !UPLOADABLE_STATUSES.has(String(contract.status ?? ''))) {
    return { status: 'refused', message: contract.signed_at || ['signed', 'active'].includes(String(contract.status)) ? ALREADY_SIGNED : STATE_INVALID }
  }

  const raw = formData.get('signed_agreement_file')
  const file = raw instanceof File && raw.size > 0 ? raw : null
  const choice = resolveContractSigningChoice({ method: 'uploaded_signed', file, signedDate: field(formData, 'signed_date') })
  if (!choice.ok) {
    if (choice.errors.signedAgreementFile) return { status: 'refused', message: choice.errors.signedAgreementFile, field: 'signed_agreement_file' }
    return { status: 'refused', message: choice.errors.signedDate ?? INVALID, field: 'signed_date' }
  }
  if (!file || !(await startsAsPdf(file))) return { status: 'refused', message: NOT_PDF, field: 'signed_agreement_file' }

  const siteId = (contract.customer_site_id as string | null) ?? (contract.site_id as string | null) ?? null
  const meteringPointId = (contract.metering_point_id as string | null) ?? null
  // The fullmakt sections of the agreement, as staff state they found them; checked before anything is written.
  let poa: AgreementPoaChoice | null
  try {
    poa = parseAgreementPoaForm(formData, { signedOn: choice.signedDate ?? todayInStockholm() })
  } catch (error) {
    if (error instanceof AgreementPoaError) return { status: 'refused', message: error.message, field: error.field }
    throw error
  }
  if (poa) {
    if (!siteId) return { status: 'refused', message: POA_SITE_REQUIRED }
    try {
      // The same permission as uploading a fullmakt on the card, in the customer's own company.
      await requireCompanyOperationalActionAccess(companyId, [MASTERDATA_PERMISSIONS.WRITE])
    } catch (error) {
      unstable_rethrow(error)
      return { status: 'refused', message: POA_FORBIDDEN }
    }
  }
  const auditBase = {
    customerId, contractId, siteId, meteringPointId, previousStatus: contract.status,
    channel: 'customer_card_signed_upload', declaredSignedDate: choice.signedDate,
  }

  let imported: Awaited<ReturnType<typeof importSignedAgreementForContractWithCopy>>
  try {
    // Owner decision F9: the fullmakt is needed only to fetch a missing facility id from the grid owner.
    // The fullmakt for information in the agreement itself counts.
    if (!poa?.scopes.includes('facility_information_lookup') && !await facilityIdKnownOrPoaCovers({ companyId, customerId, siteId })) throw new Error(FACILITY_ID_OR_POA_REQUIRED_MESSAGE)
    // N37: the database refuses the import without the registration and its evidence.
    await registerSalesChannelFromForm(formData, {
      companyId, customerId, contractId, actorUserId, method: 'uploaded_agreement', signedOn: choice.signedDate,
    })
    imported = await importSignedAgreementForContractWithCopy({
      companyId, customerId, contractId, siteId, meteringPointId, file,
      declaredSignedDate: choice.signedDate,
      dynamicPriceConsentConfirmed: formData.get('dynamic_price_consent') === 'yes',
      actorUserId,
      channel: 'customer_card_signed_upload',
    })
  } catch (error) {
    unstable_rethrow(error)
    const refusal = refusalFor(error)
    console.error('[contracts] signed upload from customer card failed', { companyId, contractId, code: refusal.code, error: errorText(error) })
    try {
      await logAdminActionAndUsage({
        companyId, actorUserId, customerId,
        entityType: 'customer_contract', entityId: contractId,
        action: 'customer_contract.signed_agreement_upload_refused',
        label: 'Signerat avtal kunde inte registreras',
        metadata: { ...auditBase, refusalCode: refusal.code },
      })
    } catch (auditError) {
      console.error('[contracts] signed upload refusal audit failed', { contractId, error: errorText(auditError) })
    }
    return { status: 'refused', message: refusal.message, ...(refusal.field ? { field: refusal.field } : {}) }
  }

  try {
    await logAdminActionAndUsage({
      companyId, actorUserId, customerId,
      entityType: 'customer_contract', entityId: contractId,
      action: 'customer_contract.signed_agreement_uploaded',
      label: 'Signerat avtal registrerat från kundkortet',
      metadata: {
        ...auditBase,
        authorizationDocumentId: imported.documentId,
        documentSha256: imported.documentSha256,
        storageBucket: 'customer-documents',
        storagePath: imported.storagePath,
        customerCopy: imported.copy.status,
        powerOfAttorneyInAgreement: poa?.scopes ?? [],
      },
    })
  } catch (auditError) {
    // The import is committed (and its own row audit written); the staff
    // member must not be told to upload again.
    console.error('[contracts] signed upload audit failed after import', { contractId, error: errorText(auditError) })
  }

  // The agreement is signed; nothing below undoes it.
  let poaMessage = ''
  let poaProblem: string | null = null
  if (poa && siteId) {
    try {
      const registered = await registerAgreementPowerOfAttorney(supabase, {
        companyId, customerId, contractId, siteId, actorUserId, choice: poa,
        document: { storagePath: imported.storagePath, sha256: imported.documentSha256, authorizationDocumentId: imported.documentId, fileName: file.name, sizeBytes: file.size },
      })
      poaMessage = [` Fullmakten i avtalet är registrerad och gäller till och med ${poa.validTo}.`, ...registered.warnings].join(' ')
    } catch (error) {
      console.error('[contracts] fullmakt in signed agreement not registered', { companyId, contractId, error: errorText(error) })
      poaProblem = POA_NOT_REGISTERED
    }
  }
  if (!poaProblem) {
    // The switch's own database rule answers; when it cannot be read, what staff stated does.
    const covered = await contractHasSupplierSwitchPoa(companyId, contractId) ?? poa?.scopes.includes('supplier_switch') ?? false
    if (!covered) poaProblem = SWITCH_POA_MISSING
  }

  revalidatePath(`/admin/customers/${customerId}`)
  revalidatePath(`/admin/customers/${customerId}/contracts/${contractId}/signature`)
  return {
    status: 'imported',
    copy: imported.copy.status,
    message: `Det signerade avtalet är registrerat och avtalet är signerat. ${copyText(imported.copy)}${poaMessage}`,
    ...(poaProblem ? { poaWarning: { message: poaProblem, href: `/admin/customers/${customerId}/fullmaktslank` } } : {}),
  }
}
