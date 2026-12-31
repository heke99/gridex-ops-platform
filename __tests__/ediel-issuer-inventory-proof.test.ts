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
const proof = () => readV3InventoryProof(candidate)
it.each(['91100', '91109', '91999', '65999', '123456'])('excludes technical id %s even with an EL role and shared public leaf', async technicalId => {
  const initial = await proof()
  expect(initial?.count).toBe(2)
  rows[actors].push({ ...rows[actors][0], platform_market_actor_id: id(3), ediel_id: technicalId })
  rows[ids].push({ ...rows[ids][0], id: id(13), actor_id: id(3), identifier_value: technicalId })
  const portal = { ...item(23, 3, first), ediel_id: technicalId }
  rows[inventory].push(portal)
  expect(await proof()).toEqual(initial)
  // No fallback from the excluded actor, even if its fingerprint matches.
  rows[inventory] = [portal]
  expect(await proof()).toBeNull()
  rows[inventory] = [item(21, 1, first), { ...portal, ediel_id: '98002' }]
  expect(await proof()).toBeNull()
})
it.each(['91100', '91109', '91999', '65999', '123456'])('rejects a response leaking excluded id %s without a leaf', async technicalId => {
  rows[inventory].pop()
  page = (t, start, result) => {
    if (t === actors && start === 1) result.data = [{ ...rows[actors][1], ediel_id: technicalId }]
  }
  expect(await proof()).toBeNull()
  expect(from.mock.calls.map(args => args[0])).toEqual([actors, actors])
})
it('counts all v3 relations, including renewal and a shared key only if independently recorded for both actors', async () => {
  const initial = await proof()
  expect(initial).toEqual({ count: 2, digest: expect.stringMatching(/^[a-f0-9]{64}$/) })
  expect(passes).toBe(2)
  expect(columns.join(',')).not.toMatch(/secret|metadata|address|mail|private|subject|name|\*/)
  rows[inventory].push(item(23, 1, second))
  const next = await proof()
  expect(next?.count).toBe(3)
  expect(next?.digest).not.toBe(initial?.digest)
  expect(await proof()).toEqual(next)
})
it('omits v2, other actors, expired and future DER even when stored as valid', async () => {
  const initial = await proof()
  rows[inventory].push(item(23, 2, old), item(24, 2, expired), item(25, 2, future), item(26, 3, first))
  expect(await proof()).toEqual(initial)
  rows[inventory] = rows[inventory].slice(2)
  expect(await proof()).toBeNull()
})
function emptyReceipt(n: number) {
  return { id: id(n), actor_id: id(1), ediel_id: '98001', environment: 'production', purpose: 'encryption',
    certificate_type: 'unknown', status: 'missing', raw_certificate_pem: null, fingerprint_sha256: null,
    valid_from: null, valid_to: null, issuer: null }
}
it('ignores only empty lookup receipts and never counts a receipt as a leaf, including without v2', async () => {
  const initial = await proof()
  expect(initial?.count).toBe(2)
  const receipts = Array.from({ length: 172 }, (_, i) => emptyReceipt(23 + i))
  rows[inventory].push(...receipts)
  expect(await proof()).toEqual(initial)
  rows[inventory] = receipts
  expect(await proof()).toBeNull()
  rows[inventory].push(item(195, 1, old))
  expect(await proof()).toBeNull()
})
it.each([
  { status: 'unknown' }, { certificate_type: 'smime' }, { raw_certificate_pem: '' },
  { fingerprint_sha256: '' }, { issuer: '' }, { valid_from: '' }, { valid_to: '' },
  { issuer: 'EDIEL CA v2' }, { issuer: 'EDIEL CA v3' }, { issuer: undefined },
])('holds a partial receipt, including empty strings or missing columns %#', async change => {
  rows[inventory].push({ ...emptyReceipt(23), ...change })
  expect(await proof()).toBeNull()
})
it('does not drop a v3 leaf disguised as a receipt or require an active v2 leaf', async () => {
  const initial = await proof()
  rows[inventory].push({ ...item(23, 1, old), status: 'invalid' })
  expect(await proof()).toEqual(initial)
  for (const cert of [second, old, expired, future]) {
    rows[inventory].push({ ...emptyReceipt(24), raw_certificate_pem: cert.toString() })
    expect(await proof()).toBeNull()
    rows[inventory].pop()
  }
})
it('requires a real issuer signature, not just matching names and a recomputed hash', async () => {
  rows[inventory][1] = item(22, 2, wrong)
  expect(await proof()).toBeNull()
})
it.each([
  { version: 'v2' }, { sha256: '0'.repeat(64) }, { rootDerBase64: 'other' }, { certificatePem: 'bad' },
  { validTo: '1999-01-01' }, { issuer: 'other' },
] as const)('rejects a changed candidate %# before reading inventory', async change => {
  expect(await readV3InventoryProof({ ...candidate, ...change })).toBeNull()
  expect(from).not.toHaveBeenCalled()
})
it.each([
  { actor_id: null }, { actor_id: id(1) }, { ediel_id: '98001' }, { ediel_id: null },
  { raw_certificate_pem: null }, { raw_certificate_pem: 'unreadable' }, { valid_to: '1999-01-01' },
  { fingerprint_sha256: null }, { fingerprint_sha256: '0'.repeat(64) }, { environment: 'test' },
  { purpose: 'signing' }, { status: 'mismatch' }, { certificate_type: 'unknown' },
])('holds the whole inventory for an inconsistent second relation %#', async change => {
  Object.assign(rows[inventory][1], change)
  expect(await proof()).toBeNull()
})
it('rejects duplicate leaf associations, duplicate identifiers and concatenated PEM', async () => {
  rows[inventory].push(item(23, 1, first))
  expect(await proof()).toBeNull()
  rows[inventory].pop()
  rows[ids].push({ ...rows[ids][0], id: id(13), actor_id: id(3) })
  expect(await proof()).toBeNull()
  rows[ids].pop()
  rows[inventory][1].raw_certificate_pem = second.toString() + first.toString()
  expect(await proof()).toBeNull()
})
it.each([actors, ids, inventory])('holds missing, truncated, conflicting or unreadable %s', async table => {
  for (const change of [{ count: null }, { count: 1 }, { data: [] }, { data: [rows[table][0]] }, { error: Error('hidden') }]) {
    page = (t, start, result) => { if (t === table && start === 1) Object.assign(result, change) }
    expect(await proof()).toBeNull()
  }
  rows[table] = []
  expect(await proof()).toBeNull()
})
it('holds a new relation observed on re-read even with unchanged count', async () => {
  page = (t, start, result) => { if (t === inventory && start === 1 && passes === 2) result.data = [item(22, 2, first)] }
  expect(await proof()).toBeNull()
})

const outsider = () => ({
 id:id(13), actor_id:id(3), identifier_type:'EdielId', identifier_value:'98003'
})
it.each(['expired v3','active v2','active v3'] as const)('checks a non-owner mismatch before eligibility for %s',async generation=>{
 const leaf=generation==='expired v3'?expired:generation==='active v2'?old:third
 const actor=outsider()
 rows[ids].push(actor)
 expect(rows[actors].some(x=>x.platform_market_actor_id===actor.actor_id)).toBe(false)
 expect(rows[ids].filter(x=>x.actor_id===actor.actor_id)).toEqual([actor])
 expect(rows[ids].filter(x=>x.identifier_value===actor.identifier_value)).toEqual([actor])
 const base=await proof()
 expect(base?.count).toBe(2)
 const other=item(23,3,leaf)
 expect(other.ediel_id).toBe(actor.identifier_value)
 expect(Date.parse(other.valid_to)>Date.now()).toBe(generation!=='expired v3')
 expect(other.issuer.endsWith(generation==='active v2'?'EDIEL CA v2':'EDIEL CA v3')).toBe(true)
 rows[inventory].push(other)
 expect(await proof()).toEqual(base)
 const bad={...other,ediel_id:'98002'}
 rows[inventory][2]=bad
 const before=passes
 expect(await proof()).toBeNull()
 expect(passes-before).toBe(1)
 rows[inventory][2]=other
 expect(await proof()).toEqual(base)
 // If a non-owner is the only row, matching the non-owner id still cannot contribute.
 rows[inventory]=[other]
 expect(await proof()).toBeNull()
})
it('a second actor claiming the same identifier holds the otherwise independently valid grid owner',async()=>{
 rows[ids].push(outsider())
 expect((await proof())?.count).toBe(2)
 rows[ids][2].identifier_value='98002'
 expect(await proof()).toBeNull()
 rows[ids][2].identifier_value=' 98002 '
 expect(await proof()).toBeNull()
 rows[ids][2]=outsider()
 expect((await proof())?.count).toBe(2)
})
it('neither a shared public key nor another owner gives permission to borrow an id',async()=>{
 rows[ids].push(outsider())
 const before=await proof()
 rows[inventory].push(item(23,3,second))
 expect(await proof()).toEqual(before)
 rows[inventory][2].ediel_id='98002'
 expect(await proof()).toBeNull()
 rows[inventory][2]=item(23,1,second)
 expect((await proof())?.count).toBe(3)
 rows[inventory][2].ediel_id='98002'
 expect(await proof()).toBeNull()
})
it('an identity conflict introduced only on the second read fails closed',async()=>{
 rows[ids].push(outsider());rows[inventory].push(item(23,3,third))
 page=(table,offset,result)=>{
  if(table===inventory && offset===2 && passes===2)result.data=[{...item(23,3,third),ediel_id:'98001'}]
 }
 expect(await proof()).toBeNull()
 expect(passes).toBe(2)
})
let oldExpired:X509Certificate
function cached(leaf=second,status='valid', n=3, receiver=2) {
  const basis = { updated_at:'2026-12-21T00:00:00Z',serial_number:leaf.serialNumber,source:'expisoft_ldap',status }
  if(leaf===second)Object.assign(rows[inventory][1],basis)
  else if (!rows[inventory].some(x=>x.serial_number===leaf.serialNumber))rows[inventory].push({...item(20+receiver+50,receiver,leaf),...basis})
  const copy = { ...item(100+n,n,leaf),...basis,ediel_id:String(98000+receiver) }
  rows[ids].push({...outsider(),id:id(1000+n),actor_id:id(n),identifier_value:String(98000+n)})
  for (const identifier of rows[ids]) Object.assign(identifier, {is_verified:true,valid_from:null,valid_to:null})
  rows[inventory].push(copy)
  rows[inventory].sort((a,b)=>String(a.id).localeCompare(String(b.id)))
  return copy
}
function origin(mode='ok'){
 const base=from.getMockImplementation()!
 from.mockImplementation((t:string)=>{
   const q=base(t)
   const select=q.select
   q.select=(fields:string,params:unknown)=>{
    if(fields!=='id')return select(fields,params)
    expect(t).toBe(inventory)
    expect(params).toEqual({count:'exact'})
    const conditions=new Map<string,unknown>()
    const requirements:Record<string,unknown>[]=[]
    const absent:string[]=[]
    const chain={eq(k:string,v:string){conditions.set(k,v);return chain},
      contains(field:string,v:Record<string,unknown>){expect(field).toBe('metadata');requirements.push(v);return chain},
      is(key:string, value:null){ expect(value).toBeNull();absent.push(key);return chain},
      then(done:(result:unknown)=>void,reject:(err:unknown)=>void){
        try {
          const key=conditions.get('id')
          const row=rows[inventory].find(v=>v.id===key)!
          expect(row).toMatchObject(Object.fromEntries(conditions))
          const party=rows[ids].find(r=>r.actor_id===row.actor_id)?.identifier_value
          const path = requirements[0].source
          const route = {actor_id:row.actor_id,ediel_id:party,company_id:null,environment:'production'}
          expect(requirements[0]).toEqual({source:path,route})
          if (path==='directory_cache_sync') {
            expect(requirements[1]).toEqual({cacheDiagnostics:{edifactPartyId:row.ediel_id}})
            expect(absent).toEqual(['metadata->ownerEdielId','metadata->routeId'])
          } else {
            expect(path).toBe('manual_or_scheduled_expisoft_lookup')
            expect(party).toBe(row.ediel_id)
            expect(absent).toEqual(['metadata->ownerEdielId','metadata->routeId','metadata->cacheDiagnostics'])
          }
          if (party===row.ediel_id && (mode==='directory'||(mode==='swapped'&&passes>1)) && path!=='directory_cache_sync') {
            done({count:0,data:[],error:null});return
          }
          const data=[{id:key}]
          if(mode==='missing'||(mode==='second'&&passes>1))data.pop()
          if(mode==='duplicate')data.push(data[0])
          if(mode==='substitution')data[0]={id:id(999)}
          if(mode==='extra')Object.assign(data[0],{detail:'unexpected'})
          done({count:mode==='incomplete'?null:1,data,error:mode==='failed'?{}:null})
        } catch(e) {reject(e)}
      }}
    return chain
   }
   return q
 })
}
it('corroborates only exact known copies and binds them to both reads',async()=>{
 const original=await proof()
 const copy=cached()
 origin()
 const one=await proof()
 expect(one).toEqual({count:2,heldCopies:1,digest:expect.stringMatching(/^[a-f0-9]{64}$/)})
 expect(one?.digest).not.toBe(original?.digest)
 copy.raw_certificate_pem=second.toString().replaceAll('\n','\r\n')
 expect(await proof()).toEqual(one)
 for(let n=4;n<=24;n++)cached(oldExpired,'expired',n)
 const many=await proof()
 expect(many).toMatchObject({count:2,heldCopies:22})
 expect(many?.digest).not.toBe(one?.digest)
 rows[inventory].pop()
 expect((await proof())?.digest).not.toBe(many?.digest)
})
it.each(['swapped','second','failed','duplicate','substitution','incomplete','missing','extra'])('holds unconfirmed cache origin %s',async mode=>{
 cached();origin(mode);expect(await proof()).toBeNull()
})
it.each([{actor_id:null},{serial_number:'88'},{source:'manual'},{valid_to:null},{issuer:'wrong'},
 {fingerprint_sha256:'a'.repeat(64)},{raw_certificate_pem:null},{status:'invalid'},{status:'expires_soon'}])('holds non-identical copies %#',async delta=>{
 const row=cached();Object.assign(row,delta);origin();expect(await proof()).toBeNull()
})
it('never counts a copy with no independently verified owner or wrong issuer signature',async()=>{
 cached();origin()
 rows[inventory].splice(1,1)
 expect(await proof()).toBeNull()
})
it('stops both matching rows when signed by a different key',async()=>{
 cached(wrong);origin();expect(await proof()).toBeNull()
})
it('rejects duplicate cache origins and parsed identifiers assigned to a second actor',async()=>{
 const row=cached();origin()
 rows[inventory].push({...row,id:id(401)})
 expect(await proof()).toBeNull()
 rows[inventory].pop();rows[ids].push({...outsider(),actor_id:id(819),id:id(1020)})
 expect(await proof()).toBeNull()
})
it.each([[false,'expired'],[true,'valid']] as const)('rejects ambiguous legacy status %s',async (older,status)=>{
 cached(older?oldExpired:old,status);origin();expect(await proof()).toBeNull()
})
it('binds changes in the independent and duplicate rows to both reads',async()=>{
 cached();origin()
 expect(await proof()).toMatchObject({count:2,heldCopies:1})
 for (const n of [1,2]) {
   passes=0
   page=(table,offset,result)=>{
     if(table===inventory && offset===n && passes===2)result.data=[{...rows[inventory][n],updated_at:'2026-12-24T11:00:00Z'}]
   }
   expect(await proof()).toBeNull()
 }
})
it('recognizes independent cache evidence but rejects extra historical owner rows even with a colon digest',async()=>{
 cached(oldExpired,'expired');origin('directory')
 expect(await proof()).toMatchObject({count:2,heldCopies:1})
 const row=rows[inventory].find(x=>x.serial_number===oldExpired.serialNumber)!
 rows[inventory].push({...row,id:id(201),fingerprint_sha256:sha(oldExpired).match(/../g)!.join(':')})
 expect(await proof()).toBeNull()
})
it.each([1,2])('requires verified current identities for both parties, row %i',async index=>{
 cached();origin()
 const row=rows[ids][index]
 expect(await proof()).toMatchObject({count:2,heldCopies:1})
 for (const change of [{is_verified:false},{is_verified:undefined},{valid_from:'2999-02-01'},{valid_to:'1900-08-22'},
   {valid_to:'2026-02-30'},{valid_from:undefined}]) {
   rows[ids][index]={...row,...change}
   expect(await proof()).toBeNull()
 }
 rows[ids][index]=row
 const original=await proof()
 rows[ids][index]={...row,valid_from:'2000-01-01',valid_to:'2999-01-01'}
 const revised=await proof()
 expect(revised?.count).toBe(2)
 expect(revised?.digest).not.toBe(original?.digest)
})
