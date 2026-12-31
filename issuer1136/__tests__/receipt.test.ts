import { renderToStaticMarkup } from 'react-dom/server'
import IssuerPanel from '@/app/admin/ediel/certificate-trust/platform/IssuerPanel'
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import { platformIssuerOverview } from '@/lib/ediel/security/issuerReview'
import { approveIssuerAction,revokeIssuerAction } from '@/app/admin/ediel/certificate-trust/platform/issuer-actions'

const {p12,inventory}=vi.hoisted(()=>({p12:vi.fn(),inventory:vi.fn()}))
vi.mock('@/lib/ediel/security/issuerP12Evidence',()=>({readIssuerP12Evidence:p12}))
vi.mock('@/lib/ediel/security/issuerInventoryProof',()=>({readV3InventoryProof:inventory}))
const {access,rpc,all,one,reload}=vi.hoisted(()=>({access:vi.fn(),rpc:vi.fn(),all:vi.fn(),one:vi.fn(),reload:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:access,requirePlatformAdminAccess:access}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc}}))
vi.mock('next/cache',()=>({revalidatePath:reload}))
vi.mock('@/lib/ediel/security/issuerCandidates',()=>({readEdielIssuerCandidate:one,readEdielIssuerCandidates:all}))
const actor='00000000-0000-4000-8000-000000000123'
const decisionId='00000000-0000-4000-8000-000000000456'
const now='2026-08-15T11:00:00.000Z'
const source='Expisoft AB, offentlig rot i validerad P12 för 21660, Ediel 24.A rev 7 A.4.2'
const ca={version:'v3',subject:'Utgivare',issuer:'Utgivare',validFrom:'2026-08-01T10:00:00.000Z',validTo:'2027-08-01T10:00:00.000Z',
  sha256:'ab'.repeat(32),certificatePem:'public fixture',rootDerBase64:'Y2E=',source:'ldap://issuer.invalid/ca',
  crlUrl:'ldap://issuer.invalid/list',crlSha256:'c'.repeat(64),crlThisUpdate:'2026-08-14T12:00:00.000Z',crlNextUpdate:'2026-08-15T12:00:00.000Z'}
const decision={decisionId,sourceReference:source,version:'v3',environment:'production',verifiedBy:actor,
  verifiedAt:now,approvedAt:now,validFrom:ca.validFrom,validTo:ca.validTo,rootSha256:ca.sha256,
  revokedAt:null,revokedBy:null,revocationReason:null}
const list='ediel_list_ca_root_decisions_v1'
const approve='ediel_record_ca_root_decision_v1'
const revoke='ediel_revoke_ca_root_decision_v1'
const changes=()=>rpc.mock.calls.filter(([name])=>name!==list)
async function request() {
  const overview=await platformIssuerOverview(actor)
  return {reviewId:overview[0].issuer!.reviewId,confirmed:true,fingerprint:Array(32).fill('AB').join(':'),source}
}
beforeEach(()=>{
  vi.useFakeTimers()
  vi.setSystemTime(new Date(now))
  vi.resetAllMocks()
  access.mockResolvedValue({userId:actor,roles:['super_admin']})
  all.mockResolvedValue([{ok:true,version:'v3',candidate:ca},{ok:false,version:'v2'}])
  one.mockResolvedValue(ca)
  p12.mockResolvedValue({...ca})
  inventory.mockResolvedValue({count:5,digest:'8'.repeat(64)})
  rpc.mockImplementation(async(name:string)=>({data:name===list?[]:decision,error:null}))
})
afterEach(()=>vi.useRealTimers())
describe('server-side Ediel issuer review',()=>{
  it('presents public facts only and isolates an unavailable issuer',async()=>{
    const result=await platformIssuerOverview(actor)
    expect(result[0].issuer?.root.sha256).toBe(ca.sha256)
    expect(result[1].issuer).toBeNull()
    expect(JSON.stringify(result)).not.toMatch(/certificatePem|rootDerBase64|Y2E=|public fixture/)
    expect(changes()).toHaveLength(0)
  })
  it('binds one explicit click to a fresh read, original root and real superadmin',async()=>{
    const req=await request()
    expect(await approveIssuerAction(req)).toEqual({ok:true})
    expect(one).toHaveBeenCalledExactlyOnceWith('v3')
    expect(changes()).toEqual([[approve,{
      p_actor_user_id:actor,p_environment:'production',p_version:'v3',p_verified_at:now,
      p_verified_sha256:ca.sha256,p_independent:true,p_source_reference:source,
      p_candidates:[{version:'v3',sha256:ca.sha256,certificatePem:ca.certificatePem,rootDerBase64:ca.rootDerBase64,
        subject:ca.subject,issuer:ca.issuer,validFrom:ca.validFrom,validTo:ca.validTo}],
    }]])
    expect(reload).toHaveBeenCalledExactlyOnceWith('/admin/ediel/certificate-trust/platform')
  })
  it.each([{confirmed:false},{confirmed:undefined},{source:''},{source:'Expisoft AB'},
    {source:'Expisoft '+ca.sha256},{source:'Expisoft '+Array(32).fill('AB').join(':')},
    {source:'ldap://sodir01.expisoft.se/cn=EDIEL%20CA'},{source:'Expisoft -----BEGIN'},
    {fingerprint:'AB'},{fingerprint:'fe'.repeat(32)},{environment:'test'},{actorUserId:actor},{candidates:[]},
  ])('does not accept an invalid confirmation, forged fields or a dependent source %#',async patch=>{
    expect(await approveIssuerAction({...await request(),...patch})).toEqual({ok:false})
    expect(changes()).toHaveLength(0)
  })
  it('checks permission first and again in the database before any certificate read',async()=>{
    const req=await request()
    rpc.mockClear()
    access.mockResolvedValueOnce({userId:actor,roles:['platform_admin']}).mockResolvedValueOnce({userId:actor,roles:['company_admin']})
    expect(await approveIssuerAction(req)).toEqual({ok:false})
    expect(await revokeIssuerAction({decisionId})).toEqual({ok:false})
    expect(rpc).not.toHaveBeenCalled()
    rpc.mockResolvedValueOnce({error:{message:'denied'}})
    expect(await approveIssuerAction(req)).toEqual({ok:false})
    expect(one).not.toHaveBeenCalled()
    expect(changes()).toHaveLength(0)
  })
  it.each([{crlSha256:'e'.repeat(64)},{source:'different'},{crlUrl:'different'},
    {version:'v2'},{sha256:'f'.repeat(64)},{validTo:now},{crlNextUpdate:now}])('requires renewed review after a change %#',async patch=>{
    one.mockResolvedValueOnce({...ca,...patch})
    expect(await approveIssuerAction(await request())).toEqual({ok:false})
    expect(changes()).toHaveLength(0)
  })
  it('holds a new approval when a known root has been revoked',async()=>{
    const req=await request()
    rpc.mockResolvedValueOnce({data:[{...decision,revokedBy:actor,revokedAt:now,revocationReason:'Stopp'}]})
    expect(await approveIssuerAction(req)).toEqual({ok:false})
    expect(changes()).toHaveLength(0)
  })
  it('does not claim success after a mismatched receipt',async()=>{
    rpc.mockImplementation(async(name:string)=>({data:name===list?[]:{...decision,verifiedBy:decisionId}}))
    expect(await approveIssuerAction(await request())).toEqual({ok:false})
    expect(reload).not.toHaveBeenCalled()
  })
  it('allows immediate revocation against the stored root during directory failure',async()=>{
    rpc.mockImplementation(async(name:string,args:Record<string,string>)=>({data:name===list?[decision]:
      {...decision,revokedBy:actor,revokedAt:now,revocationReason:args.p_reason}}))
    all.mockResolvedValue([{ok:false,version:'v3'}])
    expect((await platformIssuerOverview(actor))[0].previous[0].id).toBe(decisionId)
    expect(await revokeIssuerAction({decisionId:actor})).toEqual({ok:false})
    expect(await revokeIssuerAction({decisionId})).toEqual({ok:true})
    expect(changes()).toEqual([[revoke,{p_actor_user_id:actor,p_decision_id:decisionId,p_environment:'production',
      p_version:'v3',p_root_sha256:ca.sha256,p_reason:expect.any(String)}]])
    expect(one).not.toHaveBeenCalled()
  })
})

describe('platform issuer panel',()=>{
  it('only offers the confirmed root review to a superadmin',async()=>{
    access.mockResolvedValueOnce({userId:actor,roles:['platform_admin']})
    expect(await IssuerPanel()).toBeNull()
    expect(rpc).not.toHaveBeenCalled()
    const html=renderToStaticMarkup(await IssuerPanel())
    expect(html).toContain('Godkänn utfärdaren för alla bolag')
    expect(html).toContain('Roten eller spärrlistan kunde inte kontrolleras')
    expect(html).not.toMatch(/public fixture|Y2E=|checked=""/)
    expect(changes()).toHaveLength(0)
  })
  it('keeps revocation visible during directory failure and holds new approvals',async()=>{
    rpc.mockResolvedValueOnce({data:[decision]})
    all.mockResolvedValueOnce([{ok:false,version:'v3'}])
    const html=renderToStaticMarkup(await IssuerPanel())
    expect(html).toContain('Återkalla tilliten direkt')
    expect(html).toContain(decision.sourceReference)
    expect(html).not.toContain('Godkänn utfärdaren')
    expect(changes()).toHaveLength(0)
  })
})

describe('platform superadmin in admin_users with no user_roles',()=>{
  it('uses the authoritative database check for review, approval and revocation',async()=>{
    access.mockResolvedValue({userId:actor,roles:[],isPlatformAdmin:true})
    expect(renderToStaticMarkup(await IssuerPanel())).toContain('Godkänn utfärdaren')
    expect(await approveIssuerAction(await request())).toEqual({ok:true})
    rpc.mockImplementation(async(name:string,args:Record<string,string>)=>({data:name===list?[decision]:
      {...decision,revokedBy:actor,revokedAt:now,revocationReason:args.p_reason}}))
    expect(await revokeIssuerAction({decisionId})).toEqual({ok:true})
    expect(changes().map(([name])=>name)).toEqual([approve,revoke])
  })
  it.each([{roles:[]},{roles:['platform_admin']},{roles:['super_admin']}])('denies access after database refusal even with a platform session %#',async ({roles})=>{
    const req=await request()
    rpc.mockClear()
    all.mockClear()
    rpc.mockResolvedValue({data:null,error:{message:'ca_root_access_denied'}})
    access.mockResolvedValue({userId:actor,roles,isPlatformAdmin:true})
    expect(renderToStaticMarkup(await IssuerPanel())).not.toContain('Godkänn utfärdaren')
    expect(await approveIssuerAction(req)).toEqual({ok:false})
    expect(await revokeIssuerAction({decisionId})).toEqual({ok:false})
    expect(changes()).toHaveLength(0)
    expect(all).not.toHaveBeenCalled()
    expect(one).not.toHaveBeenCalled()
    expect(rpc.mock.calls.map(([name])=>name)).toEqual([list,list,list])
  })
})

describe('independent public root from the registered delivery',()=>{
  it('renders the original digest without a text field or an automatic decision',async()=>{
    const html=renderToStaticMarkup(await IssuerPanel())
    expect(html).toContain('Kontrollerad mot originalleveransen')
    expect(html).toContain('5 certifikatkopplingar')
    expect(html).toContain(ca.sha256)
    expect(html).not.toContain('<input')
    expect(html).not.toMatch(/public fixture|Y2E=|8888888888888/)
    expect(changes()).toHaveLength(0)
    expect(p12).toHaveBeenCalledExactlyOnceWith(actor,ca)
  })
  it('does not offer manual v3 input if the server cannot confirm the delivery',async()=>{
    p12.mockResolvedValue(null)
    const html=renderToStaticMarkup(await IssuerPanel())
    expect(html).toContain('Stopp.')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('Godkänn utfärdaren')
    expect(await approveIssuerAction(await request())).toEqual({ok:false})
    expect(inventory).not.toHaveBeenCalled()
    expect(changes()).toHaveLength(0)
  })
  it.each(['missing','different','unverified','changed','forged source'])('stops %s evidence after display',async why=>{
    const req=await request()
    if(why==='missing') p12.mockResolvedValue(null)
    if(why==='different') p12.mockResolvedValue({...ca,sha256:'f'.repeat(64)})
    if(why==='unverified') inventory.mockResolvedValue(null)
    if(why==='changed') inventory.mockResolvedValue({count:5,digest:'7'.repeat(64)})
    if(why==='forged source') req.source='Expisoft originalleverans 2026-08-14'
    expect(await approveIssuerAction(req)).toEqual({ok:false})
    expect(changes()).toHaveLength(0)
  })
  it('keeps v2 independent and requires a separate source',async()=>{
    all.mockResolvedValue([{ok:true,version:'v2',candidate:{...ca,version:'v2'}}])
    const html=renderToStaticMarkup(await IssuerPanel())
    expect(html).toContain('Rotens SHA-256 från den oberoende källan')
    expect(html).toContain('<input')
    expect(p12).not.toHaveBeenCalled()
    expect(inventory).not.toHaveBeenCalled()
    expect(changes()).toHaveLength(0)
  })
})

import IssuerReview from '@/app/admin/ediel/certificate-trust/platform/IssuerReview'
const label='Godkänn utfärdaren för alla bolag'
const okText='Beslutet har sparats.'
const unavailable='Beslutet kunde inte bekräftas.'
// Minimal hook driver for the component's onClick only. All static panel rendering
// and the source tree's original tests go through actual React hooks.
const memory=vi.hoisted(()=>({driver:false, index:0, state:[] as unknown[], actions:[] as Promise<void>[]}))
vi.mock('react',async original=>{
 const real=await original<typeof import('react')>()
 return {...real, useState:(start:unknown)=>{
  if(!memory.driver) return real.useState(start)
  const pos=memory.index++
  if(!(pos in memory.state)) memory.state[pos]=start
  return [memory.state[pos],(x:unknown)=>{memory.state[pos]=x}]
 },useTransition:()=>memory.driver?[false,(fn:()=>Promise<void>)=>memory.actions.push(fn())]:real.useTransition()}
})
function tree(issuer:any, approveAction:any) {
 memory.driver=true
 memory.index=0
 try {
  const component=IssuerReview({issuer,approveAction}) as any
  return component.type(component.props)
 } finally { memory.driver=false }
}
function findApproval(node:any):any[]{
 if(!node || typeof node!=='object')return []
 if(Array.isArray(node))return node.flatMap(findApproval)
 if(node.type==='button' && node.props.children===label)return [node]
 return findApproval(node.props?.children)
}
async function panel() {return renderToStaticMarkup((await IssuerPanel())!)}
describe('isolated issuer decision and reload',()=>{
 it.each(['before write','after write','after write, RPC error','after write, incomplete receipt','after write, cache refresh error','after write, browser response lost','positive'])('%s',async phase=>{
   const recorded=phase!=='before write'
   const records:any[]=[]
   rpc.mockImplementation(async(name:string)=>{
    if(name===list)return {data:records.slice(),error:null}
    if(name!==approve)throw Error('unexpected write')
    if(!recorded)throw Error('offline before store')
    records.push(decision)
    if(phase==='after write')throw Error('offline after store')
    if(phase.endsWith('RPC error'))return {data:decision,error:{message:'unconfirmed'}}
    if(phase.endsWith('incomplete receipt'))return {data:{...decision,sourceReference:null},error:null}
    return {data:decision,error:null}
   })
   const issuer=(await platformIssuerOverview(actor))[0].issuer!
   expect(issuer.decision).toBeNull()
   expect(issuer.original?.count).toBe(5)
   expect(changes()).toHaveLength(0)
   if(phase.endsWith('cache refresh error'))reload.mockImplementationOnce(()=>{throw Error('lost revalidation')})
   const clicked=vi.fn(async input=>{
     const result=await approveIssuerAction(input)
     if(phase.endsWith('browser response lost'))throw Error('offline before client received result')
     return result
   })
   memory.state=[]; memory.actions=[]
   const buttons=findApproval(tree(issuer,clicked))
   expect(buttons).toHaveLength(1)
   expect(buttons[0].props.disabled).toBe(false)
   buttons[0].props.onClick()
   await Promise.all(memory.actions)
   expect(memory.actions).toHaveLength(1)
   expect(clicked).toHaveBeenCalledTimes(1)
   expect(changes().map(x=>x[0])).toEqual([approve])
   const html=renderToStaticMarkup(tree(issuer,clicked))
   expect(html.includes(okText)).toBe(phase==='positive')
   expect(html.includes(unavailable)).toBe(phase!=='positive')
   // The old tab can still display a button after a lost response. No further click.
   expect(html.includes(label)).toBe(phase!=='positive')
   expect(records.length).toBe(Number(recorded))
   const reread=await panel()
   expect(reread.includes('Beslutet fattades av')).toBe(recorded)
   expect(reread.includes('Beslutets SHA-256')).toBe(recorded)
   expect(reread.includes(label)).toBe(!recorded)
   expect(reread.includes('Återkalla tilliten direkt')).toBe(recorded)
   expect(reread).not.toContain(okText)
   expect(changes().map(x=>x[0])).toEqual([approve])
   if(recorded){
    expect(reread).toContain(actor)
    expect(reread).toContain(source)
    expect(reread).toContain(ca.sha256)
    // An explicit replay of the stale action must not call the writer again.
    expect(await approveIssuerAction(clicked.mock.calls[0][0])).toEqual({ok:false})
    expect(changes().map(x=>x[0])).toEqual([approve])
   }
 })
 it('stops at lost history, preserving no success message',async()=>{
   rpc.mockRejectedValueOnce(Error('history unavailable'))
   const html=await panel()
   expect(html).toContain('Det gick inte att läsa utfärdarbesluten.')
   expect(html).not.toContain(label)
   expect(html).not.toContain(okText)
   expect(changes()).toHaveLength(0)
 })
 it('shows historical decision separately when v3 root source is down',async()=>{
   rpc.mockResolvedValue({data:[decision]})
   all.mockResolvedValue([{ok:false,version:'v3'},{ok:false,version:'v2'}])
   const html=await panel()
   expect(html).toContain('Tidigare beslut')
   expect(html).toContain('Inget nytt beslut kan fattas.')
   expect(html).toContain('Återkalla tilliten direkt')
   expect(html).not.toContain(label)
   expect(changes()).toHaveLength(0)
 })
 it('does not reoffer a revoked v3 approval after reload',async()=>{
   rpc.mockResolvedValue({data:[{...decision,revokedAt:now,revokedBy:actor,revocationReason:'Stopp'}]})
   const html=await panel()
   expect(html).toContain('Återkallad av')
   expect(html).not.toContain(label)
   expect(changes()).toHaveLength(0)
 })
})
