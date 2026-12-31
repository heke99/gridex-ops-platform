-- SIM-32: två likadana filer kan sparas samtidigt, i var sin brevlåda. created_at var transaktionens starttid och en rad syns
-- först när den är klar. Den senare filen kunde därför behandlas innan den tidigare syntes, och båda fick då ett ja.
-- Filer med samma miljö, avsändare och referens sparas nu en i taget, och tiden sätts när turen har kommit. När en rad syns
-- är alla med tidigare created_at redan synliga. Andra filer väntar aldrig. Ägare, sökväg och rättigheter är oförändrade.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
DECLARE
 target regprocedure:='public.gridex_store_verified_imap_intake_v1(jsonb,jsonb)';
 def text:=pg_get_functiondef(target);before pg_proc%rowtype;after pg_proc%rowtype;i integer;
 fragments text[]:=ARRAY[
$f$  SELECT mailbox.company_id, mailbox.environment
    INTO current_company_id, current_environment$f$,
$f$  IF proposed.sender_ediel_id IS NOT NULL AND proposed.interchange_reference IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(jsonb_build_array('ediel_interchange_intake',
      proposed.environment,proposed.sender_ediel_id,proposed.interchange_reference)::text,0));
  END IF;

  SELECT mailbox.company_id, mailbox.environment
    INTO current_company_id, current_environment$f$,
$f$transaction_reference,external_reference,message_family,message_code,sender_checks)
  VALUES ($f$,
$f$transaction_reference,external_reference,message_family,message_code,sender_checks,created_at)
  VALUES ($f$,
$f$proposed.message_family,proposed.message_code,proposed.sender_checks)$f$,
$f$proposed.message_family,proposed.message_code,proposed.sender_checks,clock_timestamp())$f$];
BEGIN
 SELECT * INTO STRICT before FROM pg_proc WHERE oid=target;
 FOR i IN 1..array_length(fragments,1)/2 LOOP
  IF (length(def)-length(replace(def,fragments[2*i-1],'')))/length(fragments[2*i-1])<>1 THEN
   RAISE EXCEPTION 'imap_intake_unique_fragment_required:%',i;END IF;
  def:=replace(def,fragments[2*i-1],fragments[2*i]);
 END LOOP;
 EXECUTE def;
 SELECT * INTO STRICT after FROM pg_proc WHERE oid=target;
 IF (after.proowner,after.prosecdef,after.proconfig,after.provolatile,after.proacl) IS DISTINCT FROM
  (before.proowner,before.prosecdef,before.proconfig,before.provolatile,before.proacl) THEN
  RAISE EXCEPTION 'imap_intake_attributes_changed';END IF;
END $$;
COMMIT;
