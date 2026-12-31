-- SIM-10: ett PRODAT som saknar BGM, eller där BGM-segmentets namn är trasigt, fick inget svar alls.
-- Originalet gick inte att spara, eftersom databasen kräver en känd meddelandekod. UTILTS utan BGM har redan
-- en smal väg (20261202030001): originalet sparas utan regelpaket, utan koppling till kund och utan affär, och
-- det enda det kan få är en negativ CONTRL. Samma väg gäller nu också PRODAT. Inget annat meddelande släpps in.
-- Varje funktion utgår från sin nuvarande kropp. Ägare, SECURITY DEFINER, search_path och rättigheter är oförändrade.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION pg_temp.replace_once(target regprocedure,fragments text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text:=pg_get_functiondef(target);before pg_proc%rowtype;after pg_proc%rowtype;i integer;
BEGIN
 SELECT * INTO STRICT before FROM pg_proc WHERE oid=target;
 FOR i IN 1..array_length(fragments,1)/2 LOOP
  IF (length(def)-length(replace(def,fragments[2*i-1],'')))/length(fragments[2*i-1])<>1 THEN
   RAISE EXCEPTION 'prodat_missing_bgm_unique_fragment_required:%:%',target,i;END IF;
  def:=replace(def,fragments[2*i-1],fragments[2*i]);
 END LOOP;
 EXECUTE def;
 SELECT * INTO STRICT after FROM pg_proc WHERE oid=target;
 IF (after.proowner,after.prosecdef,after.proconfig,after.provolatile,after.proacl) IS DISTINCT FROM
  (before.proowner,before.prosecdef,before.proconfig,before.provolatile,before.proacl) THEN
  RAISE EXCEPTION 'prodat_missing_bgm_attributes_changed:%',target;END IF;
END $$;

-- Den fysiska filen avgör: exakt ett UNB, UNH, UNT och UNZ, rätt ordning och referenser, och inget BGM.
-- Läsaren godtar bara segmentnamn med tre bokstäver. Ett trasigt namn (BGMZ04) räknas därför som ett okänt segment, XXX,
-- så att filen ändå kan prövas. Originalet sparas och besvaras alltid med sin egen text.
SELECT pg_temp.replace_once('gridex_ediel_header_negative_birth.classify_utilts_missing_bgm_v1(text)',ARRAY[
 $f$DECLARE t jsonb:=gridex_utilts_binding.wire_tokens_v1(raw);$f$,
 $f$DECLARE t jsonb:=coalesce(gridex_utilts_binding.wire_tokens_v1(raw),
  gridex_utilts_binding.wire_tokens_v1(regexp_replace(raw,'(?<![?])''(\s*)(?![A-Z]{3}[+''])[^+'':?\s][^+'':?]*(?=[+''])','''\1XXX','g')));$f$,
 $f$OR h#>>'{elements,2,0}' IS DISTINCT FROM 'UTILTS'$f$,
 $f$OR (h#>>'{elements,2,0}' IN('UTILTS','PRODAT')) IS NOT TRUE$f$,
 $f$'parsedFamily','UTILTS','parsedCode','UTILTS_UNKNOWN'$f$,
 $f$'parsedFamily',h#>>'{elements,2,0}','parsedCode',(h#>>'{elements,2,0}')||'_UNKNOWN'$f$]);

-- Familj och kod tas ur filens egen klassning och måste vara desamma som i tolkningen.
SELECT pg_temp.replace_once('gridex_ediel_header_negative_birth.create_utilts_missing_bgm_v1(uuid,text,uuid,uuid,uuid,text,text)',ARRAY[
 $f$p.message_family IS DISTINCT FROM 'UTILTS' OR p.message_code IS DISTINCT FROM 'UTILTS_UNKNOWN'$f$,
 $f$p.message_family IS DISTINCT FROM classification->>'parsedFamily' OR p.message_code IS DISTINCT FROM classification->>'parsedCode'$f$,
 $f$r.evidence->>'kind' IS DISTINCT FROM 'utilts_syntax_missing_bgm'$f$,
 $f$r.evidence->>'kind' IS DISTINCT FROM lower(p.message_family)||'_syntax_missing_bgm'$f$,
 $f$jsonb_build_object('kind','utilts_syntax_missing_bgm','version',1$f$,
 $f$jsonb_build_object('kind',lower(p.message_family)||'_syntax_missing_bgm','version',1$f$,
 $f$jsonb_build_object('family','UTILTS','messageReference'$f$,
 $f$jsonb_build_object('family',p.message_family,'messageReference'$f$,
 $f$'inbound','edifact','UTILTS','UTILTS_UNKNOWN','received'$f$,
 $f$'inbound','edifact',p.message_family,p.message_code,'received'$f$,
 $f$'disposition','utilts_syntax_negative'$f$,
 $f$'disposition',lower(p.message_family)||'_syntax_negative'$f$]);

-- Ett sparat original utan BGM är bara giltigt med sitt eget kvitto. PRODAT med fel i huvudet är oförändrat.
SELECT pg_temp.replace_once('gridex_ediel_header_negative_birth.is_bound_v1(public.ediel_messages,boolean)',ARRAY[
 $f$AND ((m.message_family='PRODAT' AND r.evidence->>'kind' IS DISTINCT FROM 'utilts_syntax_missing_bgm')
   OR (m.message_family='UTILTS' AND m.message_code='UTILTS_UNKNOWN' AND r.evidence->>'kind'='utilts_syntax_missing_bgm' AND m.external_reference IS NULL
    AND gridex_ediel_header_negative_birth.classify_utilts_missing_bgm_v1(m.raw_payload) IS NOT NULL))$f$,
 $f$AND ((m.message_family='PRODAT' AND (r.evidence->>'kind' IN('utilts_syntax_missing_bgm','prodat_syntax_missing_bgm')) IS NOT TRUE)
   OR (m.message_family IN('UTILTS','PRODAT') AND m.message_code=m.message_family||'_UNKNOWN' AND r.evidence->>'kind'=lower(m.message_family)||'_syntax_missing_bgm' AND m.external_reference IS NULL
    AND gridex_ediel_header_negative_birth.classify_utilts_missing_bgm_v1(m.raw_payload)->>'parsedFamily'=m.message_family))$f$]);

-- Underlaget för negativt APERAK föds bara när det finns ett BGM. Utan BGM är felet ett syntaxfel och svaret är CONTRL.
SELECT pg_temp.replace_once('gridex_ediel_common_header.capture_source()',ARRAY[
 $f$IF TG_OP='INSERT' AND NEW.message_family='PRODAT' AND gridex_ediel_header_negative_birth.is_bound_v1(NEW,true) IS TRUE THEN$f$,
 $f$IF TG_OP='INSERT' AND NEW.message_family='PRODAT' AND gridex_ediel_header_negative_birth.classify_utilts_missing_bgm_v1(NEW.raw_payload) IS NULL AND gridex_ediel_header_negative_birth.is_bound_v1(NEW,true) IS TRUE THEN$f$]);

-- Only functions that read the keys are changed. The ledger is rebuilt as the guard for the keys requires.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
