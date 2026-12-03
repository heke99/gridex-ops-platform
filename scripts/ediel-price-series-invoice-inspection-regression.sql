-- masterplan: none (owner decision 2026-12-02: separate price-series inspection read RPC, F-RET-01 re-base)
-- Native, self-asserting, fully rolled back. Run as the owned superuser of an isolated/owned stack after
-- 20261203050000, 20261203050100 and 20261203050200:
--   psql "$SUPERUSER_URL" -X -v ON_ERROR_STOP=1 -f scripts/ediel-price-series-invoice-inspection-regression.sql
-- The synthetic billing graph is seeded with row triggers/FKs bypassed (session_replication_role=replica)
-- because an ordinary issued price-series invoice needs the full locked pricing chain. Every check calls
-- the real RPC as the real API role with a JWT actor; nothing is string-matched against source.
\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL session_replication_role=replica;
CREATE TEMPORARY TABLE ids ON COMMIT DROP AS SELECT
 'f5e70000-0000-4000-8000-00000000000a'::uuid ca,'f5e70000-0000-4000-8000-00000000000b'::uuid cb,
 'f5e70000-0000-4000-8000-0000000000a1'::uuid reader_a,'f5e70000-0000-4000-8000-0000000000a2'::uuid reviewer_a,
 'f5e70000-0000-4000-8000-0000000000a3'::uuid wrongclass_a,'f5e70000-0000-4000-8000-0000000000a4'::uuid member_a,
 'f5e70000-0000-4000-8000-0000000000b1'::uuid reader_b,
 'f5e70000-0000-4000-8000-000000000c01'::uuid customer,'f5e70000-0000-4000-8000-000000000c02'::uuid contract,
 'f5e70000-0000-4000-8000-000000000c03'::uuid site,'f5e70000-0000-4000-8000-000000000c04'::uuid mp,
 'f5e70000-0000-4000-8000-000000000c05'::uuid supply,'f5e70000-0000-4000-8000-000000000c06'::uuid snapshot,
 'f5e70000-0000-4000-8000-000000000d01'::uuid u1,'f5e70000-0000-4000-8000-000000000d02'::uuid u2,
 'f5e70000-0000-4000-8000-000000000e01'::uuid r1,'f5e70000-0000-4000-8000-000000000e02'::uuid r2,
 'f5e70000-0000-4000-8000-000000000f01'::uuid reservation,'f5e70000-0000-4000-8000-000000000f02'::uuid invoice,
 'f5e70000-0000-4000-8000-000000000f03'::uuid marked_only,'f5e70000-0000-4000-8000-000000000f04'::uuid invoice_b,
 repeat('ab',32) review_hash;

INSERT INTO public.companies(id,name,status) SELECT ca,'Synthetic inspection A','archived' FROM ids
 UNION ALL SELECT cb,'Synthetic inspection B','active' FROM ids;
INSERT INTO auth.users(id) SELECT unnest(ARRAY[reader_a,reviewer_a,wrongclass_a,member_a,reader_b]) FROM ids;
INSERT INTO public.user_profiles(id,user_status) SELECT unnest(ARRAY[reader_a,reviewer_a,wrongclass_a,member_a,reader_b]),'active' FROM ids;
INSERT INTO public.company_memberships(company_id,user_id,status,is_active,accepted_at)
 SELECT ca,unnest(ARRAY[reader_a,reviewer_a,wrongclass_a,member_a]),'active',true,clock_timestamp() FROM ids
 UNION ALL SELECT cb,reader_b,'active',true,clock_timestamp() FROM ids;
INSERT INTO public.permissions(id,key,name,is_active)
 SELECT gen_random_uuid(),k,k,true FROM unnest(ARRAY['ediel.retention.read','ediel.retention.review',
  'ediel.retention.invoice_copy_evidence','ediel.retention.billing_source_evidence']) k
 WHERE NOT EXISTS(SELECT FROM public.permissions p WHERE p.key=k);
INSERT INTO public.user_permissions(user_id,company_id,permission_id,permission_key,is_active,status,effect)
 SELECT g.u,g.c,p.id,p.key,true,'active','allow' FROM (
  SELECT reader_a u,ca c,'ediel.retention.read' k FROM ids UNION ALL SELECT reader_a,ca,'ediel.retention.invoice_copy_evidence' FROM ids
  UNION ALL SELECT reviewer_a,ca,'ediel.retention.review' FROM ids UNION ALL SELECT reviewer_a,ca,'ediel.retention.invoice_copy_evidence' FROM ids
  UNION ALL SELECT wrongclass_a,ca,'ediel.retention.read' FROM ids UNION ALL SELECT wrongclass_a,ca,'ediel.retention.billing_source_evidence' FROM ids
  UNION ALL SELECT reader_b,cb,'ediel.retention.read' FROM ids UNION ALL SELECT reader_b,cb,'ediel.retention.invoice_copy_evidence' FROM ids
 ) g JOIN public.permissions p ON p.key=g.k;

-- Two contiguous locked members of one same-site fixed-price series in company A.
INSERT INTO public.billing_underlays(id,company_id,customer_id,metering_point_id,customer_contract_id,customer_site_id,supply_period_id,contract_price_snapshot_id,billing_period_start,billing_period_end,underlay_year,underlay_month,energy_direction,settlement_type)
 SELECT u1,ca,customer,mp,contract,site,supply,snapshot,'2026-01-01'::date,'2026-02-01'::date,2026,1,'consumption','invoice' FROM ids
 UNION ALL SELECT u2,ca,customer,mp,contract,site,supply,snapshot,'2026-02-01'::date,'2026-03-01'::date,2026,2,'consumption','invoice' FROM ids;
INSERT INTO gridex_billing_source.underlay_bindings(underlay_id,company_id,source_basis,source_basis_hash,exact_total_kwh)
 SELECT x.u,ca,jsonb_build_object('underlay',x.u),encode(sha256(convert_to(jsonb_build_object('underlay',x.u)::text,'UTF8')),'hex'),100
 FROM ids,LATERAL (VALUES(u1),(u2)) x(u);
INSERT INTO public.pricing_runs(id,company_id,billing_underlay_id,status,locked_at,billing_period_start,billing_period_end,energy_direction,settlement_type)
 SELECT r1,ca,u1,'locked',clock_timestamp(),'2026-01-01Z'::timestamptz,'2026-02-01Z'::timestamptz,'consumption','invoice' FROM ids
 UNION ALL SELECT r2,ca,u2,'locked',clock_timestamp(),'2026-02-01Z'::timestamptz,'2026-03-01Z'::timestamptz,'consumption','invoice' FROM ids;
INSERT INTO gridex_locked_pricing_evidence.run_seals(company_id,run_id,underlay_id,evidence_count,evidence_digest)
 SELECT ca,r1,u1,1,sha256('r1'::bytea) FROM ids UNION ALL SELECT ca,r2,u2,1,sha256('r2'::bytea) FROM ids;
CREATE TEMPORARY TABLE basis ON COMMIT DROP AS SELECT jsonb_build_object('kind','same_site_fixed_price_series_v1','supplyPeriodId',supply,
 'members',jsonb_build_array(
  jsonb_build_object('underlayId',u1,'pricingRunId',r1,'priceSnapshotId',snapshot,'sourceBasisSha256',encode(sha256(convert_to(jsonb_build_object('underlay',u1)::text,'UTF8')),'hex'),'pricingEvidenceSha256',encode(sha256('r1'::bytea),'hex'),'from','2026-01-01T00:00:00+00:00','until','2026-02-01T00:00:00+00:00'),
  jsonb_build_object('underlayId',u2,'pricingRunId',r2,'priceSnapshotId',snapshot,'sourceBasisSha256',encode(sha256(convert_to(jsonb_build_object('underlay',u2)::text,'UTF8')),'hex'),'pricingEvidenceSha256',encode(sha256('r2'::bytea),'hex'),'from','2026-02-01T00:00:00+00:00','until','2026-03-01T00:00:00+00:00'))) b FROM ids;
INSERT INTO gridex_billing_source.price_series_reservations(id,company_id,customer_id,contract_id,site_id,metering_point_id,billing_month,basis,basis_sha256)
 SELECT reservation,ca,customer,contract,site,mp,'2026-02',b,encode(sha256(convert_to(b::text,'UTF8')),'hex') FROM ids,basis;
INSERT INTO gridex_billing_source.price_series_reservation_members(company_id,reservation_id,ordinal,billing_underlay_id,pricing_run_id)
 SELECT ca,reservation,1,u1,r1 FROM ids UNION ALL SELECT ca,reservation,2,u2,r2 FROM ids;
CREATE TEMPORARY TABLE calc ON COMMIT DROP AS SELECT jsonb_build_object('basis',b,'basisSha256',encode(sha256(convert_to(b::text,'UTF8')),'hex'),'total',42) s FROM basis;
INSERT INTO public.customer_invoices(id,company_id,customer_id,invoice_reference,invoice_number,status,source_system,raw_payload,metadata,calculation_snapshot,calculation_snapshot_sha256)
 SELECT invoice,ca,customer,'PS-A-1','PS-A-1','issued','invoice_price_series_test_v1','{"lines":2}'::jsonb,'{"synthetic":true}'::jsonb,s,encode(sha256(convert_to(s::text,'UTF8')),'hex') FROM ids,calc
 -- Carries the test marker but has no issuance evidence.
 UNION ALL SELECT marked_only,ca,customer,'PS-A-2','PS-A-2','issued','invoice_price_series_test_v1','{}'::jsonb,'{}'::jsonb,s,encode(sha256(convert_to(s::text,'UTF8')),'hex') FROM ids,calc
 UNION ALL SELECT invoice_b,cb,customer,'PS-B-1','PS-B-1','issued','invoice_price_series_test_v1','{}'::jsonb,'{}'::jsonb,'{}'::jsonb,encode(sha256(convert_to('{}'::jsonb::text,'UTF8')),'hex') FROM ids;
INSERT INTO gridex_billing_source.price_series_invoice_drafts(company_id,reservation_id,invoice_id,review_hash) SELECT ca,reservation,invoice,review_hash FROM ids;
INSERT INTO gridex_billing_source.price_series_invoice_approvals(company_id,reservation_id,review_hash,approved_by) SELECT ca,reservation,review_hash,reviewer_a FROM ids;
CREATE TEMPORARY TABLE body ON COMMIT DROP AS SELECT convert_to(jsonb_build_object('format','gridex_customer_price_series_invoice_test_v1','environment','test','invoiceNumber','PS-A-1','periods',jsonb_build_array(1,2))::text,'UTF8') v;
INSERT INTO gridex_billing_source.price_series_invoice_issues(company_id,reservation_id,invoice_id,review_hash,calculation_sha256,series_key,invoice_number,actor_user_id,effective_at,due_date,payment_configuration_evidence,body,body_sha256)
 SELECT ca,reservation,invoice,review_hash,encode(sha256(convert_to(s::text,'UTF8')),'hex'),'PS','PS-A-1',reviewer_a,'2026-03-01Z'::timestamptz,'2026-03-31'::date,'[1,2]'::jsonb,v,encode(sha256(v),'hex') FROM ids,calc,body;
SET LOCAL session_replication_role=origin;

-- Calls the real RPC as an API role with the given JWT actor; returns ok:<json> or err:<sqlstate>:<message>.
CREATE FUNCTION pg_temp.inspect(who uuid,api_role text,c uuid,inv uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r jsonb;BEGIN
 PERFORM set_config('request.jwt.claim.sub',coalesce(who::text,''),true);
 PERFORM set_config('request.jwt.claim.role',api_role,true);
 PERFORM set_config('request.jwt.claims',CASE WHEN who IS NULL THEN json_build_object('role',api_role)::text ELSE json_build_object('sub',who,'role',api_role)::text END,true);
 BEGIN
  EXECUTE format('SET LOCAL ROLE %I',api_role);
  r:=public.ediel_inspect_price_series_invoice_retention_v1(c,inv);
  RESET ROLE;
  RETURN 'ok:'||r::text;
 EXCEPTION WHEN OTHERS THEN RETURN 'err:'||SQLSTATE||':'||SQLERRM;
 END;
END $$;
CREATE FUNCTION pg_temp.check(ok boolean,label text,detail text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %: %',label,coalesce(detail,'');END IF;RAISE NOTICE 'PASS %',label;END $$;
CREATE TEMPORARY TABLE first_result(r jsonb) ON COMMIT DROP;
CREATE TEMPORARY TABLE decision_counts ON COMMIT DROP AS SELECT
 (SELECT count(*) FROM gridex_ediel_retention.finance_decisions) d,(SELECT count(*) FROM gridex_ediel_retention.finance_reviews) r,
 (SELECT count(*) FROM gridex_ediel_retention.finance_tombstones) t;

-- Installed shape (identical on staging and production after the three forwards).
SELECT pg_temp.check((SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.ediel_finance_copy_retention_basis_v1(uuid,uuid,text,text)'::regprocedure)='171f056055cacb7d37a1c29be711d0d81fb474dae4ffe1ddca07560a3703c495','finance basis is the re-based F-RET-01 post-image');
SELECT pg_temp.check(to_regprocedure('gridex_billing_source.price_series_invoice_inspection_basis_v1(uuid,uuid,uuid,text[])') IS NULL,'held 100139 reader is absent');

-- 1 authorized read (archived tenant, read scope + exact class) succeeds and writes exactly one receipt.
DO $t$DECLARE i ids;out text;r jsonb;rc record;BEGIN SELECT * INTO i FROM ids;
 out:=pg_temp.inspect(i.reader_a,'authenticated',i.ca,i.invoice);
 PERFORM pg_temp.check(out LIKE 'ok:%','authorized reader in archived tenant',out);
 r:=substr(out,4)::jsonb;
 INSERT INTO first_result VALUES(r);
 PERFORM pg_temp.check(r->>'kind'='price_series_invoice_inspection_v1' AND r->>'authority'='none' AND r->>'complete'='false'
  AND r->>'allIncludedScopesClosed'='false' AND r->>'retentionClass'='invoice_calculation_body' AND r->>'targetId'=i.invoice::text
  AND jsonb_array_length(r->'sourceMembers')=2 AND (r->>'periodStart')::timestamptz='2026-01-01Z' AND (r->>'periodEnd')::timestamptz='2026-03-01Z'
  AND r->'includedCustomers'=jsonb_build_array(i.customer),'result is an inspection receipt, not a retention basis',r::text);
 SELECT count(*) n,min(company_id::text) c,min(actor_user_id::text) a,min(id::text) id,min(source_hash) s,min(target_hash) t,min(scope_hash) sc INTO rc FROM gridex_price_series_inspection.receipts;
 PERFORM pg_temp.check(rc.n=1 AND rc.c=i.ca::text AND rc.a=i.reader_a::text AND rc.id=r->>'inspectionReceiptId'
  AND rc.s=r->>'sourceHash' AND rc.t=r->>'targetHash' AND rc.sc=r->>'scopeHash','exactly one receipt for A, actor and hashes bound',row_to_json(rc)::text);
 PERFORM pg_temp.check(coalesce(current_setting('gridex.price_series_inspection_company',true),'')='','reader company binding cleared after the call');
END $t$;

-- 2 denials: none of them writes a receipt.
DO $t$DECLARE i ids;out text;BEGIN SELECT * INTO i FROM ids;
 out:=pg_temp.inspect(i.reader_b,'authenticated',i.ca,i.invoice);
 PERFORM pg_temp.check(out LIKE 'err:42501:retention_current_read_actor_required%','foreign-company actor denied',out);
 out:=pg_temp.inspect(i.reader_a,'authenticated',i.cb,i.invoice_b);
 PERFORM pg_temp.check(out LIKE 'err:42501:retention_current_read_actor_required%','actor denied in a company it is not a member of',out);
 out:=pg_temp.inspect(i.reader_b,'authenticated',i.cb,i.invoice);
 PERFORM pg_temp.check(out LIKE 'err:23514:invoice_group_file_not_issued%','foreign invoice through own company is not an issue of that company',out);
 out:=pg_temp.inspect(i.member_a,'authenticated',i.ca,i.invoice);
 PERFORM pg_temp.check(out LIKE 'err:42501:retention_current_read_actor_required%','member without read scope denied',out);
 out:=pg_temp.inspect(i.reviewer_a,'authenticated',i.ca,i.invoice);
 PERFORM pg_temp.check(out LIKE 'err:42501:retention_current_read_actor_required%','wrong operation: review-only actor denied (read path only)',out);
 out:=pg_temp.inspect(i.wrongclass_a,'authenticated',i.ca,i.invoice);
 PERFORM pg_temp.check(out LIKE 'err:42501:finance_retention_current_exact_class_required%','wrong archive class: read scope without invoice_copy_evidence denied',out);
 out:=pg_temp.inspect(NULL,'authenticated',i.ca,i.invoice);
 PERFORM pg_temp.check(out LIKE 'err:42501:price_series_inspection_actor_required%','no JWT actor denied',out);
 out:=pg_temp.inspect(i.reader_a,'anon',i.ca,i.invoice);
 PERFORM pg_temp.check(out LIKE 'err:42501:permission denied for function%','anon cannot execute',out);
 out:=pg_temp.inspect(i.reader_a,'service_role',i.ca,i.invoice);
 PERFORM pg_temp.check(out LIKE 'err:42501:permission denied for function%','service_role cannot execute',out);
 out:=pg_temp.inspect(i.reader_a,'authenticated',i.ca,i.marked_only);
 PERFORM pg_temp.check(out LIKE 'err:23514:invoice_group_file_not_issued%','test marker without issuance evidence is not inspectable',out);
 PERFORM pg_temp.check((SELECT count(*) FROM gridex_price_series_inspection.receipts)=1,'no receipt from any denial');
END $t$;

-- 3 already purged: same response as the generic basis, checked only after authorization, no receipt.
SET LOCAL session_replication_role=replica;
INSERT INTO gridex_ediel_retention.finance_tombstones(retention_class,target_id,company_id,decision_id,review_id,source_hash,target_hash,scope_hash,byte_length,actor_user_id,journal_retain_until,journal_purpose_reference)
 SELECT 'invoice_calculation_body',invoice::text,ca,gen_random_uuid(),gen_random_uuid(),repeat('0',64),repeat('0',64),repeat('0',64),1,reader_a,'2036-01-01Z','synthetic' FROM ids;
SET LOCAL session_replication_role=origin;
DO $t$DECLARE i ids;out text;BEGIN SELECT * INTO i FROM ids;
 out:=pg_temp.inspect(i.reader_a,'authenticated',i.ca,i.invoice);
 PERFORM pg_temp.check(out LIKE 'err:23514:finance_copy_retention_tombstoned%','already purged object answers finance_copy_retention_tombstoned',out);
 out:=pg_temp.inspect(i.reader_b,'authenticated',i.ca,i.invoice);
 PERFORM pg_temp.check(out LIKE 'err:42501:retention_current_read_actor_required%','purge state is not disclosed to an unauthorized actor',out);
 PERFORM pg_temp.check((SELECT count(*) FROM gridex_price_series_inspection.receipts)=1,'no receipt for a purged object');
END $t$;

-- 4 the receipt cannot feed any retention decision.
DO $t$DECLARE i ids;r jsonb;dc decision_counts;BEGIN SELECT * INTO i FROM ids;SELECT * INTO dc FROM decision_counts;
 PERFORM pg_temp.check(NOT has_table_privilege('gridex_ediel_retention_owner','gridex_price_series_inspection.receipts','SELECT')
  AND NOT has_schema_privilege('gridex_ediel_retention_owner','gridex_price_series_inspection','USAGE'),'retention owner cannot read receipts');
 PERFORM pg_temp.check(NOT EXISTS(SELECT FROM pg_constraint WHERE contype='f' AND (conrelid='gridex_price_series_inspection.receipts'::regclass OR confrelid='gridex_price_series_inspection.receipts'::regclass)),'no FK to or from receipts');
 PERFORM pg_temp.check(NOT EXISTS(SELECT FROM pg_proc p WHERE (p.proowner='gridex_ediel_retention_owner'::regrole OR p.pronamespace='gridex_ediel_retention'::regnamespace)
  AND (p.prosrc LIKE '%gridex_price_series_inspection%' OR p.prosrc LIKE '%ediel_inspect_price_series_invoice_retention_v1%')),'no retention routine references the receipt store or the RPC');
 SELECT first_result.r INTO r FROM first_result;
 -- Neither the inspection result itself nor its receipt id posing as an issuer qualifies a decision.
 PERFORM pg_temp.check(gridex_ediel_retention.finance_receipt_v1(jsonb_populate_record(NULL::gridex_ediel_retention.finance_decisions,
  jsonb_build_object('id',gen_random_uuid(),'company_id',i.ca,'retention_class','invoice_calculation_body','target_id',i.invoice::text,
   'document_bytes','\x01','document_hash',encode(sha256('\x01'::bytea),'hex'),'issuer_receipt',x.receipt))) IS NULL,
  'inspection output is not a qualified issuer receipt ('||x.label||')')
 FROM (VALUES('result',r),('receipt id as issuer',jsonb_build_object('signatureHex',repeat('a',64),'payloadBase64',encode(convert_to(r::text,'UTF8'),'base64'),'issuerId',r->>'inspectionReceiptId'))) x(label,receipt);
 PERFORM pg_temp.check((SELECT count(*) FROM gridex_ediel_retention.finance_decisions)=dc.d AND (SELECT count(*) FROM gridex_ediel_retention.finance_reviews)=dc.r
  AND (SELECT count(*) FROM gridex_ediel_retention.finance_tombstones)=dc.t+1,'inspections create no decision/review/tombstone');
 BEGIN UPDATE gridex_price_series_inspection.receipts SET scope_hash=repeat('1',64);
  PERFORM pg_temp.check(false,'receipts are append-only');
 EXCEPTION WHEN check_violation THEN PERFORM pg_temp.check(SQLERRM='received_source_evidence_is_append_only','receipts are append-only');END;
END $t$;

-- 5 least privilege of the owner role and the RLS company fence.
DO $t$DECLARE i ids;n bigint;BEGIN SELECT * INTO i FROM ids;
 PERFORM pg_temp.check(EXISTS(SELECT FROM pg_roles WHERE rolname='gridex_price_series_inspection_reader' AND NOT rolcanlogin AND NOT rolinherit
  AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls),'reader is NOLOGIN NOINHERIT NOBYPASSRLS');
 PERFORM pg_temp.check(NOT EXISTS(SELECT FROM pg_auth_members WHERE member='gridex_price_series_inspection_reader'::regrole)
  AND NOT pg_has_role('postgres','gridex_price_series_inspection_reader','SET') AND NOT pg_has_role('postgres','gridex_price_series_inspection_reader','USAGE'),
  'reader is a member of nothing and nobody can assume it');
 PERFORM pg_temp.check(NOT has_function_privilege('gridex_price_series_inspection_reader','gridex_ediel_retention.finance_basis_v1(uuid,text,text)','EXECUTE')
  AND NOT has_function_privilege('gridex_price_series_inspection_reader','public.ediel_purge_finance_copy_retention_v1(uuid,uuid,uuid)','EXECUTE')
  AND NOT has_table_privilege('gridex_price_series_inspection_reader','gridex_ediel_retention.finance_decisions','SELECT')
  AND NOT has_table_privilege('gridex_price_series_inspection_reader','public.customer_invoices','UPDATE'),'reader has no retention decision or write authority');
 SET LOCAL ROLE gridex_price_series_inspection_reader;
 PERFORM set_config('gridex.price_series_inspection_company',i.cb::text,true);
 SELECT count(*) INTO n FROM public.customer_invoices WHERE company_id=i.ca;
 PERFORM pg_temp.check(n=0,'RLS fence: reader bound to B sees no A invoice');
 SELECT count(*) INTO n FROM public.customer_invoices;
 PERFORM pg_temp.check(n=1,'RLS fence: reader bound to B sees only B rows');
 -- The PUBLIC customer_invoices policy admits rows the JWT caller may read; the restrictive
 -- reader fence still limits the reader to the bound company.
 PERFORM set_config('request.jwt.claim.sub',i.reader_b::text,true);
 PERFORM set_config('request.jwt.claims',json_build_object('sub',i.reader_b,'role','authenticated')::text,true);
 PERFORM set_config('gridex.price_series_inspection_company',i.ca::text,true);
 SELECT count(*) INTO n FROM public.customer_invoices WHERE company_id=i.cb;
 PERFORM pg_temp.check(n=0,'RLS fence: reader bound to A sees no B invoice even with a B-reading JWT caller');
 PERFORM set_config('gridex.price_series_inspection_company','',true);
 SELECT count(*) INTO n FROM gridex_billing_source.underlay_bindings;
 PERFORM pg_temp.check(n=0,'RLS fence: unbound reader sees nothing');
 RESET ROLE;
END $t$;
SELECT 'price_series_inspection_regression=PASS';
ROLLBACK;
