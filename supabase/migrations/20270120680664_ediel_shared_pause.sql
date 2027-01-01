-- Pausen är tillfällig. Ta inga nya rader, men stäm av äldre sändningar som vanligt.
begin;
set local lock_timeout = '5s';
set local check_function_bodies = on;
do $change$
declare
  r record;
  body text;
  ddl text;
begin
  for r in select * from (values
    ('gridex_ediel_outbox_claim.claim_v1(text,uuid,integer,text,interval)'::regprocedure, false,
      '7eff0c950b72d06a209846d21d9ad156f600b02d4b69fdf16613b5ead22f6078',
      '    items := ARRAY[]::public.ediel_outbox[];',
      $new$    items := ARRAY[]::public.ediel_outbox[];
    IF public.gridex_outbound_paused_v1() IS NOT FALSE THEN RETURN NEXT; RETURN; END IF;$new$),
    ('public.claim_ediel_outbox_item(uuid,text,uuid)'::regprocedure, true,
      'c2bc700a9853ff91325ace3634bf65f1a3c11e364b1e98c710a206f2d271a74b',
      '  SELECT * INTO candidate FROM public.ediel_outbox WHERE id=p_outbox_item_id;',
      $new$  IF public.gridex_outbound_paused_v1() IS NOT FALSE THEN RETURN; END IF;
  SELECT * INTO candidate FROM public.ediel_outbox WHERE id=p_outbox_item_id;$new$),
    -- Ta samma lås som stoppknappen ändrar före sista transportbeslutet.
    -- Bara ett entydigt nej här betyder att transporten aldrig påbörjats.
    ('gridex_ediel_transport.mutate_v1(jsonb)'::regprocedure, true,
      'a9e1ac4f4c8b2ba37c9f615e48f41e7b111989322acd84c124e27005044fefda',
      ' r:=gridex_ediel_transport.mutate_before_new_business_v1(p_input);',
      $new$ IF p_input->>'action' IN ('prepare','enter') AND NOT EXISTS (
   SELECT FROM gridex_outbound_pause.state WHERE singleton AND stopped IS FALSE FOR SHARE
 ) THEN
   RETURN jsonb_build_object('proceed', false, 'state', 'platform_outbound_paused');
 END IF;
 r:=gridex_ediel_transport.mutate_before_new_business_v1(p_input);$new$),
    ('gridex_outbound_dispatch.mutate_v1(jsonb)'::regprocedure, true,
      '2f22928266dab27a7da0666b19b1077156ff00727685bc84cec7600fc97a72c6',
      ' r:=gridex_outbound_dispatch.mutate_before_new_business_v1(p_input);',
      $new$ IF p_input->>'action' IN ('prepare','enter') AND NOT EXISTS (
   SELECT FROM gridex_outbound_pause.state WHERE singleton AND stopped IS FALSE FOR SHARE
 ) THEN
   RETURN jsonb_build_object('scoped', true, 'proceed', false, 'state', 'platform_outbound_paused');
 END IF;
 r:=gridex_outbound_dispatch.mutate_before_new_business_v1(p_input);$new$),
    -- En påbörjad transport måste kunna redovisa utfallet. En förberedd men
    -- oanvänd reservation måste kunna lämnas tillbaka. Behåll prövningen av
    -- person, bolag, meddelande, reservation, försök och faktisk transport.
    ('gridex_ediel_transport.mutate_before_service_origin_v1(jsonb)'::regprocedure, true,
      '2e995e722f073b5af92c4da4809d591fa253c7b6b935260dc9c4f43fa18ee203',
      ' if not technical_candidate and not gridex_ediel_responses.message_send_open_v1(c,env,mid)',
      $new$ if not technical_candidate and not gridex_ediel_responses.message_send_open_v1(c,env,mid)
 and not (action in ('release','observe') and public.gridex_outbound_paused_v1() is true
   and (exists (select from public.canonical_tenant_operation_decision(c,
     case env when 'production' then 'ediel.production.send' else 'ediel.test.process' end) d
     where d.reason_code='platform_outbound_paused')
   or (gridex_ediel_responses.response_original_v1(c,env,mid) is not null
     and exists (select from public.canonical_tenant_operation_decision(c,'ediel.response.send') d
       where d.reason_code='platform_outbound_paused'))))$new$),
    ('gridex_outbound_dispatch.mutate_before_observed_clock_v1(jsonb)'::regprocedure, true,
      '34bc2688afcc303cd9e8732f4128ec1b995a7f3c540f3bf4bbd733bb49643e19',
      $old$ OR NOT EXISTS(SELECT FROM public.canonical_tenant_operation_decision(c,CASE env WHEN 'production' THEN 'ediel.production.send' ELSE 'ediel.test.process' END) d WHERE d.allowed)
 THEN RAISE EXCEPTION 'outbound_dispatch_actor_unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO a FROM gridex_outbound_dispatch.attempts WHERE id=aid AND message_id=mid AND company_id=c AND environment=env AND actor_user_id=actor;$old$,
      $new$ OR NOT EXISTS(SELECT FROM public.canonical_tenant_operation_decision(c,CASE env WHEN 'production' THEN 'ediel.production.send' ELSE 'ediel.test.process' END) d WHERE d.allowed
   OR (action IN ('release','result','witness') AND d.reason_code='platform_outbound_paused'))
 THEN RAISE EXCEPTION 'outbound_dispatch_actor_unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO a FROM gridex_outbound_dispatch.attempts WHERE id=aid AND message_id=mid AND company_id=c AND environment=env AND actor_user_id=actor;$new$)
  ) t(fn,definer,expected,old_text,new_text)
  loop
    select p.prosrc, pg_get_functiondef(p.oid) into strict body,ddl from pg_proc p
      where p.oid=r.fn and p.prosecdef=r.definer;
    if encode(sha256(convert_to(body,'UTF8')),'hex')<>r.expected
      or array_length(string_to_array(ddl,r.old_text),1)<>2
    then raise exception 'unexpected_ediel_pause_predecessor %',r.fn; end if;
    execute replace(ddl,r.old_text,r.new_text);
  end loop;
end $change$;
commit;
