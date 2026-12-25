-- r4456: 24.3, 25.6
-- Elva funktioner som bara tjänsten får köra prövar nu bolaget själva.
--
-- * Sju svarar lika för ett id som hör till ett annat bolag och ett id som inte finns. Bolagets egna fel är oförändrade.
-- * Fyra prövar handläggaren. Ombudets avtal och status kräver plattformens administratör, som sidan redan gör.
--   Månadskörningen och regelprövningen kräver aktivt medlemskap i bolaget eller plattformens administratör.
-- * Regelprövningens larm och tidsstyrda körningar saknar handläggare. De anger null och tar bolaget ur den egna raden.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Miljön för ett meddelande som bolaget äger, eller som ännu inte har fått något annat bolag som teknisk mottagare.
CREATE FUNCTION gridex_ediel_technical_ack.message_environment_v1(p_company_id uuid, p_message_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT m.environment FROM public.ediel_messages m WHERE m.id=p_message_id AND (m.company_id=p_company_id OR (m.company_id IS NULL
  AND NOT EXISTS(SELECT FROM gridex_ediel_technical_ack.sources s WHERE s.source_message_id=m.id AND s.company_id<>p_company_id)))
$$;
REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.message_environment_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION gridex_ediel_technical_ack.message_environment_v1(uuid,uuid) TO service_role;

DO $migration$
DECLARE item record; edit record; body text; definition text; metadata jsonb; wanted text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('public.ediel_read_business_ack_status_v1(uuid,uuid,uuid,text,text)'::regprocedure,'854ec0bfc972873c86821a4351562ac1039ee4b75c907e89f0a9f1232fa34dda'),
  ('public.gridex_read_outbound_acks_for_source_v2(uuid,text,uuid,text)'::regprocedure,'fb435c77b62ca23099bf677e3736f8d63aeb394a4efd6eba4f1035863afafbf8'),
  ('public.ediel_capture_technical_syntax_ack_basis_v2(uuid,uuid,uuid,text)'::regprocedure,'ee2013f33b3d583e29035db0f0cf07b76513e360d861ab672781744cc3d66722'),
  ('public.ediel_record_technical_syntax_facet_v2(uuid,uuid,text,text,uuid,text)'::regprocedure,'bdc1fa7ccdb4d4a105d778d04bffd8f1f99c0b2184d4aa0866dee7ffcf1cfdf2'),
  ('public.ediel_require_technical_syntax_ack_basis_v2(uuid,uuid,uuid,text)'::regprocedure,'9c0107c1f10feeae9944c61c7a450a19dead4b942bd21d01d05976b9d63c417e'),
  ('public.gridex_ediel_split_interchange_child_v1(uuid,uuid,text,text)'::regprocedure,'ec9665ceb8a8d626aa447a8d7dcf13d68341bcfadf0868f85864812631575486'),
  ('public.gridex_release_held_packaging_contrl_v1(uuid,text,jsonb,text,uuid)'::regprocedure,'20434fee1a375cc8cd51169f947b05fb3f0a775cbde820edf1cf3e2aeab97ced'),
  ('public.gridex_admin_set_ediel_transport_agent_agreement_v1(uuid,uuid,text,date,text[],text,date,text,uuid)'::regprocedure,'9381df1287c535ac62bc0f2d87d4a2d0e03607906e11ccda9ce3e4ec9fdc8985'),
  ('public.gridex_admin_set_ediel_transport_agent_status_v1(uuid,uuid,boolean,text,uuid)'::regprocedure,'1c4ab3aada61c5ffbd6e9b22d43b8297272eb7e388f27808292d449d7be33bbd'),
  ('public.gridex_begin_monthly_billing_run_v1(uuid,text,uuid,uuid,uuid)'::regprocedure,'c1a982e1ef1f1396e74129bf539319ac9b2833be2df6fd3e3a6a3138f3252f43'),
  ('public.gridex_ediel_rule_review_record_v1(uuid,uuid,jsonb)'::regprocedure,'23c5aa4db23eeadb3a84c5aee0b0ab5ffe98324f7ac841b7dd9a4690a7a18bf1')) v(target,fingerprint) LOOP
  SELECT p.prosrc,pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc'-'proargdefaults' INTO STRICT body,definition,metadata FROM pg_catalog.pg_proc p WHERE p.oid=item.target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM item.fingerprint THEN
   RAISE EXCEPTION 'company_scope_prerequisite_changed' USING ERRCODE='55000',DETAIL=item.target::text; END IF;
  wanted:=body;
  FOR edit IN SELECT * FROM (VALUES
   ('ediel_read_business_ack_status_v1',$t$ IF source.id IS NULL OR(p_environment IS NOT NULL$t$,
    $t$ IF source.id IS NULL OR(p_company_id IS NOT NULL AND source.company_id IS NOT NULL AND source.company_id<>p_company_id) OR(p_environment IS NOT NULL$t$),
   ('ediel_read_business_ack_status_v1',$t$ IF company IS NULL OR(p_company_id IS NOT NULL AND p_company_id IS DISTINCT FROM company)
$t$,$t$ -- Ett annat bolags meddelande ger samma svar som ett som inte finns. Utan angivet bolag avgör läsrätten.
 IF company IS NOT NULL AND (p_company_id<>company OR(p_company_id IS NULL AND public.gridex_actor_has_company_permission(p_actor_user_id,company,'communication.read') IS NOT TRUE))
  THEN RAISE EXCEPTION 'ediel_business_ack_status_source_required';END IF;
 IF company IS NULL
$t$),
   ('gridex_read_outbound_acks_for_source_v2',$t$IF s.id IS NULL THEN RAISE EXCEPTION 'ack_original_inbound_source_required';END IF;$t$,
    $t$-- Samma svar som när handläggaren saknar rätt i det bolag som äger meddelandet.
 IF s.id IS NULL THEN RAISE EXCEPTION 'ediel_ack_replay_actor_not_authorized' USING ERRCODE='42501';END IF;$t$),
   ('ediel_capture_technical_syntax_ack_basis_v2',$t$SELECT environment INTO env FROM public.ediel_messages WHERE id=p_message_id;$t$,
    $t$env:=gridex_ediel_technical_ack.message_environment_v1(p_company_id,p_message_id);$t$),
   ('ediel_require_technical_syntax_ack_basis_v2',$t$SELECT environment INTO env FROM public.ediel_messages WHERE id=p_message_id;$t$,
    $t$env:=gridex_ediel_technical_ack.message_environment_v1(p_company_id,p_message_id);$t$),
   ('ediel_record_technical_syntax_facet_v2',$t$SELECT environment INTO env FROM public.ediel_messages WHERE id=p_source_message_id;$t$,
    $t$env:=gridex_ediel_technical_ack.message_environment_v1(p_company_id,p_source_message_id);$t$),
   ('gridex_ediel_split_interchange_child_v1',$t$  IF parent.id IS NULL THEN$t$,
    $t$  IF parent.id IS NULL OR parent.company_id <> p_company_id THEN$t$),
   -- Handläggaren får rådet att läsa listan på nytt. Det gäller också ett brev som inte finns.
   ('gridex_release_held_packaging_contrl_v1',$t$RAISE EXCEPTION 'packaging_release_mail_unknown' USING ERRCODE = 'P0002';$t$,
    $t$RAISE EXCEPTION 'packaging_release_plan_changed' USING ERRCODE = '55000';$t$),
   ('gridex_admin_set_ediel_transport_agent_agreement_v1',$t$  PERFORM 1 FROM public.companies WHERE id=p_company_id FOR UPDATE;$t$,
    $t$  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'agent_evidence_forbidden' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.companies WHERE id=p_company_id FOR UPDATE;$t$),
   ('gridex_admin_set_ediel_transport_agent_status_v1',$t$  PERFORM 1 FROM public.companies WHERE id=p_company_id FOR UPDATE;$t$,
    $t$  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'agent_evidence_forbidden' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.companies WHERE id=p_company_id FOR UPDATE;$t$),
   ('gridex_begin_monthly_billing_run_v1',$t$  INSERT INTO public.automation_locks AS l($t$,
    $t$  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE AND NOT EXISTS(SELECT FROM public.company_memberships m
    WHERE m.company_id=p_company_id AND m.user_id=p_actor_user_id AND m.status='active' AND m.is_active) THEN
    RAISE EXCEPTION 'monthly_billing_actor_forbidden' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.automation_locks AS l($t$),
   ('gridex_ediel_rule_review_record_v1',$t$  v_new.environment := p_review ->> 'environment';$t$,
    $t$  -- Utan handläggare är det serverns egen körning. En angiven handläggare ska höra till bolaget.
  IF p_actor_user_id IS NOT NULL AND public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE AND NOT EXISTS(SELECT FROM public.company_memberships m
    WHERE m.company_id = p_company_id AND m.user_id = p_actor_user_id AND m.status = 'active' AND m.is_active) THEN
    RAISE EXCEPTION 'ediel_rule_review_forbidden' USING ERRCODE = '42501';
  END IF;
  v_new.environment := p_review ->> 'environment';$t$)) v(name,before,after)
   WHERE item.target::text LIKE '%'||v.name||'(%' LOOP
   IF cardinality(string_to_array(wanted,edit.before))<>2 THEN RAISE EXCEPTION 'company_scope_prerequisite_changed' USING ERRCODE='55000',DETAIL=item.target::text; END IF;
   wanted:=replace(wanted,edit.before,edit.after);
  END LOOP;
  EXECUTE replace(definition,body,wanted);
  IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc p WHERE p.oid=item.target AND p.prosrc=wanted AND p.prosrc<>body AND to_jsonb(p)-'prosrc'-'proargdefaults'=metadata) THEN
   RAISE EXCEPTION 'company_scope_function_changed' USING ERRCODE='55000',DETAIL=item.target::text; END IF;
 END LOOP;
END $migration$;

COMMIT;
