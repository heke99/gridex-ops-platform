-- Local-only transition for the already installed isolated PG17 candidate.
-- Never apply together with forward.sql or include this transition in migrations.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
DO $local_only$
BEGIN
 IF current_setting('server_version_num')::integer/10000<>17
   OR current_setting('listen_addresses')<>'' OR inet_client_addr() IS NOT NULL
   OR current_setting('session_replication_role')<>'origin'
   OR EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR ediel_production_enabled)
   OR EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active')
 THEN RAISE EXCEPTION 'order1063_disposable_pg17_only'; END IF;
END $local_only$;
-- Isolated synthetic PG17 only. Use one session across pre.sql, forward.sql, post.sql.
CREATE TEMP TABLE order1063_old ON COMMIT DROP AS
SELECT spec.*,p.proowner,p.proacl,p.proconfig,p.prorettype,
 encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') AS original
FROM (VALUES ('public.gridex_create_internal_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,uuid)'::regprocedure,'dafe0a15ebb8f5860cef51a2e282899d605647003ed55b1c2ed004a9e2fd4d8f','dafe0a15ebb8f5860cef51a2e282899d605647003ed55b1c2ed004a9e2fd4d8f'),('public.gridex_get_customer_contract_signature_receipt_v1(text)'::regprocedure,'1838b1488feaf9ce3332bdf77aafb262d5bdd9dde77926da1d1d6215caec46ce','1838b1488feaf9ce3332bdf77aafb262d5bdd9dde77926da1d1d6215caec46ce'),('public.gridex_finalize_customer_contract_signature_v4(text,text,text,text,boolean,text[],text,text,jsonb)'::regprocedure,'3b6a70a8a3eb3e2ad24b350548f428caa2d5e7996c47b44c0b5c6338699987f5','d4ecefc936978af241665b212eec51f90ed88090999cafb0122b4eb1dcf7da54'),('public.gridex_finalize_signature_before_new_business_v1(text,text,text,text,boolean,text[],text)'::regprocedure,'c11fd29b110e21c7e9becfcbfaeab25da34413eea5609a857b457e3f5bc6fd4c','9fc3d3886e9fdd591efe97e49eaff3d143def4603150e9266b77d165464c4bef'),('public.gridex_finalize_customer_contract_signature_v1(text,text,text)'::regprocedure,'77fd0a2e810d2ee6a045931aef514b8ff58f8687867adb1564b4bf58c48b873a','77fd0a2e810d2ee6a045931aef514b8ff58f8687867adb1564b4bf58c48b873a'),('public.gridex_record_early_start_v1(uuid,uuid,uuid,text,integer,text,uuid,date)'::regprocedure,'9ffeac76cb48796a39947a1a9d5d53b779b125580773577b45d1b6efff271a4c','9ffeac76cb48796a39947a1a9d5d53b779b125580773577b45d1b6efff271a4c'),('public.gridex_finalize_customer_contract_signature_v3(text,text,text,text,boolean,text[],text,text)'::regprocedure,'83d7b04fee46c3f30799bca3ba7fa5062a8587f151164e416f930a48b810aa5b','3efa71b5052db2fe045f76746c23402c547afc2cb5f0e02756945b68c1e4edcc')) AS spec(routine,was,want)
JOIN pg_proc p ON p.oid=spec.routine AND p.prosecdef;
DO $$BEGIN
 IF (SELECT count(*) FROM pg_temp.order1063_old)<>7 OR EXISTS(SELECT FROM pg_temp.order1063_old WHERE original IS DISTINCT FROM was)
 THEN RAISE EXCEPTION 'order1063_unexpected_prerequisites'; END IF;
END $$;

DO $lock_offer$
DECLARE
 target constant regprocedure:='public.gridex_finalize_customer_contract_signature_v4(text,text,text,text,boolean,text[],text,text,jsonb)'::regprocedure;
 d text; owner_before oid; grants_before aclitem[];
BEGIN
  SELECT pg_get_functiondef(oid),proowner,proacl INTO STRICT d,owner_before,grants_before
   FROM pg_proc WHERE oid=target AND prosecdef AND prorettype='jsonb'::regtype
    AND proconfig=ARRAY['search_path=pg_catalog'] AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='3b6a70a8a3eb3e2ad24b350548f428caa2d5e7996c47b44c0b5c6338699987f5';
  IF cardinality(string_to_array(d,$old$     PERFORM 1 FROM public.customers u WHERE u.company_id=ct.company_id AND u.id=ct.customer_id FOR UPDATE;$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$     PERFORM 1 FROM public.customers u WHERE u.company_id=ct.company_id AND u.id=ct.customer_id FOR UPDATE;$old$,$new$     -- All paths acquire the terms lock before the customer and the legal bundle.
     PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(ct.company_id));
     PERFORM 1 FROM public.customers u WHERE u.company_id=ct.company_id AND u.id=ct.customer_id FOR UPDATE;$new$);
  EXECUTE d;
  IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=owner_before
    AND proacl IS NOT DISTINCT FROM grants_before AND proconfig=ARRAY['search_path=pg_catalog']
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='d4ecefc936978af241665b212eec51f90ed88090999cafb0122b4eb1dcf7da54') THEN
   RAISE EXCEPTION 'switch_result_changed';
  END IF;
END $lock_offer$;

DO $lock_offer$
DECLARE
 target constant regprocedure:='public.gridex_finalize_signature_before_new_business_v1(text,text,text,text,boolean,text[],text)'::regprocedure;
 d text; owner_before oid; grants_before aclitem[];
BEGIN
  SELECT pg_get_functiondef(oid),proowner,proacl INTO STRICT d,owner_before,grants_before
   FROM pg_proc WHERE oid=target AND prosecdef AND prorettype='jsonb'::regtype
    AND proconfig=ARRAY['search_path=pg_catalog'] AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='c11fd29b110e21c7e9becfcbfaeab25da34413eea5609a857b457e3f5bc6fd4c';
  IF cardinality(string_to_array(d,$old$  select * into v_customer from public.customers where id=v_contract.customer_id and company_id=v_contract.company_id for share;$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$  select * into v_customer from public.customers where id=v_contract.customer_id and company_id=v_contract.company_id for share;$old$,$new$  IF v_contract.start_date_source='internal_offer_switch' THEN
    -- Waiting releases and v2 enter here directly. Take the same locks as v4
    -- before reading the customer, without upgrading a previous shared lock.
    PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(v_contract.company_id));
    SELECT * INTO v_customer FROM public.customers
      WHERE id=v_contract.customer_id AND company_id=v_contract.company_id FOR UPDATE;
  ELSE
    select * into v_customer from public.customers where id=v_contract.customer_id and company_id=v_contract.company_id for share;
  END IF;$new$);
  IF cardinality(string_to_array(d,$old$    PERFORM 1 FROM public.customers u WHERE u.company_id=v_contract.company_id AND u.id=v_contract.customer_id FOR UPDATE;$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$    PERFORM 1 FROM public.customers u WHERE u.company_id=v_contract.company_id AND u.id=v_contract.customer_id FOR UPDATE;$old$,$new$    -- Match v4 and v3 before locking the address set and the document bundle.
    -- The final evidence checks below still re-read the locked source rows.
    PERFORM gridex_contract_source_intake.bound_v1(v_contract,NULL::text);$new$);
  EXECUTE d;
  IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=owner_before
    AND proacl IS NOT DISTINCT FROM grants_before AND proconfig=ARRAY['search_path=pg_catalog']
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='9fc3d3886e9fdd591efe97e49eaff3d143def4603150e9266b77d165464c4bef') THEN
   RAISE EXCEPTION 'switch_result_changed';
  END IF;
END $lock_offer$;

DO $lock_offer$
DECLARE
 target constant regprocedure:='public.gridex_finalize_customer_contract_signature_v3(text,text,text,text,boolean,text[],text,text)'::regprocedure;
 d text; owner_before oid; grants_before aclitem[];
BEGIN
  SELECT pg_get_functiondef(oid),proowner,proacl INTO STRICT d,owner_before,grants_before
   FROM pg_proc WHERE oid=target AND prosecdef AND prorettype='jsonb'::regtype
    AND proconfig=ARRAY['search_path=pg_catalog'] AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='83d7b04fee46c3f30799bca3ba7fa5062a8587f151164e416f930a48b810aa5b';
  IF cardinality(string_to_array(d,$old$   binding:=gridex_contract_source_intake.bound_v1(ct,p_requested_method);$old$))<>2 THEN RAISE EXCEPTION 'switch_anchor_changed'; END IF;
  d:=replace(d,$old$   binding:=gridex_contract_source_intake.bound_v1(ct,p_requested_method);$old$,$new$   IF ct.start_date_source='internal_offer_switch' THEN
     -- A standalone v3 call must not take SHARE via bound_v1 before the writer.
     PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(ct.company_id));
     PERFORM 1 FROM public.customers u WHERE u.company_id=ct.company_id AND u.id=ct.customer_id FOR UPDATE;
   END IF;
   binding:=gridex_contract_source_intake.bound_v1(ct,p_requested_method);$new$);
  EXECUTE d;
  IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=target AND prosecdef AND proowner=owner_before
    AND proacl IS NOT DISTINCT FROM grants_before AND proconfig=ARRAY['search_path=pg_catalog']
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='3efa71b5052db2fe045f76746c23402c547afc2cb5f0e02756945b68c1e4edcc') THEN
   RAISE EXCEPTION 'switch_result_changed';
  END IF;
END $lock_offer$;
DO $$BEGIN
 IF (SELECT count(*) FROM pg_temp.order1063_old s JOIN pg_proc p ON p.oid=s.routine AND p.prosecdef
    AND p.proowner=s.proowner AND p.proacl IS NOT DISTINCT FROM s.proacl AND p.proconfig IS NOT DISTINCT FROM s.proconfig
    AND p.prorettype=s.prorettype AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=s.want)<>7
 THEN RAISE EXCEPTION 'order1063_prosrc_or_acl_mismatch'; END IF;
END $$;
COMMIT;
select (select count(*) from gridex_ediel_readiness.waiting_new_business),(select count(*) from public.ediel_outbox),(select count(*) from public.tenant_email_outbox);
