-- Require exact inbound source scope for new invoice correction cases.
DO $migration$
BEGIN

<<file_correction_source>>
DECLARE
  target constant regprocedure := 'public.gridex_register_invoice_correction_v1(uuid,uuid,uuid,uuid,uuid,uuid,text)'::regprocedure;
  owner_fn record;
  next_body text;
  old_0 constant text := $old_0$  case_id uuid;$old_0$;
  new_0 constant text := $new_0$  case_id uuid;
  v_source_message_id uuid;
  v_source_type text;$new_0$;
  old_1 constant text := $old_1$    PERFORM 1 FROM public.billing_underlays u
    JOIN public.billing_underlay_items li$old_1$;
  new_1 constant text := $new_1$    SELECT m.source_message_id,m.source_type INTO v_source_message_id,v_source_type
    FROM public.billing_underlays u
    JOIN public.billing_underlay_items li$new_1$;
  old_2 constant text := $old_2$    IF NOT FOUND THEN RAISE EXCEPTION 'invoice_correction_source_unqualified' USING ERRCODE='23514'; END IF;

    INSERT INTO public.billing_adjustment_cases$old_2$;
  new_2 constant text := $new_2$    IF NOT FOUND OR (v_source_type='ediel_utilts' AND v_source_message_id IS NULL) THEN
      RAISE EXCEPTION 'invoice_correction_source_unqualified' USING ERRCODE='23514';
    END IF;
    IF v_source_message_id IS NOT NULL THEN
      -- The normalized measurement is already locked. Keep its message's
      -- company, environment and direction stable through registration.
      PERFORM 1 FROM public.ediel_messages m
        WHERE m.id=v_source_message_id AND m.company_id=p_company_id
          AND m.environment=original.environment AND m.direction='inbound'
        FOR SHARE OF m;
      IF NOT FOUND THEN RAISE EXCEPTION 'invoice_correction_source_unqualified' USING ERRCODE='23514'; END IF;
    END IF;

    INSERT INTO public.billing_adjustment_cases$new_2$;
BEGIN
  SELECT oid,prosrc,pg_get_functiondef(oid) AS definition,to_jsonb(p)-'prosrc' AS metadata,proowner,prosecdef
    INTO STRICT owner_fn FROM pg_proc p WHERE oid=target;
  IF owner_fn.proowner IS DISTINCT FROM current_user::regrole OR owner_fn.prosecdef IS DISTINCT FROM TRUE
    OR encode(sha256(convert_to(owner_fn.prosrc,'UTF8')),'hex') <> '7907c927bca0aa06113dbac5f63d0f0facc4577fbcd15fd2c4fa3cbe623d3850'
  THEN RAISE EXCEPTION 'invoice_correction_source_preimage_required'; END IF;

  next_body:=owner_fn.prosrc;
  next_body:=replace(next_body,old_0,new_0);
  next_body:=replace(next_body,old_1,new_1);
  next_body:=replace(next_body,old_2,new_2);
  EXECUTE replace(owner_fn.definition,owner_fn.prosrc,next_body);
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=owner_fn.oid) IS DISTINCT FROM owner_fn.metadata
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=owner_fn.oid) <> 'cfe53f5928e6ea9be235a01466913e8cfe08cc36c17382f7e5ba158b43936a30'
  THEN RAISE EXCEPTION 'invoice_correction_source_install_failed'; END IF;
END file_correction_source;

<<group_correction_source>>
DECLARE
  target constant regprocedure := 'public.gridex_register_grouped_invoice_correction_v1(uuid,uuid,uuid,uuid,uuid,uuid,text)'::regprocedure;
  owner_fn record;
  next_body text;
  old_0 constant text := $old_0$  case_id uuid;$old_0$;
  new_0 constant text := $new_0$  case_id uuid;
  v_source_message_id uuid;
  v_source_type text;$new_0$;
  old_1 constant text := $old_1$    PERFORM 1
    FROM public.billing_underlays u$old_1$;
  new_1 constant text := $new_1$    SELECT m.source_message_id,m.source_type INTO v_source_message_id,v_source_type
    FROM public.billing_underlays u$new_1$;
  old_2 constant text := $old_2$      AND coalesce(m.customer_site_id,m.site_id)=coalesce(u.customer_site_id,u.site_id)$old_2$;
  new_2 constant text := $new_2$      AND coalesce(m.customer_site_id,m.site_id)=coalesce(u.customer_site_id,u.site_id)
      AND m.direction IN ('consumption','net_consumption')$new_2$;
  old_3 constant text := $old_3$    IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_correction_source_unqualified' USING ERRCODE='23514'; END IF;

    INSERT INTO public.billing_adjustment_cases$old_3$;
  new_3 constant text := $new_3$    IF NOT FOUND OR (v_source_type='ediel_utilts' AND v_source_message_id IS NULL) THEN
      RAISE EXCEPTION 'invoice_group_correction_source_unqualified' USING ERRCODE='23514';
    END IF;
    IF v_source_message_id IS NOT NULL THEN
      -- The normalized measurement is already locked. Keep its message's
      -- company, environment and direction stable through registration.
      PERFORM 1 FROM public.ediel_messages m
        WHERE m.id=v_source_message_id AND m.company_id=p_company_id
          AND m.environment=target.environment AND m.direction='inbound'
        FOR SHARE OF m;
      IF NOT FOUND THEN RAISE EXCEPTION 'invoice_group_correction_source_unqualified' USING ERRCODE='23514'; END IF;
    END IF;

    INSERT INTO public.billing_adjustment_cases$new_3$;
BEGIN
  SELECT oid,prosrc,pg_get_functiondef(oid) AS definition,to_jsonb(p)-'prosrc' AS metadata,proowner,prosecdef
    INTO STRICT owner_fn FROM pg_proc p WHERE oid=target;
  IF owner_fn.proowner IS DISTINCT FROM current_user::regrole OR owner_fn.prosecdef IS DISTINCT FROM TRUE
    OR encode(sha256(convert_to(owner_fn.prosrc,'UTF8')),'hex') <> '407d4e5971af7fe776cdb6d475dcdd2f52063783227384e61a62c565e44cf104'
  THEN RAISE EXCEPTION 'invoice_correction_source_preimage_required'; END IF;

  next_body:=owner_fn.prosrc;
  next_body:=replace(next_body,old_0,new_0);
  next_body:=replace(next_body,old_1,new_1);
  next_body:=replace(next_body,old_2,new_2);
  next_body:=replace(next_body,old_3,new_3);
  EXECUTE replace(owner_fn.definition,owner_fn.prosrc,next_body);
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=owner_fn.oid) IS DISTINCT FROM owner_fn.metadata
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=owner_fn.oid) <> '3b823801c8da05b58fcbdbfc0680d7bda2340d46dfccda2317a0c1469e2908c1'
  THEN RAISE EXCEPTION 'invoice_correction_source_install_failed'; END IF;
END group_correction_source;
END
$migration$;
