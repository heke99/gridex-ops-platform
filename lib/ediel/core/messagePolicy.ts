import {bindReceivedZ04HAddressPolicy,type ReceivedZ04HAddressContext} from '@/lib/ediel/core/receivedZ04HAddressAvailability'
import {sourceProdatOwnRegisterReadingDeclarations,type ProdatOwnSourceReadingContext} from './prodatOwnSourceRegisterReadingDeclarations'
import {sourceProdatZ10OwnRegisterReadingDeclarations,type ProdatZ10OwnSourceReadingContext} from './prodatZ10OwnSourceRegisterReadingDeclarations'
import {assertDeathStatusContextMatches,type DeathStatusValidationContext} from '@/lib/ediel/prodat/prodatDeathStatusAuthority'
import { prodatSharingHold, requestedEdielCapability, type EdielCapabilityActivation } from '@/lib/ediel/core/futureCapabilityPolicy'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { stockholmBusinessDate, type EdielMessageTimeAnchors } from '@/lib/ediel/core/executionContext'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { parseCanonicalMessageRow, type CanonicalEdielMessage } from '@/lib/ediel/core/canonicalMessage'
import { resolveCanonicalEdielPolicy, type CanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import {sourceQualifiedProdatBilateralCapability,type SourceQualifiedProdatBilateralCapability} from './prodatBilateralSourceCapability'
import {sourceProdatRegisterReadingDeclarations,sourceProdatSupplyNoticeReadingDeclarations} from './prodatSourceRegisterReadingDeclarations'
import {sourceProdatZ06ReadingDeclarations} from './prodatZ06SourceReadingDeclarations'

// Shared protocol date selection; receipt/object matching must not reselect a guide.
function normalizeDate(value: unknown): string | null {
  const raw = String(value ?? '').trim()
  const candidate = /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : null
  const digits = raw.replace(/\D/g, '')
  const date = candidate ?? (digits.length >= 8 ? `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}` : null)
  if (!date) return null
  const year = Number(date.slice(0, 4)), month = Number(date.slice(5, 7)), day = Number(date.slice(8, 10))
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() + 1 === month && parsed.getUTCDate() === day ? date : null
}

export type EdielMessageTimeOptions = Readonly<{ admissionAt?: string | Date; replayAt?: string | Date;prodatSourceCapability?:SourceQualifiedProdatBilateralCapability|null }>

function instant(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === '') return null
  const date = value instanceof Date ? value : new Date(String(value))
  if (Number.isNaN(date.getTime())) throw new Error(`ediel_${label}_invalid`)
  return date.toISOString()
}

function documentAndMeasurementTimes(canonical: CanonicalEdielMessage) {
  const una = canonical.una
  const tokens = tokenizeEdifact(`${una?.raw ?? ''}${canonical.rawSegments.join(una?.segmentTerminator ?? "'")}${una?.segmentTerminator ?? "'"}`)
  const values = tokens.segments.filter(segment => segment.tag === 'DTM')
    .map(segment => segmentComposite(segment, 1, tokens.una))
  const offset = values.find(parts => parts[0] === '735')?.[1] ?? null
  const fixedCetDeclared = offset === '+0100' || values.some(parts => parts[0] === 'ZZZ' && parts[1] === '1' && parts[2] === '805')
  const timeBasis = fixedCetDeclared ? 'fixed_UTC_plus_1' as const : 'source_declared' as const
  const document = values.find(parts => parts[0] === '137')
  const documentDate = normalizeDate(document?.[1])
  const documentTimestamp = document?.[1] ? Object.freeze({ value: document[1], format: document[2] ?? null, originalOffset: offset, timeBasis }) : null
  // Carry original period values independently. Conversion/validation belongs
  // to the family time codec, never to guide admission.
  const measurementPeriods = Object.freeze(values.filter(parts => ['163', '164', '194', '206', '324'].includes(parts[0] ?? '') && parts[1])
    .map(parts => Object.freeze({ qualifier: parts[0]!, value: parts[1]!, format: parts[2] ?? null, originalOffset: offset, timeBasis })))
  return { documentDate, documentTimestamp, measurementPeriods }
}

export function canonicalBusinessDate(message: EdielMessageRow, canonical: CanonicalEdielMessage = parseCanonicalMessageRow(message)): string {
  return documentAndMeasurementTimes(canonical).documentDate
    ?? normalizeDate(message.message_created_at)
    ?? normalizeDate(message.message_received_at)
    ?? normalizeDate(message.created_at)
    ?? (() => { throw new Error('ediel_business_time_missing') })()
}

export function resolveEdielMessageTimeAnchors(
  message: EdielMessageRow,
  canonical: CanonicalEdielMessage = parseCanonicalMessageRow(message),
  options: EdielMessageTimeOptions = {},
): EdielMessageTimeAnchors {
  const wireTimes = documentAndMeasurementTimes(canonical)
  const localIngressAt = instant(message.message_received_at, 'admission_time')
  const actualSendAt = instant(message.message_sent_at, 'actual_send_time')
  const explicit = instant(options.admissionAt, 'admission_time')
  const admissionSource = explicit ? 'explicit' : message.direction === 'outbound' ? 'pre_send' : localIngressAt ? 'local_ingress' : 'message_persisted'
  const admissionAt = explicit ?? (message.direction === 'outbound'
    ? new Date().toISOString()
    : localIngressAt ?? instant(message.created_at, 'admission_time'))
  if (!admissionAt) throw new Error('ediel_admission_time_missing')
  return Object.freeze({
    ...wireTimes,
    localIngressAt,
    actualSendAt,
    admissionAt,
    admissionDate: stockholmBusinessDate(new Date(admissionAt)),
    admissionSource,
    businessEffectiveDate: canonicalBusinessDate(message, canonical),
    replayAt: instant(options.replayAt, 'replay_time'),
  })
}

export function canonicalAdmissionDate(message: EdielMessageRow, options: EdielMessageTimeOptions = {}): string {
  return resolveEdielMessageTimeAnchors(message, undefined, options).admissionDate
}

function readBooleanFact(message: EdielMessageRow, key: string): boolean | undefined {
  const parsed = message.parsed_payload ?? {}
  const report = message.validation_report ?? {}
  const candidates = [
    parsed[key],
    (parsed.prodatDependentFacts as Record<string, unknown> | undefined)?.[key],
    (report.prodatDependentFacts as Record<string, unknown> | undefined)?.[key],
  ]
  return candidates.find((value): value is boolean => typeof value === 'boolean')
}

function readObjectFact(message: EdielMessageRow, key: string): Record<string, boolean | null | undefined> | undefined {
  const parsed = message.parsed_payload ?? {}
  const direct = parsed[key]
  const nested = (parsed.prodatDependentFacts as Record<string, unknown> | undefined)?.[key]
  const value = direct ?? nested
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, boolean | null | undefined>
    : undefined
}

function readStringFact(message: EdielMessageRow, key: string): string | undefined {
  const parsed = message.parsed_payload ?? {}
  const report = message.validation_report ?? {}
  const candidates = [
    parsed[key],
    (parsed.prodatDependentFacts as Record<string, unknown> | undefined)?.[key],
    (report.prodatDependentFacts as Record<string, unknown> | undefined)?.[key],
  ]
  const value = candidates.find((candidate) => typeof candidate === 'string' && candidate.trim())
  return typeof value === 'string' ? value.trim() : undefined
}

export function resolveCanonicalMessagePolicy(message: EdielMessageRow, canonical: CanonicalEdielMessage = parseCanonicalMessageRow(message), options: EdielMessageTimeOptions & {deathStatusContext?:DeathStatusValidationContext;ownSourceReadingContext?:ProdatOwnSourceReadingContext|null;ownSourceReadingActorUserId?:string;ownZ10SourceReadingContext?:ProdatZ10OwnSourceReadingContext|null;ownZ10SourceReadingActorUserId?:string;receivedZ04HAddressContext?:ReceivedZ04HAddressContext|null;receivedZ04HAddressActorUserId?:string;
  /** Bolagets eget aktiveringsbevis för S-läget, läst ur bolagets post av sändningskontrollen (validator). */
  capabilityActivation?:EdielCapabilityActivation|null} = {}): CanonicalEdielPolicy | null {
  if (canonical.family !== 'PRODAT' && canonical.family !== 'UTILTS' && canonical.family !== 'UTILTS_ERR' && canonical.family !== 'APERAK' && canonical.family !== 'CONTRL') return null
  if (!canonical.messageCode) throw new Error(`canonical_policy_message_code_missing:${canonical.family}`)

  const deathStatusContext=options.deathStatusContext
  if(deathStatusContext)assertDeathStatusContextMatches(message,deathStatusContext)
  const family = canonical.family
  const messageCode = canonical.messageCode
  const timeAnchors = resolveEdielMessageTimeAnchors(message, canonical, options)
  const ownReadingsSource=family==='PRODAT'&&messageCode==='Z04'&&message.direction==='inbound'&&['L','LK','C','Z22','Z23','Z24'].includes(canonical.subtype??'')
  const ownZ10ReadingsSource=family==='PRODAT'&&messageCode==='Z10'&&message.direction==='inbound'&&['M','E58'].includes(canonical.subtype??'')
  const cellFacts=family==='PRODAT'?readObjectFact(message,'byCell'):undefined
  // Reading conditions use only the original per-object declarations. Keep
  // unrelated M conditions (210/242/254) and every other subtype unchanged.
  const byCell=ownZ10ReadingsSource&&cellFacts?Object.fromEntries(Object.entries(cellFacts)
    .filter(([key])=>!['Z10:214','Z10:218','Z10:259'].includes(key))):cellFacts
  const candidate = (selectedGuideRevision?: string): CanonicalEdielPolicy => {
    const input = {
    selectedGuideRevision,
    requestedCapability: requestedEdielCapability(message) ?? prodatSharingHold({
      family, messageCode, referenceDate: timeAnchors.admissionDate, rawSegments: canonical.rawSegments, una: canonical.una,
      receivedAssociation: message.direction === 'inbound' ? () => canonical.version : undefined,
    }),
    family,
    messageCode,
    subtypeOrReasonCode: canonical.subtype,
    direction: message.direction,
    referenceDate: timeAnchors.admissionDate,
    capabilityActivation: options.capabilityActivation ?? null,
    associationAssignedCode: family === 'CONTRL' ? null : canonical.version,
    applicationReference: canonical.applicationReference,
    bilateralCapabilityVerified: family==='PRODAT' ? Boolean(sourceQualifiedProdatBilateralCapability(message,options.prodatSourceCapability)) || deathStatusContext?.bilateralCapabilityVerified===true : readBooleanFact(message, 'bilateralCapabilityVerified'),
    businessContext:deathStatusContext?.businessContext,
    prodatDependentFacts: family === 'PRODAT' ? {
      market: 'electricity' as const,
      ...(deathStatusContext?{deathStatus:deathStatusContext.selection,businessContext:deathStatusContext.businessContext}:{}),
      customerKind: readStringFact(message, 'customerKind') as 'private' | 'business' | undefined,
      meterReadingsSentInUtilts: ownReadingsSource||ownZ10ReadingsSource?undefined:readBooleanFact(message, 'meterReadingsSentInUtilts'),
      multipleMeterRegisters: readBooleanFact(message, 'multipleMeterRegisters'),
      endUserAddressAvailable: readBooleanFact(message, 'endUserAddressAvailable'),
      invoiceeAddressDiffersFromEndUser: readBooleanFact(message, 'invoiceeAddressDiffersFromEndUser'),
      byCell,
    } : null,
    mode: 'parse' as const,
    }
    const selected=resolveCanonicalEdielPolicy(input)
    const supplyNotice=sourceProdatSupplyNoticeReadingDeclarations({message,policy:selected})
    const registerObjects=sourceProdatRegisterReadingDeclarations({message,qualification:options.prodatSourceCapability,policy:selected,admissionAt:options.admissionAt})
      ??supplyNotice?.registerObjects
      ??(ownReadingsSource?sourceProdatOwnRegisterReadingDeclarations({message,actorUserId:options.ownSourceReadingActorUserId,
        context:options.ownSourceReadingContext,policy:selected,admissionAt:options.admissionAt}):null)
      ??(ownZ10ReadingsSource&&options.ownZ10SourceReadingActorUserId?sourceProdatZ10OwnRegisterReadingDeclarations({message,
        actorUserId:options.ownZ10SourceReadingActorUserId,context:options.ownZ10SourceReadingContext,
        policy:selected,admissionAt:options.admissionAt}):null)
      // A received Z06F/G declares its own readings in its own 259. A supplied
      // root fact keeps precedence; absence stays unknown per object.
      ??(typeof input.prodatDependentFacts?.meterReadingsSentInUtilts==='boolean'?null
        :sourceProdatZ06ReadingDeclarations({message,policy:selected}))
    // Resolve final conditions from the same selected guide and exact object
    // declarations. Root hints cannot fill an object's unknown source fact.
    const own=registerObjects?{meterReadingsSentInUtilts:undefined,registerObjects}:supplyNotice
    const policy=own?resolveCanonicalEdielPolicy({...input,selectedGuideRevision:selected.guide.guideRevision,
      prodatDependentFacts:{...input.prodatDependentFacts,...own}}):selected
    const final=Object.freeze({...policy,timeAnchors})
    bindReceivedZ04HAddressPolicy(final,message,options.receivedZ04HAddressActorUserId,options.receivedZ04HAddressContext)
    return final
  }
  const current = candidate()
  if (family !== 'UTILTS' || message.direction !== 'inbound' || !current.previousGuideGraceActive) return current
  const passesGuide = (policy: CanonicalEdielPolicy) => {
    const result = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy, guideOnly: true })
    return result.validation.syntaxOk && !result.validation.issues.some(issue => issue.severity === 'error' && issue.kind === 'application')
  }
  // Complete syntax/guide passes only. Functional rejection must never cause
  // a switch to older semantics, and candidates must never blend diagnostics.
  if (passesGuide(current)) return current
  for (const guide of current.acceptedInboundGuides) {
    if (guide.guideRevision === current.guide.guideRevision) continue
    const previous = candidate(guide.guideRevision)
    if (passesGuide(previous)) return previous
  }
  return current
}
