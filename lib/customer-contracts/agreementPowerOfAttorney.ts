import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import { ensurePoaPdfArchive } from '@/lib/customers/poaDocuments'
import { poaStoredScope } from '@/lib/customers/poaPurposes'
import { unblockWorkWaitingForUploadedPoa } from '@/lib/customers/uploadedPoaUnblock'
import { buildDocumentUploadIdempotencyKey, createAuditLogEntry, saveCustomerAuthorizationDocument, savePowerOfAttorney } from '@/lib/operations/db'
import { ensureAuthorizationScopeFromPowerOfAttorney, powerOfAttorneyCoverageFromScopes, resolveCustomerBlockersAfterSignedPowerOfAttorney } from '@/lib/operations/powerOfAttorneyWorkflow'
import { supabaseService } from '@/lib/supabase/service'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import type { AgreementPoaChoice } from './agreementPowerOfAttorneyForm'

const errorText = (error: unknown) => error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? error)

/**
 * Registers the fullmakt a signed agreement contains, with the agreement PDF as its evidence. The
 * same steps as a fullmakt uploaded on the customer card (uploadCustomerAuthorizationDocumentAction):
 * the signed fullmakt bound to the contract and its facility, its document, the scope, the archive,
 * and the work that waited for it. Call it after the import has signed the contract, on the staff
 * client of a user with masterdata.write in the customer's company.
 */
export async function registerAgreementPowerOfAttorney(supabase: SupabaseClient, input: {
  companyId: string
  customerId: string
  contractId: string
  siteId: string
  actorUserId: string
  choice: AgreementPoaChoice
  document: { storagePath: string; sha256: string; fileName: string; sizeBytes: number; authorizationDocumentId: string }
  now?: Date
}): Promise<{ powerOfAttorneyId: string; warnings: string[] }> {
  const { companyId, customerId, contractId, siteId, actorUserId, choice, document } = input
  const now = input.now ?? new Date()
  const { scopes, validFrom, validTo } = choice
  // A signature today is accepted now; the start of the day can still be ahead in UTC.
  const signedAt = validFrom === currentStockholmCalendarDate(now) ? now.toISOString() : validFrom
  const notes = 'Fullmakten finns i det uppladdade signerade avtalet. Handläggaren har kontrollerat kundens kryss och underskrift.'
  const poa = await savePowerOfAttorney(supabase, {
    customer_id: customerId, site_id: siteId, customer_contract_id: contractId, companyId,
    scope: poaStoredScope(scopes) as 'supplier_switch', status: 'signed', signed_at: signedAt, accepted_at: signedAt, accepted_source: 'admin_manual',
    method: 'pdf_upload', signer_name: choice.signerName, signer_identity_number: null,
    scopeSummary: {
      scopes, supplier_switch: scopes.includes('supplier_switch'), facility_information_lookup: scopes.includes('facility_information_lookup'),
      source: 'signed_agreement_upload', agreement_document_id: document.authorizationDocumentId, agreement_sha256: document.sha256,
    },
    signedScopes: scopes, valid_from: validFrom, valid_to: validTo, document_path: document.storagePath, notes,
  })
  const saved = await saveCustomerAuthorizationDocument(supabase, {
    companyId, customer_id: customerId, site_id: siteId, customer_contract_id: contractId, power_of_attorney_id: poa.id,
    document_type: 'power_of_attorney', status: 'active', title: 'Fullmakt i signerat avtal',
    file_name: document.fileName, mime_type: 'application/pdf', file_size_bytes: document.sizeBytes,
    storage_bucket: 'customer-documents', file_path: document.storagePath, file_checksum: document.sha256,
    upload_idempotency_key: buildDocumentUploadIdempotencyKey({ customerId, siteId, documentType: 'power_of_attorney', fileChecksum: document.sha256 }),
    notes, metadata: { signedScopes: scopes, agreementDocumentId: document.authorizationDocumentId },
  })
  const authorizationScopeId = await ensureAuthorizationScopeFromPowerOfAttorney({
    companyId, actorUserId, customerId, powerOfAttorneyId: poa.id, authorizationDocumentId: saved.id,
    coverage: powerOfAttorneyCoverageFromScopes(scopes), signedScopes: scopes, validFrom, validTo,
    evidenceNote: 'Fullmakt i uppladdat signerat avtal, kontrollerad av handläggare.',
  })

  // The fullmakt is stored. What follows is retried elsewhere; a failure is told and audited.
  const warnings: string[] = []
  const failures: Record<string, string> = {}
  const step = async (name: string, warning: string, run: () => Promise<unknown>) => {
    try {
      return await run()
    } catch (error) {
      failures[name] = errorText(error)
      warnings.push(warning)
      return null
    }
  }
  await step('blockers', 'Kundens ärende om saknad fullmakt kunde inte stängas. Stäng det från kundkortet.', () =>
    resolveCustomerBlockersAfterSignedPowerOfAttorney({ companyId, actorUserId, customerId, siteId, powerOfAttorneyId: poa.id, authorizationDocumentId: saved.id }))
  await step('archive', 'Fullmaktens PDF kunde inte arkiveras ännu. Den arkiveras igen innan den skickas till nätägaren.', () =>
    ensurePoaPdfArchive({ companyId, customerId, powerOfAttorneyId: poa.id }))
  const unblocked = await step('unblock', 'Väntande arbete kunde inte startas om automatiskt. Starta om det från kundkortet.', () =>
    unblockWorkWaitingForUploadedPoa({ companyId, customerId, siteId, powerOfAttorneyId: poa.id, authorizationDocumentId: saved.id, uploadedAt: now.toISOString(), actorUserId }))
  await createAuditLogEntry(supabase, {
    companyId, actorUserId, entityType: 'power_of_attorney', entityId: poa.id, action: 'power_of_attorney.registered_from_signed_agreement',
    newValues: { scopes, valid_from: validFrom, valid_to: validTo, customer_contract_id: contractId, customer_authorization_document_id: saved.id },
    metadata: { customerId, siteId, contractId, agreementDocumentId: document.authorizationDocumentId, agreementSha256: document.sha256,
      staffConfirmed: scopes, authorizationScopeId, uploadedPoaUnblock: unblocked, failures },
  })
  return { powerOfAttorneyId: poa.id, warnings }
}

/** The supplier switch's own database rule (the fullmakt that authorizes it for this contract); null when the rule cannot be read. */
export async function contractHasSupplierSwitchPoa(companyId: string, contractId: string): Promise<boolean | null> {
  const { data, error } = await supabaseService.rpc('gridex_supplier_switch_power_of_attorney_v1', { p_company_id: companyId, p_contract_id: contractId })
  if (error) {
    console.error('[contracts] switch fullmakt check failed', { companyId, contractId, code: error.code ?? null })
    return null
  }
  return typeof data === 'string'
}
