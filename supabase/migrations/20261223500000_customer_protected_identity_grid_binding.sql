-- R19 / G2-SKYDDAD-ID. Registration of a customer with protected population
-- registration, and the grid company's customer id bound to that grid company
-- and metering point.
--
-- Source: Elmarknadshandboken 26B §1.2.1 s. 32-34 (the personal details once
-- given are not used after signing; the customer id that the grid company
-- creates is used in communication; access for a few people only), §4.1.4 s. 77
-- and PRODAT 26.A §2.6 s. 81-82 (NAD+UD with 3055=89 and no 1131), EIFS 2025:1
-- 10 kap. 1 §. An id is read only in its own grid company's context, for the
-- metering point it was registered for.
--
-- Secrecy marking (sekretessmarkering) and new identities are other cases in
-- §1.2.1 and are not registered here.
BEGIN;
SET LOCAL lock_timeout='5s';

-- No role receives this key. It is given to named people one at a time.
INSERT INTO public.permissions(key,name,category,description,is_active)
VALUES('customers.protected_identity.manage','Hantera skyddad folkbokföring','customers',
  'Registrera och följa kunder med skyddad folkbokföring och läsa nätföretagets kund-id. Ges till ett fåtal namngivna personer.',true)
ON CONFLICT(key) DO NOTHING;

-- One active row without a grid company is the protection itself. Each active
-- row with a grid company is one binding. Ending a binding keeps the protection.
ALTER TABLE public.customer_protected_identities
  ADD COLUMN grid_owner_id uuid REFERENCES public.grid_owners(id) ON DELETE CASCADE,
  ADD COLUMN metering_point_id uuid REFERENCES public.metering_points(id) ON DELETE CASCADE,
  ADD COLUMN evidence_reference text,
  ADD COLUMN evidence_date date,
  ADD COLUMN marked_site_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN revoked_by uuid,
  ADD COLUMN revoke_reason text,
  DROP CONSTRAINT customer_protected_identities_source_check,
  ADD CONSTRAINT customer_protected_identities_binding_check CHECK (
    CASE WHEN grid_owner_id IS NULL THEN metering_point_id IS NULL
    ELSE metering_point_id IS NOT NULL AND grid_owner_customer_id IS NOT NULL AND birth_date IS NULL
      AND evidence_reference IS NOT NULL AND evidence_date IS NOT NULL AND registered_by IS NOT NULL END);
DROP INDEX public.customer_protected_identities_current_uidx;
CREATE UNIQUE INDEX customer_protected_identities_protection_uidx
  ON public.customer_protected_identities (company_id,customer_id) WHERE revoked_at IS NULL AND grid_owner_id IS NULL;
CREATE UNIQUE INDEX customer_protected_identities_binding_uidx
  ON public.customer_protected_identities (company_id,customer_id,grid_owner_id,metering_point_id)
  WHERE revoked_at IS NULL AND grid_owner_id IS NOT NULL;
CREATE INDEX customer_protected_identities_grid_owner_idx ON public.customer_protected_identities (grid_owner_id);
CREATE INDEX customer_protected_identities_metering_point_idx ON public.customer_protected_identities (metering_point_id);
-- Only the audited commands below write. The app keeps its read for the holds.
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON TABLE public.customer_protected_identities FROM service_role;

CREATE OR REPLACE FUNCTION public.customer_protected_identities_company_check_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.id = NEW.customer_id AND c.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'customer_protected_identity_company_mismatch' USING ERRCODE = '23514';
  END IF;
  -- The binding is checked when it is made. Ending it must work after the point has moved on.
  IF NEW.grid_owner_id IS NOT NULL AND NEW.revoked_at IS NULL AND NOT EXISTS (
    SELECT 1 FROM public.metering_points p JOIN public.grid_owners g ON g.id = p.grid_owner_id
    WHERE p.id = NEW.metering_point_id AND p.company_id = NEW.company_id AND p.customer_id = NEW.customer_id
      AND g.id = NEW.grid_owner_id AND g.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'customer_protected_identity_grid_mismatch' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.customer_protected_identities_company_check_v1() FROM PUBLIC, anon, authenticated;

-- The existing site flag stops mail to grid companies, notices, automatic
-- replies and Z03 at transport entry. Sites added later get the same flag.
CREATE FUNCTION public.customer_protected_identity_site_flag_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.protected_identity IS NOT TRUE AND EXISTS (SELECT 1 FROM public.customer_protected_identities p
      WHERE p.company_id = NEW.company_id AND p.customer_id = NEW.customer_id AND p.revoked_at IS NULL) THEN
    UPDATE public.customer_protected_identities p SET marked_site_ids = array_append(p.marked_site_ids, NEW.id)
      WHERE p.company_id = NEW.company_id AND p.customer_id = NEW.customer_id AND p.revoked_at IS NULL
        AND p.grid_owner_id IS NULL AND NOT NEW.id = ANY (p.marked_site_ids);
    NEW.protected_identity := true;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.customer_protected_identity_site_flag_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER customer_sites_protected_identity_flag BEFORE INSERT OR UPDATE OF protected_identity, customer_id, company_id
  ON public.customer_sites FOR EACH ROW EXECUTE FUNCTION public.customer_protected_identity_site_flag_v1();

-- When the customer is anonymised, the register rows and their values go too. The audit rows stay.
CREATE FUNCTION public.customer_protected_identity_erase_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.customer_protected_identities WHERE company_id = NEW.company_id AND customer_id = NEW.id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.customer_protected_identity_erase_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER customers_protected_identity_erase AFTER UPDATE OF anonymized_at ON public.customers
  FOR EACH ROW WHEN (OLD.anonymized_at IS NULL AND NEW.anonymized_at IS NOT NULL) EXECUTE FUNCTION public.customer_protected_identity_erase_v1();

-- The audit row names the register row, never the customer or a value.
CREATE FUNCTION public.gridex_protected_identity_audit_v1(p_company uuid, p_actor uuid, p_row uuid, p_action text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
  VALUES (p_company, p_actor, 'customer_protected_identity', p_row::text, 'protected_identity.' || p_action, '{"rule":"R19"}'::jsonb)
$$;
REVOKE ALL ON FUNCTION public.gridex_protected_identity_audit_v1(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_protected_identity_require_v1(p_company uuid, p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.gridex_actor_has_company_permission(p_actor, p_company, 'customers.protected_identity.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'protected_identity_permission_required' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.gridex_protected_identity_require_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_register_protected_identity_v1(
  p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid, p_evidence_reference text, p_evidence_date date
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid; v_sites uuid[];
BEGIN
  PERFORM public.gridex_protected_identity_require_v1(p_company_id, p_actor_user_id);
  IF p_evidence_reference IS NULL OR p_evidence_reference <> btrim(p_evidence_reference)
    OR length(p_evidence_reference) NOT BETWEEN 1 AND 200 OR p_evidence_reference ~ '[[:cntrl:]]'
    OR p_evidence_date IS NULL OR p_evidence_date > (now() AT TIME ZONE 'Europe/Stockholm')::date THEN
    RAISE EXCEPTION 'protected_identity_evidence_required' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.customers c WHERE c.id = p_customer_id AND c.company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'protected_identity_customer_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT p.id INTO v_id FROM public.customer_protected_identities p WHERE p.company_id = p_company_id
    AND p.customer_id = p_customer_id AND p.revoked_at IS NULL AND p.grid_owner_id IS NULL;
  IF v_id IS NOT NULL THEN RETURN jsonb_build_object('id', v_id, 'replayed', true); END IF;
  SELECT coalesce(array_agg(s.id), '{}') INTO v_sites FROM public.customer_sites s WHERE s.company_id = p_company_id
    AND s.customer_id = p_customer_id AND s.protected_identity IS NOT TRUE;
  INSERT INTO public.customer_protected_identities (company_id, customer_id, evidence_reference, evidence_date, registered_by, marked_site_ids)
    VALUES (p_company_id, p_customer_id, p_evidence_reference, p_evidence_date, p_actor_user_id, v_sites) RETURNING id INTO v_id;
  UPDATE public.customer_sites SET protected_identity = true, updated_at = now() WHERE company_id = p_company_id AND id = ANY (v_sites);
  PERFORM public.gridex_protected_identity_audit_v1(p_company_id, p_actor_user_id, v_id, 'registered');
  RETURN jsonb_build_object('id', v_id, 'replayed', false);
END $$;
REVOKE ALL ON FUNCTION public.gridex_register_protected_identity_v1(uuid,uuid,uuid,text,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_register_protected_identity_v1(uuid,uuid,uuid,text,date) TO service_role;

-- The grid company is read from the metering point, so an id cannot be tied to another network.
CREATE FUNCTION public.gridex_bind_protected_identity_v1(
  p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid, p_metering_point_id uuid,
  p_grid_customer_id text, p_evidence_reference text, p_evidence_date date
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_owner uuid; v_row public.customer_protected_identities%rowtype; v_id uuid;
BEGIN
  PERFORM public.gridex_protected_identity_require_v1(p_company_id, p_actor_user_id);
  IF p_evidence_reference IS NULL OR p_evidence_reference <> btrim(p_evidence_reference)
    OR length(p_evidence_reference) NOT BETWEEN 1 AND 200 OR p_evidence_reference ~ '[[:cntrl:]]'
    OR p_evidence_date IS NULL OR p_evidence_date > (now() AT TIME ZONE 'Europe/Stockholm')::date THEN
    RAISE EXCEPTION 'protected_identity_evidence_required' USING ERRCODE = '22023';
  END IF;
  -- PRODAT field 227: an..35. The value itself is never put in the error.
  IF p_grid_customer_id IS NULL OR p_grid_customer_id <> btrim(p_grid_customer_id)
    OR length(p_grid_customer_id) NOT BETWEEN 1 AND 35 OR p_grid_customer_id ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'protected_identity_grid_id_invalid' USING ERRCODE = '22023';
  END IF;
  -- The customer's own legal number is exactly what the grid company's id replaces.
  IF EXISTS (SELECT 1 FROM public.customers c WHERE c.id = p_customer_id AND c.company_id = p_company_id
      AND right(regexp_replace(p_grid_customer_id, '[^0-9]', '', 'g'), 10)
        = right(regexp_replace(coalesce(nullif(c.personal_number, ''), c.org_number, ''), '[^0-9]', '', 'g'), 10)
      AND length(regexp_replace(p_grid_customer_id, '[^0-9]', '', 'g')) >= 10) THEN
    RAISE EXCEPTION 'protected_identity_ordinary_number' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.customers c WHERE c.id = p_customer_id AND c.company_id = p_company_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.customer_protected_identities p WHERE p.company_id = p_company_id
      AND p.customer_id = p_customer_id AND p.revoked_at IS NULL AND p.grid_owner_id IS NULL) THEN
    RAISE EXCEPTION 'protected_identity_registration_required' USING ERRCODE = 'P0002';
  END IF;
  SELECT g.id INTO v_owner FROM public.metering_points m JOIN public.grid_owners g ON g.id = m.grid_owner_id AND g.company_id = m.company_id
    WHERE m.id = p_metering_point_id AND m.company_id = p_company_id AND m.customer_id = p_customer_id FOR SHARE OF m;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'protected_identity_point_required' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_row FROM public.customer_protected_identities p WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id
    AND p.grid_owner_id = v_owner AND p.metering_point_id = p_metering_point_id AND p.revoked_at IS NULL;
  IF v_row.id IS NOT NULL THEN
    IF (v_row.grid_owner_customer_id, v_row.evidence_reference, v_row.evidence_date) IS NOT DISTINCT FROM (p_grid_customer_id, p_evidence_reference, p_evidence_date)
    THEN RETURN jsonb_build_object('id', v_row.id, 'replayed', true); END IF;
    RAISE EXCEPTION 'protected_identity_binding_exists' USING ERRCODE = '23505';
  END IF;
  INSERT INTO public.customer_protected_identities
    (company_id, customer_id, grid_owner_id, metering_point_id, grid_owner_customer_id, evidence_reference, evidence_date, registered_by)
    VALUES (p_company_id, p_customer_id, v_owner, p_metering_point_id, p_grid_customer_id, p_evidence_reference, p_evidence_date, p_actor_user_id)
    RETURNING id INTO v_id;
  PERFORM public.gridex_protected_identity_audit_v1(p_company_id, p_actor_user_id, v_id, 'bound');
  RETURN jsonb_build_object('id', v_id, 'replayed', false);
END $$;
REVOKE ALL ON FUNCTION public.gridex_bind_protected_identity_v1(uuid,uuid,uuid,uuid,text,text,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_bind_protected_identity_v1(uuid,uuid,uuid,uuid,text,text,date) TO service_role;

-- Ending the protection ends its bindings and clears only the site flags this register set.
CREATE FUNCTION public.gridex_revoke_protected_identity_v1(p_company_id uuid, p_actor_user_id uuid, p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_row public.customer_protected_identities%rowtype; v_each uuid;
BEGIN
  PERFORM public.gridex_protected_identity_require_v1(p_company_id, p_actor_user_id);
  IF p_reason IS NULL OR p_reason <> btrim(p_reason) OR length(p_reason) NOT BETWEEN 1 AND 200 OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'protected_identity_reason_required' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.customers c WHERE c.company_id = p_company_id AND c.id =
    (SELECT p.customer_id FROM public.customer_protected_identities p WHERE p.id = p_id AND p.company_id = p_company_id) FOR UPDATE;
  SELECT * INTO v_row FROM public.customer_protected_identities p WHERE p.id = p_id AND p.company_id = p_company_id AND p.revoked_at IS NULL;
  IF v_row.id IS NULL THEN RAISE EXCEPTION 'protected_identity_not_found' USING ERRCODE = 'P0002'; END IF;
  FOR v_each IN UPDATE public.customer_protected_identities p SET revoked_at = now(), revoked_by = p_actor_user_id, revoke_reason = p_reason
    WHERE p.revoked_at IS NULL AND (p.id = v_row.id OR (v_row.grid_owner_id IS NULL AND p.company_id = p_company_id AND p.customer_id = v_row.customer_id))
    RETURNING p.id LOOP
    PERFORM public.gridex_protected_identity_audit_v1(p_company_id, p_actor_user_id, v_each, 'revoked');
  END LOOP;
  IF v_row.grid_owner_id IS NULL THEN
    UPDATE public.customer_sites SET protected_identity = false, updated_at = now()
      WHERE company_id = p_company_id AND customer_id = v_row.customer_id AND id = ANY (v_row.marked_site_ids);
  END IF;
  RETURN jsonb_build_object('id', p_id);
END $$;
REVOKE ALL ON FUNCTION public.gridex_revoke_protected_identity_v1(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_revoke_protected_identity_v1(uuid,uuid,uuid,text) TO service_role;

-- The case list. It says whether an id is registered but never contains the id,
-- the customer's name or an address. Reading it is itself logged.
CREATE FUNCTION public.gridex_read_protected_identities_v1(p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM public.gridex_protected_identity_require_v1(p_company_id, p_actor_user_id);
  SELECT coalesce(jsonb_agg(x.item ORDER BY x.active DESC, x.registered_at DESC, x.id), '[]') INTO v_result FROM (
    SELECT p.id, p.revoked_at IS NULL active, p.registered_at, jsonb_build_object(
      'id', p.id, 'customerId', p.customer_id, 'customerNumber', c.customer_number,
      'evidenceReference', p.evidence_reference, 'evidenceDate', p.evidence_date, 'registeredAt', p.registered_at,
      'registeredBy', p.registered_by, 'revokedAt', p.revoked_at, 'revokeReason', p.revoke_reason,
      'points', CASE WHEN p.revoked_at IS NOT NULL THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'meteringPointId', m.id, 'objectId', coalesce(nullif(m.ediel_metering_point_id, ''), nullif(m.meter_point_id, ''), m.metering_point_id),
          'gridOwnerId', g.id, 'gridOwner', g.name, 'gridEdielId', g.ediel_id,
          'binding', (SELECT jsonb_build_object('id', b.id, 'evidenceReference', b.evidence_reference, 'evidenceDate', b.evidence_date, 'registeredAt', b.registered_at)
            FROM public.customer_protected_identities b WHERE b.company_id = p.company_id AND b.customer_id = p.customer_id
              AND b.revoked_at IS NULL AND b.metering_point_id = m.id AND b.grid_owner_id = g.id)) ORDER BY m.id), '[]')
        FROM public.metering_points m LEFT JOIN public.grid_owners g ON g.id = m.grid_owner_id AND g.company_id = m.company_id
        WHERE m.company_id = p.company_id AND m.customer_id = p.customer_id) END,
      'history', (SELECT coalesce(jsonb_agg(jsonb_build_object('action', a.action, 'at', a.created_at, 'by', a.actor_user_id) ORDER BY a.created_at, a.id), '[]')
        FROM public.audit_logs a WHERE a.company_id = p.company_id AND a.entity_type = 'customer_protected_identity'
          AND a.action <> 'protected_identity.list_viewed' AND a.entity_id IN (SELECT h.id::text FROM public.customer_protected_identities h
            WHERE h.company_id = p.company_id AND h.customer_id = p.customer_id
              AND h.registered_at >= p.registered_at AND (p.revoked_at IS NULL OR h.registered_at <= p.revoked_at)))
    ) item
    FROM public.customer_protected_identities p JOIN public.customers c ON c.id = p.customer_id AND c.company_id = p.company_id
    WHERE p.company_id = p_company_id AND p.grid_owner_id IS NULL AND (p_customer_id IS NULL OR p.customer_id = p_customer_id)
  ) x;
  INSERT INTO public.audit_logs (company_id, actor_user_id, entity_type, entity_id, action, metadata)
    VALUES (p_company_id, p_actor_user_id, 'customer_protected_identity', p_company_id::text, 'protected_identity.list_viewed',
      jsonb_build_object('rule', 'R19', 'rows', jsonb_array_length(v_result)));
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.gridex_read_protected_identities_v1(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_protected_identities_v1(uuid,uuid,uuid) TO service_role;

-- One value at a time, only for an active binding, with its own audit row.
CREATE FUNCTION public.gridex_reveal_protected_identity_v1(p_company_id uuid, p_actor_user_id uuid, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_row public.customer_protected_identities%rowtype;
BEGIN
  PERFORM public.gridex_protected_identity_require_v1(p_company_id, p_actor_user_id);
  SELECT * INTO v_row FROM public.customer_protected_identities p WHERE p.id = p_id AND p.company_id = p_company_id
    AND p.revoked_at IS NULL AND p.grid_owner_id IS NOT NULL;
  IF v_row.id IS NULL THEN RAISE EXCEPTION 'protected_identity_not_found' USING ERRCODE = 'P0002'; END IF;
  PERFORM public.gridex_protected_identity_audit_v1(p_company_id, p_actor_user_id, v_row.id, 'value_viewed');
  RETURN jsonb_build_object('id', v_row.id, 'gridCustomerId', v_row.grid_owner_customer_id);
END $$;
REVOKE ALL ON FUNCTION public.gridex_reveal_protected_identity_v1(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_reveal_protected_identity_v1(uuid,uuid,uuid) TO service_role;

-- The customer card, an invoice, a case and every file with the customer's name ask this
-- before anything personal is read. p_subject says in the audit log what was opened.
CREATE FUNCTION public.gridex_protected_customer_access_v1(p_company_id uuid, p_actor_user_id uuid, p_customer_id uuid,
  p_subject text DEFAULT 'card') RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid; v_allowed boolean;
BEGIN
  IF p_subject IS NULL OR p_subject NOT IN ('card', 'case', 'invoice', 'document', 'power_of_attorney') THEN
    RAISE EXCEPTION 'protected_identity_subject_unknown' USING ERRCODE = '22023';
  END IF;
  SELECT p.id INTO v_id FROM public.customer_protected_identities p WHERE p.company_id = p_company_id AND p.customer_id = p_customer_id
    AND p.revoked_at IS NULL ORDER BY (p.grid_owner_id IS NULL) DESC, p.id LIMIT 1;
  IF v_id IS NULL THEN RETURN 'none'; END IF;
  v_allowed := public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.protected_identity.manage') IS TRUE;
  PERFORM public.gridex_protected_identity_audit_v1(p_company_id, p_actor_user_id, v_id, p_subject || CASE WHEN v_allowed THEN '_viewed' ELSE '_denied' END);
  RETURN CASE WHEN v_allowed THEN 'allowed' ELSE 'denied' END;
END $$;
REVOKE ALL ON FUNCTION public.gridex_protected_customer_access_v1(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_protected_customer_access_v1(uuid,uuid,uuid,text) TO service_role;

-- Ordinary staff cannot read the customer's name, number, contacts or address with
-- their own session either. The set is read once per statement. The schema is not
-- exposed, so the function answers only inside the policies below.
CREATE SCHEMA gridex_protected_customers;
REVOKE ALL ON SCHEMA gridex_protected_customers FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION gridex_protected_customers.hidden_from_caller_v1() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.customer_id FROM public.customer_protected_identities p
  WHERE p.revoked_at IS NULL AND p.grid_owner_id IS NULL
    AND public.gridex_actor_has_company_permission(auth.uid(), p.company_id, 'customers.protected_identity.manage') IS NOT TRUE
$$;
REVOKE ALL ON FUNCTION gridex_protected_customers.hidden_from_caller_v1() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION gridex_protected_customers.hidden_from_caller_v1() TO authenticated;
CREATE POLICY protected_customer_select_guard ON public.customers AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_addresses AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_contacts AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
CREATE POLICY protected_customer_select_guard ON public.customer_sites AS RESTRICTIVE FOR SELECT TO authenticated
  USING (customer_id IS NULL OR NOT (customer_id IN (SELECT gridex_protected_customers.hidden_from_caller_v1())));
COMMIT;
