// r4456: SV.10, D26. Synthetic archive, real local issuer verification and review.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
const id = (n: number) => `43000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const state = async (n: number, company = n) => (await db.query<{ state: unknown }>(
  'select public.gridex_energy_sharing_request_gate_v1($1,$2) state', [id(company), id(n + 10)])).rows[0].state
let ordinary: unknown

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20261227800000_ediel_z18v_send_date_z13_subtype')
  await applyForwardMigration(db, '20261230600000_energy_sharing_v_requests')
  await applyForwardMigration(db, '20270120430000_sharing_repeats')
  await db.exec(`
    create or replace function public.gridex_ediel_smode_now_v1() returns timestamptz language sql stable as $$ select '2027-01-03T11:00Z'::timestamptz $$;
    set session_replication_role=replica;
    insert into gridex_ediel_retention.process_class_catalog values('correction_process_fact_body','facts','fixture') on conflict do nothing;
    insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing;
    insert into permissions(key,name,is_active) values('ediel.service_evidence.review','review',true) on conflict do nothing;
    do $$
    declare
      c uuid; a uuid; m text:='735999000000000001'; u uuid:=gen_random_uuid(); submitter uuid:=gen_random_uuid();
      k uuid; r uuid; stage uuid; artifact uuid;
      signing bytea:=sha256(convert_to(gen_random_uuid()::text,'UTF8'));
      bytes bytea:=convert_to('synthetic contract','UTF8'); h text:=encode(sha256(bytes),'hex');
      e public.ediel_service_evidence; scope jsonb; sh text; terms jsonb; raw bytea;
    begin
      insert into auth.users(id,email_confirmed_at) values(u,now());
      insert into user_profiles(id,user_status) values(u,'active');
      for n in 1..4 loop
        c:=('43000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
        a:=('43000000-0000-4000-8000-'||lpad((n+10)::text,12,'0'))::uuid;
        insert into companies(id,name,status,lifecycle_status,is_active) values(c,'Test '||n,'active','active',true);
        insert into metering_points(company_id,customer_id,site_id,metering_point_id,ediel_metering_point_id,grid_owner_ediel_id,is_test_data)
          values(c,c,gen_random_uuid(),m,m,'12345',true);
        insert into ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,data_start,valid_from,status,scope_basis_version)
          values(a,c,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),c,gen_random_uuid(),'test','V','test',array[m],array['8716867000030'],array['quantity'],'2027-01-01T00:00+01','2026-01-01Z','active',1);
        if n=4 then continue; end if;
        insert into energy_sharing_cases(id,company_id,customer_id,metering_point_id,status,notified_at,confirmed_at,created_by,sharing_start_date)
          values(c,c,c,m,'bekraftad','2026-12-01Z','2026-12-02Z',u,'2027-01-01');
        insert into energy_sharing_case_points(company_id,case_id,metering_point_id,point_type,share,valid_from,created_by)
          values(c,c,m,'uttag',0.5,'2027-01-01',u);
        insert into energy_sharing_service_links(company_id,case_id,assignment_id,created_by,created_at) values(c,c,a,u,'2026-12-15Z');
        insert into ediel_energy_sharing_s_activations(company_id,environment,dgi_ediel_id,dgi_role_verification_ref,legal_authority_decision_ref,
          process_authority_decision_ref,capability_owner_register_ref,individual_test_result_ref,role,purpose,quarter_metering_ref,tested_families,tested_messages,edition,tested_association_code,effective_from,recorded_by)
          values(c,'test','54321','x','x','x','x','x','DGI','energy_sharing','x',array['PRODAT','APERAK'],array['Z13','Z14','Z15','Z18'],'P26','E2SE6A','2027-01-01',u);
        insert into ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,status,approved_by,approved_at,approved_assignment_version,permission_requested_method)
          values(c,a,'end_user_contract','customer',h,'1','2025-01-01Z','verified',u,now(),1,'Z04');
        insert into ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,status,approved_by,approved_at,approved_assignment_version,permission_network_contract_start)
          values(c,a,'dso_contract','network',h,'1','2025-01-01Z','verified',u,now(),1,case when n<>1 then date '2027-01-01' end) returning * into e;
        if n=3 then continue; end if;
        k:=gen_random_uuid(); r:=gen_random_uuid(); stage:=gen_random_uuid(); artifact:=gen_random_uuid();
        insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values(c,u,'member','active',true,now());
        insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
          select u,c,id,key,'allow','active',true from permissions where key='ediel.service_evidence.review';
        select gridex_service_administration.scope_v1(x) into scope from ediel_service_assignments x where x.id=a;
        sh:=encode(sha256(convert_to(scope::text,'UTF8')),'hex');
        terms:=gridex_ediel_services.evidence_terms_v1(e);
        insert into gridex_ediel_services.issuer_keys(id,company_id,environment,issuer_code,legal_issuer_reference,legal_authority_source_hash,receipt_signing_key,valid_from,valid_to)
          values(k,c,'test','fixture','fixture',h,signing,now()-interval '1 year',now()+interval '1 year');
        insert into gridex_ediel_services.issuer_representations(id,company_id,environment,issuer_key_id,legal_actor_id,beneficiary_company_id,customer_id,dso_actor_id,evidence_kind,scope_hash,legal_representation_reference,legal_authority_source_hash,valid_from,valid_to)
          select r,c,'test',k,provider_actor_id,beneficiary_company_id,customer_id,dso_actor_id,e.kind,sh,'fixture',h,now()-interval '1 year',now()+interval '1 year' from ediel_service_assignments where id=a;
        raw:=convert_to(jsonb_build_object('format','ediel_service_evidence_receipt_v1','issuerCode','fixture','receiptId',gen_random_uuid(),
          'companyId',c,'environment','test','assignmentId',a,'scopeBasisVersion',1,'scope',scope,'evidenceKind',e.kind,'evidenceTerms',terms,
          'sourceHash',h,'sourceReference',e.source_reference,'sourceVersion','1','issuedAt',now(),'expiresAt',now()+interval '1 month')::text,'UTF8');
        insert into gridex_ediel_services.artifacts(id,company_id,environment,assignment_id,scope_basis_version,scope,scope_hash,evidence_kind,evidence_terms,source_bytes,source_hash,mime_type,source_reference,source_version,submitted_by,issuer_receipt)
          values(artifact,c,'test',a,1,scope,sh,e.kind,terms,bytes,h,'application/pdf',e.source_reference,'1',submitter,jsonb_build_object(
            'keyId',k,'representationId',r,'payloadBase64',encode(raw,'base64'),'signatureHex',encode(gridex_ediel_services.receipt_hmac_sha256_v1(raw,signing),'hex')));
        insert into gridex_service_administration.commands values(stage,c,submitter,'{"action":"stage_evidence"}',jsonb_build_object('evidenceId',e.id),now());
        insert into gridex_ediel_services.reviews(company_id,artifact_id,evidence_id,stage_command_id,scope_basis_version,evidence_basis,reviewer_user_id,review_sequence,decision,reason,missing,reviewed_at)
          values(c,artifact,e.id,stage,1,gridex_ediel_services.evidence_basis_v1(e),u,1,'approved','fixture review','[]',now());
      end loop;
    end $$;
    set session_replication_role=origin;`)
  const reviewed = await db.query(`select company_id from ediel_service_evidence e where kind='dso_contract'
    and gridex_ediel_services.review_current_v1(e) order by company_id`)
  expect(reviewed.rows).toEqual([{ company_id: id(1) }, { company_id: id(2) }])
  ordinary = await state(4)
  await applyForwardMigration(db, '20270120430006_sharing_network_start')
}, 120_000)
afterAll(async () => { await db?.close() })

it.each([1,3])('SV.10 januari håller delning utan giltigt nätstartbevis i bolag %i', async n => {
  expect(await state(n)).toMatchObject({ status: 'held', missing: ['energy_sharing_network_start_missing'] })
})
it('SV.10 styrkt nätstart hos annat bolag på samma punkt gäller endast det egna uppdraget', async () => {
  expect(await state(2)).toMatchObject({ status: 'authorized', missing: [] })
  expect(await state(2, 1)).toBeNull()
})
it('SV.10 vanlig V utan delningskoppling går vidare som före', async () => {
  expect(ordinary).toBeNull()
  expect(await state(4)).toEqual(ordinary)
})
it('SV.10 nätstartsbevis i lästransaktion', async () => {
  await db.exec('begin read only')
  try {
    expect((await db.query('show transaction_read_only')).rows).toEqual([{ transaction_read_only: 'on' }])
    expect(await state(2)).toMatchObject({ status: 'authorized' })
  } finally { await db.exec('rollback') }
})
it('SV.10 bara styrkt begäran kommer med i startdagens urval', async () => {
  expect((await db.query("select assignment_id from public.gridex_energy_sharing_due_requests_v1('test',10)")).rows)
    .toEqual([{ assignment_id: id(12) }])
})
