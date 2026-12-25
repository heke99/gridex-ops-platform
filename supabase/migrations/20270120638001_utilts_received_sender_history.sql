BEGIN;
SET LOCAL lock_timeout='5s';

-- Preserve the existing admission, revocation, retention and first-effect
-- checks. Only the issuer read gains a second, receipt-bound evidence path.
DO $guard$
DECLARE f regprocedure := 'gridex_utilts_issuer.read_v1(uuid,uuid)'::regprocedure;
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=f)
      IS DISTINCT FROM '5e58ab6281cfb7ab6c714c7429de11dc7113ec3bf3b1f425d7d3f67487974d6b'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
        WHERE oid='gridex_utilts_issuer.capture_insert_v1()'::regprocedure)
      IS DISTINCT FROM '1c761197991a867c94a530a30dda414733ad0bfc87cc084cc03aa808683e001c'
  THEN RAISE EXCEPTION 'Unexpected UTILTS issuer predecessor'; END IF;
  EXECUTE replace(pg_get_functiondef(f),'FUNCTION gridex_utilts_issuer.read_v1(',
    'FUNCTION gridex_utilts_issuer.read_before_registry_v1(');
END $guard$;
REVOKE ALL ON FUNCTION gridex_utilts_issuer.read_before_registry_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Capture only normalized checks with the original IMAP insert. A replay
-- returns the saved row and cannot replace evidence on an earlier delivery.
ALTER TABLE public.inbound_email_messages ADD COLUMN sender_checks jsonb;
CREATE TRIGGER keep_imap_sender_checks BEFORE UPDATE OF sender_checks ON public.inbound_email_messages
  FOR EACH ROW WHEN (OLD.sender_checks IS DISTINCT FROM NEW.sender_checks)
  EXECUTE FUNCTION gridex_received_sources.reject_mutation();
DO $intake$
DECLARE
  f regprocedure := 'public.gridex_store_verified_imap_intake_v1(jsonb,jsonb)'::regprocedure;
  body text:=pg_get_functiondef(f);
  grants aclitem[]:=(SELECT proacl FROM pg_proc WHERE oid=f);
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=f)
     IS DISTINCT FROM '98a6192e1565479b4769414d0b54ee8339730669393e44e70ab36b8bfb4bcc7f'
  THEN RAISE EXCEPTION 'Unexpected IMAP intake predecessor'; END IF;
  body:=replace(body,'external_reference,message_family,message_code)',
    'external_reference,message_family,message_code,sender_checks)');
  body:=replace(body,'proposed.external_reference,proposed.message_family,proposed.message_code)',
    'proposed.external_reference,proposed.message_family,proposed.message_code,proposed.sender_checks)');
  IF position('proposed.sender_checks)' in body)=0 THEN RAISE EXCEPTION 'Missing intake anchor'; END IF;
  EXECUTE body;
  IF grants IS DISTINCT FROM (SELECT proacl FROM pg_proc WHERE oid=f) THEN RAISE EXCEPTION 'IMAP rights changed'; END IF;
END $intake$;

CREATE TABLE gridex_utilts_issuer.mail_assessment (
  source_id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  payload_hash text NOT NULL,
  checks jsonb NOT NULL,
  rejected boolean NOT NULL
);
-- A private, append-only first observation. No message bodies or recipients
-- are needed to remember a number after expiry of the original.
CREATE TABLE gridex_utilts_issuer.first_number (
  environment text NOT NULL CHECK(environment IN ('test','production')),
  issuer text NOT NULL,
  field_number text NOT NULL CHECK(field_number IN ('203','505')),
  number text NOT NULL CHECK(length(number) BETWEEN 1 AND 35),
  source_id uuid NOT NULL,
  PRIMARY KEY(environment,issuer,field_number,number)
);
CREATE TABLE gridex_utilts_issuer.receipt_authority (
  source_id uuid PRIMARY KEY,
  receipt_id uuid NOT NULL UNIQUE,
  payload_hash text NOT NULL,
  issuer text NOT NULL,
  route_id uuid NOT NULL,
  registry_hash text NOT NULL,
  certificate_id uuid,
  authenticated boolean NOT NULL,
  CHECK (authenticated OR certificate_id IS NOT NULL)
);
DO $private$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['first_number','receipt_authority','mail_assessment'] LOOP
    EXECUTE format('ALTER TABLE gridex_utilts_issuer.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON gridex_utilts_issuer.%I FROM PUBLIC,anon,authenticated,service_role',t);
    EXECUTE format('CREATE TRIGGER immutable_update_delete BEFORE UPDATE OR DELETE ON gridex_utilts_issuer.%I
      FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.reject_mutation()',t);
    EXECUTE format('CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON gridex_utilts_issuer.%I
      FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.reject_mutation()',t);
  END LOOP;
END $private$;

CREATE FUNCTION gridex_utilts_issuer.remember_numbers_v1(
  a gridex_utilts_issuer.source_admissions, issuer_id text
) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  -- Same sender lock across companies. The unique index also fences competing
  -- snapshots. A lost race cannot observe an empty lookup as an approval.
  PERFORM gridex_utilts_issuer.lock_legal_identity_v1(a.environment,jsonb_build_array(issuer_id,'SVK','260'));
  -- Keep only physically eligible reference lengths here. The ordinary
  -- guide validation still owns missing or malformed field diagnostics.
  INSERT INTO gridex_utilts_issuer.first_number(environment,issuer,field_number,number,source_id)
  SELECT DISTINCT a.environment,issuer_id,field_number,number,a.source_message_id FROM (
    SELECT '203' AS field_number,a.message_reference AS number
    UNION ALL SELECT '505',x->>'transactionId' FROM jsonb_array_elements(a.transactions) x
  ) ids WHERE length(number) BETWEEN 1 AND 35
  ORDER BY field_number,number
  ON CONFLICT DO NOTHING;
END $$;

-- Existing privately approved issuers continue to participate, including
-- observations predating this migration even if the original has expired.
CREATE FUNCTION gridex_utilts_issuer.remember_registered_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE issuer text;
BEGIN
  SELECT legal_identity->>0 INTO STRICT issuer FROM gridex_utilts_issuer.issuer_versions WHERE id=NEW.issuer_version_id;
  IF nullif(issuer,'') IS NOT NULL THEN PERFORM gridex_utilts_issuer.remember_numbers_v1(NEW,issuer); END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION gridex_utilts_issuer.observe_receipt_v1(
  r gridex_ediel_inbound_receptions.receptions
) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  a gridex_utilts_issuer.source_admissions%rowtype;
  m public.ediel_messages%rowtype;
  mail public.inbound_email_messages%rowtype;
  actors uuid[]; routes uuid[]; cert uuid; proof jsonb; route public.platform_actor_routes%rowtype;
  checks jsonb; blocked boolean; signed_mail boolean;
  header_block text; from_fields text[]; from_mailbox text;
  tokens jsonb; ids jsonb; issuer text; sender text; authenticated boolean;
BEGIN
  IF r.classification<>'first_reception' OR r.scope->>'family' IS DISTINCT FROM 'UTILTS' THEN RETURN; END IF;
  SELECT * INTO a FROM gridex_utilts_issuer.source_admissions
    WHERE source_message_id=r.source_message_id AND company_id=r.company_id AND environment=r.environment
      AND source_payload_hash=r.canonical_payload_hash AND source_payload_hash=r.received_payload_hash;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO STRICT m FROM public.ediel_messages WHERE id=a.source_message_id AND company_id=a.company_id;
  IF m.raw_payload IS NULL THEN RETURN; END IF;
  SELECT * INTO STRICT mail FROM public.inbound_email_messages WHERE id=r.inbound_email_message_id FOR SHARE;
  checks:=jsonb_build_object(
    'spf',coalesce(mail.sender_checks->>'spf','unknown'),
    'dkim',coalesce(mail.sender_checks->>'dkim','unknown'),
    'dmarc',coalesce(mail.sender_checks->>'dmarc','unknown'),
    'smime',coalesce(mail.sender_checks->>'smime','absent'));
  signed_mail:=checks->>'smime'='verified';
  blocked:=EXISTS(SELECT FROM jsonb_each_text(checks)
    WHERE key<>'smime' AND value NOT IN ('pass','unknown'))
    OR checks->>'smime' NOT IN ('verified','absent')
    OR (mail.sender_checks IS NULL AND coalesce(mail.raw_email,'') ~* '(multipart/signed|pkcs7-signature|pkcs7-mime)');
  -- A stored first address can hide another sender. Read the original
  -- header block, unfolding continuations before counting From fields.
  -- Unsupported address syntax goes to the existing manual review path.
  header_block:=replace(mail.raw_email,E'\r\n',E'\n');
  IF strpos(header_block,E'\n\n')>0 THEN
    header_block:=split_part(header_block,E'\n\n',1);
    IF header_block !~ E'\r' THEN
      SELECT array_agg(btrim(substr(line,6),E' \t')) INTO from_fields
        FROM regexp_split_to_table(regexp_replace(header_block,E'\n[ \t]+',' ','g'),E'\n') AS lines(line)
        WHERE line ~* '^from:' OR line ~* '^from[[:space:]]+:';
      IF cardinality(from_fields)=1 THEN
        from_mailbox:=coalesce(
          substring(from_fields[1] FROM '^(?:"[^"@<>\\=?[:cntrl:]]*"|[^"@<>,:;()\\=?[:cntrl:]]*)[ \t]*<([^<>]+)>$'),
          from_fields[1]);
        IF from_mailbox !~ '^[^"@<>,:;()[:space:]]+@[^"@<>,:;()[:space:]]+$' THEN
          from_mailbox:=NULL;
        END IF;
      END IF;
    END IF;
  END IF;
  -- Only the header MS identifies the legal issuer. The envelope sender is
  -- a transport identifier, never an alternative to the legal party.
  tokens:=gridex_utilts_binding.wire_tokens_v1(m.raw_payload);
  SELECT jsonb_agg(x#>'{elements,2}') INTO ids FROM jsonb_array_elements(tokens) x
    WHERE x->>'tag'='NAD' AND x#>>'{elements,1,0}'='MS'
    AND (x->>'index')::integer < coalesce((SELECT min((t->>'index')::integer) FROM jsonb_array_elements(tokens)t
      WHERE t->>'tag'='IDE'),2147483647);
  issuer:=ids#>>'{0,0}';
  sender:=gridex_ack_authority.wire_v1(m.raw_payload)#>>'{sender,0}';
  authenticated:=coalesce(r.transport_source_snapshot->'deliveryAuthenticated'='true'::jsonb,false);
  IF issuer~'^[0-9]{5}$' AND ids=jsonb_build_array(jsonb_build_array(issuer,'SVK','260'))
    AND sender=r.scope->>'sender' AND sender=m.sender_ediel_id AND m.environment=a.environment
    AND encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')=a.source_payload_hash
    AND a.hold_reason IS DISTINCT FROM 'ediel_utilts_foreign_issuer_binding_ambiguous'
    AND r.transport_source_snapshot->>'parsePayloadHash'=a.source_payload_hash
    AND r.transport_source_snapshot->>'mailboxId'=mail.mailbox_id::text
    AND mail.received_at=r.received_at AND (mail.company_id IS NULL OR mail.company_id=a.company_id)
    AND (mail.environment IS NULL OR mail.environment=a.environment)
  THEN
    SELECT array_agg(p.id ORDER BY p.id) INTO routes FROM public.platform_actor_routes p
      WHERE p.environment=a.environment AND p.registry_market='EL' AND p.message_family='UTILTS'
        AND p.is_verified AND p.status='active' AND p.party_id=issuer AND p.interchange_party_id=sender
        AND p.created_at<=r.recorded_at
        AND (p.application_reference IS NULL OR p.application_reference=r.scope->>'applicationReference')
        AND (p.valid_from IS NULL OR p.valid_from<=(r.received_at AT TIME ZONE 'Europe/Stockholm')::date)
        AND (p.valid_to IS NULL OR p.valid_to>=(r.received_at AT TIME ZONE 'Europe/Stockholm')::date)
        AND public.gridex_jsonb_valid_email(jsonb_build_object('email',btrim(p.communication_address)))
        AND lower(btrim(p.communication_address))=lower(from_mailbox);
    IF cardinality(routes)=1 THEN
      proof:=gridex_registry_import.route_source_v1(routes[1]);
      SELECT * INTO STRICT route FROM public.platform_actor_routes WHERE id=routes[1] FOR SHARE;
      SELECT array_agg(DISTINCT i.actor_id) INTO actors FROM public.platform_actor_identifiers i
        WHERE i.identifier_type='EdielId' AND i.is_verified AND i.identifier_value=issuer
          AND i.created_at<=r.recorded_at AND i.updated_at<=r.recorded_at
          AND (i.valid_from IS NULL OR i.valid_from<=(r.received_at AT TIME ZONE 'Europe/Stockholm')::date)
          AND (i.valid_to IS NULL OR i.valid_to>=(r.received_at AT TIME ZONE 'Europe/Stockholm')::date);
      IF actors=ARRAY[route.actor_id] AND proof->>'status'='source_qualified' AND proof->>'legalEdielId'=issuer AND proof->>'market'='EL'
        AND proof->>'actorId'=route.actor_id::text AND route.is_verified AND route.status='active'
        AND route.environment=a.environment AND route.party_id=issuer AND route.interchange_party_id=sender
        AND route.message_family='UTILTS' AND route.updated_at<=r.recorded_at
        AND (route.application_reference IS NULL OR route.application_reference=r.scope->>'applicationReference')
        AND (route.valid_from IS NULL OR route.valid_from<=(r.received_at AT TIME ZONE 'Europe/Stockholm')::date)
        AND (route.valid_to IS NULL OR route.valid_to>=(r.received_at AT TIME ZONE 'Europe/Stockholm')::date)
        AND EXISTS(SELECT FROM gridex_registry_import.batches b WHERE b.source_sha256=proof->>'sourceSha256'
          AND b.created_at<=r.recorded_at)
        AND lower(btrim(route.communication_address))=lower(from_mailbox)
      THEN
        SELECT id INTO cert FROM public.platform_actor_certificates
          WHERE actor_id=route.actor_id AND environment=a.environment AND ediel_id=sender
            AND status IN ('valid','expires_soon') AND valid_from<=r.received_at AND valid_to>r.received_at
            AND created_at<=r.recorded_at AND updated_at<=r.recorded_at AND nullif(btrim(raw_certificate_pem),'') IS NOT NULL
            AND fingerprint_sha256~'^[a-fA-F0-9]{64}$'
            AND (NOT signed_mail OR (lower(fingerprint_sha256)=mail.sender_checks->>'signer'
              AND mail.sender_checks->>'signedPayload'=a.source_payload_hash))
          ORDER BY valid_to DESC,id LIMIT 1 FOR SHARE;
        -- Absence of an active manual admission must not bypass an explicit
        -- revocation for the same legal issuer and sender.
        IF signed_mail AND cert IS NULL THEN
          checks:=checks||jsonb_build_object('smime','failed');
        END IF;
        IF NOT blocked AND (cert IS NOT NULL OR (authenticated AND NOT signed_mail)) AND (a.issuer_version_id IS NOT NULL OR NOT EXISTS(
          SELECT FROM gridex_utilts_issuer.namespaces ns
          JOIN gridex_utilts_issuer.issuer_versions v ON v.namespace_id=ns.id
          JOIN gridex_utilts_issuer.revocations rv ON rv.namespace_id=ns.id
          LEFT JOIN gridex_utilts_issuer.transport_mandate_versions tm
            ON tm.id=rv.mandate_version_id AND tm.issuer_version_id=v.id
          WHERE ns.environment=a.environment AND v.legal_identity=ids->0
            AND rv.effective_at<=a.observed_at AND rv.approved_at<=clock_timestamp()
            AND (rv.issuer_version_id=v.id OR tm.transport_sender->>0=sender)
        )) THEN
          INSERT INTO gridex_utilts_issuer.mail_assessment VALUES
            (a.source_message_id,a.company_id,a.source_payload_hash,checks,false);
          PERFORM gridex_utilts_issuer.remember_numbers_v1(a,issuer);
          INSERT INTO gridex_utilts_issuer.receipt_authority
            VALUES(a.source_message_id,r.id,a.source_payload_hash,issuer,route.id,proof->>'sourceSha256',cert,authenticated);
          RETURN;
        END IF;
      END IF;
    END IF;
  END IF;
  blocked:=blocked OR signed_mail OR from_mailbox IS NULL;
  IF signed_mail AND cert IS NULL AND checks->>'smime'='verified' THEN
    checks:=checks||jsonb_build_object('smime','unknown');
  END IF;
  INSERT INTO gridex_utilts_issuer.mail_assessment VALUES
    (a.source_message_id,a.company_id,a.source_payload_hash,checks,blocked);
  IF blocked OR NOT EXISTS(SELECT FROM gridex_utilts_issuer.source_absence_grounds g WHERE g.source_message_id=a.source_message_id) THEN
    INSERT INTO public.ediel_manual_review_items(company_id,ediel_message_id,issue_type,title,description,status)
    VALUES(a.company_id,a.source_message_id,'UTILTS_ISSUER_IDENTITY_BASIS_UNAVAILABLE',
      'Avsändarens identitetsunderlag saknas','Kontrollera avsändarens registrerade uppgifter och transporten för meddelandet.','open')
    ON CONFLICT (ediel_message_id,issue_type) DO NOTHING;
  END IF;
END $$;

CREATE FUNCTION gridex_utilts_issuer.on_receipt_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM gridex_utilts_issuer.observe_receipt_v1(NEW);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_utilts_issuer.remember_numbers_v1(gridex_utilts_issuer.source_admissions,text),
  gridex_utilts_issuer.remember_registered_v1(),gridex_utilts_issuer.on_receipt_v1(),
  gridex_utilts_issuer.observe_receipt_v1(gridex_ediel_inbound_receptions.receptions)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER remember_registered AFTER INSERT ON gridex_utilts_issuer.source_admissions
  FOR EACH ROW WHEN(NEW.issuer_version_id IS NOT NULL) EXECUTE FUNCTION gridex_utilts_issuer.remember_registered_v1();
CREATE TRIGGER remember_utilts_receipt AFTER INSERT ON gridex_ediel_inbound_receptions.receptions
  FOR EACH ROW WHEN(NEW.classification='first_reception' AND NEW.scope->>'family'='UTILTS')
  EXECUTE FUNCTION gridex_utilts_issuer.on_receipt_v1();

DO $history$
DECLARE row record;
BEGIN
  FOR row IN
    SELECT a AS admitted,v.legal_identity->>0 AS issuer,r AS receipt
    FROM gridex_utilts_issuer.source_admissions a
    LEFT JOIN gridex_utilts_issuer.issuer_versions v ON v.id=a.issuer_version_id
    LEFT JOIN gridex_ediel_inbound_receptions.receptions r ON r.source_message_id=a.source_message_id
      AND r.company_id=a.company_id AND r.classification='first_reception'
    WHERE v.id IS NOT NULL OR r.id IS NOT NULL
    ORDER BY a.observed_at,a.namespace_epoch,a.source_message_id
  LOOP
    IF nullif(row.issuer,'') IS NOT NULL THEN
      PERFORM gridex_utilts_issuer.remember_numbers_v1(row.admitted,row.issuer);
    END IF;
    IF (row.receipt).id IS NOT NULL THEN PERFORM gridex_utilts_issuer.observe_receipt_v1(row.receipt); END IF;
  END LOOP;
END $history$;

CREATE OR REPLACE FUNCTION gridex_utilts_issuer.read_v1(p_company uuid,p_source uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  prior jsonb:=gridex_utilts_issuer.read_before_registry_v1(p_company,p_source);
  a gridex_utilts_issuer.source_admissions%rowtype;
  authority gridex_utilts_issuer.receipt_authority%rowtype;
  assessment gridex_utilts_issuer.mail_assessment%rowtype;
  issuer_id text; hit boolean; collisions jsonb;
BEGIN
  SELECT * INTO assessment FROM gridex_utilts_issuer.mail_assessment
    WHERE source_id=p_source AND company_id=p_company AND payload_hash=prior->>'sourcePayloadHash';
  IF FOUND THEN
    prior:=prior||jsonb_build_object('mailChecks',assessment.checks);
    IF assessment.rejected THEN
      RETURN prior||jsonb_build_object('status','held','holdReason','ediel_utilts_foreign_issuer_basis_unavailable');
    END IF;
  END IF;
  -- A new hold introduced by a later authority must never become an approval.
  IF (prior->>'status'='qualified' OR
      (prior->>'status'='held' AND prior->>'holdReason' IN (
        'ediel_utilts_foreign_issuer_basis_unavailable','ediel_utilts_identity_history_coverage_unavailable'
      ))) IS NOT TRUE THEN RETURN prior; END IF;
  SELECT * INTO a FROM gridex_utilts_issuer.source_admissions
    WHERE source_message_id=p_source AND company_id=p_company AND environment=prior->>'environment'
      AND source_payload_hash=prior->>'sourcePayloadHash';
  IF NOT FOUND THEN RETURN prior; END IF;
  SELECT * INTO authority FROM gridex_utilts_issuer.receipt_authority
    WHERE source_id=p_source AND payload_hash=a.source_payload_hash;
  IF FOUND THEN
    issuer_id:=authority.issuer;
    -- The evidence version belongs to this receipt alone. Do not expose a
    -- global sequence or the identity of an earlier recipient in the result.
    prior:=prior||jsonb_build_object('status','qualified','holdReason',NULL,
      'authorityVersionId',authority.receipt_id,'namespaceEpoch','1');
  ELSIF a.issuer_version_id IS NOT NULL THEN
    SELECT legal_identity->>0 INTO STRICT issuer_id FROM gridex_utilts_issuer.issuer_versions
      WHERE id=a.issuer_version_id;
  ELSE RETURN prior;
  END IF;
  IF length(a.message_reference) BETWEEN 1 AND 35 THEN
    SELECT source_id<>p_source INTO STRICT hit FROM gridex_utilts_issuer.first_number
      WHERE environment=a.environment AND issuer=issuer_id AND field_number='203' AND number=a.message_reference;
  END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(a.transactions) x WHERE length(x->>'transactionId') BETWEEN 1 AND 35
      AND NOT EXISTS(SELECT FROM gridex_utilts_issuer.first_number f
        WHERE f.environment=a.environment AND f.issuer=issuer_id AND f.field_number='505' AND f.number=x->>'transactionId'))
  THEN RAISE EXCEPTION 'Missing UTILTS receipt observation'; END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY (x->>'transactionIndex')::integer),'[]'::jsonb) INTO collisions
    FROM jsonb_array_elements(a.transactions) x
    WHERE prior->'transactionReferenceCollisions' @> jsonb_build_array(x)
      OR EXISTS(SELECT FROM gridex_utilts_issuer.first_number f WHERE f.environment=a.environment
        AND f.issuer=issuer_id AND f.field_number='505' AND f.number=x->>'transactionId' AND f.source_id<>p_source);
  RETURN prior||jsonb_build_object('messageReferenceCollision',coalesce(hit,false) OR prior->'messageReferenceCollision'='true'::jsonb,
    'transactionReferenceCollisions',collisions);
END $$;
-- A single confirmed issuer collision is an application rejection. Reuse
-- the leased, no-metering path and require the protected first observation
-- again inside the transaction, before recording a negative response.
ALTER TABLE gridex_e66_intake.registration_rejections
  DROP CONSTRAINT e66_rejection_reason_supported,
  ADD CONSTRAINT e66_rejection_reason_supported CHECK (rejection_reason IN (
    'UTILTS_E66_REGISTRATION_DATE_INVALID','UTILTS_TIMEZONE_INVALID',
    'UTILTS_E66_DELIVERY_END_AFTER_REGISTRATION','UTILTS_E66_UNKNOWN_METERING_POINT',
    'UTILTS_ISSUER_MESSAGE_REFERENCE_DUPLICATE','UTILTS_ISSUER_TRANSACTION_REFERENCE_DUPLICATE'));
DO $duplicate$
DECLARE f regprocedure; body text; before_hash text; grants aclitem[];
BEGIN
  FOR f,before_hash IN SELECT * FROM (VALUES
    ('public.gridex_commit_e66_registration_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)'::regprocedure,'4c805e7ec980da8570986483a7db5294f896cb8a023ef9d979cd846cce4e1521'),
    ('public.gridex_finish_e66_registration_rejection_v1(uuid,text,uuid,uuid,uuid,uuid)'::regprocedure,'328e79c57e40ca14de8aec63805ccc6090990ca304dd05a0e9fd659c37dbaf5e')
  ) expected LOOP
    SELECT pg_get_functiondef(oid),proacl INTO STRICT body,grants FROM pg_proc WHERE oid=f
      AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=before_hash;
    IF f='public.gridex_commit_e66_registration_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)'::regprocedure THEN
      body:=replace(body,$old$reason:=CASE WHEN tx->'issueCodes' ? 'UTILTS_TIMEZONE_INVALID'$old$,
        $new$reason:=CASE WHEN tx->'issueCodes' IN ('["UTILTS_ISSUER_MESSAGE_REFERENCE_DUPLICATE"]'::jsonb,
          '["UTILTS_ISSUER_TRANSACTION_REFERENCE_DUPLICATE"]'::jsonb) THEN tx#>>'{issueCodes,0}'
        WHEN tx->'issueCodes' ? 'UTILTS_TIMEZONE_INVALID'$new$);
      body:=replace(body,'  digest:=encode(', $proof$  IF reason IN ('UTILTS_ISSUER_MESSAGE_REFERENCE_DUPLICATE','UTILTS_ISSUER_TRANSACTION_REFERENCE_DUPLICATE') THEN
    IF gridex_utilts_issuer.read_v1(p_company,p_source)->>'status' IS DISTINCT FROM 'qualified' THEN
      RAISE EXCEPTION 'utilts_issuer_duplicate_source_proof_required' USING ERRCODE='P0U01';
    END IF;
    PERFORM gridex_utilts_issuer.require_first_effect_v1(p_company,p_source,tx->>'transactionId','guide_rejected',tx->'issueCodes');
  END IF;
  digest:=encode($proof$);
      IF position('require_first_effect_v1' in body)=0 THEN RAISE EXCEPTION 'Missing duplicate proof'; END IF;
    ELSE
      body:=replace(body,'CASE saved.rejection_reason', $event$CASE saved.rejection_reason
    WHEN 'UTILTS_ISSUER_MESSAGE_REFERENCE_DUPLICATE' THEN 'Meddelandenumret i E66 har redan använts.'
    WHEN 'UTILTS_ISSUER_TRANSACTION_REFERENCE_DUPLICATE' THEN 'Transaktionsnumret i E66 har redan använts.'$event$);
    END IF;
    EXECUTE body;
    IF grants IS DISTINCT FROM (SELECT proacl FROM pg_proc WHERE oid=f) THEN RAISE EXCEPTION 'E66 rights changed'; END IF;
  END LOOP;
END $duplicate$;

-- Nyckelbestämmande funktioner ändras ovan, därför byggs huvudboken om sist.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
