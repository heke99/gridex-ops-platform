import { adminProblem } from '@/lib/admin/adminProblem'
// Extracted from document-actions.ts; keep public imports on the facade module.
import { documentAdvice, endedMandateAdvice, periodAdvice } from '@/lib/admin/customerCardAdvice'
import { customerCalendarE73Selection } from '@/lib/ediel/flows/e73CustomerCalendar'
import { revalidatePath } from 'next/cache'

import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { MASTERDATA_PERMISSIONS } from '@/lib/admin/masterdataPermissions'

import { supabaseService } from '@/lib/supabase/service'
import { assertCustomerSiteTenant } from '@/lib/tenant/entityGuards'
import { archiveCustomerAuthorizationDocument, createAuditLogEntry, getCustomerAuthorizationDocumentById, listActiveCustomerAuthorizationDocumentsByScope, getPowerOfAttorneyById, buildDocumentUploadIdempotencyKey, findExistingCustomerAuthorizationDocumentByFingerprint, saveCustomerAuthorizationDocument, savePowerOfAttorney, setCustomerAuthorizationDocumentAsActive, syncCustomerOperationsForCustomer, syncCustomerOperationsForSite } from '@/lib/operations/db'

import { ensureInitialSwitchEdielAutomation } from '@/lib/operations/edielAutomation'

import { ensureAuthorizationScopeFromPowerOfAttorney, getSignedPowerOfAttorneyCoverage, powerOfAttorneyCoverageFromScopes, requeueCustomerApplicationContinuationAfterVerifiedPowerOfAttorney, resolveCustomerBlockersAfterSignedPowerOfAttorney } from '@/lib/operations/powerOfAttorneyWorkflow'
import type { CustomerAuthorizationDocumentRow } from '@/lib/operations/types'
import { assertPoaStatusChangeAllowed, requirePoaVerificationDecision, reviewPoaVerification } from '@/lib/customers/poaVerificationReview'
import { derivePowerOfAttorneyLifecycleStatus, poaSignedAt } from '@/lib/customers/poaReadiness'

import type { CustomerDocumentActionContext, UploadCustomerAuthorizationDocumentActionState } from './document-actions.part-1'
import { buildCustomerDocumentPath, buildFileChecksum, ensureSwitchRequestAndOutboundFromDocument, formValue, formatMessageLines, handleArchivedDocumentLinkedRecords, isIsoDateBefore, normalizeDateOrNull, normalizeSwitchRequestType, queueGridOwnerRequestsFromDocument, requireCustomerDocumentActionContext, resolveUploadAutomationDecision, toBoolean } from './document-actions.part-1'

export async function uploadCustomerAuthorizationDocumentAction(
  _previousState: UploadCustomerAuthorizationDocumentActionState,
  formData: FormData
): Promise<UploadCustomerAuthorizationDocumentActionState> {
  const guard = await requireAdminActionAccess([MASTERDATA_PERMISSIONS.WRITE])

  const actor = { id: guard.userId }
  const supabase = await createSupabaseServerClient()

  const customerId = formValue(formData, 'customer_id') ?? ''
  const siteId = formValue(formData, 'site_id') || null
  const switchContractId = formValue(formData, 'poa_contract_id') || null
  const documentType =
    (formValue(formData, 'document_type') as
      | 'power_of_attorney'
      | 'complete_agreement'
      | null) ?? 'power_of_attorney'

  const title = formValue(formData, 'title') || null
  const reference = formValue(formData, 'reference') || null
  const notes = formValue(formData, 'notes') || null
  const validFrom = normalizeDateOrNull(formValue(formData, 'valid_from'))
  const validTo = normalizeDateOrNull(formValue(formData, 'valid_to'))
  const requestedStartDate = normalizeDateOrNull(
    formValue(formData, 'requested_start_date')
  )
  const requestedPeriodStart = normalizeDateOrNull(
    formValue(formData, 'requested_period_start')
  )
  const requestedPeriodEnd = normalizeDateOrNull(
    formValue(formData, 'requested_period_end')
  )
  const externalReference = formValue(formData, 'external_reference') || null

  const markAsSigned = toBoolean(formData, 'mark_as_signed')
  const syncToPowerOfAttorney = toBoolean(formData, 'sync_to_power_of_attorney')
  // Manual-intake evidence so an uploaded signed PDF can later be used for
  // external grid-owner communication (signer + method + snapshot).
  const signerName = formValue(formData, 'signer_name') || null
  const signerIdentityNumber = formValue(formData, 'signer_identity_number') || null
  const signedDate = normalizeDateOrNull(formValue(formData, 'signed_date'))
  const selectedPoaScopes = formData
    .getAll('poa_scope')
    .map((value) => String(value).trim())
    .filter(Boolean)
  const poaScopes = selectedPoaScopes.length > 0 ? selectedPoaScopes : ['supplier_switch', 'facility_information_lookup']
  const setAsActive = toBoolean(formData, 'set_as_active')
  const archivePreviousActive = toBoolean(formData, 'archive_previous_active')
  const autoCreateGridOwnerRequests = toBoolean(
    formData,
    'auto_create_grid_owner_requests'
  )
  const includeCustomerMasterdata = toBoolean(
    formData,
    'include_customer_masterdata'
  )
  const includeMeterValues = toBoolean(formData, 'include_meter_values')
  const includeBillingUnderlay = toBoolean(
    formData,
    'include_billing_underlay'
  )
  const autoCreateSwitchRequest = toBoolean(formData, 'auto_create_switch_request')
  const autoQueueSwitchOutbound = toBoolean(
    formData,
    'auto_queue_switch_outbound'
  )
  const autoSendRequestsAfterSignedFullmakt = toBoolean(
    formData,
    'auto_send_requests_after_signed_fullmakt'
  )
  const autoSendRequestsAfterUploadedFullmakt = toBoolean(
    formData,
    'auto_send_requests_after_uploaded_fullmakt'
  )
  const replaceDocumentId = formValue(formData, 'replace_document_id') || null
  const requestType = normalizeSwitchRequestType(formValue(formData, 'request_type'))
  const fileValue = formData.get('document_file')

  if (!customerId) {
    return {
      status: 'error',
      message: 'Välj kund innan du laddar upp dokumentet.',
      documentId: null,
      duplicateDocumentId: null,
    }
  }

  let actionContext: CustomerDocumentActionContext
  let switchContract: { id: string; pointId: string | null } | null = null
  try {
    actionContext = await requireCustomerDocumentActionContext(customerId, guard)
    await assertCustomerSiteTenant({ companyId: actionContext.companyId, customerId, siteId })
    // The operator must explicitly select both the contract and the signed
    // scope. Verify them before writing the file or creating a new mandate.
    if (switchContractId) {
      if (!siteId || documentType !== 'power_of_attorney' || !markAsSigned || !selectedPoaScopes.includes('supplier_switch')) {
        throw new Error('Välj anläggning och bekräfta att den signerade fullmakten omfattar leverantörsbyte.')
      }
      const { data: contract, error } = await supabase.from('customer_contracts')
        .select('id,site_id,customer_site_id,metering_point_id')
        .eq('company_id', actionContext.companyId).eq('customer_id', customerId)
        .eq('id', switchContractId).eq('status', 'signed').maybeSingle()
      if (error || !contract || (contract.customer_site_id ?? contract.site_id) !== siteId ||
          (contract.site_id && contract.site_id !== siteId)) {
        throw new Error('Välj ett signerat avtal för den här kunden och anläggningen.')
      }
      if (contract.metering_point_id) {
        const point = await supabase.from('metering_points').select('id')
          .eq('company_id', actionContext.companyId).eq('site_id', siteId)
          .eq('customer_id', customerId).eq('id', contract.metering_point_id).maybeSingle()
        if (point.error || !point.data) {
          throw new Error('Avtalets mätpunkt kunde inte bekräftas för anläggningen.')
        }
      }
      switchContract = { id: contract.id, pointId: contract.metering_point_id ?? null }
    }
  } catch (error) {
    return {
      status: 'error',
      message: documentAdvice(error),
      documentId: null,
      duplicateDocumentId: null,
    }
  }

  if (!(fileValue instanceof File) || fileValue.size === 0) {
    return {
      status: 'error',
      message: 'Du måste välja en fil att ladda upp.',
      documentId: null,
      duplicateDocumentId: null,
    }
  }

  if (isIsoDateBefore(validTo, validFrom)) {
    return {
      status: 'error',
      message: 'Giltig till kan inte vara tidigare än giltig från.',
      documentId: null,
      duplicateDocumentId: null,
    }
  }

  if (isIsoDateBefore(requestedPeriodEnd, requestedPeriodStart)) {
    return {
      status: 'error',
      message: 'Begär period till kan inte vara tidigare än begär period från.',
      documentId: null,
      duplicateDocumentId: null,
    }
  }

  let meteringSelection: ReturnType<typeof customerCalendarE73Selection> | null = null
  if (autoCreateGridOwnerRequests && includeMeterValues) {
    try {
      meteringSelection = customerCalendarE73Selection(requestedPeriodStart, requestedPeriodEnd, formValue(formData, 'metering_ediel_environment'))
    } catch (error) {
      return {
        status: 'error',
        message: periodAdvice(error),
        documentId: null,
        duplicateDocumentId: null,
      }
    }
  }

  const fileChecksum = await buildFileChecksum(fileValue)
  const uploadIdempotencyKey = buildDocumentUploadIdempotencyKey({
    customerId,
    siteId,
    documentType,
    fileChecksum,
  })

  if (replaceDocumentId) {
    const replacementTarget = await getCustomerAuthorizationDocumentById(
      supabase,
      replaceDocumentId
    )

    if (!replacementTarget) {
      return {
        status: 'error',
        message: 'Dokumentet som skulle ersättas hittades inte.',
        documentId: null,
        duplicateDocumentId: null,
      }
    }

    const sameCustomer = replacementTarget.customer_id === customerId
    const sameType = replacementTarget.document_type === documentType
    const sameScope = (replacementTarget.site_id ?? null) === siteId

    if (!sameCustomer || !sameType || !sameScope) {
      return {
        status: 'error',
        message:
          'Ersättningsdokumentet måste tillhöra samma kund, samma dokumenttyp och samma anläggning.',
        documentId: null,
        duplicateDocumentId: null,
      }
    }
  }

  const existingDocument = await findExistingCustomerAuthorizationDocumentByFingerprint(
    supabase,
    {
      companyId: actionContext.companyId,
      customerId,
      siteId,
      documentType,
      fileChecksum,
    }
  )

  if (existingDocument) {
    if (switchContract && existingDocument.customer_contract_id !== switchContract.id) {
      return {
        status: 'error',
        message: 'Dokumentet finns redan med en annan avtalskoppling. Kontrollera fullmakten och välj rätt handling.',
        documentId: null,
        duplicateDocumentId: existingDocument.id,
      }
    }
    if (switchContract) {
      // The same PDF may already be registered for information retrieval only.
      // Reuse the read-only decision for this verified contract. The upload
      // form cannot broaden a prior mandate or revive a revoked one.
      const current = await supabaseService.rpc('gridex_supplier_switch_power_of_attorney_v1', {
        p_company_id: actionContext.companyId,
        p_contract_id: switchContract.id,
      })
      if (current.error || !current.data || current.data !== existingDocument.power_of_attorney_id) {
        return {
          status: 'error',
          message: current.error
            ? adminProblem('GX-CUSTOMERS-F57', 'Dokumentet finns redan. Det gick inte att kontrollera vilken fullmakt som gäller för bytet. Försök igen.', 'verify')
            : 'Dokumentet finns redan och ger inte ett aktuellt medgivande till det här bytet. Kontrollera gällande fullmakt. Om medgivande saknas, bifoga en separat signerad fullmakt för leverantörsbyte.',
          documentId: null,
          duplicateDocumentId: existingDocument.id,
        }
      }
    }
    revalidatePath(`/admin/customers/${customerId}`)

    return {
      status: 'duplicate',
      message: switchContract
        ? 'Den här fullmakten är redan registrerad för bytet. Ingen ny handling har sparats.'
        : 'Dokumentet finns redan. Det befintliga dokumentet återanvändes.',
      documentId: existingDocument.id,
      duplicateDocumentId: existingDocument.id,
    }
  }

  const bucket = 'customer-documents'
  const filePath = buildCustomerDocumentPath({
    customerId,
    siteId,
    documentType,
    fileName: fileValue.name || 'document.pdf',
  })

  const uploadResult = await supabaseService.storage
    .from(bucket)
    .upload(filePath, fileValue, {
      contentType: fileValue.type || 'application/octet-stream',
      upsert: false,
    })

  if (uploadResult.error) throw uploadResult.error

  let savedPowerOfAttorneyId: string | null = null

  if (syncToPowerOfAttorney || documentType === 'power_of_attorney') {
    const signedAtIso = markAsSigned ? poaSignedAt(signedDate) : null
    const savedPowerOfAttorney = await savePowerOfAttorney(supabase, {
      customer_id: customerId,
      site_id: siteId,
      switchContract,
      scope: 'supplier_switch',
      status: markAsSigned ? 'signed' : 'sent',
      signed_at: signedAtIso,
      accepted_at: signedAtIso,
      accepted_source: 'admin_manual',
      method: 'pdf_upload',
      signer_name: signerName,
      signer_identity_number: signerIdentityNumber,
      scopeSummary: {
        scopes: poaScopes,
        supplier_switch: poaScopes.includes('supplier_switch'),
        facility_information_lookup: poaScopes.includes('facility_information_lookup'),
        source: 'manual_pdf_upload',
      },
      signedScopes: poaScopes,
      valid_from: validFrom,
      valid_to: validTo,
      document_path: filePath,
      reference,
      notes,
      companyId: actionContext.companyId,
    })

    savedPowerOfAttorneyId = savedPowerOfAttorney.id
  }

  const savedDocument = await saveCustomerAuthorizationDocument(supabase, {
    customer_id: customerId,
    site_id: siteId,
    customer_contract_id: switchContract?.id ?? null,
    metering_point_id: switchContract?.pointId ?? null,
    power_of_attorney_id: savedPowerOfAttorneyId,
    document_type: documentType,
    status: setAsActive ? 'active' : 'uploaded',
    title,
    file_name: fileValue.name || null,
    mime_type: fileValue.type || null,
    file_size_bytes: fileValue.size || null,
    storage_bucket: bucket,
    file_path: filePath,
    file_checksum: fileChecksum,
    upload_idempotency_key: uploadIdempotencyKey,
    reference,
    notes,
    metadata: { signedScopes: poaScopes },
    companyId: actionContext.companyId,
  })

  let authorizationScopeId: string | null = null
  let resolvedPowerOfAttorneyBlockers = 0

  if (markAsSigned && savedPowerOfAttorneyId) {
    authorizationScopeId = await ensureAuthorizationScopeFromPowerOfAttorney({
      companyId: actionContext.companyId,
      actorUserId: actor.id,
      customerId,
      powerOfAttorneyId: savedPowerOfAttorneyId,
      authorizationDocumentId: savedDocument.id,
      coverage: powerOfAttorneyCoverageFromScopes(poaScopes),
      signedScopes: poaScopes,
      validFrom,
      validTo,
      evidenceNote: 'Signerad fullmakt uppladdad och verifierad i kundkortet.',
    })

    const blockerResult = await resolveCustomerBlockersAfterSignedPowerOfAttorney({
      companyId: actionContext.companyId,
      actorUserId: actor.id,
      customerId,
      siteId,
      powerOfAttorneyId: savedPowerOfAttorneyId,
      authorizationDocumentId: savedDocument.id,
    })
    resolvedPowerOfAttorneyBlockers = blockerResult.resolved
  }

  const automationDecision = await resolveUploadAutomationDecision({
    supabase,
    customerId,
    siteId,
    documentType,
    markAsSigned,
    savedPowerOfAttorneyId,
    autoCreateGridOwnerRequests,
    includeCustomerMasterdata,
    includeMeterValues,
    includeBillingUnderlay,
    autoCreateSwitchRequest,
    autoQueueSwitchOutbound,
    autoSendRequestsAfterSignedFullmakt,
    autoSendRequestsAfterUploadedFullmakt,
  })

  // Visa de fasta råden om fullmakten. Senare detaljer från nätägarens
  // och leverantörsbytets svar hör till den interna loggen.
  const uploadAdvice = [...automationDecision.warnings, ...automationDecision.blockedReasons]
    .map(reason => reason.replace('Billing-underlag', 'Fakturaunderlag'))
  const archivedDocumentIds: string[] = []
  const revokedPowerOfAttorneyIds: string[] = []

  if (replaceDocumentId) {
    const replaced = await archiveCustomerAuthorizationDocument(supabase, {
      documentId: replaceDocumentId,
      reason: `Ersatt av nytt dokument ${savedDocument.id} vid upload.`,
      replacementDocumentId: savedDocument.id,
    })

    archivedDocumentIds.push(replaced.documentAfter.id)

    if (replaced.revokedPowerOfAttorney?.id) {
      revokedPowerOfAttorneyIds.push(replaced.revokedPowerOfAttorney.id)
    }
  }

  if (setAsActive && archivePreviousActive) {
    const activeConflicts = await listActiveCustomerAuthorizationDocumentsByScope(supabase, {
      customerId,
      siteId,
      documentType,
      excludeDocumentId: savedDocument.id,
    })

    for (const row of activeConflicts) {
      const archived = await archiveCustomerAuthorizationDocument(supabase, {
        documentId: row.id,
        reason: `Arkiverat automatiskt när nytt aktivt standarddokument ${savedDocument.id} laddades upp.`,
        replacementDocumentId: savedDocument.id,
      })

      archivedDocumentIds.push(archived.documentAfter.id)

      if (archived.revokedPowerOfAttorney?.id) {
        revokedPowerOfAttorneyIds.push(archived.revokedPowerOfAttorney.id)
      }
    }
  }

  let createdGridOwnerRequestIds: string[] = []
  let createdGridOwnerOutboundIds: string[] = []
  let switchRequestId: string | null = null
  let switchOutboundId: string | null = null
  let switchReadinessIssues: Array<{ code?: unknown; title?: unknown }> | null = null
  let switchEdielMessageId: string | null = null
  let switchEdielAutomationError: string | null = null

  if (siteId && automationDecision.shouldCreateGridOwnerRequests) {
    const requestResult = await queueGridOwnerRequestsFromDocument({
      actorUserId: actor.id,
      companyId: actionContext.companyId,
      customerId,
      siteId,
      document: savedDocument,
      meteringPointId: automationDecision.resolvedMeteringPointId,
      gridOwnerId: automationDecision.resolvedGridOwnerId,
      externalReference,
      requestedPeriodStart,
      requestedPeriodEnd,
      notes,
      includeCustomerMasterdata: automationDecision.includeCustomerMasterdata,
      meteringSelection: automationDecision.includeMeterValues ? meteringSelection : null,
      includeBillingUnderlay: automationDecision.includeBillingUnderlay,
    })

    createdGridOwnerRequestIds = requestResult.createdGridOwnerRequestIds
    createdGridOwnerOutboundIds = requestResult.createdOutboundIds
  }

  if (
    siteId &&
    (automationDecision.shouldCreateSwitchRequest ||
      automationDecision.shouldQueueSwitchOutbound)
  ) {
    const switchResult = await ensureSwitchRequestAndOutboundFromDocument({
      actorUserId: actor.id,
      customerId,
      siteId,
      document: savedDocument,
      requestType,
      requestedStartDate,
      autoQueueOutbound: automationDecision.shouldQueueSwitchOutbound,
    })

    switchRequestId = switchResult.switchRequestId
    switchOutboundId = switchResult.switchOutboundId
    switchReadinessIssues = switchResult.readinessIssues

    if (switchResult.switchRequestId && automationDecision.shouldQueueSwitchOutbound) {
      try {
        const edielResult = await ensureInitialSwitchEdielAutomation({
          actorUserId: actor.id,
          switchRequestId: switchResult.switchRequestId,
        })

        if (edielResult.blocked) {
          automationDecision.warnings.push(
            `Anmälan om leverantörsbyte väntar: ${edielResult.blockers[0]?.message ?? 'anmälan kan inte skickas ännu.'}`
          )
        }
        switchEdielMessageId = edielResult.message?.id ?? null
        if (!switchOutboundId && edielResult.outboundRequestId) {
          switchOutboundId = edielResult.outboundRequestId
        }
      } catch (error) {
        switchEdielAutomationError = error instanceof Error ? error.message : String(error)
        automationDecision.warnings.push(
          `Anmälan om leverantörsbyte skapades inte automatiskt efter fullmakt/avtal: ${switchEdielAutomationError}`
        )
      }
    }

    if (!switchResult.switchRequestId && switchResult.readinessIssues?.length) {
      automationDecision.blockedReasons.push(
        `Leverantörsbytet skapades inte. Det här saknas: ${switchResult.readinessIssues
          .map((issue) => String(issue.title ?? issue.code ?? 'okänd blockerare'))
          .join(', ')}`
      )
    }
  }

  const syncSummary = siteId
    ? await syncCustomerOperationsForSite(supabase, {
        customerId,
        companyId: actionContext.companyId,
        siteId,
      })
    : await syncCustomerOperationsForCustomer(supabase, customerId, actionContext.companyId)

  await createAuditLogEntry(supabase, {
    companyId: actionContext.companyId,
    actorUserId: actor.id,
    entityType: 'customer_authorization_document',
    entityId: savedDocument.id,
    action: 'customer_authorization_document_uploaded_v2',
    newValues: savedDocument,
    metadata: {
      customerId,
      siteId,
      documentType,
      linkedPowerOfAttorneyId: savedPowerOfAttorneyId,
      authorizationScopeId,
      resolvedPowerOfAttorneyBlockers,
      archivedDocumentIds,
      revokedPowerOfAttorneyIds,
      createdGridOwnerRequestIds,
      createdGridOwnerOutboundIds,
      switchRequestId,
      switchOutboundId,
      switchEdielMessageId,
      switchEdielAutomationError,
      switchReadinessIssues,
      automationBlockedReasons: automationDecision.blockedReasons,
      automationWarnings: automationDecision.warnings,
      automationDecision: {
        shouldCreateGridOwnerRequests:
          automationDecision.shouldCreateGridOwnerRequests,
        shouldCreateSwitchRequest: automationDecision.shouldCreateSwitchRequest,
        shouldQueueSwitchOutbound:
          automationDecision.shouldQueueSwitchOutbound,
        canUseDocumentForRequests:
          automationDecision.canUseDocumentForRequests,
        canUseDocumentForSwitch:
          automationDecision.canUseDocumentForSwitch,
        autoSendRequestsAfterSignedFullmakt,
        autoSendRequestsAfterUploadedFullmakt,
        includeCustomerMasterdata:
          automationDecision.includeCustomerMasterdata,
        includeMeterValues: automationDecision.includeMeterValues,
        includeBillingUnderlay: automationDecision.includeBillingUnderlay,
        resolvedMeteringPointId:
          automationDecision.resolvedMeteringPointId,
        resolvedGridOwnerId: automationDecision.resolvedGridOwnerId,
      },
      syncSummary,
    },
  })

  revalidatePath(`/admin/customers/${customerId}`)
  revalidatePath('/admin/operations')
  revalidatePath('/admin/operations/tasks')
  revalidatePath('/admin/outbound')
  revalidatePath('/admin/outbound/unresolved')

  const message = formatMessageLines([
    replaceDocumentId ? 'Ersättningsdokumentet sparades.' : 'Dokumentet sparades.',
    createdGridOwnerRequestIds.length
      ? `Begäran till nätägare: ${createdGridOwnerRequestIds.length}.`
      : null,
    createdGridOwnerOutboundIds.length
      ? `Utskick till nätägare: ${createdGridOwnerOutboundIds.length}.`
      : null,
    switchRequestId ? 'Leverantörsbytet är skapat.' : null,
    switchOutboundId ? 'Utskicket för leverantörsbytet är skapat.' : null,
    switchEdielMessageId ? 'Anmälan om leverantörsbyte skapades automatiskt.' : null,
    ...uploadAdvice,
    automationDecision.warnings.length + automationDecision.blockedReasons.length > uploadAdvice.length
      ? 'Kontrollera leverantörsbytet på kundkortet innan du gör en ny anmälan.'
      : null,
  ])

  return {
    status: 'success',
    message,
    documentId: savedDocument.id,
    duplicateDocumentId: null,
  }
}

export async function verifyCustomerAuthorizationDocumentAndRequestDataAction(
  formData: FormData
): Promise<void> {
  const guard = await requireAdminActionAccess([MASTERDATA_PERMISSIONS.WRITE])

  const actor = { id: guard.userId }
  const supabase = await createSupabaseServerClient()
  const customerId = formValue(formData, 'customer_id') ?? ''
  const documentId = formValue(formData, 'document_id') ?? ''
  const requestedPeriodStart = normalizeDateOrNull(
    formValue(formData, 'requested_period_start')
  )
  const requestedPeriodEnd = normalizeDateOrNull(
    formValue(formData, 'requested_period_end')
  )
  const requestedStartDate = normalizeDateOrNull(
    formValue(formData, 'requested_start_date')
  )

  if (!customerId || !documentId) {
    throw new Error('Välj kund och dokument innan du fortsätter.')
  }

  const actionContext = await requireCustomerDocumentActionContext(customerId, guard)
  const meteringSelection = toBoolean(formData, 'include_meter_values')
    ? customerCalendarE73Selection(requestedPeriodStart, requestedPeriodEnd, formValue(formData, 'metering_ediel_environment'))
    : null

  if (isIsoDateBefore(requestedPeriodEnd, requestedPeriodStart)) {
    throw new Error('Begär period till kan inte vara tidigare än begär period från')
  }

  const existingDocument = await getCustomerAuthorizationDocumentById(
    supabase,
    documentId
  )

  if (!existingDocument || existingDocument.customer_id !== customerId ||
      existingDocument.company_id !== actionContext.companyId) {
    throw new Error('Fullmaktsdokumentet hittades inte för aktuell kund')
  }

  if (existingDocument.status === 'archived') {
    throw new Error('Arkiverad fullmakt kan inte verifieras eller användas för nya begäran')
  }

  if (existingDocument.document_type !== 'power_of_attorney') {
    throw new Error('Endast fullmaktsdokument kan verifieras från detta flöde')
  }

  let powerOfAttorneyId = existingDocument.power_of_attorney_id
  let linkedPowerOfAttorney = powerOfAttorneyId
    ? await getPowerOfAttorneyById(supabase, powerOfAttorneyId)
    : null

  if (!linkedPowerOfAttorney) {
    const metadataScopes = Array.isArray(existingDocument.metadata?.signedScopes)
      ? existingDocument.metadata.signedScopes.map(String).filter(Boolean)
      : []
    if (metadataScopes.length === 0) {
      throw new Error('Kontrollera vad den signerade fullmakten omfattar innan du verifierar dokumentet.')
    }
    linkedPowerOfAttorney = await savePowerOfAttorney(supabase, {
      customer_id: customerId,
      site_id: existingDocument.site_id,
      scope: 'supplier_switch',
      status: 'signed',
      signed_at: new Date().toISOString(),
      valid_from: null,
      valid_to: null,
      document_path: existingDocument.file_path,
      reference: existingDocument.reference,
      notes: existingDocument.notes
        ? `${existingDocument.notes}

Verifierad manuellt från kundkortet.`
        : 'Verifierad manuellt från kundkortet.',
      scopeSummary: { scopes: metadataScopes, source: 'authorization_document_metadata' },
      signedScopes: metadataScopes,
      companyId: actionContext.companyId,
    })
    powerOfAttorneyId = linkedPowerOfAttorney.id
  } else if (linkedPowerOfAttorney.status !== 'signed') {
    const immutableScopes = Array.isArray(linkedPowerOfAttorney.signed_scope_snapshot)
      ? linkedPowerOfAttorney.signed_scope_snapshot.map(String).filter(Boolean)
      : Array.isArray(linkedPowerOfAttorney.scope_summary?.scopes)
        ? (linkedPowerOfAttorney.scope_summary.scopes as unknown[]).map(String).filter(Boolean)
        : []
    if (immutableScopes.length === 0) {
      throw new Error('Det framgår inte vad den signerade fullmakten gäller. Kontrollera fullmakten innan den godkänns.')
    }
    // A website claim awaiting verification: a signer who is not shown to be
    // the customer needs an explicit, reasoned decision. The verification RPC
    // reads the reasons from the stored row, records metadata.poa_verification,
    // sets status signed and writes the audit entry in one transaction; no
    // other path can sign it (trigger powers_of_attorney_verified_before_signed_tg).
    // The verification RPC does not check validity or revocation, so an ended
    // fullmakt (revoked, replaced or expired) is refused here before anything
    // is written.
    const pendingLifecycle = derivePowerOfAttorneyLifecycleStatus(linkedPowerOfAttorney)
    if (pendingLifecycle === 'revoked' || pendingLifecycle === 'replaced' || pendingLifecycle === 'expired') {
      throw new Error(endedMandateAdvice(pendingLifecycle))
    }
    const pendingRow = linkedPowerOfAttorney as unknown as Record<string, unknown>
    const verificationReview = reviewPoaVerification(pendingRow)
    const overrideReason = requirePoaVerificationDecision(verificationReview, formValue(formData, 'verification_override_reason'))
    if (verificationReview.pending) {
      const { data: verification, error: verificationError } = await (supabase.rpc as unknown as (
        fn: string, args: Record<string, unknown>) => Promise<{ data: { power_of_attorney_id?: string; status?: string } | null; error: Error | null }>)(
        'gridex_verify_power_of_attorney_v1',
        { p_power_of_attorney_id: linkedPowerOfAttorney.id, p_decision_reason: overrideReason },
      )
      if (verificationError) throw verificationError
      if (verification?.power_of_attorney_id !== linkedPowerOfAttorney.id || verification.status !== 'signed') {
        throw new Error('Fullmakten kunde inte verifieras.')
      }
      const verified = await getPowerOfAttorneyById(supabase, linkedPowerOfAttorney.id)
      if (!verified || verified.status !== 'signed') throw new Error('Fullmakten kunde inte verifieras.')
      linkedPowerOfAttorney = verified
    } else {
      assertPoaStatusChangeAllowed(pendingRow, 'signed')
    }
    linkedPowerOfAttorney = await savePowerOfAttorney(supabase, {
      id: linkedPowerOfAttorney.id,
      customer_id: linkedPowerOfAttorney.customer_id,
      site_id: linkedPowerOfAttorney.site_id,
      scope: linkedPowerOfAttorney.scope,
      status: 'signed',
      signed_at: linkedPowerOfAttorney.signed_at ?? new Date().toISOString(),
      valid_from: linkedPowerOfAttorney.valid_from,
      valid_to: linkedPowerOfAttorney.valid_to,
      document_path: linkedPowerOfAttorney.document_path ?? existingDocument.file_path,
      reference: linkedPowerOfAttorney.reference ?? existingDocument.reference,
      // The RPC has already noted the verification.
      notes: verificationReview.pending
        ? linkedPowerOfAttorney.notes
        : linkedPowerOfAttorney.notes
          ? `${linkedPowerOfAttorney.notes}

Verifierad manuellt från kundkortet.`
          : 'Verifierad manuellt från kundkortet.',
      scopeSummary: linkedPowerOfAttorney.scope_summary ?? { scopes: immutableScopes },
      signedScopes: immutableScopes,
      companyId: actionContext.companyId,
    })
  }

  if (!powerOfAttorneyId) {
    throw new Error('Fullmakten kunde inte kopplas till dokumentet. Kontrollera uppgifterna på kundkortet.')
  }

  // A stored signed fullmakt is not saved again above, so its validity is
  // checked here: an ended fullmakt never activates a document. A new
  // fullmakt is required.
  const linkedLifecycle = derivePowerOfAttorneyLifecycleStatus(linkedPowerOfAttorney)
  if (linkedLifecycle === 'revoked' || linkedLifecycle === 'replaced' || linkedLifecycle === 'expired') {
    throw new Error(endedMandateAdvice(linkedLifecycle))
  }

  const { data: updatedDocument, error: updateError } = await supabase
    .from('customer_authorization_documents')
    .update({
      power_of_attorney_id: powerOfAttorneyId,
      status: 'active',
      notes: existingDocument.notes
        ? `${existingDocument.notes}\n\nVerifierad och använd för automatisk uppgiftsbegäran.`
        : 'Verifierad och använd för automatisk uppgiftsbegäran.',
      updated_by: actor.id,
    })
    .eq('id', existingDocument.id)
    .select('*')
    .single()

  if (updateError) throw updateError

  const document = updatedDocument as CustomerAuthorizationDocumentRow
  const siteId = document.site_id
  const signedCoverage = await getSignedPowerOfAttorneyCoverage({
    companyId: actionContext.companyId,
    customerId,
    powerOfAttorneyId,
  })
  if (!signedCoverage) {
    throw new Error('Ange exakt vad den signerade fullmakten omfattar innan du verifierar dokumentet.')
  }
  const authorizationScopeId = await ensureAuthorizationScopeFromPowerOfAttorney({
    companyId: actionContext.companyId,
    actorUserId: actor.id,
    customerId,
    powerOfAttorneyId,
    authorizationDocumentId: document.id,
    coverage: signedCoverage.coverage,
    signedScopes: signedCoverage.signedScopes,
    evidenceNote: 'Fullmakt verifierad manuellt och upplåser endast signerad omfattning.',
  })
  const blockerResult = await resolveCustomerBlockersAfterSignedPowerOfAttorney({
    companyId: actionContext.companyId,
    actorUserId: actor.id,
    customerId,
    siteId,
    powerOfAttorneyId,
    authorizationDocumentId: document.id,
  })
  // A website application held for this fullmakt's verification continues:
  // its continuation job goes from needs_review back to the queue.
  const requeuedContinuationJobIds = await requeueCustomerApplicationContinuationAfterVerifiedPowerOfAttorney({
    companyId: actionContext.companyId,
    powerOfAttorneyId,
  })
  const automationDecision = await resolveUploadAutomationDecision({
    supabase,
    customerId,
    siteId,
    documentType: document.document_type,
    markAsSigned: true,
    savedPowerOfAttorneyId: powerOfAttorneyId,
    autoCreateGridOwnerRequests: true,
    includeCustomerMasterdata: true,
    includeMeterValues: Boolean(meteringSelection),
    includeBillingUnderlay: true,
    autoCreateSwitchRequest: true,
    autoQueueSwitchOutbound: true,
    autoSendRequestsAfterSignedFullmakt: true,
    autoSendRequestsAfterUploadedFullmakt: true,
  })

  let createdGridOwnerRequestIds: string[] = []
  let createdGridOwnerOutboundIds: string[] = []
  let switchRequestId: string | null = null
  let switchOutboundId: string | null = null
  let switchEdielMessageId: string | null = null
  let switchEdielAutomationError: string | null = null
  let switchReadinessIssues: Array<{ code?: unknown; title?: unknown }> | null = null

  if (siteId && automationDecision.shouldCreateGridOwnerRequests) {
    const requestResult = await queueGridOwnerRequestsFromDocument({
      actorUserId: actor.id,
      companyId: actionContext.companyId,
      customerId,
      siteId,
      document,
      meteringPointId: automationDecision.resolvedMeteringPointId,
      gridOwnerId: automationDecision.resolvedGridOwnerId,
      externalReference: document.reference,
      requestedPeriodStart,
      requestedPeriodEnd,
      notes: document.notes,
      includeCustomerMasterdata: automationDecision.includeCustomerMasterdata,
      meteringSelection: automationDecision.includeMeterValues ? meteringSelection : null,
      includeBillingUnderlay: automationDecision.includeBillingUnderlay,
    })

    createdGridOwnerRequestIds = requestResult.createdGridOwnerRequestIds
    createdGridOwnerOutboundIds = requestResult.createdOutboundIds
  }

  if (
    siteId &&
    (automationDecision.shouldCreateSwitchRequest ||
      automationDecision.shouldQueueSwitchOutbound)
  ) {
    const switchResult = await ensureSwitchRequestAndOutboundFromDocument({
      actorUserId: actor.id,
      customerId,
      siteId,
      document,
      requestType: 'switch',
      requestedStartDate,
      autoQueueOutbound: automationDecision.shouldQueueSwitchOutbound,
    })

    switchRequestId = switchResult.switchRequestId
    switchOutboundId = switchResult.switchOutboundId
    switchReadinessIssues = switchResult.readinessIssues

    if (switchResult.switchRequestId && automationDecision.shouldQueueSwitchOutbound) {
      try {
        const edielResult = await ensureInitialSwitchEdielAutomation({
          actorUserId: actor.id,
          switchRequestId: switchResult.switchRequestId,
        })

        if (edielResult.blocked) {
          automationDecision.warnings.push(
            `Anmälan om leverantörsbyte väntar: ${edielResult.blockers[0]?.message ?? 'anmälan kan inte skickas ännu.'}`
          )
        }
        switchEdielMessageId = edielResult.message?.id ?? null
        if (!switchOutboundId && edielResult.outboundRequestId) {
          switchOutboundId = edielResult.outboundRequestId
        }
      } catch (error) {
        switchEdielAutomationError = error instanceof Error ? error.message : String(error)
        automationDecision.warnings.push(
          `Anmälan om leverantörsbyte skapades inte automatiskt efter verifierad fullmakt: ${switchEdielAutomationError}`
        )
      }
    }

    if (!switchResult.switchRequestId && switchResult.readinessIssues?.length) {
      automationDecision.blockedReasons.push(
        `Leverantörsbytet skapades inte. Det här saknas: ${switchResult.readinessIssues
          .map((issue) => String(issue.title ?? issue.code ?? 'okänd blockerare'))
          .join(', ')}`
      )
    }
  }

  const syncSummary = siteId
    ? await syncCustomerOperationsForSite(supabase, {
        customerId,
        companyId: actionContext.companyId,
        siteId,
      })
    : await syncCustomerOperationsForCustomer(supabase, customerId, actionContext.companyId)

  await createAuditLogEntry(supabase, {
    companyId: actionContext.companyId,
    actorUserId: actor.id,
    entityType: 'customer_authorization_document',
    entityId: document.id,
    action: 'customer_authorization_document_verified_automation',
    oldValues: existingDocument,
    newValues: document,
    metadata: {
      customerId,
      siteId,
      linkedPowerOfAttorneyId: powerOfAttorneyId,
      authorizationScopeId,
      resolvedPowerOfAttorneyBlockers: blockerResult.resolved,
      requeuedContinuationJobIds,
      createdGridOwnerRequestIds,
      createdGridOwnerOutboundIds,
      switchRequestId,
      switchOutboundId,
      switchEdielMessageId,
      switchEdielAutomationError,
      switchReadinessIssues,
      automationBlockedReasons: automationDecision.blockedReasons,
      automationWarnings: automationDecision.warnings,
      automationDecision,
      syncSummary,
    },
  })

  revalidatePath(`/admin/customers/${customerId}`)
  revalidatePath('/admin/controltower')
  revalidatePath('/admin/operations')
  revalidatePath('/admin/operations/tasks')
  revalidatePath('/admin/outbound')
  revalidatePath('/admin/outbound/unresolved')
}

export async function archiveCustomerAuthorizationDocumentAction(
  formData: FormData
): Promise<void> {
  const guard = await requireAdminActionAccess([MASTERDATA_PERMISSIONS.WRITE])

  const actor = { id: guard.userId }
  const supabase = await createSupabaseServerClient()
  const customerId = formValue(formData, 'customer_id') ?? ''
  const documentId = formValue(formData, 'document_id') ?? ''
  const reason =
    formValue(formData, 'archive_reason') ||
    'Arkiverad manuellt från dokumentkortet.'

  if (!customerId || !documentId) {
    throw new Error('Välj kund och dokument innan du fortsätter.')
  }

  const actionContext = await requireCustomerDocumentActionContext(customerId, guard)
  const document = await getCustomerAuthorizationDocumentById(supabase, documentId)
  if (!document || document.customer_id !== customerId || document.company_id !== actionContext.companyId) {
    throw new Error('Dokumentet hittades inte för aktuell kund')
  }

  const archived = await archiveCustomerAuthorizationDocument(supabase, {
    documentId: document.id,
    reason,
  })

  const archiveImpact = await handleArchivedDocumentLinkedRecords({
    actorUserId: actor.id,
    customerId,
    document: archived.documentAfter,
    reason,
  })

  const syncSummary = archived.documentAfter.site_id
    ? await syncCustomerOperationsForSite(supabase, {
        customerId,
        companyId: actionContext.companyId,
        siteId: archived.documentAfter.site_id,
      })
    : await syncCustomerOperationsForCustomer(supabase, customerId, actionContext.companyId)

  await createAuditLogEntry(supabase, {
    companyId: actionContext.companyId,
    actorUserId: actor.id,
    entityType: 'customer_authorization_document',
    entityId: archived.documentAfter.id,
    action: 'customer_authorization_document_archived',
    oldValues: archived.documentBefore,
    newValues: archived.documentAfter,
    metadata: {
      customerId,
      revokedPowerOfAttorneyId: archived.revokedPowerOfAttorney?.id ?? null,
      archiveImpact,
      syncSummary,
    },
  })

  revalidatePath(`/admin/customers/${customerId}`)
  revalidatePath('/admin/operations')
  revalidatePath('/admin/operations/tasks')
  revalidatePath('/admin/operations/switches')
  revalidatePath('/admin/outbound')
  revalidatePath('/admin/outbound/unresolved')
}

export async function setCustomerAuthorizationDocumentActiveAction(
  formData: FormData
): Promise<void> {
  const guard = await requireAdminActionAccess([MASTERDATA_PERMISSIONS.WRITE])

  const actor = { id: guard.userId }
  const supabase = await createSupabaseServerClient()
  const customerId = formValue(formData, 'customer_id') ?? ''
  const documentId = formValue(formData, 'document_id') ?? ''

  if (!customerId || !documentId) {
    throw new Error('Välj kund och dokument innan du fortsätter.')
  }

  const actionContext = await requireCustomerDocumentActionContext(customerId, guard)
  const targetBefore = await getCustomerAuthorizationDocumentById(
    supabase,
    documentId
  )
  if (!targetBefore || targetBefore.customer_id !== customerId || targetBefore.company_id !== actionContext.companyId) {
    throw new Error('Dokumentet hittades inte för aktuell kund')
  }

  const activation = await setCustomerAuthorizationDocumentAsActive(supabase, {
    documentId: targetBefore.id,
    archiveOtherActiveDocuments: true,
  })

  const archivedConflictIds = activation.archivedDocuments.map((row) => row.id)
  const revokedPowerOfAttorneyIds = activation.revokedPowerOfAttorneyIds
  const activeDocument = activation.targetAfter
  const restoredPowerOfAttorney = activation.restoredPowerOfAttorney

  const syncSummary = activeDocument.site_id
    ? await syncCustomerOperationsForSite(supabase, {
        customerId,
        companyId: actionContext.companyId,
        siteId: activeDocument.site_id,
      })
    : await syncCustomerOperationsForCustomer(supabase, customerId, actionContext.companyId)

  await createAuditLogEntry(supabase, {
    companyId: actionContext.companyId,
    actorUserId: actor.id,
    entityType: 'customer_authorization_document',
    entityId: activeDocument.id,
    action: 'customer_authorization_document_set_active',
    oldValues: targetBefore,
    newValues: activeDocument,
    metadata: {
      customerId,
      archivedConflictIds,
      revokedPowerOfAttorneyIds,
      restoredPowerOfAttorneyId: restoredPowerOfAttorney?.id ?? null,
      syncSummary,
    },
  })

  revalidatePath(`/admin/customers/${customerId}`)
  revalidatePath('/admin/operations')
  revalidatePath('/admin/operations/tasks')
}
