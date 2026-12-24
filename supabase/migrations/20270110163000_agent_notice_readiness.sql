-- NY.53, NY.58. Samma låsordning som vid ombudsbyte, även för äldre anrop.
DO $migration$
DECLARE
  target regprocedure;
  body text;
  anchor text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'public.gridex_admin_set_agent_mandate_v1(uuid,uuid,text,text,timestamptz,uuid)'::regprocedure,
    'public.gridex_admin_close_agent_mandate_v1(uuid,uuid,date,date,text,uuid)'::regprocedure,
    'public.gridex_admin_set_agent_evidence_v1(uuid,uuid,uuid,jsonb)'::regprocedure,
    'public.gridex_admin_set_agent_start_notice_v1(uuid,uuid,date,uuid,date)'::regprocedure,
    'public.gridex_admin_set_ediel_transport_agent_agreement_v2(uuid,uuid,text,date,text[],text,uuid)'::regprocedure,
    'public.gridex_admin_set_ediel_transport_agent_agreement_v1(uuid,uuid,text,date,text[],text,date,text,uuid)'::regprocedure,
    'public.gridex_admin_set_ediel_transport_agent_status_v1(uuid,uuid,boolean,text,uuid)'::regprocedure
  ] LOOP
    body := pg_get_functiondef(target);
    anchor := substring(body from 'SELECT [*] INTO (?:r|relation) FROM public[.]tenant_counterparty_relations');
    IF anchor IS NULL THEN RAISE EXCEPTION 'Unexpected relation query in %',target; END IF;
    body := replace(body,anchor,
      'PERFORM 1 FROM public.companies WHERE id=p_company_id FOR UPDATE;' || chr(10) || '  ' || anchor);
    IF target='public.gridex_admin_close_agent_mandate_v1(uuid,uuid,date,date,text,uuid)'::regprocedure THEN
      anchor := 'IF r.is_enabled THEN';
      IF strpos(body,anchor)=0 THEN RAISE EXCEPTION 'Unexpected mandate closure'; END IF;
      body := replace(body,anchor,$change$IF r.is_enabled AND r.environment='production'
    AND ((p_last_day+1)::timestamp AT TIME ZONE 'Europe/Stockholm') <= now() THEN$change$);
    END IF;
    EXECUTE body;
  END LOOP;

  -- Testuppdrag berör inte aktörstesten för drift. Pröva miljön även för äldre vägar.
  body := pg_get_functiondef('public.gridex_require_ediel_agt_for_ombud_change_v1(uuid,uuid,text,uuid)'::regprocedure);
  anchor := 'UPDATE public.ediel_agt_readiness r';
  IF strpos(body,anchor)=0 THEN RAISE EXCEPTION 'Unexpected AGT update'; END IF;
  EXECUTE replace(body,anchor,$change$IF EXISTS (
    SELECT FROM public.tenant_counterparty_relations
      WHERE company_id=p_company_id AND id=p_relation_id
        AND relation_type='ediel_transport_agent' AND environment='test'
  ) THEN RETURN; END IF;
  UPDATE public.ediel_agt_readiness r$change$);
END
$migration$;
