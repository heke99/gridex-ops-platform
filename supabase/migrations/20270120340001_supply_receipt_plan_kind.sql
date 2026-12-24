-- r4456: PM.12, NY.62
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Läs bara plantypen från det enskilda, redan fastställda objektets kvitto.
-- Ändra varken kvittot eller det sparade svaret vid första läsning eller omspelning.
DO $change$
DECLARE
  target regprocedure := 'public.ediel_apply_supply_source_v1(uuid,uuid,uuid)'::regprocedure;
  src text; definition text; properties jsonb; updated text;
  previous constant text := 'RETURN gridex_supply_rescission.apply_supply_before_rescission_v1(p_company_id,p_source_message_id,p_actor_user_id);';
BEGIN
  SELECT p.prosrc, pg_get_functiondef(p.oid), to_jsonb(p)-'prosrc' INTO STRICT src,definition,properties
    FROM pg_proc p WHERE p.oid=target;
  IF encode(sha256(convert_to(src,'UTF8')),'hex') <> 'c726675206f198c1fe2c6959ba2c5d2529c37c936963087dafffe936ab9f9230'
     OR strpos(src,previous)=0 THEN RAISE EXCEPTION 'supply_plan_predecessor_changed'; END IF;
  updated := replace(src,previous,$projection$
 r:=gridex_supply_rescission.apply_supply_before_rescission_v1(p_company_id,p_source_message_id,p_actor_user_id);
 IF m.message_code='Z04' AND r->>'applied'='true' AND jsonb_array_length(r->'partition')=1
    AND r#>>'{partition,0,disposition}'='applied' AND EXISTS (
      SELECT FROM gridex_received_sources.supply_object_effect_receipts e
       WHERE e.company_id=m.company_id AND e.environment=m.environment AND e.source_message_id=m.id
         AND e.id=(r#>>'{partition,0,effectReceiptId}')::uuid
         AND e.effect_hash=r#>>'{partition,0,effectFactsHash}' AND e.object_scope=r#>'{partition,0,object}'
         AND e.effect_text::jsonb#>>'{plan,kind}'='cancel_receipt'
    ) THEN r:=r||jsonb_build_object('planKind','cancel_receipt'); END IF;
 RETURN r;$projection$);
  EXECUTE replace(definition,src,updated);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=properties)
    THEN RAISE EXCEPTION 'supply_plan_catalog_changed'; END IF;
END $change$;
COMMIT;
