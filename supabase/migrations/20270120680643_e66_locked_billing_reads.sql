-- SIM-65. Använd redan låsta rader i samma prövning, även för decimalreglerna.
-- Fältjämförelsen för inlästa mätvärden behöver inte serialisera rådata och övriga kolumner.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

DO $apply$
DECLARE target regprocedure; src text; updated text; change record;
BEGIN
 target:='gridex_billing_source.bases_v1(uuid,uuid[],boolean,boolean)'::regprocedure;
 SELECT prosrc INTO src FROM pg_proc WHERE oid=target;
 IF md5(src) IS DISTINCT FROM 'b9ebfe7588466f2717f5ce4579449e2a' THEN RAISE EXCEPTION 'unexpected definition of %',target; END IF;
 updated:=src;
 FOR change IN SELECT * FROM (VALUES
  ($old$DECLARE n public.normalized_metering_values%rowtype;$old$,
   $new$DECLARE last_source public.ediel_messages%rowtype; last_basis jsonb; last_hash text;
 n public.normalized_metering_values%rowtype;$new$),
  ($old$    ELSIF NOT EXISTS(SELECT FROM public.normalized_metering_values nv WHERE nv.company_id=p_company AND nv.id=p_value) THEN RAISE EXCEPTION 'billing_source_value_missing' USING ERRCODE='P0002';
    END IF;$old$,
   $new$    END IF;
    -- SELECT följt av kontrollen av n.id ger samma fel också vid ett saknat värde.$new$),
  ($old$    BEGIN rule_basis:=gridex_ediel_source_rules.require_v1(p_company,s.id);$old$,
   $new$    -- Samma låsta källrad och oföränderligt kvitto (immutable_receipts).
    -- Återanvänd bara ett lyckat svar, för samma indata till require_v1 i denna grupp.
    -- Stora filer använder redan ett eget läsminne för källans hash.
    BEGIN
     IF locked AND s.id=last_source.id AND s.company_id=last_source.company_id
        AND s.environment IS NOT DISTINCT FROM last_source.environment
        AND s.direction IS NOT DISTINCT FROM last_source.direction
        AND s.raw_payload=last_source.raw_payload THEN
      rule_basis:=last_basis;
      payload_hash:=last_hash;
     ELSE
      rule_basis:=gridex_ediel_source_rules.require_v1(p_company,s.id);
      payload_hash:=gridex_utilts_binding.source_hash_v1(s.id,s.raw_payload);
      IF locked AND octet_length(s.raw_payload)<32768 THEN
       last_source:=s;last_basis:=rule_basis;last_hash:=payload_hash;
      END IF;
     END IF;$new$),
  ($old$    payload_hash:=gridex_utilts_binding.source_hash_v1(s.id,s.raw_payload);
    -- I en stor fil$old$,
   $new$    -- I en stor fil$new$),
  ($old$    SELECT * INTO n FROM public.normalized_metering_values WHERE id=p_value AND company_id=p_company;
    SELECT * INTO s FROM public.ediel_messages WHERE id=n.source_message_id AND company_id=p_company;
    payload_hash:=gridex_utilts_binding.source_hash_v1(s.id,s.raw_payload);$old$,
   $new$    -- En godkänd Ediel-rad har redan hämtat och låst n och s och beräknat payload_hash.$new$)
 ) AS patches(previous,replacement)
 LOOP
  IF position(change.previous IN updated)=0 THEN RAISE EXCEPTION 'missing source in %',target; END IF;
  updated:=replace(updated,change.previous,change.replacement);
 END LOOP;
 EXECUTE replace(pg_get_functiondef(target),src,updated);

 target:='gridex_utilts_binding.check_metering_result_v1(public.metering_values,jsonb,text)'::regprocedure;
 SELECT prosrc INTO src FROM pg_proc WHERE oid=target;
 IF md5(src) IS DISTINCT FROM '81a5f049353dc3ecc7feab1cc25cb479' THEN RAISE EXCEPTION 'unexpected definition of %',target; END IF;
 updated:=src;
 FOR change IN SELECT * FROM (VALUES
  ($old$DECLARE m jsonb:=to_jsonb(p_result); n public.normalized_metering_values%rowtype; field text; normalized jsonb; count_rows integer:=0;$old$,
   $new$DECLARE n public.normalized_metering_values%rowtype; count_rows integer:=0;$new$),
  ($old$count_rows:=count_rows+1; normalized:=to_jsonb(n);$old$,
   $new$count_rows:=count_rows+1;$new$),
  ($old$ FOREACH field IN ARRAY string_to_array('company_id customer_id site_id customer_site_id metering_point_id grid_owner_id source_request_id reading_type resolution quality_code register_code product_code direction unit source_system price_area canonical_dedupe_key',' ') LOOP
  IF m->>field IS DISTINCT FROM p_payload->>field THEN RAISE EXCEPTION 'utilts_consumption_existing_metering_conflict' USING ERRCODE='P0U01'; END IF;
 END LOOP;$old$,
   $new$ IF p_result.company_id::text IS DISTINCT FROM p_payload->>'company_id'
  OR p_result.customer_id::text IS DISTINCT FROM p_payload->>'customer_id'
  OR p_result.site_id::text IS DISTINCT FROM p_payload->>'site_id'
  OR p_result.customer_site_id::text IS DISTINCT FROM p_payload->>'customer_site_id'
  OR p_result.metering_point_id::text IS DISTINCT FROM p_payload->>'metering_point_id'
  OR p_result.grid_owner_id::text IS DISTINCT FROM p_payload->>'grid_owner_id'
  OR p_result.source_request_id::text IS DISTINCT FROM p_payload->>'source_request_id'
  OR p_result.reading_type::text IS DISTINCT FROM p_payload->>'reading_type'
  OR p_result.resolution::text IS DISTINCT FROM p_payload->>'resolution'
  OR p_result.quality_code::text IS DISTINCT FROM p_payload->>'quality_code'
  OR p_result.register_code::text IS DISTINCT FROM p_payload->>'register_code'
  OR p_result.product_code::text IS DISTINCT FROM p_payload->>'product_code'
  OR p_result.direction::text IS DISTINCT FROM p_payload->>'direction'
  OR p_result.unit::text IS DISTINCT FROM p_payload->>'unit'
  OR p_result.source_system::text IS DISTINCT FROM p_payload->>'source_system'
  OR p_result.price_area::text IS DISTINCT FROM p_payload->>'price_area'
  OR p_result.canonical_dedupe_key::text IS DISTINCT FROM p_payload->>'canonical_dedupe_key'
 THEN RAISE EXCEPTION 'utilts_consumption_existing_metering_conflict' USING ERRCODE='P0U01'; END IF;$new$),
  ($old$  FOREACH field IN ARRAY string_to_array('company_id customer_id site_id customer_site_id metering_point_id facility_id price_area grid_area resolution register_code product_code direction unit canonical_dedupe_key',' ') LOOP
   IF normalized->>field IS DISTINCT FROM p_payload->>field THEN RAISE EXCEPTION 'utilts_consumption_existing_normalized_conflict' USING ERRCODE='P0U01'; END IF;
  END LOOP;$old$,
   $new$  IF n.company_id::text IS DISTINCT FROM p_payload->>'company_id'
   OR n.customer_id::text IS DISTINCT FROM p_payload->>'customer_id'
   OR n.site_id::text IS DISTINCT FROM p_payload->>'site_id'
   OR n.customer_site_id::text IS DISTINCT FROM p_payload->>'customer_site_id'
   OR n.metering_point_id::text IS DISTINCT FROM p_payload->>'metering_point_id'
   OR n.facility_id::text IS DISTINCT FROM p_payload->>'facility_id'
   OR n.price_area::text IS DISTINCT FROM p_payload->>'price_area'
   OR n.grid_area::text IS DISTINCT FROM p_payload->>'grid_area'
   OR n.resolution::text IS DISTINCT FROM p_payload->>'resolution'
   OR n.register_code::text IS DISTINCT FROM p_payload->>'register_code'
   OR n.product_code::text IS DISTINCT FROM p_payload->>'product_code'
   OR n.direction::text IS DISTINCT FROM p_payload->>'direction'
   OR n.unit::text IS DISTINCT FROM p_payload->>'unit'
   OR n.canonical_dedupe_key::text IS DISTINCT FROM p_payload->>'canonical_dedupe_key'
  THEN RAISE EXCEPTION 'utilts_consumption_existing_normalized_conflict' USING ERRCODE='P0U01'; END IF;$new$)
 ) AS patches(previous,replacement)
 LOOP
  IF position(change.previous IN updated)=0 THEN RAISE EXCEPTION 'missing source in %',target; END IF;
  updated:=replace(updated,change.previous,change.replacement);
 END LOOP;
 EXECUTE replace(pg_get_functiondef(target),src,updated);

END $apply$;
COMMIT;
