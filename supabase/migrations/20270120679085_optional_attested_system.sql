-- Ett nytt superadminintyg kan gälla utan lokalt registrerat system och version.
-- Behåll äldre intyg och formulär på deras tidigare villkor, även i bakgrundskörningen.
-- Ingen rad ändras här. Portalbevisen och omprov vid systembyte påverkas inte.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

DO $migration$
DECLARE
  attest regprocedure := 'public.ediel_attest_production_v1(uuid,uuid,text[],text,jsonb,text[],text)';
  state_fn regprocedure := 'gridex_ediel_readiness.attestation_state_v1(uuid,text,text)';
  patch record;
  body text;
BEGIN
  FOR patch IN SELECT * FROM (VALUES
    -- Samma låsordning som när systemet registreras eller byts. Då kan systemet
    -- inte ändras mellan kontrollen av visade uppgifter och lagringen av intyget.
    (attest,
     $old$ PERFORM FROM public.companies c WHERE c.id=p_company_id FOR UPDATE;$old$,
     $new$ PERFORM FROM public.ediel_new_business_gate_settings WHERE id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ediel_attestation_identity_changed' USING ERRCODE='55000'; END IF;
 PERFORM FROM public.companies c WHERE c.id=p_company_id FOR UPDATE;$new$),
    -- Äldre formulär skickar bara kontrollsumman. Nya skickar v2: följt av
    -- samma kontrollsumma. Båda jämförs med hela den aktuella identiteten.
    (attest,
     $old$IF p_shown_digest IS DISTINCT FROM gridex_ediel_readiness.attestation_digest_v1(p_company_id)$old$,
     $new$IF (CASE WHEN left(p_shown_digest,3)='v2:' THEN substr(p_shown_digest,4) ELSE p_shown_digest END)
    IS DISTINCT FROM gridex_ediel_readiness.attestation_digest_v1(p_company_id)$new$),
    (attest,
     $old$v_identity:=gridex_ediel_readiness.attestable_identity_v1(p_company_id,item.role,item.family);$old$,
     $new$v_identity:=gridex_ediel_readiness.attestable_identity_v1(p_company_id,item.role,item.family);
  IF left(p_shown_digest,3)='v2:' THEN v_identity:=v_identity||'{"approvalFormVersion":2}'::jsonb; END IF;$new$),
    -- System och version registreras som ett par. När paret fylls i första
    -- gången binds det som förut. En senare ändring avslutar intyget.
    (state_fn,
     $old$NOT (k='systemName' AND a.identity ? k)$old$,
     $new$NOT (k='systemName' AND (a.identity ? k OR a.identity @> '{"approvalFormVersion":2}'::jsonb))$new$)
  ) v(routine, prior, replacement) LOOP
    body:=pg_get_functiondef(patch.routine);
    IF length(body)-length(replace(body,patch.prior,'')) <> length(patch.prior) THEN
      RAISE EXCEPTION 'r4456_679085_unexpected_predecessor:%',patch.routine;
    END IF;
    EXECUTE replace(body,patch.prior,patch.replacement);
  END LOOP;
END $migration$;

COMMIT;
