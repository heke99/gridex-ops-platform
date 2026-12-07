-- Separate read RPC for price-series invoice inspection (owner decision 2026-12-02).
-- Replaces the HELD 20261125100139: ediel_finance_copy_retention_basis_v1 is NOT patched and no
-- postgres-owned reader is added. Requires 20261203050000 + 20261203050100 (finance basis body
-- 171f0560…, held reader absent).
--
-- Entry point: public.ediel_inspect_price_series_invoice_retention_v1(p_company_id, p_invoice_id),
-- SECURITY DEFINER, owned by the separate NOLOGIN role gridex_price_series_inspection_reader,
-- search_path pg_catalog, pg_temp; EXECUTE only for authenticated.
-- Checks, in order:
--   1 current actor   auth.uid() via public.ediel_retention_session_actor_v1(); no actor parameter.
--   2 company + read  gridex_ediel_retention.finance_actor_v1(c,actor,k,'ediel.retention.read'):
--                     record_read_actor_v1 (session actor, active accepted membership, read scope),
--                     never the review/submit/purge path.
--   3 exact class     k is the constant 'invoice_calculation_body'; finance_actor_v1 requires the
--                     catalog permission for exactly that class (ediel.retention.invoice_copy_evidence).
--                     The catalog row is verified below and is immutable (reject_mutation).
--   4 not purged      public.ediel_require_finance_copy_available_v1 -> finance_copy_retention_tombstoned,
--                     the same response as the generic basis.
--   5 issuance        gridex_billing_source.verified_price_series_issue_v1 (issuance evidence, not a
--                     source_system dispatch).
-- Reader role: NOLOGIN, NOINHERIT, NOBYPASSRLS, no membership in any role, nobody can SET to it after
-- install. SELECT on exactly the ten source tables it reads, EXECUTE on the five functions it calls plus
-- the two SECURITY DEFINER predicates of the existing PUBLIC SELECT policy on customer_invoices
-- (PostgreSQL initialises every applicable policy for the reader), INSERT on its receipt table. RLS on
-- the five RLS source tables binds it to the one company of the current call through a
-- transaction-local setting that the RPC sets after authorization and clears before returning
-- (permissive + restrictive policies TO the reader only; the restrictive one also fences out rows the
-- PUBLIC policy would admit for the JWT caller). The five source tables without RLS are filtered on
-- company_id in every query.
-- Inspection receipt: gridex_price_series_inspection.receipts, append-only, no FK to or from any
-- retention decision/review/tombstone, no privilege for gridex_ediel_retention_owner or any API role;
-- the result carries kind price_series_invoice_inspection_v1 and authority 'none'.
BEGIN;
DO $inspection_preflight$
BEGIN
 IF current_user<>'postgres' OR session_user<>'postgres'
 OR NOT EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname='postgres' AND NOT rolsuper)
 OR NOT EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname='gridex_ediel_retention_owner' AND NOT rolcanlogin AND NOT rolinherit AND NOT rolsuper)
 OR pg_catalog.pg_has_role('postgres','gridex_ediel_retention_owner','SET') IS DISTINCT FROM true
 OR pg_catalog.pg_has_role('postgres','gridex_ediel_retention_owner','USAGE') IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'price_series_inspection_installer_profile_required' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname='gridex_price_series_inspection_reader')
 OR EXISTS(SELECT FROM pg_catalog.pg_namespace WHERE nspname='gridex_price_series_inspection')
 OR to_regprocedure('public.ediel_inspect_price_series_invoice_retention_v1(uuid,uuid)') IS NOT NULL
 THEN RAISE EXCEPTION 'price_series_inspection_already_present';END IF;
 IF to_regprocedure('gridex_billing_source.price_series_invoice_inspection_basis_v1(uuid,uuid,uuid,text[])') IS NOT NULL
 OR (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc p
     WHERE p.oid='public.ediel_finance_copy_retention_basis_v1(uuid,uuid,text,text)'::regprocedure)
    IS DISTINCT FROM '171f056055cacb7d37a1c29be711d0d81fb474dae4ffe1ddca07560a3703c495'
 THEN RAISE EXCEPTION 'price_series_inspection_requires_realigned_finance_basis';END IF;
END $inspection_preflight$;

CREATE TEMPORARY TABLE gridex_price_series_inspection_install_scope ON COMMIT DROP AS
 SELECT (SELECT nspacl FROM pg_catalog.pg_namespace WHERE nspname='public') AS public_acl,
 (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid) FROM pg_catalog.pg_auth_members m) AS memberships;

-- Separate least-privilege owner. NOBYPASSRLS: RLS is satisfied by the reader-only policies below.
CREATE ROLE gridex_price_series_inspection_reader NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 0;

-- Receipt store, outside the retention schema and its decision graph.
CREATE SCHEMA gridex_price_series_inspection AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA gridex_price_series_inspection FROM PUBLIC;
CREATE TABLE gridex_price_series_inspection.receipts(
 id uuid PRIMARY KEY,
 company_id uuid NOT NULL,
 actor_user_id uuid NOT NULL,
 retention_class text NOT NULL CHECK (retention_class='invoice_calculation_body'),
 invoice_id uuid NOT NULL,
 source_hash text NOT NULL CHECK (source_hash ~ '^[0-9a-f]{64}$'),
 target_hash text NOT NULL CHECK (target_hash ~ '^[0-9a-f]{64}$'),
 scope_hash text NOT NULL CHECK (scope_hash ~ '^[0-9a-f]{64}$'),
 inspected_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
COMMENT ON TABLE gridex_price_series_inspection.receipts IS
 'Inspection receipts only. Not a retention basis, decision, review or purge input; no FK to or from gridex_ediel_retention.';
REVOKE ALL ON TABLE gridex_price_series_inspection.receipts FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE gridex_price_series_inspection.receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_price_series_inspection.receipts FORCE ROW LEVEL SECURITY;
CREATE TRIGGER receipts_append_only BEFORE UPDATE OR DELETE ON gridex_price_series_inspection.receipts
 FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.reject_mutation();
CREATE TRIGGER receipts_no_truncate BEFORE TRUNCATE ON gridex_price_series_inspection.receipts
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.reject_mutation();
CREATE POLICY receipts_reader_insert ON gridex_price_series_inspection.receipts AS PERMISSIVE FOR INSERT
 TO gridex_price_series_inspection_reader
 WITH CHECK (company_id=nullif(pg_catalog.current_setting('gridex.price_series_inspection_company',true),'')::uuid);
GRANT USAGE ON SCHEMA gridex_price_series_inspection TO gridex_price_series_inspection_reader;
GRANT INSERT ON TABLE gridex_price_series_inspection.receipts TO gridex_price_series_inspection_reader;

-- Reader-only RLS on the five RLS source tables: rows of the company bound for the current call only.
DO $inspection_policies$
DECLARE t regclass;
BEGIN
 FOREACH t IN ARRAY ARRAY['public.customer_invoices','public.billing_underlays','public.pricing_runs',
  'gridex_billing_source.underlay_bindings','gridex_billing_source.price_series_invoice_issues']::regclass[] LOOP
  IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid=t) THEN RAISE EXCEPTION 'price_series_inspection_rls_expected:%',t;END IF;
  EXECUTE format($p$CREATE POLICY price_series_inspection_reader_scope ON %s AS PERMISSIVE FOR SELECT TO gridex_price_series_inspection_reader USING (company_id=nullif(pg_catalog.current_setting('gridex.price_series_inspection_company',true),'')::uuid)$p$,t);
  EXECUTE format($p$CREATE POLICY price_series_inspection_reader_fence ON %s AS RESTRICTIVE FOR SELECT TO gridex_price_series_inspection_reader USING (company_id=nullif(pg_catalog.current_setting('gridex.price_series_inspection_company',true),'')::uuid)$p$,t);
 END LOOP;
END $inspection_policies$;

-- Read privileges owned by postgres.
GRANT USAGE ON SCHEMA public,gridex_billing_source,gridex_locked_pricing_evidence TO gridex_price_series_inspection_reader;
GRANT SELECT ON TABLE public.customer_invoices,public.billing_underlays,public.pricing_runs,
 gridex_billing_source.underlay_bindings,gridex_billing_source.price_series_invoice_issues,
 gridex_billing_source.price_series_invoice_drafts,gridex_billing_source.price_series_reservations,
 gridex_billing_source.price_series_reservation_members,gridex_billing_source.price_series_invoice_approvals,
 gridex_locked_pricing_evidence.run_seals
 TO gridex_price_series_inspection_reader;
GRANT EXECUTE ON FUNCTION public.ediel_retention_session_actor_v1(),
 gridex_billing_source.verified_price_series_issue_v1(uuid,uuid,text),
 public.gridex_can_read_company(uuid),public.gridex_user_is_platform_admin()
 TO gridex_price_series_inspection_reader;

-- Retention-owned checks: granted by their owner, nothing else changes in that custody.
SET LOCAL ROLE gridex_ediel_retention_owner;
DO $inspection_class$
BEGIN
 IF NOT EXISTS(SELECT FROM gridex_ediel_retention.finance_class_catalog k
  WHERE k.retention_class='invoice_calculation_body' AND k.source_schema='public' AND k.source_table='customer_invoices'
  AND k.id_column='id' AND k.body_columns=ARRAY['raw_payload','metadata','calculation_snapshot','portfolio_settlement_snapshot']
  AND k.permission_key='ediel.retention.invoice_copy_evidence' AND k.source_kind='invoice')
 THEN RAISE EXCEPTION 'price_series_inspection_class_changed' USING ERRCODE='23514';END IF;
END $inspection_class$;
GRANT USAGE ON SCHEMA gridex_ediel_retention TO gridex_price_series_inspection_reader;
GRANT EXECUTE ON FUNCTION gridex_ediel_retention.finance_actor_v1(uuid,uuid,text,text),
 public.ediel_require_finance_copy_available_v1(uuid,text,text),
 public.ediel_require_invoice_source_copies_available_v1(uuid,uuid,uuid,uuid)
 TO gridex_price_series_inspection_reader;
RESET ROLE;

CREATE FUNCTION public.ediel_inspect_price_series_invoice_retention_v1(p_company_id uuid,p_invoice_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog, pg_temp
SET "TimeZone" TO 'UTC'
AS $fn$
DECLARE
 k constant text:='invoice_calculation_body';
 body_columns constant text[]:=ARRAY['raw_payload','metadata','calculation_snapshot','portfolio_settlement_snapshot'];
 c constant uuid:=p_company_id;
 target constant uuid:=p_invoice_id;
 actor uuid;
 invoice_row jsonb;
 issued gridex_billing_source.price_series_invoice_issues%ROWTYPE;
 reservation gridex_billing_source.price_series_reservations%ROWTYPE;
 calculation_body jsonb;
 member_facts jsonb;
 protected_scope jsonb;
 first_start timestamptz;
 final_end timestamptz;
 source_hash text;
 target_hash text;
 scope_hash text;
 receipt uuid;
BEGIN
 -- 1 current actor
 actor:=public.ediel_retention_session_actor_v1();
 IF actor IS NULL OR c IS NULL OR target IS NULL THEN
  RAISE EXCEPTION 'price_series_inspection_actor_required' USING ERRCODE='42501';
 END IF;
 -- 2+3 company, read operation and exact archive class
 PERFORM gridex_ediel_retention.finance_actor_v1(c,actor,k,'ediel.retention.read');
 -- 4 already purged: same response as the generic basis
 PERFORM public.ediel_require_finance_copy_available_v1(c,k,target::text);
 -- Bind the reader-only RLS policies to this company for this call. Transaction-local and cleared
 -- before RETURN; an exception rolls the (sub)transaction back and with it this setting.
 PERFORM pg_catalog.set_config('gridex.price_series_inspection_company',c::text,true);
 -- 5 verified price-series issuance of this company
 issued:=gridex_billing_source.verified_price_series_issue_v1(c,target,NULL);

 SELECT to_jsonb(i) INTO STRICT invoice_row FROM public.customer_invoices i WHERE (i.company_id,i.id)=(c,target);
 SELECT * INTO STRICT reservation FROM gridex_billing_source.price_series_reservations r
 WHERE (r.company_id,r.id,r.customer_id)=(c,issued.reservation_id,(invoice_row->>'customer_id')::uuid);

 IF reservation.basis->>'kind' IS DISTINCT FROM 'same_site_fixed_price_series_v1'
  OR reservation.basis_sha256 IS DISTINCT FROM encode(sha256(convert_to(reservation.basis::text,'UTF8')),'hex')
  OR invoice_row#>'{calculation_snapshot,basis}' IS DISTINCT FROM reservation.basis
  OR invoice_row#>>'{calculation_snapshot,basisSha256}' IS DISTINCT FROM reservation.basis_sha256
  OR issued.calculation_sha256 IS DISTINCT FROM encode(sha256(convert_to((invoice_row->'calculation_snapshot')::text,'UTF8')),'hex')
  OR NOT EXISTS(SELECT FROM gridex_billing_source.price_series_invoice_approvals a
   WHERE (a.company_id,a.reservation_id,a.review_hash)=(c,reservation.id,issued.review_hash))
  OR jsonb_typeof(reservation.basis->'members') IS DISTINCT FROM 'array'
  OR jsonb_array_length(reservation.basis->'members') NOT BETWEEN 2 AND 32 THEN
  RAISE EXCEPTION 'price_series_inspection_issue_evidence_changed' USING ERRCODE='23514';
 END IF;

 WITH matched AS (
  SELECT m.ordinal,m.billing_underlay_id,m.pricing_run_id,u.supply_period_id,
   b.source_basis_hash,encode(seal.evidence_digest,'hex') AS pricing_evidence_hash,
   p.billing_period_start AS start_at,p.billing_period_end AS end_at
  FROM jsonb_array_elements(reservation.basis->'members') WITH ORDINALITY AS frozen(member,ordinal)
  JOIN gridex_billing_source.price_series_reservation_members m
   ON (m.company_id,m.reservation_id,m.ordinal)=(c,reservation.id,frozen.ordinal)
   AND (m.billing_underlay_id::text,m.pricing_run_id::text)=(frozen.member->>'underlayId',frozen.member->>'pricingRunId')
  JOIN public.billing_underlays u ON (u.company_id,u.id,u.customer_id,u.metering_point_id)
   =(c,m.billing_underlay_id,reservation.customer_id,reservation.metering_point_id)
  JOIN gridex_billing_source.underlay_bindings b ON (b.company_id,b.underlay_id)=(c,u.id)
  JOIN public.pricing_runs p ON (p.company_id,p.billing_underlay_id,p.id)=(c,u.id,m.pricing_run_id)
  JOIN gridex_locked_pricing_evidence.run_seals seal ON (seal.company_id,seal.underlay_id,seal.run_id)=(c,u.id,p.id)
  WHERE coalesce(u.customer_contract_id,u.contract_id)=reservation.contract_id
   AND coalesce(u.customer_site_id,u.site_id)=reservation.site_id
   AND u.supply_period_id::text=reservation.basis->>'supplyPeriodId'
   AND u.contract_price_snapshot_id::text=frozen.member->>'priceSnapshotId'
   AND b.source_basis_hash=frozen.member->>'sourceBasisSha256'
   AND b.source_basis_hash=encode(sha256(convert_to(b.source_basis::text,'UTF8')),'hex')
   AND encode(seal.evidence_digest,'hex')=frozen.member->>'pricingEvidenceSha256'
   AND p.status='locked' AND p.locked_at IS NOT NULL
   AND p.billing_period_start=(frozen.member->>'from')::timestamptz
   AND p.billing_period_end=(frozen.member->>'until')::timestamptz
   AND isfinite(p.billing_period_start) AND isfinite(p.billing_period_end)
   AND p.billing_period_start<p.billing_period_end
 ), ordered AS (
  SELECT matched.*,lag(end_at) OVER (ORDER BY ordinal) AS previous_end FROM matched
 )
 SELECT jsonb_agg(jsonb_build_object('underlayId',billing_underlay_id,'pricingRunId',pricing_run_id,
  'supplyPeriodId',supply_period_id,'sourceHash',source_basis_hash,'pricingEvidenceHash',pricing_evidence_hash,
  'periodStart',start_at,'periodEnd',end_at) ORDER BY ordinal),min(start_at),max(end_at)
 INTO member_facts,first_start,final_end FROM ordered
 WHERE previous_end IS NULL AND ordinal=1 OR previous_end=start_at;

 IF jsonb_array_length(member_facts) IS DISTINCT FROM jsonb_array_length(reservation.basis->'members')
  OR (SELECT count(*) FROM gridex_billing_source.price_series_reservation_members m
   WHERE (m.company_id,m.reservation_id)=(c,reservation.id))<>jsonb_array_length(member_facts) THEN
  RAISE EXCEPTION 'price_series_inspection_member_evidence_changed' USING ERRCODE='23514';
 END IF;

 SELECT jsonb_object_agg(col,invoice_row->col) INTO calculation_body FROM unnest(body_columns) col;
 IF octet_length(calculation_body::text) NOT BETWEEN 1 AND 20971520
  OR calculation_body@>'{"retentionUnavailable":true}' THEN
  RAISE EXCEPTION 'finance_retention_actual_body_required';
 END IF;

 protected_scope:=jsonb_build_object('companyId',c,'customerId',reservation.customer_id,'invoiceId',target,
  'reviewHash',issued.review_hash,'calculationHash',issued.calculation_sha256,
  'documentHash',issued.body_sha256,'sourceMembers',member_facts);
 source_hash:=encode(sha256(convert_to(calculation_body::text,'UTF8')),'hex');
 target_hash:=encode(sha256(convert_to(invoice_row::text,'UTF8')),'hex');
 scope_hash:=encode(sha256(convert_to(protected_scope::text,'UTF8')),'hex');

 -- Inspection receipt only; never read by any retention decision/review/purge path.
 receipt:=gen_random_uuid();
 INSERT INTO gridex_price_series_inspection.receipts(id,company_id,actor_user_id,retention_class,invoice_id,source_hash,target_hash,scope_hash)
 VALUES(receipt,c,actor,k,target,source_hash,target_hash,scope_hash);

 PERFORM pg_catalog.set_config('gridex.price_series_inspection_company','',true);
 RETURN jsonb_build_object('kind','price_series_invoice_inspection_v1','inspectionReceiptId',receipt,
  'retentionClass',k,'targetId',target,'sourceTable','public.customer_invoices','bodyColumns',body_columns,
  'periodStart',first_start,'periodEnd',final_end,'originalProducerHash',issued.calculation_sha256,'sourceBound',true,
  'sourceHash',source_hash,'targetHash',target_hash,'scopeHash',scope_hash,
  'byteLength',octet_length(calculation_body::text),'includedCustomers',jsonb_build_array(reservation.customer_id),
  'sourceMembers',member_facts,'allIncludedScopesClosed',false,'complete',false,'authority','none');
END
$fn$;
REVOKE ALL ON FUNCTION public.ediel_inspect_price_series_invoice_retention_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_inspect_price_series_invoice_retention_v1(uuid,uuid) TO authenticated;

-- Owner transfer: SET membership and public CREATE exist only inside this transaction.
GRANT gridex_price_series_inspection_reader TO postgres WITH ADMIN FALSE, INHERIT FALSE, SET TRUE GRANTED BY postgres;
GRANT CREATE ON SCHEMA public TO gridex_price_series_inspection_reader;
ALTER FUNCTION public.ediel_inspect_price_series_invoice_retention_v1(uuid,uuid) OWNER TO gridex_price_series_inspection_reader;
REVOKE CREATE ON SCHEMA public FROM gridex_price_series_inspection_reader;
REVOKE gridex_price_series_inspection_reader FROM postgres GRANTED BY postgres;

DO $inspection_verify$
DECLARE
 f constant regprocedure:='public.ediel_inspect_price_series_invoice_retention_v1(uuid,uuid)'::regprocedure;
 r constant regrole:='gridex_price_series_inspection_reader'::regrole;
 before_row record;
BEGIN
 SELECT * INTO STRICT before_row FROM pg_temp.gridex_price_series_inspection_install_scope;
 -- public: every pre-install ACL entry unchanged; the reader holds exactly USAGE (temporary CREATE gone).
 IF (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.grantor,x.grantee,x.privilege_type) FROM pg_catalog.pg_namespace n,
     aclexplode(n.nspacl) x WHERE n.nspname='public' AND x.grantee<>r)
    IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.grantor,x.grantee,x.privilege_type) FROM aclexplode(before_row.public_acl) x)
 OR (SELECT jsonb_agg(jsonb_build_array(x.privilege_type,x.is_grantable)) FROM pg_catalog.pg_namespace n,
     aclexplode(n.nspacl) x WHERE n.nspname='public' AND x.grantee=r) IS DISTINCT FROM '[["USAGE",false]]'::jsonb
 THEN RAISE EXCEPTION 'price_series_inspection_public_acl_must_restore';END IF;
 -- Only the automatic ADMIN row of the creating installer remains; the reader is a member of nothing.
 IF (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.oid) FROM pg_catalog.pg_auth_members m WHERE m.roleid<>r)
    IS DISTINCT FROM before_row.memberships
 OR EXISTS(SELECT FROM pg_catalog.pg_auth_members m WHERE m.member=r)
 OR (SELECT jsonb_agg(jsonb_build_array(pg_catalog.pg_get_userbyid(m.member),m.admin_option,m.inherit_option,m.set_option,g.rolsuper))
     FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles g ON g.oid=m.grantor WHERE m.roleid=r)
    IS DISTINCT FROM '[["postgres",true,false,false,true]]'::jsonb
 OR pg_catalog.pg_has_role('postgres',r,'SET') OR pg_catalog.pg_has_role('postgres',r,'USAGE')
 THEN RAISE EXCEPTION 'price_series_inspection_reader_membership_changed';END IF;
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_roles WHERE oid=r AND NOT rolcanlogin AND NOT rolinherit AND NOT rolsuper
  AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls AND rolconnlimit=0)
 THEN RAISE EXCEPTION 'price_series_inspection_reader_profile_changed';END IF;
 IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc p WHERE p.oid=f AND p.proowner=r AND p.prosecdef
  AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp','TimeZone=UTC']
  AND p.proacl=ARRAY[format('%s=X/%s','gridex_price_series_inspection_reader','gridex_price_series_inspection_reader'),
   format('authenticated=X/%s','gridex_price_series_inspection_reader')]::aclitem[])
 OR has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('service_role',f,'EXECUTE')
 OR NOT has_function_privilege('authenticated',f,'EXECUTE')
 THEN RAISE EXCEPTION 'price_series_inspection_function_acl_changed';END IF;
 IF has_schema_privilege(r,'public','CREATE')
 OR EXISTS(SELECT FROM unnest(ARRAY['gridex_ediel_retention_owner','anon','authenticated','service_role']) x(role_name)
  WHERE has_table_privilege(x.role_name,'gridex_price_series_inspection.receipts','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES'))
 OR EXISTS(SELECT FROM pg_catalog.pg_constraint WHERE contype='f'
  AND (conrelid='gridex_price_series_inspection.receipts'::regclass OR confrelid='gridex_price_series_inspection.receipts'::regclass))
 THEN RAISE EXCEPTION 'price_series_inspection_receipt_isolation_changed';END IF;
END $inspection_verify$;
COMMIT;
