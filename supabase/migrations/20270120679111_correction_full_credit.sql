-- OPS 1d. The main correction routine keeps its permission checks, month
-- re-read, audit log and replay handling. Only guard a new credited decision.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
  target regprocedure:='public.gridex_decide_billing_underlay_correction_v1(uuid,uuid,uuid,text,text,text)'::regprocedure;
  before_hash constant text:='5c92fe1848104dd2c1474592e7926d7871870dfbf6ab60bab4e51e06d6f8ac41';
  anchor constant text:=$a$ v_at:=clock_timestamp();
 INSERT INTO gridex_billing_source.correction_decisions$a$;
  addition constant text:=$guard$ IF p_decision='credited' THEN
  DECLARE
   original public.customer_invoices%rowtype;
   seen boolean:=false;
   matched boolean:=false;
   credits record;
  BEGIN
   -- Single, grouped and price-series originals. An export alone proves
   -- neither issuance of a credit note nor its allocation to this underlay.
   FOR original IN SELECT i.* FROM public.customer_invoices i
    WHERE i.company_id=p_company_id AND i.status NOT IN ('cancelled','void')
     AND (i.billing_underlay_id=u.id OR EXISTS(
       SELECT FROM gridex_invoice_groups.sources s
        WHERE (s.company_id,s.billing_underlay_id,s.invoice_id)=(p_company_id,u.id,i.id))
      OR EXISTS(SELECT FROM gridex_billing_source.price_series_reservation_members m
       JOIN gridex_billing_source.price_series_invoice_drafts d
        ON (d.company_id,d.reservation_id)=(m.company_id,m.reservation_id)
       WHERE (m.company_id,m.billing_underlay_id,d.invoice_id)=(p_company_id,u.id,i.id)))
    ORDER BY i.id FOR SHARE
   LOOP
    seen:=true;
    IF original.status IS DISTINCT FROM 'credited' OR original.customer_id IS DISTINCT FROM u.customer_id
       OR original.amount_inc_vat IS NULL OR original.amount_inc_vat<=0 THEN
     RAISE EXCEPTION 'billing_correction_full_credit_required' USING ERRCODE='55000';
    END IF;
    -- Allow several genuine partial notes only if together they credit the
    -- original in full. A paid balance of zero is not proof of a credit.
    SELECT -sum(note.amount_inc_vat) AS total, bool_or(note.credit_number=v_reference) AS referenced
      INTO credits FROM gridex_invoice_groups.single_credit_notes note
      WHERE (note.company_id,note.original_invoice_id,note.original_invoice_number,note.currency)
          =(p_company_id,original.id,original.invoice_number,original.currency);
    IF credits.total IS DISTINCT FROM original.amount_inc_vat THEN
     RAISE EXCEPTION 'billing_correction_full_credit_required' USING ERRCODE='55000';
    END IF;
    matched:=matched OR coalesce(credits.referenced,false);
   END LOOP;
   IF NOT seen OR NOT matched THEN
    RAISE EXCEPTION 'billing_correction_full_credit_required' USING ERRCODE='55000';
   END IF;
  END;
 END IF;
$guard$;
  body text;
BEGIN
  SELECT prosrc INTO STRICT body FROM pg_catalog.pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM before_hash
     OR cardinality(string_to_array(body,anchor))<>2 THEN
    RAISE EXCEPTION 'correction_full_credit_predecessor_changed';
  END IF;
  EXECUTE replace(pg_get_functiondef(target),anchor,addition||anchor);
  IF (SELECT prosrc FROM pg_catalog.pg_proc WHERE oid=target) IS DISTINCT FROM replace(body,anchor,addition||anchor) THEN
    RAISE EXCEPTION 'correction_full_credit_install_failed';
  END IF;
END
$patch$;
COMMIT;
