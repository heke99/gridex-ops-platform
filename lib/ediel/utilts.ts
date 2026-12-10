// lib/ediel/utilts.ts
import type {
  CreateEdielMessageInput,
  EdielEnvironment,
  EdielKnownMessageCode,
  EdielMessageFamily,
} from '@/lib/ediel/types'
import { buildDefaultApplicationReference } from '@/lib/ediel/config'
import { buildEdifactEnvelope } from '@/lib/ediel/messages'
import { computeOutboundAckDueAt, deriveEdielAckDefaults } from '@/lib/ediel/references'
import {
  inferEdielFamilyAndCodeFromRawPayload,
  inferEdielFileName,
} from '@/lib/ediel/classify'
import { buildCanonicalOutboundReferences } from '@/lib/ediel/core/referenceRegistry'
import { resolveCanonicalOutboundVersion } from '@/lib/ediel/core/versionRegistry'
import { prodatDate203 } from '@/lib/ediel/prodat/render/dates'
import { parseCanonicalEdifactAst } from '@/lib/ediel/core/canonicalEdifactAst'
import type { CanonicalUtiltsTransaction } from '@/lib/ediel/utilts/canonicalObservationScope'
import {utiltsDefaultAlphabetSegment} from '@/lib/ediel/utilts/errSourceCopy'
import { canonicalVerifiedUtiltsApplicationReference } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { e73GridAreaCode, e73InstallationDirection, e73RequestCodes } from '@/lib/ediel/utilts/e73RequestCodes'
import {
  segmentComposite,
  segmentUntrimmedRaw,
  tokenizeEdifact,
  type EdifactTokenizedSegment,
} from '@/lib/ediel/core/edifactTokenizer'

export type UtiltsMessageCode =
  | 'S01'
  | 'S02'
  | 'S03'
  | 'S04'
  | 'E31'
  | 'E66'
  | 'E73'

export type ParsedUtiltsMessage = {
  messageFamily: Extract<EdielMessageFamily, 'UTILTS'>
  messageCode: UtiltsMessageCode | EdielKnownMessageCode | null
  transactionReference: string | null
  externalReference: string | null
  applicationReference: string | null
  senderEdielId: string | null
  receiverEdielId: string | null
  rawSegments: string[]
  /** Transient release-aware default-alphabet projection for runtime consumers.
   * Original rawSegments and observed token provenance remain unchanged. */
  runtimeSegments?: string[]
  /** Raw-owned observations only; not expected structure or validation authority. */
  utiltsObservedTransactions?: CanonicalUtiltsTransaction[]
  parsedPayload: Record<string, unknown>
}

export type UtiltsInboundDraftInput = {
  actorUserId?: string | null
  code: UtiltsMessageCode
  communicationRouteId?: string | null
  customerId?: string | null
  siteId?: string | null
  meteringPointId?: string | null
  gridOwnerId?: string | null
  gridOwnerDataRequestId?: string | null
  mailbox?: string | null
  mailboxMessageId?: string | null
  senderEdielId?: string | null
  receiverEdielId?: string | null
  senderEmail?: string | null
  receiverEmail?: string | null
  externalReference?: string | null
  transactionReference?: string | null
  rawPayload: string
  quantity?: number | null
  periodStart?: string | null
  periodEnd?: string | null
  registrationTime?: string | null
  unit?: string | null
}

export type UtiltsOutboundDraftInput = {
  actorUserId?: string | null
  code: 'E66' | 'E73'
  communicationRouteId?: string | null
  customerId?: string | null
  siteId?: string | null
  meteringPointId?: string | null
  gridOwnerId?: string | null
  outboundRequestId?: string | null
  gridOwnerDataRequestId?: string | null
  partnerExportId?: string | null

  senderEdielId?: string | null
  senderName?: string | null
  receiverEdielId?: string | null
  receiverName?: string | null
  senderSubAddress?: string | null
  receiverSubAddress?: string | null
  mailbox?: string | null
  receiverEmail?: string | null
  subject?: string | null

  applicationReference?: string | null
  externalReference?: string | null
  correlationReference?: string | null
  transactionReference?: string | null
  interchangeReference?: string
  messageReference?: string
  createdAt?: Date
  routeDefaultMessageVersion?: string | null
  // Environment is resolved from the route/runtime, never hardcoded to test.
  environment?: EdielEnvironment | null

  payload?: Record<string, unknown>
}


function requireOutboundEdielId(value: string | null | undefined, label: 'sender' | 'receiver'): string {
  const normalized = typeof value === 'string' ? value.trim() : ''
  if (!normalized) {
    throw new Error(
      label === 'sender'
        ? 'Bolaget saknar Ediel-ID för vald miljö. Kontrollera ediel_actor_settings innan UTILTS skapas.'
        : 'Mottagare kunde inte lösas för vald Ediel-rutt. Välj nätägare/motpart innan UTILTS skapas.'
    )
  }
  if (/^0{5,}$/.test(normalized)) {
    throw new Error(
      label === 'sender'
        ? 'Ogiltigt dummy-värde för avsändarens Ediel-ID. Sender måste komma från route engine/ediel_actor_settings.'
        : 'Ogiltigt dummy-värde för mottagarens Ediel-ID. Receiver måste komma från route engine eller vald nätägare/motpart.'
    )
  }
  return normalized
}

function extractUnbEdielIds(
  unb: EdifactTokenizedSegment | null,
  una: ReturnType<typeof tokenizeEdifact>['una'],
): {
  senderEdielId: string | null
  receiverEdielId: string | null
} {
  if (!unb) {
    return { senderEdielId: null, receiverEdielId: null }
  }

  return {
    senderEdielId: segmentComposite({...unb,raw:segmentUntrimmedRaw(unb)},2,una)[0] || null,
    receiverEdielId: segmentComposite({...unb,raw:segmentUntrimmedRaw(unb)},3,una)[0] || null,
  }
}

function extractReference(
  segments: readonly EdifactTokenizedSegment[],
  qualifier: string,
  una: ReturnType<typeof tokenizeEdifact>['una'],
): string | null {
  const normalized = qualifier.toUpperCase()
  for (const segment of segments) {
    if (segment.tag !== 'RFF') continue
    const components = segmentComposite({...segment,raw:segmentUntrimmedRaw(segment)},1,una)
    if (String(components[0] ?? '').toUpperCase() !== normalized) continue
    const value = components[1]
    if (value) return value
  }
  return null
}

function extractDateFromDtm(
  segment: EdifactTokenizedSegment | null,
  una: ReturnType<typeof tokenizeEdifact>['una'],
): string | null {
  if (!segment || segment.tag !== 'DTM') return null
  const components = segmentComposite({...segment,raw:segmentUntrimmedRaw(segment)},1,una)
  const raw = String(components[1] ?? '').trim()
  if (!/^\d{8,12}$/.test(raw)) return null
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`
}

function extractQty(
  segment: EdifactTokenizedSegment | null,
  una: ReturnType<typeof tokenizeEdifact>['una'],
): number | null {
  if (!segment || segment.tag !== 'QTY') return null
  const components = segmentComposite({...segment,raw:segmentUntrimmedRaw(segment)},1,una)
  const raw = String(components[1] ?? '').trim()
  if (!raw) return null
  const normalized = una.decimalMark && una.decimalMark !== '.'
    ? raw.replace(una.decimalMark, '.')
    : raw
  const value = Number(normalized)
  return Number.isFinite(value) ? value : null
}

function getPayloadString(payload: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = payload[key]
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim()
    }
  }
  return ''
}

function getPayloadNumber(payload: Record<string, unknown>, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = payload[key]
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value
    }
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value.replace(',', '.'))
      if (Number.isFinite(parsed)) return parsed
    }
  }
  return null
}

function sanitize(value?: string | null): string {
  return (value ?? '').replace(/['+]/g, ' ').trim()
}

function formatDateTime203(value?: string | null): string | null {
  // U §3.6.1 uses the same fixed UTC+1 wall clock as PRODAT. Explicit
  // instants must be converted; offset-free market dates stay literal.
  return prodatDate203(value)
}

function formatPeriod719(start?: string | null, end?: string | null): string | null {
  const start203 = formatDateTime203(start)
  const end203 = formatDateTime203(end)
  if (!start203 || !end203) return null
  return `${start203}${end203}`
}

function inferUtiltsResolution(payload: Record<string, unknown>): '15' | '60' | '1440' {
  const resolution = getPayloadString(payload, 'resolution')
  const frequency = getPayloadString(payload, 'readingFrequency')

  if (resolution === '15' || resolution === 'PT15M') return '15'
  if (resolution === '60' || resolution === 'PT60M' || frequency === 'hourly') return '60'
  if (resolution === '1440' || frequency === 'daily' || frequency === 'monthly') return '1440'

  return '15'
}

function inferUtiltsReadingType(payload: Record<string, unknown>): string {
  const readingType = getPayloadString(payload, 'readingType')
  if (readingType) return sanitize(readingType)

  const siteType = getPayloadString(payload, 'siteType')
  if (/production/i.test(siteType)) return 'PRODUCTION'
  return 'CONSUMPTION'
}

export function parseInboundUtilts(rawPayload: string): ParsedUtiltsMessage {
  const tokenized = tokenizeEdifact(rawPayload)
  const rawSegments = tokenized.segments.map((segment) => segment.raw)
  const runtimeSegments = tokenized.segments.map(segment=>utiltsDefaultAlphabetSegment(segment,tokenized.una))
  const inferred = inferEdielFamilyAndCodeFromRawPayload(rawPayload)
  const byTag = (tag: string) => tokenized.segments.find((segment) => segment.tag === tag) ?? null
  const unbSegment = byTag('UNB')
  const unhSegment = byTag('UNH')
  const bgmSegment = byTag('BGM')
  const loc172Segment = tokenized.segments.find(
    (segment) => segment.tag === 'LOC' && segmentComposite(segment,1, tokenized.una)[0] === '172',
  ) ?? null
  const loc239Segment = tokenized.segments.find(
    (segment) => segment.tag === 'LOC' && segmentComposite(segment,1, tokenized.una)[0] === '239',
  ) ?? null
  const dtmSegment = (qualifier: string) => tokenized.segments.find(
    (segment) => segment.tag === 'DTM' && segmentComposite(segment,1, tokenized.una)[0] === qualifier,
  ) ?? null
  const qtySegment = byTag('QTY')
  const cciSegment = byTag('CCI')
  const ids = extractUnbEdielIds(unbSegment, tokenized.una)

  const bgmCode = (segmentComposite(bgmSegment,1, tokenized.una)[0] || inferred.messageCode || null) as
    | UtiltsMessageCode
    | EdielKnownMessageCode
    | null

  const meterPointId = segmentComposite(loc172Segment,2,tokenized.una)[0] || null
  const gridAreaId = segmentComposite(loc239Segment,2,tokenized.una)[0] || null
  const quantity = extractQty(qtySegment, tokenized.una)
  const unb = unbSegment?.raw ?? null
  const unh = unhSegment?.raw ?? null
  const bgm = bgmSegment?.raw ?? null
  const dtm137Segment = dtmSegment('137')
  const dtm324Segment = dtmSegment('324')
  const dtm597Segment = dtmSegment('597')
  const dtm324 = dtm324Segment?.raw ?? null
  const cci = cciSegment?.raw ?? null
  const utiltsObservedTransactions = parseCanonicalEdifactAst(rawPayload).messages
    .flatMap(message => message.family === 'UTILTS' ? message.utiltsTransactions ?? [] : [])

  return {
    messageFamily: 'UTILTS',
    messageCode: bgmCode,
    transactionReference:
      extractReference(tokenized.segments, 'TN', tokenized.una) ||
      extractReference(tokenized.segments, 'CR', tokenized.una) ||
      extractReference(tokenized.segments, 'E66', tokenized.una),
    externalReference:
      segmentComposite(bgmSegment,2,tokenized.una)[0] ||
      extractReference(tokenized.segments, 'ON', tokenized.una) ||
      extractReference(tokenized.segments, 'AAS', tokenized.una) ||
      extractReference(tokenized.segments, 'ACE', tokenized.una),
    applicationReference: segmentComposite(unbSegment,7,tokenized.una)[0] || null,
    senderEdielId: ids.senderEdielId,
    receiverEdielId: ids.receiverEdielId,
    rawSegments,
    runtimeSegments,
    utiltsObservedTransactions,
    parsedPayload: {
      utiltsObservedTransactions,
      unb,
      unh,
      bgm,
      meterPointId,
      meteringPointId: meterPointId,
      gridAreaId,
      periodStart: extractDateFromDtm(dtm137Segment, tokenized.una),
      deliveryPeriod: dtm324 ?? null,
      registrationTime: extractDateFromDtm(dtm597Segment, tokenized.una),
      quantity,
      readingType: cci ?? null,
      segmentCount: rawSegments.length,
      inferredFamily: inferred.messageFamily,
      inferredCode: inferred.messageCode,
      hasUtiltsErrPattern: inferred.messageFamily === 'UTILTS_ERR',
    },
  }
}

export function buildInboundUtiltsMessageInput(
  input: UtiltsInboundDraftInput
): CreateEdielMessageInput {
  const ack = deriveEdielAckDefaults({
    family: 'UTILTS',
    code: input.code,
  })

  const parsed = parseInboundUtilts(input.rawPayload)

  const parsedPayload = {
    ...parsed.parsedPayload,
    quantity: parsed.parsedPayload.quantity ?? input.quantity ?? null,
    periodStart: parsed.parsedPayload.periodStart ?? input.periodStart ?? null,
    periodEnd: parsed.parsedPayload.deliveryPeriod ?? input.periodEnd ?? null,
    registrationTime:
      parsed.parsedPayload.registrationTime ?? input.registrationTime ?? null,
    unit: input.unit ?? 'KWH',
  }

  return {
    actorUserId: input.actorUserId ?? 'system',
    direction: 'inbound',
    messageStandard: 'edifact',
    messageFamily: 'UTILTS',
    messageCode: parsed.messageCode ?? input.code,
    status: 'received',
    transportType: 'imap',
    mailbox: input.mailbox ?? null,
    mailboxMessageId: input.mailboxMessageId ?? null,
    senderEdielId: parsed.senderEdielId ?? input.senderEdielId ?? null,
    receiverEdielId: parsed.receiverEdielId ?? input.receiverEdielId ?? null,
    senderEmail: input.senderEmail ?? null,
    receiverEmail: input.receiverEmail ?? null,
    fileName: inferEdielFileName({
      family: 'UTILTS',
      code: parsed.messageCode ?? input.code,
      direction: 'inbound',
      extension: 'edi',
    }),
    mimeType: 'application/edifact',
    externalReference: parsed.externalReference,
    transactionReference: parsed.transactionReference,
    applicationReference: parsed.applicationReference,
    communicationRouteId: input.communicationRouteId ?? null,
    customerId: input.customerId ?? null,
    siteId: input.siteId ?? null,
    meteringPointId: input.meteringPointId ?? null,
    gridOwnerId: input.gridOwnerId ?? null,
    gridOwnerDataRequestId: input.gridOwnerDataRequestId ?? null,
    rawPayload: input.rawPayload,
    parsedPayload,
    requiresContrl: ack.requiresContrl,
    requiresAperak: ack.requiresAperak,
    contrlStatus: ack.contrlStatus,
    aperakStatus: ack.aperakStatus,
    utiltsErrStatus: ack.utiltsErrStatus,
    messageReceivedAt: new Date().toISOString(),
    syntaxCheckStatus: 'pending',
    functionalCheckStatus: 'pending',
  }
}

function renderUtiltsSegments(input: {
  code: 'E66' | 'E73'
  applicationReference: string
  bgmReference: string
  transactionReference: string
  payload: Record<string, unknown>
}): string[] {
  const payload = input.payload
  // This is a canonical wire candidate. The real outbound admission/witness
  // independently qualifies current legal sender/receiver and business scope.
  // Payload flags never assert an E88 bilateral exception.
  const periodicDgi = input.code === 'E66' && /^23-DGI-E66-(S|T)$/.test(input.applicationReference)
  const meterPointId = sanitize(getPayloadString(payload, 'meterPointId', 'meteringPointId'))
  const gridAreaId = sanitize(getPayloadString(payload, 'gridAreaId', 'gridOwnerEdielId'))
  const periodStart = getPayloadString(payload, 'periodStart', 'requestedPeriodStart')
  const periodEnd = getPayloadString(payload, 'periodEnd', 'requestedPeriodEnd')
  const registrationTime =
    getPayloadString(payload, 'registrationTime') || new Date().toISOString()
  const quantity = getPayloadNumber(payload, 'quantity', 'valueKwh', 'requestedQuantity')
  // U §3.7.3 pp62–65 defines request fields, without observation QTY.
  // An invented SEQ would hide the unsupported national request semantics.
  if (input.code === 'E73' && quantity !== null) throw new Error('utilts_request_quantity_not_source_supported')
  const legalSender = getPayloadString(payload, 'legalSenderEdielId')
  const legalReceiver = getPayloadString(payload, 'legalReceiverEdielId')
  // UNB identifies transport endpoints. A separate source-owned legal party
  // is mandatory in SG2 and must never be inferred from that endpoint.
  if (!/^\d{5}$/.test(legalSender) || !/^\d{5}$/.test(legalReceiver)) throw new Error('utilts_legal_parties_source_required')
  // Swedish U5 p80 requires LIN/506 in E66 and E73. This producer's
  // existing QTY136 energy branch supports active energy only; the national
  // list of other products does not create power/gas/amount producer support.
  const productId = '8716867000030'
  if (payload.productId != null && (typeof payload.productId !== 'string' || payload.productId.trim() !== productId)) {
    throw new Error('utilts_outbound_active_energy_product_required')
  }
  // U5 p85: these are the listed active-energy units. In particular WH/WHR
  // must not be invented, and power/reactive units cannot relabel QTY136.
  const unit = payload.unit == null ? 'KWH' : typeof payload.unit === 'string' ? payload.unit.trim() : ''
  if (!['KWH', 'MWH', 'GWH'].includes(unit)) throw new Error('utilts_outbound_active_energy_unit_required')
  const transactionReason = sanitize(
    getPayloadString(payload, 'transactionReason') ||
      (input.code === 'E73'
        ? 'Request missing validated meter data'
        : 'Validated metering values')
  )
  const siteType = sanitize(getPayloadString(payload, 'siteType') || 'Consumption')
  const resolutionMinutes = inferUtiltsResolution(payload)
  const readingType = inferUtiltsReadingType(payload)
  const segments: string[] = []
  // E73: field 503 (SG6/RFF/C506/1153) names the requested message type: the
  // explicit payload value, else the message code of the field-311 reference
  // (23-<role>-<code>-<S|T>). Either way the canonical matrix must accept the
  // reference for exactly that type, so a generic E73 reference or an E66
  // route reused for S02 is refused. 223, 502, 509 and 513 mirror the expected
  // reply (F-E73-BYGG), and 260a is the three-character grid area (G2-E73-260A).
  const e73 = input.code === 'E73' ? (() => {
    const requested = (getPayloadString(payload, 'requestedMessageCode')
      || input.applicationReference.split('-')[2]
      || '').trim().toUpperCase()
    canonicalVerifiedUtiltsApplicationReference({
      messageCode: 'E73',
      requestedMessageCode: requested,
      applicationReference: input.applicationReference,
    })
    return {
      requested,
      codes: e73RequestCodes(requested, input.applicationReference.split('-')[1] ?? ''),
      gridArea: e73GridAreaCode(gridAreaId),
      direction: e73InstallationDirection(siteType),
    }
  })() : null

  segments.push(`BGM+${input.code}::260+${sanitize(input.bgmReference)}+9+AB`)
  segments.push(`DTM+137:${formatDateTime203(new Date().toISOString())}:203`)
  segments.push(`DTM+735:?+0100:406`)
  segments.push(`MKS+23+${e73 ? e73.codes.phase : 'E02'}::260`)
  if (!e73) segments.push(`RFF+TN:${sanitize(input.transactionReference)}`)
  segments.push(`NAD+MS+${legalSender}:SVK:260`)
  segments.push(`NAD+MR+${legalReceiver}:SVK:260`)
  if (periodicDgi) segments.push(`NAD+DGI`)
  if (e73) segments.push(`NAD+${e73.codes.subordinateRole}`)

  if (meterPointId) {
    segments.push(`IDE+24+${sanitize(input.transactionReference)}`)
    segments.push(`LOC+172+${meterPointId}::9`)
  }

  if (e73) {
    segments.push(`LOC+239+${e73.gridArea}:SVK:260`)
  } else if (gridAreaId) {
    segments.push(`LOC+239+${gridAreaId}:SVK:260`)
  }

  segments.push(`LIN+++${productId}:::9`)

  const deliveryPeriod = formatPeriod719(periodStart, periodEnd)
  if (deliveryPeriod) {
    segments.push(`DTM+324:${deliveryPeriod}:719`)
  }

  const registration203 = formatDateTime203(registrationTime)
  if (registration203 && !e73) {
    segments.push(`DTM+597:${registration203}:203`)
  }

  if (input.code === 'E66') {
    // Daily resolution uses its own agreement-bound qualifier. The qualified
    // data request source only supplies 15- or 60-minute measurement methods.
    if (resolutionMinutes === '1440') throw new Error('utilts_outbound_e66_daily_resolution_requires_agreement')
    segments.push(`DTM+354:${resolutionMinutes}:806`)
    segments.push(`STS+7++${periodicDgi ? 'E23' : 'E88'}::260`)
    segments.push(`MEA+AAZ++${unit}`)
    // D02B SG5 FTX precedes SG6/SG7 and all SG8 observations.
    if (siteType) segments.push(`FTX+ZZZ+++${siteType}`)
    segments.push(`CCI+++${readingType}`)
    segments.push(`CAV+E17::260`)

    if (quantity !== null) {
      segments.push(`SEQ++1`)
      segments.push(`QTY+136:${String(quantity)}`)
    }
  }

  if (e73) {
    segments.push(`STS+7++${e73.codes.reasonComposite}`)
    segments.push(`FTX+AAO+++${transactionReason}`)
    if (siteType) segments.push(`FTX+ZZZ+++${siteType}`)
    segments.push(`RFF+${e73.requested}`)
    segments.push(`CCI+++E12::260`)
    segments.push(`CAV+${e73.direction}::260`)
  }

  return segments
}

export async function buildUtiltsOutboundDraft(
  input: UtiltsOutboundDraftInput
): Promise<CreateEdielMessageInput> {
  const refs = buildCanonicalOutboundReferences({
    family: 'UTILTS',
    code: input.code,
    relatedMessageId: input.gridOwnerDataRequestId ?? input.outboundRequestId ?? null,
    preferredExternalReference: input.externalReference ?? null,
    preferredTransactionReference: input.transactionReference ?? null,
    correlationReference: input.correlationReference ?? null,
  })

  const externalReference = refs.externalReference ?? `UTILTS-${input.code}`
  const transactionReference = refs.transactionReference ?? `UTILTS-${input.code}`

  // Environment/test flag come from the resolved route/runtime, not hardcoded.
  const environment: EdielEnvironment = input.environment === 'production' ? 'production' : 'test'
  const testFlag: 0 | 1 = environment === 'production' ? 0 : 1

  const messageVersion =
    (await resolveCanonicalOutboundVersion({
      family: 'UTILTS',
      code: input.code,
      fallback: 'E5SE5A',
      standard: 'edifact',
      routeDefaultMessageVersion: input.routeDefaultMessageVersion ?? null,
      environment,
    })) ?? 'E5SE5A'

  const senderEdielId = requireOutboundEdielId(input.senderEdielId, 'sender')
  const receiverEdielId = requireOutboundEdielId(input.receiverEdielId, 'receiver')
  // IMP-04 och A-UTILTS-SUBADRESS: subadress i UNB 0008/0014 används inte för
  // UTILTS med tillhörande APERAK (T 24.A r7 s. 24). En registrerad subadress
  // skrivs alltså inte, och ingen hittas på.
  const senderSubAddress = null
  const receiverSubAddress = null

  const applicationReference =
    input.applicationReference ??
    buildDefaultApplicationReference({
      actorSubAddress: senderSubAddress,
      process: 'UTILTS',
    })

  const parsedPayload = {
    ...(input.payload ?? {}),
    draftType: 'utilts_outbound',
    utiltsCode: input.code,
    resolution: inferUtiltsResolution(input.payload ?? {}),
    readingType: inferUtiltsReadingType(input.payload ?? {}),
  }

  const ack = deriveEdielAckDefaults({
    family: 'UTILTS',
    code: input.code,
  })

  const envelope = buildEdifactEnvelope({
    acknowledgementRequest: ack.requiresContrl,
    interchangeReference: input.interchangeReference,
    messageReference: input.messageReference,
    createdAt: input.createdAt,
    senderEdielId,
    senderSubAddress,
    receiverEdielId,
    receiverSubAddress,
    applicationReference,
    testFlag,
    messageTypeToken: `UTILTS:D:02B:UN:${messageVersion}`,
    segments: renderUtiltsSegments({
      code: input.code,
      applicationReference,
      bgmReference: externalReference,
      transactionReference,
      payload: parsedPayload,
    }),
  })


  return {
    actorUserId: input.actorUserId ?? 'system',
    direction: 'outbound',
    messageStandard: 'edifact',
    messageFamily: 'UTILTS',
    messageCode: input.code,
    messageVersion,
    processType: input.code === 'E73' ? 'meter_values_request' : 'meter_values_export',
    environment,
    testFlag,
    status: 'draft',
    transportType: 'smtp',
    mailbox: input.mailbox ?? null,
    senderEdielId,
    senderName: input.senderName ?? null,
    receiverEdielId,
    receiverName: input.receiverName ?? null,
    senderSubAddress,
    receiverSubAddress,
    receiverEmail: input.receiverEmail ?? null,
    subject: input.subject ?? `UTILTS ${input.code} ${externalReference}`.trim(),
    fileName: inferEdielFileName({
      family: 'UTILTS',
      code: input.code,
      direction: 'outbound',
      extension: 'edi',
    }),
    mimeType: 'application/edifact',
    interchangeReference: envelope.interchangeReference,
    applicationReference,
    externalReference,
    correlationReference: refs.correlationReference ?? input.correlationReference ?? null,
    transactionReference,
    communicationRouteId: input.communicationRouteId ?? null,
    outboundRequestId: input.outboundRequestId ?? null,
    gridOwnerDataRequestId: input.gridOwnerDataRequestId ?? null,
    partnerExportId: input.partnerExportId ?? null,
    customerId: input.customerId ?? null,
    siteId: input.siteId ?? null,
    meteringPointId: input.meteringPointId ?? null,
    gridOwnerId: input.gridOwnerId ?? null,
    rawPayload: envelope.raw,
    parsedPayload: {
      ...parsedPayload,
      payloadPreflight: envelope.payloadPreflight,
    },
    validationReport: {
      generatedBy: 'buildUtiltsOutboundDraft',
      engineVersion: '2026-05-message-builder-certification-v2',
      payloadPreflight: envelope.payloadPreflight,
    },
    requiresContrl: ack.requiresContrl,
    requiresAperak: ack.requiresAperak,
    contrlStatus: ack.contrlStatus,
    aperakStatus: ack.aperakStatus,
    utiltsErrStatus: ack.utiltsErrStatus,
    ackDueAt: computeOutboundAckDueAt({
        requiresContrl: ack.requiresContrl,
        requiresAperak: ack.requiresAperak,
        contrlStatus: ack.contrlStatus,
        aperakStatus: ack.aperakStatus,
        utiltsErrStatus: ack.utiltsErrStatus,
      }),
    syntaxCheckStatus: 'not_checked',
    functionalCheckStatus: 'not_checked',
  }
}
