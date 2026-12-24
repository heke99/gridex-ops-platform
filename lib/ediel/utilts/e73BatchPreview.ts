// r4456: NY.28
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { assertEdifactUnocText } from '@/lib/ediel/core/edifactEncoding'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import { segmentUntrimmedRaw } from '@/lib/ediel/core/edifactTokenizer'
import { UTILTS_SG5_MAX_REPETITIONS } from '@/lib/ediel/core/inboundServiceChecks'
import { e73RequestCodes } from './e73RequestCodes'
import { reviewE73Locations, type E73LocationScope, type E73LocationSource } from './e73LocationReview'

export type E73Candidate = Readonly<{
  scope: E73LocationScope
  source: E73LocationSource
  // Selected from the request. E73 has no measurement series to infer it from.
  resolution: 'PT15M' | 'PT1H' | 'P1M'
  raw: string
}>

function inspect({scope,source,resolution,raw}: E73Candidate) {
  assertEdifactUnocText(raw)
  if (!['PT15M','PT1H','P1M'].includes(resolution) || !reviewE73Locations(scope,source,raw).matches ||
      !validateEdifactEnvelope(raw).ok) throw new Error('E73-underlaget kan inte styrkas.')
  const env = EdifactEnvelopeCodec.decode(raw)
  const segments = env.segments.map(segmentUntrimmedRaw)
  const start = segments.findIndex(s=>s.startsWith('IDE+'))
  const header = segments.slice(3,start)
  const body = segments.slice(start,-2)
  const codes = e73RequestCodes(scope.requested,scope.role)
  if (env.environment !== scope.environment || !env.sender || !env.receiver || env.messageCount !== 1 ||
      !segments[0]?.startsWith('UNB+') || !/^UNH\+[^+]+\+UTILTS:/.test(segments[1]) ||
      !/^BGM\+E73::260\+[^+]+\+9\+AB$/.test(segments[2]) || !segments.at(-2)?.startsWith('UNT+') ||
      !segments.at(-1)?.startsWith('UNZ+1+') ||
      header.filter(s=>s.startsWith('MKS+')).length !== 1 || !header.includes('MKS+23+'+codes.phase+'::260') ||
      segments.filter(s=>s.startsWith('DTM+137:')).length !== 1 ||
      !header.some(s=>s.startsWith('DTM+137:')) ||
      body.filter(s=>s.startsWith('STS+')).length !== 1 || !body.includes('STS+7++'+codes.reasonComposite) ||
      body.filter(s=>s.startsWith('LIN+')).length !== 1 ||
      segments.some(s=>s.startsWith('DTM+354:')) ||
      header.some(s=>!/^((DTM|NAD|MKS)\+)/.test(s)) ||
      body.some(s=>!/^((IDE|LOC|LIN|DTM|STS|FTX|RFF|CCI|CAV)\+)/.test(s))) {
    throw new Error('E73 har motstridiga fält.')
  }
  const [unb,unh,bgm] = env.segments
  // Agreements are point-specific. Preserve the binding for each member.
  const key = JSON.stringify([scope.companyId,scope.environment,scope.legalSender,scope.legalReceiver,
    scope.routeId,scope.certificateId,scope.mandateId,scope.role,scope.requested,
    resolution,scope.now.toISOString(),unb.elements.filter((_,i)=>i!==5),
    unh.elements.slice(2),bgm.elements.filter((_,i)=>i!==2),header,codes.reasonComposite])
  const prefix = (raw.startsWith('UNA') ? raw.slice(0,9) : '') + segments.slice(0,start).join("'") + "'"
  const suffix = '+' + segments.at(-2)!.split('+').slice(2).join('+') + "'" + segments.at(-1) + "'"
  return {key,prefix,suffix,headCount:start-1,count:body.length,text:body.join("'")+"'",scope,document:bgm.elements[2]}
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
  const output: {companyId:string; environment:string; members:string[]; agreements:string[]; raw:string; canSend:false}[] = []
  for (const group of groups.values()) {
    for (let i=0;i<group.length;) {
      const first=group[i]
      const members:string[]=[], agreements:string[]=[], body:string[]=[]
      let bytes=first.prefix.length+first.suffix.length, count=first.headCount+1
      while (i<group.length && members.length<UTILTS_SG5_MAX_REPETITIONS) {
        const part=group[i]
        if (bytes+part.text.length+('UNT+'+(count+part.count)).length>1_000_000) break
        if (part.scope.transactionId===first.document) throw new Error('Dokument och transaktion har samma referens.')
        bytes+=part.text.length
        count+=part.count
        members.push(part.scope.transactionId)
        agreements.push(part.scope.agreementId)
        body.push(part.text)
        i++
      }
      if (!members.length) throw new Error('En transaktion ryms inte i E73.')
      const raw=first.prefix+body.join('')+'UNT+'+count+first.suffix
      if (!validateEdifactEnvelope(raw).ok) throw new Error('Kontrollera det samlade E73-underlaget.')
      output.push({companyId:first.scope.companyId,environment:first.scope.environment,members,agreements,raw,canSend:false})
    }
  }
  return output
}
