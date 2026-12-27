-- r4456: TF-15, NY.03
-- När motparten saknar filen och samma Z09F eller Z09G sänds igen räknas bevakningen av nätets Z06 om från den nya
-- sändningen: den senare av sändningsdag + 40 dagar och giltighetsdatum. Förut låg den första förfallodagen kvar, så en
-- person kunde larmas för tidigt. Övriga affärssvar räknas redan om i 20270120665001.
-- Kopplingen till den första sändningen ändras aldrig. Den nya dagen står på bevakningen.
-- Rättad källhänvisning: regeln i 20270120665001 om att en UTILTS-fil sänds om bara efter överenskommelse står i
-- U avsnitt 3.6.14 (s. 46), inte 3.6.13.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION gridex_method_expectations.reanchor_after_resend_v1(p_message public.ediel_messages, p_binding gridex_method_expectations.bindings) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_receipt jsonb; v_at timestamptz; v_due date;
BEGIN
  IF gridex_ediel_transport.confirmed_missing_at_v1(p_message.company_id, p_message.id) IS NULL THEN RETURN; END IF;
  v_receipt := gridex_ediel_transport.accepted_source_projection_current_v1(p_message);
  v_at := (v_receipt ->> 'observedAt')::timestamptz;
  IF v_at IS NULL OR NOT EXISTS (SELECT FROM public.ediel_business_expectations x WHERE x.id = p_binding.expectation_id AND x.company_id = p_message.company_id
      AND v_at > (x.metadata ->> 'actualAcceptedAt')::timestamptz) THEN RETURN; END IF;
  SELECT greatest((v_at AT TIME ZONE 'Europe/Stockholm')::date + (v.projection ->> 'offset')::integer, p_binding.validity_day) INTO STRICT v_due
    FROM gridex_method_expectations.editions v WHERE v.source_version = p_binding.source_version;
  UPDATE public.ediel_business_expectations x SET due_at = (v_due + 1)::timestamp AT TIME ZONE 'Europe/Stockholm', updated_at = clock_timestamp(),
      status = CASE WHEN x.status = 'manual_review' AND x.metadata ? 'expiredAt' THEN 'pending' ELSE x.status END,
      metadata = (x.metadata - 'expiredAt') || jsonb_build_object('dueDay', v_due, 'actualAcceptedAt', v_receipt ->> 'observedAt',
        'previousAcceptedAt', x.metadata -> 'actualAcceptedAt', 'previousDueDay', x.metadata -> 'dueDay')
    WHERE x.id = p_binding.expectation_id AND x.company_id = p_message.company_id AND x.status IN ('pending', 'timeout', 'manual_review');
END $$;
REVOKE ALL ON FUNCTION gridex_method_expectations.reanchor_after_resend_v1(public.ediel_messages, gridex_method_expectations.bindings) FROM PUBLIC, anon, authenticated, service_role;

DO $patch$
DECLARE item record; def text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('gridex_method_expectations.mutate_before_requested_method_original_v1(jsonb)',
     E'''ediel_method_expectation_original_changed'';END IF;\n', E'''ediel_method_expectation_original_changed'';END IF;\n   PERFORM gridex_method_expectations.reanchor_after_resend_v1(m,b);\n'),
    ('gridex_method_expectations.mutate_before_requested_method_original_v1(jsonb)',
     E'::date>owned.due_day)\n', E'::date>coalesce((x.metadata->>''dueDay'')::date,owned.due_day))\n'),
    ('gridex_method_expectations.mutate_before_requested_method_original_v1(jsonb)',
     '::date>owned.due_day RETURNING', '::date>coalesce((x.metadata->>''dueDay'')::date,owned.due_day) RETURNING'),
    ('gridex_method_expectations.reconcile_v1(uuid,uuid)', '::date>b.due_day,', '::date>coalesce((e.metadata->>''dueDay'')::date,b.due_day),')
  ) AS patches(target, before, after) LOOP
    def := pg_get_functiondef(item.target::regprocedure);
    IF array_length(string_to_array(def, item.before), 1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'method_watch_predecessor_changed: %', item.target USING ERRCODE = '55000', DETAIL = item.before; END IF;
    EXECUTE replace(def, item.before, item.after);
  END LOOP;
END $patch$;
COMMIT;
