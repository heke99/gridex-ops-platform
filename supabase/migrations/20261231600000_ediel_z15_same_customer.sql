-- KQ7, R5.15: kund-id är obligatoriskt i Z15 (V, VH och C). Ett Z15 vars kund saknas eller är en annan
-- än i vår begäran (Z13) ändrar inget tillstånd, ingen åtkomst och ingen anläggning. Beskedet hålls,
-- besvaras inte automatiskt och larmar handläggaren med den tid då svaret senast ska vara skickat.
-- Samma skäl används redan för Z14. Z14N ska sakna kund och påverkas bara om en annan kund anges.
-- Tidigare verkställda besked rörs inte.
SET lock_timeout = '5s';

DO $patch$
DECLARE
  v_signature text; v_old text; v_new text; v_body text;
BEGIN
  FOR v_signature, v_old, v_new IN VALUES
    ('gridex_received_sources.apply_permission_group_v1(uuid,uuid,uuid,uuid,jsonb,uuid,jsonb,boolean)',
     $old$'reason','z15_permission_object_mismatch'); END IF;
$old$, $new$'reason','z15_permission_object_mismatch'); END IF;
   -- The customer is mandatory in Z15 and must be the one in our own sealed Z13.
   IF nullif(a->>'customerIdentity','') IS NULL OR a->>'customerIdentity' IS DISTINCT FROM b->>'customerIdentity' THEN RETURN jsonb_build_object('applied',false,'reason','permission_original_customer_scope_unavailable'); END IF;
$new$),
    ('gridex_received_sources.permission_held_deviations_v1(public.ediel_messages,jsonb,text)',
     $old$  IF p_message.message_code = 'Z14' AND p_own ->> 'reason' = 'Z96' THEN
$old$, $new$  IF p_message.message_code = 'Z14' AND p_own ->> 'reason' = 'Z96' THEN
    -- Kunden behövs inte här, men anges en annan kund än i vår begäran ska larmet säga det.
    IF nullif(p_own ->> 'customerIdentity', '') IS NOT NULL AND EXISTS (SELECT FROM public.metering_permissions p
      JOIN public.ediel_messages z ON z.company_id = p.company_id AND z.id = coalesce(p.source_z13_message_id, p.outbound_z13_message_id)
      CROSS JOIN LATERAL jsonb_array_elements(gridex_received_sources.permission_wire_v1(z.raw_payload) -> 'objects') o
      WHERE p.company_id = p_message.company_id AND z.environment = p_message.environment AND p.rff_li_reference = p_own ->> 'li'
        AND o ->> 'li' = p_own ->> 'li' AND o ->> 'customerIdentity' IS DISTINCT FROM p_own ->> 'customerIdentity') THEN
      v_found := v_found || 'customer'::text;
    END IF;
$new$)
  LOOP
    v_body := pg_get_functiondef(v_signature::regprocedure);
    CONTINUE WHEN position(v_new IN v_body) > 0;
    IF (length(v_body) - length(replace(v_body, v_old, ''))) IS DISTINCT FROM length(v_old) THEN RAISE EXCEPTION 'z15_customer_basis_changed:%', v_signature; END IF;
    EXECUTE replace(v_body, v_old, v_new);
  END LOOP;
END
$patch$;
