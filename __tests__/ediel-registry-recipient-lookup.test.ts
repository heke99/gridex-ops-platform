// Synthetic, offline TR.15. No repository certificates, service credentials or database.
import { execFileSync } from 'node:child_process'
import { randomUUID, X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { lookupPublishedRecipientDirectory, fetchReceiverCertificatesFromExpisoft } from '../lib/ediel/security/expisoftCertificateDirectory'

const {search,unbind,rpc,guard,from}=vi.hoisted(()=>({
  search:vi.fn(),unbind:vi.fn(),rpc:vi.fn(),guard:vi.fn(),from:vi.fn(),
}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:guard}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc,from}}))
vi.mock('ldapts',()=>({Client:class {search=search;unbind=unbind}}))

const actor=randomUUID(),searchId=randomUUID(),address='synthetic+ediel@example.invalid'
const choose={companyId:randomUUID(),routeId:randomUUID(),receiverEdielId:'70101'}
const scope={...choose,actorId:randomUUID(),ownerId:randomUUID(),planId:randomUUID(),
  wire:'a'.repeat(64),address,subaddress:'SCH',
  roots:[{version:'v3',decisionId:randomUUID(),rootSha256:'c'.repeat(64)}]}
const login={companyId:choose.companyId,userId:actor,isAdmin:true,isPlatformAdmin:true}
const lookup='ediel_registry_recipient_lookup_v1'
const claim='gridex_ediel_directory_search_claim_v1'
const complete='gridex_ediel_directory_search_complete_v1'
const read='gridex_ediel_directory_search_answer_v1'
const flags={approved:false,sendAuthorized:false,registered:false}
const held={...flags,status:'held'}
let first:Buffer,second:Buffer,foreign:Buffer
const leaf=(email:string)=>new X509Certificate(execFileSync('openssl',[
  'req','-new','-newkey','rsa:2048','-x509','-days','1','-nodes','-keyout','/dev/null',
  '-subj','/CN=Synthetic','-addext','subjectAltName=email:'+email,'-addext','basicConstraints=critical,CA:FALSE',
],{stdio:['ignore','pipe','pipe'],timeout:15_000})).raw
beforeAll(()=>{
  first=leaf(address)
  second=leaf(address)
  foreign=leaf('other@example.invalid')
},45_000)
function entry(values:unknown) {
  return {mail:address,'userCertificate':[],'userSMIMECertificate':[],'userSMIMECertificate;binary':[],
    'userCertificate;binary':values}
}
const result=(data:unknown)=>({data,error:null})
const found=(certs:Buffer[])=>({searchId,searchedAt:new Date().toISOString(),result:certs.length?'found':'not_found',
  certificates:certs.map(c=>c.toString('base64'))})
const opened=()=>({scope,answer:{search:true,searchId}})
beforeEach(()=>{
  vi.resetAllMocks()
  guard.mockResolvedValue(login)
  from.mockImplementation(()=>{throw Error('unexpected table access')})
  search.mockResolvedValue({searchEntries:[entry([first,second])],searchReferences:[]})
  unbind.mockResolvedValue(undefined)
  rpc.mockImplementation(async(name:string,args:Record<string,unknown>)=>{
    if(name===lookup) return result(args.p_existing===null?opened():{scope,answer:found([first,second])})
    if(name===complete) return result(null)
    throw Error('unexpected RPC')
  })
})
afterEach(()=>{
  vi.useRealTimers()
  expect(from).not.toHaveBeenCalled()
  const permitted=[lookup,claim,complete,read,'ediel_register_recipient_lookup_v1','ediel_registry_recipient_lookup_projection_v1']
  expect(rpc.mock.calls.every(([name])=>permitted.includes(name))).toBe(true)
  expect(rpc.mock.calls.every(([,args])=>!args.p_verified)).toBe(true)
})
it('derives only the published address, logs both DER leaves, rechecks route and never registers',async()=>{
  expect(await lookupPublishedRecipientDirectory(choose)).toEqual({...flags,status:'logged',count:2})
  expect(guard).toHaveBeenCalledTimes(2)
  expect(search).toHaveBeenCalledOnce()
  expect(search).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({filter:'(mail='+address+')',scope:'sub'}))
  expect(unbind).toHaveBeenCalledOnce()
  const common={p_actor_user_id:actor,p_company_id:choose.companyId,p_route_id:choose.routeId,p_receiver:choose.receiverEdielId}
  expect(rpc.mock.calls).toEqual([
    [lookup,{...common,p_existing:null}],
    [complete,{p_search_id:searchId,p_result:'found',p_certificates:found([first,second]).certificates}],
    [lookup,{...common,p_existing:searchId}],
  ])
})
it('reuses an address answer without opening LDAP or exposing search details',async()=>{
  rpc.mockResolvedValueOnce(result({scope,answer:{...found([first,second]),search:false}}))
  expect(await lookupPublishedRecipientDirectory(choose)).toEqual({...flags,status:'logged',count:2})
  expect(search).not.toHaveBeenCalled()
  expect(rpc).toHaveBeenCalledTimes(2)
})
it('waits for the existing hourly request instead of issuing a second search',async()=>{
  vi.useFakeTimers()
  rpc.mockResolvedValueOnce(result({scope,answer:{...found([]),result:'pending',search:false}}))
    .mockResolvedValueOnce(result(found([first,second])))
  const probe=lookupPublishedRecipientDirectory(choose)
  await vi.advanceTimersByTimeAsync(500)
  expect(await probe).toEqual({...flags,status:'logged',count:2})
  expect(search).not.toHaveBeenCalled()
  expect(rpc.mock.calls[1]).toEqual([read,{p_search_id:searchId}])
})
it('does not open a new LDAP session after an ambiguous acknowledgement',async()=>{
  rpc.mockResolvedValueOnce(result(opened())).mockRejectedValueOnce(Error('lost after completion'))
    .mockRejectedValueOnce(Error('ediel_directory_search_not_pending'))
  expect(await lookupPublishedRecipientDirectory(choose)).toEqual({...flags,status:'logged',count:2})
  expect(search).toHaveBeenCalledOnce()
  expect(rpc.mock.calls.map(([n])=>n)).toEqual([lookup,complete,complete,lookup])
})
it('holds zero entries without generating a negative usable as authority for plaintext',async()=>{
  search.mockResolvedValue({searchEntries:[],searchReferences:[]})
  rpc.mockResolvedValueOnce(result(opened())).mockResolvedValueOnce(result(null))
    .mockResolvedValueOnce(result({scope,answer:found([])}))
  expect(await lookupPublishedRecipientDirectory(choose)).toEqual({...held,reason:'no_directory_answer'})
  expect(rpc.mock.calls[1][1]).toEqual({p_search_id:searchId,p_result:'failed',p_certificates:[]})
  expect(rpc).toHaveBeenCalledTimes(2)
})
it.each(['timeout','referral','wrongMail','missingMail','missingValue','nonBinary','partial','empty','overflow'])(
  'cannot turn %s into a negative or partial answer',async kind=>{
    const row=entry([first,second])
    if(kind==='timeout') search.mockRejectedValue(Error('synthetic timeout'))
    else search.mockResolvedValue({searchEntries:[
      kind==='wrongMail'?{...row,mail:'other@example.invalid'}:
      kind==='missingMail'?{...row,mail:[]}:
      kind==='missingValue'?entry([]):
      kind==='nonBinary'?entry('opaque'):
      kind==='partial'?entry([first,null]):
      kind==='empty'?entry(Buffer.alloc(0)):
      kind==='overflow'?entry(Array(17).fill(first)):row,
    ],searchReferences:kind==='referral'?['ldap://example.invalid']:[]})
    expect(await lookupPublishedRecipientDirectory(choose)).toMatchObject(held)
    expect(rpc.mock.calls[1][1]).toEqual({p_search_id:searchId,p_result:'failed',p_certificates:[]})
    expect(unbind).toHaveBeenCalledOnce()
  })
it.each(['wrongCertificate','trailingBytes','corrupt','duplicate'])('holds %s from a shared answer',async kind=>{
  const answer=found([first,kind==='wrongCertificate'?foreign:kind==='trailingBytes'?Buffer.concat([second,first]):
    kind==='corrupt'?Buffer.from([1]):first])
  rpc.mockResolvedValueOnce(result({scope,answer:{...answer,search:false}})).mockResolvedValueOnce(result({scope,answer}))
  expect(await lookupPublishedRecipientDirectory(choose)).toMatchObject(held)
  expect(search).not.toHaveBeenCalled()
})
it.each(['receiverEdielId','companyId','routeId','roots','address','wire','planId','actorId','subaddress','ownerId'])(
  'does not carry the search result across changed %s',async field=>{
    const changed={...scope,[field]:field==='roots'?[]:field==='receiverEdielId'?'70102':field==='address'?'other@example.invalid':
      field==='subaddress'?null:field==='wire'?'f'.repeat(64):randomUUID()}
    rpc.mockResolvedValueOnce(result(opened())).mockResolvedValueOnce(result(null))
      .mockResolvedValueOnce(result({scope:changed,answer:found([first,second])}))
    expect(await lookupPublishedRecipientDirectory(choose)).toMatchObject(held)
  })
it.each(['91100','91109','91999','65999','123456','bad'])('rejects invalid receiver %s before lookup',async receiverEdielId=>{
  expect(await lookupPublishedRecipientDirectory({...choose,receiverEdielId})).toMatchObject(held)
  expect(rpc).not.toHaveBeenCalled()
  expect(search).not.toHaveBeenCalled()
})
it('prevents a client override of the registered mailbox or search grant',async()=>{
  const changed={...choose,address,search:true}
  expect(await lookupPublishedRecipientDirectory(changed)).toMatchObject(held)
  expect(rpc).not.toHaveBeenCalled()
  expect(search).not.toHaveBeenCalled()
})
it('cannot start a search without both role and database checks',async()=>{
  guard.mockResolvedValueOnce({...login,isPlatformAdmin:false})
  expect(await lookupPublishedRecipientDirectory(choose)).toMatchObject(held)
  expect(rpc).not.toHaveBeenCalled()
  rpc.mockResolvedValueOnce(result(null))
  expect(await lookupPublishedRecipientDirectory(choose)).toMatchObject(held)
  expect(search).not.toHaveBeenCalled()
})
it('rejects a changed administrator after the search',async()=>{
  guard.mockResolvedValueOnce(login).mockResolvedValueOnce({...login,userId:randomUUID()})
  expect(await lookupPublishedRecipientDirectory(choose)).toMatchObject(held)
  expect(rpc).toHaveBeenCalledTimes(2)
})
it('statically keeps the scoped SQL entry point restricted to an hourly public claim',()=>{
  const sql=readFileSync(new URL('../supabase/migrations/20270120679271_registry_recipient_lookup.sql',import.meta.url),'utf8')
  for(const clause of ['lock_ca_root_v1','ca_root_revocations','ca_root_fields_v1','published_route_hold_v1',
    'platform_recipient_routes_v1','is_electricity_grid_owner_scope','NOT a.is_gas_actor','NOT a.is_dummy_or_test_actor',
    "r.registry_market='EL'","r.message_family='PRODAT'",'a.ediel_id=p_receiver','r.party_id=p_receiver',
    "directory_search_claim_v1(hit.address,'missing',NULL)",'r.answered_by=a.id','r.company_id IS NULL',
    'FROM PUBLIC,anon,authenticated,service_role','TO service_role']) expect(sql).toContain(clause)
  expect(sql).not.toMatch(/\b(insert|update|delete|truncate|alter|drop)\b/i)
})
it('statically requires a reversible projection and a successful full receipt before retaining missing address metadata',()=>{
  const sql=readFileSync(new URL('../supabase/migrations/20270120679272_registry_recipient_lookup_binding.sql',import.meta.url),'utf8')
  for(const clause of ['ediel_registry_recipient_lookup_v1','ediel_registry_recipient_candidates_v1',
    'c.actor_id=hit.actor_id AND c.ediel_id=p_receiver',"NOT c.metadata ? 'lookupEmail'",
    "metadata=c.metadata||jsonb_build_object('lookupEmail',hit.address)","ARRAY['routeId','route_id']",
    "c.metadata ? k AND c.metadata->k IS DISTINCT FROM to_jsonb(p_route_id)",
    "lower(replace(c.fingerprint_sha256,':',''))=encode(sha256(decode(der,'base64')),'hex')",
    "RAISE EXCEPTION 'directory_projection_complete' USING ERRCODE='GX272'",
    'registry_recipient_registrations','r.registered_by=p_actor_user_id','v->>\'id\'=k::text',
    'registry_recipient_lookup_email_completed']) expect(sql).toContain(clause)
  expect(sql).not.toMatch(/(?:insert into|update) public.ediel_certificates/i)
  expect(sql).not.toMatch(/insert into public.platform_actor_certificates/i)
})
it('uses only the reversible binding RPC for a lookup dry run',async()=>{
  const {comparePublishedRecipientLookup}=await import('../lib/ediel/security/publishedRecipientComparison')
  rpc.mockResolvedValue(null)
  expect(await comparePublishedRecipientLookup(actor,{...choose,family:'PRODAT'},{phase:'binding'}))
    .toEqual({status:'held',previewOnly:true,approved:false,sendAuthorized:false})
  expect(rpc.mock.calls.map(([n])=>n)).toEqual(['ediel_registry_recipient_lookup_projection_v1'])
})
it('the lookup registration checks only the matching receipt, then holds if the projection is missing',async()=>{
  const {registerPublishedRecipientLookup}=await import('../lib/ediel/security/publishedRecipientRegistration')
  rpc.mockResolvedValue(result(null))
  expect(await registerPublishedRecipientLookup({...choose,expectedSha256:'d'.repeat(64)}))
    .toEqual({status:'held',approved:false,sendAuthorized:false})
  expect(rpc.mock.calls.map(([n])=>n)).toEqual(['ediel_register_recipient_lookup_v1','ediel_registry_recipient_lookup_projection_v1'])
  expect(rpc.mock.calls[0][1].p_verified).toBeNull()
})

it('keeps the previous directory claim and completion protocol for a manual negative answer',async()=>{
  rpc.mockResolvedValueOnce(result({search:true,searchId})).mockResolvedValueOnce(result(null))
  search.mockResolvedValue({searchEntries:[],searchReferences:[]})
  const observed=await fetchReceiverCertificatesFromExpisoft({smtpEmail:address,forceRefresh:true})
  expect(observed.certificatesFound).toBe(0)
  expect(observed.fetchedFromLdap).toBe(true)
  expect(rpc.mock.calls).toEqual([
    [claim,{p_address:address,p_reason:'manual',p_company_id:null}],
    [complete,{p_search_id:searchId,p_result:'not_found',p_certificates:[]}],
  ])
})
it('uses only the prior answer on the manual path when an hourly search is already logged',async()=>{
  rpc.mockResolvedValueOnce(result({...found([]),search:false}))
  const observed=await fetchReceiverCertificatesFromExpisoft({smtpEmail:address,forceRefresh:true})
  expect(observed.answeredFromLog).toBe(true)
  expect(rpc.mock.calls).toEqual([[claim,{p_address:address,p_reason:'manual',p_company_id:null}]])
  expect(search).not.toHaveBeenCalled()
})
it.each(['wrongCertificate','trailingBytes','corrupt','duplicate'])('logs a failed lookup for mixed fresh %s before any reuse',async kind=>{
  const rows=[first,kind==='wrongCertificate'?foreign:kind==='trailingBytes'?Buffer.concat([second,first]):
    kind==='corrupt'?Buffer.from([1]):first]
  search.mockResolvedValue({searchEntries:rows.map(der=>entry([der])),searchReferences:[]})
  expect(await lookupPublishedRecipientDirectory(choose)).toMatchObject(held)
  expect(rpc.mock.calls[1]).toEqual([complete,{p_search_id:searchId,p_result:'failed',p_certificates:[]}])
  expect(rpc).toHaveBeenCalledTimes(2)
})
it('uses the original public answer time even when receipt reuse was just confirmed',async()=>{
  const answer={...found([first,second]),searchedAt:new Date(Date.now()-3_600_001).toISOString()}
  rpc.mockResolvedValueOnce(result({scope,answer:{...answer,search:false}})).mockResolvedValueOnce(result({scope,answer}))
  expect(await lookupPublishedRecipientDirectory(choose)).toEqual({...held,reason:'source_changed'})
  expect(search).not.toHaveBeenCalled()
})
it('pins the publication before rechecking the locked company and resolution',()=>{
  const sql=readFileSync(new URL('../supabase/migrations/20270120679271_registry_recipient_lookup.sql',import.meta.url),'utf8')
  const steps=['published_route_hold_v1','public.actor_electricity_scope_classification_v',
    'NOT c.is_paused','FOR SHARE OF c NOWAIT','directory_search_claim_v1'].map(v=>sql.indexOf(v))
  expect(steps.every((v,i)=>v>=0&&(!i||v>steps[i-1]))).toBe(true)
})
it('pins exact metadata changes, rejects aliases before amendment, and requires an audit row',()=>{
  const sql=readFileSync(new URL('../supabase/migrations/20270120679272_registry_recipient_lookup_binding.sql',import.meta.url),'utf8')
  const before=sql.slice(0,sql.indexOf('WITH amended'))
  const shared=readFileSync(new URL('../supabase/migrations/20270120679270_registry_recipient_registration.sql',import.meta.url),'utf8')
  const inventory=shared.slice(shared.indexOf('CREATE FUNCTION gridex_certificate_trust.require_registration_inventory_v1'),
    shared.indexOf('REVOKE ALL ON FUNCTION gridex_certificate_trust.require_registration_inventory_v1'))
  for(const field of ['ownerEdielId','owner_ediel_id','lookupMail','lookupEmail','crlStatus','crl_status','routeId',
    'revoked','invalid','suspended','inactive','validation_failed','archived','deleted','mismatch','not_yet_valid',
    'LOCK TABLE public.platform_actor_certificates IN SHARE MODE NOWAIT']) expect(inventory).toContain(field)
  const amendment=sql.slice(sql.indexOf('WITH amended'),sql.indexOf('RETURNING c.id'))
  for (const fragment of [inventory,amendment]) {
    for(const keys of ["'routeId','route_id'","'ownerEdielId','owner_ediel_id'","'lookupMail','lookupEmail'","'crlStatus','crl_status'"]) {
      expect(fragment).toContain('unnest(ARRAY['+keys+'])')
    }
    for(const name of ['p_route_id','p_receiver']) {
      expect(fragment).toContain('c.metadata ? k AND c.metadata->k IS DISTINCT FROM to_jsonb('+name+')')
    }
    expect(fragment).toContain("jsonb_typeof(c.metadata->k) IS DISTINCT FROM 'string'")
    expect(fragment).toContain('lower(c.metadata->>k) IS DISTINCT FROM '+(fragment===inventory?'p_address':'hit.address'))
  }
  expect(inventory).toContain("AND (p_allow_missing OR c.metadata ? 'lookupEmail')")
  expect(inventory).toContain("RAISE EXCEPTION 'directory_actor_route_changed' USING ERRCODE='GX273'")
  expect(before).toContain('PERFORM gridex_certificate_trust.require_registration_inventory_v1(')
  expect(before).toContain('hit.actor_id,p_receiver,p_route_id,hit.address,true)')
  const register=shared.slice(shared.indexOf('CREATE FUNCTION public.ediel_register_recipient_candidates_v1'),
    shared.indexOf('INSERT INTO public.ediel_certificates('))
  expect(register).toContain('PERFORM gridex_certificate_trust.require_registration_inventory_v1(')
  expect(register).toContain("p_receiver,p_route_id,scope->>'address',false)")
  for(const field of ["'{projection,metadataRepairs}'=to_jsonb(changed)","'{candidate,projection,metadataRepairs}'=to_jsonb(changed)",
    "'{candidate,projection,method}'='lookup-v1'",'RETURNING id INTO STRICT audit_id']) expect(sql).toContain(field)
})

it.each([undefined,null,randomUUID()])('does not contact the directory for another or absent active company %j',async companyId=>{
  guard.mockResolvedValueOnce({...login,companyId})
  expect(await lookupPublishedRecipientDirectory(choose)).toMatchObject(held)
  expect(rpc).not.toHaveBeenCalled()
  expect(search).not.toHaveBeenCalled()
})
