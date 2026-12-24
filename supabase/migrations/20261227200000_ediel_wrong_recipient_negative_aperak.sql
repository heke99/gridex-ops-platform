-- SV.11, F01, B.Q22, R5.01, PV.01: ett PRODAT nådde rätt adress (UNB) men den juridiska mottagaren
-- (NAD+DO, fält 208) är en annan aktör. Då ska adressens ägare svara med negativt APERAK.
-- KQ4, KQ7, IN.01: även utan begärd kvittens och inom kvittensfristen.
-- IN.10, VA10: är det oklart vilket av våra bolag som avses är det inte fel mottagare. Då blir det ett ärende.
--
-- Databasen prövar själv att mottagaren inte finns hos något bolag och att adressen har en ägare.
-- Felkoden, fältet och läget läses ur regelutgåvan (PRODAT-MOTT-208-FEL-MOTTAGARE). Så länge regeln
-- inte är aktiv i utgåvan skapas inget svar.

DO $pin$
DECLARE expected record; actual text;
BEGIN
  FOR expected IN SELECT * FROM (VALUES
    ('gridex_ediel_common_header.assert_ack_v1(public.ediel_messages,jsonb)', '9839bf48ebaac650a60f83d947e5d9fd', '5283fb1126d66a9bf4192cd9b397fd22'),
    ('gridex_ediel_common_header.require_current_scope_v1(jsonb)', 'b6774ff1e5772b44f9715c04b6cceb39', '3d672ecdef79e651b435e44b8e8f6f1d'),
    ('gridex_unattributed_intake.selection_v1(public.inbound_ediel_parse_results)', 'edf503c6770c6ab965f356c608cf69db', 'd26c524f539d69072882fb01036f2b58'),
    ('public.gridex_ops_alarm_mail_queue_v1()', 'a73ea59401abca0150948ad6e171ecb6', '96fc2be2a7c7f2005bd02610bb01deb1'),
    ('public.gridex_notify_unattributed_ediel_original_v1()', '6e4a85e4db2484c2992c2aed195485ad', 'f02c60ad1d559ec3579a47dc8d5a2c07')
  ) v(routine, before_md5, after_md5) LOOP
    SELECT md5(prosrc) INTO actual FROM pg_catalog.pg_proc WHERE oid = expected.routine::regprocedure;
    IF actual IS DISTINCT FROM expected.before_md5 AND actual IS DISTINCT FROM expected.after_md5 THEN
      RAISE EXCEPTION 'ediel_wrong_recipient_prerequisite_changed:%:%', expected.routine, actual USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$pin$;

-- Den juridiska mottagaren i meddelandets huvud. NULL när den saknas eller är tvetydig.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.prodat_receiver_v1(p_raw text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE tokens jsonb; first_detail integer; receivers jsonb;
BEGIN
  IF nullif(p_raw, '') IS NULL OR octet_length(p_raw) > 262144 THEN RETURN NULL; END IF;
  BEGIN tokens := gridex_utilts_binding.wire_tokens_v1(p_raw); EXCEPTION WHEN OTHERS THEN RETURN NULL; END;
  IF (SELECT count(*) FROM jsonb_array_elements(tokens) t WHERE t ->> 'tag' = 'UNH') IS DISTINCT FROM 1
    OR (SELECT t #>> '{elements,2,0}' FROM jsonb_array_elements(tokens) t WHERE t ->> 'tag' = 'UNH') IS DISTINCT FROM 'PRODAT' THEN RETURN NULL; END IF;
  SELECT min((t ->> 'index')::integer) INTO first_detail FROM jsonb_array_elements(tokens) t WHERE t ->> 'tag' IN ('LIN', 'UNT', 'UNZ');
  SELECT jsonb_agg(t -> 'elements') INTO receivers FROM jsonb_array_elements(tokens) t
   WHERE t ->> 'tag' = 'NAD' AND t #>> '{elements,1,0}' = 'DO' AND (t ->> 'index')::integer < first_detail;
  IF jsonb_array_length(receivers) IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
  RETURN receivers -> 0;
END
$$;

-- Samma organisationsnummer, även när det ena är skrivet med sekelsiffror eller som momsnummer.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.same_org_number_v1(p_left text, p_right text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT coalesce(length(l) >= 10 AND length(r) >= 10 AND (strpos(l, r) > 0 OR strpos(r, l) > 0), false)
    FROM (SELECT public.gridex_normalize_org_number(p_left) l, public.gridex_normalize_org_number(p_right) r) x
$$;

-- Ett id som något av våra bolag har, har haft eller ska få räknas som vårt. Det gäller också när aktörsregistret
-- visar bolagets egen aktör, ett av våra organisationsnummer eller ett ombud för något av bolagen, oavsett om
-- uppgiften gäller i dag. Hellre ett ärende än ett felaktigt negativt svar.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.own_party_v1(p_ediel_id text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT EXISTS (SELECT FROM public.tenant_actor_identifiers i WHERE btrim(i.identifier_value) = p_ediel_id)
    OR EXISTS (SELECT FROM public.companies c WHERE p_ediel_id IN (btrim(c.ediel_id), btrim(c.production_ediel_id), btrim(c.test_ediel_id)))
    OR EXISTS (SELECT FROM public.ediel_actor_settings a WHERE p_ediel_id IN (btrim(a.actor_ediel_id), btrim(a.ediel_id)))
    OR EXISTS (SELECT FROM public.ediel_configuration_snapshots s WHERE p_ediel_id IN (btrim(s.test_ediel_id), btrim(s.production_ediel_id)))
    OR EXISTS (SELECT FROM public.ediel_agt_readiness r WHERE p_ediel_id = btrim(r.portal_legal_ediel_id))
    OR EXISTS (SELECT FROM public.ediel_route_profiles p WHERE p_ediel_id = btrim(p.own_ediel_id))
    OR EXISTS (SELECT FROM public.platform_actor_identifiers i LEFT JOIN public.platform_market_actors a ON a.id = i.actor_id
      WHERE btrim(i.identifier_value) = p_ediel_id AND (
        EXISTS (SELECT FROM public.tenant_actor_identifiers t WHERE t.actor_id = i.actor_id)
        OR EXISTS (SELECT FROM public.tenant_actor_roles t WHERE t.actor_id = i.actor_id)
        OR EXISTS (SELECT FROM public.companies c WHERE gridex_unattributed_intake.same_org_number_v1(c.org_number, a.org_number)
          OR gridex_unattributed_intake.same_org_number_v1(c.organization_number, a.org_number))
        OR EXISTS (SELECT FROM public.tenant_counterparty_relations r LEFT JOIN public.platform_market_actors agent ON agent.id = r.counterparty_actor_id
          WHERE r.relation_type = 'ediel_transport_agent' AND (r.counterparty_actor_id = i.actor_id OR gridex_unattributed_intake.same_org_number_v1(agent.org_number, a.org_number)))))
$$;

-- Mejlets text när delarna är kodade eller när hela mejlet är krypterat. Klartexten till ett krypterat
-- mejl godtas bara från mottagningens egen dekryptering, bunden till hashen av mejlets sparade byte.
-- Tom text betyder att mejlet inte kan styrkas.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.encoded_wire_view_v1(m public.inbound_email_messages, p_wire text) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE source text := m.raw_email; plain text[]; part text; split integer; head text; body text; encoding text; bytes bytea; view text; decoded text; result text := '';
BEGIN
  IF source ~* 'multipart/(encrypted|signed)' THEN RETURN ''; END IF;
  IF source ~* 'application/(x-)?pkcs7' THEN
    SELECT array_agg(a.raw_text) INTO plain FROM public.inbound_email_attachments a
     WHERE a.inbound_email_message_id = m.id AND a.filename = 'smime.p7m' AND a.mime_type = 'application/pkcs7-mime' AND nullif(a.raw_text, '') IS NOT NULL
       AND a.metadata ->> 'securityStatus' = 'decrypted' AND nullif(a.metadata ->> 'matchedCertificateId', '') IS NOT NULL
       AND a.metadata ->> 'encryptedPayloadRef' = 'inbound-smime://' || left(gridex_unattributed_intake.sha_v1(m.raw_email), 32);
    IF cardinality(plain) IS DISTINCT FROM 1 THEN RETURN ''; END IF;
    source := plain[1];
    IF source ~* '(application/(x-)?pkcs7|multipart/(encrypted|signed))' THEN RETURN ''; END IF;
  END IF;
  FOREACH part IN ARRAY regexp_split_to_array(replace(source, E'\r\n', E'\n'), E'(?:^|\\n)--[^\\n]*') LOOP
    -- Delen efter en gränsrad börjar med radbrytning och sedan rubrikerna.
    part := ltrim(part, E'\n');
    split := strpos(part, E'\n\n');
    head := CASE WHEN split > 0 THEN left(part, split) ELSE '' END;
    body := CASE WHEN split > 0 THEN substr(part, split + 2) ELSE part END;
    encoding := lower(substring(head FROM '(?i)content-transfer-encoding:[ \t]*([a-z0-9-]+)'));
    IF encoding IS NULL OR encoding NOT IN ('base64', 'quoted-printable') THEN
      view := gridex_unattributed_intake.wire_view_v1(part);
    ELSE
      BEGIN
        IF encoding = 'base64' THEN bytes := decode(regexp_replace(body, '\s', '', 'g'), 'base64');
        ELSE
          body := regexp_replace(regexp_replace(body, '[ \t]+(?=\n)', '', 'g'), '=\n', '', 'g');
          -- Tecken utanför ASCII får inte förekomma okodade i quoted-printable.
          IF body ~ '[^\x01-\x7f]' OR body ~ '=(?![0-9A-Fa-f]{2})' THEN RETURN ''; END IF;
          SELECT string_agg(CASE WHEN x.piece[1] ~ '^=[0-9A-Fa-f]{2}$' THEN decode(substr(x.piece[1], 2), 'hex') ELSE convert_to(x.piece[1], 'UTF8') END, ''::bytea ORDER BY x.n)
            INTO bytes FROM regexp_matches(body, '(=[0-9A-Fa-f]{2}|[^=]+)', 'g') WITH ORDINALITY x(piece, n);
        END IF;
      EXCEPTION WHEN data_exception THEN RETURN ''; END;
      -- Teckenuppsättningen följer den läsning som tolkningen redan sparat, men byten är mejlets egna.
      view := '';
      IF position('\x00'::bytea IN coalesce(bytes, ''::bytea)) = 0 THEN
        decoded := NULL;
        BEGIN decoded := gridex_unattributed_intake.wire_view_v1(convert_from(coalesce(bytes, ''::bytea), 'UTF8'));
        EXCEPTION WHEN data_exception THEN NULL; END;
        -- Ren ASCII är lika i båda. Annars gäller UTF-8 bara när det är den läsning som har sparats.
        IF decoded IS NOT NULL AND (decoded !~ '[^\x01-\x7f]' OR strpos(decoded, p_wire) > 0) THEN view := decoded;
        ELSE view := gridex_unattributed_intake.wire_view_v1(convert_from(bytes, 'LATIN1')); END IF;
      END IF;
    END IF;
    result := result || E'\x01' || coalesce(view, '');
  END LOOP;
  RETURN result;
END
$$;

-- Befintliga funktioner byts bara på de ställen som gäller. Resten av texten är oförändrad.
DO $patch$
DECLARE
  change record; definition text; patched text;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('gridex_unattributed_intake.selection_v1(public.inbound_ediel_parse_results)',
     $a$  OR m.raw_email ~* '(content-transfer-encoding:[ \t]*(base64|quoted-printable)|application/(x-)?pkcs7|multipart/(encrypted|signed))'
$a$, ''),
    ('gridex_unattributed_intake.selection_v1(public.inbound_ediel_parse_results)',
     $a$raw_view:=gridex_unattributed_intake.wire_view_v1(m.raw_email);$a$,
     $b$raw_view:=CASE WHEN m.raw_email ~* '(content-transfer-encoding:[ \t]*(base64|quoted-printable)|application/(x-)?pkcs7|multipart/(encrypted|signed))'
  THEN coalesce(gridex_unattributed_intake.encoded_wire_view_v1(m,wire),'') ELSE gridex_unattributed_intake.wire_view_v1(m.raw_email) END;$b$),
    -- Larmmejlet säger vad som gäller i stället för att någon ska avgöra vem meddelandet är till.
    ('public.gridex_ops_alarm_mail_queue_v1()',
     $a$= 'mandate_missing' THEN 'mandate_missing' ELSE 'party_unclear' END$a$,
     $b$= 'mandate_missing' THEN 'mandate_missing' WHEN i.extracted_identifiers #>> '{responseRisk,cause}' = 'wrong_recipient' THEN 'wrong_recipient' ELSE 'party_unclear' END$b$),
    ('gridex_ediel_common_header.assert_ack_v1(public.ediel_messages,jsonb)',
     $a$jsonb_build_array(e#>>'{field202,ercCode}','','260')$a$, $b$jsonb_build_array(coalesce(e->'negativeField',e->'field202')->>'ercCode','','260')$b$),
    ('gridex_ediel_common_header.assert_ack_v1(public.ediel_messages,jsonb)',
     $a$'["202","","260"]'::jsonb$a$, $b$jsonb_build_array(coalesce(e->'negativeField',e->'field202')->>'fieldCode','','260')$b$),
    ('gridex_ediel_common_header.assert_ack_v1(public.ediel_messages,jsonb)',
     $a$jsonb_build_array(e#>>'{field202,text}')$a$, $b$jsonb_build_array(coalesce(e->'negativeField',e->'field202')->>'text')$b$),
    ('gridex_ediel_common_header.require_current_scope_v1(jsonb)',
     $a$observed timestamptz:=clock_timestamp();BEGIN
$a$, $b$observed timestamptz:=clock_timestamp();BEGIN
 -- Fel mottagare: id:t får fortfarande inte finnas hos något bolag, och svaret ges av adressens ägare.
 IF e->>'basis'='legal_receiver_unknown' THEN
  SELECT evidence INTO technical FROM gridex_ediel_technical_ack.sources WHERE source_message_id=(e->>'sourceMessageId')::uuid;
  IF technical->>'companyId' IS DISTINCT FROM e->>'companyId' OR gridex_unattributed_intake.own_party_v1(e#>>'{identities,legalReceiver,id}') THEN
   RAISE EXCEPTION 'ediel_common_header_current_identity_unavailable';END IF;
  PERFORM gridex_ediel_technical_ack.require_current_endpoint_v1(technical);RETURN;
 END IF;
$b$)
  ) v(routine, old_text, new_text) LOOP
    definition := pg_get_functiondef(change.routine::regprocedure);
    IF change.new_text <> '' AND strpos(definition, change.new_text) > 0 THEN CONTINUE; END IF;
    IF strpos(definition, change.old_text) = 0 THEN
      IF change.new_text = '' THEN CONTINUE; END IF;
      RAISE EXCEPTION 'ediel_wrong_recipient_patch_target_missing:%', change.routine USING ERRCODE = '55000';
    END IF;
    patched := replace(definition, change.old_text, change.new_text);
    EXECUTE patched;
  END LOOP;
END
$patch$;

-- Beslutet: ett svar per original. Nyckeln är originalets id och raden kan inte ändras.
CREATE OR REPLACE FUNCTION public.ediel_decide_prodat_wrong_recipient_v1(p_source_message_id uuid, p_actor_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  rule_id constant text := 'PRODAT-MOTT-208-FEL-MOTTAGARE';
  intake jsonb; m public.ediel_messages%rowtype; existing gridex_ediel_common_header.sources%rowtype;
  company uuid; rule jsonb; period jsonb; field text; code text; day date; edition jsonb; guide jsonb; pack public.ediel_rule_packs%rowtype; pack_sources jsonb;
  tokens jsonb; first_detail integer; unh jsonb; sender jsonb; receiver jsonb; u jsonb; receiver_id text; hash text; observed timestamptz := clock_timestamp(); evidence jsonb;
BEGIN
  PERFORM gridex_unattributed_intake.require_service_v1();
  -- Obruten kedja, exakt en ägare till adressen och en behörig användare hos den ägaren.
  intake := gridex_unattributed_intake.receipt_v1(p_source_message_id, p_actor_user_id);
  SELECT * INTO m FROM public.ediel_messages WHERE id = p_source_message_id FOR SHARE;
  IF intake IS NULL OR m.id IS NULL OR m.company_id IS NOT NULL OR m.message_received_at IS NULL OR m.message_family IS DISTINCT FROM 'PRODAT' THEN
    RETURN jsonb_build_object('status', 'not_applicable', 'reason', 'technical_original_required');
  END IF;
  company := (intake ->> 'technicalCompanyId')::uuid;
  LOCK TABLE public.tenant_actor_identifiers IN SHARE MODE;
  PERFORM gridex_ediel_technical_ack.require_current_endpoint_v1(s.evidence) FROM gridex_ediel_technical_ack.sources s WHERE s.source_message_id = m.id;
  PERFORM pg_advisory_xact_lock(hashtextextended('ediel_wrong_recipient:' || m.id::text, 0));

  SELECT * INTO existing FROM gridex_ediel_common_header.sources WHERE source_message_id = m.id;
  IF existing.source_message_id IS NOT NULL THEN
    IF existing.status = 'ready' AND existing.company_id = company AND existing.evidence ->> 'basis' = 'legal_receiver_unknown' THEN
      RETURN jsonb_build_object('status', 'decided', 'companyId', company, 'negativeField', existing.evidence -> 'negativeField');
    END IF;
    RETURN jsonb_build_object('status', 'held', 'reason', 'other_header_error');
  END IF;

  receiver := gridex_unattributed_intake.prodat_receiver_v1(m.raw_payload);
  receiver_id := receiver #>> '{2,0}';
  u := gridex_ediel_technical_ack.envelope(m.raw_payload);
  IF receiver_id IS NULL OR receiver_id !~ '^([0-9]{5}|[0-9]{13})$' OR u IS NULL THEN RETURN jsonb_build_object('status', 'held', 'reason', 'legal_receiver_unclear'); END IF;
  -- IN.10: ett id som är, har varit eller ska bli vårt är inte fel mottagare. Inte heller adressens eget id.
  IF gridex_unattributed_intake.own_party_v1(receiver_id) OR receiver_id = u #>> '{receiver,0}' THEN
    RETURN jsonb_build_object('status', 'held', 'reason', 'own_party');
  END IF;

  day := (m.message_received_at AT TIME ZONE 'Europe/Stockholm')::date;
  rule := gridex_ediel_rules.current_edition() -> 'regler' -> rule_id;
  SELECT p.value INTO period FROM jsonb_array_elements(rule -> 'perioder') WITH ORDINALITY p(value, n)
   WHERE (p.value ->> 'giltigFran' IS NULL OR (p.value ->> 'giltigFran')::date <= day) AND (p.value ->> 'giltigTill' IS NULL OR day <= (p.value ->> 'giltigTill')::date)
   ORDER BY p.n LIMIT 1;
  field := period #>> '{params,falt}'; code := rule #>> '{vidFel,kod}';
  IF period ->> 'lage' IS DISTINCT FROM 'aktiv' OR rule #>> '{vidFel,typ}' IS DISTINCT FROM 'ERC' OR code IS NULL OR field IS NULL THEN
    RETURN jsonb_build_object('status', 'held', 'reason', 'rule_not_active');
  END IF;

  -- Svaret följer den anvisning som gällde när originalet kom in.
  SELECT e.evidence, g INTO edition, guide FROM gridex_ediel_common_header.source_editions e CROSS JOIN LATERAL jsonb_array_elements(e.evidence #> '{catalog,guides}') g
   WHERE (g ->> 'effectiveFrom')::date <= day AND (g ->> 'effectiveTo' IS NULL OR day <= (g ->> 'effectiveTo')::date);
  tokens := gridex_utilts_binding.wire_tokens_v1(m.raw_payload);
  SELECT t -> 'elements' INTO unh FROM jsonb_array_elements(tokens) t WHERE t ->> 'tag' = 'UNH';
  IF edition IS NULL OR unh -> 2 IS DISTINCT FROM edition #> '{catalog,technicalType}' OR u ->> 'environment' IS DISTINCT FROM m.environment
    OR NOT (edition #> '{catalog,applicationReferences}' ? (u ->> 'applicationReference')) THEN
    RETURN jsonb_build_object('status', 'held', 'reason', 'guide_unavailable');
  END IF;
  SELECT * INTO pack FROM public.ediel_rule_packs r WHERE r.family = 'PRODAT' AND r.market = 'electricity' AND r.status IN ('active', 'transition', 'future')
    AND r.guide_version || ':r' || r.guide_revision = edition #>> '{catalog,registeredVersion}' AND r.unh_association_code = guide ->> 'associationAssignedCode'
    AND r.valid_from <= day AND (r.valid_to IS NULL OR day <= r.valid_to);
  IF pack.id IS NULL THEN RETURN jsonb_build_object('status', 'held', 'reason', 'guide_unavailable'); END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id), '[]') INTO pack_sources FROM public.ediel_rule_pack_sources s WHERE s.rule_pack_id = pack.id;

  SELECT min((t ->> 'index')::integer) INTO first_detail FROM jsonb_array_elements(tokens) t WHERE t ->> 'tag' IN ('LIN', 'UNT', 'UNZ');
  SELECT CASE WHEN count(*) = 1 THEN jsonb_agg(t -> 'elements') -> 0 END INTO sender FROM jsonb_array_elements(tokens) t
   WHERE t ->> 'tag' = 'NAD' AND t #>> '{elements,1,0}' = 'FR' AND (t ->> 'index')::integer < first_detail;
  IF EXISTS (SELECT FROM (VALUES (sender), (receiver)) p(party) WHERE party IS NULL OR jsonb_array_length(party -> 2) <> 3 OR coalesce(party #>> '{2,0}', '') = ''
      OR (party #>> '{2,1}', party #>> '{2,2}') IS DISTINCT FROM ('160', 'SVK') OR coalesce(party #>> '{9,0}', '') !~ '^[A-Z]{2}$') THEN
    RETURN jsonb_build_object('status', 'held', 'reason', 'legal_parties_unclear');
  END IF;

  hash := encode(sha256(convert_to(m.raw_payload, 'UTF8')), 'hex');
  evidence := jsonb_build_object('kind', 'prodat_common_header_rejection', 'version', 1, 'basis', 'legal_receiver_unknown', 'companyId', company, 'environment', m.environment,
    'sourceMessageId', m.id, 'sourceHash', hash, 'sourceReceivedAt', m.message_received_at, 'observedAt', observed,
    'negativeField', jsonb_build_object('fieldCode', field, 'ercCode', code, 'text', 'Felaktigt Mottagare (Ediel-ID) ' || receiver_id),
    'rule', jsonb_build_object('ruleId', rule_id, 'editionHash', (SELECT gridex_unattributed_intake.sha_v1(rule::text))),
    'guide', guide, 'familyEdition', jsonb_build_object('version', edition #>> '{catalog,registeredVersion}', 'rulePack', to_jsonb(pack), 'guideSources', pack_sources, 'sourceProjection', edition),
    'identities', jsonb_build_object('family', 'PRODAT',
      'transport', jsonb_build_object('interchangeReference', u ->> 'interchangeReference', 'uciReference', u ->> 'uciReference', 'senderComponents', u -> 'sender', 'receiverComponents', u -> 'receiver'),
      'legalSender', jsonb_build_object('id', sender #>> '{2,0}', 'identityComponents', sender -> 2, 'country', sender #>> '{9,0}'),
      'legalReceiver', jsonb_build_object('id', receiver_id, 'identityComponents', receiver -> 2, 'country', receiver #>> '{9,0}'),
      'applicationReference', u ->> 'applicationReference'),
    'legalNamespace', '[]'::jsonb, 'authorizesBusinessEffect', false);
  INSERT INTO gridex_ediel_common_header.sources VALUES (m.id, NULL, company, m.environment, hash, m.message_received_at, observed, 'ready', NULL, evidence);

  -- SV.11, IN.09: avsändaren underrättas genast. Uppgiften är plattformens och har färdig text.
  INSERT INTO public.ediel_unresolved_items (id, company_id, source_message_id, inbound_email_message_id, environment, issue_type, severity, status, reason,
    message_family, message_code, raw_sender, raw_receiver, raw_interchange_reference, extracted_identifiers)
  VALUES (overlay(overlay(md5('ediel_wrong_recipient_notice:' || m.id::text) PLACING '5' FROM 13) PLACING 'a' FROM 17)::uuid, NULL, m.id, m.inbound_email_message_id, m.environment, 'ediel_wrong_recipient_notice', 'critical', 'open',
    'Underrätta avsändaren genast. Färdig text: "Ert PRODAT-meddelande med referens ' || coalesce(u ->> 'interchangeReference', 'okänd') || ' kom till oss '
      || to_char(m.message_received_at AT TIME ZONE 'Europe/Stockholm', 'YYYY-MM-DD "kl." HH24.MI') || '. Mottagaren i meddelandet är ' || receiver_id
      || ', som inte finns hos oss. Vi svarar med negativt APERAK, använder inte innehållet och sänder det inte vidare. Sänd meddelandet till rätt mottagare."',
    m.message_family, m.message_code, sender #>> '{2,0}', receiver_id, u ->> 'interchangeReference', jsonb_build_object('wrongRecipientNotice', jsonb_build_object('eventKey', m.id)))
  ON CONFLICT (id) DO NOTHING;
  RETURN jsonb_build_object('status', 'decided', 'companyId', company, 'negativeField', evidence -> 'negativeField');
END
$$;

-- Aviseringen säger vad som faktiskt saknas. Övriga orsaker är oförändrade.
CREATE OR REPLACE FUNCTION public.gridex_notify_unattributed_ediel_original_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_receiver constant text := CASE WHEN NEW.company_id IS NULL AND NEW.match_payload #> '{tenant,shared,legalReceiverUnknown}' = 'true'::jsonb
    THEN gridex_unattributed_intake.prodat_receiver_v1(NEW.raw_edifact_payload) #>> '{2,0}' END;
  v_cause constant text := CASE WHEN NEW.match_payload #>> '{tenant,shared,identityHold}' = 'mandate_missing' THEN 'mandate_missing'
    WHEN v_receiver ~ '^([0-9]{5}|[0-9]{13})$' AND NOT gridex_unattributed_intake.own_party_v1(v_receiver) THEN 'wrong_recipient'
    ELSE 'party_unclear' END;
  v_reason constant text := CASE v_cause WHEN 'mandate_missing'
    THEN 'Ombudets mandat för mottagaren saknas eller är ofullständigt. Komplettera avtal, mandat per roll och godkännande.'
    WHEN 'wrong_recipient' THEN 'Fel mottagare, svar saknas. Meddelandet är ställt till en aktör som inte finns hos oss och ska besvaras negativt. Underrätta avsändaren och sänd inte meddelandet vidare.'
    ELSE 'Mottagande part är oklar. Avgör vem originalet gäller.' END;
  v_due timestamptz;
  v_risk jsonb;
  v_item uuid;
BEGIN
  -- Originalet har fått sitt bolag: aviseringen är besvarad och bolagets egna klockor tar över.
  IF NEW.company_id IS NOT NULL THEN
    UPDATE public.ediel_unresolved_items SET status = 'resolved', resolved_at = now(), updated_at = now()
     WHERE company_id IS NULL AND extracted_identifiers #>> '{responseRisk,eventKey}' = NEW.id::text AND status IN ('open','manual_review');
    RETURN NULL;
  END IF;
  BEGIN
    IF gridex_ediel_rules.param('ACK-FRIST-30MIN', 'enhet', NEW.received_at) #>> '{}' = 'minuter' THEN
      v_due := NEW.received_at + make_interval(mins => (gridex_ediel_rules.param('ACK-FRIST-30MIN', 'langd', NEW.received_at) #>> '{}')::integer);
    END IF;
  EXCEPTION WHEN OTHERS THEN v_due := NULL; -- Fristen är okänd. Aviseringen skrivs ändå.
  END;
  v_risk := jsonb_build_object('responseRisk', jsonb_build_object('eventKey', NEW.id, 'cause', v_cause, 'matchStatus', NEW.match_status,
    'receivedAt', NEW.received_at, 'dueAt', v_due, 'notifiedAt', NEW.updated_at));

  -- Den tekniska incidenten för samma original är redan aviseringen när den finns.
  UPDATE public.ediel_unresolved_items u
     SET severity = 'critical', reason = v_reason || coalesce(' ' || nullif(u.reason, ''), ''), updated_at = now(),
         extracted_identifiers = u.extracted_identifiers || v_risk
   WHERE u.id = (SELECT x.id FROM public.ediel_unresolved_items x
       WHERE x.company_id IS NULL AND x.extracted_identifiers ->> 'inboundEmailMessageId' = NEW.id::text AND x.status IN ('open','manual_review')
         AND NOT EXISTS (SELECT 1 FROM public.ediel_unresolved_items n WHERE n.extracted_identifiers #>> '{responseRisk,eventKey}' = NEW.id::text)
       ORDER BY x.created_at, x.id LIMIT 1)
  RETURNING u.id INTO v_item;
  IF v_item IS NULL THEN
    INSERT INTO public.ediel_unresolved_items (company_id, inbound_email_message_id, environment, issue_type, severity, status, reason,
      message_family, message_code, raw_sender, raw_receiver, raw_interchange_reference, extracted_identifiers)
    VALUES (NULL, NEW.id, NEW.environment, 'ediel_response_risk', 'critical', 'open', v_reason,
      NEW.message_family, NEW.message_code, NEW.sender_ediel_id, NEW.receiver_ediel_id, NEW.interchange_reference,
      jsonb_build_object('inboundEmailMessageId', NEW.id) || v_risk)
    ON CONFLICT DO NOTHING;
  END IF;
  -- En omsänd kopia av ett meddelande som redan är besvarat har ingen svarstid kvar.
  IF v_cause = 'wrong_recipient' THEN
    BEGIN PERFORM gridex_unattributed_intake.close_wrong_recipient_cases_v1(b.source_message_id) FROM gridex_unattributed_intake.technical_births b
       WHERE b.payload_hash = encode(sha256(convert_to(NEW.raw_edifact_payload, 'UTF8')), 'hex');
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'ediel_wrong_recipient_case_not_closed: %', SQLSTATE; END;
  END IF;
  RETURN NULL;
END;
$$;

-- Samma utväxling i andra mejl: avsändaren har sänt om den och den har inte fått något eget original. Id för mejlen.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.wrong_recipient_copies_v1(p_source uuid) RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT i.id FROM gridex_ediel_common_header.sources s
    JOIN gridex_unattributed_intake.technical_births b ON b.source_message_id = s.source_message_id
    JOIN public.inbound_email_messages o ON o.id = b.inbound_email_message_id
    JOIN public.inbound_email_messages i ON i.company_id IS NULL AND i.id <> o.id AND i.environment = o.environment AND i.interchange_reference = o.interchange_reference
      AND i.match_payload #> '{tenant,shared,legalReceiverUnknown}' = 'true'::jsonb AND encode(sha256(convert_to(i.raw_edifact_payload, 'UTF8')), 'hex') = b.payload_hash
   WHERE s.source_message_id = p_source AND s.status = 'ready' AND s.evidence ->> 'basis' = 'legal_receiver_unknown'
     AND NOT EXISTS (SELECT FROM gridex_unattributed_intake.technical_births x WHERE x.inbound_email_message_id = i.id)
     AND NOT EXISTS (SELECT FROM public.ediel_messages m WHERE m.inbound_email_message_id = i.id)
$$;

-- Svaret är sänt: ärendet om svarstiden är besvarat, även för en omsänd kopia. Uppgiften att underrätta avsändaren står kvar.
CREATE OR REPLACE FUNCTION gridex_unattributed_intake.close_wrong_recipient_cases_v1(p_source uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
  UPDATE public.ediel_unresolved_items u SET status = 'resolved', resolution_status = 'wrong_recipient_answered', resolved_at = now(), updated_at = now()
    FROM gridex_ediel_common_header.sources s JOIN gridex_unattributed_intake.technical_births b ON b.source_message_id = s.source_message_id
   WHERE s.source_message_id = p_source AND s.evidence ->> 'basis' = 'legal_receiver_unknown'
     AND EXISTS (SELECT FROM public.ediel_messages a WHERE a.related_message_id = p_source AND a.company_id = s.company_id AND a.direction = 'outbound'
       AND a.message_family = 'APERAK' AND a.ack_outcome = 'negative' AND a.message_sent_at IS NOT NULL)
     AND u.company_id IS NULL AND u.status IN ('open', 'manual_review') AND u.issue_type NOT IN ('ediel_wrong_recipient_notice', 'ediel_wrong_recipient_mail_kept')
     AND (u.source_message_id = p_source OR u.extracted_identifiers #>> '{responseRisk,eventKey}' = b.inbound_email_message_id::text
       OR u.extracted_identifiers #>> '{responseRisk,eventKey}' IN (SELECT x::text FROM gridex_unattributed_intake.wrong_recipient_copies_v1(p_source) x))
$$;

CREATE OR REPLACE FUNCTION gridex_unattributed_intake.close_wrong_recipient_case_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  -- Ett fel här får aldrig rulla tillbaka uppgiften om att svaret är sänt. Då står ärendet kvar öppet.
  BEGIN PERFORM gridex_unattributed_intake.close_wrong_recipient_cases_v1(NEW.related_message_id);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'ediel_wrong_recipient_case_not_closed: %', SQLSTATE; END;
  RETURN NULL;
END
$$;
CREATE OR REPLACE TRIGGER gridex_close_wrong_recipient_case AFTER UPDATE OF message_sent_at ON public.ediel_messages FOR EACH ROW
  WHEN (OLD.message_sent_at IS NULL AND NEW.message_sent_at IS NOT NULL AND NEW.direction = 'outbound' AND NEW.message_family = 'APERAK' AND NEW.related_message_id IS NOT NULL)
  EXECUTE FUNCTION gridex_unattributed_intake.close_wrong_recipient_case_v1();

REVOKE ALL ON FUNCTION gridex_unattributed_intake.prodat_receiver_v1(text), gridex_unattributed_intake.own_party_v1(text),
  gridex_unattributed_intake.encoded_wire_view_v1(public.inbound_email_messages, text), gridex_unattributed_intake.close_wrong_recipient_case_v1(),
  gridex_unattributed_intake.same_org_number_v1(text, text), gridex_unattributed_intake.wrong_recipient_copies_v1(uuid), gridex_unattributed_intake.close_wrong_recipient_cases_v1(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ediel_decide_prodat_wrong_recipient_v1(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_decide_prodat_wrong_recipient_v1(uuid, uuid) TO service_role;
COMMENT ON FUNCTION public.ediel_decide_prodat_wrong_recipient_v1(uuid, uuid) IS 'SV.11: beslutar negativt APERAK för ett PRODAT vars juridiska mottagare inte finns hos något bolag. Ett beslut per original.';

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
