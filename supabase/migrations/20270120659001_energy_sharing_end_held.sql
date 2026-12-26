-- r4456 25.21, D27: från den 1 april 2027 (svensk tid) anges start och slut av energidelning med S19.
-- En uppsägning (Z18) av ett tillstånd som begärdes för energidelning före dess skulle i dag få S17.
-- Hur en sådan delning avslutas är inte publicerat. Uppsägningen hålls därför för en person.
-- Vanliga uppsägningar, och allt före den 1 april, är oförändrade. Migreringen skapar och sänder inget.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Tillståndet kan ha återanvänts av ett annat uppdrag. Det räcker att ett av uppdragen gällde energidelning.
CREATE FUNCTION public.gridex_energy_sharing_end_held_v1(p_company_id uuid, p_assignment_id uuid, p_permission_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT public.gridex_ediel_smode_effective_v1(public.gridex_ediel_smode_now_v1()) AND EXISTS (
    SELECT FROM public.energy_sharing_service_links l
     WHERE l.company_id = p_company_id AND (l.assignment_id = p_assignment_id
       OR EXISTS (SELECT FROM public.ediel_assignment_permission_links x
           WHERE x.company_id = p_company_id AND x.permission_id = p_permission_id AND x.assignment_id = l.assignment_id)
       OR EXISTS (SELECT FROM gridex_service_permission.origins o
           WHERE o.company_id = p_company_id AND o.permission_id = p_permission_id AND o.assignment_id = l.assignment_id AND o.message_code = 'Z13')))
$$;
REVOKE ALL ON FUNCTION public.gridex_energy_sharing_end_held_v1(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

DO $held$
DECLARE
  target regprocedure;
  before_body text;
  after_body text;
  attributes jsonb;
  edit record;
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    -- Underlaget: gäller granskning, reservation och bindning av meddelandet.
    ('gridex_service_permission.context_v1(uuid,uuid,uuid,bigint,text,uuid)',
     '3ba10a79e71314d1aa1908605429fa3e58d9f15fe5ea565125c97bd72bd57fe8',
     E' RETURN basis;\nEND ',
     E' IF basis->>''status''=''authorized'' AND code=''Z18'' AND public.gridex_energy_sharing_end_held_v1(c,aid,pid) THEN\n'
     || E'  RETURN jsonb_build_object(''status'',''held'',''missing'',jsonb_build_array(''energy_sharing_end_review_required''));\n END IF;\n RETURN basis;\nEND '),
    -- Kön: en uppsägning som lades där före midnatt får inte lämnas ut efter.
    ('public.gridex_energy_sharing_require_send_v1(uuid,uuid)',
     '32d1c637f5f0fc912b4c816dc080ba0675a47f8a9dfe03aad101ea2ab1bbe779',
     E'  SELECT o.assignment_id INTO v_assignment FROM ',
     E'  IF EXISTS (SELECT FROM gridex_service_permission.origins o WHERE o.company_id = p_company_id AND o.message_id = v_source AND o.message_code = ''Z18''\n'
     || E'      AND public.gridex_energy_sharing_end_held_v1(o.company_id, o.assignment_id, o.permission_id)) THEN\n'
     || E'    RAISE EXCEPTION ''energy_sharing_end_review_required'' USING ERRCODE = ''55000'';\n  END IF;\n  SELECT o.assignment_id INTO v_assignment FROM ')
  ) AS e(signature, predecessor, needle, replacement) LOOP
    target := edit.signature::regprocedure;
    SELECT p.prosrc, to_jsonb(p) - 'prosrc' INTO STRICT before_body, attributes FROM pg_proc p WHERE p.oid = target;
    IF encode(sha256(convert_to(before_body, 'UTF8')), 'hex') <> edit.predecessor OR cardinality(string_to_array(before_body, edit.needle)) <> 2 THEN
      RAISE EXCEPTION 'energy_sharing_end_held_predecessor_changed:%', edit.signature;
    END IF;
    after_body := replace(before_body, edit.needle, edit.replacement);
    EXECUTE replace(pg_get_functiondef(target), before_body, after_body);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = target AND p.prosrc = after_body AND to_jsonb(p) - 'prosrc' = attributes) THEN
      RAISE EXCEPTION 'energy_sharing_end_held_attributes_changed:%', edit.signature;
    END IF;
  END LOOP;
END $held$;
COMMIT;
