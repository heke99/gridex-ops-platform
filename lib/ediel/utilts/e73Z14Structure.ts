import { canonicalProdatApplicationReferenceForProcessGroup } from '@/lib/ediel/rulebook/prodatApplicationReference'
import { isProdatCalendarMinute, prodatDate203 } from '@/lib/ediel/prodat/render/dates'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { isEvidenceRecord, isEvidenceUuid } from './durableSourceDiscovery'
import { parseSourceReceiptInstant } from './receivedSourceInventory'
import { segmentComposite, segmentElementCount, tokenizeEdifact, type EdifactTokenizedSegment } from '@/lib/ediel/core/edifactTokenizer'
import { prodatRegisterGroups } from '@/lib/ediel/prodat/prodatRegisterGroups'
import { prodatDateState } from '@/lib/ediel/prodat/prodatDateFields'
import { prodatCharacteristicField, prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import { prodatReferenceValue } from '@/lib/ediel/prodat/prodatReferenceFields'
import { canonicalProdatMeasurementResolution } from '@/lib/ediel/rulebook/canonicalEdielFacade'

/** Project one received object. This is not a permission or evidence of receipt.
 * The caller must bind the full raw hash, reporting basis and current grant. */
export function decodeE73Z14(raw: string, scope: {
  environment: 'test' | 'production'
  legalSender: string
  legalNetwork: string
  objectId: string
  area: string
  li: string
  permissionId: string
  mode: 'S17' | 'S18'
  product: string
  installation: 'E17' | 'E18'
  periodStart: string
  periodEnd: string
}): {
  measurementMethod: string
  reportingFrequency: string
  productCode: string
  resolution: '15' | '60'
  lineIndex: number
  purpose: string | null
  until: string | null
  customer: { id: string; qualifier: string; agency: string }
} {
  const denied = new Error('utilts_e73_agreement_required')
  try {
    const text = (value: string) => typeof value === 'string' && value.length > 0 &&
      value.trim() === value && !/[\x00-\x1f\x7f]/.test(value)
    if (!['test', 'production'].includes(scope.environment) || !['E17', 'E18'].includes(scope.installation) ||
      !['S17', 'S18'].includes(scope.mode) || ![scope.li, scope.permissionId, scope.product].every(text) ||
      !/^\d{5}$/.test(scope.legalSender) || !/^\d{5}$/.test(scope.legalNetwork) ||
      !/^[A-Z0-9]{3}$/.test(scope.area) || !/^\d{18}$/.test(scope.objectId) ||
      [...scope.objectId].reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 1 : 3), 0) % 10 !== 0) throw denied
    const { segments, una } = tokenizeEdifact(raw)
    type Token = EdifactTokenizedSegment
    const parts = (token: Token, n: number) => segmentComposite(token, n, una)
    const exact = (token: Token, n: number, ...expected: string[]) => {
      const actual = parts(token, n)
      return actual.length === expected.length && actual.every((v, i) => v === expected[i])
    }
    const one = (rows: Token[], tag: string, qualifier?: string) => {
      const found = rows.filter(t => t.tag === tag && (qualifier === undefined || parts(t, 1)[0] === qualifier))
      if (found.length !== 1) throw denied
      return found[0]
    }
    const unb = one(segments, 'UNB'), unh = one(segments, 'UNH'), bgm = one(segments, 'BGM')
    const unt = one(segments, 'UNT'), unz = one(segments, 'UNZ')
    const interchange = parts(unb, 5)[0], message = parts(unh, 1)[0]
    if (!raw.trimEnd().endsWith(una.segmentTerminator) ||
      segments[0] !== unb || segments[1] !== unh || segments[2] !== bgm ||
      segments.at(-2) !== unt || segments.at(-1) !== unz ||
      !exact(unb, 1, 'UNOC', '3') || !exact(unb, 7, canonicalProdatApplicationReferenceForProcessGroup('metering_access')) ||
      !exact(unb, 11, scope.environment === 'test' ? '1' : '') || segmentElementCount(unb, una) > 11 ||
      !text(interchange) || !exact(unb, 5, interchange) || !exact(unz, 1, '1') || !exact(unz, 2, interchange) ||
      !text(message) || !exact(unh, 1, message) || !exact(unt, 2, message) ||
      !exact(unt, 1, String(segments.length - 2)) || parts(unh, 2)[0] !== 'PRODAT' || parts(bgm, 1)[0] !== 'Z14') throw denied
    const firstLineIndex = segments.findIndex(t => t.tag === 'LIN')
    for (const [role, id] of [['FR', scope.legalNetwork], ['DO', scope.legalSender]]) {
      const party = one(segments, 'NAD', role)
      if (segments.indexOf(party) >= firstLineIndex || !exact(party, 1, role) || !exact(party, 2, id, '160', 'SVK')) throw denied
    }
    const { groups } = prodatRegisterGroups(segments, una, 'Z14')
    const matches = groups.filter(g => g.itemId === scope.objectId)
    const group = matches[0]
    if (matches.length !== 1 || !group.validRegisterChain || group.identityAgency !== '9' ||
      !exact(group.segments[0], 3, scope.objectId, '', '', '9')) throw denied

    // permission_partition_wire_v1 keeps the first occurrence of each
    // (point,agency). Each unkeyed LIN, including Z96, is a separate object.
    // The reporting RPC enumerates that array from zero, not segment indexes.
    const lineIndex = new Set(groups.slice(0, group.lineIndex).map(g =>
      JSON.stringify([g.itemId, g.identityAgency, g.itemId ? null : g.lineIndex]))).size
    const rows = group.segments
    for (const [key, value] of [['LI', scope.li], ['Z09', scope.permissionId], ['Z05', scope.area]]) {
      if (!exact(one(rows, 'RFF', key), 1, key, value)) throw denied
    }
    if (prodatReferenceValue('226', rows, una) !== scope.li ||
      prodatReferenceValue('325', rows, una) !== scope.permissionId ||
      prodatReferenceValue('260', rows, una) !== scope.area) throw denied
    const ud = one(rows, 'NAD', 'UD')
    const [id, qualifier, agency] = parts(ud, 2)
    if (!exact(ud, 1, 'UD') || !exact(ud, 2, id, qualifier, agency) ||
      !text(id) || !['SE1', 'SE2'].includes(qualifier) || agency !== '260') throw denied

    // An empty competing CCI or a second detached CAV must not disappear
    // through the scalar parser's first-value projection.
    if (rows.some((row, i) => row.tag === 'CAV' && rows[i - 1]?.tag !== 'CCI')) throw denied
    const read = (field: string) => {
      const descriptor = prodatCharacteristicField(field)
      if (!descriptor) throw denied
      const key = descriptor.segmentPath.slice('CCI++'.length, -'/CAV'.length)
      const cci = rows.filter(t => t.tag === 'CCI' && parts(t, 2)[0].trim().toUpperCase() === key)
      const values = prodatCharacteristicValues(field, rows, una)
      if (cci.length !== 1 || values.length !== 1 || !exact(cci[0], 2, key)) throw denied
      const cav = rows[rows.indexOf(cci[0]) + 1]
      if (cav?.tag !== 'CAV' || segmentElementCount(cav, una) !== 1 ||
        !exact(cav, 1, ...Array<string>(descriptor.cavComponent).fill(''), values[0])) throw denied
      return values[0]
    }
    const measurementMethod = read('217'), reportingFrequency = read('222'), productCode = read('506')
    const resolution = canonicalProdatMeasurementResolution(measurementMethod)
    const length = prodatDateState('508', rows, una)
    const from = prodatDateState('302', rows, una), until = prodatDateState('321', rows, una)
    const start = prodatDate203(scope.periodStart), end = prodatDate203(scope.periodEnd)
    if (!start || !end || start >= end || !from.value || from.value > start ||
      (until.value && until.value < end) || until.malformed || (scope.mode === 'S18' && !until.value) ||
      (until.value && until.value <= from.value) || read('223') !== scope.mode || read('322') !== 'A74' ||
      read('513') !== scope.installation || productCode !== scope.product ||
      !['D', 'W', 'M', 'Q', 'Y'].includes(reportingFrequency) || !resolution ||
      length.format !== '806' || length.value !== resolution) throw denied
    const purpose = rows.some(t => t.tag === 'CCI' && parts(t, 2)[0].trim().toUpperCase() === 'Z24')
      ? read('323') : null
    return { purpose, until: until.value ?? null, measurementMethod, reportingFrequency, productCode, resolution, lineIndex, customer: { id, qualifier, agency } }
  } catch {
    throw denied
  }
}

type Z14Scope = Parameters<typeof decodeE73Z14>[1] & {
  companyId:string; actorUserId:string; assignmentId:string; assignmentVersion:number
  scopeBasisVersion:number; permissionRowId:string; grantId:string; z13:string; z14:string
}

// Use the protected reporting RPC for provenance, independently of the
// current grant. No personal identifiers leave this comparison.
export async function readE73Z14Structure(message: {
  id:string; message_standard:string; raw_payload:string|null; message_received_at:string|null
  execution_context_snapshot:unknown
}, scope:Z14Scope) {
  const denied = new Error('utilts_e73_agreement_required')
  const { companyId, actorUserId, environment, z14, z13 } = scope
  if (message.id !== z14 || message.message_standard !== 'edifact' || !message.raw_payload ||
    !isEvidenceRecord(message.execution_context_snapshot)) throw denied
  const hash = createHash('sha256').update(message.raw_payload,'utf8').digest('hex')
  const birth = message.execution_context_snapshot.receivedProdatContext
  const received = parseSourceReceiptInstant(message.message_received_at)
  if (!isEvidenceRecord(birth) || birth.version !== 1 || birth.contextOrigin !== 'database_insert' ||
    birth.sourceMessageId !== z14 || birth.companyId !== companyId || birth.environment !== environment ||
    birth.messageCode !== 'Z14' || birth.payloadHash !== hash || received === null ||
    parseSourceReceiptInstant(birth.sourceReceivedAt) !== received) throw denied
  const captured = parseSourceReceiptInstant(birth.capturedAt)
  if (captured === null || captured < received) throw denied
  const facts = decodeE73Z14(message.raw_payload,scope)
  const { supabaseService } = await import('@/lib/supabase/service')
  const {data:b,error} = await supabaseService.rpc('gridex_ediel_received_z14_reporting_source_basis_v1',
    {p_actor_user_id:actorUserId,p_source_message_id:z14})
  if (error || !b || b.status !== 'qualified' || b.companyId !== companyId || b.environment !== environment ||
    b.actorUserId !== actorUserId || b.sourceMessageId !== z14 || b.sourcePayloadHash !== hash ||
    !isDeepStrictEqual(b.sourceReceivedContext,birth) || parseSourceReceiptInstant(b.sourceReceivedAt) !== received ||
    !Number.isSafeInteger(b.evaluationUtcMs) || b.evaluationUtcMs > Date.now() ||
    (BigInt(b.evaluationUtcMs)+BigInt(1))*BigInt(1000) <= captured ||
    !/^[a-f0-9]{64}$/.test(b.sourceContextHash) ||
    !Array.isArray(b.objects) || b.objects.length > 1000 || !Array.isArray(b.heldObjects) || b.heldObjects.length > 1000) throw denied
  const same = (v:unknown) => isEvidenceRecord(v) && isEvidenceRecord(v.scope) &&
    (v.scope.objectId === scope.objectId || v.scope.lineIndex === facts.lineIndex)
  const matches = b.objects.filter(same)
  const own = matches[0]
  if (matches.length !== 1 || b.heldObjects.some(same) || !isDeepStrictEqual(own.scope,{
    objectId:scope.objectId,identityAgency:'9',lineIndex:facts.lineIndex,lineItemReference:scope.li,
    customer:facts.customer,reason:scope.mode,
  })) throw denied
  const {term, purpose, classification} = own
  if (!['private','nonprivate'].includes(classification) ||
    (term?.kind !== 'indefinite' && (term?.kind !== 'bounded' || typeof term.endMinute !== 'string' ||
      !isProdatCalendarMinute(term.endMinute) || !facts.until || facts.until > term.endMinute)) ||
    (purpose?.kind === 'absent' ? classification === 'private' || facts.purpose !== null :
      purpose?.kind !== 'present' || !facts.purpose || !/^B7[1-6]$/.test(facts.purpose) || facts.purpose !== purpose.code)) throw denied
  const origin = own.original
  if (!origin || origin.messageId !== z13 || origin.permissionId !== scope.permissionRowId ||
    origin.assignmentId !== scope.assignmentId || origin.scopeBasisVersion !== scope.scopeBasisVersion ||
    ![origin.originIntentId,origin.acceptedAttemptId,origin.evidenceId].every(isEvidenceUuid) ||
    !/^[a-f0-9]{64}$/.test(origin.payloadHash) || !/^[a-f0-9]{64}$/.test(origin.evidenceSha256) ||
    typeof origin.evidenceVersion !== 'string' || !origin.evidenceVersion || origin.evidenceVersion.length > 200 ||
    origin.evidenceVersion.trim() !== origin.evidenceVersion || /[\x00-\x1f\x7f]/.test(origin.evidenceVersion)) throw denied
  // Same chronology as receivedZ14ReportingContext. SQL acceptance can be rounded to seconds.
  let previous = received
  for (const key of ['acceptedObservedAt','sealedAt','originCreatedAt','evidenceReviewedAt','evidenceArchivedAt']) {
    const instant = parseSourceReceiptInstant(origin[key])
    if (instant === null || instant > previous) throw denied
    previous = instant
  }
  const { measurementMethod, reportingFrequency, productCode, resolution } = facts
  return {
    resolution, fields:{measurementMethod,reportingFrequency,productCode},
    source:{kind:'z14' as const,sourceMessageId:z14,sourceHash:hash,originMessageId:z13,
      originHash:origin.payloadHash,assignmentId:scope.assignmentId,assignmentVersion:scope.assignmentVersion,
      permissionId:scope.permissionRowId,scopeBasisVersion:scope.scopeBasisVersion,grantId:scope.grantId,
      lineIndex:facts.lineIndex},
  }
}
