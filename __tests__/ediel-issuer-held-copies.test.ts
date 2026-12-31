import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import IssuerPanel from '@/app/admin/ediel/certificate-trust/platform/IssuerPanel'
import { platformIssuerOverview } from '@/lib/ediel/security/issuerReview'
import { approveIssuerAction } from '@/app/admin/ediel/certificate-trust/platform/issuer-actions'

const {p12,inventory,all,one,access,rpc,refresh}=vi.hoisted(()=>({
  p12:vi.fn(),inventory:vi.fn(),all:vi.fn(),one:vi.fn(),access:vi.fn(),rpc:vi.fn(),refresh:vi.fn(),
}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/ediel/security/issuerP12Evidence',()=>({readIssuerP12Evidence:p12}))
vi.mock('@/lib/ediel/security/issuerInventoryProof',()=>({readV3InventoryProof:inventory}))
vi.mock('@/lib/ediel/security/issuerCandidates',()=>({readEdielIssuerCandidate:one,readEdielIssuerCandidates:all}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:access,requirePlatformAdminAccess:access}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc}}))
vi.mock('next/cache',()=>({revalidatePath:refresh}))
const actor='10000000-0000-4000-8000-000000000033'
const now='2026-08-15T11:00:00.000Z'
const ca={version:'v3',subject:'Utgivare',issuer:'Utgivare',validFrom:'2026-08-01T10:00:00.000Z',validTo:'2027-08-01T10:00:00.000Z',
  sha256:'ab'.repeat(32),certificatePem:'public fixture',rootDerBase64:'Y2E=',source:'ldap://issuer.invalid/ca',
  crlUrl:'ldap://issuer.invalid/list',crlSha256:'c'.repeat(64),crlThisUpdate:'2026-08-14T12:00:00.000Z',crlNextUpdate:'2026-08-15T12:00:00.000Z'}
const history='ediel_list_ca_root_decisions_v1'
const proof={count:5,digest:'8'.repeat(64),heldCopies:22}
const writes=()=>rpc.mock.calls.filter(([name])=>name!==history)
const render=async()=>renderToStaticMarkup(await IssuerPanel())
async function displayed() {
  const overview=await platformIssuerOverview(actor)
  const {reviewId,original}=overview[0].issuer!
  return {reviewId,confirmed:true,fingerprint:ca.sha256,source:original!.source}
}
beforeEach(()=>{
  vi.useFakeTimers()
  vi.setSystemTime(new Date(now))
  vi.resetAllMocks()
  access.mockResolvedValue({userId:actor,roles:['super_admin']})
  all.mockResolvedValue([{ok:true,version:'v3',candidate:ca}])
  one.mockResolvedValue(ca)
  p12.mockResolvedValue(ca)
  inventory.mockResolvedValue(proof)
  rpc.mockImplementation(async(name:string,args:Record<string,string>)=>{
    if(name===history) return {data:[]}
    return {data:{decisionId:'10000000-0000-4000-8000-000000000034',sourceReference:args.p_source_reference,
      version:'v3',environment:'production',verifiedBy:actor,verifiedAt:now,approvedAt:now,
      validFrom:ca.validFrom,validTo:ca.validTo,rootSha256:ca.sha256,revokedAt:null,revokedBy:null,revocationReason:null}}
  })
})
afterEach(()=>vi.useRealTimers())

describe('Separat redovisning vid utfärdargranskning',()=>{
  it('räknar endast de kontrollerade originalen, inga automatiska klick',async()=>{
    const page=await render()
    expect(page).toContain('5 certifikatkopplingar för nätägare')
    expect(page).toContain('22 äldre kopior är kopplade till fel aktör.')
    expect(page).toContain('De ingår inte i antalet ovan.')
    expect(page).toContain('Godkännandet gäller bara utfärdaren.')
    expect(page).not.toContain('27 certifikatkopplingar')
    expect(page).not.toMatch(/public fixture|Y2E=|8888888888/)
    expect(writes()).toHaveLength(0)
    expect(refresh).not.toHaveBeenCalled()
  })
  it('visar singular samt ingen varning när inga kopior rapporterats',async()=>{
    inventory.mockResolvedValueOnce({...proof,heldCopies:1})
    expect(await render()).toContain('En äldre kopia är kopplad till fel aktör.')
    for(const result of [{count:5,digest:proof.digest},{...proof,heldCopies:0}]){
      inventory.mockResolvedValueOnce(result)
      const page=await render()
      expect(page).toContain('5 certifikatkopplingar')
      expect(page).not.toContain('fel aktör')
    }
    expect(writes()).toHaveLength(0)
  })
  it.each([-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,'22',null,false])('håller felaktigt antal %s',async value=>{
    const old=await displayed()
    inventory.mockResolvedValue({...proof,heldCopies:value})
    const html=await render()
    expect(html).toContain('Stopp.')
    expect(html).not.toContain('Godkänn utfärdaren')
    expect(html).not.toContain('fel aktör')
    expect(await approveIssuerAction(old)).toEqual({ok:false})
    expect(writes()).toEqual([])
  })
  it.each([null,{...proof,count:0},{...proof,digest:''}])('saknat ägarbevis kan inte ersättas av kopior %#',async result=>{
    const old=await displayed()
    inventory.mockResolvedValue(result)
    const page=await render()
    expect(page).not.toMatch(/Godkänn utfärdaren|fel aktör/)
    expect(await approveIssuerAction(old)).toEqual({ok:false})
    expect(writes()).toEqual([])
  })
  it.each([{...proof,heldCopies:23},{...proof,heldCopies:0},{count:5,digest:proof.digest},
    {...proof,count:4},{...proof,digest:'d'.repeat(64)}])('förkastar äldre flik efter ändring %#',async result=>{
    const old=await displayed()
    inventory.mockResolvedValue(result)
    const current=await displayed()
    expect(current.reviewId).not.toEqual(old.reviewId)
    expect(await approveIssuerAction(old)).toEqual({ok:false})
    expect(writes()).toEqual([])
    expect(refresh).not.toHaveBeenCalled()
  })
  it('kräver aktuellt underlag och ett uttryckligt val utan nya beslutsfält',async()=>{
    const current=await displayed()
    for(const patch of [{confirmed:false},{heldCopies:0},{count:27}]){
      expect(await approveIssuerAction({...current,...patch})).toEqual({ok:false})
    }
    expect(writes()).toEqual([])
    expect(await approveIssuerAction(current)).toEqual({ok:true})
    expect(writes()).toHaveLength(1)
    expect(writes()[0][0]).toBe('ediel_record_ca_root_decision_v1')
    expect(JSON.stringify(writes()[0][1])).not.toMatch(/heldCopies|8888888888/)
  })
  it('visar inga kopior för v2 eller när originalet inte styrks',async()=>{
    p12.mockResolvedValue(null)
    all.mockResolvedValueOnce([{ok:true,version:'v2',candidate:{...ca,version:'v2'}}])
    expect(await render()).not.toContain('fel aktör')
    const page=await render()
    expect(page).not.toMatch(/Godkänn utfärdaren|fel aktör/)
    expect(inventory).not.toHaveBeenCalled()
    expect(writes()).toEqual([])
  })
})
