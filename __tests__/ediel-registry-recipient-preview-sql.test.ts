// One in-memory instance. Simulated login, source provenance and local
// membership. Real publication, route matching, PEM and inventory checks.
// Never connects to a directory, signs business data or invokes a sender.
import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { devNull } from 'node:os'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, beforeEach, afterAll, afterEach, expect, it, vi } from 'vitest'
import { previewPublishedRecipients } from '../lib/ediel/security/publishedRecipientPreview'

const { rpc, guard } = vi.hoisted(()=>({rpc:vi.fn(),guard:vi.fn()}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:guard}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc}}))
const db=new PGlite()
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const [company,owner,actor,route,plan,admin,otherCompany,root]=[1,2,3,4,5,6,7,8].map(id)
const mailbox='synthetic@example.invalid'
const sourceSha256='c'.repeat(64)
const read=(file:string)=>readFileSync(new URL('../supabase/'+file,import.meta.url),'utf8')
const sql=(name:string)=>read('migrations/202701206'+name+'.sql')
function definition(text:string,name:string) {
  const offset=text.indexOf('CREATE FUNCTION '+name+'(')
  const tag=text.slice(offset,offset+1200).match(/\bAS (\$\w*\$)/)?.[1]
  if (offset<0 || !tag) throw Error('missing SQL fixture '+name)
  const end=text.indexOf(tag+';',offset)
  if (end<0) throw Error('missing SQL body '+name)
  return text.slice(offset,end+tag.length+1)
}
function sample(cn:string) {
  return new X509Certificate(execFileSync('openssl',['req','-x509','-newkey','rsa:2048',
    '-nodes','-keyout',devNull,'-days','1','-subj',cn],{stdio:['ignore','pipe','pipe'],timeout:10000}))
}

beforeAll(async()=>{
  const base=read('schema.sql')
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema gridex_certificate_trust;
    create schema gridex_registry_import;
    create schema gridex_ediel_readiness;
    create table public.companies(id uuid, status text, is_active boolean, is_paused boolean,
      lifecycle_status text, archived_at timestamptz, closed_at timestamptz, suspended_at timestamptz);
    create table public.platform_actor_routes(id uuid,actor_id uuid,party_id text,interchange_party_id text,wire text,
      communication_address text,subaddress text,application_reference text,
      message_family text default 'PRODAT', environment text default 'production',
      registry_market text default 'EL', status text default 'active', is_verified boolean default true,
      valid_from date, valid_to date,communication_type text default 'smtp',party_id_qualifier text,
      party_id_responsible text,interchange_id_qualifier text,edi_charset text,edi_syntax text);
    create table public.grid_owners(id uuid, platform_market_actor_id uuid, ediel_id text,company_id uuid,
      environment text default 'production');
    create table public.platform_market_actors(id uuid,status text,match_status text,name text,legal_name text);
    create table public.platform_actor_roles(actor_id uuid,actor_role text,is_active boolean);
    create table public.platform_actor_identifiers(actor_id uuid,identifier_type text,identifier_value text,
       is_verified boolean,valid_from date,valid_to date);
    create table public.actor_electricity_scope_classification_v(platform_market_actor_id uuid,ediel_id text,
      is_electricity_grid_owner_scope boolean,has_grid_owner_role boolean,is_dummy_or_test_actor boolean,is_gas_actor boolean);
    create table public.simulated_company_owner(company_id uuid,route_id uuid,owner_id uuid);
    create table public.actor_registry_conflicts();
    create table public.grid_owner_verification_reviews();
    create table public.ediel_parties();
    create table public.ediel_certificates(company_id uuid,owner_ediel_id text,environment text,usage text);
    create table public.platform_actor_certificates(id uuid,actor_id uuid,ediel_id text,valid_from timestamptz,
      valid_to timestamptz,status text,source text,metadata jsonb,raw_certificate_pem text,fingerprint_sha256 text,
      purpose text default 'encryption',environment text default 'production',certificate_type text default 'smime');
    create table gridex_certificate_trust.ca_root_decisions(id uuid,version text,environment text,
      approved_at timestamptz,valid_from timestamptz,valid_to timestamptz,root_der bytea,root_sha256 text);
    create table gridex_certificate_trust.ca_root_revocations(decision_id uuid);
    create table gridex_registry_import.electricity_sources(plan_id uuid, installed_by uuid, installed_at timestamptz,file_time timestamptz);
    create table gridex_registry_import.previous_electricity_stops(prior_plan uuid,route_id uuid,actor_id uuid,
      previous_sha256 text,incoming_sha256 text,old_wire text,old_address text,reason text);
    create table gridex_registry_import.publication_plans(id uuid,decision_id uuid,publication jsonb,
      publication_sha256 text,recorded_at timestamptz);
    create table gridex_registry_import.xml_file_decisions(id uuid,actor_user_id uuid,preview_id uuid,
      source_sha256 text, snapshot_sha256 text, plan_sha256 text, approved_at timestamptz,generated_at timestamptz);
    create table gridex_registry_import.write_decisions(decision_id uuid,actor_user_id uuid,proposal_id uuid);
    create table gridex_registry_import.write_previews(id uuid,preview_id uuid,effects jsonb);
    create table gridex_registry_import.batches(source_sha256 text,actor_user_id uuid,
      source_kind text,ui_run_id uuid,import_run_id uuid,created_at timestamptz,result jsonb,source_bytes bytea);
    create table gridex_registry_import.xml_previews(id uuid,actor_user_id uuid,source_sha256 text,
      plan_sha256 text,snapshot_sha256 text,generated_at timestamptz,received_at timestamptz,source_bytes bytea,review_plan jsonb);
    create table gridex_registry_import.market_records(actor_id uuid,market text,source_sha256 text,record jsonb);
    create function gridex_certificate_trust.lock_ca_root_v1(uuid) returns void language plpgsql as $$
    begin
      if current_setting('role')<>'service_role' or $1 is distinct from '${admin}'::uuid
      then raise exception 'admin_missing' using errcode='42501'; end if;
    end $$;
    create function gridex_ediel_readiness.verified_grid_owner_binding_v1(uuid,uuid,uuid)
      returns boolean language sql stable as $$
      select exists(select from public.simulated_company_owner c where c.company_id=$1 and c.route_id=$2 and c.owner_id=$3) $$;
    create function gridex_registry_import.route_source_v1(uuid)
      returns jsonb language sql as $$
      select jsonb_build_object('status','source_qualified','market',r.registry_market,'routeId',r.id,'countryCode','SE',
         'roles',jsonb_build_array('grid_owner'),'sourceSha256','${sourceSha256}','legalEdielId',r.party_id,
         'actorId',r.actor_id,'legalName','Synthetic') from public.platform_actor_routes r where r.id=$1 $$;
    ${['der_header','certificate_serial','crl_issuer','platform_public_pem','ca_root_fields']
      .map(n=>definition(base,'gridex_certificate_trust.'+n+'_v1')).join('\n')}
    ${definition(sql('79093_platform_recipient_trust'),'gridex_certificate_trust.platform_recipient_routes_v1')}
    ${definition(sql('79242_registry_publication'),'gridex_registry_import.validate_publication_plan_v1')}
    ${definition(sql('79245_ca_recipient_review'),'gridex_certificate_trust.ca_route_digest_v1')}
    ${definition(sql('79246_registry_approved_source'),'gridex_registry_import.electricity_source_hold_v1')}
    ${definition(sql('79270_registry_recipient_registration'),'gridex_certificate_trust.require_registration_inventory_v1')}
    ${sql('79247_registry_published_route')}
    ${sql('79274_registry_recipient_preview')}
    ${sql('79801_registry_recipient_row')}
    create table gridex_certificate_trust.registry_recipient_registrations(
      receiver_ediel_id text,company_id uuid,plan_id uuid,recorded_at timestamptz);
    ${sql('79800_registry_recipient_receipt')}
    insert into public.companies values ('${company}','active',true,false,'active',null,null,null);
    insert into public.platform_actor_routes values ('${route}','${actor}','70101','70101',null,'${mailbox}','SCH',null);
    insert into public.actor_electricity_scope_classification_v values ('${actor}','70101',true,true,false,false);
    insert into gridex_registry_import.electricity_sources values ('${plan}','${admin}',now(),now()-interval '1 hour');
    insert into gridex_registry_import.publication_plans values ('${plan}','${id(9)}');
    insert into gridex_registry_import.xml_file_decisions values ('${id(9)}','${admin}','${id(10)}',
      '${sourceSha256}',repeat('d',64),null,now()-interval '10 minutes',now()-interval '1 hour');
    insert into gridex_registry_import.write_decisions values ('${id(9)}','${admin}','${id(11)}');
    insert into gridex_registry_import.write_previews values ('${id(11)}','${id(10)}','[{"version":4,"previousElectricityHolds":{"stops":[]}}]');
    insert into gridex_registry_import.batches values ('${sourceSha256}','${admin}','companies_xml','${id(12)}','${id(13)}',now(),
      '{"routeIds":["${route}"]}');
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

  const ca=sample('/C=SE/O=Expisoft AB/CN=EDIEL CA v3')
  await db.query("insert into gridex_certificate_trust.ca_root_decisions values ($1,'v3','production',now(),$2,$3,decode($4,'base64'),encode(sha256(decode($4,'base64')),'hex'))",
    [root,new Date(ca.validFrom).toISOString(),new Date(ca.validTo).toISOString(),ca.raw.toString('base64')])
  for (const n of [20,21]) {
    const leaf=sample('/CN=Synthetic '+n+'/emailAddress='+mailbox)
    await db.query(`insert into public.platform_actor_certificates values ($1,$2,'70101',now()-interval '1 hour',
      now()+interval '1 day','valid','expisoft_ldap',$3,$4,$5)`,
      [id(n),actor,JSON.stringify({lookupEmail:mailbox}),leaf.toString(),leaf.fingerprint256])
  }
},30_000)
const procedure='ediel_registry_recipient_preview_v1'
beforeEach(async()=>{
  guard.mockResolvedValue({isAdmin:true,isPlatformAdmin:true,companyId:company,userId:admin})
  rpc.mockImplementation(simulate)
  await db.exec('begin')
})
afterEach(async()=>{ await db.exec('rollback') })
afterAll(async()=>{ await db.close() })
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
  const names=['public.platform_actor_routes','public.platform_actor_certificates','public.ediel_certificates']
  return (await db.query('select '+names.map((name,n)=>'(select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from '+name+' t) as v'+n).join(','))).rows
}
async function first(org=company) {
  guard.mockResolvedValue({isAdmin:true,isPlatformAdmin:true,companyId:org,userId:admin})
  rpc.mockClear()
  const before=await signature()
  const report=await previewPublishedRecipients(org)
  const r=await rpc.mock.results[0]?.value
  if(r?.error) throw Error(r.error.message+' '+r.error.where)
  expect(report).toMatchObject({status:'inventory_only',total:17,registered:false,lookupPerformed:false,
    certificateValidationPerformed:false,approved:false,sendAuthorized:false})
  expect(rpc.mock.calls.map(args=>args[1].p_offset)).toEqual([0,8,16])
  expect(rpc.mock.calls.every(args=>args[0]===procedure)).toBe(true)
  expect(await signature()).toEqual(before)
  if(report.status!=='inventory_only') throw Error('no report')
  expect(report.rows.map(r=>r.receiverEdielId)).toEqual(Array.from({length:17},(_,i)=>String(70101+i)))
  expect(report.rows.slice(1).every(r=>r.reason==='source')).toBe(true)
  expect(JSON.stringify(report)).not.toContain('@')
  expect(report.observation).toBe('per_page')
  expect(report.pages.map(p=>[p.firstRow,p.lastRow])).toEqual([[1,8],[9,16],[17,17]])
  for (const p of report.pages) expect(p.startedAtMs).toBeLessThanOrEqual(p.finishedAtMs)
  return {reason:report.rows[0].reason,leaves:report.rows[0].leaves,issuer:report.hasIssuerDecision,
    prior:report.hasPriorPublication,changed:report.rows[0].addressChanged}
}
const ok={reason:'candidate',leaves:2,issuer:true,prior:false,changed:null}
const raw={p_actor_user_id:admin,p_company_id:company,p_plan_id:null,p_offset:0}
it('reads three pages once each with no directory records, registrations, actor writes or sends',async()=>{
  expect(await first()).toEqual(ok)
  expect((await db.query("select to_regclass('gridex_certificate_trust.directory_searches') t")).rows).toEqual([{t:null}])
})
it('enforces database permissions independently of the simulated admin page',async()=>{
  for(const role of ['anon','authenticated']) expect((await simulate(procedure,raw,role)).error).toMatchObject({code:'42501'})
  expect((await simulate(procedure,{...raw,p_actor_user_id:id(777)})).error).toMatchObject({code:'42501'})
  for(const patch of [{p_company_id:id(777)},{p_plan_id:id(777),p_offset:8},{p_offset:8},{p_plan_id:plan,p_offset:2}]) {
    expect(await simulate(procedure,{...raw,...patch})).toEqual({error:null,data:null})
  }
})
it('isolates another tenant local certificate and route hold',async()=>{
  await db.exec(`insert into public.ediel_certificates values ('${otherCompany}','70101','production','outbound_recipient')`)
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
  [{routeId:route,route_id:route,ownerEdielId:'70101',owner_ediel_id:'70101',lookupMail:mailbox},'candidate'],
])('checks metadata %j',async(metadata,reason)=>{
  await db.query('update public.platform_actor_certificates set metadata=metadata||$1::jsonb where id=$2',[JSON.stringify(metadata),id(20)])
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

it.each(['crlStatus','crl_status'])('checks %s again for a leaf that becomes effective after 79270',async key=>{
  // Deterministic two instants, without sleeping or changing the tested report.
  // The earlier precheck sees the leaf as future. Its original validity date
  // is restored before the report loops over the now-effective set.
  await db.query('update public.platform_actor_certificates set metadata=metadata||$1::jsonb where id=$2',
    [JSON.stringify({[key]:' Revoked '}),id(20)])
  await db.exec(`
    alter function gridex_certificate_trust.require_registration_inventory_v1(uuid,text,uuid,text,boolean)
      rename to earlier_check;
    create function gridex_certificate_trust.require_registration_inventory_v1(uuid,text,uuid,text,boolean)
    returns void language plpgsql as $$
    declare original timestamptz;
    begin
      select valid_from into strict original from public.platform_actor_certificates where id='${id(20)}';
      update public.platform_actor_certificates set valid_from=now()+interval '1 hour' where id='${id(20)}';
      perform gridex_certificate_trust.earlier_check($1,$2,$3,$4,$5);
      update public.platform_actor_certificates set valid_from=original where id='${id(20)}';
    end $$;
  `)
  expect(await first()).toMatchObject({reason:'inventory',leaves:0})
})

it('only compares with a stop belonging to the immediately preceding installation',async()=>{
  const past=id(83),decision=id(84)
  await db.exec(`
    insert into gridex_registry_import.previous_electricity_stops values
      ('${past}','${route}','${actor}',repeat('e',64),'${sourceSha256}',repeat('a',64),'prior@example.invalid','changed_wire');
    update gridex_registry_import.write_previews set effects=jsonb_set(effects,'{0,previousElectricityHolds}',
      jsonb_build_object('priorPlanId','${past}','previousSha256',repeat('e',64),'newSha256','${sourceSha256}',
        'stops',jsonb_build_array(jsonb_build_object('routeId','${route}','actorId','${actor}','family','PRODAT',
          'address','prior@example.invalid','edielId','70101','reason','changed_wire','oldWireSha256',repeat('a',64),
          'candidateWireSha256',(select wire from public.platform_actor_routes)))));
  `)
  expect(await first()).toEqual(ok)
  await db.exec(`
    insert into gridex_registry_import.electricity_sources values ('${past}','${admin}',now()-interval '2 hours',now()-interval '3 hours');
    insert into gridex_registry_import.publication_plans values ('${past}','${decision}');
    insert into gridex_registry_import.xml_file_decisions(id,source_sha256) values ('${decision}',repeat('e',64));
  `)
  expect(await first()).toEqual({...ok,prior:true,changed:true})
  await db.exec("update gridex_registry_import.previous_electricity_stops set previous_sha256=repeat('b',64)")
  expect(await first()).toEqual({...ok,prior:true})
})

async function single(receiver:unknown=70101,org=company,user=admin,role='service_role') {
  await db.exec('savepoint simulated;set local role '+role)
  try {
    const {rows}=await db.query<{r:Record<string,unknown>|null}>('select public.ediel_registry_recipient_row_v1($1,$2,$3) r',
      [user,org,String(receiver)])
    await db.exec('reset role;release savepoint simulated')
    return rows[0].r
  } catch(error) {
    await db.exec('rollback to savepoint simulated;release savepoint simulated')
    throw error
  }
}
const pageOf=async(offset=0,org=company)=>(await simulate(procedure,{...raw,p_company_id:org,p_plan_id:offset?plan:null,p_offset:offset}))
  .data as Record<string,unknown>&{rows:unknown[]}
it('reads one recipient with the same answer as the full list and no writes',async()=>{
  const before=await signature(), full=await pageOf()
  const own=await single()
  expect(own?.rows).toEqual([full.rows[0]])
  for(const key of ['companyId','planId','rootsDigest','hasPriorPublication','total']) expect(own?.[key]).toEqual(full[key])
  // Last page, one row.
  expect((await single(70117))?.rows).toEqual((await pageOf(16)).rows)
  expect(await signature()).toEqual(before)
})
it('repeats superadmin, company and publication checks for one recipient',async()=>{
  for(const role of ['anon','authenticated']) await expect(single(70101,company,admin,role)).rejects.toMatchObject({code:'42501'})
  await expect(single(70101,company,id(777))).rejects.toMatchObject({code:'42501'})
  for(const receiver of ['70199','7010','7010x','']) expect(await single(receiver)).toBeNull()
  expect(await single(70101,id(777))).toBeNull()
  await db.exec(`update public.simulated_company_owner set owner_id='${id(888)}' where company_id='${otherCompany}'`)
  expect((await single(70101,otherCompany))?.rows).toEqual([{state:'held',reason:'route',receiverEdielId:'70101'}])
  await db.exec('update public.companies set is_paused=true')
  expect(await single()).toBeNull()
})
it('includes every other published recipient with the same actor, also blocked ones',async()=>{
  await db.exec(`insert into public.platform_actor_routes(id,actor_id,party_id,interchange_party_id)
    values ('${id(60)}','${actor}','70112','70112'),('${id(61)}','${actor}','70999','70999'),('${id(62)}','${id(63)}','70103','70103')`)
  const full=[...(await pageOf()).rows,...(await pageOf(8)).rows]
  expect((await single())?.rows).toEqual([full[0],full[11]])
})

it('finds a receipt only for the same company, recipient and publication',async()=>{
  const receipt=async(receiver='70101',org=company,user=admin,role='service_role')=>{
    await db.exec('savepoint receipt;set local role '+role)
    try {
      const {rows}=await db.query<{r:Record<string,unknown>|null}>('select public.ediel_registry_recipient_receipt_v1($1,$2,$3) r',[user,org,receiver])
      await db.exec('reset role;release savepoint receipt')
      return rows[0].r
    } catch(error) { await db.exec('rollback to savepoint receipt;release savepoint receipt'); throw error }
  }
  const none={companyId:company,planId:plan,receiverEdielId:'70101',ageMs:null}
  await db.exec(`insert into gridex_certificate_trust.registry_recipient_registrations values
    ('70101','${otherCompany}','${plan}',now()),('70102','${company}','${plan}',now()),('70101','${company}','${id(700)}',now())`)
  expect(await receipt()).toEqual(none)
  await db.exec(`insert into gridex_certificate_trust.registry_recipient_registrations values
    ('70101','${company}','${plan}',now()-interval '1 day'),('70101','${company}','${plan}',now()-interval '5 seconds')`)
  const age=(await receipt())?.ageMs as number
  expect(age).toBeGreaterThanOrEqual(5000)
  expect(age).toBeLessThan(120_000)
  for(const role of ['anon','authenticated']) await expect(receipt('70101',company,admin,role)).rejects.toMatchObject({code:'42501'})
  await expect(receipt('70101',company,id(777))).rejects.toMatchObject({code:'42501'})
  expect(await receipt('7010')).toBeNull()
  expect(await receipt('70101',id(777))).toBeNull()
})
