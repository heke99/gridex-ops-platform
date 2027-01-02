-- Certifikatkontrollen saknade openssl i drift och sparade felet som om nätägarens certifikat var underkänt.
-- De kontrollerna görs om i nästa omgångar i stället för efter ett dygn. Inget godkänns och inget skickas.
-- Kör filen efter att koden är utlagd. Den gamla koden sparar annars samma skäl en gång i timmen.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
 IF pg_get_functiondef('public.ediel_recipient_check_next_v1(uuid)'::regprocedure) NOT LIKE '%l.last_outcome IN (''unclear'',''interrupted'') AND l.tries<3))))%'
 THEN RAISE EXCEPTION 'recipient_check_next_source_changed'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.ediel_recipient_check_next_v1(p_person uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    SET lock_timeout TO '2s'
    SET statement_timeout TO '60s'
    AS $$
DECLARE who uuid; via uuid; one record; hit record; found_one boolean:=false; opened uuid; now_at timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('gridex/ediel-recipient-check',0));
 -- Servern avbryter ett anrop efter fem minuter och en databasfråga efter ytterligare en. Tio minuter ger marginal.
 UPDATE gridex_certificate_trust.recipient_checks SET finished_at=clock_timestamp(),outcome='interrupted'
  WHERE finished_at IS NULL AND started_at<clock_timestamp()-interval '10 minutes';
 IF EXISTS(SELECT FROM gridex_certificate_trust.recipient_checks WHERE finished_at IS NULL) THEN RETURN '{"status":"busy"}'; END IF;
 IF NOT EXISTS(SELECT FROM gridex_certificate_trust.current_issuers_v1()) THEN RETURN '{"status":"no_issuer"}'; END IF;
 who:=coalesce(p_person,gridex_certificate_trust.automatic_reviewer_v1());
 IF who IS NULL THEN RETURN '{"status":"no_reviewer"}'; END IF;
 PERFORM gridex_certificate_trust.lock_ca_root_v1(who);
 now_at:=clock_timestamp();
 FOR one IN SELECT l.* FROM gridex_certificate_trust.recipient_check_list_v1() l
  WHERE l.usable AND (l.last_at IS NULL OR (l.last_at<now_at-interval '1 hour' AND l.seen_at<now_at-interval '1 hour'
   AND (l.last_plan<>l.plan_id OR l.seen_at<now_at-interval '24 hours'
    OR (p_person IS NOT NULL AND l.last_outcome<>'checked')
    OR (l.last_outcome IN ('unclear','interrupted') AND l.tries<3)
    -- Sparat innan kontrollprogrammet följde med till servern. Ny kod sparar aldrig det här skälet.
    -- check_unavailable: programmet slutade svara under kontrollen. Det provas varje timme tills det går.
    OR l.last_reason IN ('certificate_check_failed','check_unavailable'))))
  ORDER BY (l.last_plan IS NOT DISTINCT FROM l.plan_id),l.last_at NULLS FIRST,l.place
 LOOP
  IF NOT gridex_certificate_trust.recipient_check_done_v1(one.receiver,one.route_id,one.actor_id,one.wire) THEN hit:=one; found_one:=true; EXIT; END IF;
  UPDATE gridex_certificate_trust.recipient_checks SET confirmed_at=now_at WHERE id=one.last_id;
 END LOOP;
 IF NOT found_one THEN RETURN '{"status":"idle"}'; END IF;
 -- Helst ett bolag utan egna uppgifter om nätägaren, så att ett bolags egna stopp inte håller kvar det gemensamma svaret.
 SELECT c.id INTO via FROM public.companies c
 WHERE c.status='active' AND c.is_active AND NOT c.is_paused AND c.lifecycle_status NOT IN ('suspended','closing','closed')
  AND c.archived_at IS NULL AND c.closed_at IS NULL AND c.suspended_at IS NULL
 ORDER BY EXISTS(SELECT FROM public.ediel_certificates x WHERE x.company_id=c.id AND x.owner_ediel_id=hit.receiver)
   OR EXISTS(SELECT FROM public.grid_owners g WHERE g.company_id=c.id AND (g.ediel_id=hit.receiver OR g.platform_market_actor_id=hit.actor_id))
   OR EXISTS(SELECT FROM public.actor_registry_conflicts q WHERE q.company_id=c.id AND q.actor_id=hit.actor_id AND q.status IN ('open','acknowledged')),
  c.created_at,c.id LIMIT 1;
 IF via IS NULL THEN RETURN '{"status":"no_company"}'; END IF;
 INSERT INTO gridex_certificate_trust.recipient_checks(plan_id,receiver_ediel_id,checked_via_company_id,actor_user_id,started_by)
  VALUES(hit.plan_id,hit.receiver,via,who,CASE WHEN p_person IS NULL THEN 'schedule' ELSE 'person' END) RETURNING id INTO opened;
 RETURN jsonb_build_object('status','claimed','checkId',opened,'receiver',hit.receiver,'companyId',via,'actorUserId',who);
EXCEPTION WHEN lock_not_available THEN RETURN '{"status":"busy"}';
END $$;

COMMIT;
