-- Flera bolag på samma Ediel-adress och en CONTRL per fil (NY.54, R5.20, TR.08)
--
-- Ett ombud tar emot filer för sig självt och för sina uppdragsbolag på samma Ediel-id.
--
-- 1. Bolaget som står i meddelandet måste vara ett av adressens bolag. Det behöver inte vara det enda.
-- 2. Ett original utan bolag på en delad adress får den tekniska ägare som själv har id:t: en egen giltig
--    identitet utan ombudsrelation och en gällande rad i ediel_actor_settings. Finns ingen eller flera hålls det.
-- 3. En fil med flera meddelanden besvaras med en enda CONTRL, från filens eget original. Delarna får ingen egen.
--    Två olika filer med samma UNB-referens stoppas som förut. Filer med UTILTS väntar som förut på beslut (PROV.A14).
-- 4. Ett bolag kan läsa om filen som dess meddelande kom i är kvitterad, men inget om filens andra meddelanden.
-- 5. En del ärver inte brevlådans tidskälla. Den gäller bara ett hämtat mejl och stoppade delningen av hämtade filer.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Byter exakt text i en funktion som redan finns. Stämmer inte antalet träffar avbryts migreringen.
CREATE OR REPLACE FUNCTION pg_temp.replace_in_function(p_function regprocedure, p_from text, p_to text, p_times integer) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE definition text:=pg_catalog.pg_get_functiondef(p_function);
BEGIN
 IF (length(definition)-length(replace(definition,p_from,'')))/length(p_from)<>p_times THEN
  RAISE EXCEPTION 'shared_address_unexpected_function:%',p_function;
 END IF;
 EXECUTE replace(definition,p_from,p_to);
END $$;

-- 2. Den tekniska ägaren. Namn och id skrivs aldrig in här: raderna avgör.
CREATE FUNCTION gridex_ediel_technical_ack.address_owner_v1(p_companies uuid[], p_endpoint text, p_environment text, p_at timestamptz, p_several boolean) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 WITH holders AS (
  SELECT DISTINCT i.company_id FROM public.tenant_actor_identifiers i
   WHERE i.company_id=ANY(p_companies) AND i.environment=p_environment AND i.identifier_type='EdielId' AND i.identifier_value=p_endpoint
    AND i.valid_from<=p_at AND (i.valid_to IS NULL OR p_at<i.valid_to)
    AND NOT EXISTS(SELECT FROM public.tenant_counterparty_relations r WHERE r.company_id=i.company_id AND r.environment=i.environment
     AND r.relation_type='ediel_transport_agent' AND r.is_enabled AND r.valid_from<=p_at AND (r.valid_to IS NULL OR p_at<r.valid_to))
 ), owners AS (
  SELECT h.company_id FROM holders h WHERE EXISTS(SELECT FROM public.ediel_actor_settings s
   WHERE s.company_id=h.company_id AND s.environment=p_environment AND s.is_active
    AND coalesce(nullif(btrim(s.ediel_id),''),s.actor_ediel_id)=p_endpoint
    AND (s.valid_from IS NULL OR s.valid_from<=p_at::date) AND (s.valid_to IS NULL OR p_at::date<=s.valid_to))
 )
 -- Adressen har ett enda bolag: som förut. En fil med flera meddelanden kräver att bolaget själv har id:t.
 SELECT CASE WHEN cardinality(p_companies)=1 AND (NOT p_several OR EXISTS(SELECT FROM holders)) THEN p_companies[1]
  WHEN cardinality(p_companies)>1 AND (SELECT count(*) FROM owners)=1 THEN (SELECT company_id FROM owners) END
$$;

-- Är originalet en del av en fil som har delats? Då är det filen, inte delen, som får en CONTRL.
CREATE FUNCTION gridex_ediel_technical_ack.file_mail_v1(p_mail uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT split_parent_id FROM public.inbound_email_messages WHERE id=p_mail
$$;
REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.address_owner_v1(uuid[],text,text,timestamptz,boolean), gridex_ediel_technical_ack.file_mail_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- 1 och 2. Mottagningen.
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.capture_source()',
 $old$IF cardinality(cs) IS DISTINCT FROM 1 OR (NEW.company_id IS NOT NULL AND NEW.company_id IS DISTINCT FROM cs[1]) THEN RAISE EXCEPTION 'ediel_technical_endpoint_unqualified';END IF;c:=cs[1];$old$,
 $new$-- NY.54: flera bolag kan dela adressen. Meddelandets eget bolag måste vara ett av dem.
  IF NEW.company_id IS NOT NULL THEN c:=CASE WHEN NEW.company_id=ANY(cs) THEN NEW.company_id END;
  ELSE c:=gridex_ediel_technical_ack.address_owner_v1(cs,endpoint,NEW.environment,observed,
   (SELECT count(*) FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(NEW.raw_payload))t WHERE t->>'tag'='UNH')>1);END IF;
  IF c IS NULL THEN RAISE EXCEPTION 'ediel_technical_endpoint_unqualified';END IF;$new$,1);

-- 1. Svaret.
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.require_current_endpoint_v1(jsonb)',
 $old$IF cardinality(companies) IS DISTINCT FROM 1 OR companies[1] IS DISTINCT FROM c THEN$old$,
 $new$IF (c=ANY(companies)) IS NOT TRUE THEN$new$,1);

-- 3. Filens CONTRL. Delar av samma fil är inga andra original, men en annan fil med samma referens är det.
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.require_contrl_v1(public.ediel_messages)',
 $old$ evidence:=gridex_ediel_technical_ack.require_source_v1(m.company_id,source.id);$old$,
 $new$ IF gridex_ediel_technical_ack.file_mail_v1(source.inbound_email_message_id) IS NOT NULL THEN RAISE EXCEPTION 'ediel_technical_ack_file_part_has_no_contrl';END IF;
 evidence:=gridex_ediel_technical_ack.require_source_v1(m.company_id,source.id);$new$,1);
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.require_contrl_v1(public.ediel_messages)',
 $old$ WHERE old.direction='inbound' AND p.e IS NOT NULL$old$,
 $new$ WHERE old.direction='inbound' AND (source.inbound_email_message_id IS NULL OR gridex_ediel_technical_ack.file_mail_v1(old.inbound_email_message_id) IS DISTINCT FROM source.inbound_email_message_id) AND p.e IS NOT NULL$new$,1);
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.retained_source_v1(public.ediel_messages,boolean)',
 $old$   AND b.payload_sha256=r.payload_sha256 AND b.payload_sha256=encode$old$,
 $new$   AND NOT EXISTS(SELECT FROM gridex_unattributed_intake.technical_births file WHERE file.inbound_email_message_id=gridex_ediel_technical_ack.file_mail_v1(s.inbound_email_message_id))
   AND b.payload_sha256=r.payload_sha256 AND b.payload_sha256=encode$new$,1);

-- 3. Filens original. PROV.A14 gäller som förut för varje fil med UTILTS.
SELECT pg_temp.replace_in_function('gridex_unattributed_intake.selection_v1(public.inbound_ediel_parse_results)',
 $old$IF messages<1 OR messages>1 AND NOT EXISTS($old$,
 $new$IF messages<1 OR messages>1 AND EXISTS(SELECT FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH' AND (x#>>'{elements,2,0}'='PRODAT') IS NOT TRUE) AND NOT EXISTS($new$,1);

-- 3. Filens original föds före delarna och äger filens referens. Bara filens egna delar får läggas in efter det.
SELECT pg_temp.replace_in_function('gridex_unattributed_intake.guard_physical_original_v1()',
 $old$   RAISE EXCEPTION 'ediel_technical_intake_physical_reservation_required' USING ERRCODE='23514';END IF;
 ELSE$old$,
 $new$   RAISE EXCEPTION 'ediel_technical_intake_physical_reservation_required' USING ERRCODE='23514';END IF;
 ELSIF EXISTS(SELECT FROM gridex_unattributed_intake.physical_claims claim JOIN gridex_unattributed_intake.technical_births file ON file.source_message_id=claim.protected_source_id
   WHERE claim.physical_key=key AND file.inbound_email_message_id=gridex_ediel_technical_ack.file_mail_v1(NEW.inbound_email_message_id)) THEN RETURN NEW;
 ELSE$new$,1);
-- Saknades en teknisk ägare vid första försöket finns delarna redan när filens original föds.
SELECT pg_temp.replace_in_function('public.ediel_admit_unattributed_technical_source_v1(uuid,uuid,uuid,text,text)',
 $old$  SELECT gridex_ediel_technical_ack.envelope(o.raw_payload)e)x WHERE o.direction='inbound'$old$,
 $new$  SELECT gridex_ediel_technical_ack.envelope(o.raw_payload)e)x WHERE o.direction='inbound'
  AND gridex_ediel_technical_ack.file_mail_v1(o.inbound_email_message_id) IS DISTINCT FROM m.id$new$,1);

-- 5. Delens tidpunkt är filens. Tidskällan hör till det hämtade mejlet.
SELECT pg_temp.replace_in_function('public.gridex_ediel_split_interchange_child_v1(uuid,uuid,text,text)',
 'parent.received_at_source, p_raw_payload','NULL, p_raw_payload',1);

-- 4. Filens kvittens för bolaget som äger meddelandet: läge, utfall, referens och tid. Inget annat om filen lämnas ut.
CREATE FUNCTION public.ediel_read_file_acknowledgement_v1(p_company_id uuid, p_message_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT jsonb_build_object('status',CASE WHEN ack.message_sent_at IS NOT NULL THEN 'sent' WHEN ack.id IS NOT NULL THEN 'prepared' ELSE 'missing' END,
  'outcome',CASE WHEN ack.id IS NOT NULL THEN ack.ack_outcome END,'reference',ack.interchange_reference,'sentAt',ack.message_sent_at)
 FROM public.ediel_messages part JOIN public.inbound_email_messages mail ON mail.id=part.inbound_email_message_id AND mail.company_id=part.company_id
 LEFT JOIN gridex_unattributed_intake.technical_births file ON file.inbound_email_message_id=mail.split_parent_id AND file.environment=part.environment
 LEFT JOIN gridex_ediel_technical_ack.sources owner ON owner.source_message_id=file.source_message_id AND owner.status='ready'
 LEFT JOIN LATERAL (SELECT a.id,a.message_sent_at,a.ack_outcome,a.interchange_reference FROM public.ediel_messages a
  WHERE a.related_message_id=file.source_message_id AND a.company_id=owner.company_id AND a.environment=part.environment
   AND a.direction='outbound' AND a.message_family='CONTRL' ORDER BY a.message_sent_at NULLS LAST,a.created_at,a.id LIMIT 1) ack ON true
 WHERE part.id=p_message_id AND part.company_id=p_company_id AND part.direction='inbound' AND mail.split_parent_id IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public.ediel_read_file_acknowledgement_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_read_file_acknowledgement_v1(uuid,uuid) TO service_role;
-- Hämtningen känner bara filens mejl. Bara id för delarnas mejl lämnas ut; varje del behandlas sedan hos sitt bolag.
CREATE FUNCTION public.ediel_list_file_part_mails_v1(p_file_mail_ids uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT coalesce(array_agg(id ORDER BY id),'{}') FROM public.inbound_email_messages WHERE split_parent_id=ANY(p_file_mail_ids)
$$;
REVOKE ALL ON FUNCTION public.ediel_list_file_part_mails_v1(uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_list_file_part_mails_v1(uuid[]) TO service_role;
DROP FUNCTION pg_temp.replace_in_function(regprocedure,text,text,integer);

-- Keys are unchanged; the ledger is inspected again after the replaced definition.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
