-- r4456: 6.3, SV.04. Bland väntande CONTRL med samma prioritet hämtas den med närmast mål först.
-- Målet är samma som i lib/ediel/sla/contrlPriorityPreview.ts: normaltiden från tidigaste mottagning, men
-- aldrig senare än fristen från avsändarens tid. Två gränser finns bara här, så att nyare poster inte
-- kan gå förbi en äldre för alltid: svaret köades efter mottagningen, så kötiden är senaste möjliga mottagning,
-- och en avsändare med fel klocka får aldrig ett mål före mottagningen.
-- Övriga meddelanden sorteras som förut mot den äldsta väntande CONTRL. Innehåll, status och spärrar är
-- oförändrade, och inget nytt läggs i kön.
DO $migration$
DECLARE
 target constant regprocedure:='gridex_ediel_outbox_claim.claim_v1(text,uuid,integer,text,interval)'::regprocedure;
 definition text:=pg_get_functiondef(target);
 candidates_old constant text:=$old$    WITH candidates AS (
      SELECT o.id FROM public.ediel_outbox o
      WHERE o.status IN ('prepared', 'queued')
        AND (o.locked_at IS NULL OR o.locked_at < stale_threshold)
        AND (p_environment IS NULL OR o.environment = p_environment)
        AND (p_company_id IS NULL OR o.company_id = p_company_id)
        AND CASE WHEN current_user IN ('postgres', 'service_role')
          THEN NOT gridex_ediel_outbox_claim.actorless_reserved_v1(o.id)
           AND NOT gridex_ediel_outbox_claim.waiting_v1(o.id)
          ELSE true
        END
      ORDER BY o.priority, o.created_at, o.id
      LIMIT greatest(1, least(coalesce(p_limit, 25), 100))
      FOR UPDATE SKIP LOCKED
$old$;
 result_old constant text:='array_agg(u.item ORDER BY (u.item).priority, (u.item).created_at, (u.item).id)';
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
  IS DISTINCT FROM '845eb5c4bf0605e6130c8f648b0914ab4ac031f5cba93384ffea3cc7076dbfeb'
  OR position(candidates_old IN definition)=0 OR position(result_old IN definition)=0
 THEN RAISE EXCEPTION 'ediel_outbox_claim_prerequisite_changed' USING ERRCODE='55000'; END IF;

 -- Avsändarens tid i UNB, svensk lokal tid. NULL när den saknas, är ogiltig eller är tvetydig vid tidsomställning.
 CREATE FUNCTION gridex_ediel_outbox_claim.unb_sent_v1(p_raw text) RETURNS timestamptz
 LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
 DECLARE
  -- Bara början läses, också ur en lagrad stor fil. Har filen flera försändelser gäller den förstas tid.
  raw text:=ltrim(translate(left(p_raw,2000),E'\r\n',''));
  component text:=':'; element text:='+'; release text:='?'; terminator text:='''';
  head text; stamp text; parts text[]; local_time timestamp; result timestamptz;
 BEGIN
  IF left(raw,3)='UNA' THEN
   component:=substr(raw,4,1); element:=substr(raw,5,1); release:=substr(raw,7,1); terminator:=substr(raw,9,1);
   raw:=ltrim(substr(raw,10));
  END IF;
  IF left(raw,4) IS DISTINCT FROM 'UNB'||element THEN RETURN NULL; END IF;
  -- Ett skyddat skiljetecken kan bara stå före tiden i ett ovanligt id. Då avgör mottagningen ensam.
  head:=split_part(raw,terminator,1);
  IF position(release IN head)>0 THEN RETURN NULL; END IF;
  parts:=string_to_array(split_part(head,element,5),component);
  IF (parts[1] ~ '^[0-9]{6}$' AND parts[2] ~ '^[0-9]{4}$') IS NOT TRUE THEN RETURN NULL; END IF;
  stamp:='20'||parts[1]||parts[2];
  local_time:=make_timestamp(substr(stamp,1,4)::integer,substr(stamp,5,2)::integer,substr(stamp,7,2)::integer,
   substr(stamp,9,2)::integer,substr(stamp,11,2)::integer,0);
  IF to_char(local_time,'YYYYMMDDHH24MI')<>stamp THEN RETURN NULL; END IF;
  result:=local_time AT TIME ZONE 'Europe/Stockholm';
  IF (result AT TIME ZONE 'Europe/Stockholm')<>local_time
   OR ((result-interval '1 hour') AT TIME ZONE 'Europe/Stockholm')=local_time
   OR ((result+interval '1 hour') AT TIME ZONE 'Europe/Stockholm')=local_time THEN RETURN NULL; END IF;
  RETURN result;
 EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RETURN NULL;
 END $$;
 REVOKE ALL ON FUNCTION gridex_ediel_outbox_claim.unb_sent_v1(text) FROM PUBLIC,anon,authenticated,service_role;

 -- Bara servern hämtar ur kön och får köra hjälpen. Ett fel i reglerna stoppar inte kön; då gäller den gamla
 -- ordningen. En tidsgräns för frågan fångas inte, så arbetet hålls litet: bara de 500 äldsta räknas.
 CREATE FUNCTION gridex_ediel_outbox_claim.contrl_target_v1(p_outbox_ids uuid[]) RETURNS TABLE(outbox_id uuid,target_at timestamptz)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 BEGIN
  RETURN QUERY
  WITH originals AS MATERIALIZED (
   SELECT o.id,least(m.message_received_at,e.received_at,o.created_at) AS received,gridex_ediel_outbox_claim.unb_sent_v1(m.raw_payload) AS sent
   -- Arbetet begränsas till de äldsta. Fönstret flyttas när de har hämtats, så ingen post hamnar utanför för gott.
   -- Saknas originalet räknas målet från kötiden.
   FROM (SELECT x.* FROM public.ediel_outbox x WHERE x.id=ANY(p_outbox_ids) AND x.message_family='CONTRL' ORDER BY x.priority,x.created_at,x.id LIMIT 500) o
   -- Varje rad slås upp på sitt id. Bolag och miljö prövas efteråt, så gammal tabellstatistik ger aldrig en genomläsning.
   LEFT JOIN LATERAL (SELECT x.* FROM public.ediel_messages x WHERE x.id=o.ediel_message_id OFFSET 0) reply
    ON reply.message_family='CONTRL' AND reply.direction='outbound' AND reply.company_id=o.company_id AND reply.environment=o.environment
   LEFT JOIN LATERAL (SELECT x.* FROM public.ediel_messages x WHERE reply.id IS NOT NULL AND x.id=coalesce(o.source_message_id,reply.related_message_id) OFFSET 0) m
    ON m.company_id=o.company_id AND m.environment=o.environment AND m.direction='inbound'
   LEFT JOIN LATERAL (SELECT x.* FROM public.inbound_email_messages x WHERE x.id=m.inbound_email_message_id OFFSET 0) e
    ON e.company_id=m.company_id AND e.environment=m.environment
  ), days AS MATERIALIZED (
   -- Regelutgåvan läses en gång per svensk dag och inte en gång per post.
   SELECT d.day,gridex_ediel_rules.param('CONTRL-FRIST-3MIN','langd',d.at)#>>'{}' AS normal,gridex_ediel_rules.param('CONTRL-FRIST-3MIN','enhet',d.at)#>>'{}' AS normal_unit,
    gridex_ediel_rules.param('ACK-FRIST-30MIN','langd',d.at)#>>'{}' AS latest,gridex_ediel_rules.param('ACK-FRIST-30MIN','enhet',d.at)#>>'{}' AS latest_unit
   FROM (SELECT (x.at AT TIME ZONE 'Europe/Stockholm')::date AS day,min(x.at) AS at
    FROM originals CROSS JOIN LATERAL (VALUES (received),(sent)) x(at) WHERE x.at IS NOT NULL GROUP BY 1) d
  )
  SELECT s.id,greatest(s.received,least(s.received+CASE WHEN r.normal_unit='minuter' THEN make_interval(mins=>r.normal::integer) END,
    s.sent+CASE WHEN a.latest_unit='minuter' THEN make_interval(mins=>a.latest::integer) END))
  FROM originals s LEFT JOIN days r ON r.day=(s.received AT TIME ZONE 'Europe/Stockholm')::date
   LEFT JOIN days a ON a.day=(s.sent AT TIME ZONE 'Europe/Stockholm')::date;
 EXCEPTION WHEN OTHERS THEN RETURN;
 END $$;
 REVOKE ALL ON FUNCTION gridex_ediel_outbox_claim.contrl_target_v1(uuid[]) FROM PUBLIC,anon,authenticated,service_role;
 GRANT EXECUTE ON FUNCTION gridex_ediel_outbox_claim.contrl_target_v1(uuid[]) TO service_role;

 definition:=replace(definition,candidates_old,$new$    WITH waiting AS MATERIALIZED (
      -- Alla väntande CONTRL, och så många övriga att platser som en annan körning håller kan hoppas över.
      (SELECT o.id, o.priority, o.created_at, false AS contrl FROM public.ediel_outbox o
      WHERE o.status IN ('prepared', 'queued') AND o.message_family IS DISTINCT FROM 'CONTRL'
        AND (o.locked_at IS NULL OR o.locked_at < stale_threshold)
        AND (p_environment IS NULL OR o.environment = p_environment)
        AND (p_company_id IS NULL OR o.company_id = p_company_id)
        AND CASE WHEN current_user IN ('postgres', 'service_role')
          THEN NOT gridex_ediel_outbox_claim.actorless_reserved_v1(o.id)
           AND NOT gridex_ediel_outbox_claim.waiting_v1(o.id)
          ELSE true
        END
      ORDER BY o.priority, o.created_at, o.id
      LIMIT greatest(1, least(coalesce(p_limit, 25), 100)) + 500)
      UNION ALL
      SELECT o.id, o.priority, o.created_at, true FROM public.ediel_outbox o
      WHERE o.status IN ('prepared', 'queued') AND o.message_family = 'CONTRL'
        AND (o.locked_at IS NULL OR o.locked_at < stale_threshold)
        AND (p_environment IS NULL OR o.environment = p_environment)
        AND (p_company_id IS NULL OR o.company_id = p_company_id)
        AND CASE WHEN current_user IN ('postgres', 'service_role')
          THEN NOT gridex_ediel_outbox_claim.actorless_reserved_v1(o.id)
           AND NOT gridex_ediel_outbox_claim.waiting_v1(o.id)
          ELSE true
        END
    ), ranked AS MATERIALIZED (
      SELECT w.*, row_number() OVER (PARTITION BY w.priority, w.contrl ORDER BY w.created_at, w.id) AS slot,
        row_number() OVER (PARTITION BY w.priority, w.contrl
          ORDER BY CASE WHEN w.contrl THEN t.target_at END NULLS LAST, w.created_at, w.id) AS turn
      FROM waiting w LEFT JOIN gridex_ediel_outbox_claim.contrl_target_v1(
        ARRAY(SELECT c.id FROM waiting c WHERE c.contrl)) t ON t.outbox_id = w.id
    ), ordered AS MATERIALIZED (
      SELECT r.id, row_number() OVER (ORDER BY s.priority, s.created_at, s.id) AS place
      FROM ranked r JOIN ranked s ON s.priority = r.priority AND s.contrl = r.contrl AND s.slot = r.turn
    ), candidates AS (
      SELECT o.id FROM public.ediel_outbox o JOIN ordered q ON q.id = o.id
      WHERE o.status IN ('prepared', 'queued') AND (o.locked_at IS NULL OR o.locked_at < stale_threshold)
      ORDER BY q.place
      LIMIT greatest(1, least(coalesce(p_limit, 25), 100))
      FOR UPDATE OF o SKIP LOCKED
$new$);
 definition:=replace(definition,result_old,'array_agg(u.item ORDER BY (SELECT q.place FROM ordered q WHERE q.id = (u.item).id))');
 EXECUTE definition;
END $migration$;
