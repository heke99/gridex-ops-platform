import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import { agreementPoaClauses, agreementPoaScopeSummary } from '@/lib/customers/agreementPoaSource'
import { ensurePoaPdfArchive } from '@/lib/customers/poaDocuments'
import { poaStoredScope } from '@/lib/customers/poaPurposes'
import { unblockWorkWaitingForUploadedPoa } from '@/lib/customers/uploadedPoaUnblock'
import { buildDocumentUploadIdempotencyKey, createAuditLogEntry, saveCustomerAuthorizationDocument, savePowerOfAttorney } from '@/lib/operations/db'
import { ensureAuthorizationScopeFromPowerOfAttorney, powerOfAttorneyCoverageFromScopes, resolveCustomerBlockersAfterSignedPowerOfAttorney } from '@/lib/operations/powerOfAttorneyWorkflow'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { AGREEMENT_POA_NOT_REGISTERED_MESSAGE, AGREEMENT_SWITCH_POA_MISSING_MESSAGE, type AgreementPoaChoice } from './agreementPowerOfAttorneyForm'

const errorText = (error: unknown) => error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? error)

/**
 * The fullmakt sections as the company's contract document for this contract words them: the
 * document frozen with a signing link, else the published template filled for the contract. Null
 * when there is neither; the certificate then says that the wording is in the agreement.
 */
async function contractPoaClauses(companyId: string, contractId: string, scopes: readonly string[]): Promise<string | null> {
  try {
    const { loadSignatureRequestContractDocument, prepareContractTemplateDocument } = await import('./contractTemplateSigning')
    const { data, error } = await tenantSelect(companyId, 'customer_contract_signature_requests', 'id')
      .eq('customer_contract_id', contractId).not('contract_document', 'is', null).order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (error) throw error
    const request = data as unknown as { id: string } | null
    if (request) {
      const frozen = await loadSignatureRequestContractDocument(companyId, request.id, contractId)
      return frozen && agreementPoaClauses(frozen.blocks, scopes)
    }
    const prepared = await prepareContractTemplateDocument({ companyId, contractId })
    return prepared.status === 'ready' ? agreementPoaClauses(prepared.document.blocks, scopes) : null
  } catch (error) {
    console.error('[contracts] fullmakt text of the contract document not read', { companyId, contractId, error: errorText(error) })
    return null
  }
}

/**
 * Registers the fullmakt a signed agreement contains, with the agreement PDF as its evidence. The
 * archived document, which every mail to the grid owner attaches, is a generated certificate; the
 * agreement itself only when staff expressly chose it. The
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
  const clauses = await contractPoaClauses(companyId, contractId, scopes)
  const poa = await savePowerOfAttorney(supabase, {
    customer_id: customerId, site_id: siteId, customer_contract_id: contractId, companyId,
    scope: poaStoredScope(scopes) as 'supplier_switch', status: 'signed', signed_at: signedAt, accepted_at: signedAt, accepted_source: 'admin_manual',
    method: 'pdf_upload', signer_name: choice.signerName, signer_identity_number: null,
    scopeSummary: {
      scopes, supplier_switch: scopes.includes('supplier_switch'), facility_information_lookup: scopes.includes('facility_information_lookup'),
      ...agreementPoaScopeSummary({ documentId: document.authorizationDocumentId, sha256: document.sha256, signedOn: validFrom, clauses,
        gridOwnerDocument: choice.sendWholeAgreement ? 'whole_agreement' : 'certificate' }),
    },
    signedScopes: scopes, valid_from: validFrom, valid_to: validTo,
    document_path: choice.sendWholeAgreement ? document.storagePath : null, notes,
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
      gridOwnerDocument: choice.sendWholeAgreement ? 'whole_agreement' : 'certificate', staffConfirmed: scopes, authorizationScopeId, uploadedPoaUnblock: unblocked, failures },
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

/**
 * After the import has signed the contract: registers the fullmakt staff stated and tells whether
 * the switch may start. Never throws and never undoes the agreement. `message` is what was done,
 * `problem` what staff must do.
 */
export async function completeAgreementPowerOfAttorney(supabase: SupabaseClient, input: Omit<Parameters<typeof registerAgreementPowerOfAttorney>[1], 'choice' | 'siteId'> & {
  siteId: string | null
  choice: AgreementPoaChoice | null
}): Promise<{ message: string | null; problem: string | null; registered: boolean }> {
  const { companyId, contractId, choice, siteId } = input
  let message: string | null = null
  if (choice) {
    if (!siteId) return { message, problem: AGREEMENT_POA_NOT_REGISTERED_MESSAGE, registered: false }
    try {
      const { warnings } = await registerAgreementPowerOfAttorney(supabase, { ...input, choice, siteId })
      message = [`Fullmakten i avtalet är registrerad och gäller till och med ${choice.validTo}.`, ...warnings].join(' ')
    } catch (error) {
      console.error('[contracts] fullmakt in signed agreement not registered', { companyId, contractId, error: errorText(error) })
      return { message, problem: AGREEMENT_POA_NOT_REGISTERED_MESSAGE, registered: false }
    }
  }
  // The switch's own database rule answers; when it cannot be read, what staff stated does.
  const covered = await contractHasSupplierSwitchPoa(companyId, contractId).catch(() => null) ?? choice?.scopes.includes('supplier_switch') ?? false
  return { message, problem: covered ? null : AGREEMENT_SWITCH_POA_MISSING_MESSAGE, registered: choice !== null }
}
