-- E-DUBBLETT-SG4 (steg 10): 40/103-svaret på en dubblett bär ett eget SG3 (ERC+FTX)
-- per eget objekt, med högst två SG4 RFF (P 26.A r4 s. 97) och A209/Z07 och A226/LI
-- ur samma LIN. Tidigare tillät require_wire_v1 bara ett SG3 med högst en RFF, så en
-- dubblett med både Z07 och LI, eller flera objekt, hölls utan kvittens.
--
-- Skyddad funktionskropp: bara kroppen byts. Förvillkor: exakt nuvarande prosrc
-- (sha256 ca519136...), prolang plpgsql och prorettype void; annars avbryts
-- migreringen (55000). Redan bytt kropp (efterhash) är en no-op. CREATE OR REPLACE
-- behåller ägare och ACL; ACL och säkerhetsläge jämförs före och efter.
DO $dup103$
DECLARE
  v_fn constant regprocedure := 'gridex_ediel_duplicate_responses.require_wire_v1(text,text,jsonb)'::regprocedure;
  v_pre constant text := 'ca5191360ab20ba245224a0125de76632d75452b1cbcc4169e27426f817d251b';
  v_body constant text := $body$
DECLARE tokens jsonb:=gridex_received_sources.closure_wire_tokens_v2(raw);src jsonb:=gridex_received_sources.closure_wire_tokens_v2(source_raw);tags text[];missing boolean;mixed boolean;BEGIN
 IF gridex_ediel_ack_guide.validate_v1(raw,source_raw,projection) IS NOT TRUE THEN RAISE EXCEPTION 'ediel_duplicate_native_103_wire_required';END IF;
 PERFORM gridex_ediel_ack_guide.require_fresh_ack_envelope_v1(raw,'APERAK');
 SELECT array_agg(x->>'tag' ORDER BY(x->>'index')::int) INTO tags FROM jsonb_array_elements(tokens)x;
 -- Strict complete D96A producer subset: SG1 ACW before SG2 legal NAD; one or
 -- more SG3 ERC+FTX, each with at most two SG4 RFF (P 26.A r4 s. 97).
 IF array_to_string(tags,',') !~ '^UNB,UNH,BGM,DTM,DTM,RFF,NAD,NAD(,ERC,FTX(,RFF){0,2})+,UNT,UNZ$' THEN RAISE EXCEPTION 'ediel_duplicate_strict_96a_scope_held';END IF;
 IF tokens#>>'{2,elements,3,0}' IS DISTINCT FROM '27' OR tokens#>>'{3,elements,1,0}' IS DISTINCT FROM '137' OR tokens#>>'{4,elements,1,0}' IS DISTINCT FROM '178' OR tokens#>>'{5,elements,1,0}' IS DISTINCT FROM 'ACW'
  OR tokens#>>'{6,elements,1,0}' IS DISTINCT FROM 'FR' OR tokens#>>'{7,elements,1,0}' IS DISTINCT FROM 'DO'
  OR EXISTS(SELECT FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='ERC' AND x#>>'{elements,1,0}' IS DISTINCT FROM '40')
  OR EXISTS(SELECT FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='FTX' AND (x#>>'{elements,3,0}' IS DISTINCT FROM '103' OR x#>>'{elements,4,0}' IS DISTINCT FROM 'Dubblett av meddelandet')) THEN RAISE EXCEPTION 'ediel_duplicate_exact_103_required';END IF;
 -- Mandatory own known reference facts are retained: every own Z07 (LIN) and LI of
 -- the original appears and nothing else; each SG3 carries references of exactly
 -- one own object. Never drop one to make wire green.
 WITH s AS (
   SELECT DISTINCT (SELECT count(*) FROM jsonb_array_elements(src)y WHERE y->>'tag'='LIN' AND (y->>'index')::int<=(x->>'index')::int) lin,
     CASE WHEN x->>'tag'='LIN' THEN 'Z07' ELSE 'LI' END q,CASE WHEN x->>'tag'='LIN' THEN x#>>'{elements,3,0}' ELSE x#>>'{elements,1,1}' END v
   FROM jsonb_array_elements(src)x
   WHERE (x->>'tag'='LIN' AND nullif(x#>>'{elements,3,0}','') IS NOT NULL) OR (x->>'tag'='RFF' AND x#>>'{elements,1,0}'='LI' AND nullif(x#>>'{elements,1,1}','') IS NOT NULL)),
 a AS (
   SELECT (SELECT count(*) FROM jsonb_array_elements(tokens)y WHERE y->>'tag'='ERC' AND (y->>'index')::int<=(x->>'index')::int) grp,x#>>'{elements,1,0}' q,x#>>'{elements,1,1}' v
   FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}' IS DISTINCT FROM 'ACW')
 SELECT EXISTS(SELECT q,v FROM s EXCEPT SELECT q,v FROM a) OR EXISTS(SELECT q,v FROM a EXCEPT SELECT q,v FROM s) OR EXISTS(SELECT FROM a WHERE grp<1)
       OR (NOT EXISTS(SELECT FROM s) AND (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='ERC')<>1),
   EXISTS(SELECT FROM (SELECT DISTINCT grp FROM a)g WHERE NOT EXISTS(SELECT FROM (SELECT DISTINCT lin FROM s)l WHERE NOT EXISTS(
     SELECT FROM a WHERE a.grp=g.grp AND NOT EXISTS(SELECT FROM s WHERE s.lin=l.lin AND s.q=a.q AND s.v=a.v))))
 INTO missing,mixed;
 IF missing THEN RAISE EXCEPTION 'ediel_duplicate_known_own_reference_required';END IF;
 IF mixed THEN RAISE EXCEPTION 'ediel_duplicate_object_reference_mismatch';END IF;
END $body$;
  v_src text;
  v_acl text;
  v_definer boolean;
  v_sha text;
BEGIN
  SELECT p.prosrc, p.proacl::text, p.prosecdef INTO v_src, v_acl, v_definer FROM pg_catalog.pg_proc p WHERE p.oid = v_fn;
  IF v_src = v_body THEN
    RAISE NOTICE 'ediel_duplicate_103_object_groups: already applied';
    RETURN;
  END IF;
  v_sha := encode(sha256(convert_to(v_src, 'UTF8')), 'hex');
  IF v_sha IS DISTINCT FROM v_pre
     OR NOT EXISTS(SELECT FROM pg_catalog.pg_proc p WHERE p.oid = v_fn AND p.prolang = (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'plpgsql') AND p.prorettype = 'pg_catalog.void'::regtype) THEN
    RAISE EXCEPTION 'ediel_duplicate_103_object_groups_precondition_failed: %', v_sha USING ERRCODE = '55000';
  END IF;
  EXECUTE format('CREATE OR REPLACE FUNCTION gridex_ediel_duplicate_responses.require_wire_v1(raw text,source_raw text,projection jsonb) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS %L', v_body);
  IF NOT EXISTS(SELECT FROM pg_catalog.pg_proc p WHERE p.oid = v_fn AND p.prosrc = v_body AND p.proacl::text IS NOT DISTINCT FROM v_acl AND p.prosecdef = v_definer) THEN
    RAISE EXCEPTION 'ediel_duplicate_103_object_groups_postcondition_failed' USING ERRCODE = '55000';
  END IF;
END
$dup103$;
