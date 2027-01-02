-- Särskilj en paus som börjar efter kökontrollen men före den sista
-- sändningskontrollen. Alla tidigare avslag behåller sin egen orsak.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $change$
DECLARE
  target regprocedure := 'public.gridex_first_mail_transport_v1(uuid,text,uuid,text,text,text)'::regprocedure;
  body text;
  definition text;
  prior_gate constant text := 'and s.id and not s.globally_frozen and public.gridex_outbound_paused_v1() is false';
  denied constant text := 'then return ''outbound_frozen''; end if;';
BEGIN
  SELECT prosrc, pg_get_functiondef(oid) INTO STRICT body, definition FROM pg_proc WHERE oid=target AND prosecdef;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') <> '5d4d884e79cb14b9c513455d53674a8a7931d82d91863c144e419cbc49bfa50f'
    OR array_length(string_to_array(body,prior_gate),1) <> 2
    OR array_length(string_to_array(body,denied),1) <> 2
  THEN RAISE EXCEPTION 'mail_pause_predecessor_changed'; END IF;
  definition := replace(definition, prior_gate, 'and s.id and not s.globally_frozen');
  EXECUTE replace(definition, denied, denied || $gate$
 if public.gridex_outbound_paused_v1() is not false then return 'platform_outbound_paused'; end if;$gate$);
END
$change$;
COMMIT;
