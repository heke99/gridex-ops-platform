-- r4456 24.3, 25.27. Kundkortet skickar bolag, kund och inloggad handläggare
-- genom tjänsten. Pröva bolagskopplingen före kundbeslut,
-- arkivering och avslut. Även kundens begäran och ett bekräftat byte går
-- genom samma arkivering eller avslut. Behåll prövningen av switching.write.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

DO $migration$
DECLARE
  item record;
  original text;
  revised text;
  attributes jsonb;
  defaults text;
  -- Som 650001 och assertUserCanOperateCompany. Tjänsten anropas även av
  -- delegerade flöden. Kundkortet prövar de egna åtgärdernas behörigheter.
  guard constant text := $guard$  IF auth.role() IS DISTINCT FROM 'service_role'
    OR NOT EXISTS (SELECT FROM public.companies c WHERE c.id=p_company_id
      AND c.status IN ('active','onboarding') AND coalesce(c.is_active,true))
    OR (public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE AND NOT EXISTS (
      SELECT FROM public.company_memberships m
      JOIN public.user_profiles u ON u.id=m.user_id AND u.user_status='active'
      JOIN auth.users a ON a.id=u.id AND a.deleted_at IS NULL
        AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp())
      WHERE m.company_id=p_company_id AND m.user_id=p_actor_user_id AND m.status='active' AND m.is_active%s
    )) THEN
    RAISE EXCEPTION 'customer_lifecycle_actor_forbidden' USING ERRCODE='42501';
  END IF;
$guard$;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('public.gridex_register_customer_lifecycle_decision_v1(uuid,uuid,uuid,text,text,uuid,timestamptz,text)'::regprocedure,
      '01e62108dba8187c30757c9b135a72e39e871c1975cdc7ce228f305c15611c44',
      ' IF p_decision_type=''withdrawal'' THEN',' RETURN v_result;',1),
    ('public.gridex_archive_customer_v1(uuid,uuid,uuid,text)'::regprocedure,
      '7731b36450893c6f92cb1620497400f85e4446ab1dd2e5cc6db27975c6da4428',
      '  select * into v_customer','  return jsonb_build_object(',2),
    ('public.gridex_close_customer_lifecycle_v1(uuid,uuid,uuid,text,date,text,text,boolean)'::regprocedure,
      'c73afbcee21f81c43a0bb19a4570510e6065f724d30acf5da86252091d2e4430',
      '  select * into v_before','  return jsonb_build_object(',1)
  ) AS funcs(target,fingerprint,anchor,finish,return_count) LOOP
    SELECT p.prosrc, to_jsonb(p)-'prosrc'-'proargdefaults', pg_get_expr(p.proargdefaults,0)
      INTO STRICT original, attributes, defaults FROM pg_catalog.pg_proc p WHERE p.oid=item.target;
    IF encode(sha256(convert_to(original,'UTF8')),'hex') IS DISTINCT FROM item.fingerprint
      OR cardinality(string_to_array(original,item.anchor))<>2
      OR cardinality(string_to_array(original,item.finish))<>item.return_count+1 THEN
      RAISE EXCEPTION 'customer_lifecycle_actor_predecessor_changed' USING ERRCODE='55000',DETAIL=item.target::text;
    END IF;
    -- Pröva först utan att låsa medlemskapet. Kunden eller en följdrad
    -- kan vara låst av samma transaktion som avslutar medlemskapet.
    revised := replace(original,item.anchor,format(guard,'')||item.anchor);
    -- En egen sats före varje lyckad retur ser indragningar under väntan,
    -- även för en redan arkiverad kund. Håll medlemsraden till transaktionens
    -- slut. Dela låset med andra kundavslut och vänta aldrig i omvänd ordning.
    revised := replace(revised,item.finish,format(guard,' FOR SHARE OF m NOWAIT')||item.finish);
    EXECUTE replace(pg_get_functiondef(item.target),original,revised);
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE p.oid=item.target AND p.prosrc=revised
      AND to_jsonb(p)-'prosrc'-'proargdefaults'=attributes
      AND pg_get_expr(p.proargdefaults,0) IS NOT DISTINCT FROM defaults) THEN
      RAISE EXCEPTION 'customer_lifecycle_actor_attributes_changed' USING ERRCODE='55000',DETAIL=item.target::text;
    END IF;
  END LOOP;
END
$migration$;
COMMIT;
