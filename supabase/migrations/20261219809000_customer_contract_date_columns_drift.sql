-- customer_contracts.starts_at, ends_at and termination_notice_date are declared
-- as date in the repository schema (schema.sql, 01_db1 repair migration). An
-- older database can still have them as timestamptz, because the repair used
-- "add column if not exists". Date arithmetic written for the repository schema,
-- such as (ends_at + 1) in 20261219000200, then fails there.
--
-- This migration converts any such column to date as the Swedish calendar day
-- (Europe/Stockholm). Where every column is already date it does nothing.
--
-- Dependent views and column triggers would block ALTER COLUMN TYPE.
-- * A view that other objects use (for example a function returning its row
--   type) keeps its identity: its query is swapped for a column-identical
--   placeholder with CREATE OR REPLACE, and the original query is put back
--   after the conversion. This only works when the view's own columns keep
--   their types; otherwise the migration stops.
-- * Any other dependent view is dropped and recreated with its definition,
--   options, owner, grants and comment.
-- * Column triggers are dropped and recreated from their definition.
-- All of it runs in one transaction, so a failure leaves the table as it was.
BEGIN;

DO $migration$
DECLARE
  v_table constant regclass := 'public.customer_contracts'::regclass;
  v_columns constant text[] := ARRAY['starts_at', 'ends_at', 'termination_notice_date'];
  v_col record;
  v_view record;
  v_trigger record;
  v_grant record;
  v_views jsonb := '[]'::jsonb;
  v_triggers jsonb := '[]'::jsonb;
  v_item jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute a
     WHERE a.attrelid = v_table AND a.attname = ANY (v_columns)
       AND NOT a.attisdropped AND a.atttypid <> 'date'::regtype
  ) THEN
    RAISE NOTICE 'customer_contracts date columns already date; nothing to do';
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_attribute a
     WHERE a.attrelid = v_table AND a.attname = ANY (v_columns) AND NOT a.attisdropped
       AND a.atttypid NOT IN ('date'::regtype, 'timestamptz'::regtype, 'timestamp'::regtype)
  ) THEN
    RAISE EXCEPTION 'customer_contracts date column has an unexpected type' USING ERRCODE = '42804';
  END IF;

  SET LOCAL lock_timeout = '5s';
  LOCK TABLE public.customer_contracts IN ACCESS EXCLUSIVE MODE;

  -- Views that read any of the columns.
  FOR v_view IN
    SELECT DISTINCT c.oid, c.oid::regclass::text AS name, c.relkind, c.reloptions,
           pg_get_viewdef(c.oid) AS definition, pg_get_userbyid(c.relowner) AS owner,
           obj_description(c.oid, 'pg_class') AS comment
      FROM pg_depend d
      JOIN pg_rewrite r ON r.oid = d.objid AND d.classid = 'pg_rewrite'::regclass
      JOIN pg_class c ON c.oid = r.ev_class
      JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
     WHERE d.refobjid = v_table AND a.attname = ANY (v_columns) AND c.oid <> v_table
  LOOP
    IF v_view.relkind <> 'v' THEN
      RAISE EXCEPTION 'dependent object % is not a plain view', v_view.name USING ERRCODE = '2BP01';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = v_view.oid AND attacl IS NOT NULL) THEN
      RAISE EXCEPTION 'view % has column grants; convert it by hand', v_view.name USING ERRCODE = '2BP01';
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_depend d JOIN pg_rewrite r ON r.oid = d.objid AND d.classid = 'pg_rewrite'::regclass
       WHERE d.refobjid = v_view.oid AND r.ev_class <> v_view.oid
    ) THEN
      RAISE EXCEPTION 'view % has dependent views; convert it by hand', v_view.name USING ERRCODE = '2BP01';
    END IF;
    v_views := v_views || jsonb_build_object(
      'name', v_view.name, 'definition', v_view.definition, 'owner', v_view.owner,
      'options', coalesce(array_to_string(v_view.reloptions, ', '), ''),
      'comment', v_view.comment,
      -- Used by something other than its own rule and row type: keep its identity.
      'in_place', EXISTS (
        SELECT 1 FROM pg_class vc JOIN pg_depend d ON d.refobjid IN (vc.oid, vc.reltype)
         WHERE vc.oid = v_view.oid
           AND d.classid NOT IN ('pg_rewrite'::regclass, 'pg_type'::regclass)),
      'placeholder', (
        SELECT 'SELECT ' || string_agg(format('NULL::%s AS %I', format_type(a.atttypid, a.atttypmod), a.attname),
                                       ', ' ORDER BY a.attnum) || ' WHERE false'
          FROM pg_attribute a WHERE a.attrelid = v_view.oid AND a.attnum > 0 AND NOT a.attisdropped),
      'grants', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
                 'privilege', g.privilege_type,
                 'grantee', CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(g.grantee)) END,
                 'grantable', g.is_grantable))
          FROM pg_class c, aclexplode(c.relacl) g
         WHERE c.oid = v_view.oid AND g.grantee <> c.relowner), '[]'::jsonb));
  END LOOP;

  -- Triggers that name any of the columns (UPDATE OF or WHEN).
  FOR v_trigger IN
    SELECT DISTINCT t.tgname, pg_get_triggerdef(t.oid) AS definition, t.tgenabled
      FROM pg_trigger t
      JOIN pg_depend d ON d.classid = 'pg_trigger'::regclass AND d.objid = t.oid
      JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
     WHERE t.tgrelid = v_table AND NOT t.tgisinternal AND d.refobjid = v_table
       AND a.attname = ANY (v_columns)
  LOOP
    IF v_trigger.tgenabled <> 'O' THEN
      RAISE EXCEPTION 'trigger % is not in its normal enabled state; convert it by hand', v_trigger.tgname
        USING ERRCODE = '2BP01';
    END IF;
    v_triggers := v_triggers || jsonb_build_object(
      'name', v_trigger.tgname, 'definition', v_trigger.definition);
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_triggers) LOOP
    EXECUTE format('DROP TRIGGER %I ON public.customer_contracts', v_item ->> 'name');
  END LOOP;
  FOR v_item IN SELECT * FROM jsonb_array_elements(v_views) LOOP
    IF (v_item ->> 'in_place')::boolean THEN
      EXECUTE format('CREATE OR REPLACE VIEW %s%s AS %s', v_item ->> 'name',
        CASE WHEN v_item ->> 'options' <> '' THEN format(' WITH (%s)', v_item ->> 'options') ELSE '' END,
        v_item ->> 'placeholder');
    ELSE
      EXECUTE format('DROP VIEW %s', v_item ->> 'name');
    END IF;
  END LOOP;

  FOR v_col IN
    SELECT a.attname, a.atttypid FROM pg_attribute a
     WHERE a.attrelid = v_table AND a.attname = ANY (v_columns)
       AND NOT a.attisdropped AND a.atttypid <> 'date'::regtype
  LOOP
    IF v_col.atttypid = 'timestamptz'::regtype THEN
      EXECUTE format(
        'ALTER TABLE public.customer_contracts ALTER COLUMN %1$I TYPE date USING ((%1$I AT TIME ZONE %2$L)::date)',
        v_col.attname, 'Europe/Stockholm');
    ELSE
      EXECUTE format('ALTER TABLE public.customer_contracts ALTER COLUMN %1$I TYPE date USING (%1$I::date)', v_col.attname);
    END IF;
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_views) LOOP
    IF (v_item ->> 'in_place')::boolean THEN
      -- Same identity, owner, grants and comment; fails if a column type would change.
      EXECUTE format('CREATE OR REPLACE VIEW %s%s AS %s', v_item ->> 'name',
        CASE WHEN v_item ->> 'options' <> '' THEN format(' WITH (%s)', v_item ->> 'options') ELSE '' END,
        v_item ->> 'definition');
      CONTINUE;
    END IF;
    EXECUTE format('CREATE VIEW %s%s AS %s', v_item ->> 'name',
      CASE WHEN v_item ->> 'options' <> '' THEN format(' WITH (%s)', v_item ->> 'options') ELSE '' END,
      v_item ->> 'definition');
    EXECUTE format('ALTER VIEW %s OWNER TO %I', v_item ->> 'name', v_item ->> 'owner');
    EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', v_item ->> 'name');
    FOR v_grant IN SELECT * FROM jsonb_array_elements(v_item -> 'grants') LOOP
      EXECUTE format('GRANT %s ON %s TO %s%s', v_grant.value ->> 'privilege', v_item ->> 'name',
        v_grant.value ->> 'grantee',
        CASE WHEN (v_grant.value ->> 'grantable')::boolean THEN ' WITH GRANT OPTION' ELSE '' END);
    END LOOP;
    IF v_item ->> 'comment' IS NOT NULL THEN
      EXECUTE format('COMMENT ON VIEW %s IS %L', v_item ->> 'name', v_item ->> 'comment');
    END IF;
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_triggers) LOOP
    EXECUTE v_item ->> 'definition';
  END LOOP;

  RAISE NOTICE 'customer_contracts date columns converted; % view(s) and % trigger(s) recreated',
    jsonb_array_length(v_views), jsonb_array_length(v_triggers);
END
$migration$;

COMMIT;
