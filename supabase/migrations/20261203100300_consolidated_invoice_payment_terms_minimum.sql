-- Owner decision 2026-12-02: the minimum payment term is 20 days for every invoice, regardless of provider.
-- Grouped (consolidated) preparation read the frozen billing_configuration_v1 terms of each underlay but only
-- required a non-negative whole number, so a group frozen with fewer than 20 days could be prepared and issued.
-- Preparation now applies the same shared rule as single-invoice approval
-- (public.gridex_invoice_approval_payment_terms_valid_v1, 20261203100200) to exactly the frozen snapshot of this
-- tenant's underlay, and refuses with the existing stable invoice_group_issuer_terms_missing code.
-- Company settings are never read here: a later settings change cannot reach a frozen group, and an already
-- prepared grouped invoice keeps its frozen paymentTermsDueDays. Nothing is backfilled or rewritten.
DO $migration$
DECLARE
  target constant regprocedure := 'public.gridex_prepare_consolidated_invoice_v1(uuid,uuid,text,text,text,uuid,jsonb)'::regprocedure;
  owner_fn record;
  next_body text;
  preimage constant text := $preimage$      underlay.billing_configuration_snapshot_sha256 IS NULL THEN
      RAISE EXCEPTION 'invoice_group_issuer_terms_missing' USING ERRCODE='23514';$preimage$;
  replacement constant text := $replacement$      underlay.billing_configuration_snapshot_sha256 IS NULL OR
      public.gridex_invoice_approval_payment_terms_valid_v1(p_company_id,p_provider,
        jsonb_build_object('basis','company_settings','payment_days',billing_configuration #> '{payment_terms,dueDays}'),
        jsonb_build_object('billing_configuration_snapshot_sha256',underlay.billing_configuration_snapshot_sha256,
          'payment_terms',jsonb_build_object('source','company_billing_settings',
            'due_days',billing_configuration #> '{payment_terms,dueDays}')),
        billing_configuration,underlay.billing_configuration_snapshot_sha256) IS NOT TRUE THEN
      RAISE EXCEPTION 'invoice_group_issuer_terms_missing' USING ERRCODE='23514';$replacement$;
BEGIN
  IF to_regprocedure('public.gridex_invoice_approval_payment_terms_valid_v1(uuid,text,jsonb,jsonb,jsonb,text)') IS NULL THEN
    RAISE EXCEPTION 'invoice_group_payment_terms_rule_missing' USING ERRCODE='55000';
  END IF;
  SELECT oid,prosrc,pg_get_functiondef(oid) AS definition,to_jsonb(p)-'prosrc' AS metadata,proowner,prosecdef
    INTO STRICT owner_fn FROM pg_proc p WHERE oid=target;
  IF encode(sha256(convert_to(owner_fn.prosrc,'UTF8')),'hex') = 'e3dbd182e1a122b8017a7029e57fbe7b117282d2b9c223489980d5f5adc79fe9' THEN RETURN; END IF;
  IF owner_fn.proowner IS DISTINCT FROM current_user::regrole OR owner_fn.prosecdef IS DISTINCT FROM TRUE
    OR encode(sha256(convert_to(owner_fn.prosrc,'UTF8')),'hex') <> '5156b682a59317dd2c464726fe7315933425671c9ed993ae3dc31ede5450e4b7'
    OR strpos(owner_fn.prosrc,preimage)=0
  THEN RAISE EXCEPTION 'invoice_group_payment_terms_preimage_required' USING ERRCODE='55000'; END IF;

  next_body:=replace(owner_fn.prosrc,preimage,replacement);
  EXECUTE replace(owner_fn.definition,owner_fn.prosrc,next_body);
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=owner_fn.oid) IS DISTINCT FROM owner_fn.metadata
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=owner_fn.oid) <> 'e3dbd182e1a122b8017a7029e57fbe7b117282d2b9c223489980d5f5adc79fe9'
  THEN RAISE EXCEPTION 'invoice_group_payment_terms_install_failed' USING ERRCODE='55000'; END IF;
END
$migration$;
