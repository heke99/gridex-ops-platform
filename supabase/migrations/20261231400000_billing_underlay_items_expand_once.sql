-- r4456: fakturaunderlagets rader packas upp en gång per rad.
-- "select (jsonb_populate_record(...)).*" skrivs av Postgres om till ett anrop per kolumn. Tabellen har 39
-- kolumner och en rad bär cirka 24 kB underlag, så 744 timvärden gav cirka 29 000 uppackningar i en enda sats
-- och hela månadsskrivningen låg nära tidsgränsen på 8 s. Samma uttryck som en LATERAL-källa räknas en gång per rad.
-- Bara det uttrycket ändras: samma indata, samma kolumner, samma triggers och kontroller, samma ägare och behörigheter.
-- Funktionen ersätts bara från exakt känd förbild. Sparade rader ändras inte.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

DO $migration$
DECLARE f record; output text;
 per_column constant text := $old$  select (jsonb_populate_record(null::public.billing_underlay_items,
    item || jsonb_build_object('id',gen_random_uuid(),'company_id',p_company_id,'billing_underlay_id',v_id,'created_at',now(),'updated_at',now()))).*
  from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) item;$old$;
 per_row constant text := $new$  select expanded.*
  from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) item
  cross join lateral jsonb_populate_record(null::public.billing_underlay_items,
    item || jsonb_build_object('id',gen_random_uuid(),'company_id',p_company_id,'billing_underlay_id',v_id,'created_at',now(),'updated_at',now())) expanded;$new$;
BEGIN
 SELECT p.oid,p.prosrc,pg_get_functiondef(p.oid) AS definition,to_jsonb(p)-'prosrc' AS metadata
 INTO STRICT f FROM pg_proc p
 WHERE p.oid=to_regprocedure('gridex_billing_source.gridex_store_billing_underlay_before_source_v2(uuid,jsonb,jsonb,uuid)');
 IF encode(sha256(convert_to(f.prosrc,'UTF8')),'hex') IS DISTINCT FROM 'c8f29699b29fdaf803dcc035f93744e48571bcfc816b1d8e6b69ce42cd5e763d'
  OR (length(f.prosrc)-length(replace(f.prosrc,per_column,'')))/length(per_column)<>1
 THEN RAISE EXCEPTION 'billing_underlay_items_predecessor_changed' USING ERRCODE='55000'; END IF;
 output:=replace(f.prosrc,per_column,per_row);
 EXECUTE replace(f.definition,f.prosrc,output);
 IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=f.oid) IS DISTINCT FROM f.metadata
  OR (SELECT p.prosrc FROM pg_proc p WHERE p.oid=f.oid) IS DISTINCT FROM output
 THEN RAISE EXCEPTION 'billing_underlay_items_metadata_changed' USING ERRCODE='55000'; END IF;
END
$migration$;

COMMIT;
