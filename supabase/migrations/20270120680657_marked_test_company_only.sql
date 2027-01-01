-- En felregistrering får bara stängas som testbolag. Inga rader tas bort.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION gridex_ediel_readiness.assert_empty_test_company_v1(c uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
  PERFORM id FROM gridex_ediel_readiness.company_test_marks WHERE company_id=c AND removed_at IS NULL FOR SHARE;
  IF NOT FOUND OR gridex_ediel_readiness.company_is_test_v1(c) IS NOT TRUE THEN
    RAISE EXCEPTION 'company_test_mark_required' USING ERRCODE='23514';
  END IF;
  -- Även arkiverade kunder, uppsagda avtal och krediterade fakturor räknas.
  IF EXISTS (SELECT FROM public.customers WHERE company_id=c)
    OR EXISTS (SELECT FROM public.customer_contracts WHERE company_id=c)
    OR EXISTS (SELECT FROM public.customer_authorization_documents WHERE company_id=c)
    OR EXISTS (SELECT FROM public.powers_of_attorney WHERE company_id=c)
    OR EXISTS (SELECT FROM public.supplier_switch_requests WHERE company_id=c)
    OR EXISTS (SELECT FROM public.grid_owner_data_requests WHERE company_id=c)
    OR EXISTS (SELECT FROM public.ediel_messages WHERE company_id=c)
    OR EXISTS (SELECT FROM public.metering_values WHERE company_id=c)
    OR EXISTS (SELECT FROM public.billing_underlays WHERE company_id=c)
    OR EXISTS (SELECT FROM public.partner_exports WHERE company_id=c)
    OR EXISTS (SELECT FROM public.outbound_requests WHERE company_id=c)
    OR EXISTS (SELECT FROM public.customer_supply_periods WHERE company_id=c)
    OR EXISTS (SELECT FROM public.customer_invoices WHERE company_id=c)
    OR EXISTS (SELECT FROM public.ediel_outbox WHERE company_id=c)
    OR EXISTS (SELECT FROM public.tenant_email_outbox WHERE company_id=c AND customer_id IS NOT NULL) THEN
    RAISE EXCEPTION 'company_history_blocks_test_deletion' USING ERRCODE='23514';
  END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.assert_empty_test_company_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_ediel_readiness.require_empty_test_company_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
  PERFORM gridex_ediel_readiness.assert_empty_test_company_v1(NEW.id);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.require_empty_test_company_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER require_empty_test_company BEFORE UPDATE ON public.companies
  FOR EACH ROW WHEN (NEW.status='deleted_test_only' AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION gridex_ediel_readiness.require_empty_test_company_v1();

-- Båda ordinarie statusbytena sker tillsammans. Om sista steget stoppas stannar bolaget i utgångsläget.
CREATE FUNCTION public.gridex_close_marked_test_company_v1(p_company_id uuid, p_actor_user_id uuid, p_mark_id uuid,
  p_expected_version bigint, p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  company public.companies%ROWTYPE;
  target text;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role'
    OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'platform_admin_required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO company FROM public.companies WHERE id=p_company_id FOR UPDATE;
  IF NOT FOUND OR company.lifecycle_state_version IS DISTINCT FROM p_expected_version OR p_expected_version IS NULL
    OR company.status IN ('closed','deleted_test_only') OR nullif(btrim(p_reason),'') IS NULL THEN
    RAISE EXCEPTION 'test_company_state_changed';
  END IF;
  PERFORM id FROM gridex_ediel_readiness.company_test_marks
    WHERE id=p_mark_id AND company_id=p_company_id AND removed_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'company_test_mark_required'; END IF;
  PERFORM gridex_ediel_readiness.assert_empty_test_company_v1(p_company_id);
  FOREACH target IN ARRAY ARRAY['pending_deletion','deleted_test_only'] LOOP
    IF company.status IS DISTINCT FROM target THEN
      PERFORM public.canonical_transition_tenant_lifecycle(p_company_id,target,company.lifecycle_state_version,
        p_reason,p_actor_user_id,'test-only:'||p_mark_id||':'||target||':'||company.lifecycle_state_version);
      SELECT * INTO STRICT company FROM public.companies WHERE id=p_company_id;
      IF company.status IS DISTINCT FROM target THEN RAISE EXCEPTION 'test_company_transition_blocked'; END IF;
    END IF;
  END LOOP;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.gridex_close_marked_test_company_v1(uuid,uuid,uuid,bigint,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_close_marked_test_company_v1(uuid,uuid,uuid,bigint,text) TO service_role;
COMMIT;
