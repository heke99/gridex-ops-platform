-- NY.68, R5.18: nya avtal, uppsägningar och hävningar väntar när bolagets aktörstest för rollen inte är godkänt.
--
-- Bedömningen är den som redan finns: company_new_business_decision_v1 och inställningen enforcement_enabled.
-- Inget här slår på spärren. När den är av gör varje väg nedan samma sak som före migreringen.
--
-- 1. Spärren sitter på själva skrivningen: när ett kundavtal blir tecknat och när bolagets uppsägning sparas. En väg
--    som inte finns i dag kan därför inte gå runt den.
-- 2. De kända vägarna får inget fel. Begäran sparas i waiting_new_business, och en handläggare får en uppgift med skälet.
-- 3. När testet är godkänt, eller spärren stängs av, tecknas avtalet med det underlag som kunden godkände. En uppsägning
--    görs aldrig av systemet. Den blir i stället en uppgift att göra i dag, eftersom tiden och kundens besked är nya.
-- 4. Kundens ånger, uppsägning, flytt och byte spärras inte. De stänger den väntande begäran.
--
-- 5. Avslutar någon kundrelationen utan att ange kunden eller ett byte som orsak, stoppas det också i databasen.
--
-- Bedömningen 1.1 stoppar varje bolag utan godkänt test. Undantaget här är bara bolag som aldrig har varit i produktion:
-- ingen produktionsroll, ingen påslagen produktionsprofil, testmiljö i registret och aldrig aktiverat. En utgången roll eller
-- profil gör inte ett bolag till testmiljö. Fakturatestets egna testkunder är inga riktiga affärer.
SET lock_timeout = '10s';

CREATE TABLE gridex_ediel_readiness.waiting_new_business (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  customer_contract_id uuid NOT NULL REFERENCES public.customer_contracts(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('contract_sign','contract_terminate_by_company','contract_rescind_by_company')),
  channel text NOT NULL CHECK (channel IN ('online_link','website','import','handler')),
  -- waiting: aktörstestet är inte godkänt. ready: godkänt, en handläggare gör uppsägningen. needs_handler: gick inte att teckna.
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','ready','needs_handler','done','cancelled')),
  reason_code text NOT NULL,
  reason_text text NOT NULL,
  deadline_at timestamptz,
  request_key text NOT NULL,
  -- Underlaget för att teckna. Det kan innehålla personuppgifter och tas bort när begäran är klar.
  request jsonb,
  -- Vad webbansökan ska göra när avtalet är tecknat. Tas bort när det är gjort.
  continuation jsonb,
  contract_fingerprint text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  requested_by uuid,
  claimed_until timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  task_id uuid,
  finished_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT waiting_new_business_open_or_finished CHECK ((status IN ('done','cancelled')) = (finished_at IS NOT NULL)),
  CONSTRAINT waiting_new_business_finished_is_cleared CHECK (finished_at IS NULL OR request IS NULL)
);
CREATE UNIQUE INDEX waiting_new_business_one_open_uidx ON gridex_ediel_readiness.waiting_new_business (company_id, customer_contract_id, (action = 'contract_sign')) WHERE finished_at IS NULL;
CREATE INDEX waiting_new_business_contract_idx ON gridex_ediel_readiness.waiting_new_business (customer_contract_id, requested_at DESC);
CREATE INDEX waiting_new_business_due_idx ON gridex_ediel_readiness.waiting_new_business (requested_at) WHERE finished_at IS NULL OR continuation IS NOT NULL;
ALTER TABLE gridex_ediel_readiness.waiting_new_business ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_readiness.waiting_new_business FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_ediel_readiness.waiting_new_business FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE gridex_ediel_readiness.waiting_new_business IS 'NY.68: agreements and company terminations that wait for an approved actor test. Written only by functions. A row is never deleted when it is finished; its request data is.';

-- Har bolaget, eller har det haft, något i produktion? Minsta spår räcker. Meddelanden får produktion av companies.operating_environment,
-- så ett bolag vars meddelanden prövas som skarpa av 1.1 räknas aldrig som testmiljö här.
CREATE FUNCTION gridex_ediel_readiness.company_has_production_v1(p_company_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(SELECT FROM public.tenant_actor_roles t WHERE t.company_id=p_company_id AND t.environment='production')
  OR EXISTS(SELECT FROM public.tenant_ediel_profiles p WHERE p.company_id=p_company_id AND p.environment='production' AND p.is_enabled)
  OR EXISTS(SELECT FROM public.companies c WHERE c.id=p_company_id AND c.operating_environment='production')
  OR EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id=p_company_id AND (s.state IN ('live','paused') OR s.approved_at IS NOT NULL))
$$;

-- Skälet att vänta, eller null när åtgärden får göras. Null också för testmiljön och för fakturatestets kunder.
CREATE FUNCTION gridex_ediel_readiness.new_business_hold_v1(p_company_id uuid, p_customer_id uuid, p_action text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE d jsonb;
BEGIN
 IF NOT gridex_ediel_readiness.new_business_gate_enabled_v1() THEN RETURN NULL; END IF;
 IF NOT gridex_ediel_readiness.company_has_production_v1(p_company_id) THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM public.customers c WHERE c.id=p_customer_id AND c.company_id=p_company_id AND c.is_test_data AND btrim(c.source)='invoice_test_center') THEN RETURN NULL; END IF;
 -- En pågående ändring av samma bolag blir klar före prövningen. Ett ja gäller tills avtalet är sparat.
 PERFORM FROM public.ediel_agt_readiness r WHERE r.company_id=p_company_id FOR SHARE;
 d:=public.company_new_business_decision_v1(p_company_id,'supplier',p_action);
 RETURN CASE WHEN d->'proceed'='true'::jsonb THEN NULL ELSE d END;
END $$;

CREATE FUNCTION gridex_ediel_readiness.raise_new_business_hold_v1(p_hold jsonb) RETURNS void
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
 RAISE EXCEPTION USING ERRCODE='GX168',MESSAGE='ediel_new_business_stopped',DETAIL=p_hold::text,HINT=p_hold->>'message';
END $$;

-- Det kunden godkände. Ändras något av detta medan avtalet väntar får det inte tecknas av sig självt.
CREATE FUNCTION gridex_ediel_readiness.contract_fingerprint_v1(c public.customer_contracts) RETURNS text
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array(c.contract_price_snapshot_id,c.contract_publication_version_id,c.contract_product_version_id,c.price_plan_version_id,c.legal_bundle_version_id,
  c.contract_offer_id,c.public_contract_offer_id,c.offer_reference,c.price_snapshot,c.contract_type,c.energy_direction,c.fixed_price_ore_per_kwh,c.spot_markup_ore_per_kwh,c.variable_fee_ore_per_kwh,
  c.monthly_fee_sek,c.invoice_fee_sek,c.binding_months,c.notice_months,c.starts_at,c.requested_start_date,c.ends_at,c.customer_site_id,c.site_id)::text,'UTF8')),'hex')
$$;

-- Uppgiften som handläggaren ser. Den följer raden.
CREATE FUNCTION gridex_ediel_readiness.show_waiting_new_business_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE c public.customer_contracts%rowtype; v_title text; v_text text; v_name text; v_day text:=to_char(NEW.requested_at AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD HH24:MI'); v_status text; v_word text;
 -- Tecknat, men webbansökan har inte kunnat gå vidare.
 v_stuck boolean:=NEW.status='done' AND NEW.continuation IS NOT NULL AND NEW.last_error IS NOT NULL;
 v_error text:=CASE WHEN NEW.last_error='waiting_start_date_passed' THEN 'Kundens önskade startdag har passerat. Kunden måste bekräfta ett nytt datum. Ändra startdagen och skicka avtalet till kunden igen.'
  WHEN NEW.last_error='waiting_contract_changed' THEN 'Avtalet har ändrats sedan kunden godkände det.' WHEN NEW.last_error='signature_link_revoked' THEN 'Signeringslänken har ersatts eller dragits in.'
  WHEN NEW.last_error='waiting_application_incomplete' THEN 'Webbansökan sparades inte färdigt.' WHEN NEW.last_error IN ('signature_exact_locked_chain_invalid','exact_locked_contract_chain_invalid','contract_offer_not_available','contract_not_bound_to_exact_publication_chain') THEN 'Erbjudandet eller villkoren gäller inte längre.'
  ELSE 'Felkod: '||coalesce(NEW.last_error,'okänd') END;
BEGIN
 IF TG_OP='UPDATE' AND NEW.status=OLD.status AND NEW.reason_code=OLD.reason_code AND NEW.action=OLD.action AND NEW.requested_at=OLD.requested_at AND NEW.last_error IS NOT DISTINCT FROM OLD.last_error
  AND NEW.deadline_at IS NOT DISTINCT FROM OLD.deadline_at THEN RETURN NEW; END IF;
 SELECT * INTO c FROM public.customer_contracts x WHERE x.id=NEW.customer_contract_id AND x.company_id=NEW.company_id;
 v_name:=coalesce(nullif(btrim(c.contract_number),''),nullif(btrim(c.contract_name),''),NEW.customer_contract_id::text);
 v_word:=CASE NEW.action WHEN 'contract_rescind_by_company' THEN 'Hävningen' ELSE 'Uppsägningen' END;
 IF NEW.action='contract_sign' THEN
  v_title:=CASE NEW.status WHEN 'needs_handler' THEN 'Avtal som har väntat kunde inte tecknas' WHEN 'done' THEN 'Webbansökan fortsatte inte efter tecknat avtal' ELSE 'Avtal väntar på godkänt aktörstest' END;
  v_text:=CASE NEW.channel WHEN 'import' THEN format('Ett undertecknat avtal, %s, lades in %s.',v_name,v_day) ELSE format('Kunden godkände avtalet %s den %s.',v_name,v_day) END
   ||CASE NEW.status WHEN 'needs_handler' THEN ' Aktörstestet hindrar inte längre, men avtalet kunde inte tecknas. Kontrollera avtalet och kontakta kunden. '
      ||CASE WHEN NEW.last_error IN ('waiting_start_date_passed','waiting_contract_changed') THEN '' ELSE 'Systemet försöker igen varje timme. ' END||v_error
     WHEN 'done' THEN ' Avtalet är tecknat, men ansökan kunde inte gå vidare till leverantörsbytet. Systemet försöker igen. '||v_error
     ELSE ' Avtalet är inte tecknat. Skäl: '||NEW.reason_text||' Avtalet tecknas av sig självt när testet är godkänt. Kundens ånger tas emot som vanligt.' END;
 ELSE
  v_title:=CASE NEW.status WHEN 'ready' THEN v_word||' kan göras nu' ELSE v_word||' väntar på godkänt aktörstest' END;
  v_text:=format('%s av avtalet %s begärdes %s. Avtalet är inte uppsagt.',v_word,v_name,v_day)
   ||CASE NEW.status WHEN 'ready' THEN ' Aktörstestet hindrar inte längre. Pröva uppgifterna igen och registrera uppsägningen på kundkortet med dagens datum.' ELSE ' Skäl: '||NEW.reason_text||' När testet är godkänt får du en uppmaning att registrera den.' END;
 END IF;
 v_status:=CASE NEW.status WHEN 'waiting' THEN 'blocked' WHEN 'done' THEN CASE WHEN v_stuck THEN 'action_required' ELSE 'completed' END WHEN 'cancelled' THEN 'cancelled' ELSE 'action_required' END;
 IF NEW.task_id IS NULL THEN
  INSERT INTO public.customer_operation_tasks(company_id,customer_id,task_type,status,priority,title,description,due_at,created_by,updated_by,metadata)
  VALUES(NEW.company_id,NEW.customer_id,'waiting_new_business',v_status,'high',v_title,v_text,NEW.deadline_at,NEW.requested_by,NEW.requested_by,
   jsonb_build_object('createdBy','waiting_new_business','rule','NY.68','waitingId',NEW.id,'contractId',NEW.customer_contract_id,'customerId',NEW.customer_id))
  RETURNING id INTO NEW.task_id;
 END IF;
 UPDATE public.customer_operation_tasks t SET status=v_status,priority=CASE WHEN v_stuck OR NEW.status IN ('ready','needs_handler') THEN 'urgent' ELSE 'high' END,
  title=CASE WHEN NEW.finished_at IS NULL OR v_stuck THEN v_title ELSE t.title END,description=CASE WHEN NEW.finished_at IS NULL OR v_stuck THEN v_text ELSE t.description END,due_at=NEW.deadline_at,
  resolved_at=CASE WHEN v_stuck THEN NULL ELSE NEW.finished_at END,updated_at=clock_timestamp(),
  metadata=t.metadata||jsonb_build_object('waitingStatus',NEW.status,'action',NEW.action,'channel',NEW.channel,'reasonCode',NEW.reason_code,'reasonText',NEW.reason_text,'requestedAt',NEW.requested_at,'deadlineAt',NEW.deadline_at)
 WHERE t.id=NEW.task_id AND t.company_id=NEW.company_id;
 RETURN NEW;
END $$;
CREATE TRIGGER waiting_new_business_task BEFORE INSERT OR UPDATE ON gridex_ediel_readiness.waiting_new_business
 FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.show_waiting_new_business_v1();

-- Sparar begäran. Samma begäran två gånger ger samma rad. En ny begäran för samma avtal ersätter underlaget.
CREATE FUNCTION gridex_ediel_readiness.save_waiting_new_business_v1(p_company_id uuid,p_contract_id uuid,p_action text,p_channel text,p_hold jsonb,p_key text,p_request jsonb,p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE c public.customer_contracts%rowtype; w gridex_ediel_readiness.waiting_new_business%rowtype; v_print text;
BEGIN
 SELECT * INTO c FROM public.customer_contracts x WHERE x.id=p_contract_id AND x.company_id=p_company_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'waiting_new_business_contract_missing' USING ERRCODE='P0002'; END IF;
 v_print:=gridex_ediel_readiness.contract_fingerprint_v1(c);
 SELECT * INTO w FROM gridex_ediel_readiness.waiting_new_business x WHERE x.company_id=p_company_id AND x.customer_contract_id=p_contract_id
  AND (x.action='contract_sign')=(p_action='contract_sign') AND x.finished_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN
  INSERT INTO gridex_ediel_readiness.waiting_new_business(company_id,customer_id,customer_contract_id,action,channel,reason_code,reason_text,deadline_at,request_key,request,contract_fingerprint,requested_by)
  VALUES(p_company_id,c.customer_id,c.id,p_action,p_channel,p_hold->>'reasonCode',p_hold->>'message',(p_hold->>'deadlineAt')::timestamptz,p_key,p_request,v_print,p_actor) RETURNING * INTO w;
 ELSIF w.request_key<>p_key OR w.action<>p_action OR w.contract_fingerprint<>v_print OR w.status<>'waiting' THEN
  UPDATE gridex_ediel_readiness.waiting_new_business x SET action=p_action,channel=p_channel,status='waiting',reason_code=p_hold->>'reasonCode',reason_text=p_hold->>'message',
   deadline_at=(p_hold->>'deadlineAt')::timestamptz,continuation=CASE WHEN x.request_key=p_key THEN x.continuation END,request_key=p_key,request=p_request,contract_fingerprint=v_print,
   requested_at=clock_timestamp(),requested_by=p_actor,claimed_until=NULL,attempts=0,last_error=NULL,updated_at=clock_timestamp()
  WHERE x.id=w.id RETURNING * INTO w;
 END IF;
 RETURN jsonb_build_object('waiting',true,'waiting_id',w.id,'action',w.action,'requested_at',w.requested_at,'reason_code',w.reason_code,'reason',w.reason_text,'deadline_at',w.deadline_at,
  'company_id',w.company_id,'customer_id',w.customer_id,'contract_id',w.customer_contract_id,'status',c.status);
END $$;

-- 1. Spärren på skrivningen.
CREATE FUNCTION gridex_ediel_readiness.guard_contract_signing_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_hold jsonb;
BEGIN
 IF NEW.status IS NULL OR NEW.status NOT IN ('signed','active') THEN RETURN NEW; END IF;
 -- Ett avtal som redan är tecknat, eller som har varit det, är ingen ny affär.
 IF TG_OP='UPDATE' AND OLD.status NOT IN ('draft','pending_signature','signature_failed') THEN RETURN NEW; END IF;
 v_hold:=gridex_ediel_readiness.new_business_hold_v1(NEW.company_id,NEW.customer_id,'contract_sign');
 IF v_hold IS NOT NULL THEN PERFORM gridex_ediel_readiness.raise_new_business_hold_v1(v_hold); END IF;
 RETURN NEW;
END $$;
-- Sist av BEFORE-triggrarna, så att den ser det som sparas.
CREATE TRIGGER zzz_new_business_gate BEFORE INSERT OR UPDATE ON public.customer_contracts FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.guard_contract_signing_v1();

CREATE FUNCTION gridex_ediel_readiness.guard_company_termination_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_hold jsonb;
BEGIN
 v_hold:=gridex_ediel_readiness.new_business_hold_v1(NEW.company_id,NEW.customer_id,'contract_terminate_by_company');
 IF v_hold IS NOT NULL THEN PERFORM gridex_ediel_readiness.raise_new_business_hold_v1(v_hold); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER zzz_new_business_gate_insert BEFORE INSERT ON public.customer_contract_events FOR EACH ROW
 WHEN (NEW.event_type='supplier_termination_withdrawal') EXECUTE FUNCTION gridex_ediel_readiness.guard_company_termination_v1();
-- Ett avbrott som anges som bolagets eget. 'terminated' av bolaget kräver redan en registrerad uppsägning, och den stoppas ovan.
CREATE TRIGGER zzz_new_business_gate_cancel BEFORE INSERT ON public.customer_contract_events FOR EACH ROW
 WHEN (NEW.event_type='cancelled' AND NEW.metadata->>'ended_by'='supplier') EXECUTE FUNCTION gridex_ediel_readiness.guard_company_termination_v1();
CREATE TRIGGER zzz_new_business_gate_retype BEFORE UPDATE OF event_type ON public.customer_contract_events FOR EACH ROW
 WHEN (NEW.event_type='supplier_termination_withdrawal' AND OLD.event_type IS DISTINCT FROM NEW.event_type) EXECUTE FUNCTION gridex_ediel_readiness.guard_company_termination_v1();

-- 4. Raden stängs av det som faktiskt händer med avtalet, oavsett väg.
CREATE FUNCTION gridex_ediel_readiness.close_waiting_for_contract_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE w record; v_done boolean:=NEW.status IN ('signed','active');
BEGIN
 FOR w IN SELECT x.id,x.action,x.channel FROM gridex_ediel_readiness.waiting_new_business x WHERE x.company_id=NEW.company_id AND x.customer_contract_id=NEW.id AND x.finished_at IS NULL
   AND (NOT v_done OR x.action='contract_sign') FOR UPDATE LOOP
  UPDATE gridex_ediel_readiness.waiting_new_business x SET status=CASE WHEN v_done THEN 'done' ELSE 'cancelled' END,finished_at=clock_timestamp(),request=NULL,
   continuation=CASE WHEN v_done THEN x.continuation END,claimed_until=NULL,last_error=NULL,updated_at=clock_timestamp() WHERE x.id=w.id;
  IF NOT v_done AND w.action='contract_sign' AND w.channel='website' THEN
   -- Den som frågar efter ansökan ska inte få svaret att avtalet fortfarande väntar.
   UPDATE public.website_customer_applications a SET next_step='contract_cancelled',updated_at=now(),response_payload=coalesce(a.response_payload,'{}'::jsonb)
     ||jsonb_build_object('contract_status',NEW.status,'next_step','contract_cancelled','next_action',jsonb_build_object('code','contract_cancelled','message','Avtalet är avbrutet och tecknas inte.'))
    WHERE a.company_id=NEW.company_id AND a.contract_id=NEW.id AND a.next_step='waiting_company_approval';
  END IF;
 END LOOP;
 RETURN NULL;
END $$;
CREATE TRIGGER zzz_new_business_waiting_closed AFTER UPDATE ON public.customer_contracts FOR EACH ROW
 WHEN (NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('signed','active','terminated','cancelled','expired')) EXECUTE FUNCTION gridex_ediel_readiness.close_waiting_for_contract_v1();

CREATE FUNCTION gridex_ediel_readiness.close_waiting_for_termination_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 UPDATE gridex_ediel_readiness.waiting_new_business x SET status='done',finished_at=clock_timestamp(),request=NULL,continuation=NULL,claimed_until=NULL,updated_at=clock_timestamp()
  WHERE x.company_id=NEW.company_id AND x.customer_contract_id=NEW.customer_contract_id AND x.action<>'contract_sign' AND x.finished_at IS NULL;
 RETURN NULL;
END $$;
CREATE TRIGGER zzz_new_business_waiting_closed AFTER INSERT ON public.customer_contract_events FOR EACH ROW
 WHEN (NEW.event_type='supplier_termination_withdrawal') EXECUTE FUNCTION gridex_ediel_readiness.close_waiting_for_termination_v1();

-- 2. De kända vägarna. Den gamla funktionen gör alla sina prövningar först. Säger spärren nej rullas allt tillbaka och begäran sparas.
ALTER FUNCTION public.gridex_finalize_customer_contract_signature_v2(text,text,text,text,boolean,text[],text) RENAME TO gridex_finalize_signature_before_new_business_v1;
REVOKE ALL ON FUNCTION public.gridex_finalize_signature_before_new_business_v1(text,text,text,text,boolean,text[],text) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.gridex_finalize_customer_contract_signature_v2(p_token_hash text, p_signed_ip_hash text DEFAULT NULL::text, p_signed_user_agent text DEFAULT NULL::text, p_signer_ip text DEFAULT NULL::text, p_poa_accepted boolean DEFAULT false, p_poa_scopes text[] DEFAULT '{}'::text[], p_poa_terms_version text DEFAULT NULL::text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE r public.customer_contract_signature_requests%rowtype; v_hold text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='signature_service_role_required'; END IF;
 BEGIN
  RETURN public.gridex_finalize_signature_before_new_business_v1(p_token_hash,p_signed_ip_hash,p_signed_user_agent,p_signer_ip,p_poa_accepted,p_poa_scopes,p_poa_terms_version);
 EXCEPTION WHEN SQLSTATE 'GX168' THEN GET STACKED DIAGNOSTICS v_hold=PG_EXCEPTION_DETAIL;
 END;
 SELECT * INTO STRICT r FROM public.customer_contract_signature_requests x WHERE x.token_hash=p_token_hash;
 -- Kunden godkände i tid. Länken hålls öppen så att kunden kan läsa sidan medan avtalet väntar.
 UPDATE public.customer_contract_signature_requests x SET expires_at=greatest(x.expires_at,clock_timestamp()+interval '1 year') WHERE x.id=r.id AND x.company_id=r.company_id;
 RETURN gridex_ediel_readiness.save_waiting_new_business_v1(r.company_id,r.customer_contract_id,'contract_sign','online_link',v_hold::jsonb,r.id::text,
  jsonb_build_object('signatureRequestId',r.id,'ipHash',p_signed_ip_hash,'userAgent',left(p_signed_user_agent,1000),'signerIp',p_signer_ip,'poaAccepted',p_poa_accepted,'poaScopes',to_jsonb(p_poa_scopes),'poaTermsVersion',p_poa_terms_version),NULL)
  ||jsonb_build_object('request_id',r.id);
END $$;

ALTER FUNCTION public.gridex_finalize_website_contract_signature(uuid,uuid,uuid,uuid,text,timestamptz,jsonb,jsonb,jsonb,text,text,text) RENAME TO gridex_finalize_website_before_new_business_v1;
REVOKE ALL ON FUNCTION public.gridex_finalize_website_before_new_business_v1(uuid,uuid,uuid,uuid,text,timestamptz,jsonb,jsonb,jsonb,text,text,text) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.gridex_finalize_website_contract_signature(p_company_id uuid, p_contract_id uuid, p_application_id uuid, p_public_contract_offer_id uuid, p_offer_reference text, p_accepted_at timestamp with time zone, p_legal_versions jsonb, p_signature_snapshot jsonb, p_acceptance_evidence jsonb, p_signature_snapshot_sha256 text, p_signed_ip_hash text DEFAULT NULL::text, p_signed_user_agent text DEFAULT NULL::text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_hold text;
BEGIN
 BEGIN
  RETURN public.gridex_finalize_website_before_new_business_v1(p_company_id,p_contract_id,p_application_id,p_public_contract_offer_id,p_offer_reference,p_accepted_at,p_legal_versions,p_signature_snapshot,p_acceptance_evidence,
   p_signature_snapshot_sha256,p_signed_ip_hash,p_signed_user_agent);
 EXCEPTION WHEN SQLSTATE 'GX168' THEN GET STACKED DIAGNOSTICS v_hold=PG_EXCEPTION_DETAIL;
 END;
 RETURN gridex_ediel_readiness.save_waiting_new_business_v1(p_company_id,p_contract_id,'contract_sign','website',v_hold::jsonb,p_application_id::text,
  jsonb_build_object('applicationId',p_application_id,'offerId',p_public_contract_offer_id,'offerReference',p_offer_reference,'legalVersions',p_legal_versions,'signature',p_signature_snapshot,
   'evidence',p_acceptance_evidence,'signatureSha256',p_signature_snapshot_sha256,'ipHash',p_signed_ip_hash,'userAgent',left(p_signed_user_agent,1000)),NULL);
END $$;

ALTER FUNCTION public.gridex_record_supplier_termination_withdrawal_v3(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,text,date,text,date,text,text,uuid,text,boolean,date,text) RENAME TO gridex_record_supplier_termination_before_new_business_v1;
REVOKE ALL ON FUNCTION public.gridex_record_supplier_termination_before_new_business_v1(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,text,date,text,date,text,text,uuid,text,boolean,date,text) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.gridex_record_supplier_termination_withdrawal_v3(p_company_id uuid, p_customer_contract_id uuid, p_customer_id uuid, p_terminated_at timestamp with time zone, p_registered_at timestamp with time zone, p_due_at timestamp with time zone, p_rule_id text, p_edition_hash text, p_period_from date, p_period_mode text, p_supply_end_on date, p_note text, p_ground text, p_actor_user_id uuid, p_kind text, p_disconnection_requested boolean, p_disconnected_on date, p_disconnection_source text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_hold text;
BEGIN
 BEGIN
  RETURN public.gridex_record_supplier_termination_before_new_business_v1(p_company_id,p_customer_contract_id,p_customer_id,p_terminated_at,p_registered_at,p_due_at,p_rule_id,p_edition_hash,p_period_from,p_period_mode,
   p_supply_end_on,p_note,p_ground,p_actor_user_id,p_kind,p_disconnection_requested,p_disconnected_on,p_disconnection_source);
 EXCEPTION WHEN SQLSTATE 'GX168' THEN GET STACKED DIAGNOSTICS v_hold=PG_EXCEPTION_DETAIL;
 END;
 RETURN gridex_ediel_readiness.save_waiting_new_business_v1(p_company_id,p_customer_contract_id,CASE p_kind WHEN 'rescission' THEN 'contract_rescind_by_company' ELSE 'contract_terminate_by_company' END,'handler',
  v_hold::jsonb,concat_ws('|',p_kind,p_ground,p_supply_end_on),jsonb_build_object('kind',p_kind,'ground',p_ground,'supplyEndOn',p_supply_end_on,'note',p_note),p_actor_user_id)||jsonb_build_object('result','waiting');
END $$;

-- Ett undertecknat avtal som läggs in: dokumentet sparas som vanligt, men avtalet tecknas inte.
CREATE FUNCTION gridex_ediel_readiness.import_waits_v1(p_company_id uuid,p_customer_id uuid,p_contract_id uuid,p_document_id uuid,p_checksum text,p_actor uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_hold jsonb:=gridex_ediel_readiness.new_business_hold_v1(p_company_id,p_customer_id,'contract_sign');
BEGIN
 IF v_hold IS NULL THEN RETURN false; END IF;
 PERFORM gridex_ediel_readiness.save_waiting_new_business_v1(p_company_id,p_contract_id,'contract_sign','import',v_hold,p_document_id::text||'|'||p_checksum,jsonb_build_object('documentId',p_document_id),p_actor);
 RETURN true;
END $$;
CREATE FUNCTION gridex_ediel_readiness.contract_waits_v1(p_company_id uuid,p_contract_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(SELECT FROM gridex_ediel_readiness.waiting_new_business w WHERE w.company_id=p_company_id AND w.customer_contract_id=p_contract_id AND w.action='contract_sign' AND w.finished_at IS NULL)
$$;
DO $migration$
DECLARE f oid:=to_regprocedure('public.gridex_finalize_admin_imported_signed_agreement_v1()'); d text; anchor CONSTANT text:=$a$      message = 'admin_signed_contract_import_state_invalid';
  end if;
$a$;
 dated CONSTANT text:=$a$    v_accepted_at := coalesce(new.uploaded_at, v_imported_at);
  end if;
$a$;
BEGIN
 IF f IS NULL THEN RAISE EXCEPTION 'new_business_import_predecessor_required' USING ERRCODE='55000'; END IF;
 d:=pg_get_functiondef(f);
 IF length(d)-length(replace(d,anchor,''))<>length(anchor) OR length(d)-length(replace(d,dated,''))<>length(dated) OR position('import_waits_v1' IN d)>0 THEN RAISE EXCEPTION 'new_business_import_predecessor_required' USING ERRCODE='55000'; END IF;
 EXECUTE replace(replace(d,dated,dated||$n$
  -- Ett avtal som har väntat ingås nu. Kundens ångertid räknas från nu, inte från dagen på papperet. Den dagen finns kvar i underlaget.
  if gridex_ediel_readiness.contract_waits_v1(new.company_id, new.customer_contract_id) then
    v_accepted_at := v_imported_at;
  end if;
$n$),anchor,anchor||$n$
  -- NY.68: utan godkänt aktörstest väntar avtalet. Dokumentet är sparat och används när testet är godkänt.
  if gridex_ediel_readiness.import_waits_v1(new.company_id, new.customer_id, new.customer_contract_id, new.id, new.file_checksum, new.created_by) then
    return new;
  end if;
$n$);
END $migration$;

-- 5. Kundrelationen avslutas eller arkiveras. Databasen stoppar varje väg som inte säger att kunden eller ett byte är orsaken.
-- Den som får sluta säger det i samma transaktion, med inställningen gridex.customer_asked_to_end. Flytt sätter en annan status och prövas inte.
CREATE FUNCTION gridex_ediel_readiness.guard_customer_ending_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_hold jsonb;
BEGIN
 IF current_setting('gridex.customer_asked_to_end',true)=NEW.id::text OR NOT EXISTS(SELECT FROM public.customer_contracts c WHERE c.company_id=NEW.company_id AND c.customer_id=NEW.id AND c.status IN ('signed','active')) THEN RETURN NEW; END IF;
 v_hold:=gridex_ediel_readiness.new_business_hold_v1(NEW.company_id,NEW.id,'contract_terminate_by_company');
 IF v_hold IS NOT NULL THEN PERFORM gridex_ediel_readiness.raise_new_business_hold_v1(v_hold); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER zzz_new_business_gate BEFORE UPDATE OF status ON public.customers FOR EACH ROW
 WHEN (NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('terminated','archived')) EXECUTE FUNCTION gridex_ediel_readiness.guard_customer_ending_v1();

-- Kunden säger upp eller byter leverantör: samma avslut eller arkivering som annars, utan att vänta.
CREATE FUNCTION public.gridex_end_customer_on_request_v1(p_company_id uuid,p_customer_id uuid,p_actor_user_id uuid,p_ended_by text,p_mode text,p_reason text,p_move_out_date date DEFAULT NULL,p_note text DEFAULT NULL,p_create_follow_up_task boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_result jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='customer_lifecycle_service_role_required'; END IF;
 IF p_ended_by IS NULL OR p_ended_by NOT IN ('customer','switch') OR p_mode IS NULL OR p_mode NOT IN ('terminate','archive') THEN RAISE EXCEPTION 'customer_lifecycle_payload_invalid' USING ERRCODE='22023'; END IF;
 PERFORM set_config('gridex.customer_asked_to_end',p_customer_id::text,true);
 IF p_mode='archive' THEN v_result:=public.gridex_archive_customer_v1(p_company_id,p_customer_id,p_actor_user_id,p_reason);
 ELSE v_result:=public.gridex_close_customer_lifecycle_v1(p_company_id,p_customer_id,p_actor_user_id,'terminate',p_move_out_date,p_reason,p_note,p_create_follow_up_task); END IF;
 PERFORM set_config('gridex.customer_asked_to_end','',true);
 RETURN v_result;
END $$;

-- Beslut på kundkortet: kundens ånger tas alltid emot. Bolagets avslag eller avbrott av ett tecknat avtal väntar.
ALTER FUNCTION public.gridex_register_customer_lifecycle_decision_v1(uuid,uuid,uuid,text,text,uuid,timestamptz,text) RENAME TO gridex_register_customer_decision_before_new_business_v1;
REVOKE ALL ON FUNCTION public.gridex_register_customer_decision_before_new_business_v1(uuid,uuid,uuid,text,text,uuid,timestamptz,text) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.gridex_register_customer_lifecycle_decision_v1(p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_decision_type text, p_scope_type text, p_scope_id uuid, p_received_at timestamp with time zone, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_hold jsonb; v_result jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='lifecycle_decision_service_role_required'; END IF;
 IF p_decision_type='withdrawal' THEN PERFORM set_config('gridex.customer_asked_to_end',p_customer_id::text,true);
 ELSIF EXISTS(SELECT FROM public.customer_contracts c WHERE c.company_id=p_company_id AND c.customer_id=p_customer_id AND c.status IN ('signed','active') AND (p_scope_type IS DISTINCT FROM 'contract' OR c.id=p_scope_id)) THEN
  v_hold:=gridex_ediel_readiness.new_business_hold_v1(p_company_id,p_customer_id,'contract_terminate_by_company');
  IF v_hold IS NOT NULL THEN PERFORM gridex_ediel_readiness.raise_new_business_hold_v1(v_hold); END IF;
 END IF;
 v_result:=public.gridex_register_customer_decision_before_new_business_v1(p_company_id,p_customer_id,p_actor_user_id,p_decision_type,p_scope_type,p_scope_id,p_received_at,p_reason);
 PERFORM set_config('gridex.customer_asked_to_end','',true);
 RETURN v_result;
END $$;

-- Vad gäller för ett avtal? hold är skälet att vänta och null när åtgärden får göras. waiting är den sparade begäran.
CREATE FUNCTION public.gridex_new_business_wait_v1(p_company_id uuid,p_customer_id uuid,p_contract_id uuid,p_action text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 RETURN jsonb_build_object('hold',gridex_ediel_readiness.new_business_hold_v1(p_company_id,p_customer_id,p_action),
  'waiting',(SELECT jsonb_build_object('id',w.id,'status',w.status,'requestedAt',w.requested_at,'requestKey',w.request_key) FROM gridex_ediel_readiness.waiting_new_business w WHERE w.company_id=p_company_id AND w.customer_id=p_customer_id
    AND w.customer_contract_id=p_contract_id AND (w.action='contract_sign')=(p_action='contract_sign') AND w.finished_at IS NULL));
END $$;

-- Webbansökans fortsättning sparas efter begäran. Utan den tecknas inte avtalet av sig självt.
CREATE FUNCTION public.gridex_save_waiting_continuation_v1(p_company_id uuid,p_waiting_id uuid,p_continuation jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF jsonb_typeof(p_continuation) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'waiting_continuation_invalid' USING ERRCODE='22023'; END IF;
 UPDATE gridex_ediel_readiness.waiting_new_business w SET continuation=p_continuation,updated_at=clock_timestamp()
  WHERE w.id=p_waiting_id AND w.company_id=p_company_id AND w.channel='website' AND w.status<>'cancelled';
 RETURN FOUND;
END $$;
CREATE FUNCTION public.gridex_finish_waiting_continuation_v1(p_company_id uuid,p_waiting_id uuid,p_error text DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 UPDATE gridex_ediel_readiness.waiting_new_business w SET continuation=CASE WHEN p_error IS NOT NULL THEN w.continuation END,last_error=left(p_error,500),attempts=w.attempts+1,
  claimed_until=CASE WHEN p_error IS NOT NULL THEN clock_timestamp()+interval '1 hour' END,updated_at=clock_timestamp()
 WHERE w.id=p_waiting_id AND w.company_id=p_company_id AND w.status='done'
$$;

-- Begäranden att gå vidare med. Varje rad lånas ut en stund, så att två körningar inte tar samma.
CREATE FUNCTION public.gridex_claim_waiting_new_business_v1(p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_company uuid; v_left integer:=least(greatest(coalesce(p_limit,20),1),100); v_rows jsonb; v_all jsonb:='[]';
BEGIN
 FOR v_company IN SELECT w.company_id FROM gridex_ediel_readiness.waiting_new_business w WHERE (w.status IN ('waiting','needs_handler') OR w.status='done' AND w.continuation IS NOT NULL)
   AND (w.claimed_until IS NULL OR w.claimed_until<clock_timestamp()) GROUP BY 1 ORDER BY min(w.requested_at) LOOP
  EXIT WHEN v_left<=0;
  WITH held AS MATERIALIZED (SELECT gridex_ediel_readiness.new_business_hold_v1(v_company,NULL,'contract_sign') IS NOT NULL AS held),
  due AS (SELECT w.id FROM gridex_ediel_readiness.waiting_new_business w,held h WHERE w.company_id=v_company AND (w.claimed_until IS NULL OR w.claimed_until<clock_timestamp())
    AND (w.status='done' AND w.continuation IS NOT NULL OR w.status IN ('waiting','needs_handler') AND NOT h.held
     -- En ansökan som just sparas får bli klar först.
     AND (w.channel<>'website' OR w.continuation IS NOT NULL OR w.requested_at<clock_timestamp()-interval '15 minutes'))
    ORDER BY w.requested_at,w.id LIMIT v_left FOR UPDATE OF w SKIP LOCKED),
  taken AS (UPDATE gridex_ediel_readiness.waiting_new_business w SET claimed_until=clock_timestamp()+interval '5 minutes' FROM due WHERE w.id=due.id RETURNING w.id,w.company_id,w.requested_at)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.id,'companyId',t.company_id) ORDER BY t.requested_at,t.id),'[]') INTO v_rows FROM taken t;
  v_all:=v_all||v_rows; v_left:=v_left-jsonb_array_length(v_rows);
 END LOOP;
 RETURN v_all;
END $$;

-- 3. Går vidare med en begäran. Avtalet tecknas av samma funktion som annars, med alla dess prövningar, vid tidpunkten nu.
CREATE FUNCTION public.gridex_release_waiting_new_business_v1(p_company_id uuid,p_waiting_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE w gridex_ediel_readiness.waiting_new_business%rowtype; c public.customer_contracts%rowtype; v_hold jsonb; q jsonb; v_result jsonb:='{}'; v_error text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='signature_service_role_required'; END IF;
 SELECT * INTO w FROM gridex_ediel_readiness.waiting_new_business x WHERE x.id=p_waiting_id AND x.company_id=p_company_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'waiting_new_business_missing' USING ERRCODE='P0002'; END IF;
 -- Samma låsordning som signeringen: bolaget, avtalet och sist begäran.
 PERFORM FROM public.companies x WHERE x.id=p_company_id FOR SHARE;
 SELECT * INTO c FROM public.customer_contracts x WHERE x.id=w.customer_contract_id AND x.company_id=p_company_id FOR UPDATE;
 SELECT * INTO STRICT w FROM gridex_ediel_readiness.waiting_new_business x WHERE x.id=p_waiting_id AND x.company_id=p_company_id FOR UPDATE;
 IF w.status IN ('waiting','needs_handler') THEN
  v_hold:=gridex_ediel_readiness.new_business_hold_v1(p_company_id,w.customer_id,w.action);
  IF v_hold IS NOT NULL THEN
   UPDATE gridex_ediel_readiness.waiting_new_business x SET status='waiting',reason_code=v_hold->>'reasonCode',reason_text=v_hold->>'message',deadline_at=(v_hold->>'deadlineAt')::timestamptz,
    claimed_until=NULL,last_error=NULL,updated_at=clock_timestamp() WHERE x.id=w.id;
   RETURN jsonb_build_object('status','waiting');
  ELSIF w.action<>'contract_sign' THEN
   UPDATE gridex_ediel_readiness.waiting_new_business x SET status='ready',claimed_until=NULL,updated_at=clock_timestamp() WHERE x.id=w.id;
   RETURN jsonb_build_object('status','ready');
  END IF;
  q:=w.request;
  BEGIN
   -- Kunden valde en startdag som inte längre går att hålla. Kunden får välja en ny. Avtal utan vald dag startar så snart det går.
   IF coalesce(c.requested_start_date,c.starts_at)<(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date THEN RAISE EXCEPTION 'waiting_start_date_passed' USING ERRCODE='23514'; END IF;
   IF gridex_ediel_readiness.contract_fingerprint_v1(c)<>w.contract_fingerprint THEN RAISE EXCEPTION 'waiting_contract_changed' USING ERRCODE='23514'; END IF;
   CASE w.channel
   WHEN 'online_link' THEN
    UPDATE public.customer_contract_signature_requests x SET expires_at=greatest(x.expires_at,clock_timestamp()+interval '1 hour') WHERE x.id=(q->>'signatureRequestId')::uuid AND x.company_id=p_company_id;
    SELECT public.gridex_finalize_signature_before_new_business_v1(x.token_hash,q->>'ipHash',q->>'userAgent',q->>'signerIp',(q->>'poaAccepted')::boolean,
      ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(q->'poaScopes')='array' THEN q->'poaScopes' ELSE '[]' END)),q->>'poaTermsVersion')
     INTO STRICT v_result FROM public.customer_contract_signature_requests x WHERE x.id=(q->>'signatureRequestId')::uuid AND x.company_id=p_company_id AND x.customer_contract_id=c.id;
   WHEN 'website' THEN
    IF w.continuation IS NULL THEN RAISE EXCEPTION 'waiting_application_incomplete' USING ERRCODE='23514'; END IF;
    -- Avtalet ingås nu, så ångerfristen räknas från nu. Kundens klick finns kvar i signaturunderlaget.
    v_result:=public.gridex_finalize_website_before_new_business_v1(p_company_id,c.id,(q->>'applicationId')::uuid,(q->>'offerId')::uuid,q->>'offerReference',date_trunc('milliseconds',clock_timestamp()),q->'legalVersions',q->'signature',q->'evidence',
     q->>'signatureSha256',q->>'ipHash',q->>'userAgent');
   WHEN 'import' THEN
    UPDATE public.customer_authorization_documents x SET metadata=x.metadata WHERE x.id=(q->>'documentId')::uuid AND x.company_id=p_company_id AND x.customer_contract_id=c.id;
   END CASE;
   IF NOT EXISTS(SELECT FROM public.customer_contracts x WHERE x.id=c.id AND x.company_id=p_company_id AND x.status IN ('signed','active')) THEN RAISE EXCEPTION 'waiting_contract_not_signed' USING ERRCODE='23514'; END IF;
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_error=MESSAGE_TEXT;
  END;
  IF v_error IS NOT NULL THEN
   UPDATE gridex_ediel_readiness.waiting_new_business x SET status='needs_handler',attempts=x.attempts+1,last_error=left(v_error,500),claimed_until=clock_timestamp()+interval '1 hour',updated_at=clock_timestamp() WHERE x.id=w.id;
   RETURN jsonb_build_object('status','needs_handler','error',v_error);
  END IF;
  UPDATE gridex_ediel_readiness.waiting_new_business x SET continuation=x.continuation||jsonb_build_object('signature',v_result) WHERE x.id=w.id AND x.continuation IS NOT NULL;
  SELECT * INTO STRICT w FROM gridex_ediel_readiness.waiting_new_business x WHERE x.id=p_waiting_id;
 END IF;
 RETURN jsonb_build_object('status',w.status,'channel',w.channel,'contractId',w.customer_contract_id,'customerId',w.customer_id,'continuation',w.continuation);
END $$;

DO $grants$
DECLARE f regprocedure;
BEGIN
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='gridex_ediel_readiness' AND p.proname IN ('new_business_hold_v1','raise_new_business_hold_v1','contract_fingerprint_v1',
   'show_waiting_new_business_v1','save_waiting_new_business_v1','guard_contract_signing_v1','guard_company_termination_v1','close_waiting_for_contract_v1','close_waiting_for_termination_v1','import_waits_v1',
   'company_has_production_v1','contract_waits_v1','guard_customer_ending_v1') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role',f);
 END LOOP;
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND (p.proname IN ('gridex_new_business_wait_v1','gridex_save_waiting_continuation_v1','gridex_finish_waiting_continuation_v1',
   'gridex_claim_waiting_new_business_v1','gridex_release_waiting_new_business_v1','gridex_record_supplier_termination_withdrawal_v3','gridex_finalize_customer_contract_signature_v2',
   'gridex_end_customer_on_request_v1','gridex_register_customer_lifecycle_decision_v1')
   OR p.proname='gridex_finalize_website_contract_signature' AND p.pronargs=12) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated',f);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f);
 END LOOP;
END $grants$;
