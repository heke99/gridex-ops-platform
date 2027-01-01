// Pure, private server-side planning and reporting for ONE published EL file
// and ONE company. Nothing here may authorize a lookup, a write or a send.
// Inputs are projections of authenticated server observations, never a form.
type Query = Readonly<{companyId:string; routeId:string; receiverEdielId:string}>
type Binding = Query & Readonly<{
  planId:string; ownerId:string; actorId:string; wire:string
  address:string; subaddress:string|null
}>
export type ReviewedRoute = Binding & Readonly<{
  market:string; role:string; family:string; environment:string
  source:'verified'|'test'|'held'|'ambiguous'
  previousAddress:string|null
  registration:'absent'|'present'|'unknown'
}>
export type PublishedBatch = Readonly<{
  companyId:string; planId:string; routes:readonly ReviewedRoute[]
}>
type Leaf = Readonly<{
  actorId:string; receiverEdielId:string; lookupEmail:string
  fingerprintSha256:string; validFromMs:number; validToMs:number
}>
type LookupResult = (
  | {status:'logged'; count:number}
  | {status:'held'; reason:'not_confirmed'|'no_directory_answer'|'unusable_set'|'source_changed'}
) & {approved:false; sendAuthorized:false; registered:false}

type Comparison = (
  | {status:'held'}
  | {status:'compared'; count:number; evidenceSha256:string}
) & {previewOnly:true; approved:false; sendAuthorized:false}

// The adapter binds a 79271 result to the original request, then projects this
// recipient's own fresh 79271 lookup projection, actor inventory and
// comparePublishedRecipientLookup(..., {...request, family:'PRODAT'}, {phase:'binding'}).
// Use the server's logged search time and the same private snapshot as that
// comparison. Map routeSha256 to wire and use projection.fingerprints. Validate
// the leaf dates against the actual certificates before projecting their times.
// A shared directory count is never enough to infer where a leaf belongs.
// Use epoch milliseconds parsed on the server. No DER or PEM is needed here.
export type Observation = Readonly<{
  request:Query; lookup:LookupResult
  comparisonHold?:'inventory'|'comparison'|'route_mismatch'
  evidence?:Readonly<{
    scope:Binding; searchedAtMs:number; checkedAtMs:number
    directoryFingerprints:readonly string[]; leaves:readonly Leaf[]
    comparison:Comparison
  }>
}>
const labels = {
  source:'Källfilen eller nätägarrollen för el är inte entydig.',
  identity:'Kontrollera bolag, nätägare, väg och Ediel-id.',
  duplicate:'Flera poster avser samma mottagare eller väg.',
  address:'Kontrollera adressen i den publicerade filen.',
  existing:'Certifikatet är redan kontrollerat och har ett kvitto.',
  unknown:'Det går inte att se om certifikatet har ett kvitto. Granska nätägaren.',
  pending:'Kontrollen är inte genomförd.',
  not_confirmed:'Kataloguppslaget kunde inte bekräftas.',
  no_directory_answer:'Ingen träff kunde styrkas. Kontrollera befintliga certifikat. Ett nytt uppslag kan behöva vänta en timme.',
  unusable_set:'Katalogsvaret behöver granskas.',
  source_changed:'Vägen eller dess underlag har ändrats.',
  stale:'Sökningen behöver göras om.',
  dates:'Kontrollera certifikatens giltighetstider.',
  inventory:'Katalogsvaret och mottagarens egna certifikat stämmer inte överens.',
  route_mismatch:'Certifikatposten hänvisar till en annan väg. Kontrollera aktuell PRODAT-väg.',
  comparison:'Hela uppsättningen har inte klarat certifikatkontrollen.',
} as const
type Hold = keyof typeof labels
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const hash=/^[a-f0-9]{64}$/
const testIds=new Set(['91100','91109','91999','65999','123456'])
const addressOk=(s:string)=>s.length<=320 && /^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(s) &&
  !s.toLowerCase().endsWith('@ediel.se') && ![...s].some(c=>c.charCodeAt(0)<32 || c.charCodeAt(0)===127)
const addressKey=(s:string)=>s.toLowerCase()
const changed=(r:ReviewedRoute)=>r.previousAddress!==null &&
  addressKey(r.previousAddress)!==addressKey(r.address)
const flags={previewOnly:true,approved:false,registered:false,sendAuthorized:false} as const

function classify(batch:PublishedBatch) {
  const keys=['receiverEdielId','routeId','actorId','ownerId'] as const
  const indices=keys.map(key=>{
    const counts=new Map<string,number>()
    for(const row of batch.routes) counts.set(row[key],(counts.get(row[key])??0)+1)
    return counts
  })
  return batch.routes.map((row):{row:ReviewedRoute;hold:Hold|null}=>{
    const {companyId,planId,actorId,ownerId,routeId,receiverEdielId:id}=row
    let hold:Hold|null=null
    if(companyId!==batch.companyId || planId!==batch.planId ||
       ![companyId,planId,actorId,ownerId,routeId].every(v=>uuid.test(v)) ||
       !hash.test(row.wire) || !/^[0-9]{5}$/.test(id) || testIds.has(id)) hold='identity'
    else if(row.source!=='verified' || row.market!=='EL' || row.role!=='Netowner' ||
        row.family!=='PRODAT' || row.environment!=='production') hold='source'
    else if(keys.some((key,i)=>indices[i].get(row[key])!==1)) hold='duplicate'
    else if(!addressOk(row.address) || (row.subaddress!==null &&
            (!row.subaddress.trim() || row.subaddress!==row.subaddress.trim()))) hold='address'
    else if(row.registration!=='absent') hold=row.registration==='present'?'existing':'unknown'
    return {row,hold}
  })
}

/** Each inner array is one address in stable order. Never pass an address to
 * 79271. Run its three-field request for EACH ID, in sequence. TR.15 alone
 * decides whether the next ID can reuse a previous public directory answer. */
export function planPublishedLookups(batch:PublishedBatch) {
  const grouped=new Map<string,Query[]>()
  for(const {row,hold} of classify(batch)) {
    if(hold) continue
    const key=addressKey(row.address)
    const group=grouped.get(key)??[]
    const {companyId,routeId,receiverEdielId}=row
    group.push({companyId,routeId,receiverEdielId})
    grouped.set(key,group)
  }
  return [...grouped.values()]
}
const validTime=(n:number)=>Number.isSafeInteger(n) && n>0 && n<=8_640_000_000_000_000

function assess(r:ReviewedRoute, checks:readonly Observation[], now:number): Hold|null {
  const own=checks.filter(({request:q})=>q.companyId===r.companyId &&
    (q.receiverEdielId===r.receiverEdielId || q.routeId===r.routeId))
  if(own.length===0) return 'pending'
  if(own.length!==1) return 'duplicate'
  const {request,lookup,evidence}=own[0]
  if(request.receiverEdielId!==r.receiverEdielId || request.routeId!==r.routeId) return 'identity'
  if(lookup.approved!==false || lookup.registered!==false || lookup.sendAuthorized!==false) return 'not_confirmed'
  if(lookup.status==='held') {
    switch(lookup.reason) {
      case 'source_changed': case 'no_directory_answer': case 'unusable_set': return lookup.reason
      default: return 'not_confirmed'
    }
  }
  if(own[0].comparisonHold) return own[0].comparisonHold
  if(lookup.status!=='logged' || !evidence) return 'inventory'
  const {scope, searchedAtMs, checkedAtMs, directoryFingerprints:fps, leaves, comparison:c}=evidence
  if(scope.companyId!==r.companyId || scope.planId!==r.planId || scope.routeId!==r.routeId ||
     scope.ownerId!==r.ownerId || scope.actorId!==r.actorId || scope.receiverEdielId!==r.receiverEdielId ||
     scope.wire!==r.wire || scope.address!==addressKey(r.address) || scope.subaddress!==r.subaddress) return 'source_changed'
  if(![now,searchedAtMs,checkedAtMs].every(validTime) || searchedAtMs>checkedAtMs ||
     checkedAtMs>now || now-searchedAtMs>=3_600_000) return 'stale'
  const directory=new Set(fps)
  if(fps.length<1 || fps.length>16 || lookup.count!==fps.length || fps.length!==leaves.length ||
     directory.size!==fps.length || !fps.every(fp=>hash.test(fp))) return 'inventory'
  for(const leaf of leaves) {
    if(leaf.actorId!==scope.actorId || leaf.receiverEdielId!==scope.receiverEdielId ||
       addressKey(leaf.lookupEmail)!==scope.address || !directory.delete(leaf.fingerprintSha256)) return 'inventory'
    if(!validTime(leaf.validFromMs) || !validTime(leaf.validToMs) ||
       leaf.validFromMs>checkedAtMs || leaf.validToMs<=now) return 'dates'
  }
  if(c.status!=='compared' || c.sendAuthorized!==false || c.approved!==false ||
     c.previewOnly!==true || c.count!==leaves.length || !hash.test(c.evidenceSha256)) return 'comparison'
  // A digest binds the individual company, actor and wire. A public leaf can
  // be shared at an address but the proof of its use cannot be copied.
  const sameProof=checks.filter(other=>other.evidence?.comparison.status==='compared' &&
    other.evidence.comparison.evidenceSha256===c.evidenceSha256)
  if(sameProof.length!==1) return 'comparison'
  return null
}

/** Report only. A matching row MUST undergo the fresh server recheck in
 * 79270. In particular this output cannot be used to call the registration RPC. */
export function reportPublishedLookups(batch:PublishedBatch, checks:readonly Observation[], nowMs:number) {
  const rows=classify(batch).map(({row,hold})=>{
    const reason=hold??assess(row,checks,nowMs)
    return {receiverEdielId:row.receiverEdielId,addressChanged:changed(row),
      status:reason?'held' as const:'compared' as const,reason,
      message:reason?labels[reason]:'Jämförelsen stämmer. Ingen registrering har gjorts.'}
  })
  const held=rows.filter(r=>r.status==='held').length
  const status=rows.length===0?'empty' as const:held?'review' as const:'compared' as const
  return {...flags,status,total:rows.length,held,compared:rows.length-held,rows}
}
