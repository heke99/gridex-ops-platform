import { matchesSupplierAgtSetupPackage } from '../systemTestPackages'
import { instantMicros } from '../../time/instantMicros'
import { listBusinessAckMessagesForSource } from '@/lib/ediel/inbound/businessAckMessages'
import {prepareSourceAckDraft} from '@/lib/ediel/ack/prepareSourceAckDraft'
// lib/ediel/agtEngine.ts

import {
  buildAperakDraft,
  buildContrlDraft,
  type AckFamily,
  type AckOutcome,
  type EdielAperakApplicationError,
} from '@/lib/ediel/ack'
import { createCanonicalAckMessage, createCanonicalOutboundMessage } from '@/lib/ediel/core/kernel'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { canonicalProdatProfileForMessage } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { tgtCanonicalDraftRouteRequest } from '@/lib/ediel/testing/tgtCanonicalDraftRoute'
import { bindSourceQualifiedPositiveFixtureDraft, resolveSourceQualifiedPositiveFixtureDraft } from '@/lib/ediel/testing/positiveFixtureAuthority'
import { resolveCanonicalActorContext } from '@/lib/ediel/core/actorRegistry'
import { startEdielTestRun } from '@/lib/ediel/testing/startTestRun'
import { getEdielAgtSupplierRuntime } from '@/lib/ediel/testing/agtRuntime'
import { supabaseService } from '@/lib/supabase/service'
import {
  attachEdielMessageToTestRun,
  createEdielMessageEvent,
  getEdielMessageById,
  listEdielTestRuns,
} from '@/lib/ediel/db'
import { buildEdifactEnvelope } from '@/lib/ediel/messages'
import { renderProdat26A, type ProdatEngineCode } from '@/lib/ediel/prodatEngine'
import {
  EDIEL_AGT_PRODAT_APPLICATION_REFERENCE,
  getEdielAgtTestCaseByCode,
  inferEdielAgtCaseForInboundMessage,
  isEdielAgtRunApprovalVersion,
  type EdielAgtExpectedStep,
  type EdielAgtTestCaseDefinition,
} from '@/lib/ediel/testing/agtRegistry'
import { computeOutboundAckDueAt, deriveEdielAckDefaults } from '@/lib/ediel/references'
import type {
  CreateEdielMessageInput,
  EdielActorSettingsRow,
  EdielMessageRow,
  EdielTestRunRow,
} from '@/lib/ediel/types'

export type EdielAgtActorRuntime = {
  actorName: string
  actorEdielId: string
  senderSubAddress: string | null
  receiverSubAddress: string | null
  receiverEdielId: string
  receiverEmail: string
  applicationReference: string | null
  mailbox: string | null
  smtpFromEmail: string | null
  balanceResponsibleEdielId: string | null
}

export type EdielAgtReadinessIssue = {
  severity: 'error' | 'warning'
  code: string
  title: string
  description: string
}

export type EdielAgtReadiness = {
  actor: EdielAgtActorRuntime
  issues: EdielAgtReadinessIssue[]
  isReadyForAgt: boolean
}

export type EdielAgtAckPlanItem = {
  ackFamily: Extract<AckFamily, 'CONTRL' | 'APERAK' | 'UTILTS_ERR'>
  outcome: AckOutcome
  messageText: string | null
  applicationErrors: EdielAperakApplicationError[] | null
  stepNo: number | null
}

function trimOrNull(value?: string | null): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function upper(value?: string | null): string {
  return String(value ?? '').trim().toUpperCase()
}

function parseAgtActorNotes(actor?: Pick<EdielActorSettingsRow, 'notes' | 'brp_ediel_id'> | null): { balanceResponsibleEdielId: string | null } {
  const directBrp = trimOrNull(actor?.brp_ediel_id)?.toUpperCase() ?? null
  if (directBrp) return { balanceResponsibleEdielId: directBrp }

  const text = trimOrNull(actor?.notes)
  if (!text) return { balanceResponsibleEdielId: null }

  try {
    const parsed = JSON.parse(text) as { balanceResponsibleEdielId?: unknown }
    return {
      balanceResponsibleEdielId:
        typeof parsed.balanceResponsibleEdielId === 'string' && parsed.balanceResponsibleEdielId.trim().length > 0
          ? parsed.balanceResponsibleEdielId.trim().toUpperCase()
          : null,
    }
  } catch {
    const match = text.match(/balanceResponsibleEdielId\s*[:=]\s*([A-Za-z0-9_-]+)/i)
    return { balanceResponsibleEdielId: match?.[1]?.toUpperCase() ?? null }
  }
}

function digitsOnly(value: string): string {
  return value.replace(/\D/g, '')
}

function buildAgtSyntheticMeteringPointId(actorEdielId: string, definition: EdielAgtTestCaseDefinition): string {
  const numeric = digitsOnly(`${actorEdielId}${definition.testCaseCode === 'L7' ? '9' : '3'}`)
  return `735999${numeric.padStart(12, '0').slice(-12)}`
}

function buildAgtSyntheticCustomerId(actorEdielId: string): string {
  const numeric = digitsOnly(actorEdielId).padStart(4, '0').slice(-4)
  return `19700101${numeric}`
}

function buildAgtSyntheticCustomerName(actorEdielId: string): string {
  const suffix = sanitizeToken(actorEdielId, 8) || 'AKTOR'
  return `TESTKUND ${suffix}`
}

function agtStamp(date = new Date()): string {
  const yy = String(date.getFullYear()).slice(-2)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hour = String(date.getHours()).padStart(2, '0')
  const minute = String(date.getMinutes()).padStart(2, '0')
  const second = String(date.getSeconds()).padStart(2, '0')
  return `${yy}${month}${day}${hour}${minute}${second}`
}

function datePlusDays102(days: number, base = new Date()): string {
  const date = new Date(base)
  date.setDate(date.getDate() + days)
  const year = String(date.getFullYear())
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}${month}${day}`
}

function sanitizeToken(value: string, maxLength = 35): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, maxLength)
}

function agtDocumentReference(definition: EdielAgtTestCaseDefinition): string {
  return sanitizeToken(`AGT${definition.testCaseCode}${definition.messageCode}${agtStamp()}`, 20)
}

function agtTransactionReference(definition: EdielAgtTestCaseDefinition): string {
  return sanitizeToken(`LIAGT${definition.testCaseCode}${definition.messageCode}${agtStamp()}`, 25)
}

async function resolveAgtActorRuntime(params: {
  actorName?: string | null
  actorEdielId?: string | null
  companyId: string
  balanceResponsibleEdielId?: string | null
}): Promise<EdielAgtActorRuntime> {
  const explicitActorEdielId = trimOrNull(params.actorEdielId)
  const explicitActorName = trimOrNull(params.actorName)
  const [actor, agtRuntime] = await Promise.all([
    resolveCanonicalActorContext('test', params.companyId),
    getEdielAgtSupplierRuntime(params.companyId),
  ])
  const activeActor = agtRuntime?.actor ?? actor?.actor ?? null
  const agtNotes = parseAgtActorNotes(activeActor)

  const actorEdielId = explicitActorEdielId ?? activeActor?.actor_ediel_id ?? actor?.senderEdielId ?? ''
  const actorName = explicitActorName ?? activeActor?.sender_name ?? activeActor?.actor_name ?? actor?.senderName ?? 'Leverantör'

  return {
    actorEdielId,
    actorName,
    senderSubAddress: trimOrNull(agtRuntime?.prodat.profile?.sender_sub_address) ?? trimOrNull(activeActor?.sender_sub_address),
    receiverSubAddress: trimOrNull(agtRuntime?.systemTestSettings?.defaultReceiverSubaddress) ?? trimOrNull(agtRuntime?.prodat.profile?.receiver_sub_address),
    receiverEdielId: trimOrNull(agtRuntime?.systemTestSettings?.testPortalEdielId) ?? trimOrNull(agtRuntime?.prodat.profile?.receiver_ediel_id) ?? '',
    receiverEmail: trimOrNull(agtRuntime?.systemTestSettings?.testPortalEmail) ?? trimOrNull(agtRuntime?.prodat.route?.target_email) ?? '',
    applicationReference: agtRuntime?.prodat.profile?.application_reference ?? '23-DDQ-PRODAT',
    mailbox: activeActor?.mailbox ?? actor?.mailbox ?? 'agt-file-engine',
    smtpFromEmail: activeActor?.smtp_from_email ?? actor?.smtpFromEmail ?? null,
    balanceResponsibleEdielId: trimOrNull(params.balanceResponsibleEdielId) ?? agtNotes.balanceResponsibleEdielId,
  }
}

export async function getEdielAgtReadiness(params: {
  actorName?: string | null
  actorEdielId?: string | null
  companyId: string
  balanceResponsibleEdielId?: string | null
}): Promise<EdielAgtReadiness> {
  const actor = await resolveAgtActorRuntime(params)
  const issues: EdielAgtReadinessIssue[] = []

  if (!trimOrNull(actor.actorEdielId)) {
    issues.push({
      severity: 'error',
      code: 'actor_ediel_id_missing',
      title: 'Aktörens Ediel-id saknas',
      description: 'AGT kan inte köras utan leverantörens Ediel-id. Värdet ska komma från aktiv SaaS-tenant/aktörskort, inte från Gridcore/TGT.',
    })
  }

  if (!trimOrNull(actor.receiverEdielId)) {
    issues.push({
      severity: 'error',
      code: 'agt_receiver_ediel_id_missing',
      title: 'Systemtestportalens Ediel-id saknas',
      description: 'AGT kan inte köras utan DB-konfigurerad testportal i ediel_system_test_settings/ediel_counterparties.',
    })
  }

  if (!trimOrNull(actor.receiverEmail)) {
    issues.push({
      severity: 'error',
      code: 'agt_receiver_email_missing',
      title: 'Systemtestportalens SMTP saknas',
      description: 'Spara portalens testadress i AGT/systemtest-inställningar innan du skapar outbound.',
    })
  }

  if (actor.actorEdielId === '92825') {
    issues.push({
      severity: 'error',
      code: 'gridcore_sender_in_actor_test',
      title: 'Gridcore/TGT-id får inte användas som leverantörsaktör',
      description: '92825 hör till Gridcore/Systemtest. Leverantörens AGT ska skickas med aktiv tenant/aktörs eget Ediel-id.',
    })
  }

  if (!trimOrNull(actor.balanceResponsibleEdielId)) {
    issues.push({
      severity: 'warning',
      code: 'agt_balance_responsible_missing',
      title: 'Balansansvarig Ediel-id saknas',
      description: 'L1/L7 PRODAT behöver NAD+Z02 enligt portalens validering. Fyll i balansansvarig Ediel-id innan outbound skickas. L2-L5 är inbound-tester och ska inte blockeras av detta.',
    })
  }

  return {
    actor,
    issues,
    isReadyForAgt: issues.every((issue) => issue.severity !== 'error'),
  }
}

function agtApprovalVersion(): string {
  return 'AGT 2026A'
}

export async function createEdielSupplierAgtRun(params: {
  actorUserId: string
  testCaseCode: string
  suite?: 'PRODAT' | 'UTILTS' | null
  actorName?: string | null
  actorEdielId?: string | null
  companyId: string
  balanceResponsibleEdielId?: string | null
}): Promise<EdielTestRunRow> {
  const definition = getEdielAgtTestCaseByCode({
    suite: params.suite ?? null,
    roleCode: 'supplier',
    testCaseCode: params.testCaseCode,
  })

  if (!definition) {
    throw new Error(`Okänt AGT 2026A-testfall för leverantör: ${params.testCaseCode}`)
  }

  const readiness = await getEdielAgtReadiness({
    actorName: params.actorName ?? null,
    actorEdielId: params.actorEdielId ?? null,
    companyId: params.companyId,
    balanceResponsibleEdielId: params.balanceResponsibleEdielId ?? null,
  })

  if (!readiness.isReadyForAgt) {
    throw new Error(
      readiness.issues
        .filter((issue) => issue.severity === 'error')
        .map((issue) => `${issue.title}: ${issue.description}`)
        .join(' | ')
    )
  }

  return startEdielTestRun({
    actorUserId: params.actorUserId,
    companyId: params.companyId,
    approvalVersion: `${agtApprovalVersion()} · ${readiness.actor.actorName} · ${readiness.actor.actorEdielId}`,
    roleCode: definition.roleCode,
    testSuite: definition.suite,
    testCaseCode: definition.testCaseCode,
    title: definition.title,
    status: 'running',
    startedAt: new Date().toISOString(),
    notes: [
      definition.purpose,
      definition.agtInstruction,
      `AGT-aktör: ${readiness.actor.actorName} (${readiness.actor.actorEdielId})`,
      `Motpart: DB-konfigurerad systemtestportal ${readiness.actor.receiverEdielId || 'saknas'} / ${readiness.actor.receiverEmail || 'saknas'}.`,
      'PRODAT använder leverantörens registrerade UNB sender-subadress om sådan finns i Edielregistret; annars tom. Receiver-subadress mot Edielportalen är PRODAT. UTILTS använder ingen subadress.',
      ...definition.notes,
    ].join('\n'),
  })
}

function findStep(definition: EdielAgtTestCaseDefinition, params: {
  actor?: 'actor' | 'portal'
  family?: string
  code?: string
  direction?: string
}): EdielAgtExpectedStep | null {
  return definition.expectedSteps.find((step) => {
    if (params.actor && step.actor !== params.actor) return false
    if (params.direction && step.direction !== params.direction) return false
    if (params.family && upper(step.family) !== upper(params.family)) return false
    if (params.code && upper(step.code) !== upper(params.code)) return false
    return true
  }) ?? null
}

async function findActiveAgtRunForDefinition(
  companyId: string,
  definition: EdielAgtTestCaseDefinition,
  requestedId?: string | null,
): Promise<EdielTestRunRow | null> {
  const runs = await listEdielTestRuns({ scope: "tenant", companyId })
  if (definition.suite === 'UTILTS') {
    // Admin actions select the newest bare approval version. Automatic
    // actor runs have a display label and must not supersede that selection.
    const manual = requestedId != null && runs.some(row =>
      row.id === requestedId && row.company_id === companyId && row.approval_version === definition.approvalVersion)
    const [run, previous] = runs.filter(row =>
      row.company_id === companyId && row.test_suite === definition.suite &&
      row.role_code === definition.roleCode && row.test_case_code === definition.testCaseCode &&
      row.environment === 'test' && 'environment_type' in row && row.environment_type === 'agt_test' &&
      row.rulebook_version === `rulebook-${definition.approvalVersion}` &&
      row.actor_role === definition.roleCode && row.message_family === definition.messageFamily &&
      row.business_code === definition.messageCode &&
      (!manual || (row.approval_version === definition.approvalVersion &&
        row.message_variant === definition.messageVariant &&
        row.configuration_snapshot_id?.trim() && row.configuration_hash?.trim())))
    // Check eligibility after ordering. Never revive a predecessor by
    // filtering out a mismatched package, closed or stale successor.
    if (!run || (requestedId != null && requestedId !== run.id) ||
        !isEdielAgtRunApprovalVersion(run.approval_version) ||
        !matchesSupplierAgtSetupPackage(definition, run.setup_package) ||
        run.is_stale !== false || run.completed_at || (run.status !== 'running' && run.status !== 'draft') ||
        run.message_variant !== definition.messageVariant ||
        !run.configuration_snapshot_id?.trim() || !run.configuration_hash?.trim()) return null
    const newest = instantMicros(run.created_at)
    const earlier = previous ? instantMicros(previous.created_at) : null
    if (newest === null || (previous && (earlier === null || earlier >= newest))) return null
    return run
  }
  return runs.find((run) =>
    isEdielAgtRunApprovalVersion(run.approval_version) &&
    (run.status === 'running' || run.status === 'draft') &&
    run.test_suite === definition.suite &&
    run.role_code === definition.roleCode &&
    run.test_case_code === definition.testCaseCode
  ) ?? null
}

export async function autoAttachImportedMessageToActiveAgtRun(params: {
  actorUserId?: string | null
  companyId: string
  edielMessage: EdielMessageRow
  explicitTestCaseCode?: string | null
}): Promise<{ testRunId: string; stepNo: number | null } | null> {
  if (params.edielMessage.company_id !== params.companyId) {
    throw new Error('imported_message_company_mismatch')
  }
  if (params.edielMessage.environment !== 'test' || params.edielMessage.test_flag !== 1) {
    throw new Error('production_message_cannot_be_agt_evidence')
  }
  if (params.edielMessage.direction !== 'inbound') return null

  const definition = inferEdielAgtCaseForInboundMessage({
    family: String(params.edielMessage.message_family ?? ''),
    code: String(params.edielMessage.message_code ?? ''),
    rawPayload: params.edielMessage.raw_payload,
    applicationReference: params.edielMessage.application_reference,
    explicitTestCaseCode: params.explicitTestCaseCode ?? null,
  })

  if (!definition) return null

  if (upper(params.edielMessage.message_family) === 'UTILTS' &&
      (definition.suite !== 'UTILTS' || upper(params.edielMessage.message_code) !== definition.messageCode)) return null
  const activeRun = await findActiveAgtRunForDefinition(params.companyId, definition)
  if (!activeRun) return null

  const step = findStep(definition, {
    actor: 'portal',
    family: String(params.edielMessage.message_family ?? ''),
    code: String(params.edielMessage.message_code ?? ''),
    direction: 'inbound',
  }) ?? findStep(definition, {
    actor: 'portal',
    family: String(params.edielMessage.message_family ?? ''),
    direction: 'inbound',
  })

  const attached = await attachEdielMessageToTestRun({
    companyId: params.companyId,
    testRunId: activeRun.id,
    edielMessageId: params.edielMessage.id,
    stepNo: step?.stepNo ?? null,
    expectedDirection: step?.direction ?? 'inbound',
    expectedFamily: step?.family ?? String(params.edielMessage.message_family ?? ''),
    expectedCode: step?.code ?? String(params.edielMessage.message_code ?? ''),
  })

  await createEdielMessageEvent({
    actorUserId: params.actorUserId ?? params.edielMessage.created_by ?? 'system',
    edielMessageId: params.edielMessage.id,
    eventType: 'linked',
    eventStatus: 'success',
    message: `Inbound-meddelande kopplat automatiskt till AGT ${definition.testCaseCode}.`,
    payload: {
      agt: true,
      testRunId: activeRun.id,
      testCaseCode: definition.testCaseCode,
      stepNo: attached.step_no,
    },
  })

  return { testRunId: activeRun.id, stepNo: attached.step_no }
}

function buildAgtProdatOutboundInput(params: {
  actorUserId: string
  definition: EdielAgtTestCaseDefinition
  actor: EdielAgtActorRuntime
  companyId?: string | null
}): CreateEdielMessageInput {
  const definition = params.definition
  const code = definition.messageCode as ProdatEngineCode
  const externalReference = agtDocumentReference(definition)
  const transactionReference = agtTransactionReference(definition)
  const startDate = datePlusDays102(30)
  // Actor → Portal AGT is a send-time command, not a long-lived draft.
  // Values that Edielportalen validates as testdata must come from the
  // versioned AGT template registry. Reports are diagnostics; the selected
  // approvalVersion template is the source of truth for outbound AGT.
  // Production rule: Z09G/E32 must carry metering method Z03, not Z04.
  const template = definition.prodatOutboundTemplate ?? {
    reasonForTransaction: code === 'Z09' ? 'E32' : 'Z22',
    meteringMethod: 'Z03',
  }
  const reasonForTransaction = template.reasonForTransaction
  const meteringMethod = template.meteringMethod

  const rendered = renderProdat26A({
    context: {
      code,
      bgmReference: externalReference,
      transactionReference,
      senderEdielId: params.actor.actorEdielId,
      receiverEdielId: params.actor.receiverEdielId,
      customerName: buildAgtSyntheticCustomerName(params.actor.actorEdielId),
      customerId: buildAgtSyntheticCustomerId(params.actor.actorEdielId),
      customerIdCodeListQualifier: 'SE2',
      meterPointId: buildAgtSyntheticMeteringPointId(params.actor.actorEdielId, definition),
      gridAreaId: 'TES',
      startDate,
      customerAddress: 'TESTGATAN 1',
      customerPostalCode: '11111',
      customerCity: 'STOCKHOLM',
      customerCountry: 'SE',
      siteAddress: 'TESTGATAN 1',
      sitePostalCode: '11111',
      siteCity: 'STOCKHOLM',
      siteCountry: 'SE',
      reasonForTransaction,
      meteringMethod,
      powerOfAttorneyReference: code === 'Z09' ? null : `AGT-${externalReference}`,
      balanceResponsibleId: params.actor.balanceResponsibleEdielId,
    },
    portalSnapshot: {
      reasonForTransaction,
      meteringMethod,
      customerName: buildAgtSyntheticCustomerName(params.actor.actorEdielId),
      customerId: buildAgtSyntheticCustomerId(params.actor.actorEdielId),
      customerIdCodeListQualifier: 'SE2',
      facilityId: buildAgtSyntheticMeteringPointId(params.actor.actorEdielId, definition),
      gridAreaId: 'TES',
      agreementStartDateTime: `${startDate}0000`,
      powerOfAttorneyReference: code === 'Z09' ? null : `AGT-${externalReference}`,
      balanceResponsibleId: params.actor.balanceResponsibleEdielId,
    },
  })

  const ack = deriveEdielAckDefaults({ family: 'PRODAT', code })

  const createdAt = new Date()
  const { messageTypeToken, selectedVersion } = selectRulebookVersion({ family: 'PRODAT', asOf: createdAt })
  const envelope = buildEdifactEnvelope({
    createdAt,
    acknowledgementRequest: ack.requiresContrl,
    senderEdielId: params.actor.actorEdielId,
    senderSubAddress: params.actor.senderSubAddress,
    receiverEdielId: params.actor.receiverEdielId,
    receiverSubAddress: params.actor.receiverSubAddress,
    applicationReference: params.actor.applicationReference ?? '23-DDQ-PRODAT',
    testFlag: 1,
    messageTypeToken,
    segments: rendered.segments,
  })


  return {
    actorUserId: params.actorUserId,
    companyId: params.companyId,
    direction: 'outbound',
    messageStandard: 'edifact',
    messageFamily: 'PRODAT',
    messageCode: code,
    messageVersion: selectedVersion,
    processType: canonicalProdatProfileForMessage(code)?.processGroup ?? null,
    environment: 'test',
    testFlag: 1,
    status: 'prepared',
    transportType: 'smtp',
    mailbox: params.actor.mailbox,
    senderEdielId: params.actor.actorEdielId,
    senderName: params.actor.actorName,
    senderSubAddress: params.actor.senderSubAddress,
    receiverEdielId: params.actor.receiverEdielId,
    receiverName: 'Edielportalen AGT',
    receiverSubAddress: params.actor.receiverSubAddress,
    senderEmail: params.actor.smtpFromEmail,
    receiverEmail: params.actor.receiverEmail,
    subject: `AGT ${definition.testCaseCode} PRODAT ${code} ${externalReference}`,
    fileName: `AGT_${definition.testCaseCode}_${code}_${externalReference}.edi`,
    mimeType: 'application/edifact',
    interchangeReference: envelope.interchangeReference,
    externalReference,
    correlationReference: transactionReference,
    transactionReference,
    applicationReference: params.actor.applicationReference ?? '23-DDQ-PRODAT',
    rawPayload: envelope.raw,
    parsedPayload: {
      agt: true,
      agtApprovalVersion: definition.approvalVersion,
      agtTestCaseCode: definition.testCaseCode,
      agtPortalTitle: definition.portalTitle,
      agtScenario: definition.scenario,
      generator: 'ediel.agtEngine.buildAgtProdatOutboundInput',
      actorEdielId: params.actor.actorEdielId,
      portalEdielId: params.actor.receiverEdielId,
      prodatEngine: rendered.diagnostics,
      agtOutboundTemplate: {
        approvalVersion: definition.approvalVersion,
        reasonForTransaction,
        meteringMethod,
        dateQualifier: template.dateQualifier ?? null,
      },
    },
    validationReport: {
      ok: true,
      agt: true,
      errors: [],
      warnings: rendered.issues.map((issue) => `${issue.title}: ${issue.description}`),
      expectedAgtTemplate: {
        reasonForTransaction,
        meteringMethod,
        requiredSegments: [
          `CCI++Z13'CAV+${reasonForTransaction}`,
          `CCI++Z04'CAV+${meteringMethod}`,
        ],
      },
      expectedPortalResponse: 'positive CONTRL + negative APERAK',
      instruction: definition.agtInstruction,
      payloadPreflight: envelope.payloadPreflight,
    },
    requiresContrl: ack.requiresContrl,
    requiresAperak: ack.requiresAperak,
    contrlStatus: ack.contrlStatus,
    aperakStatus: ack.aperakStatus,
    utiltsErrStatus: ack.utiltsErrStatus,
    syntaxCheckStatus: 'not_checked',
    functionalCheckStatus: 'not_checked',
    ackDueAt: computeOutboundAckDueAt({
      requiresContrl: ack.requiresContrl,
      requiresAperak: ack.requiresAperak,
      contrlStatus: ack.contrlStatus,
      aperakStatus: ack.aperakStatus,
      utiltsErrStatus: ack.utiltsErrStatus,
    }),
  }
}

async function assertStrictAgtOutboundRoute(params: {
  companyId: string
  actorEdielId?: string | null
  testCaseCode: string
}) {
  const runtime = await getEdielAgtSupplierRuntime(params.companyId)
  const actorEdielId = trimOrNull(params.actorEdielId) ?? trimOrNull(runtime.actor?.actor_ediel_id)
  const prodat = runtime.prodat
  const strictIssues: string[] = []

  for (const issue of runtime.issues) {
    const isBlockingActorIssue = issue.severity === 'error' && issue.code.startsWith('agt_actor')
    const isBlockingProdatIssue = issue.severity === 'error' && issue.code.startsWith('agt_prodat')
    if (isBlockingActorIssue || isBlockingProdatIssue) {
      strictIssues.push(issue.description)
    }
  }

  if (!prodat.route) {
    strictIssues.push('AGT PRODAT-route saknas. Skapa tenantens route "AGT 2026A PRODAT Edielportalen" innan L1/L7 skickas.')
  }

  if (!prodat.profile) {
    strictIssues.push('AGT PRODAT runtimeprofil saknas. L1/L7 får inte använda fallback-värden.')
  }

  if (prodat.route?.company_id !== params.companyId) {
    strictIssues.push('AGT PRODAT-route måste ägas av samma company_id som bolaget. Global fallback-route blockeras.')
  }

  if (prodat.profile?.company_id !== params.companyId) {
    strictIssues.push('AGT PRODAT-runtimeprofil måste ägas av samma company_id som bolaget. Global fallback-profil blockeras.')
  }

  if (prodat.profile && actorEdielId && upper(prodat.profile.sender_ediel_id) !== upper(actorEdielId)) {
    strictIssues.push(`AGT PRODAT sender_ediel_id (${prodat.profile.sender_ediel_id ?? '-'}) matchar inte tenantens aktörs-Ediel-id (${actorEdielId}).`)
  }

  const expectedPortalEdielId = upper(runtime.systemTestSettings?.testPortalEdielId)
  if (!expectedPortalEdielId) {
    strictIssues.push('AGT PRODAT saknar DB-konfigurerad testportal Ediel-ID.')
  } else if (upper(prodat.profile?.receiver_ediel_id) !== expectedPortalEdielId) {
    strictIssues.push(`AGT PRODAT receiver_ediel_id måste matcha DB-konfigurerad testportal ${expectedPortalEdielId}.`)
  }

  if (upper(prodat.profile?.application_reference) !== EDIEL_AGT_PRODAT_APPLICATION_REFERENCE) {
    strictIssues.push(`AGT PRODAT Application Reference måste vara ${EDIEL_AGT_PRODAT_APPLICATION_REFERENCE}.`)
  }

  const expectedReceiverSubaddress = upper(runtime.systemTestSettings?.defaultReceiverSubaddress)
  if (expectedReceiverSubaddress && upper(prodat.profile?.receiver_sub_address) !== expectedReceiverSubaddress) {
    strictIssues.push(`AGT PRODAT receiver_sub_address måste matcha DB-konfigurerad mottagarsubadress ${expectedReceiverSubaddress}.`)
  }

  if (!trimOrNull(prodat.profile?.mailbox) && !trimOrNull(runtime.actor?.mailbox)) {
    strictIssues.push('AGT PRODAT test-mailbox saknas på runtimeprofilen eller aktörskortet.')
  }

  const uniqueIssues = Array.from(new Set(strictIssues.filter(Boolean)))
  if (uniqueIssues.length > 0) {
    throw new Error(`L1/L7 AGT preflight stoppade skick: ${uniqueIssues.join(' | ')}`)
  }
  return {route: prodat.route!, profile: prodat.profile!}
}

export async function createEdielSupplierAgtOutboundCommand(params: {
  actorUserId: string
  testRunId?: string | null
  testCaseCode: string
  actorName?: string | null
  actorEdielId?: string | null
  companyId: string
  balanceResponsibleEdielId?: string | null
}): Promise<EdielMessageRow> {
  const definition = getEdielAgtTestCaseByCode({
    roleCode: 'supplier',
    testCaseCode: params.testCaseCode,
  })

  if (!definition) throw new Error(`Okänt AGT-testfall: ${params.testCaseCode}`)
  if (definition.suite !== 'PRODAT' || definition.scenario !== 'actor_sends_and_receives_ack') {
    throw new Error(`${definition.testCaseCode} ägs av Edielportalen. Vänta på inbound-meddelande och skapa AGT-svar från meddelanderaden.`)
  }

  const readiness = await getEdielAgtReadiness({
    actorName: params.actorName ?? null,
    actorEdielId: params.actorEdielId ?? null,
    companyId: params.companyId,
    balanceResponsibleEdielId: params.balanceResponsibleEdielId ?? null,
  })
  if (!readiness.isReadyForAgt) {
    throw new Error(readiness.issues.filter((issue) => issue.severity === 'error').map((issue) => issue.description).join(' | '))
  }

  if (!trimOrNull(readiness.actor.balanceResponsibleEdielId)) {
    throw new Error('Outbound AGT PRODAT kräver NAD+Z02. Fyll i balansansvarig/BRP Ediel-id i AGT-runtime innan du skickar L1/L7. Detta stoppar bara felaktig outbound-payload, inte L2-L5 inbound-testerna.')
  }

  const runtime = await assertStrictAgtOutboundRoute({
    companyId: params.companyId,
    actorEdielId: readiness.actor.actorEdielId,
    testCaseCode: definition.testCaseCode,
  })

  const run = params.testRunId
    ? await getActiveRunById(params.companyId, params.testRunId)
    : await findActiveAgtRunForDefinition(params.companyId, definition)
  if (params.testRunId && !run) throw new Error('agt_run_unavailable')
  const input = buildAgtProdatOutboundInput({
    actorUserId: params.actorUserId,
    definition,
    actor: readiness.actor,
    companyId: params.companyId,
  })
  input.communicationRouteId = runtime.route.id
  input.routeProfileId = runtime.profile.id
  input.mailbox = trimOrNull(runtime.profile.mailbox) ?? input.mailbox
  input.partyId = runtime.profile.party_id ?? null
  input.routeTransportSecurityMode = runtime.profile.transport_security_mode ?? runtime.profile.encryption_mode ?? 'unencrypted'
  input.transportSecurityMode = input.routeTransportSecurityMode
  const routeProfileId = String(run?.route_profile_id ?? '').trim()
  if (run) {
    const lockedRoleCode = String(run?.role_code ?? '').trim()
    if (!lockedRoleCode) throw new Error('agt_run_role_code_required')
    if (run.test_suite !== definition.suite || run.test_case_code !== definition.testCaseCode
      || lockedRoleCode !== definition.roleCode || !isEdielAgtRunApprovalVersion(run.approval_version)) {
      throw new Error('agt_run_scope_mismatch')
    }
    if (!routeProfileId) throw new Error('agt_run_route_profile_unavailable')
    const { data: routeProfile, error } = await supabaseService
      .from('ediel_route_profiles')
      .select('id,company_id,environment,message_family,is_enabled,default_test_flag,sender_ediel_id,receiver_ediel_id,sender_sub_address,receiver_sub_address,application_reference,communication_route_id,mailbox,encryption_mode,transport_security_mode,certificate_id,receiver_certificate_id,party_id')
      .eq('id', routeProfileId)
      .eq('company_id', run?.company_id ?? params.companyId ?? '')
      .maybeSingle()
    if (error) throw error
    if (!routeProfile || routeProfile.id !== runtime.profile.id || routeProfile.company_id !== params.companyId
      || routeProfile.communication_route_id !== runtime.route.id || routeProfile.environment !== 'test'
      || routeProfile.message_family !== 'PRODAT' || routeProfile.is_enabled !== true || routeProfile.default_test_flag !== 1
      || upper(routeProfile.sender_ediel_id) !== upper(input.senderEdielId)
      || upper(routeProfile.receiver_ediel_id) !== upper(input.receiverEdielId)
      || upper(routeProfile.application_reference) !== upper(input.applicationReference)
      || upper(routeProfile.sender_sub_address) !== upper(input.senderSubAddress)
      || upper(routeProfile.receiver_sub_address) !== upper(input.receiverSubAddress)) {
      throw new Error('agt_run_route_profile_unavailable')
    }
    if (routeProfile?.communication_route_id) {
      input.communicationRouteId = String(routeProfile.communication_route_id)
      input.mailbox = String(routeProfile.mailbox ?? input.mailbox ?? '')
      input.partyId = typeof routeProfile.party_id === 'string' ? routeProfile.party_id : null
      input.routeTransportSecurityMode = String(routeProfile.transport_security_mode ?? routeProfile.encryption_mode ?? 'unencrypted')
      input.transportSecurityMode = run?.encryption_mode === 'smime' ? 'required_encrypted' : 'unencrypted'
      input.validationReport = {
        ...(input.validationReport ?? {}),
        lockedSendContext: {
          source: 'ediel_test_runs',
          testRunId: run?.id ?? null,
          testSuite: run?.test_suite ?? null,
          testCaseCode: run?.test_case_code ?? definition.testCaseCode,
          roleCode: lockedRoleCode,
          encryptionMode: run?.encryption_mode ?? null,
          routeProfileId,
          communicationRouteId: String(routeProfile.communication_route_id),
          transportSecurityMode: input.transportSecurityMode,
          routeTransportSecurityMode: input.routeTransportSecurityMode,
          routeEncryptionMode: routeProfile.encryption_mode ?? null,
          certificateId: routeProfile.receiver_certificate_id ?? routeProfile.certificate_id ?? null,
        },
      }
    }
  }

  if (definition.testCaseCode === 'L7' && definition.approvalVersion === '2026A') {
    const raw = input.rawPayload ?? ''
    if (!raw.includes("CCI++Z13'CAV+E32'") || !raw.includes("CCI++Z04'CAV+Z03'")) {
      throw new Error('L7 2026A preflight stoppade skick: Z09G måste innehålla CCI++Z13/CAV+E32 och CCI++Z04/CAV+Z03. Skickar inte Z04 som mätmetod för Z09G.')
    }
  }

  const step = findStep(definition, {
    actor: 'actor',
    direction: 'outbound',
    family: 'PRODAT',
    code: definition.messageCode,
  })
  if (!step || !Number.isSafeInteger(step.stepNo) || step.stepNo < 1) {
    throw new Error('agt_outbound_step_unavailable')
  }
  const operationScope = `${params.companyId}:test:${definition.approvalVersion}:${definition.suite}:${definition.roleCode}:${definition.testCaseCode}:step:${step.stepNo}`
  if (run) {
    input.sourceOperationId = `ediel_agt:${operationScope}:run:${run.id}`
    const qualification = await resolveSourceQualifiedPositiveFixtureDraft({companyId: params.companyId, runId: run.id,
      stepNo: step.stepNo, actorUserId: params.actorUserId, rawPayload: input.rawPayload ?? '', diagnosticCodes: []})
    if (!qualification) throw new Error('ediel_positive_fixture_original_required')
    bindSourceQualifiedPositiveFixtureDraft(input, qualification)
  } else {
    const interchangeReference = input.interchangeReference ?? ''
    if (!/^[0-9A-F]{14}$/.test(interchangeReference)) throw new Error('agt_command_interchange_reference_required')
    input.sourceOperationId = `ediel_agt:${operationScope}:command:${interchangeReference}`
  }

  const message = await createCanonicalOutboundMessage({actorUserId: params.actorUserId,
    requestType: tgtCanonicalDraftRouteRequest(input), baseInput: input})

  if (run) {
    await attachEdielMessageToTestRun({
      companyId: params.companyId,
      testRunId: run.id,
      edielMessageId: message.id,
      stepNo: step.stepNo,
      expectedDirection: 'outbound',
      expectedFamily: 'PRODAT',
      expectedCode: definition.messageCode,
    })
  }

  await createEdielMessageEvent({
    actorUserId: params.actorUserId,
    edielMessageId: message.id,
    eventType: 'prepared',
    eventStatus: 'success',
    message: `AGT ${definition.testCaseCode} ${definition.messageCode} outbound-kommando renderades för direkt skick. Meddelandet sparas endast som audit/logg efter kommandot, inte som långlivad testdraft.`,
    payload: {
      agt: true,
      testCaseCode: definition.testCaseCode,
      testRunId: run?.id ?? null,
      actorEdielId: readiness.actor.actorEdielId,
      portalEdielId: readiness.actor.receiverEdielId,
    },
  })

  return message
}

async function getActiveRunById(
  companyId: string,
  testRunId: string | null | undefined,
): Promise<EdielTestRunRow | null> {
  if (!testRunId) return null
  const runs = await listEdielTestRuns({ scope: "tenant", companyId })
  return runs.find((run) => run.id === testRunId && (run.status === 'running' || run.status === 'draft')) ?? null
}

function agtGenericAperakErrors(sourceMessage: EdielMessageRow): EdielAperakApplicationError[] {
  return [
    {
      ercCode: '40',
      fieldCode: '105',
      text: `AGT ${sourceMessage.message_family} ${sourceMessage.message_code}: meddelandet innehåller uppgifter som inte finns i aktörens produktionsapplikation`,
      referenceQualifier: sourceMessage.metering_point_id ? 'Z07' : null,
      referenceNumber: sourceMessage.metering_point_id ?? null,
      lineItemReference: sourceMessage.transaction_reference ?? null,
    },
  ]
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function hasAgtSyntaxFailure(sourceMessage: EdielMessageRow): boolean {
  const report = sourceMessage.validation_report ?? {}
  const errors = asArray(report.errors)
  const syntaxErrors = asArray(report.syntaxErrors)

  return (
    sourceMessage.syntax_check_status === 'failed' ||
    report.syntaxAccepted === false ||
    report.syntaxCheckStatus === 'failed' ||
    report.syntaxRejected === true ||
    errors.length > 0 ||
    syntaxErrors.length > 0
  )
}

function planForInboundSource(sourceMessage: EdielMessageRow, definition: EdielAgtTestCaseDefinition | null): EdielAgtAckPlanItem[] {
  const family = upper(sourceMessage.message_family)

  if (family === 'CONTRL') return []

  if (family === 'APERAK' || family === 'UTILTS_ERR') {
    return [
      { ackFamily: 'CONTRL', outcome: 'positive', messageText: null, applicationErrors: null, stepNo: null },
    ]
  }

  if (family === 'PRODAT') {
    const contrlStep = definition ? findStep(definition, { actor: 'actor', direction: 'outbound', family: 'CONTRL' }) : null
    const aperakStep = definition ? findStep(definition, { actor: 'actor', direction: 'outbound', family: 'APERAK' }) : null

    if (hasAgtSyntaxFailure(sourceMessage)) {
      return [
        { ackFamily: 'CONTRL', outcome: 'negative', messageText: 'AGT: syntaxfel eller valideringsfel i inbound PRODAT', applicationErrors: null, stepNo: contrlStep?.stepNo ?? null },
      ]
    }

    return [
      { ackFamily: 'CONTRL', outcome: 'positive', messageText: null, applicationErrors: null, stepNo: contrlStep?.stepNo ?? null },
      { ackFamily: 'APERAK', outcome: 'negative', messageText: 'AGT: Uppgifter saknas i produktionsapplikationen', applicationErrors: agtGenericAperakErrors(sourceMessage), stepNo: aperakStep?.stepNo ?? null },
    ]
  }

  if (family === 'UTILTS') {
    const contrlStep = definition ? findStep(definition, { actor: 'actor', direction: 'outbound', family: 'CONTRL' }) : null
    const errStep = definition ? findStep(definition, { actor: 'actor', direction: 'outbound', family: 'UTILTS_ERR' }) : null

    if (hasAgtSyntaxFailure(sourceMessage)) {
      return [
        { ackFamily: 'CONTRL', outcome: 'negative', messageText: 'AGT: syntaxfel eller valideringsfel i inbound UTILTS', applicationErrors: null, stepNo: contrlStep?.stepNo ?? null },
      ]
    }

    return [
      { ackFamily: 'CONTRL', outcome: 'positive', messageText: null, applicationErrors: null, stepNo: contrlStep?.stepNo ?? null },
      { ackFamily: 'UTILTS_ERR', outcome: 'negative', messageText: 'E14', applicationErrors: null, stepNo: errStep?.stepNo ?? null },
    ]
  }

  return []
}

function buildAckDraftForAgtPlan(params: {
  sourceMessage: EdielMessageRow
  plan: EdielAgtAckPlanItem
  actorUserId: string
}): CreateEdielMessageInput {
  if (params.plan.ackFamily === 'CONTRL') {
    return buildContrlDraft({
      actorUserId: params.actorUserId,
      sourceMessage: params.sourceMessage,
      outcome: params.plan.outcome,
    })
  }

  if(params.plan.ackFamily==='UTILTS_ERR')throw new Error('ediel_agt_err_requires_source_preparation')

  return buildAperakDraft({
    actorUserId: params.actorUserId,
    sourceMessage: params.sourceMessage,
    outcome: params.plan.outcome,
    messageText: params.plan.messageText,
    applicationErrors: params.plan.applicationErrors,
  })
}

export async function createEdielSupplierAgtResponsesForInbound(params: {
  actorUserId: string
  companyId: string
  sourceMessageId: string
  testCaseCode?: string | null
  testRunId?: string | null
}): Promise<EdielMessageRow[]> {
  const sourceMessage = await getEdielMessageById(params.sourceMessageId, { companyId: params.companyId })
  if (!sourceMessage) throw new Error('Källmeddelande hittades inte')
  if (sourceMessage.company_id !== params.companyId) throw new Error('source_message_company_mismatch')
  if (sourceMessage.environment !== 'test' || sourceMessage.test_flag !== 1) throw new Error('production_message_cannot_be_agt_evidence')
  if (sourceMessage.direction !== 'inbound') {
    throw new Error('AGT-svar kan bara skapas från inbound-meddelanden från Edielportalen.')
  }

  const definition = inferEdielAgtCaseForInboundMessage({
    family: sourceMessage.message_family,
    code: String(sourceMessage.message_code ?? ''),
    rawPayload: sourceMessage.raw_payload,
    applicationReference: sourceMessage.application_reference,
    explicitTestCaseCode: params.testCaseCode ?? null,
  })

  if (
    definition?.direction === 'portal_to_actor' &&
    (
      upper(sourceMessage.message_family) !== upper(definition.messageFamily) ||
      upper(String(sourceMessage.message_code ?? '')) !== upper(definition.messageCode)
    )
  ) {
    throw new Error(
      `AGT ${definition.testCaseCode} ska bara skapa svar från portalens affärsmeddelande ${definition.messageFamily}/${definition.messageCode}. Kvittenser eller gamla testmeddelanden ska bara visas/länkas, inte generera nya svar.`
    )
  }

  const plan = planForInboundSource(sourceMessage, definition)
  if (plan.length === 0) {
    throw new Error('Det finns inget AGT-svar att skapa för detta meddelande. CONTRL ska inte kvitteras, och okänd familj saknar AGT-regel.')
  }

  let activeRun: EdielTestRunRow | null
  if (upper(sourceMessage.message_family) === 'UTILTS' || definition?.suite === 'UTILTS') {
    if (definition?.suite !== 'UTILTS') throw new Error('agt_run_scope_mismatch')
    activeRun = await findActiveAgtRunForDefinition(params.companyId, definition, params.testRunId)
    if (!activeRun) {
      throw new Error('agt_run_unavailable')
    }
  } else {
    activeRun = params.testRunId
      ? await getActiveRunById(params.companyId, params.testRunId)
      : definition
        ? await findActiveAgtRunForDefinition(params.companyId, definition)
        : null
    if (activeRun?.test_suite === 'UTILTS') throw new Error('agt_run_scope_mismatch')
  }

  // Check every persisted reply before linking any step or creating a draft.
  // The lookup is per original, but distinct transaction references can yield
  // several active replies of one family, including opposite outcomes.
  const existingAcks = await listBusinessAckMessagesForSource({ sourceMessageId: sourceMessage.id, companyId: params.companyId, environment: sourceMessage.environment, actorUserId: params.actorUserId })
  const reusable = new Map<EdielAgtAckPlanItem, EdielMessageRow>()
  for (const item of plan) {
    if (item.ackFamily === 'UTILTS_ERR') continue // Qualified separately by prepareSourceAckDraft.
    const candidates = existingAcks.filter(ack =>
      ack.message_family === item.ackFamily && ack.status !== 'cancelled' && ack.status !== 'failed')
    if (!candidates.length) continue
    const [reply] = candidates
    if (candidates.length !== 1 || !reply.id || reply.company_id !== params.companyId ||
        reply.environment !== 'test' || reply.test_flag !== 1 || reply.direction !== 'outbound' ||
        reply.related_message_id !== sourceMessage.id || reply.ack_outcome !== item.outcome ||
        !sourceMessage.sender_ediel_id || !sourceMessage.receiver_ediel_id ||
        reply.sender_ediel_id !== sourceMessage.receiver_ediel_id || reply.receiver_ediel_id !== sourceMessage.sender_ediel_id) {
      throw new Error('AGT-kvittensen kan inte entydigt knytas till originalet och det förväntade svaret.')
    }
    reusable.set(item, reply)
  }

  if (definition && activeRun) {
    const sourceStep = findStep(definition, {
      actor: 'portal',
      direction: 'inbound',
      family: sourceMessage.message_family,
      code: String(sourceMessage.message_code ?? ''),
    }) ?? findStep(definition, {
      actor: 'portal',
      direction: 'inbound',
      family: sourceMessage.message_family,
    })

    await attachEdielMessageToTestRun({
      companyId: params.companyId,
      testRunId: activeRun.id,
      edielMessageId: sourceMessage.id,
      stepNo: sourceStep?.stepNo ?? null,
      expectedDirection: 'inbound',
      expectedFamily: sourceStep?.family ?? String(sourceMessage.message_family ?? ''),
      expectedCode: sourceStep?.code ?? String(sourceMessage.message_code ?? ''),
    })
  }

  const created: EdielMessageRow[] = []

  for (const item of plan) {
    const alreadyExists = reusable.get(item)
    const prepared = item.ackFamily === 'UTILTS_ERR'
      ? await prepareSourceAckDraft({ actorUserId: params.actorUserId, sourceMessage, ackFamily: 'UTILTS_ERR',
          messageText: item.messageText ?? 'E14' })
      : null
    const existing = alreadyExists ?? (prepared?.kind === 'existing' ? prepared.message : null)
    const ackMessage = existing ?? await createCanonicalAckMessage({
      actorUserId: params.actorUserId,
      sourceMessage,
      ackFamily: item.ackFamily,
      outcome: item.ackFamily === 'UTILTS_ERR' ? undefined : item.outcome,
      draft: prepared?.kind === 'draft' ? prepared.draft
        : buildAckDraftForAgtPlan({ actorUserId: params.actorUserId, sourceMessage, plan: item }),
    })

    // A previous attempt can have saved the draft but lost its test-run link.
    // Reconcile both paths before recording completion of the response plan.
    if (activeRun && item.stepNo) {
      const link = await attachEdielMessageToTestRun({
        companyId: params.companyId,
        testRunId: activeRun.id,
        edielMessageId: ackMessage.id,
        stepNo: item.stepNo,
        expectedDirection: 'outbound',
        expectedFamily: item.ackFamily,
        expectedCode: item.ackFamily,
      })
      if (link.company_id !== params.companyId || link.test_run_id !== activeRun.id ||
          link.ediel_message_id !== ackMessage.id || link.step_no !== item.stepNo ||
          link.expected_direction !== 'outbound' || link.expected_family !== item.ackFamily) {
        throw new Error('AGT-steget är inte kopplat till det aktuella kvittensutkastet.')
      }
    }

    if (existing) {
      created.push(ackMessage)
      continue
    }

    await createEdielMessageEvent({
      actorUserId: params.actorUserId,
      edielMessageId: ackMessage.id,
      eventType:
        item.ackFamily === 'CONTRL'
          ? 'contrl_sent'
          : item.ackFamily === 'APERAK'
            ? 'aperak_sent'
            : 'utilts_err_sent',
      eventStatus: 'success',
      message: `AGT-preview skapad: ${item.ackFamily} ${item.ackFamily === 'UTILTS_ERR' ? 'negative' : item.outcome}. Kontrollera payload och skicka från kvittensraden.`,
      payload: {
        agt: true,
        sourceMessageId: sourceMessage.id,
        testCaseCode: definition?.testCaseCode ?? params.testCaseCode ?? null,
        testRunId: activeRun?.id ?? null,
        ackFamily: item.ackFamily,
        outcome: item.outcome,
        stepNo: item.stepNo,
      },
    })

    created.push(ackMessage)
  }

  await createEdielMessageEvent({
    actorUserId: params.actorUserId,
    edielMessageId: sourceMessage.id,
    eventType: 'manual_note',
    eventStatus: 'success',
    message: `AGT-svar skapades för ${definition?.testCaseCode ?? 'okänt AGT-test'}: ${created.map((row) => row.message_family).join(' + ')}.`,
    payload: {
      agt: true,
      testCaseCode: definition?.testCaseCode ?? params.testCaseCode ?? null,
      testRunId: activeRun?.id ?? null,
      createdMessageIds: created.map((row) => row.id),
    },
  })

  return created
}


// Backwards-compatible alias for older imports. Actor→Portal AGT no longer creates long-lived drafts; the server action sends this command immediately and stores the sent payload as audit/logg.
export const createEdielSupplierAgtOutboundDraft = createEdielSupplierAgtOutboundCommand
