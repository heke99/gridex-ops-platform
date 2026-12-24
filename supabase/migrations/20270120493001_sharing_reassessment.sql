-- r4456: SV.10, NY.45. A second hold is a new decision, including
-- when a release could not override a confirmed duplicate.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION public.gridex_sharing_reopen_hold_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.hold_reason='retroactive_sak_s07' AND NEW.retro_decision='approved' THEN
   INSERT INTO public.ediel_energy_sharing_s_events
     (company_id,environment,request_id,profile,outcome,reason,source_reference,actor_user_id,decided_at,fields)
   VALUES (NEW.company_id,NEW.environment,NEW.id,'Z13S','recorded','retroactive_reopened',
     NULL,NEW.retro_decided_by,NEW.retro_decided_at,jsonb_build_object('decision',NEW.retro_decision,'reference',NEW.retro_decision_ref));
   NEW.retro_decision:=NULL; NEW.retro_decision_ref:=NULL; NEW.retro_decided_by:=NULL; NEW.retro_decided_at:=NULL;
 ELSIF NEW.hold_reason='repeat_answer_pending' AND NEW.repeat_decision='release' THEN
   INSERT INTO public.ediel_energy_sharing_s_events
     (company_id,environment,request_id,profile,outcome,reason,source_reference,actor_user_id,decided_at,fields)
   VALUES (NEW.company_id,NEW.environment,NEW.id,'Z13S','recorded','repeat_reopened',
     NULL,NEW.repeat_decided_by,NEW.repeat_decided_at,jsonb_build_object('decision',NEW.repeat_decision,'reference',NEW.repeat_decision_ref));
   NEW.repeat_decision:=NULL; NEW.repeat_decision_ref:=NULL; NEW.repeat_decided_by:=NULL; NEW.repeat_decided_at:=NULL;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_sharing_reopen_hold_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER sharing_reopen_hold BEFORE UPDATE OF hold_reason ON public.ediel_energy_sharing_s_requests
 FOR EACH ROW WHEN (NEW.status='held') EXECUTE FUNCTION public.gridex_sharing_reopen_hold_v1();

-- Repair only previously stuck rows. No release, activation or outbox write.
UPDATE public.ediel_energy_sharing_s_requests SET hold_reason=hold_reason
 WHERE status='held' AND ((hold_reason='retroactive_sak_s07' AND retro_decision='approved')
   OR (hold_reason='repeat_answer_pending' AND repeat_decision='release'));

-- A resolved review from the previous round stays immutable. It cannot
-- authorize this round or force the new decision to reuse the old proof.
DO $patch$
DECLARE
 target regprocedure:='public.gridex_ediel_smode_decide_retroactive_v1(uuid,uuid,text,uuid,text,text)';
 src text; props jsonb;
 anchor text:='v_review.resolution_reference IS DISTINCT FROM p_decision_ref THEN';
BEGIN
 SELECT prosrc,to_jsonb(p)-'prosrc' INTO STRICT src,props FROM pg_proc p WHERE oid=target;
 IF encode(sha256(convert_to(src,'UTF8')),'hex')<>'64c3aec35f7a7d6b03a66f5e977ab6472e7890e9f146fd2ef8da936d3dfebdc7'
    OR position(anchor IN src)=0 THEN RAISE EXCEPTION 'sharing_reassessment_predecessor'; END IF;
 EXECUTE replace(pg_get_functiondef(target),anchor,$new$v_review.resolution_reference IS DISTINCT FROM p_decision_ref
    AND NOT EXISTS (SELECT FROM public.ediel_energy_sharing_s_events e
      WHERE (e.company_id,e.environment,e.request_id)=(p_company_id,p_environment,v_row.id)
      AND e.reason='retroactive_reopened' AND e.fields->>'reference'=v_review.resolution_reference) THEN$new$);
 IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=target) IS DISTINCT FROM props THEN
   RAISE EXCEPTION 'sharing_reassessment_properties'; END IF;
END $patch$;
-- An exact replay still refers to its old decision even after reopening.
DO $round$
DECLARE
 target regprocedure;
 before_text text;
 properties jsonb;
 anchor text;
 entry record;
BEGIN
 FOR entry IN SELECT * FROM (VALUES
   ('retro','retroactive','retroactive_reopened','836216a98f6ec8b5413241ad105af8daaa8217457b9dff78705d4d158414f56d'),
   ('repeat','repeat_hold','repeat_reopened','772906a3acb426cd23a5e10d46a6b5a518477bfbda16759f6af4ed95c53e3b81')
 ) x(prefix,suffix,archive,expected)
 LOOP
   target:=('public.gridex_ediel_smode_decide_'||entry.suffix||'_v1(uuid,uuid,text,uuid,text,text)')::regprocedure;
   SELECT prosrc,to_jsonb(p)-'prosrc' INTO STRICT before_text,properties FROM pg_proc p WHERE oid=target;
   anchor:='IF v_row.'||entry.prefix||'_decision IS NOT NULL THEN';
   IF encode(sha256(convert_to(before_text,'UTF8')),'hex')<>entry.expected OR position(anchor IN before_text)=0
     THEN RAISE EXCEPTION 'sharing_replay_predecessor'; END IF;
   EXECUTE replace(pg_get_functiondef(target),anchor,format($fragment$IF v_row.status='held' AND EXISTS (
      SELECT FROM public.ediel_energy_sharing_s_events e
      WHERE (e.company_id,e.environment,e.request_id)=(p_company_id,p_environment,v_row.id)
        AND e.reason=%L AND e.fields->>'reference'=p_decision_ref AND e.fields->>'decision'=p_decision
    ) THEN RETURN jsonb_build_object('result','existing','request',to_jsonb(v_row)); END IF;
    $fragment$,entry.archive)||anchor);
   IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=target) IS DISTINCT FROM properties THEN
     RAISE EXCEPTION 'sharing_replay_properties'; END IF;
 END LOOP;
END $round$;

-- Both entry paths now serialize on the same tenant, environment, grid and
-- customer. Read again after the wait, before a V request becomes visible.
CREATE FUNCTION public.gridex_sharing_v_scope_lock_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 dso text;
 wanted text[];
 customer uuid;
 env text;
 day_at_request date:=(public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
 SELECT a.customer_id,a.environment INTO customer,env FROM public.ediel_service_assignments a
 JOIN public.energy_sharing_service_links l ON (l.company_id,l.assignment_id)=(a.company_id,a.id)
 WHERE (a.company_id,a.id,a.mode)=(NEW.company_id,NEW.assignment_id,'V');
 IF NOT FOUND THEN RETURN NEW; END IF;
 wanted:=ARRAY(SELECT public.gridex_normalize_metering_point_id(x) FROM jsonb_array_elements_text(NEW.scope->'objects') x);
 FOR dso IN SELECT DISTINCT i.identifier_value FROM public.ediel_service_assignments a
    JOIN public.platform_actor_identifiers i ON i.actor_id=a.dso_actor_id
    WHERE a.company_id=NEW.company_id AND a.id=NEW.assignment_id
      AND lower(i.identifier_type) IN ('edielid','ediel_id') AND i.is_verified
      AND (i.valid_from IS NULL OR i.valid_from<=day_at_request) AND (i.valid_to IS NULL OR i.valid_to>=day_at_request)
    ORDER BY 1
 LOOP
   PERFORM public.gridex_ediel_smode_repeat_lock_v1(NEW.company_id,env,dso,customer);
   IF cardinality(wanted)>0 AND NOT EXISTS (
     SELECT unnest(wanted) EXCEPT SELECT unnest(b.points) FROM public.gridex_ediel_sharing_prior_v1(
       NEW.company_id,env,dso,customer,NULL,NEW.assignment_id) b WHERE b.kind IN ('approved','pending')
   ) THEN RAISE EXCEPTION 'energy_sharing_request_held:z13_same_sites_open_or_approved' USING ERRCODE='55000'; END IF;
 END LOOP;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_sharing_v_scope_lock_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER sharing_v_scope_lock BEFORE INSERT ON gridex_service_permission.request_timing_receipts
 FOR EACH ROW EXECUTE FUNCTION public.gridex_sharing_v_scope_lock_v1();
COMMIT;
