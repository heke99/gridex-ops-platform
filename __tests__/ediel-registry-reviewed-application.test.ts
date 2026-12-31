import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { previewChangesAction } from '@/app/admin/ediel/actors/review/previewChangesAction'
import { confirmChangesAction } from '@/app/admin/ediel/actors/review/confirmChangesAction'
import { buildRegistryFileReview } from '@/lib/actor-registry/registryFileReview'
import { parseActorRegistryXml } from '@/lib/actor-registry/parseActorRegistryXml'

const rpc=vi.hoisted(()=>vi.fn())
vi.mock('server-only',()=>({}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc}}))
const admin='00000000-0000-4000-8000-000000000001'
const id='00000000-0000-4000-8000-000000000002'
const xml=Buffer.from(`<CompanyListMessage><Header GeneratedAt="2026-12-27T15:52:55Z"/>
 <Market Code="EL" CountryCode="SE"><Company><Name>Provnät</Name><Key Type="EdielId">70101</Key>
 <Role>Netowner</Role><EdielAddressing><EDIFACTDetails Type="PRODAT">
 <CommunicationAddress Type="SMTP">prov@example.invalid</CommunicationAddress><PartyId>70101</PartyId>
 <InterchangePartyId>70101</InterchangePartyId></EDIFACTDetails></EdielAddressing></Company></Market></CompanyListMessage>`)
const snapshot={snapshotHash:'b'.repeat(64),actors:[],unidentified:[],gridOwners:[]}
const sourceSha256=createHash('sha256').update(xml).digest('hex')
const archive={previewId:id,generatedAt:'2026-12-27T15:52:55Z',receivedAt:'2026-12-27T16:00:00Z',
  sourceSha256,snapshotSha256:snapshot.snapshotHash,planSha256:'c'.repeat(64),
  reviewPlan:buildRegistryFileReview(parseActorRegistryXml(xml.toString('utf8')),snapshot)}
const record={actor:['Provnät',null,null,'SE','active',null,'xml_import',false,false,'created','EL',['grid_owner']],
  identifiers:[],roles:[],aliases:[],routes:[],markets:[['EL',sourceSha256]]}
const change={id:'70101',change:'new',before:null,after:record}
const receipt={previewId:id,published:false,decisionId:null,bindingSha256:'d'.repeat(64),
  recordsSha256:'f'.repeat(64),effects:[change]}
const guards=vi.hoisted(()=>vi.fn())
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:guards}))
const decisionId='00000000-0000-4000-8000-000000000003'
const receiptId='00000000-0000-4000-8000-000000000004'
const confirmed={previewId:id,bindingSha256:receipt.bindingSha256,published:false,decisionId}
const committed={decisionId,bindingSha256:receipt.bindingSha256,published:true,receiptId,planId:id,uiRunId:admin}
const previousElectricityHolds={priorPlanId:null,previousSha256:null,newSha256:sourceSha256,stops:[],results:[]}
const effects=[{version:4,actors:[change],legacyAutoHolds:[],previousElectricityHolds,
  ownerResults:{baseline:'e'.repeat(64),owners:{'70101':{before:[],after:[],reason:'certificate',families:[],newOwner:false}}}}]
const confirm='ediel_confirm_registry_changes_v1'
const commit='ediel_commit_registry_changes_v1'
function fixture() {
  const values:Record<string,unknown>={
    ediel_read_registry_preview_v1:archive,
    ediel_registry_review_source_v1:{sourceSha256,sourceBase64:xml.toString('base64')},
    ediel_registry_review_snapshot_v1:snapshot,
    ediel_preview_registry_changes_v1:{...receipt,effects},
    ediel_registry_file_decision_v1:null,
    [confirm]:confirmed,[commit]:committed,
  }
  guards.mockReset().mockResolvedValue({userId:admin,roles:['super_admin']})
  rpc.mockReset().mockImplementation(async (name:string,args:Record<string,unknown>)=>{
    expect(args.p_actor_user_id).toBe(admin)
    if (!(name in values)) throw Error('unexpected RPC '+name)
    return {data:values[name]}
  })
  return values
}
function form(reference?:string) {
  const f=new FormData()
  f.set('previewId',id)
  if (reference) {
    f.set('reference',reference)
    f.set('reviewed','yes')
  }
  return f
}
const writes=()=>rpc.mock.calls.filter(([name])=>name===confirm||name===commit)
async function show() {
  const shown=await previewChangesAction(form())
  if (!('result' in shown) || !shown.result.approval) throw Error('not shown')
  expect(shown.result.approval).toMatchObject({legacy:[],previous:[],hasPrevious:false})
  expect(JSON.stringify(shown)).not.toMatch(/bindingSha256|sourceBase64|recordsSha256|p_actor_user_id/)
  expect(writes()).toHaveLength(0)
  return form(shown.result.approval.reference)
}
it('commits only the shown v4 result using the signed-in actor, archive and separate matching receipt',async()=>{
  fixture()
  const posted=await show()
  posted.set('p_actor_user_id',decisionId)
  posted.set('p_records','forged')
  posted.set('p_binding','forged')
  expect(await confirmChangesAction(posted)).toEqual({receipt:receiptId})
  const calls=writes()
  expect(calls.map(([name])=>name)).toEqual([confirm,commit])
  expect(calls[0][1]).toEqual(calls[1][1])
  expect(calls[0][1]).toMatchObject({p_actor_user_id:admin,p_preview_id:id,p_recomputed_plan:archive.reviewPlan,
    p_binding:receipt.bindingSha256,p_records:[{edielId:'70101',market:'EL',certificates:[]}]})
})
it.each(['reference','previewId','reviewed'])('rejects missing and ambiguous %s before confirming',async key=>{
  fixture()
  const posted=await show()
  posted.append(key,'yes')
  expect(await confirmChangesAction(posted)).toHaveProperty('error')
  posted.delete(key)
  expect(await confirmChangesAction(posted)).toHaveProperty('error')
  expect(writes()).toHaveLength(0)
})
it.each(['access','binding','prior','file','legacy','old','confirmation','commit'])('stops without a success receipt on changed %s',async failure=>{
  const values=fixture()
  const posted=await show()
  const preview='ediel_preview_registry_changes_v1'
  if (failure==='access') guards.mockResolvedValue({userId:admin,roles:['platform_admin']})
  if (failure==='file') values.ediel_registry_file_decision_v1={private:'not valid'}
  if (failure==='binding') values[preview]={...receipt,effects,bindingSha256:'7'.repeat(64)}
  if (failure==='prior') values[preview]={...receipt,effects:[{...effects[0],previousElectricityHolds:{...previousElectricityHolds,newSha256:'7'.repeat(64)}}]}
  if (failure==='old') values[preview]=receipt
  if (failure==='legacy') values[preview]={...receipt,effects:[{...effects[0],legacyAutoHolds:null}]}
  if (failure==='confirmation') values[confirm]={...confirmed,published:true}
  if (failure==='commit') values[commit]={...committed,decisionId:admin}
  expect(await confirmChangesAction(posted)).toHaveProperty('error')
  expect(writes().map(([name])=>name)).toEqual(failure==='commit'?[confirm,commit]:failure==='confirmation'?[confirm]:[])
})
