-- En rättad mätuppgift ska gå igenom och ingen dag får faktureras två gånger.
--
-- Tidigare skrev en nyare E66 ett andra levande underlag bredvid det första. Sedan
-- 20261222050000 nekar billing_underlays_live_period_excl det, och meddelandet föll. Nu avgörs
-- i samma transaktion vad den nya uppgiften gör med det underlag som redan finns:
--   1. Underlaget är inte fakturerat, exporterat eller låst och den nya uppgiften täcker det
--      helt: det gamla ersätts (status failed, billing_block_reason billing_underlay_replaced)
--      och det nya blir levande.
--   2. Underlaget är fakturerat, exporterat eller låst: det ändras aldrig. Den nya uppgiften
--      sparas utan att bli levande och en uppgift skapas för en person, med båda mängderna.
--   3. Den nya uppgiften täcker bara en del: det gamla ligger kvar, så att inga dagar tappas.
-- Fakturan byggs av månadsunderlaget ur de normaliserade mätvärdena. Det ersätter mottagna
-- E66-underlag som det täcker, och ett eget tidigare underlag vars värden har rättats.
-- Spärren billing_underlays_live_period_excl ändras inte.
SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- En ersatt rad får inte hindra den nya för samma avtalsperiod. Levande rader är fortfarande
-- unika, och samma dag kan inte ligga i två levande rader (exkluderingsspärren).
DROP INDEX public.billing_underlays_company_segment_uidx;
CREATE UNIQUE INDEX billing_underlays_company_segment_uidx ON public.billing_underlays
  USING btree (company_id, customer_id, metering_point_id, underlay_year, underlay_month, billing_period_start, billing_period_end, energy_direction)
  WHERE (status <> 'failed'::text);

-- Samma villkor och samma dagar som billing_underlays_live_period_excl.
CREATE FUNCTION gridex_billing_source.is_live_underlay_v1(u public.billing_underlays) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT u.status IN ('pending','received','validated','exported')
  AND u.billing_block_reason IS DISTINCT FROM 'mixed_e66_multisource_pricing_unqualified'
  AND NOT (u.source_system='consumption_estimate_reconciliation' AND u.payload ? 'reconciliation_of')
$$;
CREATE FUNCTION gridex_billing_source.underlay_days_v1(u public.billing_underlays) RETURNS daterange
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT CASE WHEN u.billing_period_start IS NOT NULL AND u.billing_period_end IS NOT NULL
   THEN daterange(u.billing_period_start,u.billing_period_end)
  WHEN u.underlay_year IS NOT NULL AND u.underlay_month IS NOT NULL
   THEN daterange(make_date(u.underlay_year,u.underlay_month,1),(make_date(u.underlay_year,u.underlay_month,1)+interval '1 month')::date) END
$$;

-- De bundna observationer som underlagets mängd är summan av.
CREATE FUNCTION gridex_billing_source.underlay_contributions_v1(u public.billing_underlays) RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 WITH own AS MATERIALIZED (
  SELECT c.transaction_id,c.contract FROM gridex_utilts_binding.contracts c
  WHERE c.company_id=u.company_id AND c.source_message_id=(u.payload->>'edielMessageId')::uuid
 ), observed AS MATERIALIZED (
  SELECT own.transaction_id,e.ordinality-1 AS ordinal,e.value AS o
  FROM own CROSS JOIN LATERAL jsonb_array_elements(own.contract->'observations') WITH ORDINALITY e(value,ordinality)
 ), picks AS MATERIALIZED (
  SELECT i.value->>0 AS transaction_id,(i.value->>1)::bigint AS ordinal
  FROM jsonb_array_elements(coalesce(u.payload#>'{billingCalendar,contributors}',u.payload#>'{e73BillingScope,contributors}')) i
  UNION ALL
  SELECT own.transaction_id,i.value::text::bigint FROM own
  CROSS JOIN LATERAL jsonb_array_elements(own.contract->'billingContributionOrdinals') i
  WHERE coalesce(u.payload#>'{billingCalendar,contributors}',u.payload#>'{e73BillingScope,contributors}') IS NULL
 )
 SELECT jsonb_build_object('periodStart',o->'periodStart','periodEnd',o->'periodEnd','quantity',o->'quantity',
   'key',concat_ws('|',coalesce(o->>'registerCode','default-register'),coalesce(o->>'productCode','default-product'),o->>'direction',o->>'unit'),
   -- Samma nyckel som gridex_e66_intake.consume_owned_e66_meter_scoped_v1 lagrar mätvärdet under.
   'meterKey',concat_ws('|',u.company_id::text,u.metering_point_id::text,o->>'periodStart',o->>'periodEnd',
     coalesce(o->>'registerCode','default-register'),coalesce(o->>'productCode','default-product'),o->>'direction',o->>'unit'))
 FROM picks LEFT JOIN observed USING(transaction_id,ordinal)
$$;

-- Den tid underlaget faktiskt avser, per register, produkt, riktning och enhet. En rad utan
-- registeruppgift (NULL) avser hela perioden. Ett mottaget underlag vars bundna observationer
-- inte kan läsas får nyckeln 'unknown' och kan därför aldrig räknas som täckt.
CREATE FUNCTION gridex_billing_source.underlay_coverage_v1(u public.billing_underlays)
RETURNS TABLE(register_key text, periods tstzmultirange)
LANGUAGE plpgsql SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
DECLARE contributors jsonb:=coalesce(u.payload#>'{billingCalendar,contributors}',u.payload#>'{e73BillingScope,contributors}');
BEGIN
 IF u.source_system='ediel_utilts' THEN
  RETURN QUERY WITH o AS MATERIALIZED (SELECT x.value FROM gridex_billing_source.underlay_contributions_v1(u) x(value)),
   complete AS (SELECT count(*)>0 AND count(*)=count(o.value->>'periodStart') AND (contributors IS NULL OR count(*)=jsonb_array_length(contributors)) AS ok FROM o)
   SELECT o.value->>'key',range_agg(tstzrange((o.value->>'periodStart')::timestamptz,(o.value->>'periodEnd')::timestamptz,'[)'))
   FROM o WHERE (SELECT ok FROM complete) GROUP BY 1;
  IF FOUND THEN RETURN; END IF;
  IF jsonb_typeof(u.payload#>'{billingCalendar,observationPeriods}')='array' THEN
   RETURN QUERY SELECT 'unknown'::text,range_agg(tstzrange((p.value->>0)::timestamptz,(p.value->>1)::timestamptz,'[)'))
    FROM jsonb_array_elements(u.payload#>'{billingCalendar,observationPeriods}') p HAVING count(*)>0;
   IF FOUND THEN RETURN; END IF;
  END IF;
  RETURN QUERY SELECT 'unknown'::text,tstzmultirange(tstzrange(lower(d.days)::timestamp AT TIME ZONE 'Europe/Stockholm',
   upper(d.days)::timestamp AT TIME ZONE 'Europe/Stockholm','[)'))
   FROM (SELECT gridex_billing_source.underlay_days_v1(u) AS days) d WHERE d.days IS NOT NULL;
  RETURN;
 END IF;
 RETURN QUERY SELECT concat_ws('|',coalesce(i.register_code,'default-register'),coalesce(i.product_code,'default-product'),i.energy_direction,i.unit),
   range_agg(tstzrange(i.period_start,i.period_end,'[)'))
  FROM public.billing_underlay_items i WHERE (i.company_id,i.billing_underlay_id)=(u.company_id,u.id) AND i.period_start<i.period_end GROUP BY 1;
 RETURN QUERY SELECT NULL::text,tstzmultirange(tstzrange(
   coalesce((u.payload->>'billing_period_start_instant')::timestamptz,lower(d.days)::timestamp AT TIME ZONE 'Europe/Stockholm'),
   coalesce((u.payload->>'billing_period_end_instant')::timestamptz,upper(d.days)::timestamp AT TIME ZONE 'Europe/Stockholm'),'[)'))
  FROM (SELECT gridex_billing_source.underlay_days_v1(u) AS days) d WHERE d.days IS NOT NULL;
END $$;

CREATE FUNCTION gridex_billing_source.underlay_time_v1(u public.billing_underlays) RETURNS tstzmultirange
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 -- Månadsprojektionens egna perioder är låsta av kvittot och kräver ingen läsning av meddelandet.
 SELECT CASE WHEN u.source_system='ediel_utilts' AND jsonb_typeof(u.payload#>'{billingCalendar,observationPeriods}')='array'
  AND jsonb_array_length(u.payload#>'{billingCalendar,observationPeriods}')>0
 THEN (SELECT range_agg(tstzrange((p.value->>0)::timestamptz,(p.value->>1)::timestamptz,'[)')) FROM jsonb_array_elements(u.payload#>'{billingCalendar,observationPeriods}') p)
 -- Raderna i ett eget eller importerat underlag ligger alltid inom underlagets period.
 WHEN u.source_system<>'ediel_utilts' THEN (SELECT coalesce(range_agg(tstzrange(
   coalesce((u.payload->>'billing_period_start_instant')::timestamptz,lower(d.days)::timestamp AT TIME ZONE 'Europe/Stockholm'),
   coalesce((u.payload->>'billing_period_end_instant')::timestamptz,upper(d.days)::timestamp AT TIME ZONE 'Europe/Stockholm'),'[)')),'{}'::tstzmultirange)
  FROM (SELECT gridex_billing_source.underlay_days_v1(u) AS days) d WHERE d.days IS NOT NULL)
 ELSE (SELECT coalesce(range_agg(r.period),'{}'::tstzmultirange)
  FROM gridex_billing_source.underlay_coverage_v1(u) c CROSS JOIN LATERAL unnest(c.periods) r(period)) END
$$;

-- Varje register och varje stund i det gamla underlaget finns i det nya.
CREATE FUNCTION gridex_billing_source.underlay_covers_v1(p_new public.billing_underlays,p_old public.billing_underlays) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 WITH fresh AS MATERIALIZED (SELECT * FROM gridex_billing_source.underlay_coverage_v1(p_new))
 SELECT coalesce(count(*)>0 AND bool_and(CASE WHEN o.register_key IS NULL
   THEN o.periods <@ gridex_billing_source.underlay_time_v1(p_new)
   ELSE EXISTS(SELECT FROM fresh f WHERE f.register_key=o.register_key AND o.register_key<>'unknown' AND o.periods <@ f.periods) END),false)
 FROM gridex_billing_source.underlay_coverage_v1(p_old) o
$$;

-- Ett mottaget underlag är aktuellt när varje observation det bygger på fortfarande är det
-- gällande mätvärdet. Ett äldre svar som blir klart sent ersätter alltså aldrig ett nyare.
CREATE FUNCTION gridex_billing_source.source_underlay_is_current_v1(u public.billing_underlays) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 WITH own AS MATERIALIZED (SELECT c.value->>'meterKey' AS meter_key,(c.value->>'quantity')::numeric AS quantity,
   (c.value->>'periodStart')::timestamptz AS starts_at FROM gridex_billing_source.underlay_contributions_v1(u) c(value)
 ), current_values AS MATERIALIZED (
  SELECT m.canonical_dedupe_key AS meter_key,m.value_kwh FROM public.metering_values m
  WHERE m.company_id=u.company_id AND m.metering_point_id=u.metering_point_id AND m.is_current
   AND m.period_start>=(SELECT min(starts_at) FROM own) AND m.period_start<=(SELECT max(starts_at) FROM own)
 )
 SELECT coalesce(count(*)>0 AND bool_and(EXISTS(SELECT FROM current_values m WHERE (m.meter_key,m.value_kwh)=(own.meter_key,own.quantity))),false) FROM own
$$;

-- När mätvärdet senast bekräftades av nätägaren: den nyaste versionstiden bland de meddelanden
-- som har levererat just det värdet (även en oförändrad omsändning räknas).
CREATE FUNCTION gridex_billing_source.value_versions_v1(p_company uuid,p_values uuid[]) RETURNS TABLE(value_id uuid,version_at timestamptz)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT x.normalized_metering_value_id,max(coalesce(h.latest_update_date,h.registration_date))
 FROM public.metering_value_sources x
 JOIN public.meter_reading_series h ON h.company_id=x.company_id AND h.source_ediel_message_id=x.source_ediel_message_id
  AND h.source_transaction_reference=x.source_transaction_reference
 WHERE x.company_id=p_company AND x.normalized_metering_value_id=ANY(p_values) GROUP BY 1
$$;
CREATE FUNCTION public.gridex_read_metering_value_versions_v1(p_company_id uuid,p_value_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF coalesce(current_setting('role',true),'')<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
 IF p_company_id IS NULL OR p_value_ids IS NULL OR cardinality(p_value_ids)>5000 THEN RAISE EXCEPTION 'metering_value_versions_scope_required' USING ERRCODE='22023'; END IF;
 RETURN (SELECT coalesce(jsonb_object_agg(v.value_id,v.version_at),'{}'::jsonb) FROM gridex_billing_source.value_versions_v1(p_company_id,p_value_ids) v);
END $$;
REVOKE ALL ON FUNCTION public.gridex_read_metering_value_versions_v1(uuid,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_metering_value_versions_v1(uuid,uuid[]) TO service_role;

-- Versionstiden för den nyaste uppgift som underlaget bygger på.
CREATE FUNCTION gridex_billing_source.underlay_version_v1(u public.billing_underlays) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT CASE WHEN u.source_system='ediel_utilts' THEN (
   SELECT max(coalesce(h.latest_update_date,h.registration_date)) FROM public.meter_reading_series h
   WHERE h.company_id=u.company_id AND h.source_ediel_message_id=(u.payload->>'edielMessageId')::uuid)
  ELSE (SELECT max(v.version_at) FROM gridex_billing_source.value_versions_v1(u.company_id,
   ARRAY(SELECT i.source_normalized_metering_value_id FROM public.billing_underlay_items i
    WHERE (i.company_id,i.billing_underlay_id)=(u.company_id,u.id) AND i.source_normalized_metering_value_id IS NOT NULL)) v) END
$$;

-- Uppgiften är oförändrad bara när varje observation inom underlagets period är exakt ett av de
-- mätvärden, med samma id och mängd, som underlagets låsta rader bygger på. Samma summa räcker inte:
-- en flyttad kvart eller timme ger ett annat belopp.
CREATE FUNCTION gridex_billing_source.underlay_has_exact_values_v1(p_new public.billing_underlays,p_old public.billing_underlays) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 WITH period AS MATERIALIZED (SELECT gridex_billing_source.underlay_time_v1(p_old) AS covered), own AS MATERIALIZED (
  SELECT c.value->>'meterKey' AS meter_key,(c.value->>'quantity')::numeric AS quantity,(c.value->>'periodStart')::timestamptz AS starts_at
  FROM gridex_billing_source.underlay_contributions_v1(p_new) c(value) CROSS JOIN period
  WHERE period.covered && tstzrange((c.value->>'periodStart')::timestamptz,(c.value->>'periodEnd')::timestamptz,'[)')
 ), billed AS MATERIALIZED (
  SELECT m.canonical_dedupe_key AS meter_key,i.quantity_kwh AS quantity
  FROM public.billing_underlay_items i
  JOIN public.normalized_metering_values n ON n.company_id=i.company_id AND n.id=i.source_normalized_metering_value_id AND n.revision_status='current'
  JOIN public.metering_values m ON m.company_id=n.company_id AND m.id=n.source_metering_value_id AND m.is_current AND m.value_kwh=n.quantity_kwh
  WHERE (i.company_id,i.billing_underlay_id)=(p_old.company_id,p_old.id)
 )
 SELECT coalesce(count(*)>0 AND bool_and(EXISTS(SELECT FROM billed b WHERE (b.meter_key,b.quantity)=(own.meter_key,own.quantity))),false) FROM own
$$;

-- Riktningen enligt meddelandet: fält 513, typ av anläggning (SG7/CCI+++E12/CAV/C889/7111).
-- E17 är förbrukning och E18 produktion. Saknas fältet gäller mätpunktens registrerade riktning.
-- NULL när riktningen inte är känd: kombination eller utbyte, båda i samma meddelande, mätpunktens
-- fastställda riktning säger emot, eller mätvärdena är sparade med en annan riktning.
CREATE FUNCTION gridex_billing_source.source_energy_direction_v1(p_company uuid,p_source uuid,p_point uuid,p_transactions text[]) RETURNS text
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE v_raw text; v_tokens jsonb; v_registered text; v_general text; v_result text; c record; v_codes text[]; v_direction text;
BEGIN
 SELECT s.raw_payload INTO v_raw FROM public.ediel_messages s WHERE s.company_id=p_company AND s.id=p_source;
 SELECT p.product_direction,p.measurement_type INTO v_registered,v_general FROM public.metering_points p WHERE (p.company_id,p.id)=(p_company,p_point);
 v_tokens:=gridex_utilts_binding.wire_tokens_v1(v_raw);
 FOR c IN SELECT k.transaction_id,
   CASE WHEN count(DISTINCT o->>'direction')=1 THEN min(o->>'direction') END AS stored
  FROM gridex_utilts_binding.contracts k CROSS JOIN LATERAL jsonb_array_elements(k.contract->'observations') o
  WHERE k.company_id=p_company AND k.source_message_id=p_source AND k.transaction_id=ANY(p_transactions)
  GROUP BY k.transaction_id ORDER BY k.transaction_id
 LOOP
  WITH token AS (SELECT (t.value->>'index')::integer AS at,t.value->>'tag' AS tag,t.value->'elements' AS e FROM jsonb_array_elements(v_tokens) t),
   ide AS (SELECT min(at) AS at FROM token WHERE tag='IDE' AND e#>>'{2,0}'=c.transaction_id),
   stop AS (SELECT min(token.at) AS at FROM token,ide WHERE token.at>ide.at AND tag IN ('IDE','SEQ','UNT'))
  SELECT array_agg(value.e#>>'{1,0}') INTO v_codes FROM token kind CROSS JOIN ide CROSS JOIN stop
   LEFT JOIN token value ON value.at=kind.at+1 AND value.tag='CAV'
   WHERE kind.tag='CCI' AND kind.e#>>'{3,0}'='E12' AND kind.at>ide.at AND kind.at<stop.at;
  v_direction:=CASE WHEN v_codes IS NULL THEN CASE WHEN coalesce(v_registered,v_general) IN ('consumption','production') THEN coalesce(v_registered,v_general) END
   WHEN v_codes=ARRAY['E17'] THEN 'consumption' WHEN v_codes=ARRAY['E18'] THEN 'production' END;
  IF v_direction IS NULL OR v_direction IS DISTINCT FROM c.stored OR (v_registered IN ('consumption','production') AND v_registered<>v_direction)
   OR (v_result IS NOT NULL AND v_result<>v_direction) THEN RETURN NULL; END IF;
  v_result:=v_direction;
 END LOOP;
 RETURN v_result;
END $$;

-- Varför underlaget inte får ändras. NULL när det varken är fakturerat, exporterat eller låst.
-- Läses efter radlåset och är därför VOLATILE.
CREATE FUNCTION gridex_billing_source.underlay_finance_hold_v1(p_company uuid,p_underlay uuid) RETURNS text
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE u public.billing_underlays%rowtype;
BEGIN
 SELECT * INTO u FROM public.billing_underlays b WHERE (b.company_id,b.id)=(p_company,p_underlay);
 IF NOT FOUND THEN RETURN 'unavailable'; END IF;
 IF EXISTS(SELECT FROM public.customer_invoices i WHERE (i.company_id,i.billing_underlay_id)=(p_company,p_underlay) AND i.status<>'cancelled')
  OR EXISTS(SELECT FROM public.invoice_export_items i WHERE (i.company_id,i.billing_underlay_id)=(p_company,p_underlay) AND i.status<>'cancelled')
  OR EXISTS(SELECT FROM gridex_invoice_groups.sources s WHERE (s.company_id,s.billing_underlay_id)=(p_company,p_underlay))
  OR EXISTS(SELECT FROM gridex_billing_source.price_series_reservation_members m WHERE (m.company_id,m.billing_underlay_id)=(p_company,p_underlay))
  OR u.invoice_readiness_status IN ('invoiced','credited') THEN RETURN 'invoiced'; END IF;
 IF u.status='exported' OR u.exported_at IS NOT NULL
  OR EXISTS(SELECT FROM public.partner_exports e WHERE (e.company_id,e.billing_underlay_id)=(p_company,p_underlay) AND e.status<>'cancelled')
  OR EXISTS(SELECT FROM public.billing_export_run_items i WHERE (i.company_id,i.billing_underlay_id)=(p_company,p_underlay)
   AND (i.status<>'blocked' OR i.export_status IN ('queued','sent','acknowledged') OR i.partner_result_type='accepted')) THEN RETURN 'exported'; END IF;
 IF u.invoice_export_locked_at IS NOT NULL
  OR EXISTS(SELECT FROM public.pricing_runs r WHERE (r.company_id,r.billing_underlay_id)=(p_company,p_underlay) AND r.status='locked')
  OR EXISTS(SELECT FROM public.billing_period_locks l WHERE (l.company_id,l.billing_year,l.billing_month)=(p_company,u.underlay_year,u.underlay_month)
   AND l.status IN ('locked','exported','closed'))
  OR EXISTS(SELECT FROM public.price_period_locks l WHERE l.company_id=p_company AND l.status='locked'
   AND l.lock_scope IN ('billing_period','invoice_export')
   AND l.billing_month=to_char(make_date(u.underlay_year,u.underlay_month,1),'YYYY-MM')) THEN RETURN 'locked'; END IF;
 RETURN NULL;
END $$;

-- Ersätter underlaget. Raden tas inte bort: mängd, källa och orsak finns kvar.
CREATE FUNCTION gridex_billing_source.replace_underlay_v1(p_company uuid,p_underlay uuid,p_by uuid,p_reason text,p_actor uuid) RETURNS void
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE old public.billing_underlays%rowtype;
 v_text constant text:='Underlaget är ersatt av ett annat underlag för samma mätpunkt och period och ska inte faktureras.';
BEGIN
 SELECT * INTO STRICT old FROM public.billing_underlays b WHERE (b.company_id,b.id)=(p_company,p_underlay) FOR UPDATE;
 UPDATE public.billing_underlays b SET status='failed',billing_block_reason='billing_underlay_replaced',failure_reason=v_text,
  readiness_status='blocked',invoice_readiness_status='blocked',
  readiness_issues=jsonb_build_array(jsonb_build_object('code','billing_underlay_replaced','severity','info','title','Underlaget är ersatt','description',v_text,'message',v_text)),
  metadata=coalesce(b.metadata,'{}'::jsonb)||jsonb_build_object('billing_replacement',jsonb_build_object('state','replaced',
   'byUnderlayId',p_by,'reason',p_reason,'replacedAt',now(),'previousStatus',old.status,'totalKwh',old.total_kwh)),
  updated_by=coalesce(p_actor,b.updated_by),updated_at=now()
 WHERE b.id=old.id;
 INSERT INTO public.billing_underlay_events(company_id,billing_underlay_id,event_type,message,metadata,created_by)
 VALUES(p_company,old.id,'underlay_replaced',v_text,jsonb_build_object('by_underlay_id',p_by,'reason',p_reason,
  'previous_status',old.status,'total_kwh',old.total_kwh),p_actor);
END $$;

-- En öppen uppgift per befintligt underlag, med båda mängderna. Anroparen håller radlåset på
-- underlaget, så två samtidiga rättelser kan inte skapa var sin uppgift.
CREATE FUNCTION gridex_billing_source.open_correction_task_v1(p_new public.billing_underlays,p_old public.billing_underlays,p_reason text) RETURNS uuid
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE v_task uuid; v_new_period text; v_old_period text; v_description text; v_next text; v_metadata jsonb;
BEGIN
 SELECT to_char(min(lower(r)) AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD HH24:MI')||' till '||to_char(max(upper(r)) AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD HH24:MI')
  INTO v_new_period FROM unnest(gridex_billing_source.underlay_time_v1(p_new)) r;
 SELECT to_char(min(lower(r)) AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD HH24:MI')||' till '||to_char(max(upper(r)) AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD HH24:MI')
  INTO v_old_period FROM unnest(gridex_billing_source.underlay_time_v1(p_old)) r;
 v_next:=CASE p_reason
  WHEN 'invoiced' THEN 'Underlaget ingår i en faktura och har inte ändrats. Kreditera och debitera om, eller avsluta uppgiften om fakturan ska stå fast.'
  WHEN 'exported' THEN 'Underlaget är exporterat och har inte ändrats. Kreditera och debitera om hos fakturapartnern, eller avsluta uppgiften om underlaget ska stå fast.'
  WHEN 'locked' THEN 'Underlaget eller fakturaperioden är låst och har inte ändrats. Kontrollera om perioden ska krediteras och debiteras om.'
  WHEN 'direction_unknown' THEN 'Meddelandet och mätpunkten visar inte entydigt om mängden är förbrukning eller produktion. Kontrollera mätpunktens riktning och beräkna månadens underlag på nytt.'
  WHEN 'partial' THEN 'Den nya uppgiften täcker bara en del av underlagets period. Underlaget ligger kvar men faktureras inte. Beräkna månadens underlag på nytt.'
  ELSE 'Underlaget är ersatt. Beräkna månadens underlag på nytt innan perioden faktureras.' END;
 v_description:=format('Nätägaren har skickat en nyare mätuppgift. Tidigare underlag: %s kWh för %s. Ny uppgift: %s kWh för %s. %s',
  coalesce(p_old.total_kwh::text,'okänt antal'),coalesce(v_old_period,'okänd period'),coalesce(p_new.total_kwh::text,'okänt antal'),coalesce(v_new_period,'okänd period'),v_next);
 IF p_reason='direction_unknown' THEN v_description:=format('Nätägaren har skickat %s kWh för %s. %s',coalesce(p_new.total_kwh::text,'okänt antal'),coalesce(v_new_period,'okänd period'),v_next); END IF;
 v_metadata:=jsonb_build_object('source','billing_underlay_correction','reasonCategory','billing_underlay_correction','reason',p_reason,
  'billingUnderlayId',p_old.id,'correctedUnderlayId',p_new.id,'existingKwh',p_old.total_kwh,'correctedKwh',p_new.total_kwh,
  'billingYear',p_old.underlay_year,'billingMonth',p_old.underlay_month,'nextAction',v_next);
 SELECT t.id INTO v_task FROM public.customer_operation_tasks t
 WHERE t.company_id=p_new.company_id AND t.customer_id=coalesce(p_old.customer_id,p_new.customer_id) AND t.task_type='billing_underlay_correction_review'
  AND t.metadata->>'billingUnderlayId'=p_old.id::text AND t.status IN ('open','in_progress','blocked','action_required')
 ORDER BY t.created_at,t.id LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  UPDATE public.customer_operation_tasks t SET description=v_description,metadata=t.metadata||v_metadata,updated_at=now(),updated_by=p_new.created_by WHERE t.id=v_task;
  RETURN v_task;
 END IF;
 INSERT INTO public.customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,metadata,created_by,updated_by)
 VALUES(p_new.company_id,coalesce(p_old.customer_id,p_new.customer_id),coalesce(p_old.customer_site_id,p_old.site_id,p_new.customer_site_id,p_new.site_id),p_old.metering_point_id,
  'billing_underlay_correction_review','open','high',CASE WHEN p_reason='direction_unknown' THEN 'Mätuppgift med okänd riktning' ELSE 'Rättad mätuppgift för ett befintligt fakturaunderlag' END,v_description,v_metadata,p_new.created_by,p_new.created_by)
 RETURNING id INTO v_task;
 RETURN v_task;
END $$;

-- Avgör vad ett mottaget underlag gör med det som redan är levande för samma dagar. Underlaget
-- är redan sparat som icke levande. Låsordning: det nya underlaget, sedan befintliga efter id.
CREATE FUNCTION gridex_billing_source.settle_source_underlay_v1(p_company uuid,p_underlay uuid,p_live_status text,p_direction text,p_predecessor uuid DEFAULT NULL)
RETURNS public.billing_underlays LANGUAGE plpgsql SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
DECLARE n public.billing_underlays%rowtype; l public.billing_underlays%rowtype; n_time tstzmultirange; l_time tstzmultirange;
 n_current boolean; n_version timestamptz; l_version timestamptz; bound boolean; unchanged boolean; raw boolean; engine boolean; covered boolean; hold text; wait text; v_text text;
 same_time tstzmultirange; same_id uuid; replaced uuid[]; replaced_id uuid; review uuid[]; reasons text[]; parked uuid[]; marked uuid[];
BEGIN
 SELECT * INTO STRICT n FROM public.billing_underlays b WHERE (b.company_id,b.id)=(p_company,p_underlay) FOR UPDATE;
 n_time:=gridex_billing_source.underlay_time_v1(n);
 n_current:=gridex_billing_source.source_underlay_is_current_v1(n);
 n_version:=gridex_billing_source.underlay_version_v1(n);
 FOR attempt IN 1..5 LOOP
  wait:=CASE WHEN p_direction IS NULL THEN 'direction_unknown' END;same_time:='{}';same_id:=NULL;replaced:='{}';review:=CASE WHEN p_direction IS NULL THEN ARRAY[n.id] ELSE '{}'::uuid[] END;reasons:=CASE WHEN p_direction IS NULL THEN ARRAY['direction_unknown'] ELSE '{}'::text[] END;parked:='{}';marked:='{}';
  EXIT WHEN p_direction IS NULL;
  FOR l IN SELECT b.* FROM public.billing_underlays b
   WHERE b.company_id=p_company AND b.metering_point_id=n.metering_point_id AND b.energy_direction=n.energy_direction AND b.id<>n.id
    AND gridex_billing_source.is_live_underlay_v1(b) AND gridex_billing_source.underlay_days_v1(b) && gridex_billing_source.underlay_days_v1(n)
   ORDER BY b.id FOR UPDATE
  LOOP
   l_time:=gridex_billing_source.underlay_time_v1(l);
   raw:=l.source_system='ediel_utilts';
   engine:=l.source_system='normalized_metering_values';
   bound:=EXISTS(SELECT FROM gridex_billing_source.underlay_bindings s WHERE s.underlay_id=l.id);
   unchanged:=bound AND n_current AND gridex_billing_source.underlay_has_exact_values_v1(n,l);
   l_version:=gridex_billing_source.underlay_version_v1(l);
   hold:=gridex_billing_source.underlay_finance_hold_v1(p_company,l.id);
   -- En uppgift med annan upplösning har en egen lagringsnyckel; ordningen avgörs då av versionstiden.
   covered:=l.id IS NOT DISTINCT FROM p_predecessor OR (n_current AND (n_version>l_version OR (engine AND n_version=l_version) OR NOT (raw OR engine) OR (engine AND l_version IS NULL)) IS TRUE AND gridex_billing_source.underlay_covers_v1(n,l));
   IF unchanged THEN
    same_time:=same_time+l_time;same_id:=coalesce(same_id,l.id);
   ELSIF NOT (l_time && n_time) THEN wait:=coalesce(wait,'other_part');
   ELSIF raw AND n_version<l_version THEN wait:=coalesce(wait,'older');
   ELSIF hold IS NOT NULL THEN
    wait:=hold;review:=review||l.id;reasons:=reasons||hold;
    IF NOT (bound OR engine) THEN marked:=marked||l.id; END IF;
   ELSIF covered THEN
    replaced:=replaced||l.id;
    -- Ett faktureringsbart underlag försvinner; månaden måste beräknas om.
    IF bound OR NOT (raw OR engine) THEN review:=review||l.id;reasons:=reasons||'recalculate'::text; END IF;
    IF NOT (bound OR raw OR engine) THEN parked:=parked||l.id; END IF;
   ELSE
    wait:=coalesce(wait,'partial');
    -- Mottagna underlag och ett ofärdigt månadsunderlag är inte faktureringsbara och räknas om ur mätvärdena.
    IF bound OR NOT (raw OR engine) THEN
     review:=review||l.id;reasons:=reasons||'partial'::text;
     IF NOT bound THEN parked:=parked||l.id; END IF;
    END IF;
   END IF;
  END LOOP;
  -- Spärren mot fakturering och filer läser rättelsejournalen. Den fylls av mätvärdet självt men inte
  -- när ett äldre, oförändrat värde blir gällande på nytt.
  INSERT INTO gridex_billing_source.correction_journal(company_id,underlay_id,previous_normalized_value_id,new_normalized_value_id,old_source_basis_hash,new_source_message_id)
  SELECT p_company,s.underlay_id,i.id,v.id,s.source_basis_hash,(n.payload->>'edielMessageId')::uuid
  FROM gridex_billing_source.underlay_bindings s
  CROSS JOIN LATERAL (SELECT li.source_normalized_metering_value_id AS id FROM public.billing_underlay_items li
   WHERE (li.company_id,li.billing_underlay_id)=(p_company,s.underlay_id) ORDER BY li.period_start,li.id LIMIT 1) i
  CROSS JOIN LATERAL (SELECT nv.id FROM public.normalized_metering_values nv WHERE nv.company_id=p_company AND nv.metering_point_id=n.metering_point_id
   AND nv.revision_status='current' AND nv.period_start=(SELECT min((c.value->>'periodStart')::timestamptz) FROM gridex_billing_source.underlay_contributions_v1(n) c(value)) ORDER BY nv.created_at DESC,nv.id LIMIT 1) v
  WHERE s.company_id=p_company AND s.underlay_id=ANY(review) AND NOT EXISTS(SELECT FROM gridex_billing_source.correction_journal j WHERE j.underlay_id=s.underlay_id)
  ON CONFLICT DO NOTHING;
  IF same_id IS NOT NULL THEN
   IF wait IS NULL AND cardinality(replaced)=0 AND n_time <@ same_time THEN
    PERFORM gridex_billing_source.replace_underlay_v1(p_company,n.id,same_id,'already_included',n.created_by);
    SELECT * INTO STRICT n FROM public.billing_underlays b WHERE b.id=n.id;
    RETURN n;
   END IF;
   wait:=coalesce(wait,'other_part');
  END IF;
  IF wait IS NULL THEN
   BEGIN
    FOREACH replaced_id IN ARRAY replaced LOOP
     PERFORM gridex_billing_source.replace_underlay_v1(p_company,replaced_id,n.id,'newer_metering_values',n.created_by);
    END LOOP;
    -- Äldre uppgifter som väntade och som den nya täcker är inte längre aktuella.
    FOR l IN SELECT b.* FROM public.billing_underlays b WHERE b.company_id=p_company AND b.metering_point_id=n.metering_point_id
     AND b.energy_direction=n.energy_direction AND b.id<>n.id AND b.status='failed' AND b.billing_block_reason='billing_underlay_awaiting_month'
     AND b.metadata#>>'{billing_replacement,reason}'<>'direction_unknown' ORDER BY b.id FOR UPDATE LOOP
     IF n_current AND (n_version>=gridex_billing_source.underlay_version_v1(l)) IS TRUE AND gridex_billing_source.underlay_covers_v1(n,l) THEN
      PERFORM gridex_billing_source.replace_underlay_v1(p_company,l.id,n.id,'newer_metering_values',n.created_by); END IF;
    END LOOP;
    UPDATE public.billing_underlays b SET status=p_live_status,updated_at=now() WHERE b.id=n.id RETURNING * INTO n;
    FOR i IN 1..cardinality(review) LOOP
     SELECT * INTO STRICT l FROM public.billing_underlays b WHERE b.id=review[i];
     PERFORM gridex_billing_source.open_correction_task_v1(n,l,reasons[i]);
    END LOOP;
    RETURN n;
   EXCEPTION WHEN exclusion_violation THEN
    -- En samtidig skrivare hann före. Läs om och pröva mot den.
    CONTINUE;
   END;
  END IF;
  EXIT;
 END LOOP;
 -- Mängden är sparad men inte levande.
 wait:=coalesce(wait,'busy');
 v_text:=CASE WHEN wait IN ('invoiced','exported','locked') THEN 'Mätpunktens underlag för perioden är redan fakturerat, exporterat eller låst. Den nya uppgiften väntar på granskning.'
  WHEN wait='direction_unknown' THEN 'Det framgår inte om mängden är förbrukning eller produktion. Uppgiften faktureras inte innan riktningen är känd.'
  ELSE 'Mätpunkten har redan ett underlag för andra eller fler dagar. Uppgiften räknas med när månadens underlag beräknas.' END;
 UPDATE public.billing_underlays b SET billing_block_reason='billing_underlay_awaiting_month',failure_reason=v_text,readiness_status='blocked',
  readiness_issues=jsonb_build_array(jsonb_build_object('code','billing_underlay_awaiting_month','severity','warning','title','Underlaget väntar','description',v_text,'message',v_text)),
  metadata=coalesce(b.metadata,'{}'::jsonb)||jsonb_build_object('billing_replacement',jsonb_build_object('state','waiting','reason',wait,'at',now(),'reviewUnderlayIds',to_jsonb(review))),
  updated_at=now() WHERE b.id=n.id RETURNING * INTO n;
 -- Ett importerat underlag som delvis är inaktuellt får inte exporteras innan en person har sett det.
 UPDATE public.billing_underlays b SET status='pending',billing_block_reason='billing_underlay_correction_review_required',readiness_status='blocked',invoice_readiness_status='blocked',
  metadata=coalesce(b.metadata,'{}'::jsonb)||jsonb_build_object('billing_correction_review',jsonb_build_object('underlayId',n.id,'previousStatus',b.status,'at',now())),updated_at=now()
  WHERE b.company_id=p_company AND b.id=ANY(parked) AND b.status<>'pending';
 -- Är det redan fakturerat, exporterat eller låst behåller det sin status, men den gamla mängden får
 -- inte exporteras på nytt om fakturan eller exporten avbryts. Rättelsejournalen täcker bara beräknade underlag.
 UPDATE public.billing_underlays b SET billing_block_reason='billing_underlay_correction_review_required',readiness_status='blocked',
  metadata=coalesce(b.metadata,'{}'::jsonb)||jsonb_build_object('billing_correction_review',jsonb_build_object('underlayId',n.id,'previousStatus',b.status,'previousReadiness',coalesce(CASE WHEN b.readiness_status='blocked' THEN b.metadata#>>'{billing_correction_review,previousReadiness}' END,b.readiness_status),'at',now())),updated_at=now()
  WHERE b.company_id=p_company AND b.id=ANY(marked);
 FOR i IN 1..cardinality(review) LOOP
  -- Ett ersättningsbart underlag ligger kvar när ett annat för samma period inte kan ersättas.
  SELECT * INTO STRICT l FROM public.billing_underlays b WHERE b.id=review[i];
  PERFORM gridex_billing_source.open_correction_task_v1(n,l,CASE WHEN reasons[i]='recalculate' THEN 'partial' ELSE reasons[i] END);
 END LOOP;
 RETURN n;
END $$;

-- Mottaget E66-underlag. Endast skrivningen av raden är ändrad.
CREATE OR REPLACE FUNCTION gridex_e66_intake.consume_owned_utilts_billing_v1(p_company_id uuid, p_source_message_id uuid, p_actor_id uuid, p_expected_contracts jsonb) RETURNS public.billing_underlays
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'extensions'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE v_transaction text; v_contract jsonb; v_context jsonb; v_contracts jsonb:='[]'; v_total numeric:=0; v_ordinal jsonb;
 v_result public.billing_underlays%rowtype; v_source public.ediel_messages%rowtype;
 v_sent_range tstzrange; v_scoped_total numeric; v_start timestamptz; v_end timestamptz;
 v_contribution_count integer:=0; v_scoped_count integer; v_scope jsonb; v_ordinals jsonb;
 v_receipt_id uuid; v_found_id uuid; v_month record; v_primary public.billing_underlays%rowtype;
 mixed_admission jsonb; v_multi jsonb; v_calendar_anchor uuid:=p_source_message_id; v_finance_contracts jsonb; v_calendar jsonb; v_contract_sha256 text; v_projected_count bigint:=0; v_projected_total numeric:=0; v_status text; v_constraint text; v_direction text;
BEGIN
 SELECT s.* INTO v_source FROM public.ediel_messages s WHERE s.id=p_source_message_id AND s.company_id=p_company_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'utilts_consumption_source_unavailable' USING ERRCODE='P0U01'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('utilts-billing|'||p_company_id::text||'|'||p_source_message_id::text,0));
 IF v_source.message_code='E66' AND EXISTS (
   SELECT FROM gridex_e66_intake.work w
   WHERE (w.source_id,w.company_id,w.environment,w.phase)=(v_source.id,p_company_id,v_source.environment,'mixed_qualified')
 ) THEN
  IF v_source.environment IS DISTINCT FROM 'test' OR v_source.grid_owner_data_request_id IS NOT NULL THEN RETURN NULL; END IF;
  mixed_admission:=gridex_e66_intake.mixed_billing_admission_v1(p_company_id,p_source_message_id,p_actor_id);
  IF mixed_admission IS NULL THEN
    v_multi:=gridex_e66_intake.prepare_mixed_billing_v2(p_company_id,p_source_message_id,p_actor_id);
    IF v_multi IS NULL THEN RETURN NULL; END IF;
  END IF;
 END IF;
 FOR v_transaction IN SELECT a.source_transaction_id FROM public.ediel_ack_transaction_results a
  WHERE a.source_message_id=p_source_message_id AND a.company_id=p_company_id AND a.environment=v_source.environment
  AND a.disposition='accepted' AND a.persistence_status='persisted' ORDER BY a.source_transaction_id LOOP
  v_contract:=gridex_utilts_binding.stored_contract_v1(p_company_id,p_source_message_id,v_transaction);
  IF mixed_admission IS NOT NULL OR v_multi IS NOT NULL THEN
   v_contracts:=v_contracts||jsonb_build_array(v_contract);
   CONTINUE;
  END IF;
  IF v_contract#>>'{billing,capability}' IS DISTINCT FROM 'write' THEN RAISE EXCEPTION 'utilts_consumption_billing_context_mismatch' USING ERRCODE='P0U01'; END IF;
  IF v_context IS NULL THEN v_context:=v_contract->'billing';
  ELSIF v_context IS DISTINCT FROM v_contract->'billing' THEN RAISE EXCEPTION 'utilts_consumption_billing_context_mismatch' USING ERRCODE='P0U01'; END IF;
  v_contribution_count:=v_contribution_count+jsonb_array_length(v_contract->'billingContributionOrdinals');
  FOR v_ordinal IN SELECT value FROM jsonb_array_elements(v_contract->'billingContributionOrdinals') LOOP
   v_total:=v_total+(v_contract->'observations'->((v_ordinal#>>'{}')::integer)->>'quantity')::numeric;
  END LOOP;
  v_contracts:=v_contracts||jsonb_build_array(v_contract);
 END LOOP;
 IF v_context IS NULL AND mixed_admission IS NULL AND v_multi IS NULL THEN RAISE EXCEPTION 'utilts_consumption_billing_missing' USING ERRCODE='P0U01'; END IF;
 IF jsonb_typeof(p_expected_contracts) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'utilts_consumption_returned_contract_changed' USING ERRCODE='P0U01'; END IF;
 IF (SELECT jsonb_agg(e.value ORDER BY e.value->>'transactionId') FROM jsonb_array_elements(p_expected_contracts) e) IS DISTINCT FROM v_contracts THEN
  RAISE EXCEPTION 'utilts_consumption_returned_contract_changed' USING ERRCODE='P0U01'; END IF;
 -- Mixed E66 uses only the accepted physical IDE evidence selected by the
 -- private admission function. Keep the original immutable contracts for audit.
 IF v_multi ? 'replayUnderlayId' THEN
  SELECT b.* INTO STRICT v_result FROM public.billing_underlays b
  WHERE (b.company_id,b.id)=(p_company_id,(v_multi->>'replayUnderlayId')::uuid) FOR SHARE;
  RETURN v_result;
 END IF;
 v_finance_contracts:=v_contracts;
 IF v_multi IS NOT NULL THEN
  v_context:=v_multi->'context';
  v_finance_contracts:=v_multi->'contracts';
  v_sent_range:=tstzrange((v_multi->>'requestedFrom')::timestamptz,(v_multi->>'requestedUntil')::timestamptz,'[)');
  v_calendar_anchor:=(v_multi->>'calendarAnchorSourceId')::uuid;
 ELSIF mixed_admission IS NOT NULL THEN
  v_context:=mixed_admission->'context';
  v_finance_contracts:=mixed_admission->'contracts';
  v_sent_range:=tstzrange((mixed_admission->>'requestedFrom')::timestamptz,
    (mixed_admission->>'requestedUntil')::timestamptz,'[)');
  IF (SELECT jsonb_agg(c->>'transactionId' ORDER BY c->>'transactionId') FROM jsonb_array_elements(v_finance_contracts) c)
     IS DISTINCT FROM
     (SELECT jsonb_agg(c->>'transactionId' ORDER BY c->>'transactionId') FROM jsonb_array_elements(v_contracts) c)
  THEN RAISE EXCEPTION 'mixed_e66_finance_membership_changed' USING ERRCODE='P0U01'; END IF;
 END IF;
 -- Metering retains the entire physical source. A request's financial
 -- contribution may use only whole original observations inside its sent E73.
 IF v_source.message_code='E66' AND v_source.grid_owner_data_request_id::text=v_context->>'sourceRequestId' THEN
  v_sent_range:=gridex_utilts_binding.e73_sent_request_range_v1(
    p_company_id,v_source.grid_owner_data_request_id,v_source.environment);
 END IF;
 IF v_sent_range IS NOT NULL THEN
  WITH contributions AS (
   SELECT c.value->>'physicalSourceId' AS physical_source_id,c.value->>'transactionId' AS transaction_id,
    i.value::text::integer AS ordinal,
    c.value->'observations'->(i.value::text::integer) AS observation
   FROM jsonb_array_elements(v_finance_contracts) c
   CROSS JOIN LATERAL jsonb_array_elements(c.value->'billingContributionOrdinals') i
  ), scoped AS MATERIALIZED (
   SELECT physical_source_id,transaction_id,ordinal,(observation->>'quantity')::numeric AS quantity,
    (observation->>'periodStart')::timestamptz AS period_start,
    (observation->>'periodEnd')::timestamptz AS period_end
   FROM contributions
   WHERE (observation->>'periodStart')::timestamptz>=lower(v_sent_range)
     AND (observation->>'periodEnd')::timestamptz<=upper(v_sent_range)
  )
  SELECT sum(quantity),count(*),min(period_start),max(period_end),
   jsonb_agg(CASE WHEN v_multi IS NULL THEN jsonb_build_array(transaction_id,ordinal)
      ELSE jsonb_build_array(physical_source_id,transaction_id,ordinal) END ORDER BY physical_source_id,transaction_id,ordinal)
  INTO v_scoped_total,v_scoped_count,v_start,v_end,v_ordinals FROM scoped;
  IF v_scoped_count=0 THEN
   RAISE EXCEPTION 'e66_billing_no_whole_requested_observation' USING ERRCODE='P0U01';
  END IF;
  IF mixed_admission IS NOT NULL OR v_multi IS NOT NULL OR v_scoped_count<>v_contribution_count OR v_start IS DISTINCT FROM (v_context->>'periodStart')::timestamptz
    OR v_end IS DISTINCT FROM (v_context->>'periodEnd')::timestamptz THEN
   v_scope:=jsonb_build_object('requestedFrom',lower(v_sent_range),'requestedUntil',upper(v_sent_range),
    'periodStart',v_start,'periodEnd',v_end,'contributors',v_ordinals);
   IF v_multi IS NOT NULL THEN
    IF v_scoped_total IS DISTINCT FROM (v_multi->>'totalKwh')::numeric THEN
     RAISE EXCEPTION 'mixed_e66_projection_total_changed' USING ERRCODE='P0U01';
    END IF;
    v_scope:=v_scope||jsonb_build_object('basisVersion','mixed-e73-ide-finance-v2','environment','test',
      'sentSourceId',v_multi->'sentSourceId','sentHash',v_multi->'sentHash','coverageSha256',v_multi->'coverageSha256');
   ELSIF mixed_admission IS NOT NULL THEN
    v_scope:=v_scope||jsonb_build_object('basisVersion','mixed-e73-ide-finance-v1',
      'sentSourceId',mixed_admission->'sentSourceId','sentHash',mixed_admission->'sentHash',
      'ideBasisHashes',mixed_admission->'basisHashes');
   END IF;
   v_total:=v_scoped_total;
   v_context:=v_context||jsonb_build_object('month',extract(month FROM v_end)::integer,'year',extract(year FROM v_end)::integer);
  END IF;
 END IF;
 PERFORM gridex_utilts_binding.lock_attribution_v1(p_company_id,v_context,true);
 -- Förbrukning eller produktion enligt meddelandet. En okänd riktning sparas men blir aldrig levande.
 v_direction:=CASE WHEN v_multi IS NOT NULL THEN 'consumption' ELSE gridex_billing_source.source_energy_direction_v1(p_company_id,p_source_message_id,
  (v_context->>'meteringPointId')::uuid,ARRAY(SELECT c.value->>'transactionId' FROM jsonb_array_elements(v_finance_contracts) c WHERE jsonb_array_length(c.value->'billingContributionOrdinals')>0)) END;
 -- A legacy scalar E66 writer takes a share lock on the same request row.
 -- Prevent it from creating a second raw financial projection after a mixed one.
 IF mixed_admission IS NULL AND v_multi IS NULL AND v_source.message_code='E66' AND v_source.environment='test'
  AND EXISTS (SELECT FROM public.billing_underlays b
    JOIN gridex_e66_intake.billing_calendar_receipts receipt ON (receipt.company_id,receipt.underlay_id)=(b.company_id,b.id)
    WHERE (b.company_id,b.source_request_id,receipt.environment)=(p_company_id,(v_context->>'sourceRequestId')::uuid,'test')
      AND b.payload#>>'{e73BillingScope,basisVersion}' IN ('mixed-e73-ide-finance-v1','mixed-e73-ide-finance-v2'))
 THEN RAISE EXCEPTION 'e66_billing_mixed_request_already_prepared' USING ERRCODE='P0U01'; END IF;
 SELECT r.underlay_id INTO v_receipt_id
 FROM gridex_e66_intake.billing_calendar_receipts r
 WHERE r.company_id=p_company_id AND r.source_id=p_source_message_id AND r.environment=v_source.environment
 ORDER BY r.billing_year,r.billing_month LIMIT 1;
 IF FOUND THEN
  IF gridex_e66_intake.bound_underlay_fingerprint_v1(p_company_id,p_source_message_id,v_receipt_id) IS NULL THEN
   RAISE EXCEPTION 'utilts_consumption_existing_billing_conflict' USING ERRCODE='P0U01';
  END IF;
  SELECT b.* INTO STRICT v_result FROM public.billing_underlays b WHERE b.company_id=p_company_id AND b.id=v_receipt_id;
  IF v_result.payload->'consumptionContracts' IS DISTINCT FROM v_contracts
    OR (mixed_admission IS NOT NULL AND jsonb_build_object(
      'sentSourceId',v_result.payload#>'{e73BillingScope,sentSourceId}',
      'sentHash',v_result.payload#>'{e73BillingScope,sentHash}',
      'basisHashes',v_result.payload#>'{e73BillingScope,ideBasisHashes}')
      IS DISTINCT FROM (mixed_admission-ARRAY['contracts','context','requestedFrom','requestedUntil']))
  THEN
   RAISE EXCEPTION 'utilts_consumption_existing_billing_conflict' USING ERRCODE='P0U01';
  END IF;
  RETURN v_result;
 END IF;
 SELECT b.* INTO v_result FROM public.billing_underlays b WHERE b.company_id=p_company_id AND b.source_system='ediel_utilts'
  AND b.payload->>'edielMessageId'=p_source_message_id::text ORDER BY b.created_at,b.id LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  v_found_id:=v_result.id;
  IF v_result.payload ? 'billingCalendar' OR EXISTS (
   SELECT FROM public.billing_underlays b WHERE b.company_id=p_company_id AND b.source_system='ediel_utilts'
    AND b.payload->>'edielMessageId'=p_source_message_id::text AND b.id<>v_found_id
  ) THEN RAISE EXCEPTION 'utilts_consumption_existing_billing_conflict' USING ERRCODE='P0U01'; END IF;
  IF v_result.customer_id::text IS DISTINCT FROM v_context->>'customerId' OR v_result.site_id::text IS DISTINCT FROM v_context->>'siteId'
   OR v_result.customer_site_id::text IS DISTINCT FROM v_context->>'customerSiteId'
   OR v_result.metering_point_id::text IS DISTINCT FROM v_context->>'meteringPointId' OR v_result.grid_owner_id::text IS DISTINCT FROM v_context->>'gridOwnerId'
   OR v_result.source_request_id::text IS DISTINCT FROM v_context->>'sourceRequestId' OR v_result.total_kwh IS DISTINCT FROM v_total
   OR v_result.underlay_month IS DISTINCT FROM (v_context->>'month')::integer
   OR v_result.underlay_year IS DISTINCT FROM (v_context->>'year')::integer
   OR v_result.currency IS DISTINCT FROM v_context->>'currency'
   OR v_result.payload->'consumptionContracts' IS DISTINCT FROM v_contracts
   OR v_result.payload->'e73BillingScope' IS DISTINCT FROM v_scope THEN
   RAISE EXCEPTION 'utilts_consumption_existing_billing_conflict' USING ERRCODE='P0U01'; END IF;
  RETURN v_result;
 END IF;
 IF v_source.message_code='E66' THEN
  v_contract_sha256:=coalesce(v_multi->>'coverageSha256',encode(sha256(convert_to(v_contracts::text,'UTF8')),'hex'));
  -- Only whole, accepted observations that belong to the request are grouped.
  -- The civil month comes from each inclusive start. An observation ending
  -- exactly at the next local midnight still belongs to the previous month.
  FOR v_month IN
   WITH mixed_contracts AS MATERIALIZED (
    SELECT c.ordinality AS contract_position,c.value->>'physicalSourceId' AS physical_source_id,
     c.value->>'transactionId' AS transaction_id,c.value->'billingContributionOrdinals' AS selected,
     c.value->'observations' AS observations
    FROM jsonb_array_elements(CASE WHEN v_multi IS NOT NULL THEN v_finance_contracts ELSE '[]'::jsonb END)
     WITH ORDINALITY AS c(value,ordinality)
   ), selected AS MATERIALIZED (
    SELECT c.contract_position,c.physical_source_id,c.transaction_id,i.value::text::integer AS ordinal,
     CASE WHEN i.value::text::integer<0 THEN jsonb_array_length(c.observations)+i.value::text::integer
       ELSE i.value::text::integer END AS observation_index
    FROM mixed_contracts c
    CROSS JOIN LATERAL jsonb_array_elements(c.selected) i
   ), owned_observations AS MATERIALIZED (
    SELECT c.contract_position,o.ordinality-1 AS observation_index,o.observation
    FROM mixed_contracts c
    CROSS JOIN LATERAL jsonb_array_elements(c.observations) WITH ORDINALITY AS o(observation,ordinality)
   ), contributions AS (
    SELECT c.value->>'physicalSourceId' AS physical_source_id,c.value->>'transactionId' AS transaction_id,
    i.value::text::integer AS ordinal,
     c.value->'observations'->(i.value::text::integer) AS observation
    FROM jsonb_array_elements(v_finance_contracts) c
    CROSS JOIN LATERAL jsonb_array_elements(c.value->'billingContributionOrdinals') i
    WHERE v_multi IS NULL
    UNION ALL
    SELECT i.physical_source_id,i.transaction_id,i.ordinal,o.observation
    FROM selected i
    LEFT JOIN owned_observations o USING(contract_position,observation_index)
   ), intervals AS (
    SELECT physical_source_id,transaction_id,ordinal,(observation->>'quantity')::numeric AS quantity,
     (observation->>'periodStart')::timestamptz AS starts_at,(observation->>'periodEnd')::timestamptz AS ends_at
    FROM contributions
   ), scoped AS (
    SELECT *, date_trunc('month',starts_at AT TIME ZONE 'Europe/Stockholm') AS local_month
    FROM intervals
    WHERE v_sent_range IS NULL OR (starts_at>=lower(v_sent_range) AND ends_at<=upper(v_sent_range))
   )
   SELECT local_month,extract(year FROM local_month)::integer AS year,
    extract(month FROM local_month)::integer AS month,min(starts_at) AS starts_at,max(ends_at) AS ends_at,
    count(*)::integer AS contribution_count,sum(quantity) AS total,
    bool_and((starts_at<ends_at AND ends_at<=((local_month+interval '1 month') AT TIME ZONE 'Europe/Stockholm')
      AND quantity IS NOT NULL) IS TRUE) AS whole_intervals,
    jsonb_agg(CASE WHEN v_multi IS NULL THEN jsonb_build_array(transaction_id,ordinal)
      ELSE jsonb_build_array(physical_source_id,transaction_id,ordinal) END ORDER BY physical_source_id,transaction_id,ordinal) AS contributors,
    jsonb_agg(jsonb_build_array(starts_at,ends_at) ORDER BY physical_source_id,transaction_id,ordinal) AS observation_periods
   FROM scoped GROUP BY local_month ORDER BY local_month
  LOOP
   IF v_month.whole_intervals IS NOT TRUE OR v_month.total IS NULL THEN
    RAISE EXCEPTION 'utilts_consumption_billing_month_boundary_requires_finer_observation' USING ERRCODE='P0U01';
   END IF;
   v_calendar:=jsonb_build_object(
    'version',CASE WHEN v_multi IS NULL THEN 'stockholm-observation-month-v1'
      ELSE 'stockholm-multisource-observation-month-v1' END,'timeZone','Europe/Stockholm',
    'periodStart',v_month.starts_at,'periodEnd',v_month.ends_at,
    'year',v_month.year,'month',v_month.month,'contractSha256',v_contract_sha256,
    'contributors',v_month.contributors,'observationPeriods',v_month.observation_periods);
   -- Finns redan ett levande underlag för dagarna sparas raden som icke levande och
   -- gridex_billing_source.settle_source_underlay_v1 avgör vilket som gäller.
   FOREACH v_status IN ARRAY ARRAY[CASE WHEN v_direction IS NULL THEN 'failed' ELSE v_context->>'status' END,'failed'] LOOP
    BEGIN
   INSERT INTO public.billing_underlays(company_id,customer_id,site_id,customer_site_id,metering_point_id,source_request_id,
    grid_owner_id,underlay_month,underlay_year,status,total_kwh,currency,source_system,payload,readiness_status,
    readiness_issues,created_by,updated_by,received_at,source_meter_value_count,billing_block_reason,energy_direction)
   VALUES(p_company_id,(v_context->>'customerId')::uuid,(v_context->>'siteId')::uuid,(v_context->>'customerSiteId')::uuid,
    (v_context->>'meteringPointId')::uuid,(v_context->>'sourceRequestId')::uuid,(v_context->>'gridOwnerId')::uuid,
    v_month.month,v_month.year,v_status,v_month.total,v_context->>'currency',v_context->>'sourceSystem',
    jsonb_build_object('tenant',jsonb_build_object('company_id',p_company_id,'issues','[]'::jsonb),'billingCalendar',v_calendar)
     || CASE WHEN v_multi IS NULL THEN jsonb_build_object('edielMessageId',p_source_message_id) ELSE '{}'::jsonb END
     || CASE WHEN v_multi IS NULL AND v_primary.id IS NULL THEN jsonb_build_object('consumptionContracts',v_contracts) ELSE '{}'::jsonb END
     || CASE WHEN v_scope IS NOT NULL THEN jsonb_build_object(
       'e73BillingScope',(v_scope-'contributors')||jsonb_build_object(
        'periodStart',v_month.starts_at,'periodEnd',v_month.ends_at,'contributors',v_month.contributors))
       ELSE '{}'::jsonb END,
    CASE WHEN v_multi IS NULL THEN 'not_checked' ELSE 'blocked' END,
    '[]'::jsonb,p_actor_id,p_actor_id,now(),v_month.contribution_count,
    CASE WHEN v_multi IS NOT NULL THEN 'mixed_e66_multisource_pricing_unqualified' END,coalesce(v_direction,'consumption'))
   RETURNING * INTO v_result;
   EXIT;
    EXCEPTION WHEN exclusion_violation THEN
     GET STACKED DIAGNOSTICS v_constraint=CONSTRAINT_NAME;
     IF v_constraint IS DISTINCT FROM 'billing_underlays_live_period_excl' OR v_status='failed' THEN RAISE; END IF;
    END;
   END LOOP;
   INSERT INTO gridex_e66_intake.billing_calendar_receipts(company_id,source_id,environment,billing_year,billing_month,underlay_id,row_fingerprint)
   VALUES(p_company_id,v_calendar_anchor,v_source.environment,v_month.year,v_month.month,v_result.id,
    gridex_e66_intake.billing_calendar_member_hash_v1(v_result));
   IF v_status IS DISTINCT FROM v_context->>'status' THEN
    v_result:=gridex_billing_source.settle_source_underlay_v1(p_company_id,v_result.id,v_context->>'status',v_direction);
   END IF;
   IF v_primary.id IS NULL THEN v_primary:=v_result; END IF;
   v_projected_count:=v_projected_count+v_month.contribution_count;
   v_projected_total:=v_projected_total+v_month.total;
  END LOOP;
  IF v_primary.id IS NULL OR v_projected_count IS DISTINCT FROM coalesce(v_scoped_count,v_contribution_count)::bigint
    OR v_projected_total IS DISTINCT FROM v_total THEN
   RAISE EXCEPTION 'utilts_consumption_billing_calendar_projection_incomplete' USING ERRCODE='P0U01';
  END IF;
  IF v_multi IS NOT NULL THEN
   INSERT INTO gridex_e66_intake.mixed_e73_billing_projections(company_id,environment,request_id,
     coverage_sha256,calendar_anchor_source_id,primary_underlay_id)
   VALUES(p_company_id,'test',(v_context->>'sourceRequestId')::uuid,
     v_multi->>'coverageSha256',v_calendar_anchor,v_primary.id);
  END IF;
  RETURN v_primary;
 END IF;
 FOREACH v_status IN ARRAY ARRAY[CASE WHEN v_direction IS NULL THEN 'failed' ELSE v_context->>'status' END,'failed'] LOOP
  BEGIN
 INSERT INTO public.billing_underlays(company_id,customer_id,site_id,customer_site_id,metering_point_id,source_request_id,grid_owner_id,underlay_month,underlay_year,
  status,total_kwh,currency,source_system,payload,readiness_status,readiness_issues,created_by,updated_by,received_at,
  source_meter_value_count,energy_direction)
 VALUES(p_company_id,(v_context->>'customerId')::uuid,(v_context->>'siteId')::uuid,(v_context->>'customerSiteId')::uuid,(v_context->>'meteringPointId')::uuid,(v_context->>'sourceRequestId')::uuid,
  (v_context->>'gridOwnerId')::uuid,(v_context->>'month')::integer,(v_context->>'year')::integer,v_status,v_total,v_context->>'currency',v_context->>'sourceSystem',
  jsonb_build_object('edielMessageId',p_source_message_id,'consumptionContracts',v_contracts,'tenant',jsonb_build_object('company_id',p_company_id,'issues','[]'::jsonb))
    || CASE WHEN v_scope IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('e73BillingScope',v_scope) END,
  'not_checked','[]'::jsonb,p_actor_id,p_actor_id,now(),
  CASE WHEN v_scope IS NOT NULL THEN v_scoped_count END,coalesce(v_direction,'consumption')) RETURNING * INTO v_result;
  EXIT;
  EXCEPTION WHEN exclusion_violation THEN
   GET STACKED DIAGNOSTICS v_constraint=CONSTRAINT_NAME;
   IF v_constraint IS DISTINCT FROM 'billing_underlays_live_period_excl' OR v_status='failed' THEN RAISE; END IF;
  END;
 END LOOP;
 IF v_status IS DISTINCT FROM v_context->>'status' THEN
  v_result:=gridex_billing_source.settle_source_underlay_v1(p_company_id,v_result.id,v_context->>'status',v_direction);
 END IF;
 RETURN v_result;
END $$;

-- Ersättningen av ett blandat E66-underlag. Endast skrivningen av raden är ändrad.
CREATE OR REPLACE FUNCTION gridex_e66_intake.consume_owned_utilts_billing_v2(p_company_id uuid, p_source_message_id uuid, p_actor_id uuid, p_expected_contracts jsonb, p_previous uuid) RETURNS public.billing_underlays
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'extensions'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE v_transaction text; v_contract jsonb; v_context jsonb; v_contracts jsonb:='[]'; v_total numeric:=0; v_ordinal jsonb;
 v_result public.billing_underlays%rowtype; v_source public.ediel_messages%rowtype;
 v_sent_range tstzrange; v_scoped_total numeric; v_start timestamptz; v_end timestamptz;
 v_contribution_count integer:=0; v_scoped_count integer; v_scope jsonb; v_ordinals jsonb;
 v_receipt_id uuid; v_found_id uuid; v_month record; v_primary public.billing_underlays%rowtype;
 mixed_admission jsonb; v_multi jsonb; v_calendar_anchor uuid:=p_source_message_id; v_finance_contracts jsonb; v_calendar jsonb; v_contract_sha256 text; v_projected_count bigint:=0; v_projected_total numeric:=0; v_status text; v_constraint text; v_direction text;
BEGIN
 SELECT s.* INTO v_source FROM public.ediel_messages s WHERE s.id=p_source_message_id AND s.company_id=p_company_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'utilts_consumption_source_unavailable' USING ERRCODE='P0U01'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('utilts-billing|'||p_company_id::text||'|'||p_source_message_id::text,0));
 IF v_source.message_code='E66' AND EXISTS (
   SELECT FROM gridex_e66_intake.work w
   WHERE (w.source_id,w.company_id,w.environment,w.phase)=(v_source.id,p_company_id,v_source.environment,'mixed_qualified')
 ) THEN
  IF v_source.environment IS DISTINCT FROM 'test' OR v_source.grid_owner_data_request_id IS NOT NULL THEN RETURN NULL; END IF;
  IF p_previous IS NULL THEN RETURN NULL; END IF;
  mixed_admission:=gridex_e66_intake.mixed_billing_admission_v2(p_company_id,p_source_message_id,p_actor_id,p_previous);
  IF mixed_admission IS NULL THEN RETURN NULL; END IF;
 ELSE
  RETURN NULL;
 END IF;
 FOR v_transaction IN SELECT a.source_transaction_id FROM public.ediel_ack_transaction_results a
  WHERE a.source_message_id=p_source_message_id AND a.company_id=p_company_id AND a.environment=v_source.environment
  AND a.disposition='accepted' AND a.persistence_status='persisted' ORDER BY a.source_transaction_id LOOP
  v_contract:=gridex_utilts_binding.stored_contract_v1(p_company_id,p_source_message_id,v_transaction);
  IF mixed_admission IS NOT NULL OR v_multi IS NOT NULL THEN
   v_contracts:=v_contracts||jsonb_build_array(v_contract);
   CONTINUE;
  END IF;
  IF v_contract#>>'{billing,capability}' IS DISTINCT FROM 'write' THEN RAISE EXCEPTION 'utilts_consumption_billing_context_mismatch' USING ERRCODE='P0U01'; END IF;
  IF v_context IS NULL THEN v_context:=v_contract->'billing';
  ELSIF v_context IS DISTINCT FROM v_contract->'billing' THEN RAISE EXCEPTION 'utilts_consumption_billing_context_mismatch' USING ERRCODE='P0U01'; END IF;
  v_contribution_count:=v_contribution_count+jsonb_array_length(v_contract->'billingContributionOrdinals');
  FOR v_ordinal IN SELECT value FROM jsonb_array_elements(v_contract->'billingContributionOrdinals') LOOP
   v_total:=v_total+(v_contract->'observations'->((v_ordinal#>>'{}')::integer)->>'quantity')::numeric;
  END LOOP;
  v_contracts:=v_contracts||jsonb_build_array(v_contract);
 END LOOP;
 IF v_context IS NULL AND mixed_admission IS NULL AND v_multi IS NULL THEN RAISE EXCEPTION 'utilts_consumption_billing_missing' USING ERRCODE='P0U01'; END IF;
 IF jsonb_typeof(p_expected_contracts) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'utilts_consumption_returned_contract_changed' USING ERRCODE='P0U01'; END IF;
 IF (SELECT jsonb_agg(e.value ORDER BY e.value->>'transactionId') FROM jsonb_array_elements(p_expected_contracts) e) IS DISTINCT FROM v_contracts THEN
  RAISE EXCEPTION 'utilts_consumption_returned_contract_changed' USING ERRCODE='P0U01'; END IF;
 -- Mixed E66 uses only the accepted physical IDE evidence selected by the
 -- private admission function. Keep the original immutable contracts for audit.
 IF v_multi ? 'replayUnderlayId' THEN
  SELECT b.* INTO STRICT v_result FROM public.billing_underlays b
  WHERE (b.company_id,b.id)=(p_company_id,(v_multi->>'replayUnderlayId')::uuid) FOR SHARE;
  RETURN v_result;
 END IF;
 v_finance_contracts:=v_contracts;
 IF v_multi IS NOT NULL THEN
  v_context:=v_multi->'context';
  v_finance_contracts:=v_multi->'contracts';
  v_sent_range:=tstzrange((v_multi->>'requestedFrom')::timestamptz,(v_multi->>'requestedUntil')::timestamptz,'[)');
  v_calendar_anchor:=(v_multi->>'calendarAnchorSourceId')::uuid;
 ELSIF mixed_admission IS NOT NULL THEN
  v_context:=mixed_admission->'context';
  v_finance_contracts:=mixed_admission->'contracts';
  v_sent_range:=tstzrange((mixed_admission->>'requestedFrom')::timestamptz,
    (mixed_admission->>'requestedUntil')::timestamptz,'[)');
  IF (SELECT jsonb_agg(c->>'transactionId' ORDER BY c->>'transactionId') FROM jsonb_array_elements(v_finance_contracts) c)
     IS DISTINCT FROM
     (SELECT jsonb_agg(c->>'transactionId' ORDER BY c->>'transactionId') FROM jsonb_array_elements(v_contracts) c)
  THEN RAISE EXCEPTION 'mixed_e66_finance_membership_changed' USING ERRCODE='P0U01'; END IF;
 END IF;
 -- Metering retains the entire physical source. A request's financial
 -- contribution may use only whole original observations inside its sent E73.
 IF v_source.message_code='E66' AND v_source.grid_owner_data_request_id::text=v_context->>'sourceRequestId' THEN
  v_sent_range:=gridex_utilts_binding.e73_sent_request_range_v1(
    p_company_id,v_source.grid_owner_data_request_id,v_source.environment);
 END IF;
 IF v_sent_range IS NOT NULL THEN
  WITH contributions AS (
   SELECT c.value->>'physicalSourceId' AS physical_source_id,c.value->>'transactionId' AS transaction_id,
    i.value::text::integer AS ordinal,
    c.value->'observations'->(i.value::text::integer) AS observation
   FROM jsonb_array_elements(v_finance_contracts) c
   CROSS JOIN LATERAL jsonb_array_elements(c.value->'billingContributionOrdinals') i
  ), scoped AS MATERIALIZED (
   SELECT physical_source_id,transaction_id,ordinal,(observation->>'quantity')::numeric AS quantity,
    (observation->>'periodStart')::timestamptz AS period_start,
    (observation->>'periodEnd')::timestamptz AS period_end
   FROM contributions
   WHERE (observation->>'periodStart')::timestamptz>=lower(v_sent_range)
     AND (observation->>'periodEnd')::timestamptz<=upper(v_sent_range)
  )
  SELECT sum(quantity),count(*),min(period_start),max(period_end),
   jsonb_agg(CASE WHEN v_multi IS NULL THEN jsonb_build_array(transaction_id,ordinal)
      ELSE jsonb_build_array(physical_source_id,transaction_id,ordinal) END ORDER BY physical_source_id,transaction_id,ordinal)
  INTO v_scoped_total,v_scoped_count,v_start,v_end,v_ordinals FROM scoped;
  IF v_scoped_count=0 THEN
   RAISE EXCEPTION 'e66_billing_no_whole_requested_observation' USING ERRCODE='P0U01';
  END IF;
  IF mixed_admission IS NOT NULL OR v_multi IS NOT NULL OR v_scoped_count<>v_contribution_count OR v_start IS DISTINCT FROM (v_context->>'periodStart')::timestamptz
    OR v_end IS DISTINCT FROM (v_context->>'periodEnd')::timestamptz THEN
   v_scope:=jsonb_build_object('requestedFrom',lower(v_sent_range),'requestedUntil',upper(v_sent_range),
    'periodStart',v_start,'periodEnd',v_end,'contributors',v_ordinals);
   IF v_multi IS NOT NULL THEN
    IF v_scoped_total IS DISTINCT FROM (v_multi->>'totalKwh')::numeric THEN
     RAISE EXCEPTION 'mixed_e66_projection_total_changed' USING ERRCODE='P0U01';
    END IF;
    v_scope:=v_scope||jsonb_build_object('basisVersion','mixed-e73-ide-finance-v2','environment','test',
      'sentSourceId',v_multi->'sentSourceId','sentHash',v_multi->'sentHash','coverageSha256',v_multi->'coverageSha256');
   ELSIF mixed_admission IS NOT NULL THEN
    v_scope:=v_scope||jsonb_build_object('basisVersion','mixed-e73-ide-finance-v1',
      'sentSourceId',mixed_admission->'sentSourceId','sentHash',mixed_admission->'sentHash',
      'ideBasisHashes',mixed_admission->'basisHashes');
   END IF;
   v_total:=v_scoped_total;
   v_context:=v_context||jsonb_build_object('month',extract(month FROM v_end)::integer,'year',extract(year FROM v_end)::integer);
  END IF;
 END IF;
 PERFORM gridex_utilts_binding.lock_attribution_v1(p_company_id,v_context,true);
 -- Förbrukning eller produktion enligt meddelandet. En okänd riktning sparas men blir aldrig levande.
 v_direction:=CASE WHEN v_multi IS NOT NULL THEN 'consumption' ELSE gridex_billing_source.source_energy_direction_v1(p_company_id,p_source_message_id,
  (v_context->>'meteringPointId')::uuid,ARRAY(SELECT c.value->>'transactionId' FROM jsonb_array_elements(v_finance_contracts) c WHERE jsonb_array_length(c.value->'billingContributionOrdinals')>0)) END;
 -- A legacy scalar E66 writer takes a share lock on the same request row.
 -- Prevent it from creating a second raw financial projection after a mixed one.
 IF mixed_admission IS NULL AND v_multi IS NULL AND v_source.message_code='E66' AND v_source.environment='test'
  AND EXISTS (SELECT FROM public.billing_underlays b
    JOIN gridex_e66_intake.billing_calendar_receipts receipt ON (receipt.company_id,receipt.underlay_id)=(b.company_id,b.id)
    WHERE (b.company_id,b.source_request_id,receipt.environment)=(p_company_id,(v_context->>'sourceRequestId')::uuid,'test')
      AND b.payload#>>'{e73BillingScope,basisVersion}' IN ('mixed-e73-ide-finance-v1','mixed-e73-ide-finance-v2'))
 THEN RAISE EXCEPTION 'e66_billing_mixed_request_already_prepared' USING ERRCODE='P0U01'; END IF;
 SELECT r.underlay_id INTO v_receipt_id
 FROM gridex_e66_intake.billing_calendar_receipts r
 WHERE r.company_id=p_company_id AND r.source_id=p_source_message_id AND r.environment=v_source.environment
 ORDER BY r.billing_year,r.billing_month LIMIT 1;
 IF FOUND THEN
  IF gridex_e66_intake.bound_underlay_fingerprint_v1(p_company_id,p_source_message_id,v_receipt_id) IS NULL THEN
   RAISE EXCEPTION 'utilts_consumption_existing_billing_conflict' USING ERRCODE='P0U01';
  END IF;
  SELECT b.* INTO STRICT v_result FROM public.billing_underlays b WHERE b.company_id=p_company_id AND b.id=v_receipt_id;
  IF v_result.payload->'consumptionContracts' IS DISTINCT FROM v_contracts
    OR (mixed_admission IS NOT NULL AND jsonb_build_object(
      'sentSourceId',v_result.payload#>'{e73BillingScope,sentSourceId}',
      'sentHash',v_result.payload#>'{e73BillingScope,sentHash}',
      'basisHashes',v_result.payload#>'{e73BillingScope,ideBasisHashes}')
      IS DISTINCT FROM (mixed_admission-ARRAY['contracts','context','requestedFrom','requestedUntil']))
  THEN
   RAISE EXCEPTION 'utilts_consumption_existing_billing_conflict' USING ERRCODE='P0U01';
  END IF;
  RETURN v_result;
 END IF;
 SELECT b.* INTO v_result FROM public.billing_underlays b WHERE b.company_id=p_company_id AND b.source_system='ediel_utilts'
  AND b.payload->>'edielMessageId'=p_source_message_id::text ORDER BY b.created_at,b.id LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  v_found_id:=v_result.id;
  IF v_result.payload ? 'billingCalendar' OR EXISTS (
   SELECT FROM public.billing_underlays b WHERE b.company_id=p_company_id AND b.source_system='ediel_utilts'
    AND b.payload->>'edielMessageId'=p_source_message_id::text AND b.id<>v_found_id
  ) THEN RAISE EXCEPTION 'utilts_consumption_existing_billing_conflict' USING ERRCODE='P0U01'; END IF;
  IF v_result.customer_id::text IS DISTINCT FROM v_context->>'customerId' OR v_result.site_id::text IS DISTINCT FROM v_context->>'siteId'
   OR v_result.customer_site_id::text IS DISTINCT FROM v_context->>'customerSiteId'
   OR v_result.metering_point_id::text IS DISTINCT FROM v_context->>'meteringPointId' OR v_result.grid_owner_id::text IS DISTINCT FROM v_context->>'gridOwnerId'
   OR v_result.source_request_id::text IS DISTINCT FROM v_context->>'sourceRequestId' OR v_result.total_kwh IS DISTINCT FROM v_total
   OR v_result.underlay_month IS DISTINCT FROM (v_context->>'month')::integer
   OR v_result.underlay_year IS DISTINCT FROM (v_context->>'year')::integer
   OR v_result.currency IS DISTINCT FROM v_context->>'currency'
   OR v_result.payload->'consumptionContracts' IS DISTINCT FROM v_contracts
   OR v_result.payload->'e73BillingScope' IS DISTINCT FROM v_scope THEN
   RAISE EXCEPTION 'utilts_consumption_existing_billing_conflict' USING ERRCODE='P0U01'; END IF;
  RETURN v_result;
 END IF;
 IF v_source.message_code='E66' THEN
  v_contract_sha256:=coalesce(v_multi->>'coverageSha256',encode(sha256(convert_to(v_contracts::text,'UTF8')),'hex'));
  -- Only whole, accepted observations that belong to the request are grouped.
  -- The civil month comes from each inclusive start. An observation ending
  -- exactly at the next local midnight still belongs to the previous month.
  FOR v_month IN
   WITH contributions AS (
    SELECT c.value->>'physicalSourceId' AS physical_source_id,c.value->>'transactionId' AS transaction_id,
    i.value::text::integer AS ordinal,
     c.value->'observations'->(i.value::text::integer) AS observation
    FROM jsonb_array_elements(v_finance_contracts) c
    CROSS JOIN LATERAL jsonb_array_elements(c.value->'billingContributionOrdinals') i
   ), intervals AS (
    SELECT physical_source_id,transaction_id,ordinal,(observation->>'quantity')::numeric AS quantity,
     (observation->>'periodStart')::timestamptz AS starts_at,(observation->>'periodEnd')::timestamptz AS ends_at
    FROM contributions
   ), scoped AS (
    SELECT *, date_trunc('month',starts_at AT TIME ZONE 'Europe/Stockholm') AS local_month
    FROM intervals
    WHERE v_sent_range IS NULL OR (starts_at>=lower(v_sent_range) AND ends_at<=upper(v_sent_range))
   )
   SELECT local_month,extract(year FROM local_month)::integer AS year,
    extract(month FROM local_month)::integer AS month,min(starts_at) AS starts_at,max(ends_at) AS ends_at,
    count(*)::integer AS contribution_count,sum(quantity) AS total,
    bool_and((starts_at<ends_at AND ends_at<=((local_month+interval '1 month') AT TIME ZONE 'Europe/Stockholm')
      AND quantity IS NOT NULL) IS TRUE) AS whole_intervals,
    jsonb_agg(CASE WHEN v_multi IS NULL THEN jsonb_build_array(transaction_id,ordinal)
      ELSE jsonb_build_array(physical_source_id,transaction_id,ordinal) END ORDER BY physical_source_id,transaction_id,ordinal) AS contributors,
    jsonb_agg(jsonb_build_array(starts_at,ends_at) ORDER BY physical_source_id,transaction_id,ordinal) AS observation_periods
   FROM scoped GROUP BY local_month ORDER BY local_month
  LOOP
   IF v_month.whole_intervals IS NOT TRUE OR v_month.total IS NULL THEN
    RAISE EXCEPTION 'utilts_consumption_billing_month_boundary_requires_finer_observation' USING ERRCODE='P0U01';
   END IF;
   v_calendar:=jsonb_build_object(
    'version',CASE WHEN v_multi IS NULL THEN 'stockholm-observation-month-v1'
      ELSE 'stockholm-multisource-observation-month-v1' END,'timeZone','Europe/Stockholm',
    'periodStart',v_month.starts_at,'periodEnd',v_month.ends_at,
    'year',v_month.year,'month',v_month.month,'contractSha256',v_contract_sha256,
    'contributors',v_month.contributors,'observationPeriods',v_month.observation_periods);
   -- Finns redan ett levande underlag för dagarna sparas raden som icke levande och
   -- gridex_billing_source.settle_source_underlay_v1 avgör vilket som gäller.
   FOREACH v_status IN ARRAY ARRAY[CASE WHEN v_direction IS NULL THEN 'failed' ELSE v_context->>'status' END,'failed'] LOOP
    BEGIN
   INSERT INTO public.billing_underlays(company_id,customer_id,site_id,customer_site_id,metering_point_id,source_request_id,
    grid_owner_id,underlay_month,underlay_year,status,total_kwh,currency,source_system,payload,readiness_status,
    readiness_issues,created_by,updated_by,received_at,source_meter_value_count,billing_block_reason,energy_direction)
   VALUES(p_company_id,(v_context->>'customerId')::uuid,(v_context->>'siteId')::uuid,(v_context->>'customerSiteId')::uuid,
    (v_context->>'meteringPointId')::uuid,(v_context->>'sourceRequestId')::uuid,(v_context->>'gridOwnerId')::uuid,
    v_month.month,v_month.year,v_status,v_month.total,v_context->>'currency',v_context->>'sourceSystem',
    jsonb_build_object('tenant',jsonb_build_object('company_id',p_company_id,'issues','[]'::jsonb),'billingCalendar',v_calendar)
     || CASE WHEN v_multi IS NULL THEN jsonb_build_object('edielMessageId',p_source_message_id) ELSE '{}'::jsonb END
     || CASE WHEN v_multi IS NULL AND v_primary.id IS NULL THEN jsonb_build_object('consumptionContracts',v_contracts) ELSE '{}'::jsonb END
     || CASE WHEN v_scope IS NOT NULL THEN jsonb_build_object(
       'e73BillingScope',(v_scope-'contributors')||jsonb_build_object(
        'periodStart',v_month.starts_at,'periodEnd',v_month.ends_at,'contributors',v_month.contributors))
       ELSE '{}'::jsonb END,
    CASE WHEN v_multi IS NULL THEN 'not_checked' ELSE 'blocked' END,
    '[]'::jsonb,p_actor_id,p_actor_id,now(),v_month.contribution_count,
    CASE WHEN v_multi IS NOT NULL THEN 'mixed_e66_multisource_pricing_unqualified' END,coalesce(v_direction,'consumption'))
   RETURNING * INTO v_result;
   EXIT;
    EXCEPTION WHEN exclusion_violation THEN
     GET STACKED DIAGNOSTICS v_constraint=CONSTRAINT_NAME;
     IF v_constraint IS DISTINCT FROM 'billing_underlays_live_period_excl' OR v_status='failed' THEN RAISE; END IF;
    END;
   END LOOP;
   INSERT INTO gridex_e66_intake.billing_calendar_receipts(company_id,source_id,environment,billing_year,billing_month,underlay_id,row_fingerprint)
   VALUES(p_company_id,v_calendar_anchor,v_source.environment,v_month.year,v_month.month,v_result.id,
    gridex_e66_intake.billing_calendar_member_hash_v1(v_result));
   IF v_status IS DISTINCT FROM v_context->>'status' THEN
    v_result:=gridex_billing_source.settle_source_underlay_v1(p_company_id,v_result.id,v_context->>'status',v_direction,p_previous);
   END IF;
   IF v_primary.id IS NULL THEN v_primary:=v_result; END IF;
   v_projected_count:=v_projected_count+v_month.contribution_count;
   v_projected_total:=v_projected_total+v_month.total;
  END LOOP;
  IF v_primary.id IS NULL OR v_projected_count IS DISTINCT FROM coalesce(v_scoped_count,v_contribution_count)::bigint
    OR v_projected_total IS DISTINCT FROM v_total THEN
   RAISE EXCEPTION 'utilts_consumption_billing_calendar_projection_incomplete' USING ERRCODE='P0U01';
  END IF;
  IF v_multi IS NOT NULL THEN
   INSERT INTO gridex_e66_intake.mixed_e73_billing_projections(company_id,environment,request_id,
     coverage_sha256,calendar_anchor_source_id,primary_underlay_id)
   VALUES(p_company_id,'test',(v_context->>'sourceRequestId')::uuid,
     v_multi->>'coverageSha256',v_calendar_anchor,v_primary.id);
  END IF;
  RETURN v_primary;
 END IF;
 FOREACH v_status IN ARRAY ARRAY[CASE WHEN v_direction IS NULL THEN 'failed' ELSE v_context->>'status' END,'failed'] LOOP
  BEGIN
 INSERT INTO public.billing_underlays(company_id,customer_id,site_id,customer_site_id,metering_point_id,source_request_id,grid_owner_id,underlay_month,underlay_year,
  status,total_kwh,currency,source_system,payload,readiness_status,readiness_issues,created_by,updated_by,received_at,
  source_meter_value_count,energy_direction)
 VALUES(p_company_id,(v_context->>'customerId')::uuid,(v_context->>'siteId')::uuid,(v_context->>'customerSiteId')::uuid,(v_context->>'meteringPointId')::uuid,(v_context->>'sourceRequestId')::uuid,
  (v_context->>'gridOwnerId')::uuid,(v_context->>'month')::integer,(v_context->>'year')::integer,v_status,v_total,v_context->>'currency',v_context->>'sourceSystem',
  jsonb_build_object('edielMessageId',p_source_message_id,'consumptionContracts',v_contracts,'tenant',jsonb_build_object('company_id',p_company_id,'issues','[]'::jsonb))
    || CASE WHEN v_scope IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('e73BillingScope',v_scope) END,
  'not_checked','[]'::jsonb,p_actor_id,p_actor_id,now(),
  CASE WHEN v_scope IS NOT NULL THEN v_scoped_count END,coalesce(v_direction,'consumption')) RETURNING * INTO v_result;
  EXIT;
  EXCEPTION WHEN exclusion_violation THEN
   GET STACKED DIAGNOSTICS v_constraint=CONSTRAINT_NAME;
   IF v_constraint IS DISTINCT FROM 'billing_underlays_live_period_excl' OR v_status='failed' THEN RAISE; END IF;
  END;
 END LOOP;
 IF v_status IS DISTINCT FROM v_context->>'status' THEN
  v_result:=gridex_billing_source.settle_source_underlay_v1(p_company_id,v_result.id,v_context->>'status',v_direction,p_previous);
 END IF;
 RETURN v_result;
END $$;

-- Månadsunderlaget ur de normaliserade mätvärdena ersätter det som det täcker: mottagna
-- E66-underlag (de kan aldrig faktureras själva) och egna tidigare underlag med en annan
-- delning av månaden. En importerad rad ersätts bara när en nyare mätuppgift redan har visat att
-- den är inaktuell. Andra importerade rader och fakturerade rader rörs inte; då nekar spärren
-- och månadskörningen håller mätpunkten för granskning.
CREATE FUNCTION gridex_billing_source.replace_before_batch_v1(p_company uuid,p_commands jsonb,p_actor uuid) RETURNS uuid[]
LANGUAGE plpgsql SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $$
DECLARE g record; c jsonb; l public.billing_underlays%rowtype; v_direction text; v_ids uuid[]:='{}'; v_known tstzmultirange; v_locked boolean:=false; v_bound boolean; v_time tstzmultirange;
BEGIN
 -- En uppgift med okänd riktning prövas på nytt mot mätpunktens nuvarande riktning. Är den
 -- fortfarande okänd hålls mätpunkten; mängden får inte faktureras som förbrukning på en gissning.
 FOR l IN SELECT b.* FROM public.billing_underlays b
  JOIN (SELECT (x.value#>>'{underlay,metering_point_id}')::uuid AS point,range_agg(tstzrange((x.value#>>'{underlay,billing_period_start}')::timestamptz,(x.value#>>'{underlay,billing_period_end}')::timestamptz,'[)')) AS periods
   FROM jsonb_array_elements(p_commands) x(value)
   WHERE (x.value#>>'{underlay,billing_period_start}')::timestamptz<(x.value#>>'{underlay,billing_period_end}')::timestamptz GROUP BY 1) q ON q.point=b.metering_point_id
  WHERE b.company_id=p_company AND b.status='failed' AND b.billing_block_reason='billing_underlay_awaiting_month'
   AND b.metadata#>>'{billing_replacement,reason}'='direction_unknown' AND gridex_billing_source.underlay_time_v1(b) && q.periods
  ORDER BY b.id FOR UPDATE OF b
 LOOP
  v_direction:=gridex_billing_source.source_energy_direction_v1(p_company,(l.payload->>'edielMessageId')::uuid,l.metering_point_id,
   ARRAY(SELECT DISTINCT i.value->>0 FROM jsonb_array_elements(coalesce(l.payload#>'{billingCalendar,contributors}',l.payload#>'{e73BillingScope,contributors}')) i));
  IF v_direction IS NULL THEN
   RAISE EXCEPTION 'billing_underlay_direction_unknown' USING ERRCODE='55000',DETAIL=jsonb_build_object('companyId',p_company,
    'meteringPointId',l.metering_point_id,'energyDirection',NULL,'underlayId',l.id,'reason','direction_unknown')::text; END IF;
  UPDATE public.billing_underlays b SET energy_direction=v_direction,
   metadata=jsonb_set(b.metadata,'{billing_replacement,reason}','"other_part"'),updated_at=now() WHERE b.id=l.id;
 END LOOP;
 FOR g IN
  SELECT q.point,q.direction,range_agg(q.period) AS every,coalesce(range_agg(q.period) FILTER(WHERE q.ready),'{}'::tstzmultirange) AS ready,
   jsonb_agg(q.segment) AS segments
  FROM (
   SELECT nullif(u->>'metering_point_id','')::uuid AS point,
    coalesce(nullif(u->>'energy_direction',''),nullif(u#>>'{payload,energy_direction}',''),'consumption') AS direction,
    tstzrange((u->>'billing_period_start')::timestamptz,(u->>'billing_period_end')::timestamptz,'[)') AS period,
    u->>'status'='validated' OR u->>'readiness_status'='ready' AS ready,
    jsonb_build_array(u->>'customer_id',(u->>'underlay_year')::integer,(u->>'underlay_month')::integer,
     ((u->>'billing_period_start')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date,((u->>'billing_period_end')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date) AS segment
   FROM jsonb_array_elements(p_commands) x(value) CROSS JOIN LATERAL (SELECT x.value->'underlay' AS u) body
   WHERE (u->>'billing_period_start')::timestamptz<(u->>'billing_period_end')::timestamptz
  ) q WHERE q.point IS NOT NULL GROUP BY q.point,q.direction ORDER BY q.point,q.direction
 LOOP
  IF NOT EXISTS(SELECT FROM public.billing_underlays b WHERE b.company_id=p_company AND b.metering_point_id=g.point AND b.energy_direction=g.direction
   AND ((gridex_billing_source.is_live_underlay_v1(b) AND (b.source_system='ediel_utilts' OR b.billing_block_reason='billing_underlay_correction_review_required' OR (b.source_system='normalized_metering_values'
      AND NOT g.segments @> jsonb_build_array(jsonb_build_array(b.customer_id,b.underlay_year,b.underlay_month,b.billing_period_start,b.billing_period_end)))))
    OR (b.status='failed' AND b.billing_block_reason='billing_underlay_awaiting_month'))) THEN CONTINUE; END IF;
  IF NOT v_locked THEN
   -- Samma ordning som gridex_store_billing_underlay: leveransgraf och mätvärden före underlag.
   FOR c IN SELECT x.value FROM jsonb_array_elements(p_commands) x(value)
    WHERE x.value#>>'{underlay,status}'='validated' OR x.value#>>'{underlay,readiness_status}'='ready' LOOP
    IF NOT v_locked THEN PERFORM gridex_bilateral_prodat.lock_supply_v1(); PERFORM gridex_regulated_supply.lock_graph_v1(); v_locked:=true; END IF;
    PERFORM gridex_billing_source.lock_values_v1(p_company,ARRAY(SELECT (i.value->>'source_normalized_metering_value_id')::uuid
     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c->'items')='array' THEN c->'items' ELSE '[]'::jsonb END) i),(c#>>'{underlay,supply_period_id}')::uuid);
   END LOOP;
   v_locked:=true;
  END IF;
  -- Ett oförändrat månadsunderlag från en tidigare körning räknas också, till exempel när
  -- den mottagna månadens första timme hör till föregående leveransmånad i normaltid.
  SELECT coalesce(range_agg(r.period),'{}'::tstzmultirange)+g.ready INTO v_known
  FROM public.billing_underlays b CROSS JOIN LATERAL unnest(gridex_billing_source.underlay_time_v1(b)) r(period)
  WHERE b.company_id=p_company AND b.metering_point_id=g.point AND b.energy_direction=g.direction AND b.source_system='normalized_metering_values'
   AND gridex_billing_source.is_live_underlay_v1(b) AND EXISTS(SELECT FROM gridex_billing_source.underlay_bindings s WHERE s.underlay_id=b.id)
   AND NOT EXISTS(SELECT FROM gridex_billing_source.correction_journal j WHERE j.underlay_id=b.id);
  FOR l IN SELECT b.* FROM public.billing_underlays b WHERE b.company_id=p_company AND b.metering_point_id=g.point AND b.energy_direction=g.direction
   AND ((gridex_billing_source.is_live_underlay_v1(b) AND (b.source_system='ediel_utilts' OR b.billing_block_reason='billing_underlay_correction_review_required' OR (b.source_system='normalized_metering_values'
      AND NOT g.segments @> jsonb_build_array(jsonb_build_array(b.customer_id,b.underlay_year,b.underlay_month,b.billing_period_start,b.billing_period_end)))))
    OR (b.status='failed' AND b.billing_block_reason='billing_underlay_awaiting_month'))
   ORDER BY b.id FOR UPDATE
  LOOP
   v_time:=gridex_billing_source.underlay_time_v1(l);
   IF isempty(v_time) THEN CONTINUE; END IF;
   IF l.source_system='ediel_utilts' THEN
    IF NOT v_time <@ v_known THEN CONTINUE; END IF;
   ELSIF l.source_system<>'normalized_metering_values' THEN
    IF NOT v_time <@ g.ready THEN CONTINUE; END IF;
   ELSE
    v_bound:=EXISTS(SELECT FROM gridex_billing_source.underlay_bindings s WHERE s.underlay_id=l.id);
    IF NOT v_time && g.every OR NOT v_time <@ (CASE WHEN v_bound THEN g.ready ELSE g.every END) THEN CONTINUE; END IF;
   END IF;
   IF gridex_billing_source.underlay_finance_hold_v1(p_company,l.id) IS NOT NULL THEN CONTINUE; END IF;
   PERFORM gridex_billing_source.replace_underlay_v1(p_company,l.id,NULL,'month_calculated_from_metering_values',p_actor);
   v_ids:=v_ids||l.id;
  END LOOP;
 END LOOP;
 RETURN v_ids;
END $$;

-- Anger vilket underlag som ersatte raderna och avslutar uppgifter som därmed är lösta. Ett underlag med
-- kvarvarande faktura, export eller låsning ersätts inte här, så dess uppgift avslutas alltid av en person.
CREATE FUNCTION gridex_billing_source.name_replacements_v1(p_company uuid,p_replaced uuid[],p_stored uuid[],p_actor uuid) RETURNS void
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE l public.billing_underlays%rowtype; v_by uuid;
BEGIN
 FOR l IN SELECT b.* FROM public.billing_underlays b WHERE b.company_id=p_company AND b.id=ANY(p_replaced) ORDER BY b.id LOOP
  SELECT s.id INTO v_by FROM public.billing_underlays s
  WHERE s.company_id=p_company AND s.metering_point_id=l.metering_point_id AND s.energy_direction=l.energy_direction
   AND s.source_system='normalized_metering_values' AND gridex_billing_source.is_live_underlay_v1(s)
   AND gridex_billing_source.underlay_time_v1(s) && gridex_billing_source.underlay_time_v1(l)
  ORDER BY s.id=ANY(p_stored) DESC,s.billing_period_start,s.id LIMIT 1;
  IF v_by IS NULL THEN RAISE EXCEPTION 'billing_underlay_replacement_missing' USING ERRCODE='23514'; END IF;
  UPDATE public.billing_underlays b SET metadata=jsonb_set(b.metadata,'{billing_replacement,byUnderlayId}',to_jsonb(v_by)) WHERE b.id=l.id;
  UPDATE public.customer_operation_tasks t SET status='done',resolved_at=now(),updated_at=now(),updated_by=coalesce(p_actor,t.updated_by),
   metadata=t.metadata||jsonb_build_object('resolvedByUnderlayId',v_by)
  WHERE t.company_id=p_company AND t.task_type='billing_underlay_correction_review' AND t.status IN ('open','in_progress','blocked','action_required')
   AND (t.metadata->>'billingUnderlayId'=l.id::text
    OR (t.metadata->>'reason' IN ('partial','recalculate','direction_unknown') AND t.metadata->>'correctedUnderlayId'=l.id::text));
 END LOOP;
END $$;

-- Ett ersatt underlag kan inte prissättas till faktura, exporteras eller bli levande igen, inte
-- heller av en export som började innan rättelsen sparades: radlåset väntar in den.
CREATE FUNCTION gridex_billing_source.refuse_replaced_underlay_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_status text:=to_jsonb(NEW)->>'status'; v_reason text; v_company uuid;
BEGIN
 IF NEW.billing_underlay_id IS NULL OR v_status='cancelled' OR (TG_TABLE_NAME='billing_export_run_items' AND v_status='blocked')
  OR (TG_TABLE_NAME='pricing_runs' AND v_status IS DISTINCT FROM 'locked') THEN RETURN NEW; END IF;
 -- En redan skapad faktura eller export får fortsätta få ny status, till exempel krediterad.
 IF TG_OP='UPDATE' AND TG_TABLE_NAME IN ('customer_invoices','invoice_export_items','partner_exports','billing_export_run_items','sources') THEN
  -- Men en makulerad rad kan inte bli levande igen, och en misslyckad export kan inte köas om.
  IF to_jsonb(NEW)->'billing_underlay_id'=to_jsonb(OLD)->'billing_underlay_id' AND to_jsonb(OLD)->>'status' IS DISTINCT FROM 'cancelled'
   AND NOT (TG_TABLE_NAME='partner_exports' AND v_status='queued' AND to_jsonb(OLD)->>'status' IS DISTINCT FROM 'queued') THEN RETURN NEW; END IF;
 END IF;
 -- INSERT ... ON CONFLICT DO UPDATE prövas först som INSERT. Finns fakturan redan på samma underlag
 -- blir raden en statusändring, och den prövas som UPDATE ovan. De unika nycklarna hindrar en ny rad.
 IF TG_OP='INSERT' AND TG_TABLE_NAME='customer_invoices' AND EXISTS(SELECT FROM public.customer_invoices i
  WHERE i.company_id=NEW.company_id AND i.billing_underlay_id=NEW.billing_underlay_id
   AND (i.invoice_export_item_id::text=to_jsonb(NEW)->>'invoice_export_item_id' OR i.partner_invoice_reference=to_jsonb(NEW)->>'partner_invoice_reference')) THEN RETURN NEW; END IF;
 SELECT b.company_id INTO v_company FROM public.billing_underlays b WHERE b.id=NEW.billing_underlay_id FOR KEY SHARE;
 v_reason:=gridex_billing_source.underlay_correction_block_v1(v_company,NEW.billing_underlay_id);
 -- Fakturor och filer har redan en egen spärr mot rättelsejournalen; partnerexporten har det här.
 IF v_reason IS NOT NULL AND (v_reason<>'billing_source_correction_required' OR TG_TABLE_NAME='partner_exports') THEN
  RAISE EXCEPTION '%',v_reason USING ERRCODE='23514',DETAIL='Underlaget är ersatt, väntar på månadens underlag eller har en rättelse som inte är avgjord.'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION gridex_billing_source.keep_underlay_replaced_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF OLD.billing_block_reason='billing_underlay_replaced' AND (NEW.status IS DISTINCT FROM 'failed' OR NEW.billing_block_reason IS DISTINCT FROM OLD.billing_block_reason) THEN
  RAISE EXCEPTION 'billing_underlay_replaced' USING ERRCODE='23514',DETAIL='Ett ersatt underlag kan inte bli levande igen.'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER billing_underlay_replaced_guard BEFORE UPDATE OF status,billing_block_reason ON public.billing_underlays FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.keep_underlay_replaced_v1();
CREATE TRIGGER billing_underlay_replaced_guard BEFORE INSERT OR UPDATE OF billing_underlay_id,status ON public.customer_invoices FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.refuse_replaced_underlay_v1();
CREATE TRIGGER billing_underlay_replaced_guard BEFORE INSERT OR UPDATE OF billing_underlay_id,status ON public.invoice_export_items FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.refuse_replaced_underlay_v1();
CREATE TRIGGER billing_underlay_replaced_guard BEFORE INSERT OR UPDATE OF billing_underlay_id,status ON public.billing_export_run_items FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.refuse_replaced_underlay_v1();
CREATE TRIGGER billing_underlay_replaced_guard BEFORE INSERT OR UPDATE OF billing_underlay_id,status ON public.partner_exports FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.refuse_replaced_underlay_v1();
CREATE TRIGGER billing_underlay_replaced_guard BEFORE INSERT OR UPDATE OF billing_underlay_id,status ON public.pricing_runs FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.refuse_replaced_underlay_v1();
CREATE TRIGGER billing_underlay_replaced_guard BEFORE INSERT OR UPDATE OF billing_underlay_id ON gridex_invoice_groups.sources FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.refuse_replaced_underlay_v1();

-- Personens beslut, skrivet bara av beslutsfunktionen nedan. Uppgiften och revisionsloggen kan inloggade
-- ändra direkt, så de visar beslutet men avgör inget. Ingen fritext här: motiveringen finns i loggen.
CREATE TABLE gridex_billing_source.correction_decisions(
 task_id uuid PRIMARY KEY,company_id uuid NOT NULL,underlay_id uuid NOT NULL,
 decision text NOT NULL CHECK(decision IN ('invoice_stands','credited')),actor_user_id uuid NOT NULL,decided_at timestamptz NOT NULL);
CREATE INDEX correction_decisions_underlay_idx ON gridex_billing_source.correction_decisions(company_id,underlay_id);
ALTER TABLE gridex_billing_source.correction_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_billing_source.correction_decisions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_billing_source.correction_decisions FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_update_delete BEFORE UPDATE OR DELETE ON gridex_billing_source.correction_decisions FOR EACH ROW EXECUTE FUNCTION gridex_received_sources.reject_mutation();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON gridex_billing_source.correction_decisions FOR EACH STATEMENT EXECUTE FUNCTION gridex_received_sources.reject_mutation();
-- Beslutet att fakturan står fast gäller tills mätvärdena ändras igen, och bara så länge det finns
-- en faktura, export eller låsning att stå fast vid. Annars ersätts underlaget som vanligt.
CREATE FUNCTION gridex_billing_source.invoice_stands_v1(p_company uuid,p_underlay uuid) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(SELECT FROM gridex_billing_source.correction_decisions d WHERE d.company_id=p_company AND d.underlay_id=p_underlay AND d.decision='invoice_stands'
  AND NOT EXISTS(SELECT FROM gridex_billing_source.correction_journal j WHERE j.company_id=p_company AND j.underlay_id=p_underlay AND j.created_at>d.decided_at))
  AND NOT EXISTS(SELECT FROM public.billing_underlays u JOIN public.billing_underlays w ON (w.company_id,w.metering_point_id)=(u.company_id,u.metering_point_id)
   WHERE (u.company_id,u.id)=(p_company,p_underlay) AND w.status='failed' AND w.billing_block_reason='billing_underlay_awaiting_month'
    AND w.metadata#>'{billing_replacement,reviewUnderlayIds}' @> to_jsonb(u.id))
  AND gridex_billing_source.underlay_finance_hold_v1(p_company,p_underlay) IS NOT NULL
$$;
-- Varför underlagets mängd inte får exporteras. NULL betyder att ingen rättelse hindrar det.
CREATE FUNCTION gridex_billing_source.underlay_correction_block_v1(p_company uuid,p_underlay uuid) RETURNS text
LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog' AS $$
 SELECT CASE WHEN b.billing_block_reason IN ('billing_underlay_replaced','billing_underlay_awaiting_month') THEN b.billing_block_reason
  WHEN gridex_billing_source.invoice_stands_v1(p_company,p_underlay) THEN NULL
  WHEN b.billing_block_reason='billing_underlay_correction_review_required' THEN b.billing_block_reason
  -- Ett beräknat underlag märks inte; dess rättelse står i journalen.
  WHEN EXISTS(SELECT FROM gridex_billing_source.correction_journal j WHERE (j.company_id,j.underlay_id)=(p_company,p_underlay)) THEN 'billing_source_correction_required' END
 FROM public.billing_underlays b WHERE (b.company_id,b.id)=(p_company,p_underlay)
$$;
-- Nekar en ändring av ett låst underlag och anger mätpunkt och riktning, så att körningen kan
-- hålla just den mätpunkten och spara resten.
CREATE FUNCTION gridex_billing_source.refuse_finalized_v1(p_company uuid,p_underlay public.billing_underlays) RETURNS void
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
 RAISE EXCEPTION 'billing_source_finalized_underlay_requires_correction' USING ERRCODE='55000',DETAIL=jsonb_build_object('companyId',p_company,
  'meteringPointId',p_underlay.metering_point_id,'energyDirection',p_underlay.energy_direction,'underlayId',p_underlay.id,
  'reason',coalesce(gridex_billing_source.underlay_finance_hold_v1(p_company,p_underlay.id),'not_ready'))::text;
END $$;

-- En persons beslut om en rättad uppgift för ett fakturerat, exporterat eller låst underlag.
--   invoice_stands: fakturan står fast. De väntande uppgifterna är avgjorda och månaden kan stängas.
--   credited: fakturan är krediterad. Det krediterade underlaget blir historik och ett nytt får skapas.
CREATE FUNCTION public.gridex_decide_billing_underlay_correction_v1(p_company_id uuid,p_task_id uuid,p_actor_user_id uuid,p_decision text,p_reason text,p_credit_reference text DEFAULT NULL)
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
  OR EXISTS(SELECT FROM public.customer_invoices i JOIN gridex_invoice_groups.sources s ON (s.company_id,s.invoice_id)=(i.company_id,i.id)
   WHERE (s.company_id,s.billing_underlay_id)=(p_company_id,u.id) AND i.status IN ('draft','failed'));
 v_issued:=u.status='exported' OR u.exported_at IS NOT NULL
  OR EXISTS(SELECT FROM public.customer_invoices i WHERE (i.company_id,i.billing_underlay_id)=(p_company_id,u.id) AND i.status IN ('issued','sent','paid','overdue','credited'))
  OR EXISTS(SELECT FROM public.customer_invoices i JOIN gridex_invoice_groups.sources s ON (s.company_id,s.invoice_id)=(i.company_id,i.id)
   WHERE (s.company_id,s.billing_underlay_id)=(p_company_id,u.id) AND i.status IN ('issued','sent','paid','overdue','credited'))
  OR EXISTS(SELECT FROM public.partner_exports e WHERE (e.company_id,e.billing_underlay_id)=(p_company_id,u.id) AND e.status IN ('sent','acknowledged'))
  OR EXISTS(SELECT FROM public.billing_export_run_items i WHERE (i.company_id,i.billing_underlay_id)=(p_company_id,u.id) AND (i.export_status IN ('sent','acknowledged') OR i.partner_result_type='accepted'));
 -- Ett utkast med den gamla mängden kan varken stå fast eller krediteras.
 IF v_draft OR (NOT v_issued AND (p_decision='credited' OR v_hold<>'locked')) THEN RAISE EXCEPTION 'billing_correction_invoice_not_issued' USING ERRCODE='55000'; END IF;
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
REVOKE ALL ON FUNCTION public.gridex_decide_billing_underlay_correction_v1(uuid,uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_decide_billing_underlay_correction_v1(uuid,uuid,uuid,text,text,text) TO service_role;

REVOKE ALL ON FUNCTION gridex_billing_source.invoice_stands_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.is_live_underlay_v1(public.billing_underlays) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.keep_underlay_replaced_v1() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.name_replacements_v1(uuid,uuid[],uuid[],uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.open_correction_task_v1(public.billing_underlays,public.billing_underlays,text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.refuse_finalized_v1(uuid,public.billing_underlays) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.refuse_replaced_underlay_v1() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.replace_before_batch_v1(uuid,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.replace_underlay_v1(uuid,uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.settle_source_underlay_v1(uuid,uuid,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.source_energy_direction_v1(uuid,uuid,uuid,text[]) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.source_underlay_is_current_v1(public.billing_underlays) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.underlay_contributions_v1(public.billing_underlays) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.underlay_coverage_v1(public.billing_underlays) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.underlay_correction_block_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.underlay_covers_v1(public.billing_underlays,public.billing_underlays) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.underlay_days_v1(public.billing_underlays) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.underlay_finance_hold_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.underlay_has_exact_values_v1(public.billing_underlays,public.billing_underlays) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.underlay_time_v1(public.billing_underlays) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.underlay_version_v1(public.billing_underlays) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_billing_source.value_versions_v1(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;

-- Månadsunderlagets lagring. Endast indexvillkoret i ON CONFLICT är ändrat.
CREATE OR REPLACE FUNCTION gridex_billing_source.gridex_store_billing_underlay_before_source_v2(p_company_id uuid, p_underlay jsonb, p_items jsonb, p_actor_user_id uuid DEFAULT NULL::uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_temp'
    AS $$
declare
  v_id uuid;
  v_customer_id uuid := nullif(p_underlay->>'customer_id','')::uuid;
  v_metering_point_id uuid := nullif(p_underlay->>'metering_point_id','')::uuid;
  v_year integer := (p_underlay->>'underlay_year')::integer;
  v_month integer := (p_underlay->>'underlay_month')::integer;
  v_start_instant timestamptz := (p_underlay->>'billing_period_start')::timestamptz;
  v_end_instant timestamptz := (p_underlay->>'billing_period_end')::timestamptz;
  v_start_date date := (v_start_instant at time zone 'Europe/Stockholm')::date;
  v_end_date date := (v_end_instant at time zone 'Europe/Stockholm')::date;
  v_energy_direction text := coalesce(nullif(p_underlay->>'energy_direction',''),nullif(p_underlay#>>'{payload,energy_direction}',''),'consumption');
  v_settlement_type text := coalesce(nullif(p_underlay->>'settlement_type',''),nullif(p_underlay#>>'{payload,settlement_type}',''));
begin
  if p_company_id is null or v_customer_id is null or v_metering_point_id is null then
    raise exception 'billing_underlay_tenant_customer_meter_required' using errcode='22023';
  end if;
  if v_end_instant <= v_start_instant or v_end_date <= v_start_date then
    raise exception 'billing_underlay_invalid_segment' using errcode='22023';
  end if;
  if jsonb_typeof(coalesce(p_items,'[]'::jsonb)) <> 'array' then raise exception 'billing_underlay_items_must_be_array' using errcode='22023'; end if;
  if v_energy_direction not in ('consumption','production','consumption_correction') then raise exception 'billing_underlay_invalid_energy_direction' using errcode='22023'; end if;
  if not exists(select 1 from public.customers where company_id=p_company_id and id=v_customer_id) then raise exception 'billing_underlay_customer_tenant_mismatch' using errcode='23503'; end if;
  if not exists(select 1 from public.metering_points where company_id=p_company_id and id=v_metering_point_id) then raise exception 'billing_underlay_meter_tenant_mismatch' using errcode='23503'; end if;

  insert into public.billing_underlays(
    company_id,customer_id,site_id,customer_site_id,metering_point_id,supply_period_id,contract_id,pricing_snapshot_id,
    price_plan_id,price_plan_version_id,price_book_id,contract_price_snapshot_id,billing_block_reason,campaign_id,price_area,
    energy_direction,settlement_type,underlay_month,underlay_year,billing_period_start,billing_period_end,status,readiness_status,
    readiness_issues,total_kwh,currency,source_system,source_meter_value_count,missing_values_count,payload,pricing_snapshot,
    received_at,validated_at,created_by,updated_by,updated_at
  ) values (
    p_company_id,v_customer_id,nullif(p_underlay->>'site_id','')::uuid,nullif(p_underlay->>'customer_site_id','')::uuid,v_metering_point_id,
    nullif(p_underlay->>'supply_period_id','')::uuid,nullif(p_underlay->>'contract_id','')::uuid,nullif(p_underlay->>'pricing_snapshot_id','')::uuid,
    nullif(p_underlay->>'price_plan_id','')::uuid,nullif(p_underlay->>'price_plan_version_id','')::uuid,nullif(p_underlay->>'price_book_id','')::uuid,
    nullif(p_underlay->>'contract_price_snapshot_id','')::uuid,nullif(p_underlay->>'billing_block_reason',''),nullif(p_underlay->>'campaign_id','')::uuid,
    nullif(p_underlay->>'price_area',''),v_energy_direction,v_settlement_type,v_month,v_year,v_start_date,v_end_date,
    coalesce(nullif(p_underlay->>'status',''),'pending'),coalesce(nullif(p_underlay->>'readiness_status',''),'blocked'),
    coalesce(p_underlay->'readiness_issues','[]'::jsonb),(p_underlay->>'total_kwh')::numeric,coalesce(nullif(p_underlay->>'currency',''),'SEK'),
    coalesce(nullif(p_underlay->>'source_system',''),'normalized_metering_values'),coalesce((p_underlay->>'source_meter_value_count')::integer,0),
    coalesce((p_underlay->>'missing_values_count')::integer,0),coalesce(p_underlay->'payload','{}'::jsonb)||jsonb_build_object(
      'billing_period_start_instant',v_start_instant,'billing_period_end_instant',v_end_instant,'billing_period_timezone','Europe/Stockholm','billing_period_end_exclusive',true
    ),coalesce(p_underlay->'pricing_snapshot','{}'::jsonb),coalesce((p_underlay->>'received_at')::timestamptz,now()),
    nullif(p_underlay->>'validated_at','')::timestamptz,p_actor_user_id,p_actor_user_id,now()
  )
  on conflict(company_id,customer_id,metering_point_id,underlay_year,underlay_month,billing_period_start,billing_period_end,energy_direction)
  where (status <> 'failed'::text)
  do update set
    site_id=excluded.site_id,customer_site_id=excluded.customer_site_id,supply_period_id=excluded.supply_period_id,contract_id=excluded.contract_id,
    pricing_snapshot_id=excluded.pricing_snapshot_id,price_plan_id=excluded.price_plan_id,price_plan_version_id=excluded.price_plan_version_id,
    price_book_id=excluded.price_book_id,contract_price_snapshot_id=excluded.contract_price_snapshot_id,billing_block_reason=excluded.billing_block_reason,
    campaign_id=excluded.campaign_id,price_area=excluded.price_area,status=excluded.status,readiness_status=excluded.readiness_status,
    readiness_issues=excluded.readiness_issues,total_kwh=excluded.total_kwh,currency=excluded.currency,source_system=excluded.source_system,
    source_meter_value_count=excluded.source_meter_value_count,missing_values_count=excluded.missing_values_count,payload=excluded.payload,
    pricing_snapshot=excluded.pricing_snapshot,received_at=excluded.received_at,validated_at=excluded.validated_at,updated_by=p_actor_user_id,updated_at=now()
  returning id into v_id;

  delete from public.billing_underlay_items where company_id=p_company_id and billing_underlay_id=v_id;
  insert into public.billing_underlay_items
  select (jsonb_populate_record(null::public.billing_underlay_items,
    item || jsonb_build_object('id',gen_random_uuid(),'company_id',p_company_id,'billing_underlay_id',v_id,'created_at',now(),'updated_at',now()))).*
  from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) item;

  insert into public.billing_underlay_events(company_id,billing_underlay_id,event_type,message,metadata,created_by)
  values(p_company_id,v_id,'underlay_generated',case when p_underlay->>'readiness_status'='ready' then 'Fakturaunderlag är redo för prisberäkning.' else 'Fakturaunderlag är blockerat.' end,
    jsonb_build_object('billing_period_start',v_start_date,'billing_period_end',v_end_date,'billing_period_start_instant',v_start_instant,'billing_period_end_instant',v_end_instant,'billing_period_timezone','Europe/Stockholm','billing_period_end_exclusive',true,'energy_direction',v_energy_direction,'source_rows',jsonb_array_length(coalesce(p_items,'[]'::jsonb))),p_actor_user_id);
  return v_id;
end;
$$;

-- Källbindningen. Ett rättat underlag utan ekonomisk historik ersätts i stället för att neka.
CREATE OR REPLACE FUNCTION public.gridex_store_billing_underlay(p_company_id uuid, p_underlay jsonb, p_items jsonb, p_actor_user_id uuid DEFAULT NULL::uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'extensions'
    AS $_$
DECLARE item jsonb;basis jsonb;legal_basis jsonb;planned_move_out boolean:=false;rows_basis jsonb[]:='{}';source_basis jsonb;basis_hash text;total numeric:=0;u public.billing_underlays%rowtype;
 n public.normalized_metering_values%rowtype;sp public.customer_supply_periods%rowtype;ct public.customer_contracts%rowtype;price public.contract_price_snapshots%rowtype;pv public.price_plan_versions%rowtype;
 prior gridex_billing_source.underlay_bindings%rowtype;stored_id uuid;start_at timestamptz;end_at timestamptz;ready boolean;bases jsonb;ids uuid[];i integer:=0;replaced_id uuid;
BEGIN
 IF coalesce(current_setting('role',true),'')<>'service_role' AND current_user<>'service_role' AND session_user<>'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
 IF p_company_id IS NULL OR p_underlay IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'billing_underlay_scope_required' USING ERRCODE='22023'; END IF;
 start_at:=(p_underlay->>'billing_period_start')::timestamptz;end_at:=(p_underlay->>'billing_period_end')::timestamptz;
 IF start_at IS NULL OR end_at IS NULL OR end_at<=start_at THEN RAISE EXCEPTION 'billing_underlay_exact_period_required' USING ERRCODE='22023'; END IF;
 ready:=p_underlay->>'status'='validated' OR p_underlay->>'readiness_status'='ready';
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':billing-underlay-batch',0));
 SELECT * INTO u FROM public.billing_underlays WHERE company_id=p_company_id AND customer_id=(p_underlay->>'customer_id')::uuid AND metering_point_id=(p_underlay->>'metering_point_id')::uuid
  AND underlay_year=(p_underlay->>'underlay_year')::integer AND underlay_month=(p_underlay->>'underlay_month')::integer
  AND billing_period_start=(start_at AT TIME ZONE 'Europe/Stockholm')::date AND billing_period_end=(end_at AT TIME ZONE 'Europe/Stockholm')::date AND energy_direction=p_underlay->>'energy_direction' AND status<>'failed';
 PERFORM public.ediel_require_invoice_source_copies_available_v1(p_company_id,(p_underlay->>'id')::uuid);
SELECT * INTO prior FROM gridex_billing_source.underlay_bindings WHERE underlay_id=u.id;
 IF NOT ready THEN
  PERFORM 1 FROM public.billing_underlays WHERE id=u.id FOR UPDATE;
  IF prior.underlay_id IS NOT NULL THEN
   IF gridex_billing_source.invoice_stands_v1(p_company_id,u.id) THEN RETURN u.id; END IF;
   PERFORM gridex_billing_source.refuse_finalized_v1(p_company_id,u);
  END IF;
  RETURN gridex_billing_source.gridex_store_billing_underlay_before_source_v2(p_company_id,p_underlay,p_items,p_actor_user_id);
 END IF;
 IF jsonb_array_length(p_items)=0 OR (SELECT count(DISTINCT value->>'source_normalized_metering_value_id') FROM jsonb_array_elements(p_items))<>jsonb_array_length(p_items) THEN RAISE EXCEPTION 'billing_underlay_unique_sources_required'; END IF;
 PERFORM gridex_bilateral_prodat.lock_supply_v1();
 PERFORM gridex_regulated_supply.lock_graph_v1();
 PERFORM gridex_billing_source.lock_values_v1(p_company_id,ARRAY(SELECT (value->>'source_normalized_metering_value_id')::uuid FROM jsonb_array_elements(p_items)),(p_underlay->>'supply_period_id')::uuid);
 SELECT * INTO sp FROM public.customer_supply_periods WHERE id=(p_underlay->>'supply_period_id')::uuid AND company_id=p_company_id FOR SHARE;
 IF p_underlay#>'{payload,contract_price_timeline}' IS NULL THEN
  SELECT * INTO ct FROM public.customer_contracts WHERE id=(p_underlay->>'contract_id')::uuid AND company_id=p_company_id FOR SHARE;
  PERFORM gridex_billing_source.require_no_unapplied_test_price_addendum_v1(p_company_id,ct.id,start_at,end_at);
 ELSE
  -- The snapshot's existing company/contract foreign key takes KEY SHARE
  -- on this row for inserts. Hold UPDATE while re-reading the immutable IDs.
  SELECT * INTO ct FROM public.customer_contracts WHERE id=(p_underlay->>'contract_id')::uuid AND company_id=p_company_id FOR UPDATE;
  PERFORM gridex_billing_source.require_contract_price_timeline_v1(
   p_company_id,ct.id,(p_underlay->>'contract_price_snapshot_id')::uuid,start_at,end_at,
   p_underlay#>'{payload,contract_price_timeline}');
 END IF;
 SELECT * INTO price FROM public.contract_price_snapshots WHERE id=(p_underlay->>'contract_price_snapshot_id')::uuid AND company_id=p_company_id FOR SHARE;
 SELECT * INTO pv FROM public.price_plan_versions WHERE id=price.price_plan_version_id AND company_id=p_company_id FOR SHARE;

 planned_move_out:=CASE WHEN p_underlay->>'energy_direction'='consumption'
   AND ct.status='terminated' AND ct.termination_reason='move_out'
   THEN gridex_received_sources.planned_move_out_supply_window_v1(sp,ct,start_at,end_at)
   ELSE false END;
 IF sp.id IS NULL OR ct.id IS NULL OR price.id IS NULL OR pv.id IS NULL OR pv.locked_at IS NULL OR NOT coalesce(pv.content_sha256 ~ '^[a-f0-9]{64}$',false) OR NOT coalesce(pv.status IN ('active','approved','published'),false)
  OR sp.contract_id IS DISTINCT FROM ct.id OR sp.customer_id IS DISTINCT FROM ct.customer_id OR sp.metering_point_id IS DISTINCT FROM ct.metering_point_id
  OR NOT (planned_move_out OR coalesce(sp.status IN ('active','confirmed_by_grid_owner') AND ct.status IN ('signed','active'),false)
   OR coalesce(p_underlay->>'energy_direction'='consumption' AND gridex_billing_source.ordinary_ended_supply_v1(sp,ct,start_at,end_at),false)) OR price.contract_id IS DISTINCT FROM ct.id
  OR sp.customer_id::text IS DISTINCT FROM p_underlay->>'customer_id' OR sp.metering_point_id::text IS DISTINCT FROM p_underlay->>'metering_point_id'
  OR price.id::text IS DISTINCT FROM p_underlay->>'pricing_snapshot_id' OR price.price_plan_version_id::text IS DISTINCT FROM p_underlay->>'price_plan_version_id'
  OR price.snapshot_json IS DISTINCT FROM p_underlay->'pricing_snapshot' OR price.valid_from IS NULL OR (price.valid_from::timestamp AT TIME ZONE 'Europe/Stockholm')>start_at
  OR (price.valid_to IS NOT NULL AND ((price.valid_to+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at)
  OR sp.start_date IS NULL OR (sp.start_date::timestamp AT TIME ZONE 'Europe/Stockholm')>start_at OR (sp.end_date IS NOT NULL AND ((sp.end_date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at)
  OR nullif(coalesce(to_jsonb(ct)->>'starts_at',to_jsonb(ct)->>'start_date'),'') IS NULL
  OR (left(coalesce(to_jsonb(ct)->>'starts_at',to_jsonb(ct)->>'start_date'),10)::date::timestamp AT TIME ZONE 'Europe/Stockholm')>start_at
  OR (nullif(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),'') IS NOT NULL AND ((left(coalesce(to_jsonb(ct)->>'ends_at',to_jsonb(ct)->>'end_date'),10)::date+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at)
 THEN RAISE EXCEPTION 'billing_underlay_supply_contract_price_basis_required' USING ERRCODE='23514',
  DETAIL=jsonb_build_object('companyId',p_company_id,'contractId',p_underlay->>'contract_id','reason','supply_contract_price_basis')::text; END IF;
 legal_basis:=gridex_received_sources.billing_supply_basis_v1(p_company_id,sp.id,start_at,end_at);
 IF legal_basis IS NULL OR legal_basis->'qualified' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'billing_underlay_qualified_supply_source_required' USING ERRCODE='23514'; END IF;
 -- G-6 (20261024130000): the bases of the items in loop order in one bases_v1 evaluation; an error of one item is
 -- raised when the loop reaches that item, and an item whose id does not resolve exactly as below is evaluated alone.
 ids:=ARRAY(SELECT nv.id FROM jsonb_array_elements(p_items) e LEFT JOIN public.normalized_metering_values nv ON nv.company_id=p_company_id AND nv.id::text=e.value->>'source_normalized_metering_value_id' ORDER BY e.value->>'source_normalized_metering_value_id');
 bases:=gridex_billing_source.bases_v1(p_company_id,ids,true,true);
 FOR item IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'source_normalized_metering_value_id' LOOP
  SELECT * INTO n FROM public.normalized_metering_values WHERE company_id=p_company_id AND id=(item->>'source_normalized_metering_value_id')::uuid FOR SHARE;
  i:=i+1;basis:=CASE WHEN ids[i] IS NOT DISTINCT FROM n.id THEN gridex_billing_source.basis_entry_v1(bases->(i-1)) ELSE gridex_billing_source.basis_v1(p_company_id,n.id) END;
  IF (planned_move_out AND gridex_billing_source.read_planned_move_out_receipt_v1(n,basis) IS NULL)
   OR basis->'qualified' IS DISTINCT FROM 'true'::jsonb OR basis->'quality' IS DISTINCT FROM 'null'::jsonb OR basis->'qualityEstablished' IS DISTINCT FROM 'true'::jsonb
   OR n.billing_gate_status IS DISTINCT FROM 'eligible' OR n.billing_status IS DISTINCT FROM 'billable' OR n.supply_period_id IS DISTINCT FROM sp.id
   OR n.customer_id IS DISTINCT FROM sp.customer_id OR n.metering_point_id IS DISTINCT FROM sp.metering_point_id OR n.period_start<start_at OR n.period_end>end_at
   OR (item->>'quantity_kwh')::numeric IS DISTINCT FROM abs(n.quantity_kwh) OR (item->>'quantity')::numeric IS DISTINCT FROM abs(n.quantity_kwh)
   OR item->>'unit' IS DISTINCT FROM 'kWh' OR item->>'product_code' IS DISTINCT FROM basis->>'productCode' OR item->>'register_code' IS DISTINCT FROM basis->>'registerCode'
   OR p_underlay->>'energy_direction' IS DISTINCT FROM (CASE WHEN n.direction='production' THEN 'production' WHEN n.quantity_kwh<0 THEN 'consumption_correction' ELSE 'consumption' END)
   OR (item->>'period_start')::timestamptz IS DISTINCT FROM n.period_start OR (item->>'period_end')::timestamptz IS DISTINCT FROM n.period_end
  THEN RAISE EXCEPTION 'billing_underlay_qualified_source_mismatch' USING ERRCODE='23514'; END IF;
  total:=total+abs(n.quantity_kwh);rows_basis:=array_append(rows_basis,basis||jsonb_build_object('revisionNumber',n.revision_number,'supplyPeriodId',sp.id));
 END LOOP;
 IF total IS DISTINCT FROM (p_underlay->>'total_kwh')::numeric THEN RAISE EXCEPTION 'billing_underlay_exact_total_mismatch'; END IF;
 source_basis:=jsonb_build_object('values',to_jsonb(rows_basis),'supply',legal_basis,'contractId',ct.id,'contractStatus',ct.status,'price',to_jsonb(price),'priceVersionHash',pv.content_sha256,'energyDirection',p_underlay->>'energy_direction','start',start_at,'end',end_at);
 IF jsonb_array_length(p_underlay#>'{payload,contract_price_timeline,snapshotIds}')>1 THEN
  source_basis:=source_basis||jsonb_build_object('invoiceReviewHold','price_timeline_invoice_review_required');
 END IF;
 basis_hash:=encode(extensions.digest(convert_to(source_basis::text,'UTF8'),'sha256'),'hex');
 PERFORM 1 FROM public.billing_underlays WHERE id=u.id FOR UPDATE NOWAIT;
 IF prior.underlay_id IS NOT NULL THEN
  IF prior.source_basis_hash IS NOT DISTINCT FROM basis_hash AND prior.exact_total_kwh IS NOT DISTINCT FROM total
   AND (NOT EXISTS(SELECT FROM gridex_billing_source.correction_journal j WHERE j.underlay_id=u.id)
    OR gridex_billing_source.underlay_finance_hold_v1(p_company_id,u.id) IS NOT NULL) THEN RETURN prior.underlay_id; END IF;
  IF gridex_billing_source.invoice_stands_v1(p_company_id,u.id) THEN RETURN u.id; END IF;
  -- Rättade mätvärden: ett underlag som inte är fakturerat, exporterat eller låst ersätts av det
  -- nya i samma transaktion. Annars krävs rättelse av fakturan, som tidigare.
  IF gridex_billing_source.underlay_finance_hold_v1(p_company_id,u.id) IS NOT NULL OR (prior.source_basis->'values' IS NOT DISTINCT FROM source_basis->'values'
   AND NOT EXISTS(SELECT FROM gridex_billing_source.correction_journal j WHERE j.underlay_id=u.id)) THEN
   PERFORM gridex_billing_source.refuse_finalized_v1(p_company_id,u); END IF;
  PERFORM gridex_billing_source.replace_underlay_v1(p_company_id,u.id,NULL,'corrected_metering_values',p_actor_user_id);
  replaced_id:=u.id;
 END IF;
 stored_id:=gridex_billing_source.gridex_store_billing_underlay_before_source_v2(p_company_id,p_underlay,p_items,p_actor_user_id);
 INSERT INTO gridex_billing_source.underlay_bindings(underlay_id,company_id,source_basis,source_basis_hash,exact_total_kwh,actor_user_id) VALUES(stored_id,p_company_id,source_basis,basis_hash,total,p_actor_user_id);
 IF replaced_id IS NOT NULL THEN PERFORM gridex_billing_source.name_replacements_v1(p_company_id,ARRAY[replaced_id],ARRAY[stored_id],p_actor_user_id); END IF;
 IF source_basis->>'invoiceReviewHold'='price_timeline_invoice_review_required' THEN
  UPDATE public.billing_underlays SET invoice_readiness_status='blocked' WHERE id=stored_id AND company_id=p_company_id;
 END IF;
 RETURN stored_id;
END $_$;

-- Hela månadskörningens rader sparas och ersätter tidigare underlag i samma transaktion.
CREATE OR REPLACE FUNCTION public.gridex_store_billing_underlay_batch(p_company_id uuid, p_commands jsonb, p_actor_user_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_temp'
    AS $$
declare
  v_command jsonb;
  v_ids jsonb:='[]'::jsonb;
  v_id uuid;
  v_replaced uuid[];
begin
  if jsonb_typeof(coalesce(p_commands,'[]'::jsonb))<>'array' then
    raise exception using errcode='22023',message='billing_underlay_commands_must_be_array';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':billing-underlay-batch',0));
  v_replaced:=gridex_billing_source.replace_before_batch_v1(p_company_id,coalesce(p_commands,'[]'::jsonb),p_actor_user_id);
  for v_command in select value from jsonb_array_elements(coalesce(p_commands,'[]'::jsonb)) loop
    v_id:=public.gridex_store_billing_underlay(
      p_company_id,
      coalesce(v_command->'underlay','{}'::jsonb),
      coalesce(v_command->'items','[]'::jsonb),
      p_actor_user_id
    );
    v_ids:=v_ids||jsonb_build_array(v_id::text);
  end loop;
  if cardinality(v_replaced)>0 then
    perform gridex_billing_source.name_replacements_v1(p_company_id,v_replaced,array(select value::uuid from jsonb_array_elements_text(v_ids)),p_actor_user_id);
  end if;
  return v_ids;
end
$$;

-- Rättelsejournalen: även ett nytt värde utan föregångare som ändrar ett låst underlag journalförs.
CREATE OR REPLACE FUNCTION gridex_billing_source.capture_correction_v1() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
 INSERT INTO gridex_billing_source.correction_journal(company_id,underlay_id,previous_normalized_value_id,new_normalized_value_id,old_source_basis_hash,new_source_message_id)
 SELECT DISTINCT ON (hit.underlay_id) new.company_id,hit.underlay_id,hit.previous_id,new.id,hit.source_basis_hash,new.source_message_id FROM (
  SELECT b.underlay_id,previous.id AS previous_id,b.source_basis_hash,0 AS rank,previous.period_start AS starts_at FROM public.normalized_metering_values previous
  JOIN public.billing_underlay_items i ON i.source_normalized_metering_value_id=previous.id AND i.company_id=new.company_id
  JOIN gridex_billing_source.underlay_bindings b ON b.underlay_id=i.billing_underlay_id AND b.company_id=new.company_id
  WHERE previous.company_id=new.company_id AND (previous.id=new.previous_value_id OR previous.source_metering_value_id=new.previous_value_id)
  UNION ALL
  -- Ett värde med ny upplösning, nytt register eller ny produkt har ingen föregångare bland
  -- underlagets rader, och inte heller en andra rättelse i rad, men ändrar ändå samma tid.
  SELECT b.underlay_id,i.source_normalized_metering_value_id,b.source_basis_hash,1,i.period_start FROM public.billing_underlays u
  JOIN gridex_billing_source.underlay_bindings b ON b.underlay_id=u.id AND b.company_id=u.company_id
  CROSS JOIN LATERAL (SELECT li.source_normalized_metering_value_id,li.period_start,li.period_end FROM public.billing_underlay_items li
   WHERE li.company_id=u.company_id AND li.metering_point_id=u.metering_point_id AND li.billing_underlay_id=u.id AND li.period_start<new.period_end
    AND li.source_normalized_metering_value_id IS NOT NULL ORDER BY li.period_start DESC LIMIT 1) i
  WHERE new.revision_status='current' AND u.company_id=new.company_id AND u.metering_point_id=new.metering_point_id
   AND u.status<>'failed' AND u.billing_period_start<=(new.period_end AT TIME ZONE 'Europe/Stockholm')::date AND u.billing_period_end>=(new.period_start AT TIME ZONE 'Europe/Stockholm')::date
   AND (u.energy_direction='production')=(new.direction IN ('production','net_production')) AND i.period_end>new.period_start
 ) hit ORDER BY hit.underlay_id,hit.rank,hit.starts_at,hit.previous_id ON CONFLICT DO NOTHING;
 RETURN new;
END $$;

-- En ersatt rad är inte en ofärdig rad: månaden kan stängas.
CREATE OR REPLACE FUNCTION public.gridex_reconcile_invoice_export_period_v1(p_company_id uuid, p_file_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE
 v_job gridex_invoice_file_archive.period_reconciliations%rowtype;
 v_current jsonb; v_result jsonb; v_year integer; v_month integer;
 v_status text; v_reason text;
BEGIN
 SELECT * INTO v_job FROM gridex_invoice_file_archive.period_reconciliations
 WHERE company_id=p_company_id AND file_id=p_file_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF EXISTS (SELECT FROM public.invoice_export_files f WHERE f.company_id=p_company_id AND f.id=p_file_id AND f.handoff_phase='created') THEN
  RETURN public.gridex_read_invoice_export_period_reconciliation_v1(p_company_id,p_file_id);
 END IF;
 IF v_job.status IN ('locked','superseded','already_locked') THEN
  RETURN public.gridex_read_invoice_export_period_reconciliation_v1(p_company_id,p_file_id);
 END IF;
 v_year:=left(v_job.billing_month,4)::integer;
 v_month:=right(v_job.billing_month,2)::integer;
 BEGIN
  -- Global read consistency for the complete eligibility sets, including inserts.
  -- NOWAIT leaves the work durable if a publisher already owns a mutation lock.
  LOCK TABLE public.billing_underlays,public.invoice_export_items IN SHARE MODE NOWAIT;
 EXCEPTION WHEN lock_not_available THEN
  UPDATE gridex_invoice_file_archive.period_reconciliations SET reason='producer_busy',updated_at=clock_timestamp()
  WHERE company_id=p_company_id AND file_id=p_file_id;
  RETURN public.gridex_read_invoice_export_period_reconciliation_v1(p_company_id,p_file_id);
 END;

 BEGIN
 SELECT jsonb_build_object('id',l.id,'status',l.status,'updatedAt',l.updated_at,'unlockedAt',l.unlocked_at,'version',l.xmin::text)
 INTO v_current FROM public.billing_period_locks l
 WHERE l.company_id=p_company_id AND l.billing_year=v_year AND l.billing_month=v_month FOR UPDATE;
 IF v_current->>'status'='reopened' OR v_current->>'unlockedAt' IS NOT NULL THEN
  v_status:='superseded';
  v_reason:='manual_reopen';
 ELSIF v_current->>'status' IN ('locked','exported','closed') THEN
  v_status:='already_locked';
  v_reason:='existing_period_lock';
 ELSIF EXISTS(SELECT FROM public.price_period_locks p WHERE p.company_id=p_company_id AND p.billing_month=v_job.billing_month
      AND p.lock_scope IN ('billing_period','invoice_export') AND p.status='locked') THEN
  v_status:='already_locked';
  v_reason:='existing_legacy_period_lock';
 ELSIF v_current IS DISTINCT FROM v_job.expected_period THEN
  v_status:='superseded';
  v_reason:='period_revision_changed';
 ELSIF NOT EXISTS(SELECT FROM public.billing_underlays b WHERE b.company_id=p_company_id AND b.underlay_year=v_year AND b.underlay_month=v_month AND b.billing_block_reason IS DISTINCT FROM 'billing_underlay_replaced')
   OR EXISTS(SELECT FROM public.billing_underlays b WHERE b.company_id=p_company_id AND b.underlay_year=v_year AND b.underlay_month=v_month AND b.billing_block_reason IS DISTINCT FROM 'billing_underlay_replaced'
     AND (b.status IS DISTINCT FROM 'validated' OR b.readiness_status IS DISTINCT FROM 'ready'
       OR NOT EXISTS(SELECT FROM public.invoice_export_items i WHERE i.company_id=p_company_id AND i.billing_underlay_id=b.id AND i.status IN ('sent','credited')))) THEN
  v_status:='incomplete';
  v_reason:='underlays_not_ready_or_exported';
 ELSE
  IF v_current IS NULL THEN
   -- The unique key also serializes concurrent first manual commands. The
   -- provisional row is visible only inside this transaction and is rolled
   -- back together with the canonical booking if any action fails.
   INSERT INTO public.billing_period_locks(company_id,billing_year,billing_month,status)
   VALUES(p_company_id,v_year,v_month,'open') ON CONFLICT(company_id,billing_year,billing_month) DO NOTHING;
   IF NOT FOUND THEN
    v_status:='superseded';
    v_reason:='period_revision_changed';
   END IF;
  END IF;
  IF v_status IS NULL THEN
   v_result:=public.gridex_set_billing_period_lock_v1(p_company_id,v_job.billing_month,true,'exported',v_job.actor_id,
     'Alla faktureringsunderlag är klara och samtliga fakturor är skickade eller krediterade.',
     jsonb_build_object('locked_by_flow','invoice_export','export_file_id',p_file_id));
   IF v_result#>>'{lock,status}' IS DISTINCT FROM 'exported' OR v_result->>'auto_lock_status'='preserved' THEN
    RAISE EXCEPTION 'billing_period_lock_compare_and_set_failed' USING ERRCODE='40001';
   END IF;
   v_status:='locked';
  END IF;
 END IF;
 UPDATE gridex_invoice_file_archive.period_reconciliations SET status=v_status,reason=v_reason,last_error_code=NULL,updated_at=clock_timestamp()
 WHERE company_id=p_company_id AND file_id=p_file_id;
 EXCEPTION WHEN OTHERS THEN
  -- Roll back all canonical period effects before recording retryable failure.
  UPDATE gridex_invoice_file_archive.period_reconciliations
  SET status='pending',reason='reconcile_failed',last_error_code=SQLSTATE,updated_at=clock_timestamp()
  WHERE company_id=p_company_id AND file_id=p_file_id;
 END;
 RETURN public.gridex_read_invoice_export_period_reconciliation_v1(p_company_id,p_file_id);
END
$$;

CREATE OR REPLACE FUNCTION public.gridex_reconcile_invoice_dispatch_period_v1(p_company uuid, p_month text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  job gridex_invoice_dispatch_period.jobs%ROWTYPE;
  status_result text := 'pending';
  reason_result text;
  prior_period jsonb;
  receipt jsonb;
  year_number int;
  month_number int;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'invoice_dispatch_period_service_role_required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO job FROM gridex_invoice_dispatch_period.jobs j
  WHERE j.company_id = p_company AND j.billing_month = p_month FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF job.status <> 'pending' THEN RETURN jsonb_build_object('billingMonth', p_month, 'status', job.status, 'reason', job.reason); END IF;
  year_number := left(p_month, 4)::int;
  month_number := right(p_month, 2)::int;

  BEGIN
    PERFORM c.id FROM public.companies c WHERE c.id = p_company AND c.status IN ('active', 'onboarding') FOR SHARE NOWAIT;
    IF NOT FOUND THEN
      UPDATE gridex_invoice_dispatch_period.jobs SET reason = 'company_not_operational',
        next_attempt_at = now() + interval '10 minutes', updated_at = now()
      WHERE company_id = p_company AND billing_month = p_month;
      RETURN jsonb_build_object('billingMonth', p_month, 'status', 'pending', 'reason', 'company_not_operational');
    END IF;
    -- A pending provider should not contend with active billing publishers.
    -- This inexpensive precheck does not authorize a lock or a terminal result.
    IF NOT EXISTS (SELECT FROM public.invoice_export_items i
      JOIN public.invoice_export_runs r ON r.company_id = i.company_id AND r.id = i.export_run_id
      WHERE i.company_id = p_company AND r.billing_month = p_month AND r.environment = 'production'
        AND i.environment = r.environment AND i.provider = 'capway_aptic' AND (i.provider_reconciliation_status = 'confirmed' OR (
        i.provider_reconciliation_status = 'pending' AND i.financing_mode = 'invoice_service'
        AND i.provider_delivery_uncertain IS FALSE AND i.reconciliation_status = 'matched'
        AND gridex_invoice_dispatch_period.has_signed_registration_v1(i.company_id, i.id, i.provider_invoice_guid)
      ))) THEN
      UPDATE gridex_invoice_dispatch_period.jobs SET reason = 'waiting_for_qualified_evidence',
        next_attempt_at = now() + interval '10 minutes', updated_at = now()
      WHERE company_id = p_company AND billing_month = p_month;
      RETURN jsonb_build_object('billingMonth', p_month, 'status', 'pending', 'reason', 'waiting_for_qualified_evidence');
    END IF;

    -- Preserve complete eligibility sets, including an insertion concurrent with qualification.
    LOCK TABLE public.billing_underlays, public.invoice_export_items, public.invoice_export_runs,
      public.customer_invoices, public.invoice_export_attempts, public.invoice_provider_events,
      public.billing_provider_webhook_events, public.billing_provider_connections IN SHARE MODE NOWAIT;
    PERFORM l.id FROM public.billing_period_locks l WHERE l.company_id = p_company
      AND l.billing_year = year_number AND l.billing_month = month_number FOR UPDATE;
    prior_period := gridex_invoice_dispatch_period.period_snapshot(p_company, p_month);
    IF prior_period ->> 'status' = 'reopened' OR prior_period ->> 'unlockedAt' IS NOT NULL
      OR prior_period IS DISTINCT FROM job.expected_period THEN
      status_result := 'superseded'; reason_result := 'period_revision_changed';
    ELSIF prior_period ->> 'status' IN ('locked', 'exported', 'closed')
      OR EXISTS (SELECT FROM public.price_period_locks p WHERE p.company_id = p_company AND p.billing_month = p_month
        AND p.lock_scope IN ('billing_period', 'invoice_export') AND p.status = 'locked') THEN
      status_result := 'already_locked'; reason_result := 'existing_period_lock';
    ELSIF NOT EXISTS (SELECT FROM public.billing_underlays u WHERE u.company_id = p_company
         AND u.underlay_year = year_number AND u.underlay_month = month_number AND u.billing_block_reason IS DISTINCT FROM 'billing_underlay_replaced')
      OR EXISTS (SELECT FROM public.billing_underlays u WHERE u.company_id = p_company
         AND u.underlay_year = year_number AND u.underlay_month = month_number AND u.billing_block_reason IS DISTINCT FROM 'billing_underlay_replaced'
         AND (u.status IS DISTINCT FROM 'validated' OR u.readiness_status IS DISTINCT FROM 'ready'
          OR NOT gridex_invoice_dispatch_period.has_verified_attempt(p_company, u.id, p_month))) THEN
      reason_result := 'waiting_for_qualified_evidence';
    ELSE
      IF prior_period IS NULL THEN
        INSERT INTO public.billing_period_locks(company_id, billing_year, billing_month, status)
        VALUES(p_company, year_number, month_number, 'open') ON CONFLICT (company_id, billing_year, billing_month) DO NOTHING;
        IF NOT FOUND THEN RAISE EXCEPTION 'invoice_dispatch_period_concurrent_change' USING ERRCODE = '40001'; END IF;
      END IF;
      receipt := public.gridex_set_billing_period_lock_v1(p_company, p_month, true, 'exported', job.actor_id,
        'Fakturaperioden är avstämd mot verifierade leveranskvitton.',
        jsonb_build_object('locked_by_flow', 'invoice_export', 'dispatch_export_item_id', job.first_export_item_id));
      IF receipt #>> '{lock,status}' IS DISTINCT FROM 'exported' OR receipt ->> 'auto_lock_status' = 'preserved' THEN
        RAISE EXCEPTION 'invoice_dispatch_period_compare_and_set_failed' USING ERRCODE = '40001';
      END IF;
      status_result := 'locked'; reason_result := 'verified_delivery_receipts';
    END IF;
  EXCEPTION WHEN lock_not_available THEN
    reason_result := 'producer_busy';
  WHEN OTHERS THEN
    status_result := 'pending'; reason_result := 'reconcile_failed';
  END;

  UPDATE gridex_invoice_dispatch_period.jobs SET status = status_result, reason = reason_result,
    next_attempt_at = now() + interval '10 minutes', updated_at = now()
  WHERE company_id = p_company AND billing_month = p_month;
  RETURN jsonb_build_object('billingMonth', p_month, 'status', status_result, 'reason', reason_result);
END;
$$;

-- Exportkörningens köning. Rättelsekontrollen per rad är ny, och en avvisad rad kan köas om:
-- response_payload får inte vara NULL.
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
  for v_item in select * from public.billing_export_run_items
    where company_id=p_company_id and billing_export_run_id=p_export_run_id order by created_at,id for update
  loop
    if v_item.status not in ('ready','ready_for_retry') then v_blocked:=v_blocked+1; continue; end if;
    -- En rättad mängd stoppar bara den egna raden; resten av körningen köas. En rad som redan är skickad ändras inte.
    v_correction:=gridex_billing_source.underlay_correction_block_v1(p_company_id,v_item.billing_underlay_id);
    if v_correction is not null and v_item.export_status in ('sent','acknowledged') then v_skipped:=v_skipped+1; continue; end if;
    if v_correction is not null and v_item.export_status<>'queued' then
      update public.billing_export_run_items set status='blocked',readiness_status='blocked',export_status='blocked',
        blocker_reasons=coalesce(blocker_reasons,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('code',v_correction,'severity','blocked')),
        last_error='Mätvärdena är rättade. Beräkna om eller avgör uppgiften innan raden exporteras.',failed_at=now(),updated_at=now() where id=v_item.id;
      v_blocked:=v_blocked+1; continue;
    end if;
    if v_correction is null and not exists(select 1 from public.billing_export_readiness_v r where r.company_id=p_company_id and r.billing_underlay_id=v_item.billing_underlay_id and r.is_exportable) then
      update public.billing_export_run_items set status='blocked',readiness_status='blocked',export_status='blocked',
        blocker_reasons=coalesce(blocker_reasons,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('code','canonical_export_readiness_failed','severity','blocked')),
        last_error='Canonical exportreadiness blockerar raden.',failed_at=now(),updated_at=now() where id=v_item.id;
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
