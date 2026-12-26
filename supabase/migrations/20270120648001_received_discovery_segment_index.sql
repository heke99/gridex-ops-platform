-- 25.2. A LIN may occur late in a single large PRODAT message.
-- Message ordinals and counts of objects/occurrences have separate limits.
BEGIN;
DO $migration$
DECLARE
  target constant regprocedure := 'gridex_received_sources.append_discovery(uuid,text,uuid,text,text,text)'::regprocedure;
  before_body text;
  after_body text;
  original_acl aclitem[];
  original_definition text;
BEGIN
  SELECT prosrc, proacl, pg_get_functiondef(oid)
    INTO STRICT before_body, original_acl, original_definition
    FROM pg_proc WHERE oid = target;
  IF encode(sha256(convert_to(before_body, 'UTF8')), 'hex') <> '5e587a58a3a3388e39803b806b3e3fe528c753197a2151640d7c0cc096e23ac8' THEN
    RAISE EXCEPTION 'unexpected_received_discovery_definition';
  END IF;
  after_body := replace(before_body, $old$(item->>'segmentIndex')::numeric >= 8192$old$,
                                     $new$(item->>'segmentIndex')::numeric >= 65536$new$);
  EXECUTE replace(original_definition, before_body, after_body);
  IF before_body = after_body OR NOT EXISTS (
    SELECT FROM pg_proc WHERE oid = target AND prosrc = after_body
      AND proacl IS NOT DISTINCT FROM original_acl
  ) THEN
    RAISE EXCEPTION 'received_discovery_change_not_verified';
  END IF;
END
$migration$;
COMMIT;
