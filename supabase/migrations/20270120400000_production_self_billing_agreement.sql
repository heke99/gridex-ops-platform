-- NY.65, NY.67, PB.08, PF.02, PF.18
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

CREATE TABLE gridex_production_settings.self_billing_settings (
  company_id uuid NOT NULL REFERENCES public.companies(id),
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by uuid NOT NULL,
  terms jsonb NOT NULL CHECK (jsonb_typeof(terms)='object'),
  UNIQUE (company_id,id)
);
CREATE INDEX self_billing_settings_latest ON gridex_production_settings.self_billing_settings(company_id,seq DESC);

CREATE TABLE gridex_production_settings.self_billing_series (
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  prefix text NOT NULL CHECK (btrim(prefix)<>'' AND prefix=btrim(prefix)),
  first_number bigint NOT NULL CHECK (first_number>0),
  next_number bigint NOT NULL CHECK (next_number>=first_number),
  PRIMARY KEY (company_id,customer_id),
  UNIQUE (company_id,prefix),
  FOREIGN KEY (customer_id,company_id) REFERENCES public.customers(id,company_id)
);

CREATE TABLE gridex_production_settings.self_billing_agreements (
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by uuid NOT NULL,
  settings_id uuid,
  agreed_on date NOT NULL CHECK (isfinite(agreed_on)),
  choice text NOT NULL CHECK (choice IN ('accepted','own_invoice','revoked')),
  evidence_reference text NOT NULL CHECK (btrim(evidence_reference)<>''),
  electronic_consent boolean,
  prefix text,
  first_number bigint,
  FOREIGN KEY (customer_id,company_id) REFERENCES public.customers(id,company_id),
  FOREIGN KEY (company_id,settings_id) REFERENCES gridex_production_settings.self_billing_settings(company_id,id),
  UNIQUE (company_id,customer_id,id),
  CHECK ((choice='accepted')=(settings_id IS NOT NULL)
    AND (choice='accepted')=(electronic_consent IS NOT NULL)
    AND (choice='accepted')=(prefix IS NOT NULL)
    AND (choice='accepted')=(first_number IS NOT NULL))
);
CREATE INDEX self_billing_agreements_latest ON gridex_production_settings.self_billing_agreements(company_id,customer_id,seq DESC);

CREATE TRIGGER self_billing_settings_immutable BEFORE UPDATE OR DELETE ON gridex_production_settings.self_billing_settings
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.immutable_v1();
CREATE TRIGGER self_billing_agreements_immutable BEFORE UPDATE OR DELETE ON gridex_production_settings.self_billing_agreements
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.immutable_v1();
CREATE TRIGGER self_billing_series_keep BEFORE DELETE ON gridex_production_settings.self_billing_series
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.immutable_v1();
CREATE TRIGGER self_billing_settings_keep BEFORE TRUNCATE ON gridex_production_settings.self_billing_settings
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.immutable_v1();
CREATE TRIGGER self_billing_agreements_keep BEFORE TRUNCATE ON gridex_production_settings.self_billing_agreements
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.immutable_v1();
CREATE TRIGGER self_billing_series_no_truncate BEFORE TRUNCATE ON gridex_production_settings.self_billing_series
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_production_settings.immutable_v1();

ALTER TABLE gridex_production_settings.self_billing_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.self_billing_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.self_billing_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.self_billing_agreements FORCE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.self_billing_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_production_settings.self_billing_series FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_production_settings.self_billing_settings, gridex_production_settings.self_billing_agreements,
  gridex_production_settings.self_billing_series FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by) VALUES
 ('gridex_production_settings.self_billing_settings','tenant','Self-billing terms by company and version',NULL,'migration:20270120400000'),
 ('gridex_production_settings.self_billing_agreements','tenant','Recorded seller decisions per customer and company',NULL,'migration:20270120400000'),
 ('gridex_production_settings.self_billing_series','tenant','Number allocation for one seller in one company',NULL,'migration:20270120400000')
 ON CONFLICT (table_name) DO NOTHING;

-- Först när en faktura skrivs förbrukas numret. En återkallelse får inte nollställa serien.
CREATE FUNCTION gridex_production_settings.guard_self_billing_series_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
 IF (NEW.company_id,NEW.customer_id) IS DISTINCT FROM (OLD.company_id,OLD.customer_id)
    OR (CASE WHEN (NEW.prefix,NEW.first_number) IS DISTINCT FROM (OLD.prefix,OLD.first_number)
       THEN OLD.next_number<>OLD.first_number OR NEW.next_number<>NEW.first_number
       ELSE NEW.next_number<>OLD.next_number+1 END)
 THEN RAISE EXCEPTION 'self_billing_series_frozen'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_self_billing_series BEFORE UPDATE ON gridex_production_settings.self_billing_series
 FOR EACH ROW EXECUTE FUNCTION gridex_production_settings.guard_self_billing_series_v1();

CREATE FUNCTION public.ediel_save_self_billing_settings_v1(p_company_id uuid,p_actor_user_id uuid,p_settings jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE result uuid;
BEGIN
 IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN RAISE EXCEPTION 'self_billing_forbidden' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_settings) IS DISTINCT FROM 'object'
    OR EXISTS (SELECT FROM jsonb_object_keys(p_settings) k WHERE k NOT IN ('termsText','approvalMethod','approvalInstructions','objectionFrom','objectionDays','objectionInstructions'))
    OR (p_settings->>'approvalMethod' IN ('explicit','silent')) IS NOT TRUE
    OR EXISTS (SELECT FROM unnest(ARRAY['termsText','approvalInstructions']) k WHERE jsonb_typeof(p_settings->k) IS DISTINCT FROM 'string' OR btrim(p_settings->>k)='')
    OR (p_settings->>'approvalMethod'='explicit' AND (p_settings->>'objectionDays' IS NOT NULL
      OR p_settings->>'objectionInstructions' IS NOT NULL OR p_settings->>'objectionFrom' IS NOT NULL))
    OR (p_settings->>'approvalMethod'='silent'
      AND (p_settings->>'objectionFrom' IS DISTINCT FROM 'issuedOn'
        OR jsonb_typeof(p_settings->'objectionDays') IS DISTINCT FROM 'number' OR p_settings->>'objectionDays' !~ '^[1-9][0-9]*$'
        OR (p_settings->>'objectionDays')::numeric>2147483647
        OR jsonb_typeof(p_settings->'objectionInstructions') IS DISTINCT FROM 'string' OR btrim(p_settings->>'objectionInstructions')=''))
 THEN RAISE EXCEPTION 'self_billing_settings_invalid'; END IF;
 PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(p_company_id));
 INSERT INTO gridex_production_settings.self_billing_settings(company_id,created_by,terms)
 VALUES(p_company_id,p_actor_user_id,p_settings) RETURNING id INTO result;
 RETURN result;
END $$;

CREATE FUNCTION public.ediel_record_self_billing_agreement_v1(p_company_id uuid,p_actor_user_id uuid,p_customer_id uuid,p_agreement jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  result uuid; settings uuid; current_settings uuid; agreed date; start_number bigint; series_prefix text;
  decision text := p_agreement->>'choice';
  prior gridex_production_settings.self_billing_series%ROWTYPE;
BEGIN
 IF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.write') IS NOT TRUE
    OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'customers.read') IS NOT TRUE
 THEN RAISE EXCEPTION 'self_billing_forbidden' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(p_company_id));
 PERFORM FROM public.customers WHERE company_id=p_company_id AND id=p_customer_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'self_billing_customer_invalid'; END IF;
 IF (public.gridex_protected_customer_access_v1(p_company_id,p_actor_user_id,p_customer_id,'invoice') IN ('none','allowed')) IS NOT TRUE
 THEN RAISE EXCEPTION 'self_billing_forbidden' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_agreement) IS DISTINCT FROM 'object'
    OR EXISTS (SELECT FROM jsonb_object_keys(p_agreement) k WHERE k NOT IN
      ('choice','agreedOn','evidenceReference','settingsId','electronicConsent','prefix','firstNumber'))
    OR (decision IN ('accepted','own_invoice','revoked')) IS NOT TRUE
    OR jsonb_typeof(p_agreement->'evidenceReference') IS DISTINCT FROM 'string' OR btrim(p_agreement->>'evidenceReference')=''
    OR (p_agreement->>'agreedOn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') IS NOT TRUE
 THEN RAISE EXCEPTION 'self_billing_agreement_invalid'; END IF;
 BEGIN
   agreed := (p_agreement->>'agreedOn')::date;
   settings := (p_agreement->>'settingsId')::uuid;
   start_number := (p_agreement->>'firstNumber')::bigint;
 EXCEPTION WHEN data_exception THEN RAISE EXCEPTION 'self_billing_agreement_invalid'; END;
 IF agreed>gridex_production_settings.stockholm_day_v1(now())
    OR agreed < (SELECT a.agreed_on FROM gridex_production_settings.self_billing_agreements a
      WHERE a.company_id=p_company_id AND a.customer_id=p_customer_id ORDER BY a.seq DESC LIMIT 1)
 THEN RAISE EXCEPTION 'self_billing_agreement_invalid'; END IF;

 IF decision='accepted' THEN
   IF jsonb_typeof(p_agreement->'electronicConsent') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(p_agreement->'prefix') IS DISTINCT FROM 'string' OR btrim(p_agreement->>'prefix')=''
      OR jsonb_typeof(p_agreement->'firstNumber') IS DISTINCT FROM 'number' OR start_number NOT BETWEEN 1 AND 9007199254740991
   THEN RAISE EXCEPTION 'self_billing_agreement_invalid'; END IF;
   SELECT t.id INTO current_settings FROM gridex_production_settings.self_billing_settings t
    WHERE t.company_id=p_company_id ORDER BY t.seq DESC LIMIT 1;
   IF current_settings IS NULL OR current_settings IS DISTINCT FROM settings THEN RAISE EXCEPTION 'self_billing_settings_invalid'; END IF;
   series_prefix := btrim(p_agreement->>'prefix');
   SELECT * INTO prior FROM gridex_production_settings.self_billing_series
    WHERE company_id=p_company_id AND customer_id=p_customer_id FOR UPDATE;
   BEGIN
     IF prior.customer_id IS NULL THEN
       INSERT INTO gridex_production_settings.self_billing_series(company_id,customer_id,prefix,first_number,next_number)
        VALUES(p_company_id,p_customer_id,series_prefix,start_number,start_number);
     ELSIF (prior.prefix,prior.first_number) IS DISTINCT FROM (series_prefix,start_number) THEN
       UPDATE gridex_production_settings.self_billing_series SET prefix=series_prefix, first_number=start_number,next_number=start_number
        WHERE company_id=p_company_id AND customer_id=p_customer_id;
     END IF;
   EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'self_billing_prefix_taken'; END;
 ELSIF settings IS NOT NULL OR start_number IS NOT NULL OR p_agreement->>'prefix' IS NOT NULL OR p_agreement->>'electronicConsent' IS NOT NULL THEN
   RAISE EXCEPTION 'self_billing_agreement_invalid';
 END IF;
 INSERT INTO gridex_production_settings.self_billing_agreements(company_id,customer_id,created_by,settings_id,
   agreed_on,choice,evidence_reference,electronic_consent,prefix,first_number)
 VALUES(p_company_id,p_customer_id,p_actor_user_id,settings,agreed,decision,btrim(p_agreement->>'evidenceReference'),
   (p_agreement->>'electronicConsent')::boolean,series_prefix,start_number) RETURNING id INTO result;
 RETURN result;
END $$;

CREATE FUNCTION public.ediel_read_self_billing_v1(p_company_id uuid,p_actor_user_id uuid,p_customer_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE settings jsonb; agreement jsonb; series jsonb;
BEGIN
 IF p_customer_id IS NULL THEN
   IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN RAISE EXCEPTION 'self_billing_forbidden' USING ERRCODE='42501'; END IF;
 ELSE
   IF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'customers.read') IS NOT TRUE
    OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.write') IS NOT TRUE
   THEN RAISE EXCEPTION 'self_billing_forbidden' USING ERRCODE='42501'; END IF;
   IF NOT EXISTS (SELECT FROM public.customers WHERE company_id=p_company_id AND id=p_customer_id)
   THEN RAISE EXCEPTION 'self_billing_customer_invalid'; END IF;
 IF (public.gridex_protected_customer_access_v1(p_company_id,p_actor_user_id,p_customer_id,'invoice') IN ('none','allowed')) IS NOT TRUE
 THEN RAISE EXCEPTION 'self_billing_forbidden' USING ERRCODE='42501'; END IF;
   SELECT jsonb_build_object('id',a.id,'choice',a.choice,'settingsId',a.settings_id,'agreedOn',a.agreed_on,
     'electronicConsent',a.electronic_consent,'evidenceReference',a.evidence_reference,'prefix',a.prefix,'firstNumber',a.first_number)
   INTO agreement FROM gridex_production_settings.self_billing_agreements a
   WHERE a.company_id=p_company_id AND a.customer_id=p_customer_id ORDER BY a.seq DESC LIMIT 1;
   SELECT jsonb_build_object('prefix',s.prefix,'firstNumber',s.first_number,'used',s.next_number>s.first_number)
   INTO series FROM gridex_production_settings.self_billing_series s
   WHERE s.company_id=p_company_id AND s.customer_id=p_customer_id;
 END IF;
 SELECT t.terms||jsonb_build_object('id',t.id) INTO settings FROM gridex_production_settings.self_billing_settings t
 WHERE t.company_id=p_company_id ORDER BY t.seq DESC LIMIT 1;
 RETURN jsonb_build_object('settings',settings,'agreement',agreement,'series',series);
END $$;

-- Endast för dokumentets ägare. Ett återkallat avtal får inte användas genom att datera bakåt.
CREATE FUNCTION gridex_production_settings.self_billing_agreement_v1(p_company_id uuid,p_customer_id uuid,p_day date)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(gridex_production_settings.lock_key_v1(p_company_id));
 SELECT t.terms||jsonb_build_object('companyId',a.company_id,'customerId',a.customer_id,'agreementId',a.id,
    'settingsId',a.settings_id,'agreedOn',a.agreed_on,'electronicConsent',a.electronic_consent,
    'evidenceReference',a.evidence_reference,'prefix',a.prefix,'firstNumber',a.first_number)
 INTO result
 FROM (SELECT * FROM gridex_production_settings.self_billing_agreements
   WHERE company_id=p_company_id AND customer_id=p_customer_id ORDER BY seq DESC LIMIT 1) a
 JOIN gridex_production_settings.self_billing_settings t ON t.company_id=a.company_id AND t.id=a.settings_id
 JOIN gridex_production_settings.self_billing_series s ON s.company_id=a.company_id AND s.customer_id=a.customer_id
    AND s.prefix=a.prefix AND s.first_number=a.first_number
 WHERE a.choice='accepted' AND a.agreed_on<=p_day AND isfinite(p_day)
 FOR UPDATE OF s;
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION gridex_production_settings.guard_self_billing_series_v1(),
  gridex_production_settings.self_billing_agreement_v1(uuid,uuid,date)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ediel_read_self_billing_v1(uuid,uuid,uuid),
  public.ediel_save_self_billing_settings_v1(uuid,uuid,jsonb), public.ediel_record_self_billing_agreement_v1(uuid,uuid,uuid,jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_read_self_billing_v1(uuid,uuid,uuid),
  public.ediel_save_self_billing_settings_v1(uuid,uuid,jsonb), public.ediel_record_self_billing_agreement_v1(uuid,uuid,uuid,jsonb)
  TO service_role;
COMMIT;
