-- SIM-07: ett rättat mätvärde för ett fakturerat, exporterat eller låst underlag journalfördes och
-- spärrade utkastet, men uppgiften öppnades bara när meddelandet också gav ett eget mottaget underlag.
-- Nu öppnas samma uppgift för varje journalförd rättelse. Körs vid commit: då har settle_source_underlay_v1
-- redan hunnit öppna uppgiften när den vägen används, och ett helt dygn ger en uppgift, inte 96.
CREATE FUNCTION gridex_billing_source.open_journaled_correction_task_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE l public.billing_underlays%rowtype; n public.billing_underlays%rowtype; v_hold text; v_from timestamptz; v_until timestamptz; v_kwh numeric;
BEGIN
 -- Radlåset gör att två samtidiga rättelser inte kan skapa var sin uppgift.
 SELECT b.* INTO l FROM public.billing_underlays b WHERE (b.company_id,b.id)=(new.company_id,new.underlay_id) FOR UPDATE;
 IF NOT FOUND OR l.customer_id IS NULL OR NOT gridex_billing_source.is_live_underlay_v1(l) THEN RETURN NULL; END IF;
 IF EXISTS(SELECT FROM public.customer_operation_tasks t WHERE t.company_id=new.company_id AND t.customer_id=l.customer_id
   AND t.task_type='billing_underlay_correction_review' AND t.metadata->>'billingUnderlayId'=l.id::text
   AND t.status IN ('open','in_progress','blocked','action_required') AND t.updated_at>=now()) THEN RETURN NULL; END IF;
 v_hold:=gridex_billing_source.underlay_finance_hold_v1(new.company_id,l.id);
 -- Utan faktura, export eller lås räknar månadskörningen om underlaget själv.
 IF v_hold IS NULL OR v_hold='unavailable' THEN RETURN NULL; END IF;
 SELECT min(v.period_start),max(v.period_end),sum(v.quantity_kwh) INTO v_from,v_until,v_kwh
 FROM gridex_billing_source.correction_journal j JOIN public.normalized_metering_values v ON v.id=j.new_normalized_value_id AND v.company_id=j.company_id
 WHERE (j.company_id,j.underlay_id)=(new.company_id,l.id) AND v.revision_status='current';
 IF v_from IS NULL THEN RETURN NULL; END IF;
 n.company_id:=l.company_id;n.customer_id:=l.customer_id;n.metering_point_id:=l.metering_point_id;n.source_system:='normalized_metering_values';
 n.total_kwh:=v_kwh;
 n.billing_period_start:=(v_from AT TIME ZONE 'Europe/Stockholm')::date;
 n.billing_period_end:=greatest((v_until AT TIME ZONE 'Europe/Stockholm')::date,n.billing_period_start+1);
 n.payload:=jsonb_build_object('billing_period_start_instant',v_from,'billing_period_end_instant',v_until);
 PERFORM gridex_billing_source.open_correction_task_v1(n,l,v_hold);
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_billing_source.open_journaled_correction_task_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE CONSTRAINT TRIGGER open_correction_task AFTER INSERT ON gridex_billing_source.correction_journal
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.open_journaled_correction_task_v1();
