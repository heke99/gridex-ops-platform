-- En mottagningsuppgift för Z04 kan gälla registrering före dagens slut.
-- Skilj den från svarsfristen även om meddelandet kom sent på kvällen.
-- Läs befintliga svar i samma bolag. Skriv inte om uppgifter eller larmkvitton.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE
  target constant regprocedure := 'gridex_answer_alarms.open_v1()'::regprocedure;
  prior constant text := '3c45957c1dd38a24554361a1d6f4baec047849449ba25b21913936d7a7ed6242';
  wanted constant text := 'b7ed14e0c4463554456f551e7acd46fe9eaff69f5838aafc51b3df7a803642a9';
  task_columns constant text := 'select t.id,t.company_id,t.created_at,t.due_at,case t.task_type';
  inbound constant text := $anchor$where m.environment='production' and m.direction='inbound'$anchor$;
  extra constant text := $clause$
   -- Samma underlag som readSupplyAnswer. Ett delvis positivt APERAK kan
   -- ha negativt totalutfall men godkänner minst en anläggning.
   and not exists (
    select 1
    from public.ediel_messages a
    cross join lateral (
     select bool_or(x.status in ('prepared','queued','sending','sent')) underway,
            bool_or(x.status='delivery_uncertain') uncertain
     from public.ediel_outbox x
     where x.company_id=a.company_id and x.ediel_message_id=a.id and x.environment=a.environment
    ) delivery
    cross join lateral (
     select bool_or(token#>>'{elements,1,0}'='100') accepted,
            bool_and(coalesce(token#>>'{elements,1,0}','')<>'') complete
     from jsonb_array_elements(gridex_received_sources.closure_wire_tokens_v2(a.raw_payload)) token
     where token->>'tag'='ERC'
    ) codes
    where t.task_type in ('ediel_supply_reception','last_resort_notice')
     and m.message_family='PRODAT' and m.message_code='Z04'
     and a.company_id=m.company_id and a.related_message_id=m.id
     and a.direction='outbound' and a.message_family='APERAK'
    -- Utan svar, med oklar leverans eller med ett svar som saknas i kön
    -- behövs fortfarande svarslarmet. Andra riskuppgifter prövas för sig.
    having bool_or(codes.accepted)
     and bool_and((codes.complete and a.environment=m.environment
      and a.ack_outcome in ('positive','negative')
      and delivery.underway and not delivery.uncertain) is true)
   )$clause$;
  attrs jsonb;
  definition text;
  digest text;
BEGIN
  SELECT to_jsonb(p)-'prosrc', pg_get_functiondef(p.oid), encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')
    INTO STRICT attrs, definition, digest FROM pg_catalog.pg_proc p WHERE p.oid=target;
  IF digest = prior THEN
    definition := replace(definition,task_columns,'select t.id,t.company_id,t.created_at,t.due_at,t.task_type,case t.task_type');
    EXECUTE replace(definition,inbound,inbound || extra);
  ELSIF digest IS DISTINCT FROM wanted THEN
    RAISE EXCEPTION 'supply_answer_alarm_predecessor_changed';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE p.oid=target
    AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=wanted AND to_jsonb(p)-'prosrc'=attrs) THEN
    RAISE EXCEPTION 'supply_answer_alarm_definition_changed';
  END IF;
END
$migration$;
COMMIT;
