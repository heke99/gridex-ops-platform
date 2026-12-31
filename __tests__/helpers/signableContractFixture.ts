// Ett avtal som går att teckna i hela databasschemat: kund, anläggning, låst publicering, pris och villkor.
// Alla namn, nummer och adresser är påhittade.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { seed, uid } from './newBusinessGateDatabase'
import { loadRetentionCatalogs } from './registeredSupplyBasisFixture'

/** Kundens hemliga del av länken. Databasen har bara summan av den. */
export const token = (n: number) => String(n).padStart(64, 'a')
export const tokenHash = (secret: string) => createHash('sha256').update(secret, 'utf8').digest('hex')
const POA_TITLE = 'Fullmakt', POA_BODY = 'Påhittad fullmaktstext'

export type Signable = ReturnType<typeof ids>
const ids = (n: number, company: string) => ({
  company, customer: uid(n + 1), site: uid(n + 2), contract: uid(n + 3), request: uid(n + 4), snapshot: uid(n + 5), token: token(n), offer: uid(n + 6), application: uid(n + 7),
  assignment: uid(n + 11), publication: uid(n + 12), product: uid(n + 13), plan: uid(n + 14), legal: uid(n + 15), document: uid(n + 16), version: uid(n + 17), offerReference: `erbjudande-${n}`,
  meter: uid(n + 18), meterId: `7359998${String(n).padStart(11, '0')}`,
})

/** Grunddata och en intern funktion som schemafångsten saknar. De finns i drift och behövs för att ett avtal ska kunna tecknas. */
export async function prepareSigning(db: PGlite) {
  await seed(db, `update companies set lifecycle_status='active';
    insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid where t.tgname='e035_process_after_write' on conflict do nothing`)
  await db.exec('set session_replication_role = replica')
  await loadRetentionCatalogs(db)
  await db.exec('set session_replication_role = origin')
  await db.exec(readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8').match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
}

/** n väljer id-serien. Varje serie är ett eget avtal med egen länk. */
export async function seedSignable(db: PGlite, n: number, company: string, options: { status?: string; expires?: string; testCustomer?: boolean } = {}): Promise<Signable> {
  const t = ids(n, company)
  await seed(db, `
    insert into customers(id,company_id,customer_type,full_name,personal_number,customer_number,is_test_data,source)
      values('${t.customer}','${company}','private','Påhittad Kund','1990010${10000 + n}','PROV-${n}',${options.testCustomer === true},${options.testCustomer ? `'invoice_test_center'` : 'null'});
    insert into customer_sites(id,company_id,customer_id) values('${t.site}','${company}','${t.customer}');
    insert into metering_points(id,company_id,customer_id,site_id,metering_point_id,ediel_metering_point_id,meter_point_id) values('${t.meter}','${company}','${t.customer}','${t.site}','${t.meterId}','${t.meterId}','${t.meterId}');
    insert into tenant_contract_assignments(id,company_id,contract_product_version_id,status,website_publication_allowed) values('${t.assignment}','${company}','${t.product}','active',true);
    insert into tenant_contract_channels(assignment_id,channel,status) values('${t.assignment}','website','active');
    insert into contract_publications(id,assignment_id,channel) values('${t.publication}','${t.assignment}','website');
    insert into contract_product_versions(id,contract_product_id,version_number,status,locked_at,power_of_attorney_required,customer_type,contract_type,pricing_model,content_sha256,energy_direction)
      values('${t.product}','${uid(n + 19)}',1,'approved',now(),false,'private','variable_monthly','spot',encode(sha256('1-${n}'),'hex'),'consumption');
    insert into price_books(id,company_id,name) values('${uid(n + 22)}','${company}','Prisbok');
    insert into price_plans(id,company_id,name,plan_code) values('${uid(n + 20)}','${company}','Prisplan','plan-${n}');
    insert into price_plan_versions(id,company_id,price_plan_id,version_number,status,locked_at,content_sha256) values('${t.plan}','${company}','${uid(n + 20)}',1,'published',now(),encode(sha256('2-${n}'),'hex'));
    insert into legal_bundle_versions(id,company_id,contract_product_version_id,version_number,legal_mode,content_sha256,status,locked_at,unresolved_variables,rendered_snapshot)
      values('${t.legal}','${company}','${t.product}',1,'ops_standard',encode(sha256('3-${n}'),'hex'),'published',now(),'{}','{"schema":"gridex_legal_bundle_v5"}');
    insert into legal_bundle_version_documents(id,legal_bundle_version_id,module_key,title,rendered_body,content_sha256,template_version,unresolved_variables)
      values('${t.document}','${t.legal}','power_of_attorney','${POA_TITLE}','${POA_BODY}',encode(sha256(convert_to('${POA_TITLE}'||chr(10)||'${POA_BODY}','UTF8')),'hex'),'v1','{}');
    insert into public_contract_offers(id,company_id,public_name,energy_direction) values('${t.offer}','${company}','Rörligt','consumption');
    insert into contract_offers(id,company_id,name,slug,offer_version,contract_product_id,contract_product_version_id,lifecycle_status,is_active,status,vat_rate) values('${uid(n + 21)}','${company}','Rörligt','rorligt-${n}','v1','${uid(n + 19)}','${t.product}','published',true,'active',0.25);
    insert into contract_publication_versions(id,contract_publication_id,version_number,contract_product_version_id,price_plan_version_id,legal_bundle_version_id,status,locked_at,offer_reference,legacy_public_contract_offer_id,customer_type,channel,content_sha256,energy_direction)
      values('${t.version}','${t.publication}',1,'${t.product}','${t.plan}','${t.legal}','published',now(),'${t.offerReference}','${t.offer}','private','website',encode(sha256('4-${n}'),'hex'),'consumption');
    insert into customer_contracts(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,status,contract_name,contract_number,contract_type,energy_direction,monthly_fee_sek,contract_price_snapshot_id,contract_publication_version_id,
        contract_product_version_id,price_plan_version_id,legal_bundle_version_id,offer_reference,public_contract_offer_id,commercial_snapshot,legal_snapshot,price_snapshot,source_type,starts_at,price_plan_id,price_book_id,metadata)
      values('${t.contract}','${company}','${t.customer}','${t.site}','${t.site}','${t.meter}','${options.status ?? 'pending_signature'}','Rörligt','AVT-${n}','variable_monthly','consumption',49,'${t.snapshot}','${t.version}',
        '${t.product}','${t.plan}','${t.legal}','${t.offerReference}','${t.offer}','{"a":1}','{"a":1}','{"pricing_model":"spot"}','website_application',current_date+30,'${uid(n + 20)}','${uid(n + 22)}',jsonb_build_object('website_application_id','${t.application}'));
    insert into contract_price_snapshots(id,company_id,customer_id,contract_id,price_plan_version_id,snapshot_quality,price_plan_id,price_book_id,snapshot_schema_version,source,valid_from,base_price_components_snapshot,price_components_snapshot,snapshot_json,snapshot_hash)
      select '${t.snapshot}','${company}','${t.customer}','${t.contract}','${t.plan}','canonical','${uid(n + 20)}','${uid(n + 22)}','gridex_contract_pricing_v6_selection','prov',current_date-1,'[]','[]',j,encode(sha256(convert_to(j::text,'UTF8')),'hex')
      from (select jsonb_build_object('snapshot_schema','gridex_contract_pricing_v6_selection','base_price_components_snapshot','[]'::jsonb,'price_components_snapshot','[]'::jsonb,'contract_product_version_id','${t.product}',
        'contract_publication_version_id','${t.version}','price_plan_version_id','${t.plan}','legal_bundle_version_id','${t.legal}') j) x;
    insert into website_customer_applications(id,company_id,external_customer_id,customer_id,contract_id,public_contract_offer_id,offer_reference,status,next_step,response_payload)
      values('${t.application}','${company}','ext-${n}','${t.customer}','${t.contract}','${t.offer}','${t.offerReference}','pending_review','waiting_company_approval','{"contract_status":"pending_signature"}');
    insert into customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,expires_at,channel,recipient_email)
      values('${t.request}','${company}','${t.customer}','${t.contract}','${tokenHash(t.token)}',${options.expires ?? `now()+interval '1 day'`},'internal','kund@prov.test')`)
  return t
}

const value = async <T>(db: PGlite, sql: string, params: unknown[] = []) => (await db.query<{ value: T }>(sql, params)).rows[0].value
export type Reply = Record<string, unknown> & { waiting?: boolean; waiting_id?: string; status?: string }

const confirmation = { payment_obligation: { version: 'payment_obligation_v1', accepted: true } }
const hasOrder = (db: PGlite) => value<boolean>(db,
  "select to_regprocedure('public.gridex_finalize_customer_contract_signature_v4(text,text,text,text,boolean,text[],text,text,jsonb)') is not null as value", [])

export async function signOnline(db: PGlite, t: Signable, ip = '192.0.2.8') {
  const args = [tokenHash(t.token), 'ip-summa', 'Provläsare', ip, ['supplier_switch', 'facility_information_lookup'], 'ops_online_poa_v1']
  if (await hasOrder(db)) return value<Reply>(db,
    'select public.gridex_finalize_customer_contract_signature_v4($1,$2,$3,$4,true,$5,$6,null,$7::jsonb) as value', [...args, JSON.stringify(confirmation)])
  return value<Reply>(db, 'select public.gridex_finalize_customer_contract_signature_v2($1,$2,$3,$4,true,$5,$6) as value', args)
}

export async function signWebsite(db: PGlite, t: Signable, acceptedAt = '2026-12-01T10:00:00.000Z') {
  const documents = (await db.query<{ id: string; module_key: string; sha: string }>('select id,module_key,content_sha256 as sha from legal_bundle_version_documents where legal_bundle_version_id=$1 order by id', [t.legal])).rows
  const legal = documents.map(d => ({ id: d.id, legal_bundle_version_document_id: d.id, module_key: d.module_key, type: d.module_key, document_sha256: d.sha }))
  const snapshot = {
    schema: 'gridex_website_contract_signature_v2', company_id: t.company, customer_id: t.customer, contract_id: t.contract, application_id: t.application, public_contract_offer_id: t.offer, legal_versions: legal,
    contract_publication_version_id: t.version, contract_product_version_id: t.product, price_plan_version_id: t.plan, legal_bundle_version_id: t.legal, contract_price_snapshot_id: t.snapshot, offer_reference: t.offerReference,
    accepted_at: acceptedAt,
    ...((await hasOrder(db)) ? { order_confirmation: confirmation } : {}),
  }
  const evidence = documents.map(d => ({ legal_bundle_version_document_id: d.id, legal_module_key: d.module_key, legal_document_sha256: d.sha, legal_document_version: 'v1', accepted_ip: '192.0.2.9', snapshot: {}, metadata: {} }))
  return value<Reply>(db, 'select public.gridex_finalize_website_contract_signature($1,$2,$3,$4,$5,$6::timestamptz,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11,$12) as value',
    [t.company, t.contract, t.application, t.offer, t.offerReference, acceptedAt, JSON.stringify(legal), JSON.stringify(snapshot), JSON.stringify(evidence), 'c'.repeat(64), 'ip-summa', 'Provläsare'])
}

export const importAgreement = (db: PGlite, t: Signable, actor: string, checksum = 'd'.repeat(64), signedDate = '2026-12-01') => value<string>(db, `insert into public.customer_authorization_documents
  (company_id,customer_id,site_id,metering_point_id,customer_contract_id,document_type,status,title,file_name,mime_type,storage_bucket,file_path,file_checksum,created_by,metadata)
  values($1,$2,$3,$4,$5,'complete_agreement','active','Signerat avtal','avtal.pdf','application/pdf','customer-contract-documents',$6,$7,$8,$9::jsonb) returning id as value`,
[t.company, t.customer, t.site, t.meter, t.contract, `${t.company}/${t.contract}.pdf`, checksum, actor, JSON.stringify({ source: 'customer_intake', documentRole: 'signed_agreement', declaredSignedDate: signedDate })])

/** Den registrerade prövningen av klagomål och tvist som bolagets uppsägning kräver, och därefter samma databasfunktion som handläggaren använder. */
export async function terminate(db: PGlite, t: Signable, actor: string, kind: 'other' | 'rescission' = 'other', company = t.company): Promise<Reply> {
  const lastDay = kind === 'rescission' ? 10 : null
  if (!await value(db, 'select exists(select from customer_disconnection_reviews where contract_id=$1) as value', [t.contract])) await seed(db, `
    insert into customer_disconnection_reviews(company_id,customer_id,contract_id,metering_point_id,matter,action_on,assessed_on,source,applicable_law_reviewed,complaint,resolution,decision,created_by)
    select '${t.company}','${t.customer}','${t.contract}','${t.meter}','Obetald',d.day+${lastDay === null ? 0 : lastDay + 1},d.day,'prov',true,'none','none','proceed','${actor}' from (select (now() at time zone 'Europe/Stockholm')::date as day) d`)
  return value<Reply>(db, `select public.gridex_record_supplier_termination_withdrawal_v3($1,$2,$3,now(),now(),now(),'UPPSAGNING-ANMALAN-FRIST',repeat('e',64),(now() at time zone 'Europe/Stockholm')::date,'logg',
    (now() at time zone 'Europe/Stockholm')::date+$4::int,'notering','Obetald',$5,$6,$7,null,null) as value`, [company, t.contract, t.customer, lastDay, actor, kind, kind === 'rescission' ? false : null])
}
