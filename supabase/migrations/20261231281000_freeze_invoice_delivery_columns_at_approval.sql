-- FK-01 (åtgärdsplan fakturakedjan 2026-12-19): godkännandesnapshotet fryser de kolumner
-- som leveransen faktiskt läses från. Kundens faktureringsprofil (billing_*, invoice_email),
-- avtalets mottagare, faktura-e-post, referens och fakturaadress samt anläggningens land
-- jämförs nu med de låsta raderna och lagras i snapshotet, på samma sätt som de övriga
-- kolumnerna. Kolumner som inte finns på tabellen (äldre namn) tas inte med av vare sig
-- databasen eller applikationen, så listorna behålls som de var och utökas bara.
-- Samma listor finns i lib/billing/invoiceApprovalSnapshot.ts (INVOICE_SNAPSHOT_COLUMNS).
-- Tidigare godkännanden spelas upp med det de sparade; inget fylls i i efterhand.
-- Föregångare är kroppen efter 20261203100100 (bolagets betalvillkor).
BEGIN;
DO $change$
DECLARE
  target regprocedure := 'public.gridex_approve_invoice_export_item_v1(uuid,uuid,uuid,jsonb,text)'::regprocedure;
  body text;
  definition text;
  body_hash text;
  old_1 constant text := $old_1$        'street','address_line_1','full_address','postal_code','city','country'] AS columns$old_1$;
  new_1 constant text := $new_1$        'street','address_line_1','full_address','postal_code','city','country',
        'billing_street','billing_postal_code','billing_city','billing_country','invoice_email'] AS columns$new_1$;
  old_2 constant text := $old_2$      ARRAY['id','facility_id','street','postal_code','city','grid_area_code','annual_consumption_kwh']$old_2$;
  new_2 constant text := $new_2$      ARRAY['id','facility_id','street','postal_code','city','country','grid_area_code','annual_consumption_kwh']$new_2$;
  old_3 constant text := $old_3$        'monthly_fee_sek']$old_3$;
  new_3 constant text := $new_3$        'monthly_fee_sek','invoice_recipient','invoice_email','invoice_reference','billing_street',
        'billing_postal_code','billing_city','billing_country','billing_address_same_as_site']$new_3$;
BEGIN
  SELECT p.prosrc, pg_get_functiondef(p.oid) INTO STRICT body,definition
  FROM pg_proc p WHERE p.oid=target;
  body_hash:=encode(extensions.digest(convert_to(body,'UTF8'),'sha256'),'hex');
  IF body_hash='11c9e0fd09f11792f4f125fa45c2ac9f9910d60a928cb304320fb238b3631ef7' THEN RETURN; END IF;
  IF body_hash IS DISTINCT FROM '38d1f68e4d72f790340886c29105b3b8be582be319b087d0cf069e3acf23c6b4' THEN
    RAISE EXCEPTION 'invoice_approval_delivery_columns_preimage_changed:public.gridex_approve_invoice_export_item_v1' USING ERRCODE='55000';
  END IF;
  IF strpos(definition,old_1)=0 OR strpos(definition,old_2)=0 OR strpos(definition,old_3)=0 THEN
    RAISE EXCEPTION 'invoice_approval_delivery_columns_anchor_missing:public.gridex_approve_invoice_export_item_v1' USING ERRCODE='55000';
  END IF;
  definition:=replace(replace(replace(definition,old_1,new_1),old_2,new_2),old_3,new_3);
  EXECUTE definition;
  SELECT p.prosrc INTO STRICT body FROM pg_proc p WHERE p.oid=target;
  IF encode(extensions.digest(convert_to(body,'UTF8'),'sha256'),'hex') IS DISTINCT FROM '11c9e0fd09f11792f4f125fa45c2ac9f9910d60a928cb304320fb238b3631ef7' THEN
    RAISE EXCEPTION 'invoice_approval_delivery_columns_postimage_changed:public.gridex_approve_invoice_export_item_v1' USING ERRCODE='55000';
  END IF;
END $change$;
COMMIT;
