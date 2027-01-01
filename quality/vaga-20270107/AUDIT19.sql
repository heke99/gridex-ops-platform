-- Del 34. Endast läsning av systemkatalogen. Inga kundrader, inga behörighetsändringar.
-- En rad för varje träff, även överlagrade och borttagna funktioner.
WITH source AS (
  SELECT prosrc, encode(sha256(convert_to(prosrc,'UTF8')),'hex') AS contract_sha
  FROM pg_catalog.pg_proc WHERE oid='gridex_ediel_retention.audit19_source_contract_v1(text)'::regprocedure
), expected AS (
  SELECT e.key AS name, e.value AS old_sha, s.value AS old_signature
  FROM source CROSS JOIN LATERAL jsonb_each_text(split_part(prosrc,'$contracts$',2)::jsonb) e
  JOIN LATERAL jsonb_each_text(split_part(prosrc,'$signatures$',2)::jsonb) s ON s.key=e.key
), owned AS (
  SELECT to_regprocedure(m[1])::oid AS oid
  FROM source CROSS JOIN LATERAL regexp_matches(split_part(split_part(prosrc,'owned_oids oid[]:=ARRAY[',2),'];',1),
    'to_regprocedure\(''([^'']+)''\)', 'g') m
), candidates AS (
  SELECT p.oid,n.nspname||'.'||p.proname AS name,
    n.nspname||'.'||p.proname||'('||oidvectortypes(p.proargtypes)||')' AS signature,
    encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') AS sha
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND NOT EXISTS (SELECT FROM owned o WHERE o.oid=p.oid)
   AND (p.oid IN (SELECT to_regprocedure(old_signature)::oid FROM expected)
     OR p.prosrc ILIKE '%audit_logs%' OR p.oid IN (
     SELECT objid FROM pg_catalog.pg_depend WHERE classid='pg_proc'::regclass
       AND ((refclassid='pg_class'::regclass AND refobjid='public.audit_logs'::regclass)
         OR (refclassid='pg_type'::regclass AND refobjid IN (
           SELECT t.oid FROM pg_catalog.pg_type t WHERE t.oid='public.audit_logs'::regtype OR t.typelem='public.audit_logs'::regtype)))))
)
SELECT CASE WHEN e.name IS NULL THEN 'ny' WHEN c.name IS NULL THEN 'saknas'
    WHEN c.oid IS DISTINCT FROM to_regprocedure(e.old_signature)::oid THEN 'annan signatur'
    WHEN c.sha IS DISTINCT FROM e.old_sha THEN 'ändrad' ELSE 'lika' END AS status,
  coalesce(c.name,e.name) AS name,c.signature,c.sha,e.old_signature,e.old_sha,source.contract_sha
FROM candidates c FULL JOIN expected e ON c.name=e.name CROSS JOIN source
ORDER BY 1,2,3;
