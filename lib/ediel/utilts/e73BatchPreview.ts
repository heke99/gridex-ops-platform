// r4456: NY.28
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { escapeEdifactData } from '@/lib/ediel/core/una'
import { prodatNowDate203, prodatDate203 } from '@/lib/ediel/prodat/render/dates'
import { validateUnsmGrammar } from '@/lib/ediel/core/unsmGrammar'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { deriveEdielAckDefaults } from '@/lib/ediel/core/ackPolicy'
import { resolveVerifiedUtiltsApplicationReference } from '@/lib/ediel/rulebook/utiltsApplicationReference'
import { validUtiltsEdielIdentity } from './headerIdentityGuide'
import { assertEdifactUnocText } from '@/lib/ediel/core/edifactEncoding'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import { segmentUntrimmedRaw } from '@/lib/ediel/core/edifactTokenizer'
import { UTILTS_SG5_MAX_REPETITIONS } from '@/lib/ediel/core/inboundServiceChecks'
import { e73RequestCodes } from './e73RequestCodes'
import { reviewE73Locations, type E73LocationScope, type E73LocationSource } from './e73LocationReview'

type Resolution = 'PT15M' | 'PT1H' | 'P1M'

// Independent evidence from the selected point, route and original draft.
// Do not fill missing source fields by reading the wire being compared.
export type E73Candidate = Readonly<{
  scope: E73LocationScope
  resolution: Resolution
  source: E73LocationSource & Readonly<{
    resolution: Resolution
    sender: string
    receiver: string
    applicationReference: string
    interchangeReference: string
    messageReference: string
    documentReference: string
    productId: string
    transactionReason?: string
    siteType?: string
  }>
  raw: string
}>

function inspect({scope,source,resolution,raw}: E73Candidate) {
  assertEdifactUnocText(raw)
  if (!['PT15M','PT1H','P1M'].includes(resolution) || source.resolution !== resolution ||
      !reviewE73Locations(scope,source,raw).matches || !validateEdifactEnvelope(raw).ok ||
      !validUtiltsEdielIdentity(source.sender) || !validUtiltsEdielIdentity(source.receiver) ||
      source.productId !== '8716867000030' || scope.transactionId.length > 35 ||
      !source.documentReference?.trim() || source.documentReference.length > 35 ||
      source.documentReference === scope.transactionId) throw new Error('E73-underlaget kan inte styrkas.')

  const { sender, receiver, interchangeReference, messageReference } = source
  const codes = e73RequestCodes(scope.requested, scope.role)
  // A request inherits the selected reply's registered field 311. Only E66
  // distinguishes monthly from interval data here. Never infer S02 resolution.
  const applicationReference = resolveVerifiedUtiltsApplicationReference({
    messageCode: 'E73', requestedMessageCode: scope.requested, applicationReference: source.applicationReference,
  })
  if (applicationReference !== source.applicationReference ||
      (scope.requested === 'E66' && !applicationReference.endsWith(resolution === 'P1M' ? '-S' : '-T'))) {
    throw new Error('Kontrollera E73-begärans upplösning och fält 311.')
  }
  const env = EdifactEnvelopeCodec.decode(raw)
  const segments = env.segments.map(segmentUntrimmedRaw)
  const start = segments.findIndex(s => s.startsWith('IDE+'))
  const body = segments.slice(start, -2)
  // reviewE73Locations already compares all LOC segments with the point or
  // regulating station and the appropriate single or paired grid areas.
  const locations = body.filter(s => s.startsWith('LOC+'))
  const header = [
    'DTM+137:' + prodatNowDate203(scope.now) + ':203', 'DTM+735:?+0100:406',
    'MKS+23+' + codes.phase + '::260', 'NAD+MS+' + scope.legalSender + ':SVK:260',
    'NAD+MR+' + scope.legalReceiver + ':SVK:260', 'NAD+' + codes.subordinateRole,
  ]
  const version = selectRulebookVersion({ family: 'UTILTS', code: 'E73', asOf: scope.now }).selectedVersion
  const expected = EdifactEnvelopeCodec.encode({
    sender, receiver, interchangeReference, applicationReference,
    environment: scope.environment, createdAt: scope.now,
    acknowledgementRequest: deriveEdielAckDefaults({ family: 'UTILTS', code: 'E73' }).requiresContrl,
    messages: [{ messageReference, messageTypeToken: 'UTILTS:D:02B:UN:' + version, businessSegments: [
      'BGM+E73::260+' + escapeEdifactData(source.documentReference) + '+9+AB', ...header,
      'IDE+24+' + escapeEdifactData(scope.transactionId), ...locations,
      'LIN+++' + source.productId + ':::9',
      'DTM+324:' + prodatDate203(scope.periodStart) + prodatDate203(scope.periodEnd) + ':719',
      'STS+7++' + codes.reasonComposite,
      ...(source.transactionReason ? ['FTX+AAO+++' + escapeEdifactData(source.transactionReason)] : []),
      ...(source.siteType ? ['FTX+ZZZ+++' + escapeEdifactData(source.siteType)] : []),
      'RFF+' + scope.requested, 'CCI+++E12::260', 'CAV+' + scope.installation + '::260',
    ] }],
  })
  if (raw !== expected) throw new Error('E73 har motstridiga fält.')

  // Keep the entire canonical header except the three draft references.
  // Mandates and agreements belong to individual points, not to the group.
  const key = JSON.stringify([scope.companyId, scope.environment, scope.routeId, scope.certificateId,
    sender, receiver, applicationReference,
    resolution, scope.now.toISOString(), header, codes.reasonComposite])
  const prefix = env.una.raw + segments.slice(0,start).join("'") + "'"
  const suffix = '+' + escapeEdifactData(messageReference) + "'" + segments.at(-1) + "'"
  return {key,prefix,suffix,headCount:start-1,count:body.length,text:body.join("'")+"'",scope,document:source.documentReference}
}

// Offline only. The first draft supplies preview references, never a new
// reservation. Sealed originals and their queue links must remain untouched.
export function previewE73Batches(rows: readonly E73Candidate[]) {
  type Part = ReturnType<typeof inspect>
  const groups = new Map<string,Part[]>()
  const seen = new Set<string>()
  for (const row of rows) {
    const part = inspect(row)
    const {companyId,environment,transactionId} = row.scope
    const id = JSON.stringify([companyId,environment,transactionId])
    if (seen.has(id)) throw new Error('Transaktionen förekommer flera gånger.')
    seen.add(id)
    const group = groups.get(part.key) ?? []
    group.push(part)
    groups.set(part.key,group)
  }
  const output: {companyId:string; environment:string; members:string[]; agreements:string[]; mandates:string[]; raw:string; canSend:false}[] = []
  for (const group of groups.values()) {
    for (let i=0;i<group.length;) {
      const first=group[i]
      const members:string[]=[], agreements:string[]=[], mandates:string[]=[], body:string[]=[]
      let bytes=first.prefix.length+first.suffix.length, count=first.headCount+1
      while (i<group.length && members.length<UTILTS_SG5_MAX_REPETITIONS) {
        const part=group[i]
        if (bytes+part.text.length+('UNT+'+(count+part.count)).length>1_000_000) break
        if (part.scope.transactionId===first.document) throw new Error('Dokument och transaktion har samma referens.')
        bytes+=part.text.length
        count+=part.count
        members.push(part.scope.transactionId)
        agreements.push(part.scope.agreementId)
        mandates.push(part.scope.mandateId)
        body.push(part.text)
        i++
      }
      if (!members.length) throw new Error('En transaktion ryms inte i E73.')
      const raw=first.prefix+body.join('')+'UNT+'+count+first.suffix
      if (!validateEdifactEnvelope(raw).ok || !validateUnsmGrammar(raw).syntaxOk) throw new Error('Kontrollera det samlade E73-underlaget.')
      output.push({companyId:first.scope.companyId,environment:first.scope.environment,members,agreements,mandates,raw,canSend:false})
    }
  }
  return output
}
