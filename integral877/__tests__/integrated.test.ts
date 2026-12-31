// Offline. Real SQL binding, DER, PKIX, signed CRLs and transactional RPCs,
// with synthetic certificates, LDAP, logged-in permissions, prior publishing
// and routing decisions. No actor, route or transport is activated.
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, beforeEach, afterAll, afterEach, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { executePublishedRecipients } from '../lib/ediel/security/publishedRecipientExecution'
import { load } from '../lib/ediel/security/publishedRecipientPreview'
import { reviewPublishedRecipientBatch } from '../lib/ediel/security/publishedRecipientBatchReview'
import { comparePublishedRecipientRoute } from '../lib/ediel/security/publishedRecipientComparison'

const { search, rpc, guard } = vi.hoisted(() => ({ search: vi.fn(), rpc: vi.fn(), guard: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: guard }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
vi.mock('ldapts', () => ({
  Client: class {
    search = search
    async unbind() {}
  },
}))

const mailbox = 'synthetic-shared@example.invalid'
const held={approved:false,sendAuthorized:false,status:'held'}
const version = ['v2','v3'] as const
type Version = typeof version[number]

// Generate expendable material only inside a new process-private directory.
// Subject and public profile match the existing verifier. No directory,
// real issuer, Ediel mailbox or repository certificate is used as input.
function synthetic(v: Version) {
  const org = v === 'v2' ? 'Steria AB' : 'Expisoft AB'
  const dn = 'cn=EDIEL CA '+v+',o='+org+',c=SE'
  const cwd = mkdtempSync(join(tmpdir(), 'published-pkix-'))
  const run = (...args: string[]) => execFileSync('openssl',args,{
    cwd, stdio:['ignore','pipe','pipe'], timeout:30_000, maxBuffer:131072,
  })
  const write = (file:string, value:string) => writeFileSync(join(cwd,file),value,{mode:0o600})
  const read = (file:string) => readFileSync(join(cwd,file))
  try {
    run('req','-x509','-newkey',v==='v2'?'rsa:2048':'rsa:4096','-nodes',
      '-keyout','issuer.key','-out','issuer.pem','-days','30',v==='v2'?'-sha1':'-sha256',
      '-subj','/C=SE/O='+org+'/CN=EDIEL CA '+v,
      '-addext','basicConstraints=critical,CA:TRUE','-addext','keyUsage=critical,keyCertSign,cRLSign')
    write('serial','1000\n')
    write('index','')
    write('ca.cnf',[
      '[ca]', 'default_ca=main', '[main]', 'database=index','new_certs_dir=.',
      'certificate=issuer.pem','private_key=issuer.key','serial=serial','default_days=10',
      'default_crl_days=1','default_md=sha256','policy=policy',
      '[policy]','commonName=supplied','emailAddress=supplied',
    ].join('\n'))
    function leaf(name:string, email=mailbox, policy='1.2.752.54.9.2.16.1', usage='keyEncipherment') {
      run('req','-new','-newkey','rsa:2048','-nodes','-keyout','one.key','-out','request',
        '-subj','/CN=Synthetic '+name+'/emailAddress='+email)
      write('extensions',['basicConstraints=critical,CA:FALSE','keyUsage=critical,'+usage,
        'extendedKeyUsage=emailProtection','certificatePolicies='+policy].join('\n'))
      run('ca','-config','ca.cnf','-batch','-in','request','-out',name,'-notext','-extfile','extensions')
      return new X509Certificate(read(name))
    }
    const first=leaf('first'), second=leaf('second')
    const invalid=v==='v3'?{
      wrongAddress:leaf('wrong-address','different@example.invalid'),
      wrongPolicy:leaf('wrong-policy',mailbox,'1.2.752.54.9.2.16.2'),
      signingOnly:leaf('signing',mailbox,undefined,'digitalSignature'),
    }:null
    const list=(days:number)=>{
      run('ca','-config','ca.cnf','-gencrl','-crldays',String(days),'-out','list')
      return run('crl','-in','list','-outform','DER')
    }
    const clean=list(1), renewed=list(2)
    run('ca','-config','ca.cnf','-revoke','second')
    const revoked=list(1)
    return {dn,root:new X509Certificate(read('issuer.pem')),first,second,invalid,clean,renewed,revoked}
  } finally { rmSync(cwd,{recursive:true,force:true}) }
}
let certs:Record<Version,ReturnType<typeof synthetic>>
beforeAll(()=>{certs={v2:synthetic('v2'),v3:synthetic('v3')}},90_000)

function directory(crl?:Buffer) {
  search.mockImplementation(async (dn:string)=>{
    const v=version.find(key=>certs[key].dn===dn)
    if (!v) throw Error('unexpected synthetic issuer')
    const ca=certs[v]
    return {searchEntries:[{dn,cACertificate:ca.root.raw,
      certificateRevocationList:v==='v3'&&crl?crl:ca.clean}],searchReferences:[]}
  })
}
const db = new PGlite()
const migration = readFileSync(new URL('../supabase/migrations/20270120679260_registry_ca_guard.sql', import.meta.url), 'utf8')
const evidence = readFileSync(new URL('../supabase/migrations/20270120679262_registry_ca_evidence.sql', import.meta.url), 'utf8')
const comparison = readFileSync(new URL('../supabase/migrations/20270120679268_registry_recipient_comparison.sql', import.meta.url), 'utf8')
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const [company, owner, actor, route, plan, primary, second, root] = Array.from({length: 8}, (_, n) => id(n + 1))
const address=mailbox
const wire = 'a'.repeat(64)
const [admin, previewId, fileDecisionId, proposal, run, ui] = [9,10,11,12,13,14].map(id)
const sourceSha256 = 'c'.repeat(64)
const reviewed = { reason:null, families:['PRODAT'], after:[{actor:'70101',edielId:'70101',routes:[wire]}] }
const legacy = {routeId:id(15),reason:'legacy_market_unverified',after:{autoSend:false}}
const previous = { priorPlanId:null, previousSha256:null, newSha256:sourceSha256, stops:[], results:[] }
const effects = {
  version:4, previousElectricityHolds:previous, legacyAutoHolds:[legacy], actors:{}, ownerResults:{owners:{'70101':reviewed}},
}
const commitment = `
  update gridex_registry_import.write_previews w set binding_sha256=encode(sha256(convert_to(
    jsonb_build_array('gridex/registry-write/v1',d.actor_user_id,d.preview_id,d.source_sha256,
      d.snapshot_sha256,d.plan_sha256,w.records_sha256,w.effects)::text,'UTF8')),'hex')
    from gridex_registry_import.xml_file_decisions d;
  update public.audit_logs set metadata=jsonb_build_object('previewId',d.preview_id,'decisionId',d.id,
      'planId','${plan}','bindingSha256',w.binding_sha256,'sourceSha256',d.source_sha256,
      'recordsSha256',w.records_sha256,'importRunId','${run}')
    from gridex_registry_import.xml_file_decisions d cross join gridex_registry_import.write_previews w;
`

function schemaParts() {
  const base=readFileSync(new URL('../supabase/schema.sql',import.meta.url),'utf8')
  function extract(kind:'TABLE'|'FUNCTION',name:string) {
    const start=base.indexOf('CREATE '+kind+' '+name+(kind==='TABLE'?' (':'('))
    if(start<0) throw Error('Missing fixture '+name)
    const close=kind==='TABLE'?'\n);':base.slice(start,start+2000).match(/\bAS (\$[\w]*\$)/)?.[1]+';'
    const end=base.indexOf(close,start)
    if(end<0) throw Error('Missing fixture body '+name)
    return base.slice(start,end+close.length)
  }
  return [
    ...['public.ediel_certificates','public.platform_actor_certificates','gridex_certificate_trust.directory_searches']
      .map(name=>extract('TABLE',name)),
    extract('FUNCTION','public.ediel_configuration_change_snapshot_trigger'),
    'create trigger canonical_snapshot_ediel_certificates after insert or update or delete on public.ediel_certificates for each row execute function public.ediel_configuration_change_snapshot_trigger();',
    extract('FUNCTION','gridex_ediel_readiness.certificate_is_fetched_v1'),
    extract('FUNCTION','gridex_certificate_trust.directory_search_answer_v1'),
    extract('FUNCTION','gridex_certificate_trust.directory_search_claim_v1'),
    ...['der_header','certificate_serial','crl_head','platform_crl_start','crl_issuer','ca_root_fields',
      'platform_public_pem','immutable','certificate_fingerprint','platform_recipient_binding']
      .map(name=>extract('FUNCTION','gridex_certificate_trust.'+name+'_v1')),
  ].join('\n')
}
beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema gridex_certificate_trust; create schema gridex_registry_import;
    create table public.companies(id uuid, status text, is_active boolean, is_paused boolean,
      lifecycle_status text, archived_at timestamptz, closed_at timestamptz, suspended_at timestamptz);
    create table public.platform_actor_routes(id uuid,actor_id uuid,party_id text,interchange_party_id text,wire text,
      communication_address text,subaddress text,application_reference text,
      message_family text default 'PRODAT', environment text default 'production',
      registry_market text default 'EL', status text default 'active', is_verified boolean default true);
    create schema gridex_ediel_readiness;
    create table public.actor_electricity_scope_classification_v(platform_market_actor_id uuid,ediel_id text,
      is_electricity_grid_owner_scope boolean,has_grid_owner_role boolean,is_dummy_or_test_actor boolean,is_gas_actor boolean);
    create table gridex_certificate_trust.ca_root_decisions(id uuid,version text,environment text,
      approved_at timestamptz,valid_from timestamptz,valid_to timestamptz,root_der bytea,root_sha256 text);
    create table gridex_certificate_trust.ca_root_revocations(decision_id uuid);
    create table public.proof(hold text);
    create function gridex_registry_import.published_route_hold_v1(uuid,uuid,uuid,uuid)
      returns text language sql as $$ select hold from public.proof $$;
    create function gridex_certificate_trust.platform_recipient_routes_v1(text,uuid)
      returns table(owner_id uuid,actor_id uuid,route_id uuid,family text,address text,subaddress text)
      language sql as $$ select '${owner}'::uuid,'${actor}'::uuid,'${route}'::uuid,'PRODAT'::text,'${address}'::text,'SCH'::text $$;
    create function gridex_certificate_trust.ca_route_digest_v1(text,public.platform_actor_routes)
      returns text language sql as $$ select ($2).wire $$;
    ${schemaParts()}
    alter table public.ediel_certificates add primary key(id);
    alter table public.platform_actor_certificates add primary key(id);
    alter table gridex_certificate_trust.directory_searches add primary key(id);
    create function gridex_certificate_trust.recipient_revocation_known_v1(uuid,public.ediel_certificates)
      returns boolean language sql as $$ select false $$;
    create table public.grid_owners(id uuid);
    create table public.actor_registry_conflicts(id uuid);
    create table public.grid_owner_verification_reviews(id uuid);
    create table public.ediel_parties(id uuid,ediel_id text,status text);
    create table gridex_certificate_trust.recipient_revocations(id uuid);
    create table gridex_certificate_trust.authority_versions(id uuid,environment text,receiver_ediel_id text,
      valid_to timestamptz,recipient_fingerprints jsonb);
    create table gridex_certificate_trust.platform_recipient_editions(receiver_ediel_id text, valid_to timestamptz);
    create table gridex_certificate_trust.platform_recipient_proposals(id uuid);
    create table gridex_certificate_trust.platform_recipient_decisions(id uuid);
    create table gridex_certificate_trust.crl_sources(id uuid);
    create table gridex_certificate_trust.crl_snapshots(id uuid);
    create table gridex_certificate_trust.platform_crl_sources(id uuid);
    create table gridex_certificate_trust.platform_crl_snapshots(id uuid);
    create table gridex_registry_import.electricity_sources(plan_id uuid, installed_by uuid, installed_at timestamptz,
      file_time timestamptz default now());
    create table gridex_registry_import.previous_electricity_stops(prior_plan uuid,route_id uuid,actor_id uuid,
      previous_sha256 text,incoming_sha256 text,old_wire text,old_address text,reason text);
    create table gridex_registry_import.publication_plans(id uuid, decision_id uuid, publication jsonb);
    create function gridex_registry_import.validate_publication_plan_v1(value jsonb) returns void language plpgsql as $$
    begin
      if jsonb_array_length(value->'routes') is distinct from 1 or value#>>'{routes,0,routeSha256}' is distinct from '${wire}' then
        raise exception 'invalid synthetic publication';
      end if;
    end $$;
    create table gridex_registry_import.xml_file_decisions(id uuid,actor_user_id uuid,preview_id uuid,
      source_sha256 text, snapshot_sha256 text, plan_sha256 text, approved_at timestamptz);
    create table gridex_registry_import.write_decisions(decision_id uuid,actor_user_id uuid,proposal_id uuid,confirmed_at timestamptz);
    create table gridex_registry_import.write_previews(id uuid,preview_id uuid,shown_at timestamptz,
      records_sha256 text,effects jsonb,binding_sha256 text);
    create table gridex_registry_import.batches(source_sha256 text,normalized_sha256 text,actor_user_id uuid,
      source_kind text,ui_run_id uuid,import_run_id uuid,created_at timestamptz,result jsonb);
    create table public.audit_logs(company_id uuid,actor_user_id uuid,entity_type text,
      entity_id text,action text,metadata jsonb,id uuid default gen_random_uuid(),actor_type text,request_id text,
      correlation_id text,resource_type text,resource_id text);
    create table public.permitted(uid uuid);
    create function gridex_certificate_trust.lock_ca_root_v1(uuid)
      returns void language plpgsql as $$
      begin
        if current_setting('role') <> 'service_role' or not exists(select from public.permitted where uid=$1)
          then raise exception 'admin_missing' using errcode='42501'; end if;
      end $$;
    ${migration}
    ${evidence}
    ${comparison}
    ${readFileSync(new URL('../supabase/migrations/20270120679269_registry_recipient_candidates.sql', import.meta.url), 'utf8')}
    ${readFileSync(new URL('../supabase/migrations/20270120679270_registry_recipient_registration.sql', import.meta.url), 'utf8')}
    ${readFileSync(new URL('../supabase/migrations/20270120679271_registry_recipient_lookup.sql', import.meta.url), 'utf8')}
    ${readFileSync(new URL('../supabase/migrations/20270120679272_registry_recipient_lookup_binding.sql', import.meta.url), 'utf8')}
    ${readFileSync(new URL('../supabase/migrations/20270120679273_actor_certificate_date_refresh.sql', import.meta.url), 'utf8')}
    ${readFileSync(new URL('../supabase/migrations/20270120679274_registry_recipient_preview.sql', import.meta.url), 'utf8')}
    ${readFileSync(new URL('../supabase/migrations/20270120679275_registry_recipient_projection_scope.sql', import.meta.url), 'utf8')}
  `)
},30_000)
beforeEach(async () => {
  await db.exec(`begin;
    insert into public.permitted values ('${admin}');
    insert into public.companies values ('${company}','active',true,false,'active',null,null,null);
    insert into public.platform_actor_routes values ('${route}','${actor}','70101','70101','${wire}','${address}','SCH',null);

    insert into public.actor_electricity_scope_classification_v values ('${actor}','70101',true,true,false,false);

    insert into public.proof values (null);
    insert into gridex_certificate_trust.ca_root_decisions values ('${root}','v3','production',
      now(),'${new Date(certs.v3.root.validFrom).toISOString()}','${new Date(certs.v3.root.validTo).toISOString()}',
      decode('${certs.v3.root.raw.toString('base64')}','base64'),'${createHash('sha256').update(certs.v3.root.raw).digest('hex')}');
    insert into gridex_registry_import.electricity_sources values ('${plan}','${admin}',now());
    insert into gridex_registry_import.publication_plans values ('${plan}','${fileDecisionId}',
      '{"routes":[{"family":"PRODAT","edielId":"70101","status":"candidate","routeSha256":"${wire}"}]}');
    insert into gridex_registry_import.xml_file_decisions values ('${fileDecisionId}','${admin}','${previewId}',
      '${sourceSha256}',repeat('d',64),repeat('e',64),now()-interval '10 minutes');
    insert into gridex_registry_import.write_decisions values ('${fileDecisionId}','${admin}','${proposal}',now()-interval '2 minutes');
    insert into gridex_registry_import.write_previews values ('${proposal}','${previewId}',now()-interval '5 minutes',
      repeat('f',64),'${JSON.stringify([effects])}',null);
    insert into gridex_registry_import.batches values ('${sourceSha256}',repeat('f',64),'${admin}','companies_xml','${ui}','${run}',now(),
      '{"errors":0,"conflicts":0,"reusedExistingRun":false,"routeIds":["${route}"]}');
    insert into public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata) values (null,'${admin}','platform_actor_import_run','${ui}','registry_electricity_source_committed',null);
    ${commitment}
  `)
  await source(certs.v3.second)
  search.mockReset()
  directory()
  guard.mockReset().mockResolvedValue({isAdmin:true,isPlatformAdmin:true,companyId:company,userId:admin})
  rpc.mockReset().mockImplementation(simulate)
})
afterEach(async () => {await db.exec('rollback')})
afterAll(async () => {await db.close()})

async function source(other:X509Certificate) {
  const pair=[certs.v3.first,other]
  await db.query(`insert into gridex_certificate_trust.directory_searches(id,address,reason,requested_at,completed_at,result,certificates)
    values ($1,$2,'missing',now()-interval '10 minutes',now(),'found',$3)
    on conflict(id) do update set certificates=excluded.certificates`,
    [id(51),address,JSON.stringify(pair.map(c=>c.raw.toString('base64')))])
  for (const [i,c] of pair.entries()) {
    await db.query(`insert into public.platform_actor_certificates(id,actor_id,ediel_id,valid_from,valid_to,status,source,metadata,
      raw_certificate_pem,fingerprint_sha256) values ($1,$2,'70101',$3,$4,'valid','expisoft_ldap',$5,$6,$7)
      on conflict (id) do update set valid_from=excluded.valid_from,valid_to=excluded.valid_to,
        raw_certificate_pem=excluded.raw_certificate_pem,fingerprint_sha256=excluded.fingerprint_sha256`,
      [[primary,second][i],actor,new Date(c.validFrom).toISOString(),new Date(c.validTo).toISOString(),
        JSON.stringify({lookupEmail:mailbox}),c.toString(),createHash('sha256').update(c.raw).digest('hex')])
  }
}

async function simulate(name:string,a:Record<string,unknown>) {
  const registration=name==='ediel_register_recipient_candidates_v1'||name==='ediel_register_recipient_lookup_v1'
  const compared=['ediel_registry_recipient_lookup_projection_v1','ediel_registry_recipient_candidates_v1','ediel_registry_recipient_comparison_v1']
  const preview=name==='ediel_registry_recipient_preview_v1'
  const lookup=name==='ediel_registry_recipient_lookup_v1'
  if(!registration&&!compared.includes(name)&&!preview&&!lookup) throw Error('unapproved RPC')
  const common=[a.p_actor_user_id,a.p_company_id]
  const args=preview?[...common,a.p_plan_id,a.p_offset]:
    [...common,a.p_route_id,a.p_receiver,...(registration?[a.p_evidence_sha256,a.p_verified]:lookup?[a.p_existing]:
      [a.p_family,a.p_snapshot,a.p_expected])]
  await db.exec('savepoint simulated;set local role service_role')
  try {
    const placeholders=args.map((_,i)=>'$'+String(i+1)).join(',')
    const {rows}=await db.query<{r:unknown}>('select public.'+name+'('+placeholders+') r',
      args.map(v=>v!==null&&typeof v==='object'?JSON.stringify(v):v))
    await db.exec('reset role;release savepoint simulated')
    if(!rows[0].r) console.log('empty result',name,!!a.p_verified)
    return {data:rows[0].r,error:null}
  } catch(error) {
    console.log("fixture SQL error",name,(error as {code:string}).code,(error as Error).message.slice(0,100))
    await db.exec('rollback to savepoint simulated;release savepoint simulated')
    return {data:null,error}
  }
}
const query={companyId:company,routeId:route,receiverEdielId:'70101'}
async function totals() {
  return (await db.query(`select
    (select count(*)::int from public.ediel_certificates) leaves,
    (select count(*)::int from gridex_certificate_trust.registry_recipient_registrations) receipts`)).rows[0]
}
const empty={leaves:0,receipts:0}

function runWithProof(hook?:()=>void) {
  const proofs=new Map<string,string>()
  const exec=()=>executePublishedRecipients(company,{load,reviewPublishedRecipientBatch:async(batch,observe)=>{
    const report=await reviewPublishedRecipientBatch(batch,(actor,checks,hashes)=>{
      for(const [a,b] of hashes)proofs.set(a,b)
      observe(actor,checks,hashes)
    })
    hook?.()
    return report
  }})
  return {proofs,exec}
}
it.each(['v3','v3-refresh','both','both-refresh'])('exact hash after SQL registration and independent reread %s',async mode=>{
  const both=mode.startsWith('both'), repair=mode.endsWith('refresh')
  if(both) {
    const older=certs.v2.root
    await db.query("insert into gridex_certificate_trust.ca_root_decisions values ($1,'v2','production',now(),$2,$3,$4,$5)",
       [id(99),new Date(older.validFrom).toISOString(),new Date(older.validTo).toISOString(),older.raw,createHash('sha256').update(older.raw).digest('hex')])
    await source(certs.v2.first)
  }
  if(repair) await db.query("update public.platform_actor_certificates set metadata=metadata-'lookupEmail' where id=$1",[primary])
  const {proofs,exec}=runWithProof()
  const result=await exec()
  console.log(mode,result.status,result.attempted,'proofs',proofs.size, 'SQL',await totals())
  expect(result).toEqual({status:'checked',attempted:true,approved:false,sendAuthorized:false,rows:[{receiverEdielId:'70101',status:'checked'}]})
  expect(proofs.size).toBe(1)
  const [[proposalHash,expected]]=proofs
  expect(expected).not.toBe(proposalHash)
  expect(await totals()).toEqual({leaves:2,receipts:1})
  const q=await db.query('select evidence_sha256 as hash,receiver_ediel_id as eid,company_id as company,route_id as route, registered_by as admin,jsonb_array_length(lists) as lists from gridex_certificate_trust.registry_recipient_registrations')
  expect(q.rows).toEqual([{hash:proposalHash,eid:'70101',company,route,admin,lists:both?2:1}])
  expect((await db.query("select count(*)::int as n from public.audit_logs where action='registry_recipient_lookup_email_completed'")).rows).toEqual([{n:repair?1:0}])
  const reread=await comparePublishedRecipientRoute(admin,{...query,family:'PRODAT'},{phase:'binding'})
  expect(reread).toEqual({status:'compared',count:2,evidenceSha256:expected,approved:false,sendAuthorized:false,previewOnly:true})
  const wrong=await comparePublishedRecipientRoute(admin,{...query,family:'PRODAT'},{phase:'recheck',expectedSha256:proposalHash})
  expect(wrong.status).toBe('held')
  expect(await executePublishedRecipients(company,{load,reviewPublishedRecipientBatch})).toMatchObject({status:'unavailable',attempted:false})
  expect(await totals()).toEqual({leaves:2,receipts:1})
},30_000)

it('a renewed signed list between durable receipt and fresh comparison must block confirmation',async()=>{
  rpc.mockImplementation(async(name:string,a:Record<string,unknown>)=>{
    const v=await simulate(name,a)
    if(name==='ediel_register_recipient_lookup_v1'&&a.p_verified)directory(certs.v3.renewed)
    return v
  })
  const {exec}=runWithProof()
  expect(await exec()).toMatchObject({status:'review',attempted:true,rows:[{status:'recorded_unconfirmed'}]})
  expect(await totals()).toEqual({leaves:2,receipts:1})
})
it('company mismatch on load prevents review',async()=>{
  guard.mockResolvedValue({isAdmin:true,isPlatformAdmin:true,userId:admin,companyId:id(88)})
  expect(await runWithProof().exec()).toMatchObject({status:'unavailable',attempted:false})
  expect(await totals()).toEqual(empty)
  expect(search).not.toHaveBeenCalled()
})
it('changed company after review prevents registration',async()=>{
  const {exec}=runWithProof(()=>{guard.mockResolvedValue({isAdmin:true,isPlatformAdmin:true,userId:admin,companyId:id(88)})})
  const result=await exec()
  console.log('selected company changed after review',result.status,result.attempted,
    (await db.query('select count(*)::int records, bool_and(company_id=$1) as original from gridex_certificate_trust.registry_recipient_registrations',[company])).rows)
  expect(await totals()).toEqual(empty)
  expect(result).toMatchObject({status:'unavailable',attempted:false})
})

it.each(['directory','registration','receipt'])('company context change at %s cannot be reported as a successful review',async step=>{
  let changed=false
  rpc.mockImplementation(async(name:string,a:Record<string,unknown>)=>{
    const v=await simulate(name,a)
    const trigger=step==='directory'? name==='ediel_registry_recipient_lookup_v1'&&a.p_existing===null
      : name==='ediel_register_recipient_lookup_v1'&&(step==='registration'?a.p_verified===null:!!a.p_verified)
    if(trigger){
      changed=true
      guard.mockResolvedValue({isAdmin:true,isPlatformAdmin:true,userId:admin,companyId:id(88)})
    }
    return v
  })
  const {exec}=runWithProof()
  const result=await exec()
  expect(changed).toBe(true)
  expect(result).toMatchObject({status:'unavailable',approved:false,sendAuthorized:false})
  expect(result).not.toHaveProperty('rows')
  if(step==='receipt'){
    expect(await totals()).toEqual({leaves:2,receipts:1})
    expect((await db.query('select company_id from gridex_certificate_trust.registry_recipient_registrations')).rows)
      .toEqual([{company_id:company}])
    expect(rpc.mock.calls.filter(([name])=>name==='ediel_registry_recipient_comparison_v1')).toEqual([])
  } else {
    expect(await totals()).toEqual(empty)
    expect(rpc.mock.calls.filter(([,a])=>!!a.p_verified)).toEqual([])
  }
})
