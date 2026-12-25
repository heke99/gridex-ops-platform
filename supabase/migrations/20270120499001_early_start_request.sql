-- r4456: NY.12. Evidence is independent of the signature and of dispatch.
BEGIN;
SET LOCAL check_function_bodies = on;
CREATE TABLE gridex_contract_notice_receipts.early_start_texts (
  version integer PRIMARY KEY CHECK(version > 0),
  body text NOT NULL CHECK(btrim(body) <> '')
);
INSERT INTO gridex_contract_notice_receipts.early_start_texts VALUES
 (1,'Jag vill att elleveransen startar innan min ångerfrist på 14 dagar har gått ut. Jag vet att jag fortfarande kan ångra avtalet under fristen, men att jag då betalar för den el som har levererats.');

CREATE TABLE gridex_contract_notice_receipts.early_start_requests (
  company_id uuid NOT NULL, customer_id uuid NOT NULL, contract_id uuid NOT NULL,
  requested_by uuid NOT NULL, recorded_by uuid,
  requested_on date NOT NULL, requested_at timestamptz, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  source text NOT NULL CHECK(source IN ('website','signing','operator')),
  reference text NOT NULL CHECK(length(btrim(reference)) BETWEEN 1 AND 500),
  version integer NOT NULL REFERENCES gridex_contract_notice_receipts.early_start_texts(version),
  body text NOT NULL, PRIMARY KEY(company_id,contract_id),
  CHECK (requested_by=customer_id AND (source='operator')=(recorded_by IS NOT NULL)
    AND (source='operator')=(requested_at IS NULL))
);
ALTER TABLE gridex_contract_notice_receipts.early_start_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_contract_notice_receipts.early_start_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_contract_notice_receipts.early_start_texts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_contract_notice_receipts.early_start_requests,
  gridex_contract_notice_receipts.early_start_texts FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_contract_notice_receipts.prevent_early_start_change_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'early_start_immutable';
END $$;
REVOKE ALL ON FUNCTION gridex_contract_notice_receipts.prevent_early_start_change_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER early_start_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON gridex_contract_notice_receipts.early_start_requests FOR EACH STATEMENT
 EXECUTE FUNCTION gridex_contract_notice_receipts.prevent_early_start_change_v1();
CREATE TRIGGER early_start_version_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON gridex_contract_notice_receipts.early_start_texts FOR EACH STATEMENT
 EXECUTE FUNCTION gridex_contract_notice_receipts.prevent_early_start_change_v1();

CREATE FUNCTION public.gridex_early_start_text_v1() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('version',version,'text',body)
 FROM gridex_contract_notice_receipts.early_start_texts ORDER BY version DESC LIMIT 1
$$;

CREATE FUNCTION public.gridex_early_start_contracts_v1(p_company uuid,p_contracts uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT ARRAY(SELECT r.contract_id FROM gridex_contract_notice_receipts.early_start_requests r
 JOIN public.customer_contracts c ON (c.company_id,c.customer_id,c.id)=(r.company_id,r.customer_id,r.contract_id)
 WHERE r.company_id=p_company AND r.contract_id=ANY(p_contracts))
$$;

CREATE FUNCTION public.gridex_record_early_start_v1(p_company uuid,p_customer uuid,p_contract uuid,
  p_source text,p_version integer,p_reference text,p_actor uuid,p_requested_on date)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  c public.customer_contracts;
  wording gridex_contract_notice_receipts.early_start_texts;
  accepted timestamptz;
  today date:=(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
  -- A signed application can be released after a new version has been published.
  SELECT * INTO wording FROM gridex_contract_notice_receipts.early_start_texts
    WHERE p_source <> 'website' OR version = p_version ORDER BY version DESC LIMIT 1;
  IF NOT FOUND OR wording.version IS DISTINCT FROM p_version
    OR (length(btrim(p_reference)) BETWEEN 1 AND 500) IS NOT TRUE THEN RETURN false; END IF;
  SELECT x.* INTO c FROM public.customer_contracts x JOIN public.customers u
    ON (u.company_id,u.id)=(x.company_id,x.customer_id)
    WHERE (x.company_id,x.customer_id,x.id)=(p_company,p_customer,p_contract)
      AND u.customer_type='private' AND (x.is_distance_agreement IS TRUE OR p_source='signing') FOR SHARE OF x,u;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_source='operator' THEN
    IF (p_actor IS NOT NULL AND p_requested_on <= today
      AND public.gridex_actor_has_company_permission(p_actor,p_company,'contracts.write')
      AND public.gridex_actor_has_company_permission(p_actor,p_company,'customers.read')
      AND (NOT gridex_protected_customers.is_protected_v1(p_company,p_customer)
        OR public.gridex_actor_has_company_permission(p_actor,p_company,'customers.protected_identity.manage'))) IS NOT TRUE THEN RETURN false; END IF;
  ELSIF p_actor IS NOT NULL OR p_requested_on IS NOT NULL THEN RETURN false;
  ELSIF p_source='signing' THEN
    SELECT CASE WHEN s.used_at=c.signed_at AND c.is_distance_agreement IS TRUE THEN s.used_at
        WHEN s.used_at IS NULL THEN w.requested_at END INTO accepted
    FROM public.customer_contract_signature_requests s
    LEFT JOIN gridex_ediel_readiness.waiting_new_business w
      ON (w.company_id,w.customer_id,w.customer_contract_id)=(s.company_id,s.customer_id,s.customer_contract_id)
        AND w.action='contract_sign' AND w.channel='online_link' AND w.request_key=s.id::text AND w.finished_at IS NULL
    WHERE (s.company_id,s.customer_id,s.customer_contract_id)=(p_company,p_customer,p_contract)
      AND s.id::text=p_reference AND s.revoked_at IS NULL;
    IF accepted IS NULL THEN RETURN false; END IF;
  ELSIF p_source='website' THEN
    IF c.signed_at IS NULL OR (c.signature_snapshot @> jsonb_build_object(
      'schema','gridex_website_contract_signature_v2','company_id',p_company,'customer_id',p_customer,'contract_id',p_contract,
      'application_id',p_reference,'early_start_request',jsonb_build_object('requested',true,'version',p_version))) IS NOT TRUE
    THEN RETURN false; END IF;
    accepted:=coalesce((c.signature_snapshot->>'accepted_at')::timestamptz,c.signed_at);
  ELSE RETURN false;
  END IF;
  INSERT INTO gridex_contract_notice_receipts.early_start_requests
    (company_id,customer_id,contract_id,requested_by,recorded_by,requested_on,requested_at,source,reference,version,body)
  VALUES (p_company,p_customer,p_contract,p_customer,p_actor,coalesce(p_requested_on,(accepted AT TIME ZONE 'Europe/Stockholm')::date),accepted,
    p_source,btrim(p_reference),wording.version,wording.body)
  ON CONFLICT (company_id,contract_id) DO NOTHING;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.gridex_early_start_text_v1(),public.gridex_early_start_contracts_v1(uuid,uuid[]),
 public.gridex_record_early_start_v1(uuid,uuid,uuid,text,integer,text,uuid,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_early_start_text_v1(),public.gridex_early_start_contracts_v1(uuid,uuid[]),
 public.gridex_record_early_start_v1(uuid,uuid,uuid,text,integer,text,uuid,date) TO service_role;
COMMIT;
