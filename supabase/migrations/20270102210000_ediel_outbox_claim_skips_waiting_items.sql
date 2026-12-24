-- r4456 TR.12, TR.15: en post som väntar på certifikatkatalogen eller på SMTP-strypningen väljs inte ur kön.
-- Spärren på statusbytet stoppade den redan, men kön hämtar en post i taget och slutade då som om den var tom.
DO $migration$
DECLARE
 target constant regprocedure:='gridex_ediel_outbox_claim.claim_v1(text,uuid,integer,text,interval)'::regprocedure;
 definition text:=pg_get_functiondef(target);
 previous constant text:=$old$THEN NOT gridex_ediel_outbox_claim.actorless_reserved_v1(o.id)
$old$;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
  IS DISTINCT FROM 'ab1a6b1d11bb377bc91c4fa63bc8fb6c49a7bda39fac7812d734185e0818d357' OR position(previous IN definition)=0
 THEN RAISE EXCEPTION 'ediel_outbox_claim_prerequisite_changed' USING ERRCODE='55000'; END IF;

 -- Som actorless_reserved_v1: claim_v1 körs med anroparens rättigheter, så hjälpen måste gå att köra av alla,
 -- men svarar bara servern.
 CREATE FUNCTION gridex_ediel_outbox_claim.waiting_v1(p_outbox_item_id uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN current_setting('role',true)='service_role'
   OR (current_setting('role',true)='none' AND session_user IN ('postgres','service_role'))
   THEN EXISTS(SELECT FROM public.ediel_smtp_throttle_waits w WHERE w.outbox_id=p_outbox_item_id AND clock_timestamp()<w.not_before)
   ELSE false END
 $$;
 REVOKE ALL ON FUNCTION gridex_ediel_outbox_claim.waiting_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
 GRANT EXECUTE ON FUNCTION gridex_ediel_outbox_claim.waiting_v1(uuid) TO PUBLIC;

 EXECUTE replace(definition,previous,$new$THEN NOT gridex_ediel_outbox_claim.actorless_reserved_v1(o.id)
           AND NOT gridex_ediel_outbox_claim.waiting_v1(o.id)
$new$);
END $migration$;
