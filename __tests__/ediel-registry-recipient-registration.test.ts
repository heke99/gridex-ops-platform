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
import { registerPublishedRecipientCandidates, registerPublishedRecipientLookup } from '../lib/ediel/security/publishedRecipientRegistration'
import { changeRecipientAddress, readAddressChanges } from '@/lib/ediel/security/recipientAddressChange'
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
    function leaf(name:string, email=mailbox, policy='1.2.752.54.9.2.16.'+(v==='v3'?'2':'1'), usage='keyEncipherment') {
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
      wrongPolicy:leaf('wrong-policy',mailbox,'1.2.752.54.9.2.16.1'),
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
const publicationCheck = readFileSync(new URL('../supabase/migrations/20270120679242_registry_publication.sql', import.meta.url), 'utf8')
  .match(/CREATE FUNCTION gridex_registry_import\.validate_publication_plan_v1\([\s\S]*?END \$\$;/)![0]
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
    ${readFileSync(new URL('../supabase/migrations/20270120679275_registry_recipient_projection_scope.sql', import.meta.url), 'utf8')}
    alter table gridex_registry_import.publication_plans add column publication jsonb;
    ${publicationCheck}
    ${readFileSync(new URL('../supabase/migrations/20270120679274_registry_recipient_preview.sql', import.meta.url), 'utf8')}
    ${readFileSync(new URL('../supabase/migrations/20270120679801_registry_recipient_row.sql', import.meta.url), 'utf8')}
    ${readFileSync(new URL('../supabase/migrations/20270120679803_empty_certificate_rows.sql', import.meta.url), 'utf8')}
    ${readFileSync(new URL('../supabase/migrations/20270120680220_issuer_crl_lists.sql', import.meta.url), 'utf8')
      .match(/CREATE FUNCTION gridex_certificate_trust\.current_issuers_v1\(\)[\s\S]*?\$\$;/)![0]}
    ${readFileSync(new URL('../supabase/migrations/20270120680222_existing_recipient_receipts.sql', import.meta.url), 'utf8')}
    create table public.platform_table_classification(table_name text primary key,kind text,rationale text,null_company_meaning text,classified_by text);
    create schema gridex_ediel_ack_replay;
    create function gridex_ediel_ack_replay.lock_current_graph_v2() returns void language sql as $$ select $$;
    ${readFileSync(new URL('../supabase/migrations/20270120680220_issuer_crl_lists.sql', import.meta.url), 'utf8')
      .match(/CREATE FUNCTION gridex_certificate_trust\.root_pem_v1\([\s\S]*?\$\$;/)![0]}
    ${readFileSync(new URL('../supabase/migrations/20270120680226_recipient_address_change.sql', import.meta.url), 'utf8')}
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
  search.mockReset()
  directory()
  guard.mockReset().mockResolvedValue({isAdmin:true,isPlatformAdmin:true,userId:admin,companyId:company})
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
  if(!registration && name!=='ediel_registry_recipient_candidates_v1' && name!=='ediel_registry_recipient_lookup_projection_v1') throw Error('unapproved RPC')
  const args=[a.p_actor_user_id,a.p_company_id,a.p_route_id,a.p_receiver,...(registration?
    [a.p_evidence_sha256,a.p_verified]:[a.p_family,a.p_snapshot,a.p_expected])]
  await db.exec('savepoint simulated;set local role service_role')
  try {
    const {rows}=await db.query<{r:unknown}>(name==='ediel_register_recipient_lookup_v1'?
      'select public.ediel_register_recipient_lookup_v1($1,$2,$3,$4,$5,$6) r':
      name==='ediel_registry_recipient_lookup_projection_v1'?
      'select public.ediel_registry_recipient_lookup_projection_v1($1,$2,$3,$4,$5,$6,$7) r':
      registration?'select public.ediel_register_recipient_candidates_v1($1,$2,$3,$4,$5,$6) r':
      'select public.ediel_registry_recipient_candidates_v1($1,$2,$3,$4,$5,$6,$7) r',
      args.map(v=>v!==null&&typeof v==='object'?JSON.stringify(v):v))
    await db.exec('reset role;release savepoint simulated')
    return {data:rows[0].r,error:null}
  } catch(error) {
    await db.exec('rollback to savepoint simulated;release savepoint simulated')
    return {data:null,error}
  }
}
const query={companyId:company,routeId:route,receiverEdielId:'70101'}
const preview=()=>comparePublishedRecipientCandidates(admin,{...query,family:'PRODAT'},{phase:'binding'})
async function dryRun() {
  const shown=await preview()
  if(shown.status!=='compared') throw Error('dry run failed')
  return {...query,expectedSha256:shown.evidenceSha256}
}
async function totals() {
  return (await db.query(`select
    (select count(*)::int from public.ediel_certificates) leaves,
    (select count(*)::int from gridex_certificate_trust.registry_recipient_registrations) receipts`)).rows[0]
}
const empty={leaves:0,receipts:0}
it('commits exactly the verified complete receiver set and an immutable historical receipt once',async()=>{
  const checked=await dryRun()
  expect(await totals()).toEqual(empty)
  const result=await registerPublishedRecipientCandidates(checked)
  expect(result).toMatchObject({status:'recorded',count:2,evidenceSha256:checked.expectedSha256,sendAuthorized:false,approved:false})
  expect(await registerPublishedRecipientCandidates(checked)).toEqual(result)
  expect(await totals()).toEqual({leaves:2,receipts:1})
  expect((await db.query(`select id,owner_ediel_id,owner_subaddress,company_id from public.ediel_certificates order by id`)).rows)
    .toEqual([primary,second].map(id=>({id,owner_ediel_id:'70101',owner_subaddress:'SCH',company_id:null})))
  expect((await db.query(`select lists::text like '%BEGIN%' contains_pem,registered_by,route_id,receiver_ediel_id
    from gridex_certificate_trust.registry_recipient_registrations`)).rows)
    .toEqual([{contains_pem:false,registered_by:admin,route_id:route,receiver_ediel_id:'70101'}])
  await expect(db.exec("update gridex_certificate_trust.registry_recipient_registrations set registered_by=null")).rejects.toThrow()
},30_000)

it.each(['revoked','renewed'] as const)('refuses a %s CRL after preview',async kind=>{
  const checked=await dryRun()
  directory(certs.v3[kind])
  expect(await registerPublishedRecipientCandidates(checked)).toEqual(held)
  expect(await totals()).toEqual(empty)
})
it.each(['wrongPolicy','wrongAddress','signingOnly'] as const)('never persists %s',async kind=>{
  await source(certs.v3.invalid![kind])
  expect(await preview()).toMatchObject(held)
  expect(await totals()).toEqual(empty)
})
it.each([
  ['actor',`update public.platform_actor_certificates set actor_id='${id(50)}'`],
  ['receiver sharing address',"update public.platform_actor_certificates set ediel_id='70202'"],
  ['address',"update public.platform_actor_routes set communication_address='other@example.invalid'"],
  ['wire',"update public.platform_actor_routes set wire=repeat('c',64)"],
  ['publication',"update public.proof set hold='changed'"],
  ['registration administration','delete from public.permitted'],
  ['company',"update public.companies set is_paused=true"],
  ['issuer',`insert into gridex_certificate_trust.ca_root_revocations values ('${root}')`],
  ['previous edition',"insert into gridex_certificate_trust.platform_recipient_editions values ('70101',now()+interval '1 day')"],
  ['source freshness',"update gridex_certificate_trust.directory_searches set requested_at=now()-interval '61 minutes'"],
])('holds on changed %s',async(_label,sql)=>{
  const checked=await dryRun()
  await db.exec(sql)
  expect(await registerPublishedRecipientCandidates(checked)).toEqual(held)
  expect(await totals()).toEqual(empty)
})
it('rolls back both leaves when receipt fails after registration',async()=>{
  const checked=await dryRun()
  await db.exec(`create function public.reject_receipt() returns trigger language plpgsql as $$
    begin raise exception 'test_receipt_error'; end $$;
    create trigger reject_receipt before insert on gridex_certificate_trust.registry_recipient_registrations
    for each row execute function public.reject_receipt();`)
  expect(await registerPublishedRecipientCandidates(checked)).toEqual(held)
  const last=await rpc.mock.results.at(-1)?.value
  expect(last?.error?.message).toEqual('test_receipt_error')
  expect(await totals()).toEqual(empty)
})
it('checks current authenticated administrator again before attempting to commit',async()=>{
  const checked=await dryRun()
  guard.mockResolvedValueOnce({isAdmin:true,isPlatformAdmin:true,userId:admin,companyId:company})
    .mockResolvedValueOnce({isAdmin:true,isPlatformAdmin:false,userId:admin,companyId:company})
  expect(await registerPublishedRecipientCandidates(checked)).toEqual(held)
  expect(await totals()).toEqual(empty)
})

it('registers both current issuer versions and records both list fingerprints',async()=>{
  const older=certs.v2.root
  await db.query(`insert into gridex_certificate_trust.ca_root_decisions
    values ($1,'v2','production',now(),$2,$3,$4,$5)`,[id(99),new Date(older.validFrom).toISOString(),
      new Date(older.validTo).toISOString(),older.raw,createHash('sha256').update(older.raw).digest('hex')])
  await source(certs.v2.first)
  const checked=await dryRun()
  expect(await registerPublishedRecipientCandidates(checked)).toMatchObject({status:'recorded',count:2})
  const {rows}=await db.query('select lists from gridex_certificate_trust.registry_recipient_registrations')
  expect(rows).toEqual([{lists:version.map(v=>expect.objectContaining({version:v,
    crlSha256:createHash('sha256').update(certs[v].clean).digest('hex')}))}])
})
it('prevents stale expiry in the actor cache from becoming registration evidence',async()=>{
  await db.exec("update public.platform_actor_certificates set valid_to=valid_to+interval '1 day'")
  expect(await registerPublishedRecipientCandidates(await dryRun())).toEqual(held)
  expect(await totals()).toEqual(empty)
})
it.each([
  ['wire', "update public.platform_actor_routes set wire=repeat('d',64)"],
  ['subaddress', "update public.platform_actor_routes set subaddress=null"],
  ['issuer', `insert into gridex_certificate_trust.ca_root_revocations values ('${root}')`],
  ['source', "update public.platform_actor_certificates set ediel_id='70202'"],
  ['administrator','delete from public.permitted'],
])('rejects last-instant %s changes after PKIX in the final transaction',async(_label,sql)=>{
  const checked=await dryRun()
  const changed=vi.fn()
  rpc.mockImplementation(async(name:string,args:Record<string,unknown>)=>{
    if(args.p_verified) {
      await db.exec(sql)
      changed()
    }
    return simulate(name,args)
  })
  expect(await registerPublishedRecipientCandidates(checked)).toEqual(held)
  expect(changed).toHaveBeenCalledOnce()
  expect(await totals()).toEqual(empty)
})
it.each(['age','list','receiver','projection'] as const)('rejects an inconsistent %s at the boundary',async field=>{
  const checked=await dryRun()
  rpc.mockImplementation(async(name:string,args:Record<string,unknown>)=>{
    if(args.p_verified) {
      const data=structuredClone(args.p_verified) as {verifiedAt:string,lists:{crlSha256:string}[],
        candidate:{projection:{searchId:string}},expected:{receiverEdielId:string}}
      if(field==='age') data.verifiedAt=new Date(Date.now()-120_000).toISOString()
      if(field==='list') data.lists[0].crlSha256='0'.repeat(64)
      if(field==='receiver') data.expected.receiverEdielId='70202'
      if(field==='projection') data.candidate.projection.searchId=id(77)
      return simulate(name,{...args,p_verified:data})
    }
    return simulate(name,args)
  })
  expect(await registerPublishedRecipientCandidates(checked)).toEqual(held)
  expect(await totals()).toEqual(empty)
})
it('recovers the exact receipt when the commit succeeds but its reply is lost',async()=>{
  const checked=await dryRun()
  rpc.mockImplementation(async(name:string,args:Record<string,unknown>)=>{
    const result=await simulate(name,args)
    if(args.p_verified) throw Error('response lost')
    return result
  })
  expect(await registerPublishedRecipientCandidates(checked)).toEqual(held)
  expect(await totals()).toEqual({leaves:2,receipts:1})
  expect(await registerPublishedRecipientCandidates({...checked,receiverEdielId:'70202'})).toEqual(held)
  expect(await registerPublishedRecipientCandidates({...checked,companyId:id(72)})).toEqual(held)
  expect(await registerPublishedRecipientCandidates(checked)).toMatchObject({status:'recorded',count:2,approved:false,sendAuthorized:false})
  expect(await totals()).toEqual({leaves:2,receipts:1})
})
it.each(['anon','authenticated'])('never grants %s direct registration or ledger access',async role=>{
  const {rows}=await db.query(`select
    has_function_privilege($1,'public.ediel_register_recipient_candidates_v1(uuid,uuid,uuid,text,text,jsonb)','execute') as can_register,
    has_table_privilege($1,'gridex_certificate_trust.registry_recipient_registrations','select') as can_read`,[role])
  expect(rows).toEqual([{can_register:false,can_read:false}])
})

// Append to ediel-registry-recipient-registration.test.ts.
// Shape mirrors the directory insert, including ordinary ON CONFLICT(id).
async function alternateInsert(overrides:Record<string,string|null>) {
  const values = {id:id(301),...overrides}
  return db.query(`insert into public.ediel_certificates
   select (jsonb_populate_record(null::public.ediel_certificates,
      (to_jsonb(c)||jsonb_build_object('metadata',jsonb_build_object('lookupMail',c.metadata->>'lookupMail')))||$2::jsonb)).*
   from public.ediel_certificates c where c.id=$1
   on conflict(id) do nothing returning id`,[primary,JSON.stringify(values)])
}
it('guards the registered leaf when a delayed shared directory insert carries another id',async()=>{
  const receipt=await registerPublishedRecipientCandidates(await dryRun())
  expect(receipt.status).toBe('recorded')
  await db.exec('savepoint before_duplicate')
  await expect(alternateInsert({})).rejects.toMatchObject({code:'GX270',message:'ca_registration_shared_recipient_exists'})
  await db.exec('rollback to savepoint before_duplicate')
  expect(await totals()).toEqual({leaves:2,receipts:1})
  expect((await alternateInsert({id:primary})).rows).toEqual([])
  expect(await totals()).toEqual({leaves:2,receipts:1})
  const untouched=(await db.query("select id,metadata->>'registrationId' as receipt from public.ediel_certificates order by id")).rows
  if(receipt.status!=='recorded') throw Error('missing test receipt')
  expect(untouched).toEqual([primary,second].map(id=>({id,receipt:receipt.registrationId})))
})

it('preserves a local stop on the existing registered leaf and allows ordinary status changes',async()=>{
  expect((await registerPublishedRecipientCandidates(await dryRun())).status).toBe('recorded')
  await db.query("update public.ediel_certificates set status='revoked' where id=$1",[primary])
  await db.exec('savepoint before_retry')
  await expect(alternateInsert({})).rejects.toMatchObject({code:'GX270'})
  await db.exec('rollback to savepoint before_retry')
  expect((await db.query('select status from public.ediel_certificates where id=$1',[primary])).rows)
    .toEqual([{status:'revoked'}])
  expect(await totals()).toEqual({leaves:2,receipts:1})
})

const independentInserts:Record<string,string|null>[]=[
  {owner_ediel_id:'70202'}, {owner_subaddress:null}, {owner_subaddress:'OTHER'}, {owner_party_id:id(302)},
  {environment:'test'}, {source:'manual'}, {message_family:'UTILTS',message_type:'UTILTS'}, {purpose:'signing'},
]
it.each(independentInserts)('does not reassign the owner or block an independent insert %j',async changes=>{
  expect((await registerPublishedRecipientCandidates(await dryRun())).status).toBe('recorded')
  expect((await alternateInsert(changes)).rows).toEqual([{id:id(301)}])
  expect(await totals()).toEqual({leaves:3,receipts:1})
})

it('does not treat a new certificate for the same recipient as a duplicate',async()=>{
  expect((await registerPublishedRecipientCandidates(await dryRun())).status).toBe('recorded')
  const rotation=certs.v2.first
  const hash=createHash('sha256').update(rotation.raw).digest('hex').toUpperCase()
  expect((await alternateInsert({fingerprint_sha256:hash,certificate_fingerprint:hash,
    public_certificate_pem:rotation.toString()})).rows).toEqual([{id:id(301)}])
  expect(await totals()).toEqual({leaves:3,receipts:1})
})

it.each(['fresh','expired','superseded'] as const)('checks the original company search after receipt insertion (%s)',async mode=>{
  await db.query('update gridex_certificate_trust.directory_searches set company_id=$1',[id(813)])
  await db.query(`insert into gridex_certificate_trust.directory_searches
    (id,address,reason,requested_at,completed_at,result,answered_by)
    values ($1,$2,'missing',now(),now(),'reused',$3)`,[id(814),address,id(51)])
  const checked=await dryRun()
  // Simulate crossing the boundary immediately after the final 79269 call.
  // This fixture omits the unrelated immutable search-log trigger.
  if(mode!=='fresh') await db.exec(`create function public.rotate_source() returns trigger language plpgsql as $$
     begin
       ${mode==='expired' ? "update gridex_certificate_trust.directory_searches set requested_at=now()-interval '61 minutes' where answered_by is null;" :
         "insert into gridex_certificate_trust.directory_searches(address,reason,result) values ('"+address+"','missing','pending');"}
       return new;
     end $$;
     create trigger rotate_source after insert on gridex_certificate_trust.registry_recipient_registrations
     for each row execute function public.rotate_source();`)
  const result=await registerPublishedRecipientCandidates(checked)
  if(mode==='fresh') {
    expect(result).toMatchObject({status:'recorded',count:2})
    expect((await db.query('select search_id from gridex_certificate_trust.registry_recipient_registrations')).rows)
      .toEqual([{search_id:id(814)}])
  } else {
    expect(result).toEqual(held)
    expect((await rpc.mock.results.at(-1)?.value)?.error?.message).toBe('ca_registration_original_search_expired')
    expect(await totals()).toEqual(empty)
  }
})
const pairedDryRun=()=>comparePublishedRecipientLookup(admin,{...query,family:'PRODAT'},{phase:'binding'})
async function missingAddress(which:string) {
  await db.query("update public.platform_actor_certificates set metadata=metadata-'lookupEmail' where id=$1",[which])
}
async function addressCount() {
  const {rows}=await db.query<{n:number}>("select count(*)::int as n from public.platform_actor_certificates where metadata ? 'lookupEmail'")
  return rows[0].n
}
it('temporarily supplies an exact missing address, then persists only with full registration and audit',async()=>{
  await missingAddress(primary)
  const proof=await pairedDryRun()
  expect(await totals()).toEqual(empty)
  expect(await addressCount()).toBe(1)
  expect(await preview()).toMatchObject(held)
  if(proof.status!=='compared') throw Error('missing paired proof')
  const args={...query,expectedSha256:proof.evidenceSha256}
  const saved=await registerPublishedRecipientLookup(args)
  expect(saved).toMatchObject({status:'recorded',count:2,approved:false,sendAuthorized:false})
  expect(await registerPublishedRecipientLookup(args)).toEqual(saved)
  expect(await addressCount()).toBe(2)
  expect((await db.query(`select metadata->'actorCertificateIds' as ids from public.audit_logs
    where action='registry_recipient_lookup_email_completed'`)).rows).toEqual([{ids:[primary]}])
})
it('refuses an unreviewed extra address change and rolls back both temporary amendments',async()=>{
  await missingAddress(primary)
  const proof=await pairedDryRun()
  if(proof.status!=='compared') throw Error('missing paired proof')
  await missingAddress(second)
  expect(await registerPublishedRecipientLookup({...query,expectedSha256:proof.evidenceSha256})).toEqual(held)
  expect(await totals()).toEqual(empty)
  expect(await addressCount()).toBe(0)
})
it('rolls back both registration and metadata if audit is skipped by a trigger',async()=>{
  await missingAddress(primary)
  const proof=await pairedDryRun()
  if(proof.status!=='compared') throw Error('missing paired proof')
  await db.exec(`create function public.reject_amendment_audit() returns trigger language plpgsql as $$
    begin return null; end $$;
    create trigger reject_amendment_audit before insert on public.audit_logs for each row
    execute function public.reject_amendment_audit();`)
  expect(await registerPublishedRecipientLookup({...query,expectedSha256:proof.evidenceSha256})).toEqual(held)
  expect(await totals()).toEqual(empty)
  expect(await addressCount()).toBe(1)
})
for(const missing of [true,false]) {
  it.each([{ownerEdielId:'70202'},{owner_ediel_id:'70202'},{lookupMail:'other@example.invalid'},
    {crlStatus:'mismatch'},{crl_status:'not_yet_valid'},{crl_status:'archived'},{crlStatus:'deleted'}])(
    'blocks conflicting metadata %j with or without prior lookup address',async patch=>{
      if(missing) await missingAddress(primary)
      await db.query('update public.platform_actor_certificates set metadata=metadata||$2::jsonb where id=$1',[primary,JSON.stringify(patch)])
      expect(await pairedDryRun()).toMatchObject(held)
      expect(await totals()).toEqual(empty)
      expect(await addressCount()).toBe(missing?1:2)
    })
}

const badAliases=[
  {route_id:id(950)},{routeId:route,route_id:id(950)},{route_id:route,routeId:id(950)},
  {routeId:null},{route_id:null},{routeId:''},{route_id:''},{routeId:42},{route_id:[route]},
  {routeId:route,route_id:null},{routeId:null,route_id:route},
  {ownerEdielId:null},{owner_ediel_id:null},{ownerEdielId:70101},{owner_ediel_id:70101},
  {ownerEdielId:'70101',owner_ediel_id:'70202'},
  {lookupMail:null},{lookupMail:[mailbox]},{lookupEmail:null},{lookupEmail:[mailbox]},
  {lookupMail:mailbox,lookupEmail:'other@example.invalid'},
  {crlStatus:'valid',crl_status:'archived'},{crl_status:'valid',crlStatus:'mismatch'},
]
const inventory=async()=> (await db.query('select id,metadata,updated_at from public.platform_actor_certificates order by id')).rows
const audit=async()=> (await db.query('select * from public.audit_logs order by id')).rows
const conflictingInventory=[
  ...badAliases,
  {ownerEdielId:'70202'},{owner_ediel_id:'70202'},{lookupMail:'other@example.invalid'},
  {routeId:id(950)},{crlStatus:'mismatch'},{crl_status:'not_yet_valid'},{crlStatus:'archived'},
  {crl_status:'deleted'},{crlStatus:'revoked'},{crl_status:'invalid'},{crlStatus:'suspended'},
  {crl_status:'inactive'},{crlStatus:'validation_failed'},
]
for(const paired of [false,true]) {
  const operation=paired?'paired':'ordinary'
  it.each(badAliases)(operation+' refuses ambiguous or malformed evidence before projection: %j',async patch=>{
    if(paired) await missingAddress(primary)
    await db.query('update public.platform_actor_certificates set metadata=metadata||$2::jsonb where id=$1',
      [second,JSON.stringify(patch)])
    const before=await inventory(), history=await audit()
    // Prove the final locked guard independently of the earlier projection.
    await db.exec('savepoint guard_only')
    await expect(db.query('select gridex_certificate_trust.require_registration_inventory_v1($1,$2,$3,$4,$5)',
      [actor,query.receiverEdielId,route,mailbox,paired])).rejects.toMatchObject({
        code:'routeId' in patch || 'route_id' in patch?'GX273':'GX274',
      })
    await db.exec('rollback to savepoint guard_only;release savepoint guard_only')
    const failure=vi.fn()
    const result=paired?await comparePublishedRecipientLookup(admin,{...query,family:'PRODAT'},{phase:'binding'},undefined,failure)
      :await preview()
    expect(result).toMatchObject(held)
    expect(rpc).toHaveBeenCalledOnce()
    if ('routeId' in patch || 'route_id' in patch) {
      expect((await rpc.mock.results[0].value)?.error?.code).toBe('GX273')
      if (paired) expect(failure).toHaveBeenCalledWith('route_mismatch')
    }
    expect(await inventory()).toEqual(before)
    expect(await totals()).toEqual(empty)
    expect(await audit()).toEqual(history)
  })
  it.each(conflictingInventory)(operation+' checks the final inventory under lock after PKIX: %j',async patch=>{
    if(paired) await missingAddress(primary)
    const shown=await (paired?pairedDryRun():preview())
    if(shown.status!=='compared') throw Error('missing proof before change')
    const save=paired?registerPublishedRecipientLookup:registerPublishedRecipientCandidates
    const history=await audit()
    let original:unknown
    rpc.mockImplementation(async(name:string,args:Record<string,unknown>)=>{
      if(args.p_verified) {
        await db.query('update public.platform_actor_certificates set metadata=metadata||$2::jsonb where id=$1',
          [second,JSON.stringify(patch)])
        original=await inventory()
      }
      return simulate(name,args)
    })
    expect(await save({...query,expectedSha256:shown.evidenceSha256})).toEqual(held)
    expect(original).toBeDefined()
    expect(await inventory()).toEqual(original)
    expect(await totals()).toEqual(empty)
    expect((await db.query("select * from public.audit_logs where action='registry_recipient_lookup_email_completed'")).rows).toEqual([])
    expect(await audit()).toEqual(history)
    if('routeId' in patch || 'route_id' in patch) expect((await rpc.mock.results.at(-1)?.value)?.error?.code).toBe('GX273')
  })
  it.each([{route_id:route},{routeId:route,route_id:route}])(operation+' preserves exact route keys %j',async keys=>{
    if(paired) await missingAddress(primary)
    await db.query('update public.platform_actor_certificates set metadata=metadata||$1::jsonb',
      [JSON.stringify({...keys,lookupMail:mailbox.toUpperCase(),ownerEdielId:'70101',owner_ediel_id:'70101'})])
    const shown=await (paired?pairedDryRun():preview())
    if(shown.status!=='compared') throw Error('missing proof with route keys')
    const save=paired?registerPublishedRecipientLookup:registerPublishedRecipientCandidates
    expect(await save({...query,expectedSha256:shown.evidenceSha256})).toMatchObject({status:'recorded',count:2})
    expect(await totals()).toEqual({leaves:2,receipts:1})
    expect(await inventory()).toMatchObject([primary,second].map(id=>({id,metadata:{...keys,lookupEmail:mailbox}})))
  })
  it(operation+' accepts the current route and matching explicit aliases',async()=>{
    await db.query('update public.platform_actor_certificates set metadata=metadata||$1::jsonb',
      [JSON.stringify({ownerEdielId:'70101',owner_ediel_id:'70101',lookupMail:mailbox,routeId:route,crlStatus:'not_checked'})])
    const shown=await (paired?pairedDryRun():preview())
    if(shown.status!=='compared') throw Error('missing proof for matching route')
    const save=paired?registerPublishedRecipientLookup:registerPublishedRecipientCandidates
    expect(await save({...query,expectedSha256:shown.evidenceSha256})).toMatchObject({status:'recorded',count:2})
    expect(await totals()).toEqual({leaves:2,receipts:1})
  })
}

it('stops before the SQL write if the same administrator changes the selected company',async()=>{
  const checked=await dryRun()
  guard.mockResolvedValueOnce({isAdmin:true,isPlatformAdmin:true,userId:admin,companyId:company})
    .mockResolvedValueOnce({isAdmin:true,isPlatformAdmin:true,userId:admin,companyId:id(72)})
  expect(await registerPublishedRecipientCandidates(checked)).toEqual(held)
  expect(await totals()).toEqual(empty)
})

// Hela kedjan i samma databas: rapporten, den valda raden, jämförelsen och
// registreringen. Raden är den som den nattliga kontrollen skapar.
async function emptyRow(patch:Record<string,unknown>={}) {
  await db.query(`insert into public.platform_actor_certificates
    select (jsonb_populate_record(null::public.platform_actor_certificates,$1::jsonb)).*`,
    [JSON.stringify({id:id(400),actor_id:actor,ediel_id:'70101',environment:'production',certificate_type:'unknown',
      purpose:'encryption',status:'missing',source:'auto_readiness_missing_certificate',created_at:'2026-06-14T00:00:00Z',
      updated_at:'2026-06-14T00:00:00Z',metadata:{reason:'missing',created_by:'gridex_refresh_actor_certificate_statuses'},...patch})])
}
async function publish() {
  await db.query('update gridex_registry_import.publication_plans set publication=$1',[JSON.stringify({version:1,
    entries:[{edielId:'70101',role:'grid_owner',status:'candidate',reasons:[]}],
    routes:[{edielId:'70101',family:'PRODAT',status:'candidate',reason:null,routeSha256:wire},
      {edielId:'70101',family:'UTILTS',status:'held',reason:'missing_route',routeSha256:null}]})])
}
type Report={rows:{state:string;inventory:string;leaves:number}[]}|null
async function report() {
  await db.exec('set local role service_role')
  const {rows}=await db.query<{list:Report;one:Report}>(`select
    public.ediel_registry_recipient_preview_v1($1,$2,null,0) list,public.ediel_registry_recipient_row_v1($1,$2,'70101') one`,[admin,company])
  await db.exec('reset role')
  expect(rows[0].list?.rows).toHaveLength(1)
  expect(rows[0].one?.rows).toEqual(rows[0].list?.rows)
  return {inventory:rows[0].list?.rows[0].inventory,leaves:rows[0].list?.rows[0].leaves}
}
it('ignores an entirely empty placeholder from the report through the registration and leaves it untouched',async()=>{
  await publish()
  expect(await report()).toEqual({inventory:'candidate',leaves:2})
  await emptyRow()
  const before=await inventory()
  expect(await report()).toEqual({inventory:'candidate',leaves:2})
  const checked=await dryRun()
  expect(await registerPublishedRecipientCandidates(checked)).toMatchObject({status:'recorded',count:2})
  expect(await totals()).toEqual({leaves:2,receipts:1})
  expect(await inventory()).toEqual(before)
  expect(await report()).toEqual({inventory:'existing',leaves:0})
})
it('completes a missing lookup address next to an empty placeholder without amending the placeholder',async()=>{
  await publish()
  await missingAddress(primary)
  await emptyRow()
  expect(await report()).toEqual({inventory:'refresh',leaves:2})
  const proof=await pairedDryRun()
  if(proof.status!=='compared') throw Error('missing paired proof')
  expect(await registerPublishedRecipientLookup({...query,expectedSha256:proof.evidenceSha256})).toMatchObject({status:'recorded',count:2})
  expect(await addressCount()).toBe(2)
  expect((await inventory()).at(-1)).toMatchObject({id:id(400),metadata:{reason:'missing'}})
})
it('never turns a placeholder alone into a certificate',async()=>{
  await publish()
  await emptyRow()
  await db.query('delete from public.platform_actor_certificates where id<>$1',[id(400)])
  expect(await report()).toEqual({inventory:'absent',leaves:0})
  expect(await preview()).toMatchObject(held)
  expect(await totals()).toEqual(empty)
})
it.each<[string,Record<string,unknown>,string]>([
  ['missing with a certificate',{raw_certificate_pem:'certificate'},'inventory'],
  ['missing with an empty text',{raw_certificate_pem:''},'inventory'],
  ['missing with a fingerprint',{fingerprint_sha256:'a'.repeat(64)},'inventory'],
  ['missing with a start date',{valid_from:'2026-01-01T00:00:00Z'},'inventory'],
  ['missing with an end date',{valid_to:'2099-01-01T00:00:00Z'},'inventory'],
  ['missing with a serial number',{serial_number:'10'},'inventory'],
  ['missing with a revocation',{metadata:{crlStatus:'revoked'}},'inventory'],
  ['missing for another owner',{metadata:{ownerEdielId:'70202'}},'inventory'],
  ['missing for another route',{metadata:{routeId:id(950)}},'route_mismatch'],
  ['unknown without dates',{status:'unknown'},'inventory'],
  ['valid without dates',{status:'valid'},'inventory'],
  ['invalid without dates',{status:'invalid'},'inventory'],
  ['mismatch without dates',{status:'mismatch'},'inventory'],
  ['empty for another actor',{actor_id:id(951)},'inventory'],
  ['empty for another Ediel-id',{ediel_id:'70202'},'inventory'],
  ['empty without an Ediel-id',{ediel_id:null},'inventory'],
  ['empty without an actor',{actor_id:null},'inventory'],
  ['empty with a source address',{source_url:'https://source.example.invalid/row'},'inventory'],
])('still holds a row that is %s in every step',async(_label,patch,reason)=>{
  await publish()
  const checked=await dryRun()
  await emptyRow(patch)
  expect(await report()).toEqual({inventory:reason,leaves:0})
  expect(await preview()).toMatchObject(held)
  expect(await registerPublishedRecipientCandidates(checked)).toEqual(held)
  expect(await totals()).toEqual(empty)
})
it.each([
  [{status:'unknown',metadata:{ownerEdielId:'70202'}},'GX274'],
  [{metadata:{crl_status:'revoked'}},'GX274'],
  [{metadata:{route_id:id(950)}},'GX273'],
  [{raw_certificate_pem:'certificate'},'GX274'],
  [{actor_id:id(951)},'GX274'],
  [{ediel_id:'70202'},'GX274'],
  [{ediel_id:null},'GX274'],
  [{actor_id:null},'GX274'],
])('keeps the locked inventory guard for %j',async(patch,code)=>{
  const guardOnly=()=>db.query('select gridex_certificate_trust.require_registration_inventory_v1($1,$2,$3,$4,false)',
    [actor,'70101',route,mailbox])
  await emptyRow()
  await guardOnly()
  await emptyRow({id:id(401),...patch})
  await db.exec('savepoint guard_only')
  await expect(guardOnly()).rejects.toMatchObject({code})
  await db.exec('rollback to savepoint guard_only')
})
it.each(['anon','authenticated','service_role'])('gives %s no direct access to the shared row rule',async role=>{
  expect((await db.query(`select has_function_privilege($1,
    'gridex_certificate_trust.empty_certificate_row_v1(public.platform_actor_certificates)','execute') allowed`,[role])).rows)
    .toEqual([{allowed:false}])
})

// Nätägare som redan har certifikat får kvitto genom samma knapp, utan nya rader.
const oldAddress='70101@ediel.se'
const existingColumns=`id,company_id,scope,environment,usage,purpose,owner_ediel_id,owner_subaddress,certificate_type,message_family,message_type,source,
  certificate_fingerprint,fingerprint_sha256,public_certificate_pem,valid_from,valid_to,certificate_valid_from,certificate_valid_to,
  status,encryption_status,secret_reference,needs_verification,metadata,created_at,updated_at`
async function existing(lookupMail:string|null,patch:Record<string,unknown>={}) {
  // Raderna fanns före provet. Bolagets egna ändringslogg hör till ett annat prov.
  await db.exec('set local session_replication_role=replica')
  for(const [i,c] of [certs.v3.first,certs.v3.second].entries()) await db.query(`insert into public.ediel_certificates
    (${existingColumns}) select ${existingColumns} from jsonb_populate_record(null::public.ediel_certificates,$1::jsonb)`,[JSON.stringify({
      id:id(500+i),scope:'platform_shared',environment:'production',usage:'outbound_recipient',purpose:'encryption',
      owner_ediel_id:'70101',owner_subaddress:'SCH',certificate_type:'smime',message_family:'PRODAT',message_type:'PRODAT',source:'expisoft_ldap',
      certificate_fingerprint:createHash('sha256').update(c.raw).digest('hex').toUpperCase(),
      fingerprint_sha256:createHash('sha256').update(c.raw).digest('hex').toUpperCase(),public_certificate_pem:c.toString(),
      valid_from:new Date(c.validFrom).toISOString(),valid_to:new Date(c.validTo).toISOString(),
      certificate_valid_from:new Date(c.validFrom).toISOString(),certificate_valid_to:new Date(c.validTo).toISOString(),
      status:'active',encryption_status:'valid',secret_reference:'public://ediel-certificates/'+i,needs_verification:false,
      metadata:{lookupMail,crlStatus:'not_checked'},created_at:'2026-06-14T00:00:00Z',updated_at:'2026-06-14T00:00:00Z',...(i?{}:patch)})])
  await db.exec('set local session_replication_role=origin')
}
const shared=async()=>(await db.query<{id:string;metadata:Record<string,unknown>}>('select id,metadata from public.ediel_certificates order by id')).rows
async function lookupRegister() {
  const proof=await pairedDryRun()
  if(proof.status!=='compared') return proof
  return registerPublishedRecipientLookup({...query,expectedSha256:proof.evidenceSha256})
}
it('gives existing certificates a receipt without adding or changing a row',async()=>{
  await publish(); await existing(mailbox)
  const before=await shared()
  expect(await report()).toEqual({inventory:'unchecked',leaves:2})
  expect(await lookupRegister()).toMatchObject({status:'recorded',count:2,sendAuthorized:false})
  expect(await totals()).toEqual({leaves:2,receipts:1})
  expect(await shared()).toEqual(before)
  expect((await db.query<{ids:string[]}>(`select array(select v->>'id' from jsonb_array_elements(leaves) v order by 1) ids
    from gridex_certificate_trust.registry_recipient_registrations`)).rows).toEqual([{ids:[id(500),id(501)]}])
  expect(await report()).toEqual({inventory:'existing',leaves:0})
})
it('corrects the old search address only for the same certificate and owner and keeps the old value',async()=>{
  await publish(); await existing(oldAddress)
  expect(await report()).toEqual({inventory:'refresh',leaves:2})
  expect(await lookupRegister()).toMatchObject({status:'recorded',count:2})
  expect((await shared()).map(r=>r.metadata)).toEqual([0,1].map(()=>({lookupMail:mailbox,previousLookupMail:oldAddress,crlStatus:'not_checked'})))
  expect((await db.query(`select entity_type,metadata->'previousAddresses' old from public.audit_logs
    where action='registry_recipient_lookup_address_corrected'`)).rows).toEqual([{entity_type:'ediel_certificates',
      old:{[id(500)]:{from:oldAddress,to:mailbox},[id(501)]:{from:oldAddress,to:mailbox}}}])
  expect(await report()).toEqual({inventory:'existing',leaves:0})
})
it.each<[string,string|null,Record<string,unknown>,string]>([
  ['another old address','annan@example.invalid',{},''],
  ['a missing address',null,{},''],
  ['a revoked certificate',mailbox,{status:'revoked'},''],
  ['a suspended certificate',mailbox,{encryption_status:'suspended'},''],
  ['a certificate awaiting verification',mailbox,{needs_verification:true},''],
  ['a certificate owned by the company',mailbox,{company_id:company,scope:'company_specific'},''],
  ['another owner of the same certificate',oldAddress,{},`update public.platform_actor_certificates set actor_id='${id(952)}'`],
  ['an old address without the same certificate at the owner',oldAddress,{},`delete from public.platform_actor_certificates where id='${primary}'`],
])('never records or corrects %s',async(_label,mail,patch,sql)=>{
  await publish(); await existing(mail,patch)
  if(sql) await db.exec(sql)
  const before=await shared()
  expect((await report()).inventory).toBe('inventory')
  expect(await lookupRegister()).toMatchObject(held)
  expect(await totals()).toEqual({leaves:2,receipts:0})
  expect(await shared()).toEqual(before)
})
it('holds an existing set that differs from the directory answer',async()=>{
  await publish(); await existing(oldAddress)
  await db.query('update gridex_certificate_trust.directory_searches set certificates=$1',[JSON.stringify([certs.v3.first.raw.toString('base64')])])
  const before=await shared()
  expect(await lookupRegister()).toMatchObject(held)
  expect(await totals()).toEqual({leaves:2,receipts:0})
  expect(await shared()).toEqual(before)
})
it('asks for a new check when the receipt no longer fits',async()=>{
  await publish(); await existing(mailbox)
  expect(await lookupRegister()).toMatchObject({status:'recorded'})
  await db.query('update public.ediel_certificates set status=$1 where id=$2',['expired',id(500)])
  expect((await report()).inventory).not.toBe('existing')
})

// Nätägaren har fått en ny bekräftad adress. Katalogens svar finns redan i sökloggen, så inget uppslag görs.
const former='tidigare@example.invalid'
const b64=(...list:X509Certificate[])=>JSON.stringify(list.map(c=>c.raw.toString('base64')))
const answers=(...list:X509Certificate[])=>db.query('update gridex_certificate_trust.directory_searches set certificates=$1 where id=$2',[b64(...list),id(51)])
const quietly=async(sql:string)=>{await db.exec('set local session_replication_role=replica;'+sql+';set local session_replication_role=origin')}
const hash=(c:X509Certificate)=>createHash('sha256').update(c.raw).digest('hex')
function addressRpc() {
  rpc.mockImplementation(async(name:string,args:Record<string,unknown>)=>{
    if(!['ediel_recipient_address_changes_v1','ediel_recipient_address_change_v1','ediel_registry_recipient_lookup_v1'].includes(name)) return simulate(name,args)
    await db.exec('savepoint simulated;set local role service_role')
    try {
      const keys=Object.keys(args)
      const {rows}=await db.query<{r:unknown}>(`select public.${name}(${keys.map((k,i)=>`${k} => $${i+1}`).join(',')}) r`,Object.values(args))
      await db.exec('reset role;release savepoint simulated')
      return {data:rows[0].r,error:null}
    } catch(error) { await db.exec('rollback to savepoint simulated;release savepoint simulated'); return {data:null,error} }
  })
}
const listed=()=>readAddressChanges(admin,company)
const states=async()=>(await db.query<{fp:string;status:string;mail:string}>(`select lower(fingerprint_sha256) fp,status,metadata->>'lookupMail' mail
  from public.ediel_certificates order by fingerprint_sha256`)).rows.map(r=>[r.fp,r.status,r.mail])
const actions=async()=>(await db.query<{done:string[]}>(`select array(select v->>'action' from jsonb_array_elements(certificates) v order by v->>'action') done
  from gridex_certificate_trust.recipient_address_changes order by changed_at`)).rows.map(r=>r.done)
const sorted=(...rows:[X509Certificate,string,string][])=>rows.map(([c,...rest])=>[hash(c),...rest]).sort()
it.each<[string,'both'|'first'|'second',string[]]>([
  ['the same certificates','both',['kept','kept']],
  ['fewer certificates','first',['kept','retired']],
  ['another certificate','second',['added','retired']],
])('replaces the old set when the new address has %s, and then needs the ordinary check',async(_label,kind,done)=>{
  addressRpc(); await publish(); await existing(former)
  const {first,second:other}=certs.v3
  if(kind==='second') await quietly(`delete from public.ediel_certificates where id='${id(501)}'`)
  await answers(...(kind==='both'?[first,other]:kind==='first'?[first]:[other]))
  expect((await report()).inventory).toBe('inventory')
  const [row]=await listed()
  expect(row).toEqual({receiverEdielId:'70101',key:expect.stringMatching(/^[0-9a-f]{64}$/)})
  expect(await changeRecipientAddress(row)).toBe('changed')
  expect(await actions()).toEqual([done])
  expect(await states()).toEqual(kind==='both'?sorted([first,'active',mailbox],[other,'active',mailbox]):
    kind==='first'?sorted([first,'active',mailbox],[other,'archived',former]):sorted([first,'archived',former],[other,'active',mailbox]))
  expect(await listed()).toEqual([])
  // Bytet ger inget kvitto. Det kommer först av den vanliga kontrollen.
  expect(await totals()).toMatchObject({receipts:0})
  expect(await report()).toEqual({inventory:'unchecked',leaves:kind==='both'?2:1})
  expect(await lookupRegister()).toMatchObject({status:'recorded',count:kind==='both'?2:1,approved:false,sendAuthorized:false})
  expect(await report()).toEqual({inventory:'existing',leaves:0})
  const log=(await db.query<{metadata:unknown}>("select metadata from public.audit_logs where action='recipient_address_changed'")).rows
  expect(log).toHaveLength(1)
  expect(JSON.stringify(log)).not.toContain('@')
  await db.exec('savepoint fixed')
  await expect(db.exec('delete from gridex_certificate_trust.recipient_address_changes')).rejects.toThrow()
  await db.exec('rollback to savepoint fixed')
})
it('takes back an archived certificate when the address returns, but never one with another stop',async()=>{
  addressRpc(); await publish(); await existing(former)
  const {first,second:other}=certs.v3
  await answers(first)
  expect(await changeRecipientAddress((await listed())[0])).toBe('changed')
  await quietly(`update public.ediel_certificates set metadata=metadata||'{"lookupMail":"${former}"}' where status='active'`)
  await answers(other)
  await db.exec('savepoint back')
  await quietly(`update public.ediel_certificates set encryption_status='revoked' where status='archived'`)
  expect(await listed()).toEqual([])
  await db.exec('rollback to savepoint back')
  expect(await changeRecipientAddress((await listed())[0])).toBe('changed')
  expect(await actions()).toEqual([['kept','retired'],['restored','retired']])
  expect(await states()).toEqual(sorted([first,'archived',former],[other,'active',mailbox]))
  expect(await lookupRegister()).toMatchObject({status:'recorded',count:1})
})
it('also helps when only the grid owner\'s own record has the old address',async()=>{
  addressRpc(); await publish()
  await db.exec(`update public.platform_actor_certificates set metadata='{"lookupEmail":"${former}"}'`)
  expect((await report()).inventory).toBe('inventory')
  expect(await changeRecipientAddress((await listed())[0])).toBe('changed')
  expect(await actions()).toEqual([['added','added']])
  // Tiderna kommer ur certifikaten.
  expect((await db.query(`select count(*)::int n from public.ediel_certificates c where c.valid_from=$1 and c.valid_to=$2`,
    [certs.v3.first.validFrom,certs.v3.first.validTo].map(x=>new Date(x).toISOString()))).rows[0]).not.toEqual({n:0})
  expect(await lookupRegister()).toMatchObject({status:'recorded',count:2})
})
it.each<[string,string]>([
  ['a revoked certificate',"update public.ediel_certificates set status='revoked' where id='"+id(500)+"'"],
  ['a certificate archived by hand',"update public.ediel_certificates set status='archived' where id='"+id(500)+"'"],
  ['an unknown address',"update public.ediel_certificates set metadata=metadata-'lookupMail' where id='"+id(500)+"'"],
  ['a certificate for the current address',"update public.ediel_certificates set metadata=metadata||'{\"lookupMail\":\""+mailbox+"\"}' where id='"+id(500)+"'"],
  ['only the old form of the address',"update public.ediel_certificates set metadata=metadata||'{\"lookupMail\":\"70101@ediel.se\"}'"],
  ['a company-owned certificate',"update public.ediel_certificates set company_id='"+company+"',scope='company_specific' where id='"+id(500)+"'"],
  ['a stop in the grid owner record',"update public.platform_actor_certificates set metadata=metadata||'{\"crlStatus\":\"revoked\"}'"],
  ['a route that is not confirmed',"update public.proof set hold='changed'"],
])('never offers or performs a change with %s',async(_label,sql)=>{
  addressRpc(); await publish(); await existing(former)
  const [row]=await listed()
  expect(row).toBeDefined()
  await quietly(sql)
  const before=await shared()
  expect(await listed()).toEqual([])
  expect(await changeRecipientAddress(row)).toBe('not_changed')
  expect((await rpc('ediel_recipient_address_change_v1',{p_actor_user_id:admin,p_company_id:company,p_receiver:'70101',p_key:row.key})).error).not.toBeNull()
  expect(await shared()).toEqual(before)
  expect(await actions()).toEqual([])
})
it('changes nothing without a fresh directory answer, another key or a super administrator',async()=>{
  addressRpc(); await publish(); await existing(former)
  const before=await shared(),[row]=await listed()
  const direct=(over={})=>rpc('ediel_recipient_address_change_v1',{p_actor_user_id:admin,p_company_id:company,p_receiver:'70101',p_key:row.key,...over})
  expect(await changeRecipientAddress({...row,key:'0'.repeat(64)})).toBe('not_changed')
  expect((await direct({p_key:'0'.repeat(64)})).error).not.toBeNull()
  expect((await direct({p_actor_user_id:id(77)})).error).not.toBeNull()
  guard.mockResolvedValueOnce({isAdmin:true,isPlatformAdmin:false,userId:admin,companyId:company})
  await expect(changeRecipientAddress(row)).rejects.toThrow('address_change_reviewer_required')
  await db.exec("update gridex_certificate_trust.directory_searches set requested_at=now()-interval '2 hours'")
  expect((await direct()).error).not.toBeNull()
  await db.exec("update gridex_certificate_trust.directory_searches set requested_at=now()-interval '10 minutes',result='not_found',certificates='[]' where answered_by is null")
  expect((await direct()).error).not.toBeNull()
  expect(await shared()).toEqual(before)
  expect(await actions()).toEqual([])
  for(const role of ['anon','authenticated','service_role']) expect((await db.query(`select
    has_table_privilege($1,'gridex_certificate_trust.recipient_address_changes','select,insert,update,delete,truncate') t,
    has_function_privilege($1,'public.ediel_recipient_address_change_v1(uuid,uuid,text,text)','execute') f`,[role])).rows).toEqual([{t:false,f:role==='service_role'}])
})
