import { createHash, X509Certificate } from 'node:crypto'
import forge from 'node-forge'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { EdielIssuerCandidate } from '@/lib/ediel/security/issuerCandidates'
import { readV3InventoryProof } from '@/lib/ediel/security/issuerInventoryProof'

const from = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from } }))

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
  first = signed('02')
  second = signed('03')
  third = signed('08')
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
const proof = () => readV3InventoryProof(candidate)

const outsider = () => ({
 id:id(13), actor_id:id(3), identifier_type:'EdielId', identifier_value:'98003'
})
import * as base from '@/lib/ediel/security/base'
import * as proposed from '@/lib/ediel/security/proposed'
const {lookup,tenant} = vi.hoisted(()=>({lookup:vi.fn(),tenant:vi.fn()}))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory',()=>({fetchReceiverCertificatesFromExpisoft:lookup}))
vi.mock('@/lib/ediel/security/recipientRevocations',()=>({recipientRevocationRemembered:async()=>false}))
vi.mock('@/lib/supabase/tenantDb',()=>({tenantDb:tenant}))
const companyId=id(49)
const recipient='ediel_certificates'
const cache='ediel_certificate_directory_cache'
const input=(receiverEdielId:string)=>({companyId,receiverEdielId,receiverSubaddress:null,routeCertificateId:null,smtpEmail:receiverEdielId+'@synthetic.invalid'})
const failures:string[]=[]
beforeEach(()=>{
 rows[recipient]=[]
 rows[cache]=[]
 rows[ids].push(outsider())
 lookup.mockReset().mockResolvedValue({certificatesFound:0})
 tenant.mockReset().mockImplementation((owner:string)=>{
   if(owner!==companyId) failures.push('wrong company')
   return {unscoped:()=>({from:(table:string)=>{
     if(![inventory,ids,cache,recipient].includes(table))failures.push('unexpected table '+table)
     let data=rows[table],size=0,names:string[]=[]
     function filter(f:(r:Row)=>boolean){data=data.filter(f);return q}
     const q={
       select:(fields:string,opts?:any)=>{names=fields.split(',');if(table!==recipient&&opts?.count!=='exact')failures.push('count');return q},
       limit:(n:number)=>{size=n;return q},
       or:(v:string)=>{
         if(v!=='company_id.eq.'+companyId+',and(company_id.is.null,scope.eq.platform_shared)')failures.push('scope')
         return filter(r=>r.company_id===companyId||(r.company_id===null&&r.scope==='platform_shared'))
       },
       not:(key:string,op:string,v:string)=>{if(op!=='in')failures.push(op);return filter(r=>r[key]!=null&&!v.slice(1,-1).split(',').includes(String(r[key])))},
       in:(key:string,vs:unknown[])=>filter(r=>vs.includes(r[key])),
       is:(key:string,v:unknown)=>filter(r=>r[key]===v),
       eq:(key:string,v:unknown)=>filter(r=>r[key]===v),
       ilike:(key:string,v:string)=>filter(r=>String(r[key]).toLowerCase()===v.toLowerCase()),
       then:(resolve:any)=>resolve({data:data.slice(0,size).map(r=>Object.fromEntries(names.map(k=>[k,r[k]??null]))),count:data.length,error:null})
     }
     return q
   }})}
 })
})
const decision=async (m:typeof base|typeof proposed)=>{
 const values=[]
 for(const key of ['98002','98003']){
   const i=input(key)
   expect(m.missingRecipientCertificatePlaintextApplies({environment:'production',messageFamily:'PRODAT',hasTransportException:false,hasControlledBinding:false,certificatePresent:false})).toBe(true)
   values.push(await m.recipientPlaintextDecision(i))
 }
 expect(failures).toEqual([])
 return values.join('/')
}
const plain='plaintext/plaintext',held='held/held'
it.each(['expired v3','active v2','active v3'])('pre vs post quarantine and absence rule %s',async generation=>{
 const leaf=generation==='expired v3'?expired:generation==='active v2'?old:third
 const bad={...item(23,3,leaf),ediel_id:'98002',status:generation==='expired v3'?'expired':'valid'}
 const quarantined={...bad,ediel_id:null,status:'mismatch',metadata:{previous_ediel_id:bad.ediel_id}}
 // Match PostgREST projection: issuerInventoryProof does not request metadata.
 page=(table,_offset,response)=>{if(table===inventory)response.data=response.data.map(({metadata:_,...selected})=>selected)}
 for(const other of [false,true]){
   rows[inventory]=[item(21,1,first),...(other?[item(22,2,second)]:[])]
   const clean=await proof()
   expect(clean?.count).toBe(other?2:1)
   rows[inventory].push(bad)
   expect(await proof()).toBeNull()
   expect(await decision(base)).toBe(plain)
   expect(await decision(proposed)).toBe(generation!=='expired v3'?held:other?'held/plaintext':plain)
   rows[inventory][rows[inventory].length-1]={...bad,status:'mismatch'}
   expect(await proof()).toBeNull()
   expect(await decision(proposed)).toBe(held)
   rows[inventory][rows[inventory].length-1]=quarantined
   expect(await proof()).toEqual(clean)
   expect(await decision(base)).toBe(plain)
   expect(await decision(proposed)).toBe(other?held:'plaintext/held')
 }
 rows[inventory]=[quarantined]
 expect(await proof()).toBeNull()
})
it('ongoing pair: directory controls and held route when reference exists',async()=>{
 rows[inventory]=[item(21,1,first),{...item(23,3,third),ediel_id:null,status:'mismatch'}]
 for (const m of [base,proposed]){
   lookup.mockRejectedValue(new Error('offline'))
   expect(await decision(m)).toBe('directory_unavailable/directory_unavailable')
   lookup.mockResolvedValue({certificatesFound:1})
   expect(await decision(m)).toBe(held)
   lookup.mockResolvedValue({certificatesFound:0})
   for(const key of ['98002','98003'])expect(await m.recipientPlaintextDecision({...input(key),routeCertificateId:id(78)})).toBe('held')
 }
})
it('before and after quarantine: ended main register record does not ask directory',async()=>{
 rows[inventory]=[item(21,1,first),{...item(23,3,third),ediel_id:'98002',status:'mismatch'}]
 rows[recipient]=['98002','98003'].map((owner_ediel_id,i)=>({company_id:companyId,usage:'outbound_recipient',purpose:'encryption',id:id(i+71),status:'expired',owner_ediel_id,valid_to:expired.validTo}))
 expect(await decision(base)).toBe(plain)
 expect(await decision(proposed)).toBe(held)
 rows[inventory][1].ediel_id=null
 expect(await decision(base)).toBe(plain)
 expect(await decision(proposed)).toBe('plaintext/held')
 expect(lookup).not.toHaveBeenCalled()
})
