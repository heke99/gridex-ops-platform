// Offline. Real SQL binding, DER, PKIX, signed CRLs and transactional RPCs,
// with synthetic certificates, LDAP, logged-in permissions, prior publishing
// and routing decisions. No actor, route or transport is activated.
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, beforeEach, afterAll, afterEach, expect, it, vi } from 'vitest'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import { registerPublishedRecipientCandidates, registerPublishedRecipientLookup } from '../lib/ediel/security/publishedRecipientRegistration'
import { comparePublishedRecipientCandidates, comparePublishedRecipientLookup } from '../lib/ediel/security/publishedRecipientComparison'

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

const pg='/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin/psql'
const host=tmpdir()
if(!host.startsWith('/dev/shm/gridex-par850-'))throw Error('private fixture required')
const cli=['-X','-qAt','-w','-v','ON_ERROR_STOP=1','-h',host,'-p','55850','-U','fixture','-d','postgres']
const q=(v:unknown)=>v==null?'null':"'"+(typeof v==='object'?JSON.stringify(v):String(v)).replaceAll("'","''")+"'"
const bind=(s:string,x:unknown[])=>s.replace(/\$(\d+)/g,(_,n)=>q(x[Number(n)-1]))
function execute(s:string){
 try{return execFileSync(pg,cli,{input:"set statement_timeout='5s';"+s,stdio:['pipe','pipe','pipe'],encoding:'utf8',timeout:8500,maxBuffer:2**21}).trim()}
 catch(e){ const msg=String(e.stderr).match(/ERROR: +([a-zA-Z _0-9.:-]+)/)?.[1]?.slice(0,100) || 'SQL stopped'; console.log('fixture sql',msg);throw Error(msg) }
}
const db={exec:(s:string)=>execute(s),query:(s:string,v:unknown[])=>execute(bind(s,v))}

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
    create table gridex_registry_import.publication_plans(id uuid, decision_id uuid);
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
  `)
},30_000)
beforeEach(async () => {
  await db.exec(`
    begin; insert into public.permitted values ('${admin}');
    insert into public.companies values ('${company}','active',true,false,'active',null,null,null);
    insert into public.platform_actor_routes values ('${route}','${actor}','70101','70101','${wire}','${address}','SCH',null);

    insert into public.actor_electricity_scope_classification_v values ('${actor}','70101',true,true,false,false);

    insert into public.proof values (null);
    insert into gridex_certificate_trust.ca_root_decisions values ('${root}','v3','production',
      now(),'${new Date(certs.v3.root.validFrom).toISOString()}','${new Date(certs.v3.root.validTo).toISOString()}',
      decode('${certs.v3.root.raw.toString('base64')}','base64'),'${createHash('sha256').update(certs.v3.root.raw).digest('hex')}');
    insert into gridex_registry_import.electricity_sources values ('${plan}','${admin}',now());
    insert into gridex_registry_import.publication_plans values ('${plan}','${fileDecisionId}');
    insert into gridex_registry_import.xml_file_decisions values ('${fileDecisionId}','${admin}','${previewId}',
      '${sourceSha256}',repeat('d',64),repeat('e',64),now()-interval '10 minutes');
    insert into gridex_registry_import.write_decisions values ('${fileDecisionId}','${admin}','${proposal}',now()-interval '2 minutes');
    insert into gridex_registry_import.write_previews values ('${proposal}','${previewId}',now()-interval '5 minutes',
      repeat('f',64),'${JSON.stringify([effects])}',null);
    insert into gridex_registry_import.batches values ('${sourceSha256}',repeat('f',64),'${admin}','companies_xml','${ui}','${run}',now(),
      '{"errors":0,"conflicts":0,"reusedExistingRun":false,"routeIds":["${route}"]}');
    insert into public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata) values (null,'${admin}','platform_actor_import_run','${ui}','registry_electricity_source_committed',null);
    ${commitment} commit;
  `)

  await source(certs.v3.second)
  search.mockReset()
  directory()
  guard.mockReset().mockResolvedValue({isAdmin:true,isPlatformAdmin:true,userId:admin})
  rpc.mockReset().mockImplementation(simulate)
})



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


let secondStatus='not-run'
async function simulate(name:string,a:Record<string,unknown>) {
 const reg=name==='ediel_register_recipient_lookup_v1'
 if(!reg && name!=='ediel_registry_recipient_lookup_projection_v1')throw Error('fixture scope')
 const args=[a.p_actor_user_id,a.p_company_id,a.p_route_id,a.p_receiver,...(reg?[a.p_evidence_sha256,a.p_verified]:[a.p_family,a.p_snapshot,a.p_expected])]
 const sql='set role service_role;select public.'+name+'('+args.map(q).join(',')+');'
 if(!reg || !a.p_verified)return {data:JSON.parse(execute(sql)||'null'),error:null}
 
 const directoryInsert="INSERT INTO public.ediel_certificates (id,company_id,scope,environment,usage,purpose,owner_ediel_id,owner_subaddress,certificate_type,message_family,message_type,source,certificate_fingerprint,fingerprint_sha256,public_certificate_pem,valid_from,valid_to,certificate_valid_from,certificate_valid_to,status,encryption_status,secret_reference,metadata,created_by,updated_by,last_validation_at,last_verified_at,is_private_material_available,has_private_material,needs_verification) SELECT '"+id(301)+"',NULL,'platform_shared','production','outbound_recipient','encryption','70101','SCH','smime','PRODAT','PRODAT','expisoft_ldap',upper(fingerprint_sha256),upper(fingerprint_sha256),raw_certificate_pem,valid_from,valid_to,valid_from,valid_to,'active','valid','public://ediel-certificates/'||fingerprint_sha256,jsonb_build_object('lookupMail','"+mailbox+"'),'"+admin+"','"+admin+"',clock_timestamp(),clock_timestamp(),false,false,false from public.platform_actor_certificates where id='"+primary+"' ON CONFLICT(id) DO NOTHING;"
 // A stale ordinary writer that won the lock first must stop the new registration.
 const old=spawn(pg,cli,{stdio:['pipe','pipe','pipe']})
 const oldDone=once(old,'close')
 old.stdin.write("begin; set local idle_in_transaction_session_timeout='12s';"+directoryInsert+"\n\\echo OLD_READY\n")
 const [oldSignal]=await Promise.race([once(old.stdout,'data'),oldDone.then(()=>{throw Error('ordinary insert failed')})])
 if(!String(oldSignal).includes('OLD_READY'))throw Error('old writer missing')
 let concurrent='unexpected'
 try{execute(sql)}catch(e){concurrent=e.message}
 old.stdin.end('rollback;\n')
 if((await oldDone)[0]!==0||concurrent!=='directory_current_proof_required')throw Error('expected concurrent stop')
 console.log('ordinary first blocked registration',concurrent)
 const one=spawn(pg,cli,{stdio:['pipe','pipe','pipe']})
 const done=once(one,'close')
 one.stdin.write("begin;set local idle_in_transaction_session_timeout='10s';"+sql+"\n\\echo RECEIPT_READY\n")
 let raw=''
 try{
   while(!raw.includes('RECEIPT_READY')){const [chunk]=await Promise.race([once(one.stdout,'data'),done.then(()=>{throw Error('early close')})]);raw+=String(chunk)}
   try{execute(sql);secondStatus='unexpected-success'}catch(e){secondStatus=String(e.message)}
 
   const delayed=spawn(pg,cli,{stdio:['pipe','pipe','pipe']})
   const delayedDone=once(delayed,'close')
   let msg=''
   delayed.stderr.on('data',x=>{msg+=x})
   delayed.stdin.end("set application_name='fixture_delayed';set statement_timeout='5s';"+directoryInsert+"\n")
   let overlap=false
   for(let i=0;i<30;i++){
    if(execute("select count(*) from pg_stat_activity where application_name='fixture_delayed' and wait_event_type='Lock' and cardinality(pg_blocking_pids(pid))>0")==='1'){overlap=true;break}
    await new Promise(resolve=>setTimeout(resolve,30))
   }
   one.stdin.end('commit;\n')
   const [rc]=await delayedDone
   console.log('registry first: overlap',overlap,'duplicate stopped',msg.includes('ca_registration_shared_recipient_exists'))
   if(!overlap || rc===0 || !msg.includes('ca_registration_shared_recipient_exists'))throw Error('ordinary guard failed')
 }finally{if(!one.stdin.writableEnded)one.stdin.end('rollback;\n')}
 const [exit]=await done
 if(exit!==0)throw Error('first failed')
 return {data:JSON.parse(raw.split('RECEIPT_READY')[0].trim()),error:null}
}
const query={companyId:company,routeId:route,receiverEdielId:'70101'}
const preview=()=>comparePublishedRecipientCandidates(admin,{...query,family:'PRODAT'},{phase:'binding'})
async function dryRun() {
  execute("update public.platform_actor_certificates set metadata=metadata-'lookupEmail' where id='"+primary+"'")
  const shown=await comparePublishedRecipientLookup(admin,{...query,family:'PRODAT'},{phase:'binding'})
  expect(execute("select count(*) from public.platform_actor_certificates where metadata ? 'lookupEmail'")).toBe("1")
  if(shown.status!=='compared') throw Error('dry run failed')
  return {...query,expectedSha256:shown.evidenceSha256}
}

it('two concurrent transactions preserve one registration with two distinct leaves',async()=>{
 const checked=await dryRun()
 const result=await registerPublishedRecipientLookup(checked)
 console.log('2nd pending session:',secondStatus)
 expect(result).toMatchObject({status:'recorded',count:2,evidenceSha256:checked.expectedSha256,sendAuthorized:false,approved:false})
 expect(secondStatus).toMatch(/lock|ca_registration|ca_candidate|registry_recipient|ca_recipient/)
 expect(await registerPublishedRecipientLookup(checked)).toEqual(result)
 expect(execute("select count(*),count(distinct fingerprint_sha256) from public.ediel_certificates where owner_ediel_id='70101' and company_id is null")).toBe('2|2')
 expect(execute("select count(*) from gridex_certificate_trust.registry_recipient_registrations")).toBe('1')
 expect(execute("select count(*) from public.platform_actor_certificates where metadata ? 'lookupEmail'")).toBe("2")
 expect(execute("select count(*) from public.audit_logs where action='registry_recipient_lookup_email_completed' and metadata->'actorCertificateIds'=jsonb_build_array('"+primary+"'::text)")).toBe('1')
},30000)
