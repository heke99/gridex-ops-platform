-- Uppföljning till 20261223820000. Ett underlag vars mätvärden har rättats, och där rättelsen inte är
-- avgjord, får inte lämna systemet med den gamla mängden:
--   1. en rad som köats före rättelsen stoppas precis före sändningen, och bara den raden;
--   2. en stoppad exportrad kan inte sättas till klar, köad eller skickad runt köfunktionen;
--   3. exportcentrets fil kan fråga vilka underlag som är rättade;
--   4. en fakturafil nekas även för en märkt import, och en ej överlämnad fil stoppas vid överlämningen;
--   5. en stoppad faktura hålls utanför urvalet till nästa fil, så att månadens övriga fakturor kan lämnas;
--   6. ett outfärdat utkast kan makuleras och en stoppad exportrad avbrytas av en behörig person, med spår,
--      så att månaden kan räknas om. Beslutet att fakturan står fast släpper filen som förut stoppades.
--      Det gäller även en rad som partnern har avvisat, som blev osäker eller som aldrig hann skickas;
--   7. en rad som partnern avvisar utan att mängden är rättad väntar på en behörig person, som släpper den för
--      ny sändning eller makulerar den, med spår. En omkörning av körningen gör bara om tekniska fel. Samma
--      underlag kan bara ha en levande export åt gången, och en rad som stoppas efter köningen går att makulera;
--   8. samlingsfakturans egen fil lämnas inte ut medan ett av dess underlag har en öppen rättelse;
--   9. ett makulerat utkast som aldrig har utfärdats syns inte för kunden eller partnern och ger ingen händelse.
SET lock_timeout='5s';
SET statement_timeout='120s';

-- Varför underlagets mängd inte får lämna systemet. NULL betyder att ingen öppen rättelse hindrar det.
-- Ett blandat E66-underlag saknar journal; dess rättelse står i ett eget hål tills en person har avgjort den.
CREATE FUNCTION gridex_billing_source.open_correction_reason_v1(p_company uuid,p_underlay uuid) RETURNS text
LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce(gridex_billing_source.underlay_correction_block_v1(p_company,p_underlay),
  CASE WHEN EXISTS(SELECT FROM gridex_e66_intake.mixed_billing_correction_holds h WHERE (h.company_id,h.underlay_id)=(p_company,p_underlay)
   AND NOT EXISTS(SELECT FROM gridex_billing_source.correction_decisions d WHERE (d.company_id,d.underlay_id)=(p_company,p_underlay)
    AND d.decision='invoice_stands' AND d.decided_at>=h.recorded_at)) THEN 'billing_source_correction_required' END)
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.open_correction_reason_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- En samlingsfaktura eller prisserie lämnar systemet hel, så ett rättat underlag stoppar hela fakturan.
CREATE FUNCTION gridex_billing_source.invoice_group_corrected_v1(p_company uuid,p_invoice uuid) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(SELECT FROM (
   SELECT s.billing_underlay_id FROM gridex_invoice_groups.sources s WHERE (s.company_id,s.invoice_id)=(p_company,p_invoice)
   UNION SELECT m.billing_underlay_id FROM gridex_billing_source.price_series_invoice_drafts d
    JOIN gridex_billing_source.price_series_reservation_members m ON (m.company_id,m.reservation_id)=(d.company_id,d.reservation_id)
    WHERE (d.company_id,d.invoice_id)=(p_company,p_invoice)) x
  WHERE gridex_billing_source.open_correction_reason_v1(p_company,x.billing_underlay_id) IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.invoice_group_corrected_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
-- Omvänt: de samlingsfakturor och prisserier som bär underlaget, med fakturans läge.
CREATE FUNCTION gridex_billing_source.grouped_invoice_status_v1(p_company uuid,p_underlay uuid) RETURNS TABLE(status text)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT i.status FROM public.customer_invoices i WHERE i.company_id=p_company AND (
  i.id IN (SELECT s.invoice_id FROM gridex_invoice_groups.sources s WHERE (s.company_id,s.billing_underlay_id)=(p_company,p_underlay))
  OR i.id IN (SELECT d.invoice_id FROM gridex_billing_source.price_series_reservation_members m
   JOIN gridex_billing_source.price_series_invoice_drafts d ON (d.company_id,d.reservation_id)=(m.company_id,m.reservation_id)
   WHERE (m.company_id,m.billing_underlay_id)=(p_company,p_underlay)))
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.grouped_invoice_status_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Makulerade utkast och avbrutna exportrader. Skrivs bara av gridex_release_corrected_underlay_v1 och
-- gridex_settle_rejected_partner_export_v1 nedan.
-- Exportraden och revisionsloggen kan inloggade ändra direkt, så det är kvittot som hindrar att en avbruten
-- rad släpps igen. delivery_uncertain: ett tidigare försök kan ha nått fakturapartnern utan svar.
CREATE TABLE gridex_billing_source.corrected_exits(
 object_id uuid PRIMARY KEY,company_id uuid NOT NULL,underlay_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('draft_voided','export_cancelled')),
 delivery_uncertain boolean NOT NULL,actor_user_id uuid NOT NULL,created_at timestamptz DEFAULT clock_timestamp() NOT NULL);
CREATE INDEX corrected_exits_underlay_idx ON gridex_billing_source.corrected_exits(company_id,underlay_id);
ALTER TABLE gridex_billing_source.corrected_exits ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_billing_source.corrected_exits FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_billing_source.corrected_exits FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_update_delete BEFORE UPDATE OR DELETE ON gridex_billing_source.corrected_exits FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.reject_mutation();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON gridex_billing_source.corrected_exits FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.reject_mutation();

-- Ett makulerat utkast har aldrig utfärdats och får ett eget läge, 'void'. 'cancelled' är en utfärdad faktura som sedan
-- har makulerats; den visas för kunden och partnern och ska fortsätta göra det. Alla läsvägar räknar upp de lägen de
-- visar, så ett läge som inte står där syns ingenstans. Läget är slutligt och kan inte ges till en utfärdad faktura.
ALTER TABLE public.customer_invoices DROP CONSTRAINT customer_invoices_status_check;
ALTER TABLE public.customer_invoices ADD CONSTRAINT customer_invoices_status_check
 CHECK (status = ANY (ARRAY['draft','issued','sent','paid','overdue','cancelled','credited','failed','void']));
ALTER TABLE public.customer_invoices ADD CONSTRAINT customer_invoices_void_never_issued_check CHECK (status<>'void' OR (issued_at IS NULL AND paid_at IS NULL));
CREATE FUNCTION gridex_billing_source.keep_void_invoice_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
 RAISE EXCEPTION 'void_invoice_is_final' USING ERRCODE='23514',DETAIL='Utkastet är makulerat och kan inte bli en faktura igen.';
END $$;
REVOKE ALL ON FUNCTION gridex_billing_source.keep_void_invoice_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER void_invoice_is_final BEFORE UPDATE ON public.customer_invoices FOR EACH ROW
 WHEN (OLD.status='void' AND NEW.status IS DISTINCT FROM 'void') EXECUTE FUNCTION gridex_billing_source.keep_void_invoice_v1();
-- Partnerns webhook om en faktura. Bara villkoret är nytt.
DROP TRIGGER customer_invoices_partner_api_events_v2 ON public.customer_invoices;
CREATE TRIGGER customer_invoices_partner_api_events_v2 AFTER INSERT OR UPDATE OF status, due_date, paid_at, amount_inc_vat
 ON public.customer_invoices FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM 'void') EXECUTE FUNCTION private.gridex_partner_invoice_event_v2();
-- Underlagets hål, samlingsfakturans gallring och kundens sista faktura hoppar över en makulerad faktura och ska även hoppa
-- över ett makulerat utkast. Bara villkoret byts; saknas det avbryts migreringen.
DO $patch$
DECLARE p record; v_definition text;
BEGIN
 FOR p IN SELECT * FROM (VALUES
   ('gridex_billing_source.underlay_finance_hold_v1(uuid,uuid)','customer_invoices i WHERE (i.company_id,i.billing_underlay_id)=(p_company,p_underlay) AND i.status<>''cancelled''','customer_invoices i WHERE (i.company_id,i.billing_underlay_id)=(p_company,p_underlay) AND i.status NOT IN (''cancelled'',''void'')'),
   ('public.ediel_read_grouped_invoice_retention_basis_v1(uuid,uuid,uuid)','i.status NOT IN (''paid'',''cancelled'',''credited'')','i.status NOT IN (''paid'',''cancelled'',''credited'',''void'')'),
   ('public.gridex_portal_relationship_state_v1(uuid)','i.status <> ''cancelled'') AS final_invoice_at','i.status NOT IN (''cancelled'',''void'')) AS final_invoice_at')
  ) v(signature,before,after)
 LOOP
  v_definition:=pg_get_functiondef(p.signature::regprocedure);
  IF (length(v_definition)-length(replace(v_definition,p.before,'')))/length(p.before)<>1 THEN RAISE EXCEPTION 'void_invoice_function_changed: %',p.signature; END IF;
  EXECUTE replace(v_definition,p.before,p.after);
 END LOOP;
END $patch$;

-- Exportcentrets fil: vilka av bolagets underlag som är rättade, med skälet. Ett underlag som inte finns
-- hos bolaget kan inte prövas, och då ges inget svar alls.
CREATE FUNCTION public.gridex_corrected_billing_underlays_v1(p_company_id uuid,p_underlay_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_result jsonb;
BEGIN
 IF p_company_id IS NULL OR p_underlay_ids IS NULL OR cardinality(p_underlay_ids)>1000 OR array_position(p_underlay_ids,NULL) IS NOT NULL THEN
  RAISE EXCEPTION 'billing_correction_scope_invalid' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT FROM unnest(p_underlay_ids) i(id) WHERE NOT EXISTS(SELECT FROM public.billing_underlays u WHERE (u.company_id,u.id)=(p_company_id,i.id))) THEN
  RAISE EXCEPTION 'billing_underlay_unavailable' USING ERRCODE='P0002'; END IF;
 SELECT coalesce(jsonb_object_agg(x.id,x.reason) FILTER(WHERE x.reason IS NOT NULL),'{}'::jsonb) INTO v_result
 FROM (SELECT DISTINCT i.id,gridex_billing_source.open_correction_reason_v1(p_company_id,i.id) reason FROM unnest(p_underlay_ids) i(id)) x;
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.gridex_corrected_billing_underlays_v1(uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_corrected_billing_underlays_v1(uuid,uuid[]) TO service_role;

-- Precis före nätanropet till fakturapartnern: en köad rad vars mängd har rättats stoppas ensam. Körs under
-- sändningens lås. Svaret är körningens alla osända rättade rader, dess avbrutna rader och de rader vars underlag redan
-- är på väg ut i en annan export, så att resten kan skickas.
-- En rättelse i en annan transaktion syns inte förrän den är sparad, men den håller underlagets rad. Går raden inte
-- att låsa genast avbryts därför anropet: inget skickas, inget väntar, och sändningen kan göras om.
-- Partnerexporten blir 'failed', inte 'cancelled': ett avbrutet försök kan ha nått partnern utan att
-- svaret sparades. Underlaget räknas därför som exporterat tills en person har avbrutit exporten
-- (gridex_release_corrected_underlay_v1).
CREATE FUNCTION public.gridex_hold_corrected_billing_export_items_v1(p_company_id uuid,p_export_run_id uuid,p_actor_user_id uuid DEFAULT NULL::uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_item public.billing_export_run_items%rowtype; v_reason text; v_queued uuid[]; v_corrected uuid[]:=ARRAY[]::uuid[]; v_cancelled uuid[]:=ARRAY[]::uuid[]; v_duplicate uuid[]:=ARRAY[]::uuid[]; v_held uuid[]:=ARRAY[]::uuid[];
 v_text constant text:='Mätvärdena är rättade. Beräkna om eller avgör uppgiften innan raden exporteras.';
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_export_run_id::text||':queue',0));
 PERFORM 1 FROM public.billing_export_runs r WHERE (r.id,r.company_id)=(p_export_run_id,p_company_id) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'billing_export_run_not_found' USING ERRCODE='P0002'; END IF;
 v_queued:=ARRAY(SELECT i.billing_underlay_id FROM public.billing_export_run_items i WHERE i.company_id=p_company_id AND i.billing_export_run_id=p_export_run_id
  AND i.export_status='queued' AND i.billing_underlay_id IS NOT NULL);
 BEGIN
  PERFORM u.id FROM public.billing_underlays u WHERE u.company_id=p_company_id AND u.id=ANY(v_queued) ORDER BY u.id FOR UPDATE OF u NOWAIT;
  PERFORM b.underlay_id FROM gridex_billing_source.underlay_bindings b WHERE b.company_id=p_company_id AND b.underlay_id=ANY(v_queued) ORDER BY b.underlay_id FOR UPDATE OF b NOWAIT;
 EXCEPTION WHEN lock_not_available THEN RAISE EXCEPTION 'invoice_correction_source_busy' USING ERRCODE='55P03'; END;
 FOR v_item IN SELECT * FROM public.billing_export_run_items i WHERE i.company_id=p_company_id AND i.billing_export_run_id=p_export_run_id
  AND i.export_status NOT IN ('sent','acknowledged') AND i.partner_result_type<>'accepted' ORDER BY i.created_at,i.id FOR UPDATE
 LOOP
  IF EXISTS(SELECT FROM gridex_billing_source.corrected_exits x WHERE x.object_id=v_item.id AND x.kind='export_cancelled') THEN v_cancelled:=v_cancelled||v_item.id; CONTINUE; END IF;
  v_reason:=gridex_billing_source.open_correction_reason_v1(p_company_id,v_item.billing_underlay_id);
  IF v_reason IS NULL THEN
   IF v_item.status='blocked' AND v_item.export_status='blocked' AND v_item.blocker_reasons @> '[{"code":"billing_export_already_active"}]' THEN v_duplicate:=v_duplicate||v_item.id; END IF;
   CONTINUE; END IF;
  v_corrected:=v_corrected||v_item.id;
  -- En rad som hålls av kundens begränsning (GDPR) är inte köad och behåller sitt hål.
  IF v_item.export_status<>'queued' THEN CONTINUE; END IF;
  UPDATE public.billing_export_run_items SET status='blocked',readiness_status='blocked',export_status='blocked',
   blocker_reasons=coalesce(blocker_reasons,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('code',v_reason,'severity','blocked')),
   last_error=v_text,queued_at=NULL,failed_at=now(),updated_at=now() WHERE (id,company_id)=(v_item.id,p_company_id);
  UPDATE public.partner_exports SET status='failed',failed_at=now(),failure_reason=v_text,updated_at=now(),updated_by=p_actor_user_id
   WHERE (id,company_id)=(v_item.partner_export_id,p_company_id) AND status='queued';
  v_held:=v_held||v_item.id;
 END LOOP;
 IF cardinality(v_held)>0 THEN PERFORM public.gridex_refresh_billing_export_run(p_company_id,p_export_run_id); END IF;
 RETURN jsonb_build_object('heldItemIds',to_jsonb(v_held),'correctedItemIds',to_jsonb(v_corrected),'cancelledItemIds',to_jsonb(v_cancelled),'duplicateItemIds',to_jsonb(v_duplicate));
END $$;
REVOKE ALL ON FUNCTION public.gridex_hold_corrected_billing_export_items_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_hold_corrected_billing_export_items_v1(uuid,uuid,uuid) TO service_role;

-- Inloggade med skrivrätt får ändra exportrader direkt. En rad vars mängd har rättats får då inte släppas,
-- köas, pekas om eller visas som skickad. Systemet får fortfarande skriva ett verkligt leveranskvitto.
-- En ny körning får bära raden, stoppad eller ännu inte köad: köfunktionen stoppar den.
CREATE FUNCTION gridex_billing_source.keep_corrected_export_item_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_system boolean:=coalesce(current_setting('role',true),'')='service_role'; v_underlay uuid:=NEW.billing_underlay_id; v_reason text;
 v_delivered boolean:=NEW.status IN ('sent','acknowledged') OR NEW.export_status IN ('sent','acknowledged') OR NEW.partner_result_type='accepted';
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.export_status<>'queued' AND (v_system OR NOT v_delivered) THEN RETURN NEW; END IF;
 ELSE
  -- Kvittot och fakturans spegling följer radens id. Ingen byter det, inte heller systemet.
  IF (NEW.id,NEW.company_id) IS DISTINCT FROM (OLD.id,OLD.company_id) THEN
   RAISE EXCEPTION 'billing_export_item_identity_fixed' USING ERRCODE='23514',DETAIL='En exportrad kan inte byta id eller bolag.'; END IF;
  -- En avbruten rad släpps aldrig igen, inte heller om fakturan senare får stå fast: ett försök kan ha nått partnern.
  IF (NEW.status,NEW.export_status) IS DISTINCT FROM ('blocked','blocked')
   AND EXISTS(SELECT FROM gridex_billing_source.corrected_exits x WHERE x.object_id=OLD.id AND x.kind='export_cancelled') THEN
   RAISE EXCEPTION 'corrected_export_cancelled' USING ERRCODE='23514',DETAIL='Exportraden är avbruten och kan inte skickas.'; END IF;
  v_delivered:=v_delivered AND NOT (OLD.status IN ('sent','acknowledged') OR OLD.export_status IN ('sent','acknowledged') OR OLD.partner_result_type='accepted');
  IF NOT (v_delivered AND NOT v_system)
   AND NOT (OLD.status='blocked' AND NEW.status NOT IN ('blocked','cancelled') AND NOT (v_system AND v_delivered))
   AND NOT (NEW.export_status='queued' AND OLD.export_status<>'queued')
   AND NEW.billing_underlay_id IS NOT DISTINCT FROM OLD.billing_underlay_id THEN RETURN NEW; END IF;
  -- Raden bär det gamla underlagets mängd även när den pekas om.
  v_underlay:=coalesce(OLD.billing_underlay_id,NEW.billing_underlay_id);
 END IF;
 SELECT gridex_billing_source.open_correction_reason_v1(u.company_id,u.id) INTO v_reason FROM public.billing_underlays u WHERE u.id=v_underlay;
 IF v_reason IS NOT NULL THEN
  RAISE EXCEPTION '%',v_reason USING ERRCODE='23514',DETAIL='Mätvärdena är rättade. Beräkna om eller avgör uppgiften innan raden exporteras.'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_billing_source.keep_corrected_export_item_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER billing_underlay_corrected_guard BEFORE INSERT OR UPDATE OF id,company_id,status,export_status,partner_result_type,billing_underlay_id
 ON public.billing_export_run_items FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.keep_corrected_export_item_v1();

-- Inloggade med skrivrätt når tabellerna direkt. Spåren av köning, sändning, kvitto och fakturans läge avgör om en
-- mängd kan ha lämnat systemet, och radens innehåll är det som partnern får. De skrivs därför bara av systemet, även
-- före en rättelse: annars kan spåret suddas eller mängden bytas i förväg. Det gäller också exportradens läge, beredskap
-- och felorsak: med dem kan en avvisad rad göras klar eller en osäker rad döljas förbi beslutet. Kolumnerna står i
-- triggern. Rader utan fakturaunderlag ändras som förut.
CREATE FUNCTION gridex_billing_source.keep_delivery_trace_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_new jsonb:=to_jsonb(NEW); v_old jsonb; v_out jsonb:='["queued","sent","acknowledged"]'; v_run boolean:=TG_TABLE_NAME='billing_export_runs'; v_refused boolean;
BEGIN
 IF coalesce(current_setting('role',true),'') NOT IN ('authenticated','anon') THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  -- En rad som lånar systemets nyckel eller pekare skulle ta över en annan rads export, och en påhittad faktura eller
  -- ett påhittat kvitto skulle låta den gamla mängden stå fast.
  v_refused:=nullif(v_new->>'idempotency_key','') IS NOT NULL OR CASE TG_TABLE_NAME
   WHEN 'partner_exports' THEN v_new->>'billing_underlay_id' IS NOT NULL OR v_new->>'export_kind'='billing_underlay'
   WHEN 'customer_invoices' THEN coalesce(v_new->>'billing_underlay_id',v_new->>'invoice_export_item_id',v_new->>'partner_export_id') IS NOT NULL
   WHEN 'billing_export_runs' THEN v_new->>'status'<>'draft' OR v_new->'partner_response_log' IS DISTINCT FROM '[]'::jsonb OR coalesce(v_new->>'last_partner_response_at',v_new->>'partner_locked_at') IS NOT NULL
   ELSE coalesce(v_new->>'billing_underlay_id',v_new->>'partner_export_id') IS NOT NULL OR v_out ? (v_new->>'status') OR v_out ? (v_new->>'export_status') OR v_new->>'partner_result_type'='accepted'
    OR coalesce(v_new->>'sent_at',v_new->>'acknowledged_at') IS NOT NULL END;
 ELSE
  v_old:=to_jsonb(OLD);
  -- En lös rad kan inte heller kopplas till ett underlag i efterhand.
  IF NOT v_run AND coalesce(v_old->>'billing_underlay_id',v_old->>'invoice_export_item_id',v_old->>'partner_export_id',
   v_new->>'billing_underlay_id',v_new->>'invoice_export_item_id',v_new->>'partner_export_id') IS NULL THEN RETURN NEW; END IF;
  v_refused:=EXISTS(SELECT FROM unnest(TG_ARGV) k WHERE v_new->k IS DISTINCT FROM v_old->k);
 END IF;
 IF v_refused THEN RAISE EXCEPTION 'billing_delivery_trace_protected' USING ERRCODE='42501',DETAIL='Uppgifter om köning, sändning och fakturans läge skrivs bara av systemet.'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_billing_source.keep_delivery_trace_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER billing_underlay_delivery_trace_guard BEFORE INSERT OR UPDATE ON public.billing_export_run_items FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.keep_delivery_trace_v1(
 'billing_export_run_id','export_run_id','customer_id','contract_id','site_id','metering_point_id','billing_underlay_id','partner_export_id','idempotency_key','status','readiness_status','export_status','last_error','blocker_reasons','partner_result_type','partner_response_log','last_partner_response_at',
 'queued_at','sent_at','acknowledged_at','failed_at','sent_by','retry_count','external_reference','adapter_key','payload_version','payload','payload_snapshot','adapter_payload_snapshot','pricing_line_items',
 'invoice_recipient','invoice_email','invoice_reference','invoice_address_snapshot','site_address_snapshot','billing_level','consolidated_invoice','consolidated_invoice_group_key','energy_direction','settlement_type',
 'source_type','source_id','period_start','period_end','customer_billing_profile_revision','created_at');
CREATE TRIGGER billing_underlay_delivery_trace_guard BEFORE INSERT OR UPDATE ON public.partner_exports FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.keep_delivery_trace_v1(
 'id','company_id','customer_id','site_id','metering_point_id','billing_underlay_id','export_kind','target_system','status','idempotency_key','payload','response_payload','partner_response_log','last_partner_response_at',
 'queued_at','sent_at','acknowledged_at','failed_at','failure_reason','retry_count','external_reference','export_batch_key','adapter_key','payload_version','created_at');
CREATE TRIGGER billing_underlay_delivery_trace_guard BEFORE INSERT OR UPDATE ON public.billing_export_runs FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.keep_delivery_trace_v1(
 'id','company_id','period_month','target_system','export_format','status','rows_total','rows_ready','rows_blocked','rows_exported','rows_queued','rows_sent','rows_acknowledged','rows_failed','rows_rejected',
 'blocker_summary','partner_response_log','last_partner_response_at','idempotency_key','billing_automation_run_id','partner_locked_at','partner_lock_reason','payload_hash','adapter_key','payload_version','created_at','created_by');
CREATE TRIGGER billing_underlay_delivery_trace_guard BEFORE INSERT OR UPDATE ON public.customer_invoices FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.keep_delivery_trace_v1(
 'id','company_id','customer_id','billing_underlay_id','invoice_export_item_id','partner_export_id','status','issued_at','paid_at','invoice_number');

-- Märket på ett importerat underlag är hela rättelsen; tas det bort är den gamla mängden fri. Ett underlag med öppen
-- rättelse avgörs genom uppgiften, inte genom att raden ändras. Underlagets egna uppgifter om export och faktura låter
-- mängden stå fast och skrivs därför bara av systemet, även före en rättelse. Systemets egna triggrar berörs inte.
CREATE FUNCTION gridex_billing_source.keep_corrected_underlay_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF coalesce(current_setting('role',true),'') NOT IN ('authenticated','anon') THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.status='exported' OR NEW.exported_at IS NOT NULL OR NEW.invoice_export_locked_at IS NOT NULL OR NEW.invoice_readiness_status IN ('invoiced','credited') THEN
   RAISE EXCEPTION 'billing_delivery_trace_protected' USING ERRCODE='42501',DETAIL='Uppgifter om export och faktura skrivs bara av systemet.'; END IF;
  RETURN NEW;
 END IF;
 IF gridex_billing_source.open_correction_reason_v1(OLD.company_id,OLD.id) IS NOT NULL THEN
  RAISE EXCEPTION 'billing_corrected_underlay_protected' USING ERRCODE='42501',DETAIL='Mätvärdena är rättade. Avgör uppgiften i stället för att ändra underlaget.'; END IF;
 IF (NEW.exported_at,NEW.invoice_export_locked_at,NEW.status='exported',coalesce(NEW.invoice_readiness_status IN ('invoiced','credited'),false))
  IS DISTINCT FROM (OLD.exported_at,OLD.invoice_export_locked_at,OLD.status='exported',coalesce(OLD.invoice_readiness_status IN ('invoiced','credited'),false)) THEN
  RAISE EXCEPTION 'billing_delivery_trace_protected' USING ERRCODE='42501',DETAIL='Uppgifter om export och faktura skrivs bara av systemet.'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_billing_source.keep_corrected_underlay_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER billing_underlay_corrected_guard BEFORE INSERT OR UPDATE ON public.billing_underlays FOR EACH ROW WHEN (pg_trigger_depth()=0) EXECUTE FUNCTION gridex_billing_source.keep_corrected_underlay_v1();

-- Fakturafilen prövade bara rättelsejournalen och E66-hålet, även efter ett beslut. Bara det sista villkoret är ändrat.
CREATE OR REPLACE FUNCTION gridex_billing_source.assert_invoice_sources_uncorrected_v1(p_company uuid, p_underlays uuid[]) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_locked integer;
BEGIN
  IF p_company IS NULL OR coalesce(cardinality(p_underlays),0)=0
     OR array_position(p_underlays,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'invoice_correction_scope_unavailable' USING ERRCODE='23514';
  END IF;
  IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
    RAISE EXCEPTION 'invoice_correction_read_committed_required' USING ERRCODE='25001';
  END IF;

  -- Bind a previously unbound legacy underlay as well. FK key-share cannot
  -- overlap these strong locks, even if a correction was still uncommitted.
  BEGIN
    PERFORM u.id
      FROM public.billing_underlays u
      WHERE u.company_id=p_company AND u.id=ANY(p_underlays)
      ORDER BY u.id FOR UPDATE OF u NOWAIT;
    GET DIAGNOSTICS v_locked=ROW_COUNT;
    IF v_locked<>(SELECT count(DISTINCT id) FROM unnest(p_underlays) AS ids(id)) THEN
      RAISE EXCEPTION 'invoice_correction_scope_unavailable' USING ERRCODE='23514';
    END IF;

    PERFORM b.underlay_id
      FROM gridex_billing_source.underlay_bindings b
      WHERE b.company_id=p_company AND b.underlay_id=ANY(p_underlays)
      ORDER BY b.underlay_id FOR UPDATE OF b NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'invoice_correction_source_busy' USING ERRCODE='55P03';
  END;

  -- Separate VOLATILE command under READ COMMITTED, after taking both locks.
  -- Journalen, E66-hålet och en importmärkning hindrar så länge ingen har beslutat att fakturan står fast.
  IF EXISTS (SELECT FROM unnest(p_underlays) AS ids(id)
    WHERE gridex_billing_source.open_correction_reason_v1(p_company,ids.id) IS NOT NULL) THEN
    RAISE EXCEPTION 'billing_source_correction_required' USING ERRCODE='23514';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.assert_invoice_sources_uncorrected_v1(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;

-- Vilka av de hållna fakturorna som hölls för en rättelse och inte för en begränsning av behandling.
ALTER TABLE public.invoice_export_file_stops
 ADD COLUMN corrected_item_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
 ADD COLUMN corrected_group_invoice_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
 ADD CONSTRAINT invoice_export_file_stops_corrected CHECK (corrected_item_ids<@held_item_ids AND corrected_group_invoice_ids<@held_group_invoice_ids);
COMMENT ON TABLE public.invoice_export_file_stops IS 'Invoice files stopped before handoff because they contain data under a GDPR art. 18 restriction, or invoices whose metering values were corrected and the correction is undecided.';

-- Överlämningen av en skapad fakturafil. Rättelsekontrollen är ny; kundens begränsning prövas som förut.
CREATE OR REPLACE FUNCTION public.gridex_begin_invoice_file_transfer_v1(p_company_id uuid, p_file_id uuid, p_actor_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_file public.invoice_export_files%rowtype;
  v_stop public.invoice_export_file_stops%rowtype;
  v_item public.invoice_export_items%rowtype;
  v_mixed boolean;
  v_item_ids uuid[];
  v_group_ids uuid[];
  v_restricted_items uuid[];
  v_restricted_groups uuid[] := ARRAY[]::uuid[];
  v_released_items uuid[] := ARRAY[]::uuid[];
  v_released_groups uuid[];
  v_members jsonb := '[]'::jsonb;
  v_group uuid;
  v_restricted uuid[];
  v_hold uuid;
  v_transfer uuid;
  v_handed_off boolean;
  v_corrected_items uuid[] := ARRAY[]::uuid[];
  v_corrected_groups uuid[] := ARRAY[]::uuid[];
BEGIN
  PERFORM public.gridex_invoice_export_hold_actor_v1(p_company_id, p_actor_user_id);
  IF p_file_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'invoice_file_not_found';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('invoice-file-transfer:' || p_company_id::text || ':' || p_file_id::text, 0));
  SELECT * INTO v_file FROM public.invoice_export_files WHERE company_id = p_company_id AND id = p_file_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'invoice_file_not_found';
  END IF;
  SELECT * INTO v_stop FROM public.invoice_export_file_stops WHERE company_id = p_company_id AND file_id = p_file_id;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'stopped', 'fileId', p_file_id, 'stoppedAt', v_stop.stopped_at,
      'heldItemIds', to_jsonb(v_stop.held_item_ids), 'heldGroupInvoiceIds', to_jsonb(v_stop.held_group_invoice_ids),
      'releasedItemIds', to_jsonb(v_stop.released_item_ids), 'releasedGroupInvoiceIds', to_jsonb(v_stop.released_group_invoice_ids),
      'correctedItemIds', to_jsonb(v_stop.corrected_item_ids), 'correctedGroupInvoiceIds', to_jsonb(v_stop.corrected_group_invoice_ids),
      'rebuiltFileId', v_stop.rebuilt_file_id, 'billingMonth', v_file.billing_month, 'provider', v_file.provider,
      'environment', v_file.environment, 'mixed', v_file.preparation_kind IS NOT NULL);
  END IF;

  v_mixed := v_file.preparation_kind IS NOT NULL;
  IF v_mixed THEN
    SELECT coalesce(array_agg(m.item_id ORDER BY m.item_id) FILTER (WHERE m.item_id IS NOT NULL), ARRAY[]::uuid[]),
           coalesce(array_agg(m.group_invoice_id ORDER BY m.group_invoice_id) FILTER (WHERE m.group_invoice_id IS NOT NULL), ARRAY[]::uuid[]),
           coalesce(jsonb_agg(jsonb_build_object('position', m.position, 'itemId', m.item_id, 'groupInvoiceId', m.group_invoice_id)
             ORDER BY m.position), '[]'::jsonb)
      INTO v_item_ids, v_group_ids, v_members
    FROM gridex_invoice_file_archive.mixed_members m WHERE m.company_id = p_company_id AND m.file_id = p_file_id;
  ELSE
    SELECT coalesce(array_agg((r ->> 'invoice_export_item_id')::uuid ORDER BY (r ->> 'invoice_export_item_id')::uuid), ARRAY[]::uuid[])
      INTO v_item_ids FROM jsonb_array_elements(v_file.rows) r;
    v_group_ids := ARRAY[]::uuid[];
  END IF;

  SELECT coalesce(array_agg(i.id ORDER BY i.id), ARRAY[]::uuid[]) INTO v_restricted_items
  FROM public.invoice_export_items i
  WHERE i.company_id = p_company_id AND i.id = ANY (v_item_ids)
    AND public.gridex_customer_processing_restricted_v1(p_company_id, i.customer_id, 'invoice_export');
  FOREACH v_group IN ARRAY v_group_ids LOOP
    IF cardinality(public.gridex_invoice_export_restricted_customers_v1(p_company_id,
         public.gridex_invoice_group_customers_v1(p_company_id, v_group))) > 0 THEN
      v_restricted_groups := v_restricted_groups || v_group;
    END IF;
  END LOOP;

  -- Already handed off (or a legacy file of unknown handoff, or an invoice in it
  -- already reached the provider): never rebuild, nothing is resent.
  v_handed_off := v_file.handoff_phase IS DISTINCT FROM 'created'
    OR EXISTS (SELECT 1 FROM public.invoice_export_file_transfers t WHERE t.company_id = p_company_id AND t.file_id = p_file_id)
    OR EXISTS (SELECT 1 FROM public.invoice_export_items i WHERE i.company_id = p_company_id AND i.id = ANY (v_item_ids)
               AND (i.status <> 'pending' OR i.export_file_id IS DISTINCT FROM p_file_id
                    OR i.provider_invoice_guid IS NOT NULL OR i.provider_invoice_id IS NOT NULL));
  -- Rättade mätvärden som ingen har avgjort: en fil som inte har lämnats över stoppas. En redan
  -- överlämnad fil är historik och får hämtas igen. Kundens begränsning (GDPR) går alltid först.
  IF NOT v_handed_off THEN
    SELECT coalesce(array_agg(i.id ORDER BY i.id), ARRAY[]::uuid[]) INTO v_corrected_items
    FROM public.invoice_export_items i
    WHERE i.company_id = p_company_id AND i.id = ANY (v_item_ids) AND NOT (i.id = ANY (v_restricted_items))
      AND gridex_billing_source.open_correction_reason_v1(p_company_id, i.billing_underlay_id) IS NOT NULL;
    SELECT coalesce(array_agg(g ORDER BY g), ARRAY[]::uuid[]) INTO v_corrected_groups
    FROM unnest(v_group_ids) g
    WHERE NOT (g = ANY (v_restricted_groups)) AND gridex_billing_source.invoice_group_corrected_v1(p_company_id, g);
  END IF;

  IF cardinality(v_restricted_items || v_restricted_groups || v_corrected_items || v_corrected_groups) = 0 THEN
    INSERT INTO public.invoice_export_file_transfers (company_id, file_id, transferred_by)
    VALUES (p_company_id, p_file_id, p_actor_user_id) RETURNING id INTO v_transfer;
    RETURN jsonb_build_object('status', 'allowed', 'fileId', p_file_id, 'transferId', v_transfer);
  END IF;

  IF v_handed_off THEN
    PERFORM public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id, 'invoice_export_file', p_file_id,
      'invoice_export_file.transfer_refused', jsonb_build_object('reason', 'restricted_after_handoff',
        'restricted_item_ids', to_jsonb(v_restricted_items), 'restricted_group_invoice_ids', to_jsonb(v_restricted_groups)));
    RETURN jsonb_build_object('status', 'restricted_after_handoff', 'fileId', p_file_id,
      'restrictedItemIds', to_jsonb(v_restricted_items), 'restrictedGroupInvoiceIds', to_jsonb(v_restricted_groups));
  END IF;

  -- Stop the file: hold the restricted and the corrected members, release the allowed ones for a new file.
  FOR v_item IN
    SELECT * FROM public.invoice_export_items i
    WHERE i.company_id = p_company_id AND i.id = ANY (v_item_ids) ORDER BY i.id FOR UPDATE
  LOOP
    IF v_item.id = ANY (v_restricted_items) THEN
      PERFORM public.gridex_invoice_export_hold_item_v1(v_item, p_actor_user_id, 'transfer', p_file_id);
    ELSIF v_item.id = ANY (v_corrected_items) THEN
      -- Fakturan väntar på beslutet. Den följer inte med till den nya filen.
      UPDATE public.invoice_export_items SET export_file_id = NULL, provider_status = 'file_stopped',
        error_code = 'billing_source_correction_required', updated_at = now()
      WHERE company_id = p_company_id AND id = v_item.id;
    ELSE
      UPDATE public.invoice_export_items SET export_file_id = NULL, provider_status = 'file_stopped', updated_at = now()
      WHERE company_id = p_company_id AND id = v_item.id;
      v_released_items := v_released_items || v_item.id;
    END IF;
  END LOOP;
  FOREACH v_group IN ARRAY v_restricted_groups LOOP
    v_restricted := public.gridex_invoice_export_restricted_customers_v1(p_company_id,
      public.gridex_invoice_group_customers_v1(p_company_id, v_group));
    INSERT INTO public.invoice_export_restriction_holds (company_id, customer_id, group_invoice_id, stage, stopped_file_id, held_by)
    VALUES (p_company_id, v_restricted[1], v_group, 'transfer', p_file_id, p_actor_user_id)
    ON CONFLICT DO NOTHING RETURNING id INTO v_hold;
    PERFORM public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id, 'invoice_group', v_group,
      'invoice_export.restriction_held', jsonb_build_object('hold_id', v_hold, 'restricted_customer_ids', to_jsonb(v_restricted),
        'stage', 'transfer', 'stopped_file_id', p_file_id));
  END LOOP;
  SELECT coalesce(array_agg(g ORDER BY g), ARRAY[]::uuid[]) INTO v_released_groups
  FROM unnest(v_group_ids) g WHERE NOT (g = ANY (v_restricted_groups || v_corrected_groups));
  -- A consolidated or individual invoice may belong to one mixed file only; the
  -- membership of the stopped file is preserved on the stop row.
  IF v_mixed THEN
    DELETE FROM gridex_invoice_file_archive.mixed_members WHERE company_id = p_company_id AND file_id = p_file_id;
  END IF;

  INSERT INTO public.invoice_export_file_stops (company_id, file_id, stopped_by, held_item_ids, held_group_invoice_ids,
    released_item_ids, released_group_invoice_ids, mixed_members, corrected_item_ids, corrected_group_invoice_ids)
  VALUES (p_company_id, p_file_id, p_actor_user_id, v_restricted_items || v_corrected_items, v_restricted_groups || v_corrected_groups,
    v_released_items, v_released_groups, v_members, v_corrected_items, v_corrected_groups);
  PERFORM public.gridex_invoice_export_hold_audit_v1(p_company_id, p_actor_user_id, 'invoice_export_file', p_file_id,
    'invoice_export_file.stopped', jsonb_build_object('held_item_count', cardinality(v_restricted_items || v_corrected_items),
      'held_group_count', cardinality(v_restricted_groups || v_corrected_groups),
      'corrected_item_count', cardinality(v_corrected_items), 'corrected_group_count', cardinality(v_corrected_groups), 'released_item_count', cardinality(v_released_items),
      'released_group_count', cardinality(v_released_groups)));
  RETURN jsonb_build_object('status', 'stopped', 'fileId', p_file_id, 'stoppedAt', now(),
    'heldItemIds', to_jsonb(v_restricted_items || v_corrected_items), 'heldGroupInvoiceIds', to_jsonb(v_restricted_groups || v_corrected_groups),
    'correctedItemIds', to_jsonb(v_corrected_items), 'correctedGroupInvoiceIds', to_jsonb(v_corrected_groups),
    'releasedItemIds', to_jsonb(v_released_items), 'releasedGroupInvoiceIds', to_jsonb(v_released_groups),
    'rebuiltFileId', NULL, 'billingMonth', v_file.billing_month, 'provider', v_file.provider,
    'environment', v_file.environment, 'mixed', v_mixed);
END $$;
REVOKE ALL ON FUNCTION public.gridex_begin_invoice_file_transfer_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_begin_invoice_file_transfer_v1(uuid,uuid,uuid) TO service_role;

-- Urvalet till nästa fil. En godkänd faktura med öppen rättelse hålls utanför, som en GDPR-spärrad, annars
-- nekas hela månadens fil. Bara det villkoret är nytt.
CREATE OR REPLACE FUNCTION public.gridex_preview_invoice_file_selection_v2(p_company_id uuid, p_billing_month text, p_provider text, p_environment text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_selection jsonb; v_matching_scope boolean;
BEGIN
 SELECT coalesce(jsonb_agg(jsonb_build_object('itemId',item.id,'reviewHash',item.metadata->'approval'->>'review_hash',
   'approvedAt',item.metadata->'approval'->>'approved_at','approvedBy',item.metadata->'approval'->>'approved_by') ORDER BY item.id),'[]'::jsonb),
 coalesce(bool_and(item.provider IS NOT DISTINCT FROM p_provider AND item.environment IS NOT DISTINCT FROM p_environment),true)
 INTO v_selection,v_matching_scope FROM (
  SELECT i.id,i.metadata,i.provider,i.environment FROM public.invoice_export_items i
  JOIN public.invoice_export_runs run ON run.id=i.export_run_id AND run.company_id=i.company_id
  WHERE i.company_id=p_company_id AND i.status='pending' AND i.export_file_id IS NULL
   AND i.metadata->'approval'->>'status'='approved'
   AND run.billing_month=p_billing_month AND run.provider=p_provider AND run.environment=p_environment
   AND gridex_billing_source.open_correction_reason_v1(p_company_id,i.billing_underlay_id) IS NULL
  ORDER BY i.id LIMIT 1001
 ) item;
 IF jsonb_array_length(v_selection)>1000 THEN RAISE EXCEPTION 'invoice_file_selection_too_large' USING ERRCODE='22023'; END IF;
 IF v_matching_scope IS NOT TRUE THEN RAISE EXCEPTION 'invoice_file_selection_changed' USING ERRCODE='40001'; END IF;
 RETURN v_selection;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_preview_invoice_file_selection_v2(uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_preview_invoice_file_selection_v2(uuid,text,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.gridex_preview_mixed_invoice_group_selection_v1(p_company_id uuid, p_billing_month text, p_environment text, p_actor_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE selected jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR
    public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.export') IS NOT TRUE THEN
   RAISE EXCEPTION 'invoice_file_prepare_forbidden' USING ERRCODE='42501';
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('invoiceId',g.invoice_id,'reviewHash',g.review_hash) ORDER BY g.invoice_id),'[]'::jsonb)
 INTO selected FROM (
   SELECT d.invoice_id,o.review_hash
   FROM gridex_invoice_groups.drafts d
   JOIN gridex_invoice_groups.issue_outcomes o ON o.company_id=d.company_id AND o.invoice_id=d.invoice_id AND o.outcome='issued'
   JOIN gridex_invoice_groups.customer_documents f ON f.company_id=d.company_id AND f.invoice_id=d.invoice_id
   JOIN public.customer_invoices i ON i.company_id=d.company_id AND i.id=d.invoice_id AND i.status='issued'
   WHERE d.company_id=p_company_id AND d.billing_month=p_billing_month AND d.environment=p_environment AND d.provider='file_export'
     AND NOT EXISTS (SELECT FROM gridex_invoice_file_archive.mixed_members m WHERE m.company_id=d.company_id AND m.group_invoice_id=d.invoice_id)
     AND NOT gridex_billing_source.invoice_group_corrected_v1(d.company_id,d.invoice_id)
   ORDER BY d.invoice_id LIMIT 1001
 ) g;
 IF jsonb_array_length(selected)>1000 THEN RAISE EXCEPTION 'invoice_file_selection_too_large' USING ERRCODE='22023'; END IF;
 RETURN selected;
END
$$;
REVOKE ALL ON FUNCTION public.gridex_preview_mixed_invoice_group_selection_v1(uuid,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_preview_mixed_invoice_group_selection_v1(uuid,text,text,uuid) TO service_role;

-- De fakturor som urvalet ovan håller utanför, så att sidan kan visa hur många de är, varför och vad som kan göras.
-- customerId behövs för den gemensamma masken för skyddade kunder.
CREATE FUNCTION public.gridex_list_corrected_invoice_holds_v1(p_company_id uuid,p_billing_month text,p_provider text,p_environment text,p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_result jsonb;
BEGIN
 PERFORM public.gridex_invoice_export_hold_actor_v1(p_company_id,p_actor_user_id);
 SELECT coalesce(jsonb_agg(jsonb_build_object('invoiceExportItemId',h.item_id,'groupInvoiceId',h.group_id,
  'invoiceReference',h.reference,'customerId',h.customer_id,'customerNumber',c.customer_number) ORDER BY c.customer_number,coalesce(h.item_id,h.group_id)),'[]'::jsonb)
 INTO v_result FROM (
  SELECT i.id item_id,NULL::uuid group_id,NULL::text reference,i.customer_id FROM public.invoice_export_items i
  JOIN public.invoice_export_runs run ON run.id=i.export_run_id AND run.company_id=i.company_id
  WHERE i.company_id=p_company_id AND i.status='pending' AND i.export_file_id IS NULL AND i.metadata->'approval'->>'status'='approved'
   AND run.billing_month=p_billing_month AND run.provider=p_provider AND run.environment=p_environment
   AND gridex_billing_source.open_correction_reason_v1(p_company_id,i.billing_underlay_id) IS NOT NULL
  UNION ALL
  SELECT NULL,d.invoice_id,i.invoice_reference,d.customer_id FROM gridex_invoice_groups.drafts d
  JOIN gridex_invoice_groups.issue_outcomes o ON (o.company_id,o.invoice_id)=(d.company_id,d.invoice_id) AND o.outcome='issued'
  JOIN public.customer_invoices i ON (i.company_id,i.id)=(d.company_id,d.invoice_id) AND i.status='issued'
  WHERE p_provider='file_export' AND d.company_id=p_company_id AND d.billing_month=p_billing_month AND d.environment=p_environment AND d.provider='file_export'
   AND NOT EXISTS(SELECT FROM gridex_invoice_file_archive.mixed_members m WHERE m.company_id=d.company_id AND m.group_invoice_id=d.invoice_id)
   AND gridex_billing_source.invoice_group_corrected_v1(d.company_id,d.invoice_id)) h
 LEFT JOIN public.customers c ON (c.company_id,c.id)=(p_company_id,h.customer_id);
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.gridex_list_corrected_invoice_holds_v1(uuid,text,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_list_corrected_invoice_holds_v1(uuid,text,text,text,uuid) TO service_role;

-- Fakturautkastets spegling i en exportkörning. Den följer fakturan och makuleras med utkastet, inte som en export.
CREATE FUNCTION gridex_billing_source.is_invoice_mirror_v1(i public.billing_export_run_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(SELECT FROM public.invoice_export_items x WHERE x.company_id=i.company_id AND i.id IN (x.id,x.billing_export_run_item_id))
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.is_invoice_mirror_v1(public.billing_export_run_items) FROM PUBLIC,anon,authenticated,service_role;

-- En rad som ingen har avbrutit och som inte är på väg ut: stoppad av en rättelse, stoppad av ett annat skäl efter
-- att den har köats, avvisad av partnern, osäker efter ett försök, hållen av kundens begränsning (GDPR) eller aldrig
-- köad. De fyra sista håller underlaget lika hårt som en skickad rad. Den som avbryter prövar också att rättelsen är öppen.
CREATE FUNCTION gridex_billing_source.is_stopped_export_item_v1(i public.billing_export_run_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT CASE WHEN i.status='blocked' AND i.export_status='blocked' THEN i.partner_export_id IS NOT NULL
    OR EXISTS(SELECT FROM jsonb_array_elements(CASE jsonb_typeof(i.blocker_reasons) WHEN 'array' THEN i.blocker_reasons ELSE '[]' END) r
     WHERE r->>'code' IN ('billing_source_correction_required','billing_underlay_correction_review_required','billing_underlay_replaced','billing_underlay_awaiting_month'))
   ELSE i.status NOT IN ('blocked','sent','acknowledged') AND i.export_status IN ('not_queued','failed','ready_for_retry','restricted_review') AND i.partner_result_type<>'accepted'
    AND NOT gridex_billing_source.is_invoice_mirror_v1(i) END
  AND NOT EXISTS(SELECT FROM gridex_billing_source.corrected_exits x WHERE x.object_id=i.id)
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.is_stopped_export_item_v1(public.billing_export_run_items) FROM PUBLIC,anon,authenticated,service_role;

-- Underlagets partnerexporter som följer med när de stoppade raderna avbryts. De söks på bolag och underlag, och
-- dessutom via radernas pekare. loose: ingen exportrad pekar på den, så den kan höra till vilken stoppad rad som helst.
-- En partnerexport vars exportrad inte är stoppad lämnas orörd och fortsätter att hålla underlaget.
CREATE FUNCTION gridex_billing_source.stopped_partner_exports_v1(p_company uuid,p_underlay uuid) RETURNS TABLE(export_id uuid,loose boolean)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 WITH item AS (SELECT i.partner_export_id,o.open,o.open OR (i.status='blocked' AND i.export_status='blocked') stopped FROM public.billing_export_run_items i
  CROSS JOIN LATERAL (SELECT gridex_billing_source.is_stopped_export_item_v1(i) open) o WHERE (i.company_id,i.billing_underlay_id)=(p_company,p_underlay))
 SELECT e.id,NOT EXISTS(SELECT FROM item WHERE item.partner_export_id=e.id) FROM public.partner_exports e
 WHERE e.company_id=p_company AND ((e.billing_underlay_id=p_underlay AND e.status<>'cancelled') OR e.id IN (SELECT item.partner_export_id FROM item WHERE item.open))
  AND NOT EXISTS(SELECT FROM item WHERE item.partner_export_id=e.id AND NOT item.stopped)
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.stopped_partner_exports_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Har raden någonsin köats? Då kan partnern ha tagit emot den utan att svaret sparades.
CREATE FUNCTION gridex_billing_source.export_attempted_v1(i public.billing_export_run_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT i.partner_export_id IS NOT NULL OR i.queued_at IS NOT NULL OR i.retry_count<>0 OR i.last_partner_response_at IS NOT NULL
  OR EXISTS(SELECT FROM gridex_billing_source.stopped_partner_exports_v1(i.company_id,i.billing_underlay_id) p WHERE p.loose)
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.export_attempted_v1(public.billing_export_run_items) FROM PUBLIC,anon,authenticated,service_role;

-- En skyddad kund, och en kund vars skydd inte är avgjort, avgörs bara av den som har behörigheten. Oavgjort är ett
-- skyddsmärke från nätägaren utan registrering, och ett underlag utan kund i ett bolag som har skyddade kunder.
CREATE FUNCTION gridex_billing_source.assert_protected_handler_v1(u public.billing_underlays,p_actor uuid) RETURNS void
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF EXISTS(SELECT FROM gridex_protected_customers.links_v1(true) l WHERE l.company_id=u.company_id
   AND (l.id IN (u.customer_id,u.site_id,u.customer_site_id,u.metering_point_id) OR u.customer_id IS NULL))
  AND public.gridex_actor_has_company_permission(p_actor,u.company_id,'customers.protected_identity.manage') IS NOT TRUE THEN
  RAISE EXCEPTION 'protected_customer_handler_required' USING ERRCODE='42501'; END IF;
 -- Loggar att den skyddade kundens uppgift har öppnats, utan värden.
 PERFORM public.gridex_protected_customer_access_v1(u.company_id,p_actor,u.customer_id,'case');
END $$;
REVOKE ALL ON FUNCTION gridex_billing_source.assert_protected_handler_v1(public.billing_underlays,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Uppgiftssidan: vad som måste makuleras eller avbrytas innan månaden kan räknas om. Bara underlag med öppen rättelse.
CREATE FUNCTION public.gridex_corrected_underlay_exits_v1(p_company_id uuid,p_underlay_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_result jsonb;
BEGIN
 IF p_company_id IS NULL OR p_underlay_ids IS NULL OR cardinality(p_underlay_ids)>1000 THEN RAISE EXCEPTION 'billing_correction_scope_invalid' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_object_agg(x.id,jsonb_build_object('drafts',x.drafts,'exports',x.exports,'uncertainExports',x.uncertain,'lockedPrices',CASE WHEN x.drafts+x.exports=0 THEN x.prices ELSE 0 END)),'{}'::jsonb) INTO v_result FROM (
  SELECT u.id,
   (SELECT count(*) FROM public.customer_invoices c WHERE (c.company_id,c.billing_underlay_id)=(u.company_id,u.id) AND c.status IN ('draft','failed')) drafts,
   CASE WHEN gridex_billing_source.underlay_finance_hold_v1(u.company_id,u.id)='locked' THEN (SELECT count(*) FROM public.pricing_runs p
    WHERE (p.company_id,p.billing_underlay_id)=(u.company_id,u.id) AND p.status='locked') ELSE 0 END prices,
   s.exports,s.uncertain
  FROM public.billing_underlays u CROSS JOIN LATERAL (SELECT count(*) exports,count(*) FILTER (WHERE gridex_billing_source.export_attempted_v1(i)) uncertain FROM public.billing_export_run_items i
   WHERE (i.company_id,i.billing_underlay_id)=(u.company_id,u.id) AND (gridex_billing_source.is_stopped_export_item_v1(i)
    OR (i.export_status='queued' AND i.status NOT IN ('sent','acknowledged') AND NOT gridex_billing_source.is_invoice_mirror_v1(i)))) s
  WHERE u.company_id=p_company_id AND u.id=ANY(p_underlay_ids)
   AND gridex_billing_source.open_correction_reason_v1(u.company_id,u.id) IS NOT NULL) x
 WHERE x.drafts+x.exports+x.prices>0;
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.gridex_corrected_underlay_exits_v1(uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_corrected_underlay_exits_v1(uuid,uuid[]) TO service_role;

-- Vägen ut för det som rättelsen har stoppat och som aldrig har lämnat systemet. Samma behörighet som beslutet.
--   void_draft: det outfärdade utkastet makuleras. En utfärdad faktura rörs aldrig; den krediteras eller står fast.
--   cancel_export: den osända exportraden avbryts. Har raden köats kan ett försök ha nått fakturapartnern utan
--     svar. Personen måste då intyga att det är kontrollerat, och tvekan står kvar i spåret. En rad som fortfarande
--     är köad stoppas först, men inte medan en sändning arbetar med körningen.
--   release_price: inget utkast och ingen export finns, bara en låst prissättning som håller månaden kvar.
-- Åtgärden hör till en öppen uppgift. Uppgiftens pekare kan personal ändra; därför måste uppgiftens bolag, kund och
-- mätpunkt vara underlagets egna, och underlaget det som personen såg.
-- När inget annat håller underlaget släpps den låsta prissättningen, så att månaden kan räknas om. Tills dess
-- hindrar rättelsen fortfarande den gamla mängden från att exporteras eller faktureras.
CREATE FUNCTION public.gridex_release_corrected_underlay_v1(p_company_id uuid,p_task_id uuid,p_underlay_id uuid,p_actor_user_id uuid,p_action text,p_reason text,p_partner_checked boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET lock_timeout TO '5s' AS $$
DECLARE v_task public.customer_operation_tasks%rowtype; u public.billing_underlays%rowtype; i public.invoice_export_items%rowtype; c public.customer_invoices%rowtype; r public.billing_export_run_items%rowtype; e public.partner_exports%rowtype;
 v_reason text:=nullif(btrim(p_reason),''); v_correction text; v_hold text; v_next text; v_count integer:=0; v_uncertain integer:=0; v_released integer:=0; v_uncertain_row boolean; v_partners uuid[]; v_closed uuid[]:='{}'; v_run uuid; v_at timestamptz:=clock_timestamp();
BEGIN
 IF coalesce(current_setting('role',true),'')<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
 IF p_company_id IS NULL OR p_task_id IS NULL OR p_underlay_id IS NULL OR p_actor_user_id IS NULL OR p_action IS NULL OR p_action NOT IN ('void_draft','cancel_export','release_price')
  OR v_reason IS NULL OR char_length(v_reason) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'corrected_release_invalid' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.companies x WHERE x.id=p_company_id AND x.status IN ('active','onboarding') AND x.is_active AND NOT x.is_paused FOR SHARE;
 IF NOT FOUND OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.write') IS NOT TRUE THEN
  RAISE EXCEPTION 'billing_correction_decision_forbidden' USING ERRCODE='42501'; END IF;
 -- Köning och stopp låser körningens kö först, sedan körningen. Samma ordning här, annars kan de vänta på varandra.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||x.id::text||':queue',0)) FROM (SELECT DISTINCT y.billing_export_run_id id FROM public.billing_export_run_items y
  WHERE (y.company_id,y.billing_underlay_id)=(p_company_id,p_underlay_id) ORDER BY 1) x;
 PERFORM 1 FROM public.billing_export_runs x WHERE x.company_id=p_company_id AND x.id IN (SELECT y.billing_export_run_id FROM public.billing_export_run_items y
  WHERE (y.company_id,y.billing_underlay_id)=(p_company_id,p_underlay_id)) ORDER BY x.id FOR UPDATE;
 SELECT * INTO u FROM public.billing_underlays b WHERE (b.company_id,b.id)=(p_company_id,p_underlay_id) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'corrected_release_not_found' USING ERRCODE='P0002'; END IF;
 SELECT * INTO v_task FROM public.customer_operation_tasks x WHERE (x.company_id,x.id,x.task_type)=(p_company_id,p_task_id,'billing_underlay_correction_review') FOR UPDATE;
 IF NOT FOUND OR v_task.metadata->>'billingUnderlayId' IS DISTINCT FROM u.id::text OR (u.customer_id IS NOT NULL AND v_task.customer_id IS DISTINCT FROM u.customer_id)
  OR v_task.metering_point_id IS DISTINCT FROM u.metering_point_id THEN RAISE EXCEPTION 'corrected_release_not_found' USING ERRCODE='P0002'; END IF;
 IF v_task.status NOT IN ('open','in_progress','blocked','action_required') THEN RAISE EXCEPTION 'corrected_release_not_applicable' USING ERRCODE='55000'; END IF;
 PERFORM gridex_billing_source.assert_protected_handler_v1(u,p_actor_user_id);
 v_correction:=gridex_billing_source.open_correction_reason_v1(p_company_id,u.id);
 IF v_correction IS NULL THEN RAISE EXCEPTION 'corrected_release_not_applicable' USING ERRCODE='55000'; END IF;

 IF p_action='void_draft' THEN
  PERFORM 1 FROM public.invoice_export_items x WHERE (x.company_id,x.billing_underlay_id)=(p_company_id,u.id) ORDER BY x.id FOR UPDATE;
  -- Varje levande fakturarad ska ha sin faktura; annars kan ett försök, en fil eller ett GDPR-håll vara dolt.
  IF EXISTS(SELECT FROM public.invoice_export_items x WHERE (x.company_id,x.billing_underlay_id)=(p_company_id,u.id) AND x.status<>'cancelled'
   AND NOT EXISTS(SELECT FROM public.customer_invoices y WHERE (y.company_id,y.invoice_export_item_id,y.billing_underlay_id,y.customer_id)=(x.company_id,x.id,x.billing_underlay_id,x.customer_id) AND y.status NOT IN ('cancelled','void'))) THEN
   RAISE EXCEPTION 'corrected_draft_link_missing' USING ERRCODE='55000'; END IF;
  FOR c IN SELECT * FROM public.customer_invoices x WHERE (x.company_id,x.billing_underlay_id)=(p_company_id,u.id) AND x.status IN ('draft','failed') ORDER BY x.id FOR UPDATE LOOP
   IF EXISTS(SELECT FROM gridex_invoice_groups.drafts g WHERE (g.company_id,g.invoice_id)=(p_company_id,c.id))
    OR EXISTS(SELECT FROM gridex_billing_source.price_series_invoice_drafts g WHERE (g.company_id,g.invoice_id)=(p_company_id,c.id)) THEN
    RAISE EXCEPTION 'corrected_draft_in_group' USING ERRCODE='55000'; END IF;
   IF c.issued_at IS NOT NULL OR c.paid_at IS NOT NULL OR c.partner_export_id IS NOT NULL THEN RAISE EXCEPTION 'corrected_draft_already_sent' USING ERRCODE='55000'; END IF;
   -- Ett utkast utan sin fakturarad visar inte om det har försökts eller ligger i en fil.
   SELECT * INTO i FROM public.invoice_export_items x WHERE (x.company_id,x.id,x.billing_underlay_id,x.customer_id)=(p_company_id,c.invoice_export_item_id,u.id,c.customer_id);
   IF NOT FOUND THEN RAISE EXCEPTION 'corrected_draft_link_missing' USING ERRCODE='55000'; END IF;
   IF i.status='restricted_review' THEN RAISE EXCEPTION 'corrected_draft_restricted' USING ERRCODE='55000'; END IF;
   -- Överlämnad, försökt eller kvitterad: då kan fakturan ha nått mottagaren.
   IF EXISTS(SELECT FROM public.invoice_export_file_transfers t WHERE t.company_id=p_company_id AND t.file_id=i.export_file_id)
    OR EXISTS(SELECT FROM public.invoice_export_files f WHERE f.company_id=p_company_id AND f.id=i.export_file_id AND f.handoff_phase IS DISTINCT FROM 'created')
    OR i.status<>'pending' OR i.attempt_count<>0 OR i.sent_at IS NOT NULL OR i.last_attempt_at IS NOT NULL OR i.provider_confirmed_at IS NOT NULL
    OR i.provider_delivery_uncertain OR i.provider_request_id IS NOT NULL OR i.provider_invoice_id IS NOT NULL OR i.provider_invoice_guid IS NOT NULL OR i.provider_invoice_number IS NOT NULL
    OR EXISTS(SELECT FROM public.invoice_export_attempts a WHERE a.company_id=p_company_id AND a.invoice_export_item_id=i.id)
    OR EXISTS(SELECT FROM gridex_capway_dispatch.entries a WHERE (a.company_id,a.item_id)=(p_company_id,i.id))
    OR EXISTS(SELECT FROM public.billing_export_run_items x WHERE x.company_id=p_company_id AND x.id IN (i.id,i.billing_export_run_item_id)
     AND false AND (x.status IN ('sent','acknowledged') OR x.export_status IN ('queued','sent','acknowledged') OR x.partner_result_type='accepted' OR x.sent_at IS NOT NULL OR x.acknowledged_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'corrected_draft_already_sent' USING ERRCODE='55000'; END IF;
   -- Filen bär den gamla mängden och måste stoppas först; det gör överlämningskontrollen.
   IF i.export_file_id IS NOT NULL THEN RAISE EXCEPTION 'corrected_draft_in_file' USING ERRCODE='55000'; END IF;
   UPDATE public.customer_invoices SET status='void',updated_at=v_at,updated_by=p_actor_user_id WHERE id=c.id;
   UPDATE public.billing_underlays b SET invoice_readiness_status='cancelled',updated_at=v_at WHERE b.id=u.id;
   UPDATE public.invoice_export_items SET status='cancelled',error_code=v_correction,updated_at=v_at WHERE company_id=p_company_id AND id=i.id;
   -- Speglingen i exportkörningen har samma id som fakturans rad. Den är inte köad och blir stoppad.
   UPDATE public.billing_export_run_items x SET status='blocked',readiness_status='blocked',export_status='blocked',
    blocker_reasons=coalesce(x.blocker_reasons,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('code','corrected_invoice_voided','severity','blocked')),
    last_error='Fakturautkastet är makulerat efter rättade mätvärden.',updated_at=v_at
    WHERE x.company_id=p_company_id AND x.id IN (i.id,i.billing_export_run_item_id) AND x.status<>'blocked' RETURNING x.billing_export_run_id INTO v_run;
   IF FOUND THEN PERFORM public.gridex_refresh_billing_export_run(p_company_id,v_run); END IF;
   INSERT INTO gridex_billing_source.corrected_exits(object_id,company_id,underlay_id,kind,delivery_uncertain,actor_user_id,created_at) VALUES(c.id,p_company_id,u.id,'draft_voided',false,p_actor_user_id,v_at);
   INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
   VALUES(p_company_id,p_actor_user_id,'customer_invoice',c.id::text,'billing_underlay_correction.draft_voided',
    jsonb_build_object('status',c.status,'invoiceReference',c.invoice_reference,'invoiceNumber',c.invoice_number,'totalKwh',c.total_kwh,'amountIncVat',c.amount_inc_vat),
    jsonb_build_object('status','void','reason',v_reason),
    jsonb_build_object('billingUnderlayId',u.id,'taskId',v_task.id,'invoiceExportItemId',i.id,'correction',v_correction));
   v_count:=v_count+1;
  END LOOP;
  IF v_count=0 AND EXISTS(SELECT FROM gridex_billing_source.grouped_invoice_status_v1(p_company_id,u.id) g WHERE g.status='draft') THEN RAISE EXCEPTION 'corrected_draft_in_group' USING ERRCODE='55000'; END IF;
 ELSIF p_action='release_price' THEN
  -- Med en faktura eller export kvar är hålet ett annat, och då släpps inget pris.
  IF gridex_billing_source.underlay_finance_hold_v1(p_company_id,u.id)='locked' THEN
   SELECT count(*) INTO v_count FROM public.pricing_runs x WHERE (x.company_id,x.billing_underlay_id)=(p_company_id,u.id) AND x.status='locked'; END IF;
  IF v_count>0 THEN INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
   VALUES(p_company_id,p_actor_user_id,'billing_underlay',u.id::text,'billing_underlay_correction.price_released',jsonb_build_object('lockedPricingRuns',v_count),
    jsonb_build_object('reason',v_reason),jsonb_build_object('billingUnderlayId',u.id,'taskId',v_task.id,'correction',v_correction)); END IF;
 ELSE
  -- Capway har fått fakturan eller kan ha fått den. Då är underlaget inte bara en stoppad export.
  IF EXISTS(SELECT FROM gridex_capway_dispatch.entries a WHERE a.company_id=p_company_id AND a.item_id IN (
   SELECT x.id FROM public.invoice_export_items x WHERE (x.company_id,x.billing_underlay_id)=(p_company_id,u.id)
   UNION ALL SELECT x.id FROM public.billing_export_run_items x WHERE (x.company_id,x.billing_underlay_id)=(p_company_id,u.id))) THEN
   RAISE EXCEPTION 'corrected_export_capway' USING ERRCODE='55000'; END IF;
  -- Sändningen har sitt lås från köningen till svaret och måste ha körningens rad, som är låst här, innan den köar.
  FOR v_run IN SELECT DISTINCT x.billing_export_run_id FROM public.billing_export_run_items x WHERE (x.company_id,x.billing_underlay_id)=(p_company_id,u.id)
   AND x.export_status='queued' AND NOT gridex_billing_source.is_invoice_mirror_v1(x) ORDER BY 1 LOOP
   IF EXISTS(SELECT FROM public.automation_locks l WHERE l.lock_key='billing-partner-export:'||p_company_id||':'||v_run AND l.expires_at>clock_timestamp()) THEN
    RAISE EXCEPTION 'corrected_export_in_progress' USING ERRCODE='55000'; END IF;
   PERFORM public.gridex_hold_corrected_billing_export_items_v1(p_company_id,v_run,p_actor_user_id);
  END LOOP;
  PERFORM 1 FROM public.billing_export_run_items x WHERE (x.company_id,x.billing_underlay_id)=(p_company_id,u.id) ORDER BY x.id FOR UPDATE;
  PERFORM 1 FROM public.partner_exports x WHERE x.company_id=p_company_id AND x.id IN (SELECT p.export_id FROM gridex_billing_source.stopped_partner_exports_v1(p_company_id,u.id) p) ORDER BY x.id FOR UPDATE;
  -- Alla partnerexporter prövas innan något ändras.
  FOR e IN SELECT x.* FROM gridex_billing_source.stopped_partner_exports_v1(p_company_id,u.id) p JOIN public.partner_exports x ON x.id=p.export_id
   WHERE EXISTS(SELECT FROM public.billing_export_run_items y WHERE (y.company_id,y.billing_underlay_id)=(p_company_id,u.id) AND gridex_billing_source.is_stopped_export_item_v1(y)) LOOP
   IF e.status IN ('sent','acknowledged') OR e.sent_at IS NOT NULL OR e.acknowledged_at IS NOT NULL THEN RAISE EXCEPTION 'corrected_export_delivered' USING ERRCODE='55000'; END IF;
   -- En partnerrad som fortfarande är köad kan vara på väg ut just nu. En som hålls av kundens begränsning (GDPR) är det inte.
   IF e.status NOT IN ('failed','cancelled','restricted_review') THEN RAISE EXCEPTION 'corrected_export_in_progress' USING ERRCODE='55000'; END IF;
  END LOOP;
  FOR r IN SELECT * FROM public.billing_export_run_items x WHERE (x.company_id,x.billing_underlay_id)=(p_company_id,u.id) AND gridex_billing_source.is_stopped_export_item_v1(x) ORDER BY x.id LOOP
   IF r.partner_result_type='accepted' OR r.sent_at IS NOT NULL OR r.acknowledged_at IS NOT NULL
    OR (r.partner_export_id IS NOT NULL AND NOT EXISTS(SELECT FROM public.partner_exports x WHERE (x.company_id,x.id)=(p_company_id,r.partner_export_id))) THEN
    RAISE EXCEPTION 'corrected_export_delivered' USING ERRCODE='55000'; END IF;
   v_uncertain_row:=gridex_billing_source.export_attempted_v1(r);
   IF v_uncertain_row AND p_partner_checked IS NOT TRUE THEN RAISE EXCEPTION 'corrected_export_confirmation_required' USING ERRCODE='22023'; END IF;
   v_uncertain:=v_uncertain+v_uncertain_row::integer;
   SELECT array_agg(p.export_id ORDER BY p.export_id) INTO v_partners FROM gridex_billing_source.stopped_partner_exports_v1(p_company_id,u.id) p WHERE p.loose OR p.export_id=r.partner_export_id;
   SELECT * INTO e FROM public.partner_exports x WHERE x.id=coalesce(r.partner_export_id,v_partners[1]);
   -- En rad som inte redan är stoppad får samma läge som en stoppad, före kvittot: därefter kan den inte ändras.
   UPDATE public.billing_export_run_items x SET status='blocked',readiness_status='blocked',export_status='blocked',
    blocker_reasons=CASE WHEN r.status='blocked' THEN x.blocker_reasons ELSE coalesce(x.blocker_reasons,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('code',v_correction,'severity','blocked')) END,
    last_error='Exporten är avbruten efter rättade mätvärden.',updated_at=v_at WHERE x.id=r.id;
   IF r.status<>'blocked' THEN PERFORM public.gridex_refresh_billing_export_run(p_company_id,r.billing_export_run_id); END IF;
   INSERT INTO gridex_billing_source.corrected_exits(object_id,company_id,underlay_id,kind,delivery_uncertain,actor_user_id,created_at) VALUES(r.id,p_company_id,u.id,'export_cancelled',v_uncertain_row,p_actor_user_id,v_at);
   INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
   VALUES(p_company_id,p_actor_user_id,'billing_export_run_item',r.id::text,'billing_underlay_correction.export_cancelled',
    jsonb_build_object('partnerExportStatus',e.status,'partnerResult',r.partner_result_type,'failureReason',e.failure_reason),
    jsonb_build_object('partnerExportStatus',CASE WHEN e.id IS NOT NULL THEN 'cancelled' END,'reason',v_reason),
    jsonb_build_object('billingUnderlayId',u.id,'taskId',v_task.id,'billingExportRunId',r.billing_export_run_id,'partnerExportId',e.id,'partnerExportIds',to_jsonb(coalesce(v_partners,'{}')),'correction',v_correction,
     'deliveryUncertain',v_uncertain_row,'partnerCheckConfirmed',v_uncertain_row));
   v_closed:=v_closed||coalesce(v_partners,'{}');
   v_count:=v_count+1;
  END LOOP;
  UPDATE public.partner_exports x SET status='cancelled',updated_at=v_at,updated_by=p_actor_user_id,
   metadata=coalesce(x.metadata,'{}'::jsonb)||jsonb_build_object('correctedCancellation',jsonb_build_object('deliveryUncertain',true,'partnerCheckedBy',p_actor_user_id,'at',v_at,'previousStatus',x.status))
   WHERE x.company_id=p_company_id AND x.id=ANY(v_closed);
 END IF;
 IF v_count=0 THEN RAISE EXCEPTION 'corrected_release_not_applicable' USING ERRCODE='55000'; END IF;

 v_hold:=gridex_billing_source.underlay_finance_hold_v1(p_company_id,u.id);
 IF v_hold='locked' THEN
  -- Ingen faktura eller export använder längre priset. Beräkningen och dess bevis finns kvar.
  PERFORM set_config('app.gridex_pricing_maintenance','on',true);
  UPDATE public.pricing_runs p SET status='superseded',metadata=coalesce(p.metadata,'{}'::jsonb)||jsonb_build_object('correctedRelease',jsonb_build_object('at',v_at,'by',p_actor_user_id,'action',p_action))
   WHERE (p.company_id,p.billing_underlay_id)=(p_company_id,u.id) AND p.status='locked';
  GET DIAGNOSTICS v_released=ROW_COUNT;
  PERFORM set_config('app.gridex_pricing_maintenance','',true);
  v_hold:=gridex_billing_source.underlay_finance_hold_v1(p_company_id,u.id);
 END IF;
 IF v_hold IS NULL OR v_hold='locked' THEN
  v_next:=CASE p_action WHEN 'void_draft' THEN 'Fakturautkastet är makulerat. ' WHEN 'cancel_export' THEN 'Exporten är avbruten. ' ELSE 'Den låsta prissättningen är släppt. ' END
   ||CASE WHEN v_hold IS NULL THEN 'Beräkna månadens underlag på nytt.' ELSE 'Fakturaperioden är låst. Öppna perioden och beräkna månadens underlag på nytt.' END;
 END IF;
 UPDATE public.customer_operation_tasks t SET updated_at=v_at,updated_by=p_actor_user_id,
  description=CASE WHEN v_next IS NULL THEN t.description ELSE coalesce(replace(t.description,t.metadata->>'nextAction',v_next),t.description) END,
  metadata=t.metadata||jsonb_build_object('reason',coalesce(v_hold,'partial'))||CASE WHEN v_next IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('nextAction',v_next) END
  WHERE t.company_id=p_company_id AND t.task_type='billing_underlay_correction_review' AND t.metadata->>'billingUnderlayId'=u.id::text AND t.status IN ('open','in_progress','blocked','action_required');
 RETURN jsonb_build_object('action',p_action,'count',v_count,'uncertainExports',v_uncertain,'releasedPricingRuns',v_released,'remainingHold',v_hold);
END $$;
REVOKE ALL ON FUNCTION public.gridex_release_corrected_underlay_v1(uuid,uuid,uuid,uuid,text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_release_corrected_underlay_v1(uuid,uuid,uuid,uuid,text,text,boolean) TO service_role;

-- Har underlaget redan en annan export som är skickad, köad eller kan ha nått partnern? Samma mängd får inte skickas
-- två gånger. En rad som har fått en partnerexport räknas även när den är stoppad, tills partnerexporten är makulerad
-- eller en person har avbrutit raden. Det gäller också köfunktionens partnerexport när raden är borttagen. En rad som
-- bara ligger förberedd räknas inte.
CREATE FUNCTION gridex_billing_source.other_export_active_v1(i public.billing_export_run_items) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(SELECT FROM public.billing_export_run_items o WHERE (o.company_id,o.billing_underlay_id)=(i.company_id,i.billing_underlay_id) AND o.id<>i.id
   AND (o.status IN ('sent','acknowledged') OR o.export_status IN ('queued','sent','acknowledged') OR o.partner_result_type='accepted'
    OR (o.partner_export_id IS NOT NULL
     AND NOT EXISTS(SELECT FROM public.partner_exports e WHERE (e.company_id,e.id)=(o.company_id,o.partner_export_id) AND e.status='cancelled')
     AND NOT EXISTS(SELECT FROM gridex_billing_source.corrected_exits x WHERE x.object_id=o.id AND x.kind='export_cancelled'))))
  OR EXISTS(SELECT FROM public.partner_exports e WHERE (e.company_id,e.billing_underlay_id)=(i.company_id,i.billing_underlay_id) AND e.id IS DISTINCT FROM i.partner_export_id
   AND (e.status IN ('sent','acknowledged') OR (e.status<>'cancelled' AND e.payload->>'exportRunItemId'<>i.id::text)))
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.other_export_active_v1(public.billing_export_run_items) FROM PUBLIC,anon,authenticated,service_role;

-- Köningen från 20261223820000. Nytt: E66-hålet prövas redan här, en rad som partnern har avvisat köas inte om utan ett
-- beslut, och ett underlag med en annan levande export stoppas. En partnerexport vars rad stoppas blir inte kvar i kön.
CREATE FUNCTION gridex_billing_source.stop_queued_partner_export_v1(i public.billing_export_run_items,p_reason text,p_actor uuid) RETURNS void
LANGUAGE sql SET search_path TO 'pg_catalog' AS $$
 UPDATE public.partner_exports e SET status='failed',failed_at=now(),failure_reason=p_reason,updated_at=now(),updated_by=p_actor
 WHERE (e.company_id,e.id)=(i.company_id,i.partner_export_id) AND e.status IN ('queued','restricted_review')
$$;
REVOKE ALL ON FUNCTION gridex_billing_source.stop_queued_partner_export_v1(public.billing_export_run_items,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.gridex_queue_billing_export_run(p_company_id uuid, p_export_run_id uuid, p_actor_user_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_temp'
    AS $$
declare v_run public.billing_export_runs%rowtype; v_item public.billing_export_run_items%rowtype;
v_partner public.partner_exports%rowtype; v_key text; v_queued integer:=0; v_skipped integer:=0; v_blocked integer:=0;
v_held integer:=0; v_correction text;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_export_run_id::text||':queue',0));
  select * into v_run from public.billing_export_runs where id=p_export_run_id and company_id=p_company_id for update;
  if not found then raise exception using errcode='P0002',message='billing_export_run_not_found'; end if;
  -- Två körningar kan bära samma underlag. Underlagen låses i id-ordning, så att bara den ena köar det.
  perform 1 from public.billing_underlays u where u.company_id=p_company_id and u.id in (select i.billing_underlay_id from public.billing_export_run_items i
    where i.company_id=p_company_id and i.billing_export_run_id=p_export_run_id and i.export_status not in ('queued','sent','acknowledged')) order by u.id for no key update;
  for v_item in select * from public.billing_export_run_items
    where company_id=p_company_id and billing_export_run_id=p_export_run_id order by created_at,id for update
  loop
    if v_item.status not in ('ready','ready_for_retry') then v_blocked:=v_blocked+1; continue; end if;
    -- En rad som redan är skickad ändras inte, varken av en rättelse eller av att avtalet avslutas efteråt.
    if v_item.export_status in ('sent','acknowledged') then v_skipped:=v_skipped+1; continue; end if;
    -- En rättad mängd stoppar bara den egna raden; resten av körningen köas.
    v_correction:=gridex_billing_source.open_correction_reason_v1(p_company_id,v_item.billing_underlay_id);
    if v_correction is not null and v_item.export_status<>'queued' then
      update public.billing_export_run_items set status='blocked',readiness_status='blocked',export_status='blocked',
        blocker_reasons=coalesce(blocker_reasons,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('code',v_correction,'severity','blocked')),
        last_error='Mätvärdena är rättade. Beräkna om eller avgör uppgiften innan raden exporteras.',failed_at=now(),updated_at=now() where id=v_item.id;
      perform gridex_billing_source.stop_queued_partner_export_v1(v_item,'Mätvärdena är rättade. Beräkna om eller avgör uppgiften innan raden exporteras.',p_actor_user_id);
      v_blocked:=v_blocked+1; continue;
    end if;
    -- Partnerns avslag väntar på en person, som släpper eller makulerar raden. Ett tekniskt fel görs om som förut.
    if v_item.partner_result_type='rejected' then v_skipped:=v_skipped+1; continue; end if;
    if v_correction is null and not exists(select 1 from public.billing_export_readiness_v r where r.company_id=p_company_id and r.billing_underlay_id=v_item.billing_underlay_id and r.is_exportable) then
      update public.billing_export_run_items set status='blocked',readiness_status='blocked',export_status='blocked',
        blocker_reasons=coalesce(blocker_reasons,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('code','canonical_export_readiness_failed','severity','blocked')),
        last_error='Canonical exportreadiness blockerar raden.',failed_at=now(),updated_at=now() where id=v_item.id;
      perform gridex_billing_source.stop_queued_partner_export_v1(v_item,'Canonical exportreadiness blockerar raden.',p_actor_user_id);
      v_blocked:=v_blocked+1; continue;
    end if;
    if v_item.customer_id is null then raise exception using errcode='23514',message='export_item_customer_required'; end if;
    -- GDPR art. 18: hold (not drop) the item of a restricted customer; the run continues.
    if v_item.export_status not in ('sent','acknowledged')
       and public.gridex_customer_processing_restricted_v1(p_company_id,v_item.customer_id,'partner_export') then
      update public.billing_export_run_items set export_status='restricted_review',last_error='customer_processing_restricted',
        queued_at=null,updated_at=now() where id=v_item.id and company_id=p_company_id;
      if v_item.partner_export_id is not null then
        update public.partner_exports set status='restricted_review',failure_reason='customer_processing_restricted',
          updated_at=now(),updated_by=p_actor_user_id
        where id=v_item.partner_export_id and company_id=p_company_id and status not in ('sent','acknowledged');
      end if;
      if v_item.export_status is distinct from 'restricted_review' then
        insert into public.audit_logs (actor_user_id, actor_type, system_actor, company_id, entity_type, entity_id, action, metadata)
        values (p_actor_user_id, case when p_actor_user_id is null then 'system' else 'user' end,
          case when p_actor_user_id is null then 'gridex_gdpr_restriction_guard' end, p_company_id,
          'billing_export_run_item', v_item.id::text, 'partner_export.restriction_held',
          jsonb_build_object('billing_export_run_id',p_export_run_id,'customer_id',v_item.customer_id,'operation','partner_export'));
      end if;
      v_held:=v_held+1; continue;
    end if;
    if v_item.export_status in ('queued','sent','acknowledged') then v_skipped:=v_skipped+1; continue; end if;
    if gridex_billing_source.other_export_active_v1(v_item) then
      update public.billing_export_run_items set status='blocked',readiness_status='blocked',export_status='blocked',
        blocker_reasons=coalesce(blocker_reasons,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('code','billing_export_already_active','severity','blocked')),
        last_error='Underlaget är redan skickat eller väntar på svar i en annan export.',failed_at=now(),updated_at=now() where id=v_item.id;
      perform gridex_billing_source.stop_queued_partner_export_v1(v_item,'Underlaget är redan skickat eller väntar på svar i en annan export.',p_actor_user_id);
      v_blocked:=v_blocked+1; continue;
    end if;
    v_key:=coalesce(nullif(v_item.idempotency_key,''),'billing-export-run-item:'||v_item.id::text);
    if v_item.partner_export_id is not null then
      select * into v_partner from public.partner_exports
       where id=v_item.partner_export_id and company_id=p_company_id for update;
      if not found then
        select * into v_partner from public.partner_exports
         where company_id=p_company_id and idempotency_key=v_key for update;
      end if;
    else
      select * into v_partner from public.partner_exports
       where company_id=p_company_id and idempotency_key=v_key for update;
    end if;
    if not found then
      insert into public.partner_exports(company_id,customer_id,site_id,metering_point_id,billing_underlay_id,export_kind,target_system,status,
        payload,external_reference,export_batch_key,idempotency_key,adapter_key,payload_version,queued_at,created_by,updated_by)
      values(p_company_id,v_item.customer_id,v_item.site_id,v_item.metering_point_id,v_item.billing_underlay_id,'billing_underlay',v_run.target_system,'queued',
        jsonb_build_object('adapterPayload',v_item.adapter_payload_snapshot,'exportRunId',p_export_run_id,'exportRunItemId',v_item.id)||coalesce(v_item.payload_snapshot,'{}'::jsonb),
        coalesce(v_item.external_reference,'BILLING-'||upper(left(v_item.id::text,8))),p_export_run_id::text,v_key,
        coalesce(v_item.adapter_key,'gridex_billing_partner_v1'),coalesce(v_item.payload_version,'partner_export_v4c'),now(),p_actor_user_id,p_actor_user_id)
      returning * into v_partner;
    else
      update public.partner_exports set status='queued',
        payload=jsonb_build_object('adapterPayload',v_item.adapter_payload_snapshot,'exportRunId',p_export_run_id,'exportRunItemId',v_item.id)||coalesce(v_item.payload_snapshot,'{}'::jsonb),
        queued_at=now(),sent_at=null,failed_at=null,failure_reason=null,response_payload='{}'::jsonb,
        updated_at=now(),updated_by=p_actor_user_id where id=v_partner.id returning * into v_partner;
    end if;
    update public.billing_export_run_items set export_status='queued',partner_result_type='none',partner_export_id=v_partner.id,idempotency_key=v_key,
      queued_at=now(),sent_at=null,failed_at=null,last_error=null,updated_at=now() where id=v_item.id;
    v_queued:=v_queued+1;
  end loop;
  perform public.gridex_refresh_billing_export_run(p_company_id,p_export_run_id);
  return jsonb_build_object('queued',v_queued,'skipped',v_skipped,'blocked',v_blocked,'restrictionHeld',v_held);
end $$;
REVOKE ALL ON FUNCTION public.gridex_queue_billing_export_run(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_queue_billing_export_run(uuid,uuid,uuid) TO service_role;

-- Nytt försök för en hel körning. Bara tekniska fel görs om. En rad som partnern har avvisat väntar på en behörig
-- persons beslut med motivering (gridex_settle_rejected_partner_export_v1).
create or replace function public.gridex_prepare_billing_export_retry(
  p_company_id uuid,p_export_run_id uuid,p_actor_user_id uuid default null
) returns jsonb language plpgsql security definer set search_path=public,extensions,pg_temp as $$
declare v_rows integer; v_held integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_export_run_id::text||':retry',0));
  perform 1 from public.billing_export_runs where id=p_export_run_id and company_id=p_company_id for update;
  if not found then raise exception using errcode='P0002',message='billing_export_run_not_found'; end if;
  update public.billing_export_run_items set export_status='ready_for_retry',status='ready_for_retry',partner_result_type='none',failed_at=null,last_error=null,
    retry_count=retry_count+1,updated_at=now() where company_id=p_company_id and billing_export_run_id=p_export_run_id and export_status='failed'
      and partner_result_type<>'rejected';
  get diagnostics v_rows=row_count;
  select count(*) into v_held from public.billing_export_run_items where company_id=p_company_id and billing_export_run_id=p_export_run_id and export_status='failed';
  update public.billing_export_runs set metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('retryPreparedAt',now(),'retryPreparedBy',p_actor_user_id,'retryPreparedRows',v_rows),updated_at=now()
  where id=p_export_run_id and company_id=p_company_id;
  perform public.gridex_refresh_billing_export_run(p_company_id,p_export_run_id);
  return jsonb_build_object('reopened',v_rows,'heldRejected',v_held);
end $$;
REVOKE ALL ON FUNCTION public.gridex_prepare_billing_export_retry(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_prepare_billing_export_retry(uuid,uuid,uuid) TO service_role;

-- En rad som fakturapartnern har avvisat, som blev osäker eller som stoppades efter köningen, medan mängden är rätt:
--   release: samma rad görs klar för en ny sändning. Radens nyckel är densamma, så partnern kan känna igen den. En
--     stoppad rad släpps inte.
--   cancel: raden makuleras för gott, och resten av körningen kan skickas. Radens nyckel är fortsatt upptagen, så en ny
--     körning för samma månad kan inte ta med underlaget. Kan raden ha nått partnern måste personen intyga att det är
--     kontrollerat, annars kan kunden faktureras två gånger.
-- Behörigheten är den som redan gäller för hantering av partnerexporter. En rättad mängd avgörs i sin uppgift.
CREATE FUNCTION public.gridex_settle_rejected_partner_export_v1(p_company_id uuid,p_export_id uuid,p_actor_user_id uuid,p_action text,p_reason text,p_partner_checked boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET lock_timeout TO '5s' AS $$
DECLARE u public.billing_underlays%rowtype; r public.billing_export_run_items%rowtype; e public.partner_exports%rowtype;
 v_reason text:=nullif(btrim(p_reason),''); v_log jsonb; v_uncertain boolean; v_at timestamptz:=clock_timestamp();
BEGIN
 IF coalesce(current_setting('role',true),'')<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
 IF p_company_id IS NULL OR p_export_id IS NULL OR p_actor_user_id IS NULL OR p_action IS NULL OR p_action NOT IN ('release','cancel')
  OR v_reason IS NULL OR char_length(v_reason) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'rejected_export_invalid' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.companies x WHERE x.id=p_company_id AND x.status IN ('active','onboarding') AND x.is_active AND NOT x.is_paused FOR SHARE;
 IF NOT FOUND OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'partner_exports.write') IS NOT TRUE THEN
  RAISE EXCEPTION 'rejected_export_forbidden' USING ERRCODE='42501'; END IF;
 -- Samma ordning som köning, sändning och rättelse: körningens kö, körningen, underlaget, raden, partnerexporten.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||x.id::text||':queue',0)) FROM (SELECT DISTINCT y.billing_export_run_id id FROM public.billing_export_run_items y
  WHERE (y.company_id,y.partner_export_id)=(p_company_id,p_export_id) ORDER BY 1) x;
 PERFORM 1 FROM public.billing_export_runs x WHERE x.company_id=p_company_id AND x.id IN (SELECT y.billing_export_run_id FROM public.billing_export_run_items y
  WHERE (y.company_id,y.partner_export_id)=(p_company_id,p_export_id)) ORDER BY x.id FOR UPDATE;
 SELECT b.* INTO u FROM public.billing_export_run_items y JOIN public.billing_underlays b ON (b.company_id,b.id)=(y.company_id,y.billing_underlay_id)
  WHERE (y.company_id,y.partner_export_id)=(p_company_id,p_export_id) FOR UPDATE OF b;
 IF NOT FOUND THEN RAISE EXCEPTION 'rejected_export_not_found' USING ERRCODE='P0002'; END IF;
 -- Exakt en rad ska höra till partnerexporten; annars går det inte att säga vilken som avvisades.
 BEGIN
  SELECT * INTO STRICT r FROM public.billing_export_run_items y WHERE (y.company_id,y.partner_export_id)=(p_company_id,p_export_id) FOR UPDATE;
  SELECT * INTO STRICT e FROM public.partner_exports x WHERE (x.company_id,x.id,x.billing_underlay_id)=(p_company_id,p_export_id,r.billing_underlay_id) FOR UPDATE;
 EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE EXCEPTION 'rejected_export_not_applicable' USING ERRCODE='55000'; END;
 PERFORM gridex_billing_source.assert_protected_handler_v1(u,p_actor_user_id);
 IF r.status IN ('sent','acknowledged') OR r.export_status IN ('sent','acknowledged') OR r.partner_result_type='accepted' OR r.sent_at IS NOT NULL OR r.acknowledged_at IS NOT NULL
  OR e.status IN ('sent','acknowledged') OR e.sent_at IS NOT NULL OR e.acknowledged_at IS NOT NULL THEN RAISE EXCEPTION 'rejected_export_delivered' USING ERRCODE='55000'; END IF;
 IF gridex_billing_source.open_correction_reason_v1(p_company_id,u.id) IS NOT NULL THEN RAISE EXCEPTION 'rejected_export_corrected' USING ERRCODE='55000'; END IF;
 -- Ett avslag väntar alltid på beslutet, oavsett radens läge. En stoppad rad kan bara makuleras.
 IF e.status<>'failed' OR NOT (CASE WHEN r.status='blocked' THEN p_action='cancel' AND r.export_status='blocked'
   ELSE r.status IN ('ready','ready_for_retry') AND (r.export_status='failed' OR (r.partner_result_type='rejected' AND r.export_status<>'queued') OR (p_action='cancel' AND r.export_status='ready_for_retry')) END) THEN
  RAISE EXCEPTION 'rejected_export_not_applicable' USING ERRCODE='55000'; END IF;
 -- Säkert är bara ett enda försök som partnern själv svarade nej på, eller som stannade hos oss för att rutten saknades.
 -- Ett tidigare försök utan svar kan ha gått fram.
 v_log:=CASE jsonb_typeof(r.partner_response_log) WHEN 'array' THEN r.partner_response_log ELSE '[]' END;
 v_uncertain:=NOT (r.retry_count=0 AND jsonb_array_length(v_log)=1 AND (v_log#>>'{0,error}' IS NOT DISTINCT FROM 'partner_api_route_missing'
  OR (r.partner_result_type='rejected' AND nullif(v_log#>>'{0,error}','') IS NULL)));
 IF p_action='cancel' AND v_uncertain AND p_partner_checked IS NOT TRUE THEN RAISE EXCEPTION 'rejected_export_confirmation_required' USING ERRCODE='22023'; END IF;

 IF p_action='release' THEN
  UPDATE public.billing_export_run_items x SET status='ready_for_retry',export_status='ready_for_retry',partner_result_type='none',failed_at=NULL,last_error=NULL,retry_count=x.retry_count+1,updated_at=v_at WHERE x.id=r.id;
 ELSE
  UPDATE public.billing_export_run_items x SET status='blocked',readiness_status='blocked',export_status='blocked',
   blocker_reasons=coalesce(x.blocker_reasons,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('code','partner_rejection_cancelled','severity','blocked')),
   last_error='Exporten är makulerad av en handläggare.',updated_at=v_at WHERE x.id=r.id;
  UPDATE public.partner_exports x SET status='cancelled',updated_at=v_at,updated_by=p_actor_user_id,metadata=coalesce(x.metadata,'{}'::jsonb)
   ||jsonb_build_object('rejectionCancellation',jsonb_build_object('deliveryUncertain',v_uncertain,'partnerCheckedBy',CASE WHEN v_uncertain THEN p_actor_user_id END,'at',v_at)) WHERE x.id=e.id;
  INSERT INTO gridex_billing_source.corrected_exits(object_id,company_id,underlay_id,kind,delivery_uncertain,actor_user_id,created_at) VALUES(r.id,p_company_id,u.id,'export_cancelled',v_uncertain,p_actor_user_id,v_at);
 END IF;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
 VALUES(p_company_id,p_actor_user_id,'billing_export_run_item',r.id::text,CASE p_action WHEN 'release' THEN 'partner_export.rejection_released' ELSE 'partner_export.rejection_cancelled' END,
  jsonb_build_object('exportStatus',r.export_status,'partnerExportStatus',e.status,'partnerResult',r.partner_result_type),
  jsonb_build_object('exportStatus',CASE p_action WHEN 'release' THEN 'ready_for_retry' ELSE 'blocked' END,'reason',v_reason),
  jsonb_build_object('billingUnderlayId',u.id,'billingExportRunId',r.billing_export_run_id,'partnerExportId',e.id,'rejection',e.failure_reason,'deliveryUncertain',v_uncertain,'partnerCheckConfirmed',v_uncertain AND p_partner_checked IS TRUE));
 PERFORM public.gridex_refresh_billing_export_run(p_company_id,r.billing_export_run_id);
 RETURN jsonb_build_object('action',p_action,'exportRunItemId',r.id,'deliveryUncertain',v_uncertain);
END $$;
REVOKE ALL ON FUNCTION public.gridex_settle_rejected_partner_export_v1(uuid,uuid,uuid,text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_settle_rejected_partner_export_v1(uuid,uuid,uuid,text,text,boolean) TO service_role;

-- Samlingsfakturans egen fil från 20261123205800, med prisseriens fil från 20261125100132. Bara rättelsekontrollen är ny.
-- Filen har inget överlämningskvitto, så det går inte att se om den redan är lämnad.
CREATE OR REPLACE FUNCTION public.gridex_read_consolidated_invoice_neutral_file_v1(
  p_company_id uuid,p_file_id uuid,p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE file gridex_invoice_groups.neutral_files%ROWTYPE;
DECLARE source gridex_invoice_groups.customer_documents%ROWTYPE;
DECLARE v_invoice uuid; v_series boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR
    public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.export') IS NOT TRUE THEN
    RAISE EXCEPTION 'invoice_group_file_forbidden' USING ERRCODE='42501';
  END IF;
  SELECT * INTO file FROM gridex_invoice_groups.neutral_files WHERE company_id=p_company_id AND file_id=p_file_id;
  v_series:=NOT FOUND; v_invoice:=file.invoice_id;
  IF v_series THEN
    SELECT f.invoice_id INTO v_invoice FROM gridex_billing_source.price_series_invoice_neutral_files f WHERE (f.company_id,f.file_id)=(p_company_id,p_file_id);
  END IF;
  -- Filen bär den gamla mängden. Bara beslutet att fakturan står fast släpper den; en krediterad faktura gör det inte.
  IF gridex_billing_source.invoice_group_corrected_v1(p_company_id,v_invoice) THEN
    RAISE EXCEPTION 'billing_source_correction_required' USING ERRCODE='23514';
  END IF;
  IF v_series THEN RETURN gridex_billing_source.read_price_series_neutral_file_v1(p_company_id,p_file_id); END IF;
  source:=gridex_invoice_groups.verified_neutral_file_source(p_company_id,file.invoice_id,file.issue_hash);
  IF file.body_sha256 IS DISTINCT FROM source.body_sha256 THEN
    RAISE EXCEPTION 'invoice_group_file_receipt_invalid' USING ERRCODE='23514';
  END IF;
  RETURN jsonb_build_object('fileId',file.file_id,'invoiceId',file.invoice_id,'sha256',file.body_sha256,
    'bodyBase64',replace(encode(source.body,'base64'),E'\n',''));
END
$$;
REVOKE ALL ON FUNCTION public.gridex_read_consolidated_invoice_neutral_file_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_consolidated_invoice_neutral_file_v1(uuid,uuid,uuid) TO service_role;

-- Beslutet från 20261223820000. Bara villkoret om en utfärdad faktura eller skickad export är ändrat.
CREATE OR REPLACE FUNCTION public.gridex_decide_billing_underlay_correction_v1(p_company_id uuid,p_task_id uuid,p_actor_user_id uuid,p_decision text,p_reason text,p_credit_reference text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' SET lock_timeout TO '5s' AS $$
DECLARE t public.customer_operation_tasks%rowtype; u public.billing_underlays%rowtype; n public.billing_underlays%rowtype;
 v_reason text:=nullif(btrim(p_reason),''); v_reference text:=nullif(btrim(p_credit_reference),''); v_hold text; v_issued boolean; v_draft boolean; v_decision jsonb; v_count integer:=0;
 v_prior gridex_billing_source.correction_decisions%rowtype; v_at timestamptz;
BEGIN
 IF coalesce(current_setting('role',true),'')<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
 IF p_company_id IS NULL OR p_task_id IS NULL OR p_actor_user_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('invoice_stands','credited')
  OR v_reason IS NULL OR char_length(v_reason) NOT BETWEEN 5 AND 1000 OR char_length(v_reference)>100
  OR (p_decision='credited' AND v_reference IS NULL) THEN RAISE EXCEPTION 'billing_correction_decision_invalid' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.companies c WHERE c.id=p_company_id AND c.status IN ('active','onboarding') AND c.is_active AND NOT c.is_paused FOR SHARE;
 IF NOT FOUND OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.write') IS NOT TRUE THEN
  RAISE EXCEPTION 'billing_correction_decision_forbidden' USING ERRCODE='42501'; END IF;
 -- Samma ordning som när uppgiften skapas: underlagen låses före uppgiften.
 SELECT b.* INTO u FROM public.customer_operation_tasks x JOIN public.billing_underlays b ON b.company_id=x.company_id AND b.id::text=x.metadata->>'billingUnderlayId'
 WHERE (x.company_id,x.id,x.task_type)=(p_company_id,p_task_id,'billing_underlay_correction_review') FOR UPDATE OF b;
 IF NOT FOUND THEN RAISE EXCEPTION 'billing_correction_task_not_found' USING ERRCODE='P0002'; END IF;
 SELECT * INTO STRICT t FROM public.customer_operation_tasks x WHERE (x.company_id,x.id)=(p_company_id,p_task_id) FOR UPDATE;
 SELECT * INTO v_prior FROM gridex_billing_source.correction_decisions d WHERE d.task_id=t.id;
 IF FOUND THEN
  IF (v_prior.decision,v_prior.actor_user_id)=(p_decision,p_actor_user_id) THEN
   RETURN jsonb_build_object('kind',v_prior.decision,'actorUserId',v_prior.actor_user_id,'decidedAt',v_prior.decided_at,'billingUnderlayId',v_prior.underlay_id,'taskId',t.id,'replayed',true); END IF;
  RAISE EXCEPTION 'billing_correction_already_decided' USING ERRCODE='55000';
 END IF;
 v_hold:=gridex_billing_source.underlay_finance_hold_v1(p_company_id,u.id);
 IF t.status NOT IN ('open','in_progress','blocked','action_required') OR t.metadata->>'reason' NOT IN ('invoiced','exported','locked') OR v_hold IS NULL
  OR NOT gridex_billing_source.is_live_underlay_v1(u)
  -- Uppgiftens pekare kan ändras av inloggade; just det här underlaget måste ha en rättelse att avgöra.
  OR NOT (EXISTS(SELECT FROM gridex_billing_source.correction_journal j WHERE (j.company_id,j.underlay_id)=(p_company_id,u.id))
   OR EXISTS(SELECT FROM public.billing_underlays w WHERE w.company_id=p_company_id AND w.metering_point_id=u.metering_point_id AND w.status='failed'
    AND w.billing_block_reason='billing_underlay_awaiting_month' AND w.metadata#>'{billing_replacement,reviewUnderlayIds}' @> to_jsonb(u.id))
   -- En rättelse som rör flera importer kan redan vara avgjord för en annan av dem.
   OR (u.billing_block_reason IS NOT DISTINCT FROM 'billing_underlay_correction_review_required' AND NOT gridex_billing_source.invoice_stands_v1(p_company_id,u.id)))
  THEN RAISE EXCEPTION 'billing_correction_decision_not_applicable' USING ERRCODE='55000'; END IF;
 v_draft:=EXISTS(SELECT FROM public.customer_invoices i WHERE (i.company_id,i.billing_underlay_id)=(p_company_id,u.id) AND i.status IN ('draft','failed'))
  OR EXISTS(SELECT FROM gridex_billing_source.grouped_invoice_status_v1(p_company_id,u.id) g WHERE g.status IN ('draft','failed'));
 v_issued:=u.status='exported' OR u.exported_at IS NOT NULL
  OR EXISTS(SELECT FROM public.customer_invoices i WHERE (i.company_id,i.billing_underlay_id)=(p_company_id,u.id) AND i.status IN ('issued','sent','paid','overdue','credited'))
  OR EXISTS(SELECT FROM gridex_billing_source.grouped_invoice_status_v1(p_company_id,u.id) g WHERE g.status IN ('issued','sent','paid','overdue','credited'))
  OR EXISTS(SELECT FROM public.partner_exports e WHERE (e.company_id,e.billing_underlay_id)=(p_company_id,u.id) AND e.status IN ('sent','acknowledged'))
  OR EXISTS(SELECT FROM public.billing_export_run_items i WHERE (i.company_id,i.billing_underlay_id)=(p_company_id,u.id) AND (i.export_status IN ('sent','acknowledged') OR i.partner_result_type='accepted'));
 -- Ett utkast med den gamla mängden kan varken stå fast eller krediteras. Det kan inte heller en låst period utan
 -- utfärdad faktura eller skickad export: då skulle uppgiften stängas och månaden förbli ofakturerad.
 IF v_draft OR NOT v_issued THEN RAISE EXCEPTION 'billing_correction_invoice_not_issued' USING ERRCODE='55000'; END IF;
 v_at:=clock_timestamp();
 INSERT INTO gridex_billing_source.correction_decisions(task_id,company_id,underlay_id,decision,actor_user_id,decided_at) VALUES(t.id,p_company_id,u.id,p_decision,p_actor_user_id,v_at);
 v_decision:=jsonb_build_object('kind',p_decision,'reason',v_reason,'creditReference',v_reference,'actorUserId',p_actor_user_id,'decidedAt',v_at,
  'billingUnderlayId',u.id,'existingKwh',u.total_kwh,'correctedUnderlayId',t.metadata->'correctedUnderlayId','correctedKwh',t.metadata->'correctedKwh');
 IF p_decision='credited' THEN PERFORM gridex_billing_source.replace_underlay_v1(p_company_id,u.id,NULL,'invoice_credited',p_actor_user_id);
 ELSE UPDATE public.billing_underlays b SET readiness_status=coalesce(b.metadata#>>'{billing_correction_review,previousReadiness}',b.readiness_status),
  metadata=jsonb_set(b.metadata,'{billing_correction_review,decision}','"invoice_stands"'),updated_at=now(),updated_by=p_actor_user_id
  WHERE b.id=u.id AND b.billing_block_reason='billing_underlay_correction_review_required'; END IF;
 FOR n IN SELECT b.* FROM public.billing_underlays b WHERE b.company_id=p_company_id AND b.metering_point_id=u.metering_point_id AND b.status='failed'
  AND b.billing_block_reason='billing_underlay_awaiting_month' AND b.metadata#>'{billing_replacement,reviewUnderlayIds}' @> to_jsonb(u.id) ORDER BY b.created_at DESC,b.id DESC FOR UPDATE LOOP
  IF p_decision='invoice_stands' THEN PERFORM gridex_billing_source.replace_underlay_v1(p_company_id,n.id,u.id,'invoice_stands',p_actor_user_id);
  ELSE PERFORM gridex_billing_source.settle_source_underlay_v1(p_company_id,n.id,'received',n.energy_direction); END IF;
  v_count:=v_count+1;
 END LOOP;
 UPDATE public.customer_operation_tasks x SET status='done',resolved_at=now(),updated_at=now(),updated_by=p_actor_user_id,metadata=x.metadata||jsonb_build_object('decision',v_decision) WHERE x.id=t.id;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
 VALUES(p_company_id,p_actor_user_id,'billing_underlay',u.id::text,'billing_underlay_correction.'||p_decision,
  jsonb_build_object('status',u.status,'billing_block_reason',u.billing_block_reason,'total_kwh',u.total_kwh),v_decision,
  jsonb_build_object('taskId',t.id,'hold',v_hold,'heldUnderlays',v_count));
 RETURN v_decision||jsonb_build_object('taskId',t.id,'replayed',false);
END $$;
