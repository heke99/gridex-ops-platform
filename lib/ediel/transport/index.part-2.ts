import { cancelledOutboundProdat, CANCELLED_PRODAT_TRANSPORT } from '@/lib/ediel/transport/cancelledProdat'
import { z03StartAuthority } from '@/lib/ediel/production/z03StartAuthority'
import { z01SendAuthority } from '@/lib/ediel/production/z01SendAuthority'
import { z08hSendAuthority } from '@/lib/ediel/production/z08hSendAuthority'
import { z } from 'zod'
import { e66PrecisionHolds } from '@/lib/ediel/utilts/quantityPrecision'
import { outgoingE66Messages, reviewOutgoingE66Quality } from '@/lib/ediel/utilts/canonicalObservationScope'
import { isDeepStrictEqual } from 'node:util'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import { tenantDb } from '@/lib/supabase/tenantDb'
import type { CustomerMasterdataValidationContext } from '@/lib/ediel/production/customerMasterdataSource'
import { EdielExecutionFailure } from '@/lib/ediel/core/failureDisposition'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'
import {captureEdielSourceRulePackEvidence} from '@/lib/ediel/core/sourceRulePackEvidence'
import {assertNoTgtLeakageInProductionMessage} from '@/lib/ediel/core/productionGuards'
import {assertNoConfiguredPortalRecipient} from './productionRecipient'
import {edielAckPlaintextOverTlsAllowed,isEdielAckPlaintextTlsFamily} from '@/lib/ediel/partyRegistry'
import {loadRecoveryReportingValidationContext} from '@/lib/ediel/recovery/reportingContext'
import { mergedCustomerProtection } from '@/lib/customers/mergedCustomerProtection'
import { replacesOrdinaryIdentity, type ProtectedIdentityRow } from '@/lib/ediel/prodat/protectedGridIdentity'
import {assertRequestedChangeSendSource} from '@/lib/ediel/production/requestedChangeSource'
import {assertBrpChangeSendSource} from '@/lib/ediel/production/brpChangeSource'
import {assertMeteringMethodChangeSendSource} from '@/lib/ediel/production/meteringMethodChangeSource'
import { assertProdatFreeTextSendBoundary } from '@/lib/ediel/prodat/prodatFreeText'
import { assertEdifactUnocSyntax3, assertEdifactUnocText, encodeEdifactUnoc } from '@/lib/ediel/core/edifactEncoding'
import { assertUtiltsPositiveAckAuthorityForSend } from '@/lib/ediel/utilts/positiveAckAuthority'
import { wireFormatIdentityIssue } from '@/lib/ediel/core/messageWireFormat'
import { assertAiListOutboundMessage } from '@/lib/ediel/aiListFormat'
import { assertScopedEdielProductionCapability } from '@/lib/ediel/scopedCapabilityReadiness'
import { assertControlledLiveSendAllowed, assertControlledLiveSendPreflight, controlledCertificateFingerprint, normalizeCertificateFingerprint, type ControlledLiveBinding } from './controlledLiveSendGuard'
import {validateEdielMessageRowWithRulebook} from '@/lib/ediel/rulebook/validator'
import {assertGasApplicabilitySendBoundary,gasApplicabilitySendIssue,gasApplicabilitySendFieldIssues} from '@/lib/ediel/prodat/prodatGasAuthority'
import {deathStatusSendIssue} from '@/lib/ediel/prodat/prodatDeathStatusAuthority'
import {readFreshEdielSendValidationSources} from '@/lib/ediel/production/sendValidationSources'
import {meterChangeSendIssue} from '@/lib/ediel/prodat/prodatMeterChangeAuthority'
import {hasReportingPermissionMessage} from '@/lib/ediel/prodat/prodatReportingPermissionAuthority'
import {loadTgtReportingValidationContext} from '@/lib/ediel/testing/tgtReportingPermissionContext'
import {loadServiceReportingValidationContext} from '@/lib/ediel/services/reporting'
import { loadSModeReportingContext } from '@/lib/ediel/energySharing/sModeReporting'
import {hasProdatDateEventMessage} from '@/lib/ediel/prodat/prodatDateEventAuthority'
import {loadProdatDateEventValidationContext} from '@/lib/ediel/production/dateEventContext'
import {assertRulebookAllowsSend, assertRegistryRulebookAllowsSend} from '@/lib/ediel/rulebook/sendGuards'
import { prepareEdielBusinessExpectationPlan, prepareEdielTechnicalExpectationPlan } from '@/lib/ediel/businessExpectations'
import {prepareEdielMeteringMethodExpectationPlan} from '@/lib/ediel/meteringMethodExpectationPolicy'
import {assertEdielSendLock} from './sendLock'
import { currentAckProfile, isBoundEdielAck, originalEdielAckSmtpFrom, resolveQueuedEdielAckRoute } from '@/lib/ediel/config'
import {raiseSmtpFromFallbackAlarm,resolveBoundAckSmtpFrom,resolveEdielSmtpFrom} from './smtpFromMailbox'
import { inspectCmsRecipientCertificateSet } from './cmsRecipientSet'
import { resolveSourceQualifiedNegativeFixtureForMessage } from '@/lib/ediel/testing/negativeFixtureAuthority'
import { readProdatTransportRetryBasis } from '@/lib/ediel/recovery/transportRetry'
import { readAcceptedEdielTransportProjection } from './acceptedProjection'
import { repairAcceptedEdielMessageProjection, repairObservedEdielSmtpProjection } from './acceptedProjectionRepair'
import {missingRecipientCertificatePlaintextApplies,recipientCertificatePresent,recipientPlaintextDecision,recordPlaintextNoCertificateAlarm} from '@/lib/ediel/security/recipientCertificatePlaintext'
import {assertCrlAllowsEncryptedSend} from '@/lib/ediel/security/crl/crlSendGate'
import {readTransportExceptionAuthorization,plaintextTransportException,withTransportExceptionCertificateScope,type TransportExceptionAuthorization} from './exception/source'
// Extracted from index.ts; keep public imports on the facade module.






import { createEdielMessageEvent } from '@/lib/ediel/db'
import type { CreateEdielMessageInput, EdielMessageRow } from '@/lib/ediel/types'


import { parseInboundProdat } from '@/lib/ediel/prodat'
import { inferEdielFileName } from '@/lib/ediel/classify'
import { computeCanonicalAckDueAt, deriveEdielAckDefaults } from '@/lib/ediel/core/ackPolicy'
import { inferInboundAiListExternalReference } from '@/lib/ediel/core/referenceRegistry'
import { resolveInboundAcceptedVersions } from '@/lib/ediel/core/kernel'
import { getEdielRouteProfileByCommunicationRouteId } from '@/lib/ediel/db'
import { gridOwnerReceiptBlocked, receiptTransportFamily, resolveGridOwnerUtiltsTransport } from '@/lib/ediel/transport/gridOwnerUtilts'
import { supabaseService } from '@/lib/supabase/service'


import { describeCertificate, fullEdielAddress, resolveOutboundRecipientCertificate, routeReceiverSubaddress } from '@/lib/ediel/security/outboundRecipientCertificate'

import { assertEdielSmtpReadiness } from '@/lib/ediel/mailReadiness'
import type { SendEdielEmailInput } from '@/lib/email/sendEdielEmail'
import { sendCorrectionFencedEmail, type OutboundDispatchOwner } from '@/lib/ediel/sources/correctionOutboundDispatch'
import { SmtpDeliveryUncertainError } from './smtpOutcome'

import type { EdielSmtpMimeMode, SmtpSendResult } from './index.part-1'
import { applyMessageFamilyEncryptionPolicy, assertRouteTransportSecurity, assertTransportFamily, buildInnerEdifactMimeForSmime, buildMultipartValidationBase64Mime, buildOuterSmimeMime, buildSinglePartEdielBase64Mime, buildSinglePartEdielMime, encodeBase64Mime, encryptSmimeEnvelopedData, encryptionModeFromMimeMode, extractEdielSubjectFromPayload, inferAttachmentExtension, inferBodyText, inferMimeType, inspectCmsRecipientInfo, isEdifactMessage, parseEdifactEnvelope, requireActorUserId, resolveSmtpMimeMode, routeCertificateEnvironment, safePreview, sanitizeMimeToken, sha256, storeTransportPayloadSnapshot } from './index.part-1'

export function buildInboundProdatMessageInput(params: {
  rawPayload: string
  communicationRouteId?: string | null
  mailbox?: string | null
  mailboxMessageId?: string | null
  senderEmail?: string | null
  receiverEmail?: string | null
  subject?: string | null
}): CreateEdielMessageInput {
  const parsed = parseInboundProdat(params.rawPayload)
  const envelope = parseEdifactEnvelope(params.rawPayload, 'PRODAT', String(parsed.messageCode ?? ''))
  const messageCode = parsed.messageCode ?? envelope.code ?? 'Z03'
  const ack = deriveEdielAckDefaults({
    family: 'PRODAT',
    code: messageCode,
  })

  const receivedAt = new Date().toISOString()

  return {
    actorUserId: 'system',
    direction: 'inbound',
    messageStandard: 'edifact',
    messageFamily: 'PRODAT',
    messageCode,
    messageVersion: parsed.messageVersion ?? envelope.messageVersion ?? null, // Saknas utgåvan i filen gissas den inte.
    status: 'received',
    transportType: 'imap',
    mailbox: params.mailbox ?? null,
    mailboxMessageId: params.mailboxMessageId ?? null,
    senderEdielId: parsed.senderEdielId ?? envelope.senderEdielId,
    receiverEdielId: parsed.receiverEdielId ?? envelope.receiverEdielId,
    senderSubAddress: parsed.senderSubAddress ?? envelope.senderSubAddress,
    receiverSubAddress: parsed.receiverSubAddress ?? envelope.receiverSubAddress,
    senderEmail: params.senderEmail ?? null,
    receiverEmail: params.receiverEmail ?? null,
    subject: params.subject ?? null,
    fileName: inferEdielFileName({
      family: 'PRODAT',
      code: messageCode,
      direction: 'inbound',
      extension: 'edi',
    }),
    mimeType: 'application/edifact',
    interchangeReference: envelope.interchangeReference,
    externalReference: parsed.externalReference ?? envelope.externalReference,
    transactionReference: parsed.transactionReference ?? envelope.transactionReference,
    applicationReference: parsed.applicationReference ?? envelope.applicationReference,
    communicationRouteId: params.communicationRouteId ?? null,
    rawPayload: params.rawPayload,
    parsedPayload: {
      ...(parsed.parsedPayload ?? {}),
      ...envelope.parsedPayload,
      importedVia: 'imap',
    },
    requiresContrl: ack.requiresContrl,
    requiresAperak: ack.requiresAperak,
    contrlStatus: ack.contrlStatus,
    aperakStatus: ack.aperakStatus,
    utiltsErrStatus: ack.utiltsErrStatus,
    syntaxCheckStatus: 'pending',
    functionalCheckStatus: 'pending',
    messageReceivedAt: receivedAt,
    ackDueAt: computeCanonicalAckDueAt(receivedAt),
  }
}

export function buildInboundAiListMessageInput(params: {
  rawPayload: string
  listType: 'AI' | 'BI'
  communicationRouteId?: string | null
  mailbox?: string | null
  mailboxMessageId?: string | null
  senderEmail?: string | null
  receiverEmail?: string | null
  subject?: string | null
}): CreateEdielMessageInput {
  const externalReference = inferInboundAiListExternalReference({
    subject: params.subject ?? null,
    mailboxMessageId: params.mailboxMessageId ?? null,
  })

  return {
    actorUserId: 'system',
    direction: 'inbound',
    messageStandard: 'ai_list',
    messageFamily: 'AI_LIST',
    messageCode: params.listType,
    messageVersion: 'Ver20140401',
    status: 'received',
    transportType: 'imap',
    mailbox: params.mailbox ?? null,
    mailboxMessageId: params.mailboxMessageId ?? null,
    senderEmail: params.senderEmail ?? null,
    receiverEmail: params.receiverEmail ?? null,
    subject: params.subject ?? null,
    fileName: inferEdielFileName({
      family: 'AI_LIST',
      code: params.listType,
      direction: 'inbound',
      extension: 'csv',
    }),
    mimeType: 'text/csv; charset=utf-8',
    externalReference,
    communicationRouteId: params.communicationRouteId ?? null,
    rawPayload: params.rawPayload,
    parsedPayload: {
      listType: params.listType,
      lineCount: params.rawPayload.split(/\r?\n/).filter(Boolean).length,
      separator: ';',
      importedVia: 'imap',
      controlOnly: true,
    },
    requiresContrl: false,
    requiresAperak: false,
    contrlStatus: 'not_required',
    aperakStatus: 'not_required',
    utiltsErrStatus: 'not_required',
    syntaxCheckStatus: 'not_checked',
    functionalCheckStatus: 'not_checked',
    messageReceivedAt: new Date().toISOString(),
  }
}

export async function withAcceptedInboundVersions(
  input: CreateEdielMessageInput
): Promise<CreateEdielMessageInput> {
  const acceptedVersions = await resolveInboundAcceptedVersions({
    family: input.messageFamily,
    code: String(input.messageCode),
    standard: input.messageStandard,
    date:
      typeof input.messageReceivedAt === 'string'
        ? input.messageReceivedAt.slice(0, 10)
        : null,
  })

  const currentVersion = typeof input.messageVersion === 'string' ? input.messageVersion : null
  const acceptedVersionCodes = acceptedVersions.map((row) => row.version_code)
  const versionAccepted =
    currentVersion === null
      ? acceptedVersionCodes.length === 0
      : acceptedVersionCodes.includes(currentVersion)

  return {
    ...input,
    validationReport: {
      ...(input.validationReport ?? {}),
      acceptedInboundVersions: acceptedVersionCodes,
      inboundVersionAccepted: versionAccepted,
      inboundVersionCheckDate:
        typeof input.messageReceivedAt === 'string'
          ? input.messageReceivedAt.slice(0, 10)
          : new Date().toISOString().slice(0, 10),
    },
  }
}

function needsE73Agreement(message: EdielMessageRow): boolean {
  if (String(message.message_code).trim().toUpperCase() === 'E73') return true
  const raw = message.raw_payload ?? ''
  if (!isEdifactMessage(message) && !/^\s*UN[ABH]/i.test(raw)) return false
  const { segments, una } = tokenizeEdifact(raw)
  let utilts = false
  for (const segment of segments) {
    if (segment.tag === 'UNH') utilts = segmentComposite(segment, 2, una)[0]?.trim().toUpperCase() === 'UTILTS'
    else if (segment.tag === 'UNT' || segment.tag === 'UNZ') utilts = false
    else if (utilts && segment.tag === 'BGM' && segmentComposite(segment, 1, una)[0]?.trim().toUpperCase() === 'E73') return true
  }
  return false
}

// A queued original can predate today's preflight. Neither an assignment
// nor a LIVE mandate certifies daily settlement for this point and interval.
function queuedE66QualityIssue(wire: ReturnType<typeof tokenizeEdifact>): string | null {
  for (const { transactions, timezone } of outgoingE66Messages(wire.segments, wire.una)) {
    for (const tx of transactions) {
      const quality = reviewOutgoingE66Quality(tx, wire.una, timezone)
      if (quality.peakTimeInvalid.length) return 'E66 kräver kontroll av tidpunkt och kvalitetsuppgift för maxeffekt.'
      if (quality.invalid.length || quality.peakInvalid.length) return 'E66 har en ogiltig kvalitetsuppgift.'
      if (quality.peakReview.length) return 'E66 kräver granskning av maxeffekt före sändning.'
      if (quality.settlementReview.length) return 'E66 med status 21 saknar verifierat underlag för dygnsavräkning.'
      if (e66PrecisionHolds(tx, wire.una).size) return 'E66 kräver kontroll av decimalprecision före sändning.'
    }
  }
  return null
}
function assertQueuedProdatExport(message: EdielMessageRow, { segments, una }: ReturnType<typeof tokenizeEdifact>): void {
  let prodat = message.message_family === 'PRODAT'
  let restricted = false
  // AV05. Ett eget Z03 med Z25 går vidare till z03StartAuthority, som läser om överenskommelsen före sändning.
  // Det gäller bara ett ensamt Z03. Z04 och Z05 med Z25, och blandade meddelanden, stoppas alltid.
  const codes = segments.filter(segment => segment.tag === 'BGM').map(segment => segmentComposite(segment, 1, una)[0]?.trim().toUpperCase())
  const ownZ03H = codes.length === 1 && codes[0] === 'Z03' && prodatCharacteristicValues('223', segments, una).length === 1
  for (const [index, segment] of segments.entries()) {
    if (segment.tag === 'UNH') {
      restricted = false
      prodat = segmentComposite(segment, 2, una)[0]?.trim().toUpperCase() === 'PRODAT'
    } else if (segment.tag === 'UNT' || segment.tag === 'UNZ') {
      prodat = false
    } else if (prodat && segment.tag === 'BGM') {
      // AV05 applies to the actual PRODAT message, not Z08H or a Z25 qualifier.
      restricted = ['Z03', 'Z04', 'Z05'].includes(segmentComposite(segment, 1, una)[0]?.trim().toUpperCase())
    } else if (prodat && restricted && !ownZ03H && segment.tag === 'CCI' &&
      prodatCharacteristicValues('223', segments.slice(index, index + 2), una).some(reason => reason.toUpperCase() === 'Z25')) {
      throw new Error('AV05 tillåter bara ett eget Z03 med Z25. Z04, Z05 och blandade meddelanden med Z25 sänds inte.')
    } else if (prodat && message.environment !== 'test' && segment.tag === 'DTM' && segmentComposite(segment, 1, una)[0]?.trim() === '329') {
      throw new Error('PRODAT F249 saknar verifierat underlag för sändning.')
    }
  }
}

// The ordinary SE1/SE2 basis can remain unchanged when protection is
// activated after queueing. Read only the type (F12), scoped by the bound source.
async function assertOrdinaryExportStillAllowed(context: Pick<CustomerMasterdataValidationContext, 'companyId' | 'customerId'>): Promise<void> {
  type ProtectionQuery = {
    eq(column: 'customer_id', value: string): ProtectionQuery
    is(column: 'revoked_at', value: null): ProtectionQuery
    limit(count: number): PromiseLike<{ data: unknown; error: unknown }>
  }
  const query = tenantDb(context.companyId).from('customer_protected_identities').select('revoked_at,protection_class') as ProtectionQuery
  const { data, error } = await query.eq('customer_id', context.customerId).is('revoked_at', null).limit(500)
  const own = error || !Array.isArray(data) || data.length >= 500 || data.some(replacesOrdinaryIdentity) ? null : data
  const merged = own && await mergedCustomerProtection(context.companyId, context.customerId, 'revoked_at,protection_class').catch(() => null)
  if (!merged || merged.some(row => replacesOrdinaryIdentity(row as ProtectedIdentityRow))) throw new Error('prodat_protected_identity_source_required')
}

// R19. An AI list and every PRODAT with an end user party carry the ordinary number, name or address, also when no
// masterdata context exists (Z09 for a changed customer, Z13, Z18). The wire decides, not a list of codes, and the message's own
// customer decides the hold. In production such a message without a customer cannot be checked, so it is refused.
function endUserMessageCustomer(message: EdielMessageRow): Pick<CustomerMasterdataValidationContext, 'companyId' | 'customerId'> | null {
  if (!['AI_LIST', 'BI_LIST'].includes(String(message.message_family)) && !carriesProdatEndUser(message)) return null
  if (message.company_id && message.customer_id) return { companyId: message.company_id, customerId: message.customer_id }
  if (message.environment === 'production') throw new Error('ediel_end_user_customer_required')
  return null
}

function carriesProdatEndUser(message: EdielMessageRow): boolean {
  if (message.message_family !== 'PRODAT') return false
  if (['Z13', 'Z18'].includes(String(message.message_code))) return true
  const { segments, una } = tokenizeEdifact(message.raw_payload ?? '')
  return segments.some(segment => segment.tag === 'NAD' && segmentComposite(segment, 1, una)[0]?.trim().toUpperCase() === 'UD')
}

export async function resolveSmtpRouteProfile(message: EdielMessageRow) {
  if (!message.company_id) throw new Error('ediel_transport_company_required')
  if (isBoundEdielAck(message)) {
    return (await resolveQueuedEdielAckRoute(message)).profile
  }
  return message.communication_route_id
    ? getEdielRouteProfileByCommunicationRouteId(message.communication_route_id, { companyId: message.company_id })
    : null
}

// A bound ACK cannot be moved to another mailbox by ordinary SMTP fallback.
// Require both an active registration in scope and the authenticated account.
export async function resolveTransportSmtpFrom(message: EdielMessageRow, smtp: { from: string; user?: string | null }) {
  if (isBoundEdielAck(message)) {
    return resolveBoundAckSmtpFrom(message, await originalEdielAckSmtpFrom(message), smtp.user)
  }
  return resolveEdielSmtpFrom(message, smtp.from, smtp.user)
    .catch(() => ({ from: smtp.from, source: 'configured_default' as const }))
}

// Compute once per new attempt, after any accepted-journal replay.
// The stored filename (including the AI or BI list name) stays with the original.
export function attachmentNameForAttempt(message: Pick<EdielMessageRow,
  'message_family' | 'message_code' | 'direction' | 'file_name'>, extension: 'edi' | 'xml' | 'csv'): string {
  return inferEdielFileName({
    family: message.message_family,
    code: String(message.message_code),
    direction: message.direction,
    extension,
  })
}

const recipientMailbox = z.email()

export async function sendEdielMessageViaSmtp(
  message: EdielMessageRow,
  params?: { actorUserId?: string | null; smtpMimeMode?: EdielSmtpMimeMode | string | null; dispatchOwner?: OutboundDispatchOwner; temporarySecurityExceptionId?: string | null
    /** NY.03: motparten saknar filen. Databasen prövar beskedet igen när försöket börjar. */
    confirmedMissing?: boolean
    /** OPS-04: minted only by sendControlledLiveEdielMessage; verified by the guard. */
    controlledBinding?: ControlledLiveBinding }
): Promise<{
  accepted: string[]
  rejected: string[]
  messageId: string | null
  dispatchObservedAt: string
  delivery: 'new_acceptance' | 'repaired_projection'
}> {
  // Captured once; an issued binding is deeply frozen (checked by the OPS-04 guard).
  const controlledBinding = params?.controlledBinding ?? null
  const actorUserId = requireActorUserId(params?.actorUserId)
  if (!message.company_id) throw new Error('ediel_transport_company_required')
  const established = await readAcceptedEdielTransportProjection({ companyId: message.company_id,
    environment: message.environment, actorUserId, messageId: message.id })
  if (established) {
    try {
      const repaired = await repairAcceptedEdielMessageProjection({ message, actorUserId, projection: established })
      return { accepted: repaired.providerReceipt.accepted, rejected: [], messageId: repaired.providerReceipt.messageId,
        dispatchObservedAt: repaired.observedAt, delivery: 'repaired_projection' }
    } catch (error) { throw new SmtpDeliveryUncertainError(error, established.providerReceipt.messageId) }
  }
  if (!params?.confirmedMissing && ['provider_accepted','sent','delivered','acknowledged'].includes(String(message.status))) {
    throw new Error('ediel_historical_transport_receipt_unavailable')
  }
  if (cancelledOutboundProdat(message)) throw new Error(CANCELLED_PRODAT_TRANSPORT)
  const checkZ01 = z01SendAuthority(message)
  const checkZ08H = isEdifactMessage(message) ? z08hSendAuthority(message, actorUserId) : null
  let checkZ03: ReturnType<typeof z03StartAuthority> = null
  assertNoTgtLeakageInProductionMessage(message)
  await assertNoConfiguredPortalRecipient(message)
  const ackIdentity = () => JSON.stringify([
    message.id, message.company_id, message.environment, message.direction, message.related_message_id,
    message.source_operation_id, message.message_family, message.message_code, message.message_standard,
    message.communication_route_id, message.route_profile_id, message.application_reference,
    message.sender_ediel_id, message.receiver_ediel_id, message.sender_sub_address, message.receiver_sub_address,
    message.sender_email, message.mailbox, message.receiver_email, message.raw_payload,
  ])
  const boundAck = isBoundEdielAck(message) ? ackIdentity() : null
  const recipient = message.receiver_email
  if (recipient?.trim() && !recipientMailbox.safeParse(recipient).success) throw new Error('ediel_single_recipient_required')
  // Historical accepted-journal replay above never needs a new exception or
  // re-enters SMTP. A fresh selector supplies no approval or incident facts.
  let transportException:TransportExceptionAuthorization|null=null
  if(params?.temporarySecurityExceptionId){
    const selected=await readTransportExceptionAuthorization({message,actorUserId,exceptionId:params.temporarySecurityExceptionId})
    if(selected.status!=='authorized')throw new Error(selected.missing.join(' | '))
    transportException=selected
  }
  let plaintextException=transportException?plaintextTransportException(transportException,message,actorUserId):false
  const formatIssue = wireFormatIdentityIssue({ rawPayload: message.raw_payload, messageStandard: message.message_standard, mimeType: message.mime_type })
  if (formatIssue) throw new Error(`${formatIssue.code}: ${formatIssue.description}`)
  let qualityIssue: string | null = null
  if (isEdifactMessage(message)) {
    assertEdifactUnocText(message.raw_payload ?? '')
    const wire = tokenizeEdifact(message.raw_payload ?? '')
    assertQueuedProdatExport(message, wire)
    checkZ03 = z03StartAuthority(message, wire, actorUserId)
    if (message.environment === 'production') {
      qualityIssue = queuedE66QualityIssue(wire)
      // Preserve the established OPS-04 refusal for a controlled attempt.
      // Its independent quality hold remains mandatory below.
      if (qualityIssue && controlledBinding === null) throw new Error(qualityIssue)
    }
    if (['PRODAT', 'UTILTS', 'UTILTS_ERR', 'APERAK'].includes(message.message_family)) {
      assertEdifactUnocSyntax3(message.raw_payload ?? '')
    }
  }
  const {deathStatusContext,customerMasterdataContext,ackSourceQualification,prodatCommonHeaderRejectionEvidence:commonHeaderEvidence}=await readFreshEdielSendValidationSources(message,actorUserId)
  const protectedCustomer = customerMasterdataContext ?? endUserMessageCustomer(message)
  if (protectedCustomer) await assertOrdinaryExportStillAllowed(protectedCustomer)
  await checkZ01?.()
  await checkZ03?.()
  await assertBrpChangeSendSource(message, actorUserId)
  const requestedChangeBasis = isEdifactMessage(message) ? await assertRequestedChangeSendSource(message, actorUserId) : null
  const methodSendBasis = await assertMeteringMethodChangeSendSource(message, actorUserId)
  await assertUtiltsPositiveAckAuthorityForSend(message)
  assertAiListOutboundMessage(message)
  await assertScopedEdielProductionCapability(message)
  assertProdatFreeTextSendBoundary(message)
  const sourceHolds=[gasApplicabilitySendIssue(message),...gasApplicabilitySendFieldIssues(message),deathStatusSendIssue(message,deathStatusContext,requestedChangeBasis??undefined)].filter(Boolean)
  if(sourceHolds.length){
    const messages=sourceHolds.map(i=>`${i!.code}: ${i!.description}`)
    // Add the existing pure protected diagnostics before this new early hold;
    // no route/context loader or provider is invoked for a GAS boundary defect.
    if(sourceHolds.some(i=>i?.code.startsWith('PRODAT_GAS_'))){
      try{for(const issue of validateEdielMessageRowWithRulebook(message,'send',undefined,undefined,ackSourceQualification,deathStatusContext,commonHeaderEvidence,customerMasterdataContext,requestedChangeBasis??undefined).issues){
        if((issue.scope==='prodat_dependent'||issue.scope==='prodat_register')&&(issue.blocking||issue.severity==='error'))messages.push(`${issue.code}: ${issue.description}`)
      }}catch(error){messages.push(error instanceof Error?error.message:String(error))}
    }
    throw new Error([...new Set(messages)].join(' | '))
  }
  if(meterChangeSendIssue(message)){assertRulebookAllowsSend(message,undefined,undefined,undefined,deathStatusContext,ackSourceQualification,customerMasterdataContext,requestedChangeBasis??undefined);assertEdielSendLock(message,undefined,undefined,ackSourceQualification,deathStatusContext,undefined,customerMasterdataContext,requestedChangeBasis??undefined)}
  assertTransportFamily(message.message_family, 'sendEdielMessageViaSmtp')
  const recoveryReporting = await loadRecoveryReportingValidationContext(message, actorUserId)
  const reportingContext = hasReportingPermissionMessage(message)
    ? recoveryReporting?.status === 'qualified' ? recoveryReporting.context
      : message.parsed_payload?.sourcePermissionBasis
        ? await loadServiceReportingValidationContext(message, actorUserId)
        : message.parsed_payload?.sModeRequestId ? await loadSModeReportingContext(message)
        : await loadTgtReportingValidationContext(message)
    : undefined
  const dateEventContext = hasProdatDateEventMessage(message) ? await loadProdatDateEventValidationContext(message, actorUserId) : undefined
  const negativeFixture = await resolveSourceQualifiedNegativeFixtureForMessage({ message, actorUserId })
  const admission = isEdifactMessage(message) ? await assertRegistryRulebookAllowsSend(message, dateEventContext, reportingContext, negativeFixture,deathStatusContext,ackSourceQualification??undefined,customerMasterdataContext,requestedChangeBasis??undefined,actorUserId) : null
  if (reportingContext || dateEventContext || deathStatusContext || customerMasterdataContext || ackSourceQualification || commonHeaderEvidence || requestedChangeBasis) assertEdielSendLock(message, dateEventContext, reportingContext,ackSourceQualification,deathStatusContext,commonHeaderEvidence,customerMasterdataContext,requestedChangeBasis??undefined)
  const technicalSyntaxAckEvidence = admission?.technicalSyntaxAckEvidence ?? null
  const prodatCommonHeaderRejectionEvidence=admission?.prodatCommonHeaderRejectionEvidence ?? null
  const sourceRulePackEvidence = !prodatCommonHeaderRejectionEvidence && ['PRODAT','UTILTS','APERAK','UTILTS_ERR'].includes(message.message_family)
    ? await captureEdielSourceRulePackEvidence(message.company_id, message.id) : null
  if (message.message_family === 'CONTRL' && !technicalSyntaxAckEvidence) throw new Error('ediel_technical_ack_basis_required')
  if (sourceRulePackEvidence && (!admission?.rulePackSnapshot || sourceRulePackEvidence.profileKey !== admission.rulePackSnapshot.profileKey
      || sourceRulePackEvidence.messageProfileId !== admission.rulePackSnapshot.profileVersionId || sourceRulePackEvidence.version !== admission.rulePackSnapshot.version
      || sourceRulePackEvidence.sourceHash !== admission.rulePackSnapshot.checksum)) throw new Error('ediel_send_original_rule_pack_mismatch')
  const checkE73 = needsE73Agreement(message)
    ? (await import('@/lib/ediel/flows/utiltsSupplierRequest')).assertSealedE73Agreement
    : null
  const e73Original = checkE73 ? structuredClone(message) : null
  const e73Evidence = checkE73 && e73Original ? structuredClone(await checkE73(e73Original, actorUserId)) : null
  const policy = admission?.canonicalPolicy
  const admissionDecision = policy ? Object.freeze({ version: 1, referenceDate: policy.referenceDate,
    family: policy.family, code: policy.code, subtype: policy.subtype, profileKey: policy.profileKey,
    guide: policy.guide, associationAssignedCode: policy.associationAssignedCode, sourceTrace: policy.sourceTrace }) : null
  const businessExpectationPlan = policy ? prepareEdielBusinessExpectationPlan(message, policy) : null
  const technicalExpectationPlan = policy ? prepareEdielTechnicalExpectationPlan(message, policy) : null
  const meteringMethodExpectationPlan = policy && methodSendBasis.kind !== 'certification'
    ? prepareEdielMeteringMethodExpectationPlan(message, policy) : null

  if (!message.company_id) throw new Error('ediel_transport_company_required')
  // OPS-04: after every existing pre-I/O hold, before retry basis, wire
  // reference reservation, journal, archive and provider. Server-activated.
  await assertControlledLiveSendPreflight(message, actorUserId, controlledBinding)
  if (qualityIssue) throw new Error(qualityIssue)
  if (message.receiver_email !== recipient) throw new Error('ediel_single_recipient_required')
  if (!recipient?.trim()) {
    throw new Error(`Kan inte skicka Ediel-meddelande ${message.id} utan receiver_email.`)
  }

  const recoveryAuthorization = message.message_family === 'PRODAT' && params?.dispatchOwner?.kind === 'worker'
    ? await readProdatTransportRetryBasis({ companyId: message.company_id, messageId: message.id,
      outboxId: params.dispatchOwner.outboxId, actorUserId })
    : null
  if (isEdifactMessage(message)) {
    const { error } = await supabaseService.rpc('ediel_reserve_wire_reference_namespace_v1', {
      p_company_id: message.company_id, p_message_id: message.id,
    })
    if (error) throw error
  }

  const routeProfile = await resolveSmtpRouteProfile(message)
  if (message.receiver_email !== recipient) throw new Error('ediel_single_recipient_required')
  const ackProfile = boundAck ? JSON.stringify(routeProfile) : null
  const gridOwnerUtilts = await resolveGridOwnerUtiltsTransport(message, routeProfile)
  if (gridOwnerUtilts && (!checkE73 || transportException || controlledBinding ||
    (params?.smtpMimeMode != null && params.smtpMimeMode !== gridOwnerUtilts.protection.mime))) {
    throw new Error('grid_owner_utilts_tls_required')
  }
  assertGasApplicabilitySendBoundary({...message,routeApplicationReference:routeProfile?.application_reference})
  const overrideEncryptionMode = encryptionModeFromMimeMode(params?.smtpMimeMode)
  const requestedEncryptionMode =
    overrideEncryptionMode ??
    (routeProfile?.transport_security_mode === 'required_encrypted' || routeProfile?.transport_security_mode === 'encrypted'
      ? 'smime'
      : routeProfile?.transport_security_mode === 'unencrypted'
        ? 'none'
        : routeProfile?.encryption_mode) ??
    'none'
  // G2-TLS-KLARTEXT (T A.3.2.1): no registered receiver certificate means PRODAT
  // on an encrypted route goes in plaintext over mandatory verified TLS with an administrator alarm.
  // TR.12: the directory is asked first, also when the message did not come through the outbox.
  const plaintextPossible=requestedEncryptionMode==='smime'&&missingRecipientCertificatePlaintextApplies({environment:message.environment,
    messageFamily:message.message_family,hasTransportException:Boolean(transportException),hasControlledBinding:Boolean(controlledBinding),certificatePresent:false})
  if(plaintextPossible&&(!routeProfile||routeProfile.tls_required!==true||routeProfile.transport_security_mode==='needs_verification')
    &&!await recipientCertificatePresent({companyId:message.company_id,receiverEdielId:routeProfile?.receiver_ediel_id??message.receiver_ediel_id??null,
      routeCertificateId:routeProfile?.receiver_certificate_id??routeProfile?.certificate_id??null}))
    throw new Error('transport_exception_current_verified_tls_route_required')
  const plaintextDecision=plaintextPossible
    ?await recipientPlaintextDecision({companyId:message.company_id,receiverEdielId:routeProfile?.receiver_ediel_id??message.receiver_ediel_id??null,
      routeCertificateId:routeProfile?.receiver_certificate_id??routeProfile?.certificate_id??null,
      receiverSubaddress:message.receiver_sub_address??null,smtpEmail:recipient})
    :null
  if(plaintextDecision==='directory_unavailable')throw new Error('receiver_certificate_directory_unavailable')
  if(plaintextDecision==='revoked')throw new Error('receiver_certificate_status_revoked')
  const certificateMissingPlaintext=plaintextDecision==='plaintext'
  if(certificateMissingPlaintext)plaintextException=true
  const effectiveEncryptionMode = plaintextException?'none':applyMessageFamilyEncryptionPolicy({
    messageFamily: message.message_family,
    environment: message.environment,
    requestedEncryptionMode,
    routeProfile,
  })
  // Outbound S/MIME encryption must use the receiver route certificate only.
  // The shared mailbox certificate is our own/private transport material and must never
  // be used as recipientCertificatePem for another Ediel party.
  const effectiveCertificateId = routeProfile?.receiver_certificate_id ?? routeProfile?.certificate_id ?? null
  // OPS-04: bind the SAME captured profile used below, never a separate checked reread.
  if (controlledBinding && (JSON.stringify(routeProfile) !== controlledBinding.routeProfileSnapshot
    || effectiveCertificateId !== controlledBinding.certificateId)) {
    throw new Error('ops04_controlled_transport_binding_changed')
  }
  const receiptFamily = receiptTransportFamily(message)
  if (gridOwnerReceiptBlocked(message, routeProfile, effectiveEncryptionMode)) {
    throw new Error('ediel_ack_plaintext_verified_tls_route_required')
  }
  const ackPlaintext=message.environment==='production'&&!plaintextException&&effectiveEncryptionMode!=='smime'
    &&isEdielAckPlaintextTlsFamily(receiptFamily)
  if(ackPlaintext&&!edielAckPlaintextOverTlsAllowed({messageFamily:receiptFamily,tlsRequired:routeProfile?.tls_required,
    transportSecurityMode:routeProfile?.transport_security_mode,encryptionMode:routeProfile?.encryption_mode}))
    throw new Error('ediel_ack_plaintext_verified_tls_route_required')
  // Legacy route-level "allow unencrypted production" is never an incident
  // source. Only an exact private current capability can reserve plaintext.
  if (gridOwnerUtilts && (effectiveEncryptionMode !== gridOwnerUtilts.protection.mode ||
    effectiveCertificateId !== gridOwnerUtilts.protection.certificateId)) {
    throw new Error('grid_owner_utilts_tls_required')
  }
  if(message.environment==='production'&&effectiveEncryptionMode!=='smime'&&!plaintextException&&!ackPlaintext&&!gridOwnerUtilts)
    throw new Error('transport_exception_actual_approved_plaintext_source_required')
  if(plaintextException){
    if(!routeProfile||routeProfile.tls_required!==true||routeProfile.transport_security_mode==='needs_verification')
      throw new Error('transport_exception_current_verified_tls_route_required')
    if(certificateMissingPlaintext)await recordPlaintextNoCertificateAlarm({companyId:message.company_id,environment:message.environment,
      messageId:message.id,receiverEdielId:String(routeProfile.receiver_ediel_id??message.receiver_ediel_id)})
  }else await assertRouteTransportSecurity({
    message,
    routeProfile,
    effectiveEncryptionMode,
    effectiveCertificateId,
  })

  const edielMail = assertEdielSmtpReadiness()
  // A-SMTP-FROM: From is the Ediel mailbox address of this message lane.
  // The mailbox address is used only when the SMTP account authenticates as it.
  const resolveAttemptSender = (smtp: typeof edielMail) => {
    if (!gridOwnerUtilts) return resolveTransportSmtpFrom(message, { from: smtp.from, user: smtp.user })
    const mailbox = routeProfile?.mailbox
    const declared = message.sender_email?.trim().toLowerCase()
    if (!mailbox || (declared && declared !== mailbox)) throw new Error('grid_owner_utilts_tls_required')
    // Like a bound receipt, this route cannot move to the configured fallback.
    return resolveBoundAckSmtpFrom(message, mailbox, smtp.user)
  }
  const fromDecision = await resolveAttemptSender(edielMail)
  const from = fromDecision.from
  await raiseSmtpFromFallbackAlarm(message, fromDecision).catch(() => false)
  const replyTo = edielMail.replyTo

  const extension = inferAttachmentExtension(message)
  const bodyText = inferBodyText(message)
  const fileName = attachmentNameForAttempt(message, extension)
  const routeEncryptionMode = effectiveEncryptionMode
  const mimeMode = resolveSmtpMimeMode(plaintextException?'ediel-singlepart-base64':params?.smtpMimeMode, routeEncryptionMode)
  if (gridOwnerUtilts && mimeMode !== gridOwnerUtilts.protection.mime) throw new Error('grid_owner_utilts_tls_required')
  if(message.environment==='production'&&mimeMode!=='ediel-smime-enveloped'&&!plaintextException&&!ackPlaintext&&!gridOwnerUtilts)
    throw new Error('transport_exception_actual_approved_plaintext_source_required')
  const transportIdentity = () => ({
    id: message.id, company_id: message.company_id, environment: message.environment,
    message_family: message.message_family, message_code: message.message_code,
    communication_route_id: message.communication_route_id, receiver_email: message.receiver_email,
    receiver_ediel_id: message.receiver_ediel_id, receiver_sub_address: message.receiver_sub_address,
    sender_ediel_id: message.sender_ediel_id, sender_sub_address: message.sender_sub_address,
    sender_email: message.sender_email, raw_payload: message.raw_payload,
  })
  const original = transportIdentity()
  // A-CRL-HAMTNING / TR-09: after the CRL time limit an encrypted business
  // message is held with a reason and an alarm, before any transport effect.
  // Prescribed responses are never stopped here. An approved transport
  // exception (previous-CRL reserve) is decided by its own source.
  if(mimeMode==='ediel-smime-enveloped'&&!transportException)
    await assertCrlAllowsEncryptedSend({message,actorUserId,receiverEdielId:routeProfile?.receiver_ediel_id??message.receiver_ediel_id??null})
  const normalizedPayload =isEdifactMessage(message) || message.message_standard === 'ai_list'
    ? message.raw_payload ?? ''
    : bodyText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r\n')
  const contentType = isEdifactMessage(message)
    ? 'application/EDIFACT'
    : message.message_standard === 'xml'
      ? 'application/xml'
      : inferMimeType(message)
  const mimeEncoding: BufferEncoding = isEdifactMessage(message) ? 'latin1' : 'utf8'
  const payloadBytes = isEdifactMessage(message)
    ? encodeEdifactUnoc(normalizedPayload)
    : Buffer.from(normalizedPayload, mimeEncoding)
  const contentTransferEncoding =
    mimeMode === 'nodemailer-attachment'
      ? 'nodemailer-managed'
      : mimeMode === 'ediel-singlepart-lines' || mimeMode === 'ediel-singlepart-compact'
        ? '8bit'
        : 'base64'
  const fallbackSmtpSubject = `EDIEL_${String(message.message_family).toUpperCase()}_${String(message.message_code).toUpperCase()}_${String(message.interchange_reference ?? message.id).replace(/[^A-Za-z0-9]/g, '').slice(0, 24)}`
  const smtpSubject = isEdifactMessage(message)
    ? extractEdielSubjectFromPayload(normalizedPayload, fallbackSmtpSubject)
    : fallbackSmtpSubject

  await createEdielMessageEvent({
    actorUserId,
    edielMessageId: message.id,
    eventType: 'manual_note',
    eventStatus: 'info',
    message: 'SMTP-skick förberett. Kontrollera denna payload om Edielportalen inte registrerar meddelandet.',
    payload: {
      mimeMode,
      smtpProvider: edielMail.provider,
      senderLane: 'ediel_strato',
      appLevelDkimEnabled: edielMail.appLevelDkimEnabled,
      contentType,
      contentTransferEncoding,
      envelopeFrom: from,
      envelopeTo: recipient,
      headerFrom: from,
      headerTo: recipient,
      replyTo,
      subject: smtpSubject,
      fileName,
      payloadLength: normalizedPayload.length,
      payloadPreview: safePreview(normalizedPayload),
      interchangeReference: message.interchange_reference,
      interchangeReferenceLength: String(message.interchange_reference ?? '').length,
      documentReference: message.external_reference,
      documentReferenceLength: String(message.external_reference ?? '').length,
      caseReference: message.transaction_reference,
      caseReferenceLength: String(message.transaction_reference ?? '').length,
      receiverEdielId: message.receiver_ediel_id,
      receiverSubAddress: message.receiver_sub_address,
      applicationReference: message.application_reference,
    },
  })

  await storeTransportPayloadSnapshot({
    message,
    payloadKind: 'raw_edifact',
    rawPayload: normalizedPayload,
    encryptionMode: mimeMode === 'ediel-smime-enveloped' ? 'smime' : 'none',
    certificateFingerprint: null,
    metadata: {
      phase: 'smtp_prepare',
      mimeMode,
      routeProfileId: routeProfile?.id ?? null,
      routeEncryptionMode,
      smtpProvider: edielMail.provider,
      senderLane: 'ediel_strato',
      smtpFromSource: fromDecision.source,
      canonicalRawEdifactBeforePackaging: true,
    },
  }).catch((error) => {
    console.warn('[ediel-transport] Could not store raw payload snapshot', error)
  })

  let encryptedRecipients: string[] | null = null
  const recheckE73 = async () => {
    if (!checkE73 || !e73Original) return
    if (gridOwnerUtilts) {
      const current = await resolveSmtpRouteProfile(message)
      if (!isDeepStrictEqual(routeProfile, current) ||
        !isDeepStrictEqual(gridOwnerUtilts, await resolveGridOwnerUtiltsTransport(message, current))) {
        throw new Error('grid_owner_utilts_tls_required')
      }
    }
    const fresh = await checkE73(e73Original, actorUserId)
    if (!isDeepStrictEqual(message, e73Original) || !e73Evidence?.authority || !fresh ||
      !isDeepStrictEqual(fresh.authority, e73Evidence.authority) || fresh.profileId !== routeProfile?.id ||
      fresh.certificateId !== effectiveCertificateId || fresh.certificateId !== e73Evidence.certificateId ||
      (gridOwnerUtilts && (fresh.certificateId !== gridOwnerUtilts.protection.certificateId ||
        (gridOwnerUtilts.protection.mode === 'none' ? fresh.fingerprints.length !== 0 :
          usedReceiverCertificateId !== gridOwnerUtilts.protection.certificateId || fresh.fingerprints.length === 0) ||
        (fresh.authority.transportAgreementReference ?? null) !== gridOwnerUtilts.protection.reference ||
        fresh.authority.legalActorId !== gridOwnerUtilts.sender.legalActorId ||
        fresh.authority.transportActorId !== gridOwnerUtilts.sender.transportActorId ||
        fresh.authority.transportRelationId !== gridOwnerUtilts.sender.transportRelationId ||
        fresh.authority.legalSender !== gridOwnerUtilts.sender.legal ||
        fresh.authority.transportSender !== gridOwnerUtilts.sender.transport)) ||
      fresh.profileId !== e73Evidence.profileId || message.raw_payload !== e73Original.raw_payload ||
      message.id !== e73Original.id || message.receiver_email !== e73Original.receiver_email ||
      JSON.stringify(fresh.fingerprints) !== JSON.stringify(e73Evidence.fingerprints) ||
      (mimeMode === 'ediel-smime-enveloped' && (!fresh.fingerprints.some(value => value.startsWith(`${usedReceiverCertificateId}:`)) ||
        JSON.stringify(encryptedRecipients) !== JSON.stringify(fresh.fingerprints)))) {
      throw new Error('utilts_e73_agreement_required')
    }
  }
  type RecipientCheck = (actual: Readonly<Record<string, unknown>>) => Promise<() => Promise<void>>
  // An ACK can wait in packaging or journal I/O after its route was selected.
  // Re-read the same company-bound profile and mailbox at both boundaries.
  let verifyAckRecipients: (() => Promise<boolean>) | undefined
  const recheckAck = async () => {
    const changed = 'ediel_ack_transport_binding_changed'
    if (ackIdentity() !== boundAck) throw new Error(changed)
    const fresh = await resolveQueuedEdielAckRoute(message)
    if (JSON.stringify(fresh.profile) !== ackProfile) throw new Error(changed)
    const currentMail = assertEdielSmtpReadiness()
    const current = await resolveTransportSmtpFrom(message, { from: currentMail.from, user: currentMail.user })
    if (current.from !== from || currentMail.replyTo !== replyTo) throw new Error(changed)
    if (verifyAckRecipients && !await verifyAckRecipients()) throw new Error(changed)
    if (ackIdentity() !== boundAck) throw new Error(changed)
  }
  const sendFenced = async (input: SendEdielEmailInput, recheck?: RecipientCheck) => {
    if (message.receiver_email !== recipient || input.to !== recipient) throw new Error('ediel_single_recipient_required')
    // Freeze the assembled reply path before journal I/O for ACKs and E73.
    const bindReturnPath = Boolean(boundAck || checkE73)
    const frozenRaw = bindReturnPath && 'raw' in input ? input.raw.toString('base64') : null
    const frozenAttachments = bindReturnPath && 'attachments' in input
      ? input.attachments?.map(a => ({ ...a, content: undefined, contentBase64: Buffer.from(a.content).toString('base64') }))
      : null
    if (boundAck) await recheckAck()
    if (checkE73) await recheckE73()
    return sendCorrectionFencedEmail(checkZ03 || checkZ01 || checkZ08H || controlledBinding || protectedCustomer || checkE73 || boundAck || recheck ? {
      ...input,
      // Revalidate after the generic callback, immediately before SMTP.
      finalProviderGate: async actual => {
        const assertStillCurrent = await recheck?.(actual)
        if (bindReturnPath) {
          const sameReturnPath = frozenRaw === null
            ? actual.mode === 'attachment' && actual.replyTo === (replyTo ?? null)
              && frozenAttachments?.length === 1 && isDeepStrictEqual(actual.attachments, frozenAttachments)
            : actual.mode === 'raw' && actual.rawBase64 === frozenRaw
          if (!sameReturnPath || actual.from !== from || actual.to !== recipient) {
            throw new Error(boundAck ? 'ediel_ack_transport_binding_changed' : 'utilts_e73_agreement_required')
          }
          if (boundAck) await recheckAck()
        }
        if (controlledBinding) await assertControlledLiveSendAllowed(message, actorUserId, controlledBinding, {
          ...actual, originalHash: sha256(Buffer.from(message.raw_payload ?? '', 'utf8')),
          routeId: message.communication_route_id, payloadHash: sha256(payloadBytes), payloadLength: payloadBytes.length,
          encoding: mimeEncoding, mimeMode,
        })
        if (checkE73 && e73Original) {
          if (actual.from !== from || actual.to !== e73Original.receiver_email ||
            message.raw_payload !== e73Original.raw_payload || message.id !== e73Original.id) {
            throw new Error('utilts_e73_agreement_required')
          }
          const currentMail = assertEdielSmtpReadiness()
          const current = await resolveAttemptSender(currentMail)
          if (current.from !== from || currentMail.replyTo !== replyTo) throw new Error('utilts_e73_agreement_required')
          // Sender resolution may wait on the mailbox. Revalidate the sealed
          // agreement afterwards, then check local settings without more I/O.
          await recheckE73()
          const finalMail = assertEdielSmtpReadiness()
          if (finalMail.from !== currentMail.from || finalMail.user !== currentMail.user || finalMail.replyTo !== replyTo) {
            throw new Error('utilts_e73_agreement_required')
          }
        }
        if (protectedCustomer) await assertOrdinaryExportStillAllowed(protectedCustomer)
        await checkZ01?.()
        await checkZ03?.()
        // Z08H: avbrottsprövningen och efterhandskontrollen läses om omedelbart före leverantören.
        await checkZ08H?.()
        await assertStillCurrent?.()
        // The unchanged profile can expire while the last mailbox, certificate or guard read is pending.
        if (boundAck && (!routeProfile || ackIdentity() !== boundAck || !currentAckProfile(routeProfile))) {
          throw new Error('ediel_ack_transport_binding_changed')
        }
      },
    } : input, {
      message, actorUserId, owner: params?.dispatchOwner, mimeMode,
      payload: payloadBytes, encoding: mimeEncoding, admissionDecision, businessExpectationPlan, technicalExpectationPlan, meteringMethodExpectationPlan, recoveryAuthorization, sourceRulePackEvidence, technicalSyntaxAckEvidence, prodatCommonHeaderRejectionEvidence,transportException,
    })
  }
  // OPS-04: a non-S/MIME controlled send re-reads the bound certificate (own tenant) before the provider.
  if (controlledBinding && mimeMode !== 'ediel-smime-enveloped') {
    const {data: certificate, error} = await supabaseService.from('ediel_certificates')
      .select('id,company_id,fingerprint_sha256,certificate_fingerprint')
      .eq('id', controlledBinding.certificateId).eq('company_id', message.company_id).maybeSingle()
    if (error) throw error
    if (!certificate || certificate.id !== controlledBinding.certificateId
      || controlledCertificateFingerprint(certificate) !== controlledBinding.certificateFingerprint) {
      throw new Error('ops04_controlled_transport_binding_changed')
    }
  }
  let result: SmtpSendResult & { dispatchReplay?: boolean; dispatchObservedAt?: string }
  let rawMimePreview: string | null = null
  let decodedPayloadPreview: string | null = null
  let encodedPayloadPreview: string | null = null
  let encryptedPayloadLength: number | null = null
  let innerMimePreview: string | null = null
  let usedReceiverCertificateId: string | null = null
  let cmsExpectedReceiverPresent: boolean | null = null

  if (mimeMode === 'nodemailer-attachment') {
    result = await sendFenced({
      from,
      to: recipient,
      subject: smtpSubject,
      text: '',
      attachments: [
        {
          filename: fileName,
          content: payloadBytes,
          contentType,
          contentDisposition: 'attachment',
        },
      ],
    })
  } else if (mimeMode === 'ediel-smime-enveloped') {
    if (!isEdifactMessage(message)) {
      throw new Error('S/MIME-läget stöder just nu EDIFACT. Använd ediel-singlepart-base64 för XML/AI-listor tills separat XML-S/MIME är byggt.')
    }

    const receiverSubaddress =
      routeReceiverSubaddress(routeProfile) ??
      message.receiver_sub_address ??
      null
    const recipientInput = {
      companyId: message.company_id,
      certificateId: effectiveCertificateId,
      receiverEdielId: routeProfile?.receiver_ediel_id ?? message.receiver_ediel_id ?? null,
      receiverSubaddress,
      messageFamily: String(message.message_family ?? routeProfile?.message_family ?? ''),
      businessCode: String(message.message_code ?? routeProfile?.business_code ?? ''),
      messageType: String(message.message_family ?? routeProfile?.message_family ?? ''),
      environment: message.environment,
      certificateEnvironment: routeCertificateEnvironment(routeProfile as Record<string, unknown> | null, message.environment),
      routeProfileId: routeProfile?.id ?? null,
      smtpTo: recipient,
      ownEdielId:
        (routeProfile as Record<string, unknown> | null)?.own_ediel_id as string | undefined ??
        (routeProfile as Record<string, unknown> | null)?.sender_ediel_id as string | undefined ??
        message.sender_ediel_id ??
        null,
    }
    const routeId = message.communication_route_id
    const routeSnapshot = structuredClone(routeProfile)
    const outboundRecipientCertificate = await withTransportExceptionCertificateScope(transportException,
      () => resolveOutboundRecipientCertificate(recipientInput))
    const selectionKey = (selection: typeof outboundRecipientCertificate) => ({
      primary: selection.id,
      recipients: selection.recipientCertificates.map(leaf =>
        leaf.id + ':' + normalizeCertificateFingerprint(leaf.fingerprintSha256 ?? '')).sort(),
    })
    if (gridOwnerUtilts && outboundRecipientCertificate.id !== gridOwnerUtilts.protection.certificateId) {
      throw new Error('grid_owner_utilts_tls_required')
    }
    const encryptedFor = selectionKey(outboundRecipientCertificate)
    if (boundAck) verifyAckRecipients = async () => {
      const current = await withTransportExceptionCertificateScope(transportException,
        () => resolveOutboundRecipientCertificate(recipientInput))
      return isDeepStrictEqual(selectionKey(current), encryptedFor)
    }
    // OPS-04: check the actual resolved object immediately before consuming its PEMs.
    if (controlledBinding && (outboundRecipientCertificate.id !== controlledBinding.certificateId
      || typeof outboundRecipientCertificate.fingerprintSha256 !== 'string'
      || normalizeCertificateFingerprint(outboundRecipientCertificate.fingerprintSha256) !== controlledBinding.certificateFingerprint)) {
      throw new Error('ops04_controlled_transport_binding_changed')
    }
    const recipientCertificatePems = outboundRecipientCertificate.recipientCertificates.map(certificate => certificate.publicCertificatePem)
    usedReceiverCertificateId = outboundRecipientCertificate.id
    if (checkE73) encryptedRecipients = outboundRecipientCertificate.recipientCertificates.map(leaf =>
      leaf.id + ':' + normalizeCertificateFingerprint(leaf.fingerprintSha256 ?? '')).sort()
    const recipientCertPath = null
    const innerMime = buildInnerEdifactMimeForSmime({
      filename: fileName,
      decodedPayload: normalizedPayload,
      encoding: mimeEncoding,
    })
    const encryptedDer = await encryptSmimeEnvelopedData({
      innerMime,
      recipientCertificatePems,
    })
    const cmsRecipientInfo = await inspectCmsRecipientInfo({
      encryptedDer,
      expectedSerialNumber: outboundRecipientCertificate.serialNumber,
    })
    const recipientSet = inspectCmsRecipientCertificateSet({ encryptedDer, recipientCertificatePems })
    cmsRecipientInfo.expectedReceiverPresent = cmsRecipientInfo.expectedReceiverPresent && recipientSet.expectedReceiverPresent
    cmsExpectedReceiverPresent = cmsRecipientInfo.expectedReceiverPresent
    if (!cmsRecipientInfo.expectedReceiverPresent) {
      await createEdielMessageEvent({
        actorUserId,
        edielMessageId: message.id,
        eventType: 'manual_note',
        eventStatus: 'error',
        message: 'SMTP-skick stoppades: S/MIME-kuvertet innehåller inte förväntat mottagarcertifikat.',
        payload: {
          expectedReceiverAddress: fullEdielAddress(routeProfile?.receiver_ediel_id ?? message.receiver_ediel_id ?? null, 'ZZ', receiverSubaddress),
          expectedReceiverCertificate: describeCertificate(outboundRecipientCertificate.raw),
          actualCmsRecipientSerials: cmsRecipientInfo.serialNumbers,
          actual_cms_recipient_serial: cmsRecipientInfo.serialNumbers[0] ?? null,
          cmsExpectedReceiverPresent: false,
          expected_receiver_certificate_id: outboundRecipientCertificate.id,
          expected_receiver_certificate_subject: outboundRecipientCertificate.subject,
          expected_receiver_certificate_issuer: outboundRecipientCertificate.issuer,
          expected_receiver_certificate_serial: outboundRecipientCertificate.serialNumber,
          expected_receiver_certificate_fingerprint: outboundRecipientCertificate.fingerprintSha256,
          block_reason: 'cms_expected_receiver_missing',
        },
      })
      throw new Error(
        `Sending blocked: S/MIME envelope does not include expected receiver certificate for ${fullEdielAddress(routeProfile?.receiver_ediel_id ?? message.receiver_ediel_id ?? null, 'ZZ', receiverSubaddress) ?? 'receiver'}.`,
      )
    }
    const rawMime = buildOuterSmimeMime({
      from,
      to: recipient,
      replyTo,
      subject: smtpSubject,
      encryptedDer,
    })

    // The CMS recipients and addresses are fixed once the encrypted MIME exists.
    const wireHash = sha256(rawMime)
    const verifyEncryptedRecipient: RecipientCheck = async actual => {
      const hold = () => new EdielExecutionFailure(
        { kind: 'security_quarantine', code: 'EDIEL_RECIPIENT_CERTIFICATE_SET_HELD' },
        'Sändning stoppad: mottagare, rutt eller certifikatsurval ändrades efter S/MIME-paketering.',
      )
      if (!isDeepStrictEqual(transportIdentity(), original) || actual.from !== from || actual.to !== recipientInput.smtpTo ||
          actual.mode !== 'raw' || typeof actual.rawBase64 !== 'string' ||
          sha256(Buffer.from(actual.rawBase64, 'base64')) !== wireHash) throw hold()
      const currentRoute = routeId
        ? await getEdielRouteProfileByCommunicationRouteId(routeId, { companyId: recipientInput.companyId })
        : null
      if (!isDeepStrictEqual(currentRoute, routeSnapshot)) throw hold()
      const crlInput = { message: original, actorUserId, receiverEdielId: recipientInput.receiverEdielId,
        receiverSubaddress: recipientInput.receiverSubaddress, smtpTo: recipientInput.smtpTo }
      const current = await resolveOutboundRecipientCertificate(recipientInput).catch(async error => {
        // Preserve the company alarm when expiry already stopped certificate resolution.
        await assertCrlAllowsEncryptedSend({ ...crlInput, requireAuthority: true })
        throw error
      })
      if (!isDeepStrictEqual(selectionKey(current), encryptedFor)) throw hold()
      // Prescribed replies are exempt from the CRL deadline only. Bound replies
      // already revalidate their own profile and certificate set in recheckAck.
      if (isPrescribedEdielResponse(original)) return async () => {
        if (!isDeepStrictEqual(transportIdentity(), original)) throw hold()
      }
      const decision = await assertCrlAllowsEncryptedSend({
        ...crlInput, verifiedRecipients: current.recipientCertificates.map(leaf => leaf.trustEvidence),
        skippedRecipients: current.skippedCertificates,
      })
      if (!decision?.assertStillCurrent || !isDeepStrictEqual(transportIdentity(), original)) throw hold()
      return decision.assertStillCurrent
    }

    rawMimePreview = safePreview(rawMime.toString('ascii'), 900)
    innerMimePreview = safePreview(innerMime.toString('ascii'), 900)
    decodedPayloadPreview = safePreview(normalizedPayload, 900)
    encodedPayloadPreview = safePreview(encodeBase64Mime(payloadBytes), 900)
    encryptedPayloadLength = encryptedDer.length
    const encryptedPayloadRef = `smtp-smime://${message.id}/${sha256(encryptedDer).slice(0, 24)}`

    await storeTransportPayloadSnapshot({
      message,
      payloadKind: 'smime_enveloped',
      rawPayload: null,
      encryptedPayloadRef,
      encryptionMode: 'smime',
      certificateFingerprint: outboundRecipientCertificate.fingerprintSha256,
      metadata: {
        mimeMode,
        encryptedPayloadLength,
        encryptedPayloadSha256: sha256(encryptedDer),
        recipientCertPath,
        expectedReceiverCertificate: describeCertificate(outboundRecipientCertificate.raw),
        expectedReceiverCertificates: outboundRecipientCertificate.recipientCertificates.map(c => ({ id: c.id, serialNumber: c.serialNumber, fingerprintSha256: c.fingerprintSha256 })),
        sourceRecipientTrustEvidence: outboundRecipientCertificate.trustEvidence,
        actualCmsRecipientSerials: cmsRecipientInfo.serialNumbers,
        actual_cms_recipient_serial: cmsRecipientInfo.serialNumbers[0] ?? null,
        cmsExpectedReceiverPresent: cmsRecipientInfo.expectedReceiverPresent,
        expected_receiver_certificate_id: outboundRecipientCertificate.id,
        expected_receiver_certificate_subject: outboundRecipientCertificate.subject,
        expected_receiver_certificate_issuer: outboundRecipientCertificate.issuer,
        expected_receiver_certificate_serial: outboundRecipientCertificate.serialNumber,
        expected_receiver_certificate_fingerprint: outboundRecipientCertificate.fingerprintSha256,
      },
    }).catch((error) => {
      console.warn('[ediel-transport] Could not store S/MIME payload snapshot', error)
    })

    await createEdielMessageEvent({
      actorUserId,
      edielMessageId: message.id,
      eventType: 'manual_note',
      eventStatus: 'info',
      message: 'S/MIME envelope byggt enligt Ediel-regler före SMTP-skickning.',
      payload: {
        mimeMode,
        recipientCertPath: 'database:ediel_certificates.public_certificate_pem',
        certificateId: outboundRecipientCertificate.id,
        expectedReceiverCertificate: describeCertificate(outboundRecipientCertificate.raw),
        actualCmsRecipientSerials: cmsRecipientInfo.serialNumbers,
        cmsExpectedReceiverPresent: cmsRecipientInfo.expectedReceiverPresent,
        outerContentType: 'application/pkcs7-mime; smime-type=enveloped-data; name=smime.p7m',
        outerContentTransferEncoding: 'base64',
        outerContentDisposition: 'attachment; filename=smime.p7m',
        innerContentType: 'application/EDIFACT',
        innerContentTransferEncoding: 'base64',
        innerContentDisposition: `attachment; filename=${sanitizeMimeToken(fileName, 'edifact')}`,
        decodedPayloadLength: normalizedPayload.length,
        decodedPayloadHasLineBreaks: /[\r\n]/.test(normalizedPayload),
        decodedPayloadPreview,
        innerMimePreview,
        encryptedPayloadLength,
        rawMimePreview,
      },
    })

    result = await sendFenced({
      to: recipient,
      envelopeFrom: from,
      raw: rawMime,
    }, transportException || boundAck ? undefined : verifyEncryptedRecipient)
  } else if (mimeMode === 'ediel-multipart-validation-base64') {
    if (!isEdifactMessage(message)) {
      throw new Error('Multipart-diagnostikläget är endast avsett för EDIFACT/PRODAT-test.')
    }

    const rawMime = buildMultipartValidationBase64Mime({
      from,
      to: recipient,
      replyTo,
      subject: smtpSubject,
      filename: fileName,
      contentType,
      decodedPayload: normalizedPayload,
      encoding: mimeEncoding,
    })

    rawMimePreview = safePreview(rawMime.toString('ascii'), 1200)
    decodedPayloadPreview = safePreview(normalizedPayload, 900)
    encodedPayloadPreview = safePreview(encodeBase64Mime(payloadBytes), 900)

    await createEdielMessageEvent({
      actorUserId,
      edielMessageId: message.id,
      eventType: 'manual_note',
      eventStatus: 'info',
      message: 'SMTP diagnostik-MIME byggt: multipart/mixed med application/EDIFACT attachment base64.',
      payload: {
        mimeMode,
        purpose: 'Diagnostik för att återskapa valideringsrespons från Edielportalen utan 8bit.',
        outerContentType: 'multipart/mixed',
        attachmentContentType: contentType,
        attachmentContentTransferEncoding: 'base64',
        attachmentContentDisposition: `attachment; filename=${sanitizeMimeToken(fileName, 'edifact')}`,
        decodedPayloadLength: normalizedPayload.length,
        decodedPayloadHasLineBreaks: /[\r\n]/.test(normalizedPayload),
        decodedPayloadPreview,
        encodedPayloadLength: payloadBytes.toString('base64').length,
        encodedPayloadPreview,
        rawMimePreview,
      },
    })

    result = await sendFenced({
      to: recipient,
      envelopeFrom: from,
      raw: rawMime,
    })
  } else if (mimeMode === 'ediel-singlepart-base64') {
    const rawMime = buildSinglePartEdielBase64Mime({
      from,
      to: recipient,
      replyTo,
      subject: smtpSubject,
      filename: fileName,
      contentType,
      decodedPayload: normalizedPayload,
      encoding: mimeEncoding,
    })

    rawMimePreview = safePreview(rawMime.toString('ascii'), 900)
    decodedPayloadPreview = safePreview(normalizedPayload, 900)
    encodedPayloadPreview = safePreview(encodeBase64Mime(payloadBytes), 900)

    await createEdielMessageEvent({
      actorUserId,
      edielMessageId: message.id,
      eventType: 'manual_note',
      eventStatus: 'info',
      message: 'SMTP MIME byggt enligt Ediel-regler före skickning.',
      payload: {
        mimeMode,
        contentType,
        contentTransferEncoding: 'base64',
        contentDisposition: `attachment; filename=${sanitizeMimeToken(fileName, 'edifact')}`,
        decodedPayloadLength: normalizedPayload.length,
        decodedPayloadHasLineBreaks: /[\r\n]/.test(normalizedPayload),
        decodedPayloadPreview,
        encodedPayloadLength: payloadBytes.toString('base64').length,
        encodedPayloadPreview,
        rawMimePreview,
      },
    })

    result = await sendFenced({
      to: recipient,
      envelopeFrom: from,
      raw: rawMime,
    })
  } else {
    const rawMime = buildSinglePartEdielMime({
      from,
      to: recipient,
      replyTo,
      subject: smtpSubject,
      filename: fileName,
      contentType,
      rawPayload: normalizedPayload,
      encoding: mimeEncoding,
    })

    rawMimePreview = safePreview(rawMime.toString('latin1'), 900)
    decodedPayloadPreview = safePreview(normalizedPayload, 900)

    result = await sendFenced({
      to: recipient,
      envelopeFrom: from,
      raw: rawMime,
    })
  }

  const accepted = Array.isArray(result.accepted) ? result.accepted.map(String) : []
  const rejected = Array.isArray(result.rejected) ? result.rejected.map(String) : []

  if (rejected.length > 0 || accepted.length === 0) {
    await createEdielMessageEvent({
      actorUserId,
      edielMessageId: message.id,
      eventType: 'failed',
      eventStatus: 'error',
      message: 'SMTP-servern accepterade inte Ediel-meddelandet fullt ut.',
      payload: {
        smtpMessageId: result.messageId ?? null,
        accepted,
        rejected,
        response: result.response ?? null,
        mimeMode,
      },
    })

    throw new Error(`SMTP accepterade inte mottagaren. accepted=${accepted.join(',') || 'tomt'} rejected=${rejected.join(',') || 'tomt'}`)
  }
  const dispatchObservedAt = result.dispatchObservedAt
  if (typeof dispatchObservedAt !== 'string' || !Number.isFinite(Date.parse(dispatchObservedAt))) {
    throw new SmtpDeliveryUncertainError(new Error('ediel_transport_observation_clock_required'), result.messageId ?? null)
  }
  if (result.dispatchReplay) {
    // Another invocation may have established acceptance after the initial
    // read. Consume its journal under the same atomic repair lock, preserving
    // a later acknowledgement instead of writing a stale sent projection.
    try {
      const repaired = await repairObservedEdielSmtpProjection({ message, actorUserId, observedAt: dispatchObservedAt, smtpMessageId: result.messageId ?? null })
      return { accepted: repaired.providerReceipt.accepted, rejected: [], messageId: repaired.providerReceipt.messageId,
        dispatchObservedAt: repaired.observedAt, delivery: 'repaired_projection' }
    } catch (error) { throw new SmtpDeliveryUncertainError(error, result.messageId ?? null) }
  }
  try {
    await repairObservedEdielSmtpProjection({ message, actorUserId, observedAt: dispatchObservedAt, smtpMessageId: result.messageId ?? null })
    await supabaseService
      .from('ediel_messages')
      .update({
        transport_security_mode: mimeMode === 'ediel-smime-enveloped' ? 'required_encrypted' : 'unencrypted',
        route_transport_security_mode: routeProfile?.transport_security_mode ?? routeProfile?.encryption_mode ?? null,
        was_smime_encrypted: mimeMode === 'ediel-smime-enveloped',
        expected_receiver_certificate_id: usedReceiverCertificateId,
        cms_expected_receiver_present: cmsExpectedReceiverPresent,
        updated_by: actorUserId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', message.id)
      .eq('company_id', message.company_id)
      .eq('environment', message.environment)
      .then(({ error }) => {
        if (error) throw error
      })

    await createEdielMessageEvent({
      actorUserId,
      edielMessageId: message.id,
      eventType: 'sent',
      eventStatus: 'success',
      message: 'Ediel-meddelande skickat via SMTP.',
      payload: {
        smtpMessageId: result.messageId ?? null,
        smtpResponse: result.response ?? null,
        accepted,
        rejected,
        mimeMode,
        contentType,
        contentTransferEncoding,
        subject: smtpSubject,
        fileName,
        payloadLength: normalizedPayload.length,
        payloadPreview: safePreview(normalizedPayload),
        rawMimePreview,
        decodedPayloadLength: normalizedPayload.length,
        decodedPayloadHasLineBreaks: /[\r\n]/.test(normalizedPayload),
        decodedPayloadPreview,
        encodedPayloadPreview,
        encryptedPayloadLength,
        innerMimePreview,
        wasSmimeEncrypted: mimeMode === 'ediel-smime-enveloped',
        certificateId: usedReceiverCertificateId,
        cmsExpectedReceiverPresent,
      },
    })

    return {
      accepted,
      rejected,
      messageId: result.messageId ?? null,
      dispatchObservedAt,
      delivery: 'new_acceptance',
    }
  } catch (error) {
    // SMTP already accepted. A failed status/event write cannot establish
    // non-delivery and must not be surfaced as a definite transport failure.
    throw new SmtpDeliveryUncertainError(error, result.messageId ?? null)
  }
}
