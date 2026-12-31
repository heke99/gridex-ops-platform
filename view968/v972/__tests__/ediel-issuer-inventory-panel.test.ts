import { createHash, X509Certificate } from 'node:crypto'
import forge from 'node-forge'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { EdielIssuerCandidate } from '@/lib/ediel/security/issuerCandidates'
import { readV3InventoryProof } from '@/lib/ediel/security/issuerInventoryProof'

const from = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from, rpc } }))

const actors = 'actor_electricity_scope_classification_v', ids = 'platform_actor_identifiers'
const inventory = 'platform_actor_certificates'
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const sha = (cert: X509Certificate) => createHash('sha256').update(cert.raw).digest('hex')
const day = 86_400_000
type Row = Record<string, unknown>
let rows: Record<string, Row[]>, columns: string[], passes: number
let candidate: EdielIssuerCandidate
let third: X509Certificate, first: X509Certificate, second: X509Certificate, wrong: X509Certificate, old: X509Certificate
let expired: X509Certificate, future: X509Certificate

beforeAll(() => {
  const keys = forge.pki.rsa.generateKeyPair(4096), other = forge.pki.rsa.generateKeyPair(2048)
  const name = (legacy: boolean) => [
    { shortName: 'C', value: 'SE' }, { shortName: 'O', value: legacy ? 'Steria AB' : 'Expisoft AB' },
    { shortName: 'CN', value: legacy ? 'EDIEL CA v2' : 'EDIEL CA v3' },
  ]
  function signed(serial: string, signer = keys, legacy = false, start = -1, end = 730) {
    const ca = serial === '01'
    const cert = forge.pki.createCertificate()
    cert.publicKey = ca ? keys.publicKey : other.publicKey
    cert.serialNumber = serial
    cert.validity.notBefore = new Date(Date.now() + start * day)
    cert.validity.notAfter = new Date(Date.now() + end * day)
    cert.setIssuer(name(legacy))
    cert.setSubject(ca ? name(false) : [{ shortName: 'CN', value: 'Synthetic inventory leaf' }])
    cert.setExtensions([{ name: 'basicConstraints', cA: ca }, { name: 'keyUsage', critical: true, keyCertSign: ca, cRLSign: ca, keyEncipherment: !ca }])
    cert.sign(signer.privateKey, forge.md.sha256.create())
    return new X509Certificate(forge.pki.certificateToPem(cert))
  }
  const root = signed('01', keys, false, -365, 3650)
  for(let n=0;n<11;n++){
    real.push(signed((40+n).toString()))
    past.push(signed((60+n).toString(),other,true,-8,-1))
  }
  first = signed('02')
  second = signed('03')
  third = signed('08')
  oldExpired = signed('09',other,true,-8,-1)
  wrong = signed('04', other)
  old = signed('05', other, true)
  expired = signed('06', keys, false, -10, -1)
  future = signed('07', keys, false, 1, 5)
  candidate = {
    version: 'v3', certificatePem: root.toString(), rootDerBase64: root.raw.toString('base64'), sha256: sha(root),
    subject: root.subject, issuer: root.issuer, validFrom: new Date(root.validFrom).toISOString(),
    validTo: new Date(root.validTo).toISOString(), source: 'synthetic', crlUrl: 'synthetic', crlSha256: 'a'.repeat(64),
    crlThisUpdate: new Date(Date.now() - day).toISOString(), crlNextUpdate: new Date(Date.now() + day).toISOString(),
  }
}, 60_000)

function item(n: number, actor: number, cert: X509Certificate) {
  return { id: id(n), actor_id: id(actor), ediel_id: String(98000 + actor), environment: 'production',
    purpose: 'encryption', certificate_type: 'smime', status: 'valid', raw_certificate_pem: cert.toString(), issuer: cert.issuer,
    fingerprint_sha256: sha(cert).toUpperCase(), valid_from: cert.validFrom, valid_to: cert.validTo }
}

let page: (table: string, offset: number, response: { data: Row[]; error: unknown; count: number | null }) => void
beforeEach(() => {
  rows = {
    [actors]: [1, 2].map(n => ({ platform_market_actor_id: id(n), ediel_id: String(98000 + n), has_grid_owner_role: true,
      is_electricity_grid_owner_scope: true, is_gas_actor: false, is_dummy_or_test_actor: false })),
    [ids]: [1, 2].map(n => ({ id: id(n + 10), actor_id: id(n), identifier_type: 'EdielId', identifier_value: String(98000 + n) })),
    [inventory]: [item(21, 1, first), item(22, 2, second)],
  }
  passes = 0
  columns = []
  page = () => {}
  from.mockReset().mockImplementation((table: string) => {
    let eligible = rows[table]
    const q = {
      select: (names: string, params: unknown) => {
        expect(params).toEqual({ count: 'exact' })
        columns.push(...names.split(','))
        return q
      },
      eq: () => q, or: () => q,
      not: (field: string, operator: string, value: string) => {
        expect([table, field, operator, value]).toEqual([actors, 'ediel_id', 'in', '(91100,91109,91999,65999,123456)'])
        const excluded = value.slice(1, -1).split(',')
        eligible = eligible.filter(row => row[field] != null && !excluded.includes(String(row[field])))
        return q
      },
      order: (key: string) => {
        expect(key).toBe(table === actors ? 'platform_market_actor_id' : 'id')
        return q
      },
      range: async (start: number) => {
        if (table === actors && !start) passes++
        // Emulate an API imposing a shorter page than requested.
        const response = { data: eligible.slice(start, start + 1), count: eligible.length, error: null }
        page(table, start, response)
        return response
      },
    }
    return q
  })
})
import { renderToStaticMarkup } from 'react-dom/server'
import IssuerPanel from '@/app/admin/ediel/certificate-trust/platform/IssuerPanel'
import { platformIssuerOverview } from '@/lib/ediel/security/issuerReview'
import { approveIssuerAction } from '@/app/admin/ediel/certificate-trust/platform/issuer-actions'
const real:X509Certificate[]=[], past:X509Certificate[]=[]
let oldExpired:X509Certificate
const {p12,all,one,access,rpc,refresh}=vi.hoisted(()=>({
  p12:vi.fn(),all:vi.fn(),one:vi.fn(),access:vi.fn(),rpc:vi.fn(),refresh:vi.fn(),
}))
vi.mock('@/lib/ediel/security/issuerP12Evidence',()=>({readIssuerP12Evidence:p12}))
vi.mock('@/lib/ediel/security/issuerCandidates',()=>({readEdielIssuerCandidate:one,readEdielIssuerCandidates:all}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:access,requirePlatformAdminAccess:access}))
vi.mock('next/cache',()=>({revalidatePath:refresh}))
const actor='10000000-0000-4000-8000-000000000033'
const history='ediel_list_ca_root_decisions_v1'
const writes=()=>rpc.mock.calls.filter(([name])=>name!==history)
const render=async()=>renderToStaticMarkup(await IssuerPanel())
async function displayed() {
  const overview=await platformIssuerOverview(actor)
  const {reviewId,original}=overview[0].issuer!
  expect(original).toMatchObject({count:11,heldCopies:22})
  return {reviewId,confirmed:true,fingerprint:candidate.sha256,source:original!.source}
}
let meta:Map<unknown,Record<string,unknown>>
function matches(have:unknown,want:unknown):boolean {
  if(typeof want!=='object'||want===null)return have===want
  return !!have && Object.entries(want).every(([k,v])=>matches((have as Row)[k],v))
}
beforeEach(()=>{
  vi.clearAllMocks()
  access.mockResolvedValue({userId:actor,roles:['super_admin']})
  all.mockResolvedValue([{ok:true,version:'v3',candidate},{ok:false,version:'v2'}])
  one.mockResolvedValue(candidate)
  p12.mockResolvedValue(candidate)
  rpc.mockImplementation(async(name:string,a:Record<string,string>)=>{
    if(name===history) return {data:[]}
    return {data:{decisionId:'10000000-0000-4000-8000-000000000034',sourceReference:a.p_source_reference,
      version:'v3',environment:'production',verifiedBy:a.p_actor_user_id,verifiedAt:a.p_verified_at,approvedAt:a.p_verified_at,
      validFrom:candidate.validFrom,validTo:candidate.validTo,rootSha256:candidate.sha256,revokedAt:null,revokedBy:null,revocationReason:null}}
  })
  rows[actors]=Array.from({length:11},(_,n)=>({...rows[actors][0],platform_market_actor_id:id(n+1),ediel_id:String(98001+n)}))
  rows[ids]=Array.from({length:32},(_,n)=>({...rows[ids][0],id:id(50+n),actor_id:id(n+1),identifier_value:String(98001+n),is_verified:true,valid_from:null,valid_to:null}))
  rows[inventory]=[]
  meta=new Map()
  for(let n=0;n<22;n++){
    const current=n<11, cert=current?real[n]:past[n-11], owner=n%11+1
    for(const copy of [false,true]){
      const who=copy?12+(n%21):owner
      const record={...item(101+2*n+Number(copy),who,cert),ediel_id:String(98000+owner),updated_at:'2026-12-21T00:00:00Z',
        serial_number:cert.serialNumber,source:'expisoft_ldap',status:current?'valid':'expired'}
      rows[inventory].push(record)
      const route={environment:'production',company_id:null,actor_id:id(who),ediel_id:String(98000+who)}
      meta.set(record.id,!copy && current ? {source:'manual_or_scheduled_expisoft_lookup',route}
        : {source:'directory_cache_sync',route,cacheDiagnostics:{edifactPartyId:record.ediel_id}})
    }
  }
  const base=from.getMockImplementation()!
  from.mockImplementation((t:string)=>{
    const q=base(t)
    const select=q.select
    q.select=(fields:string,params:unknown)=>{
      if(fields!=='id') return select(fields,params)
      const cond:Row={}, absent:string[]=[], objects:Row[]=[]
      const chain={
        eq(k:string,v:string){cond[k]=v;return chain},
        contains(k:string,v:Row){expect(k).toBe('metadata');objects.push(v);return chain},
        is(k:string,v:null){expect(v).toBeNull();absent.push(k.slice('metadata->'.length));return chain},
        then(done:(item:unknown)=>void){
          const data=rows[t].filter(r=>matches(r,cond)&&objects.every(obj=>matches(meta.get(r.id),obj))&&
            absent.every(key=>!(key in meta.get(r.id)!))).map(({id})=>({id}))
          done({count:data.length,data,error:null})
        }}
      return chain
    }
    return q
  })
})
it('visar 11 oberoende nuvarande v3-blad samt 22 äldre kopior för 21 andra aktörer, utan överföring',async()=>{
  const baseline=JSON.stringify([rows,[...meta]])
  expect(new Set(rows[inventory].filter((_,i)=>i%2).map(x=>x.actor_id)).size).toBe(21)
  const html=await render()
  expect(html).toContain('11 certifikatkopplingar för nätägare')
  expect(html).toContain('22 äldre kopior är kopplade till fel aktör.')
  expect(html).toContain('De ingår inte i antalet ovan.')
  expect(html).toContain('Godkännandet gäller bara utfärdaren. Felkopplingen kvarstår.')
  expect(html).toContain('Expisoft AB, offentlig rot i validerad P12 för 21660, Ediel 24.A rev 7 A.4.2')
  expect(html).toContain('Godkänn utfärdaren för alla bolag')
  expect(html.match(/Godkänn utfärdaren/g)).toHaveLength(1)
  expect(html).not.toContain('BEGIN CERTIFICATE')
  expect(html).not.toContain(id(12))
  expect(html).not.toContain(sha(real[0]))
  expect(writes()).toHaveLength(0)
  const request=await displayed()
  expect(await approveIssuerAction({...request,confirmed:false})).toEqual({ok:false})
  expect(await approveIssuerAction({...request,actorId:id(12)})).toEqual({ok:false})
  expect(writes()).toHaveLength(0)
  expect(await approveIssuerAction(request)).toEqual({ok:true})
  expect(writes()).toHaveLength(1)
  expect(writes()[0][0]).toBe('ediel_record_ca_root_decision_v1')
  expect(writes()[0][1].p_actor_user_id).toBe(actor)
  expect(writes()[0][1].p_candidates).toHaveLength(1)
  expect(writes()[0][1].p_candidates[0].sha256).toBe(candidate.sha256)
  expect(JSON.stringify(writes())).not.toContain(id(12))
  expect(JSON.stringify([rows,[...meta]])).toBe(baseline)
})
it.each(['källa','källa på nytt','kontrollsumma','id','original','samma ägare','ny skrivare','P12'])('utesluter äldre flik och nytt godkännande vid oklart bevis %s',async mode=>{
  const request=await displayed()
  const original=rows[inventory][0], copy=rows[inventory][1]
  if(mode==='källa')meta.delete(copy.id)
  if(mode==='källa på nytt')meta.get(original.id)!.source='unknown'
  if(mode==='kontrollsumma')copy.fingerprint_sha256=sha(real[2])
  if(mode==='id')rows[ids][11].identifier_value='98001'
  if(mode==='original')rows[inventory].shift()
  if(mode==='samma ägare')copy.actor_id=original.actor_id
  if(mode==='ny skrivare')meta.get(copy.id)!.ownerEdielId=copy.ediel_id
  if(mode==='P12')p12.mockResolvedValue(null)
  const html=await render()
  expect(html).toContain('Stopp.')
  expect(html).not.toMatch(/Godkänn utfärdaren|22 äldre|certifikatkopplingar för nätägare/)
  expect(await approveIssuerAction(request)).toEqual({ok:false})
  expect(writes()).toHaveLength(0)
})
it('omprövar underlaget även med samma antal och samma ägare',async()=>{
  const prior=await displayed()
  rows[inventory][1].updated_at='2026-12-21T01:00:00Z'
  const fresh=await displayed()
  expect(fresh.reviewId).not.toBe(prior.reviewId)
  expect(await approveIssuerAction(prior)).toEqual({ok:false})
  expect(writes()).toHaveLength(0)
  expect(await approveIssuerAction(fresh)).toEqual({ok:true})
  expect(writes()).toHaveLength(1)
})
it('ett bolags ombud kan inte ta över ärendet från superadmin',async()=>{
  const request=await displayed()
  const initial=rpc.mock.calls.length
  access.mockResolvedValue({userId:'10000000-0000-4000-8000-000000000044',roles:['company_admin'],isPlatformAdmin:false})
  expect(await render()).toBe('')
  expect(await approveIssuerAction(request)).toEqual({ok:false})
  expect(rpc.mock.calls).toHaveLength(initial)
  expect(writes()).toHaveLength(0)
})

it.each([0,10,11,31])('kontrollerar både ägare och kopieaktör %i och binder giltiga datum vid ny granskning',async index=>{
  expect(rows[ids]).toHaveLength(32)
  expect(rows[ids].every(row=>row.is_verified===true && row.valid_from===null && row.valid_to===null)).toBe(true)
  const request=await displayed()
  const original=rows[ids][index]
  for(const delta of [{is_verified:false},{is_verified:undefined},{valid_from:'2999-01-01'},{valid_to:'1900-01-01'},
    {valid_to:'2025-02-29'},{valid_from:undefined}]){
    rows[ids][index]={...original,...delta}
    const html=await render()
    expect(html).toContain('Stopp.')
    expect(html).not.toMatch(/Godkänn utfärdaren|22 äldre|certifikatkopplingar för nätägare/)
    expect(await approveIssuerAction(request)).toEqual({ok:false})
    expect(writes()).toHaveLength(0)
  }
  rows[ids][index]={...original,valid_from:'2000-01-01',valid_to:'2999-01-01'}
  const revised=await displayed()
  expect(revised.reviewId).not.toBe(request.reviewId)
  expect(await approveIssuerAction(request)).toEqual({ok:false})
  expect(writes()).toHaveLength(0)
  expect(await approveIssuerAction(revised)).toEqual({ok:true})
  expect(writes()).toHaveLength(1)
})
it('ändrad verifiering mellan de två läsningarna stoppar visning och klick',async()=>{
  const request=await displayed()
  passes=0
  page=(table,offset,response)=>{
    if(table===ids && offset===31 && passes%2===0) response.data=[{...rows[ids][31],is_verified:false}]
  }
  const html=await render()
  expect(html).toContain('Stopp.')
  expect(html).not.toMatch(/Godkänn utfärdaren|22 äldre/)
  expect(await approveIssuerAction(request)).toEqual({ok:false})
  expect(writes()).toHaveLength(0)
})
