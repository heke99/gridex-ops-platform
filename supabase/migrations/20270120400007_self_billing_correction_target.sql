-- r4456: PF.17. Display the same reference that the issuer derives under
-- lock. No document number or customer detail is accepted from the browser.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

DO $card$
DECLARE
 target regprocedure:='public.ediel_self_billing_card_v1(uuid,uuid,uuid)';
 body text:=pg_get_functiondef(target);
 anchor constant text:=$a$'invoiceable',s.invoiceable,$a$;
BEGIN
 IF cardinality(string_to_array(body,anchor))<>2 THEN
  RAISE EXCEPTION 'self_billing_card_statement_changed';
 END IF;
 EXECUTE replace(body,anchor,anchor||$a$
    'correctionOf',CASE WHEN s.invoiceable OR s.basis->>'cancelled'='true' THEN (
      SELECT CASE WHEN d.kind IN ('invoice','adjustment') THEN coalesce(d.original_number,d.number) END
      FROM gridex_production_settings.self_billing_documents d
      JOIN gridex_production_settings.compensation_statements x
        ON x.company_id=d.company_id AND x.customer_id=d.customer_id AND x.id=d.statement_id
      WHERE d.company_id=s.company_id AND d.customer_id=s.customer_id
        AND x.supply_period_id=s.supply_period_id AND x.period_month=s.period_month
        AND d.statement_id<>s.id
      ORDER BY d.sequence_number DESC LIMIT 1
    ) END,$a$);
END $card$;
COMMIT;
