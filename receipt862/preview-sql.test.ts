// Offline preview only. No directory, registration or PKIX invocation.
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, beforeEach, afterAll, afterEach, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import {previewPublishedRecipients} from '../lib/ediel/security/publishedRecipientPreview'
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
let certs:Record<'v3',ReturnType<typeof synthetic>>
beforeAll(()=>{certs={v3:synthetic('v3')}},90_000)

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
  await installPreview()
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
    insert into gridex_registry_import.publication_plans values ('${plan}','${fileDecisionId}');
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
  await seedPreview()
  search.mockReset()
  search.mockImplementation(()=>{throw Error("no lookup")})
  guard.mockReset().mockResolvedValue({isAdmin:true,isPlatformAdmin:true,userId:admin})
  rpc.mockReset().mockImplementation(simulate)
})
afterEach(async () => {await db.exec('rollback')})
afterAll(async () => {await db.close()})

async function source(other:X509Certificate) {
  const pair=[certs.v3.first,other]
  for (const [i,c] of pair.entries()) {
    await db.query(`insert into public.platform_actor_certificates(id,actor_id,ediel_id,valid_from,valid_to,status,source,metadata,
      raw_certificate_pem,fingerprint_sha256) values ($1,$2,'70101',$3,$4,'valid','expisoft_ldap',$5,$6,$7)
      on conflict (id) do update set valid_from=excluded.valid_from,valid_to=excluded.valid_to,
        raw_certificate_pem=excluded.raw_certificate_pem,fingerprint_sha256=excluded.fingerprint_sha256`,
      [[primary,second][i],actor,new Date(c.validFrom).toISOString(),new Date(c.validTo).toISOString(),
        JSON.stringify({lookupEmail:mailbox}),c.toString(),createHash('sha256').update(c.raw).digest('hex')])
  }
}

const otherCompany=id(111)
const procedure='ediel_registry_recipient_preview_v1'
function sqlFrom(name:string,fn:string) {
  const full = readFileSync(new URL('../registry/'+name+'.sql',import.meta.url),'utf8')
  const start = full.indexOf('CREATE FUNCTION '+fn+'(')
  const end = full.indexOf('$$;',start)
  if (start<0||end<=start) throw Error('unavailable '+fn)
  return full.slice(start,end+3)
}
async function installPreview() {
  await db.exec(`
    alter table public.platform_actor_routes add column valid_from date, add column valid_to date,
      add column communication_type text default 'smtp',add column party_id_qualifier text,
      add column party_id_responsible text,add column interchange_id_qualifier text,
      add column edi_charset text,add column edi_syntax text;
    alter table public.grid_owners add column platform_market_actor_id uuid, add column ediel_id text,
      add column company_id uuid, add column environment text default 'production';
    create table public.platform_market_actors(id uuid,status text,match_status text,name text,legal_name text);
    create table public.platform_actor_roles(actor_id uuid,actor_role text,is_active boolean);
    create table public.platform_actor_identifiers(actor_id uuid,identifier_type text,identifier_value text,
       is_verified boolean,valid_from date,valid_to date);
    create table public.simulated_company_owner(company_id uuid,route_id uuid,owner_id uuid);
    create function gridex_ediel_readiness.verified_grid_owner_binding_v1(uuid,uuid,uuid)
      returns boolean language sql stable as $$
      select exists(select from public.simulated_company_owner c where c.company_id=$1 and c.route_id=$2 and c.owner_id=$3) $$;
    alter table gridex_registry_import.publication_plans add column publication jsonb,
      add column publication_sha256 text, add column recorded_at timestamptz;
    alter table gridex_registry_import.xml_file_decisions add column generated_at timestamptz;
    alter table gridex_registry_import.batches add column source_bytes bytea;
    create table gridex_registry_import.xml_previews(id uuid, actor_user_id uuid, source_sha256 text,
      plan_sha256 text, snapshot_sha256 text,generated_at timestamptz,received_at timestamptz,
      source_bytes bytea,review_plan jsonb);
    create table gridex_registry_import.market_records(actor_id uuid,market text,source_sha256 text,record jsonb);
    create function gridex_registry_import.route_source_v1(uuid)
      returns jsonb language sql as $$
      select jsonb_build_object('status','source_qualified','market',r.registry_market,'routeId',r.id,'countryCode','SE',
         'roles',jsonb_build_array('grid_owner'),'sourceSha256','${sourceSha256}','legalEdielId',r.party_id,
         'actorId',r.actor_id,'legalName','Synthetic') from public.platform_actor_routes r where r.id=$1 $$;
    drop function gridex_certificate_trust.ca_route_digest_v1(text,public.platform_actor_routes);
    drop function gridex_certificate_trust.platform_recipient_routes_v1(text,uuid);
    drop function gridex_registry_import.published_route_hold_v1(uuid,uuid,uuid,uuid);
    ${sqlFrom('20270120679093_platform_recipient_trust','gridex_certificate_trust.platform_recipient_routes_v1')}
    ${sqlFrom('20270120679242_registry_publication','gridex_registry_import.validate_publication_plan_v1')}
    ${sqlFrom('20270120679245_ca_recipient_review','gridex_certificate_trust.ca_route_digest_v1')}
    ${sqlFrom('20270120679246_registry_approved_source','gridex_registry_import.electricity_source_hold_v1')}
    ${readFileSync(new URL('../registry/20270120679247_registry_published_route.sql',import.meta.url),'utf8')}
    ${readFileSync(new URL('../preview-rpc.proposal.sql',import.meta.url),'utf8')}
  `)
}
async function seedPreview() {
  await db.exec(`
    insert into public.companies values ('${otherCompany}','active',true,false,'active',null,null,null);
    insert into public.platform_market_actors values ('${actor}','active','verified','Synthetic','Synthetic');
    insert into public.platform_actor_roles values ('${actor}','grid_owner',true);
    insert into public.platform_actor_identifiers values ('${actor}','EdielId','70101',true,null,null);
    insert into public.grid_owners values ('${owner}','${actor}','70101',null,'production');
    insert into public.simulated_company_owner values ('${company}','${route}','${owner}'),('${otherCompany}','${route}','${owner}');
    insert into gridex_registry_import.market_records values ('${actor}','EL','${sourceSha256}',
      '{"legalName":"Synthetic","routes":[{"environment":"production","market":"EL","messageFamily":"PRODAT",
         "status":"active","isVerified":true,"communicationType":"smtp","communicationAddress":"${mailbox}",
         "partyId":"70101","interchangePartyId":"70101","subaddress":"SCH"}]}');
    update public.platform_actor_routes r set wire=gridex_certificate_trust.ca_route_digest_v1('70101',r);
    update gridex_registry_import.publication_plans set publication=jsonb_build_object(
      'version',1,'entries',(select jsonb_agg(jsonb_build_object('edielId',n::text,'role','grid_owner',
         'status','candidate','reasons','[]'::jsonb) order by n) from generate_series(70101,70117) n),
      'routes',(select jsonb_agg(jsonb_build_object('edielId',n::text,'family',f,
        'status',case when f='PRODAT' and n=70101 then 'candidate' else 'held' end,
        'reason',case when f='PRODAT' and n=70101 then null else 'missing_route' end,
        'routeSha256',case when f='PRODAT' and n=70101 then (select wire from public.platform_actor_routes) end)
          order by n,f) from generate_series(70101,70117) n cross join (values('PRODAT'),('UTILTS')) families(f)));
    update gridex_registry_import.publication_plans set publication_sha256=encode(sha256(convert_to(publication::text,'UTF8')),'hex'),
      recorded_at=now()-interval '1 minute';
    update gridex_registry_import.electricity_sources set file_time=now()-interval '1 hour';
    update gridex_registry_import.xml_file_decisions set generated_at=now()-interval '1 hour';
    update gridex_registry_import.batches set source_bytes=convert_to('synthetic','UTF8'),result=result||jsonb_build_object(
      'importRunId',import_run_id,'uiRunId',ui_run_id);
    insert into gridex_registry_import.xml_previews select d.preview_id,d.actor_user_id,d.source_sha256,d.plan_sha256,
      d.snapshot_sha256,d.generated_at,now()-interval '50 minutes',convert_to('synthetic','UTF8'),
      jsonb_build_object('version',1,'publication',p.publication)
      from gridex_registry_import.xml_file_decisions d cross join gridex_registry_import.publication_plans p;
    update gridex_registry_import.xml_previews set plan_sha256=encode(sha256(convert_to(review_plan::text,'UTF8')),'hex');
    update gridex_registry_import.xml_file_decisions set plan_sha256=(select plan_sha256 from gridex_registry_import.xml_previews);
  `)
}
async function simulate(name:string,a:Record<string,unknown>,role='service_role') {
  if(name!==procedure||!['service_role','authenticated','anon'].includes(role)) throw Error('unauthorized call')
  await db.exec('savepoint simulated;set local role '+role)
  try {
    const {rows}=await db.query<{r:unknown}>('select public.ediel_registry_recipient_preview_v1($1,$2,$3,$4) r',
      [a.p_actor_user_id,a.p_company_id,a.p_plan_id,a.p_offset])
    await db.exec('reset role;release savepoint simulated')
    return {data:rows[0].r,error:null}
  } catch(error) {
    await db.exec('rollback to savepoint simulated;release savepoint simulated')
    return {data:null,error}
  }
}
async function signature() {
  const names=['public.platform_actor_routes','public.platform_actor_certificates','public.ediel_certificates','public.audit_logs',
    'gridex_certificate_trust.directory_searches','gridex_certificate_trust.registry_recipient_registrations']
  return (await db.query('select '+names.map((name,n)=>'(select md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text)::text,\'[]\')) from '+name+' t) as v'+n).join(','))).rows
}
async function first(org=company) {
  rpc.mockClear()
  const before=await signature()
  const report=await previewPublishedRecipients(org)
  const r=await rpc.mock.results[0]?.value
  if(r?.error) throw Error(r.error.message+' '+r.error.where)
  expect(report).toMatchObject({status:'inventory_only',total:17,registered:false,lookupPerformed:false,
    certificateValidationPerformed:false,approved:false,sendAuthorized:false})
  expect(rpc.mock.calls.map(args=>args[1].p_offset)).toEqual([0,8,16])
  expect(search).not.toHaveBeenCalled()
  expect(await signature()).toEqual(before)
  if(report.status!=='inventory_only') throw Error('no report')
  expect(report.rows.map(r=>r.receiverEdielId)).toEqual(Array.from({length:17},(_,i)=>String(70101+i)))
  expect(report.rows.slice(1).every(r=>r.reason==='source')).toBe(true)
  expect(JSON.stringify(report)).not.toContain('@')
  return {reason:report.rows[0].reason,leaves:report.rows[0].leaves,issuer:report.hasIssuerDecision}
}
const ok={reason:'candidate',leaves:2,issuer:true}
const raw={p_actor_user_id:admin,p_company_id:company,p_plan_id:null,p_offset:0}
it('reads three pages once each with no directory records, registrations, actor writes or sends',async()=>{
  expect(await first()).toEqual(ok)
  expect((await db.query('select count(*)::int as n from gridex_certificate_trust.directory_searches')).rows).toEqual([{n:0}])
})
it('enforces database permissions independently of the simulated admin page',async()=>{
  for(const role of ['anon','authenticated']) expect((await simulate(procedure,raw,role)).error).toMatchObject({code:'42501'})
  expect((await simulate(procedure,{...raw,p_actor_user_id:id(777)})).error).toMatchObject({code:'42501'})
  for(const patch of [{p_company_id:id(777)},{p_plan_id:id(777),p_offset:8},{p_offset:8},{p_plan_id:plan,p_offset:2}]) {
    expect(await simulate(procedure,{...raw,...patch})).toEqual({error:null,data:null})
  }
})
it('isolates another tenant local certificate and route hold',async()=>{
  await db.exec(`insert into public.ediel_certificates(company_id,certificate_fingerprint,secret_reference,owner_ediel_id,
     usage,environment,status) values ('${otherCompany}',repeat('b',64),'synthetic','70101','outbound_recipient','production','inactive')`)
  expect(await first()).toEqual(ok)
  expect(await first(otherCompany)).toMatchObject({reason:'existing',leaves:0})
  await db.exec(`update public.simulated_company_owner set owner_id='${id(888)}' where company_id='${otherCompany}'`)
  expect(await first()).toEqual(ok)
  expect(await first(otherCompany)).toMatchObject({reason:'route',leaves:0})
})
it.each([
  ['ambiguous route','insert into public.platform_actor_routes select * from public.platform_actor_routes','route'],
  ['expired route',"update public.platform_actor_routes set valid_to=current_date-1",'route'],
  ['new address',"update public.platform_actor_routes set communication_address='new@example.invalid'",'route'],
  ['gas',"update public.actor_electricity_scope_classification_v set is_gas_actor=true",'route'],
  ['dummy',"update public.actor_electricity_scope_classification_v set is_dummy_or_test_actor=true",'route'],
  ['invalid source',"update gridex_registry_import.xml_previews set source_bytes=convert_to('other','UTF8')",'route'],
  ['blocked status',"update public.platform_actor_certificates set status='invalid'",'inventory'],
  ['expired certificate',"update public.platform_actor_certificates set valid_to=now()-interval '1 minute'",'absent'],
  ['different actor',`update public.platform_actor_certificates set actor_id='${id(888)}'`,'inventory'],
  ['different id',"update public.platform_actor_certificates set ediel_id='70202'",'inventory'],
  ['missing address',"update public.platform_actor_certificates set metadata='{}'",'refresh'],
])('holds %s',async(_name,sql,reason)=>{
  await db.exec(sql)
  expect(await first()).toMatchObject({reason})
})
it.each([
  [{routeId:id(222)},'route_mismatch'],[{routeId:null},'route_mismatch'],
  [{routeId:route,route_id:id(222)},'route_mismatch'],
  [{lookupMail:'other@example.invalid'},'inventory'],
  [{ownerEdielId:'70202'},'inventory'],[{owner_ediel_id:'70202'},'inventory'],
  [{crlStatus:'archived'},'inventory'],[{crl_status:'mismatch'},'inventory'],[{crlStatus:'revoked'},'inventory'],
  [{routeId:route,route_id:route,ownerEdielId:'70101',owner_ediel_id:'70101',lookupMail:address},'candidate'],
])('checks metadata %j',async(metadata,reason)=>{
  await db.query('update public.platform_actor_certificates set metadata=metadata||$1::jsonb where id=$2',[JSON.stringify(metadata),primary])
  expect(await first()).toMatchObject({reason})
})
it('returns no positive CA decision after revocation',async()=>{
  await db.exec(`insert into gridex_certificate_trust.ca_root_revocations values ('${root}')`)
  expect(await first()).toEqual({...ok,issuer:false})
})
it('rejects a paused company',async()=>{
  await db.exec('update public.companies set is_paused=true')
  expect(await previewPublishedRecipients(company)).toMatchObject({status:'unavailable'})
})
