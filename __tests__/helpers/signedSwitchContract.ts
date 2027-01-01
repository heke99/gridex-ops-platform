import type { PGlite } from '@electric-sql/pglite'
import { A } from './registeredSupplyBasisFixture'

export const SIGNER = '199001011239'
const request = '12340000-0000-4000-8000-000000000001'

/** Kundens signerade avtal med fullmakt. Bara själva underlaget läggs in, aldrig behörigheter. */
export async function seedSignedContract(db: PGlite, paper: boolean, noSignatureName = false) {
  await db.exec(`set local session_replication_role=replica;
    update public.customers set personal_number='${SIGNER}' where id='${A.customer}';
    update public.customer_sites set facility_id='${A.pointId}' where id='${A.site}';
    insert into public.customer_addresses(company_id,customer_id,type,street_1,postal_code,city,country)
      values ('${A.company}','${A.customer}','registered','Provgatan 1','12345','Provstad','SE');
    update public.customer_contracts set signed_at=now()-interval '1 day',starts_at=current_date+7 where id='${A.contract}';
    insert into public.powers_of_attorney(company_id,customer_id,contract_id,site_id,scope,status,signed_at,valid_from,valid_to,signed_scope_snapshot,signer_name,signer_identity_number)
    values ('${A.company}','${A.customer}','${A.contract}','${A.site}','supplier_switch','signed',now()-interval '1 day',
      current_date-1,current_date+30,'["supplier_switch"]','Syntetisk Kund','${SIGNER}');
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
