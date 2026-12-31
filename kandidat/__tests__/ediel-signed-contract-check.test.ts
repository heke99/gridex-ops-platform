import { seedSignable, tokenHash } from './helpers/signableContractFixture'
import { seed } from './helpers/newBusinessGateDatabase'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { A, B, approvedBrp, archiveContractSource, base64, call, createRegisteredSupplyDatabase,
  masterdataClaims, methodClaims, must, type Archived } from './helpers/registeredSupplyBasisFixture'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'

const capturedOrder = isCaptured('20270120679290_production_receipt_terms_evidence.sql')
const confirmation = { payment_obligation: { version: 'payment_obligation_v1', accepted: true } }
let db: PGlite
const person = 'REDACTED_NUMBER'
const request = '12340000-0000-4000-8000-000000000001'
beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await applyForwardMigration(db,'20270120679287_signed_contract_source_check.sql')
}, 180000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec('begin')
  await approvedBrp(db, A)
})
afterEach(async () => { await db.exec('rollback') })

// Endast fixturen sätts upp utan utkanaler, med syntetiska signaturkvitton.
// Alla anrop därefter kör appens riktiga databasfunktioner och rätt roll.
async function signed(paper: boolean, noSignatureName=false) {
  await db.exec(`set local session_replication_role=replica;
    update public.customers set personal_number='${person}' where id='${A.customer}';
    update public.customer_sites set facility_id='${A.pointId}' where id='${A.site}';
    insert into public.customer_addresses(company_id,customer_id,type,street_1,postal_code,city,country)
      values ('${A.company}','${A.customer}','registered','Provgatan 1','12345','Provstad','SE');
    update public.customer_contracts set signed_at=now()-interval '1 day',starts_at=current_date+7 where id='${A.contract}';
    insert into public.powers_of_attorney(company_id,customer_id,contract_id,site_id,scope,status,signed_at,valid_from,valid_to,signed_scope_snapshot,signer_name,signer_identity_number)
    values ('${A.company}','${A.customer}','${A.contract}','${A.site}','supplier_switch','signed',now()-interval '1 day',
      current_date-1,current_date+30,'["supplier_switch"]','Syntetisk Kund','${person}');
    insert into public.customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,recipient_email,used_at,expires_at)
      values ('${request}','${A.company}','${A.customer}','${A.contract}',repeat('a',64),'demo@example.invalid',now()-interval '1 day',now()+interval '1 day');
    update public.customer_contracts ct set signature_snapshot=signature_snapshot ||
      ${paper ? `jsonb_build_object('schema','gridex_imported_signed_contract_v1','declared_signed_date',current_date-1,
        'signed_document_sha256',ct.document_sha256,'signing_method','imported_signed_document','imported_by','${A.registrar}')`
      : `jsonb_build_object('schema','gridex_online_contract_signature_v2','signature_request_id','${request}',
        'customer_identity_snapshot',jsonb_build_object('customer_id',ct.customer_id,'full_name',${noSignatureName?'NULL':"'Syntetisk Kund'"}),
        'switch_basis',gridex_contract_source_intake.bound_v1(ct,'Z04'))`}
      where id='${A.contract}';
    update public.customer_contracts set signature_snapshot_sha256=encode(sha256(convert_to(signature_snapshot::text,'UTF8')),'hex') where id='${A.contract}';
    insert into public.customer_contract_evidence(company_id,customer_contract_id,evidence_type,evidence_snapshot,evidence_sha256,captured_at)
      select company_id,id,'${paper ? 'imported_signed_contract':'online_acceptance'}',signature_snapshot,signature_snapshot_sha256,signed_at
      from public.customer_contracts where id='${A.contract}';
    set local session_replication_role=origin;`)
}
const verify = (a:Archived,changes:Record<string,string>={}) => call(db,{user:A.registrar},'ediel_review_contract_original_source_v1',{
  p_company_id:A.company,p_actor_user_id:A.registrar,p_artifact_id:a.artifactId,
  p_review:{decision:'approve',agreementHash:a.agreementHash,sourceHash:a.sourceHash,claimsHash:a.claimsHash,
    reason:'Kontrollerat mot signerat original. Punkt tre på sidan två.',...changes},
})
it('en behörig registrerare kan själv styrka ett inskannat avtal utan en andra person', async () => {
  await signed(true)
  const archived=await must(archiveContractSource(db,A,'contract_requested_method',methodClaims))
  expect(await must(verify(archived))).toMatchObject({status:'authorized'})
  const identity=await must(archiveContractSource(db,A,'masterdata_declaration',{
    ...masterdataClaims, customerIdentity:{...masterdataClaims.customerIdentity,id:person},
  }))
  expect(await must(verify(identity))).toMatchObject({status:'authorized'})
})
async function args() {
  const { rows }=await db.query<{day:string}>("select (current_date+7)::text as day")
  return {p_company_id:A.company,p_customer_id:A.customer,p_contract_id:A.contract,p_site_id:A.site,p_point_id:A.point,
    p_actor_user_id:A.registrar,p_at:rows[0].day+'T00:00:00+01:00',p_environment:'test',p_agreement_base64:null,p_check_only:false}
}
const rpc='ediel_ensure_signed_contract_sources_v1'
const prepare=async (changes:Record<string,unknown>={})=>must(call(db,'service_role',rpc,{...await args(),...changes}))
async function sourceCount() {
  return (await db.query<{ n:number }>('select count(*)::int n from gridex_contract_source_intake.artifacts')).rows[0].n
}
it('digital accept leder till två styrkta källor exakt en gång, inget skick', async () => {
  await signed(false)
  expect(await prepare()).toMatchObject({status:'pdf_required'})
  expect(await sourceCount()).toBe(0)
  expect(await prepare({p_agreement_base64:base64(A.agreement)})).toMatchObject({status:'ready'})
  expect(await prepare({p_check_only:true})).toMatchObject({status:'ready'})
  expect(await prepare()).toMatchObject({status:'ready'})
  expect(await sourceCount()).toBe(2)
  expect((await db.query('select * from public.ediel_outbox')).rows).toHaveLength(0)
  expect((await db.query('select * from public.ediel_messages')).rows).toHaveLength(0)
})
it('fel bolag, läsläge och en annan PDF får aldrig arkivera', async () => {
  await signed(false)
  expect(await prepare({p_contract_id:B.contract})).toMatchObject({status:'held',reason:'scope'})
  const denied = {ok:false,status:'held',reason:'permission'}
  expect(await prepare({p_company_id:B.company})).toEqual(denied)
  expect(await prepare({p_company_id:B.company,p_contract_id:B.contract,p_customer_id:B.customer,
      p_site_id:B.site,p_point_id:B.point})).toEqual(denied)
  expect(await prepare({p_actor_user_id:B.registrar})).toMatchObject({status:'held',reason:'permission'})
  expect(await prepare({p_check_only:true})).toMatchObject({status:'held',reason:'review'})
  expect(await prepare({p_agreement_base64:base64(B.agreement)})).toMatchObject({status:'held',reason:'evidence'})
  expect(await sourceCount()).toBe(0)
})
it.each([
  ['identity',"update public.customers set personal_number='fel'"],
  ['name',"update public.customers set full_name='Annan kund'"],
  ['network',"update public.metering_points set grid_owner_ediel_id='99999'"],
  ['address',"update public.customer_addresses set city='En annan ort'"],
  ['point',"update public.customer_sites set facility_id=null"],
  ['signature',"update public.customer_contracts set signature_snapshot='{}'"],
  ['poa',"update public.powers_of_attorney set revoked_at=now()"],
  ['poa',"update public.powers_of_attorney set source='ops_online_signature',metadata='{\"online_signature_archive_pending\":true}'"],
  ['name',"update public.powers_of_attorney set signer_name=null"],
  ['identity',"update public.powers_of_attorney set signer_identity_number=null"],
  ['name',"update public.powers_of_attorney set signer_name='Annan kund'"],
  ['identity',"update public.powers_of_attorney set signer_identity_number='fel'"],
  ['date',"update public.customer_contracts set starts_at=current_date+8"],
  ['dispute',`insert into public.customer_cases(company_id,customer_id,customer_contract_id,case_type,title)
      values ('${A.company}','${A.customer}','${A.contract}','contract_validity_disputed','Avtal')`],
])('stoppar före källskrivning vid avvikelse %s',async (reason,change)=>{
  await signed(false)
  await db.exec(`set local session_replication_role=replica; ${change};set local session_replication_role=origin`)
  expect(await prepare()).toMatchObject({status:'held',reason})
  expect(await sourceCount()).toBe(0)
})
it('kräver aktuellt uppdrag, exakt godkännande och samma original även vid en person',async()=>{
  await signed(true)
  expect(await prepare()).toMatchObject({status:'held',reason:'review'})
  const archived=await must(archiveContractSource(db,A,'contract_requested_method',methodClaims))
  expect((await verify(archived,{reason:'Saknar underlag'})).error).toBeTruthy()
  expect((await verify(archived,{sourceHash:'0'.repeat(64)})).error).toBeTruthy()
  await db.query("update public.user_permissions set is_active=false where user_id=$1 and permission_key='ediel.source.review'",[A.registrar])
  expect((await verify(archived)).error?.code).toBe('42501')
})
it('samma länk med två klick och ett omförsök ger ett signeringsbevis, en fullmakt och en utskicksfortsättning', async()=>{
  const t=await signable(4000)
  const click=(method:string)=>db.query<{ reply:{ already_signed:boolean } }>(
    capturedOrder
      ? "select public.gridex_finalize_customer_contract_signature_v4($1,'ip-summa','Provläsare','192.0.2.8',true,array['supplier_switch','facility_information_lookup'],'ops_online_poa_v1',$2,$3::jsonb) as reply"
      : "select public.gridex_finalize_customer_contract_signature_v3($1,'ip-summa','Provläsare','192.0.2.8',true,array['supplier_switch','facility_information_lookup'],'ops_online_poa_v1',$2) as reply",
    [tokenHash(t.token),method,...(capturedOrder ? [JSON.stringify(confirmation)] : [])])
  expect((await click('Z04')).rows[0].reply.already_signed).toBe(false)
  expect((await click('Z04')).rows[0].reply.already_signed).toBe(true)
  expect((await click('Z03')).rows[0].reply.already_signed).toBe(true)
  expect((await db.query(`select signature_snapshot#>>'{switch_basis,requestedMethod}' as method
    from public.customer_contracts where id=$1`,[t.contract])).rows).toEqual([{method:'Z04'}])
  for(const sql of [
    "select id from customer_contract_evidence where customer_contract_id=$1 and evidence_type='online_acceptance'",
    "select id from customer_contract_confirmation_deliveries where customer_contract_id=$1",
    "select id from powers_of_attorney where customer_contract_id=$1",
  ])expect((await db.query(sql,[t.contract])).rows).toHaveLength(1)
})

async function signable(n:number){
  await seed(db,`update companies set lifecycle_status='active' where id='${A.company}'`)
  await db.exec(readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql','utf8')
    .match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;/m)![0])
  const t=await seedSignable(db,n,A.company)
  await seed(db,`update public.customers set personal_number='${person}' where id='${t.customer}';
    update public.customer_sites set facility_id='${t.meterId}' where id='${t.site}';
    update public.metering_points set grid_owner_ediel_id='54321',grid_area_code='TES' where id='${t.meter}';
    insert into public.customer_addresses(company_id,customer_id,type,street_1,postal_code,city,country)
      values ('${A.company}','${t.customer}','registered','Provgatan 1','12345','Provstad','SE')`)
  await db.query("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)")
  return t
}
it('binder webbens uttryckliga mätmetod och aktuella avtalsversion före signaturhash, men godtar ingen osignerad fullmakt',async()=>{
  const t=await signable(5000)
  await seed(db,`insert into public.legal_bundle_version_documents(legal_bundle_version_id,module_key,title,rendered_body,content_sha256,template_version,unresolved_variables)
    values ('${t.legal}','terms','Provvillkor','Prov',encode(sha256('Prov'),'hex'),'v1','{}')`)
  const docs=(await db.query<{id:string;module_key:string;sha:string}>('select id,module_key,content_sha256 as sha from legal_bundle_version_documents where legal_bundle_version_id=$1',[t.legal])).rows
  const legal=docs.map(d=>({id:d.id,legal_bundle_version_document_id:d.id,module_key:d.module_key,document_sha256:d.sha}))
  const accepted=(await db.query<{day:string}>('select now()::text as day')).rows[0].day
  const snap={
    ...(capturedOrder ? {order_confirmation:confirmation} : {}),
    schema:'gridex_website_contract_signature_v2',company_id:t.company,customer_id:t.customer,contract_id:t.contract,
    application_id:t.application,public_contract_offer_id:t.offer,legal_versions:legal,
    contract_publication_version_id:t.version,contract_product_version_id:t.product,price_plan_version_id:t.plan,
    legal_bundle_version_id:t.legal,contract_price_snapshot_id:t.snapshot,offer_reference:t.offerReference,
    accepted_at:accepted,requested_metering_method:'Z03',
  }
  const evidence=docs.map(d=>({legal_bundle_version_document_id:d.id,legal_module_key:d.module_key,legal_document_sha256:d.sha,
    legal_document_version:'v1',accepted_ip:'192.0.2.9',snapshot:{},metadata:{}}))
  const click=()=>db.query<{reply:{status:string}}>('select public.gridex_finalize_website_contract_signature($1,$2,$3,$4,$5,$6::timestamptz,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11,$12) as reply',
    [t.company,t.contract,t.application,t.offer,t.offerReference,accepted,JSON.stringify(legal),JSON.stringify(snap),JSON.stringify(evidence),'c'.repeat(64),'ip-summa','Provläsare'])
  const result=await click()
  const acceptedRows=async()=> (await db.query(`select c.ctid::text as contract_row, c.signature_snapshot, c.signature_snapshot_sha256,
    c.signed_version,c.legal_versions_snapshot,c.metadata,
    (select jsonb_agg(to_jsonb(l) order by l.id) from public.customer_legal_acceptances l
      where l.company_id=c.company_id and l.contract_id=c.id) as legal
    from public.customer_contracts c where c.company_id=$1 and c.id=$2`,[t.company,t.contract])).rows
  const saved=await acceptedRows()
  expect(saved).toHaveLength(1)
  expect((await click()).rows[0].reply).toEqual(result.rows[0].reply)
  expect(await acceptedRows()).toEqual(saved)
  await db.exec('savepoint changed_signature')
  snap.requested_metering_method='Z04'
  await expect(click()).rejects.toThrow(/website_signature_already_bound|website_sealed_signature_replay_mismatch/)
  await db.exec('rollback to savepoint changed_signature')
  expect(await acceptedRows()).toEqual(saved)
  expect((await db.query('select id from customer_legal_acceptances where contract_id=$1',[t.contract])).rows).toHaveLength(legal.length)
  expect(result.rows[0].reply.status).toBe('signed')
  expect((await db.query(`select signed_version=contract_version as version,signature_snapshot#>>'{switch_basis,requestedMethod}' as method,
    signature_snapshot_sha256=encode(sha256(convert_to(signature_snapshot::text,'UTF8')),'hex') as bound,
    gridex_contract_source_intake.check_v1(c,gridex_contract_source_intake.facts_v1(c)) as reason
    from public.customer_contracts c where id=$1`,[t.contract])).rows).toEqual([{version:true,method:'Z03',bound:true,reason:'poa'}])
})

it('signeringslänken kräver också en verifierbar namnbindning i signaturbeviset',async()=>{
  await signed(false,true)
  expect(await prepare()).toMatchObject({status:'held',reason:'name'})
  expect(await sourceCount()).toBe(0)
})
it.each([['signer_name','name'],['signer_identity_number','identity']])('inskannat avtal får inte intygas med saknat %s i fullmakten',async(column,reason)=>{
  await signed(true)
  const archived=await must(archiveContractSource(db,A,'contract_requested_method',methodClaims))
  await db.exec(`set local session_replication_role=replica;update public.powers_of_attorney set ${column}=null;set local session_replication_role=origin`)
  expect((await verify(archived)).error?.message).toContain('contract_check_'+reason)
})
