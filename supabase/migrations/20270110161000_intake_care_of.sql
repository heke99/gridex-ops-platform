-- NY.41. Äldre kundintag har en egen c/o-ruta men saknar prefix i adressraden.
-- Bind den tolkningen till exakt adress och ursprung, inte till kundens skapare.
DO $migration$
DECLARE
 body text := pg_get_functiondef('gridex_customer_masterdata.basis_v1(uuid,uuid,uuid,timestamptz,text,text,timestamptz,jsonb)'::regprocedure);
 anchor text := $old$    separate_names boolean;
   BEGIN
    FOREACH part IN ARRAY ARRAY[address.street_1,address.street_2] LOOP$old$;
 proof_anchor text := '    IF separate_names THEN';
BEGIN
 IF strpos(body,anchor)=0 OR strpos(body,proof_anchor)=0 THEN
  RAISE EXCEPTION 'unexpected registered address projection';
 END IF;
 body := replace(body,anchor,$new$    separate_names boolean;
    second_line text := nullif(btrim(address.street_2),'');
    intake_id uuid;
   BEGIN
    IF second_line ~* '^(c/o *)?(lgh|lägenhet)([^[:alpha:]]|$)' THEN
     RETURN jsonb_build_object('status','held','missing',ARRAY['registered_address_parts_invalid']);
    END IF;
    IF second_line IS NOT NULL AND second_line !~* '^(c/o|box +[^ ])' THEN
     SELECT o.id INTO intake_id
       FROM public.customer_onboarding_operations o
      WHERE o.company_id=c AND o.channel='admin' AND o.status='completed'
        AND o.result_snapshot->>'code'='customer_onboarding_committed'
        AND o.result_snapshot->>'customer_id'=customer::text
        AND o.result_snapshot->>'address_id'=address.id::text
        AND o.command_snapshot#>>'{application,source_record_type}'='admin_customer_intake'
        AND o.command_snapshot#>>'{address,type}'='registered'
        AND o.command_snapshot#>>'{address,street_1}'=address.street_1
        AND o.command_snapshot#>>'{address,street_2}'=address.street_2
      ORDER BY o.id LIMIT 1 FOR SHARE;
     IF intake_id IS NOT NULL THEN
      second_line := 'c/o '||second_line;
      IF length(second_line)>35 THEN
       RETURN jsonb_build_object('status','held','missing',ARRAY['registered_address_parts_invalid']);
      END IF;
     END IF;
    END IF;
    FOREACH part IN ARRAY ARRAY[address.street_1,second_line] LOOP$new$);
 body := replace(body,proof_anchor,$new$    IF intake_id IS NOT NULL THEN
     source := source||jsonb_build_object('careOfIntakeId',intake_id);
    END IF;
    IF separate_names THEN$new$);
 EXECUTE body;
END
$migration$;
