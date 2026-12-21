-- gridex_complete_facility_response records a conflict between the grid owner's answer and the
-- stored data (other grid owner, price area, facility id, or an id used by another site) as an
-- open facility_data_quality_issues row and returns {ok: false, code}. It wrote severity
-- 'critical', which facility_data_quality_issues_severity_check (info, warning, blocking)
-- refuses: every conflict raised 23514 and rolled back instead. 'blocking' is the severity the
-- other writers of the table use (same repair as 20261007085618 and 20261007230733).
--
-- Only that literal changes, in the six inserts. The body is taken from the installed function
-- and pinned by sha256 before and after, so signature, OID, owner, ACL, search_path and comment
-- stay as they are. A database that already has the repaired body is left untouched; any other
-- body stops the migration.
--
-- Forward only: no table, constraint, policy or existing row changes.

begin;
set local lock_timeout = '3s';

do $migration$
declare
  v_signature constant text := 'public.gridex_complete_facility_response(uuid,uuid,uuid,text,uuid,text,text,text,text,uuid,jsonb,text)';
  v_old_hash constant text := '66e136361b790c59d932fbcd5b16c923c16d9916bfd991e4d4fba0a2438cb700';
  v_new_hash constant text := '5af5609ceb4c7cf0c1c820fe4c12d286ba70c0f69015ca060f5af9520f21cb03';
  v_before pg_catalog.pg_proc%rowtype;
  v_after pg_catalog.pg_proc%rowtype;
  v_comment text;
  v_hash text;
  v_body text;
  v_definition text;
begin
  select p.* into v_before from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(v_signature);
  if not found then
    raise exception 'facility_response_severity_function_missing';
  end if;
  v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_before.prosrc, 'UTF8')), 'hex');
  if v_hash = v_new_hash then
    return;
  end if;
  if v_hash is distinct from v_old_hash then
    raise exception 'facility_response_severity_unreviewed_body: %', v_hash;
  end if;

  v_comment := pg_catalog.obj_description(v_before.oid, 'pg_proc');
  v_body := pg_catalog.replace(v_before.prosrc, '''critical''', '''blocking''');
  v_definition := pg_catalog.pg_get_functiondef(v_before.oid);
  if pg_catalog.length(v_definition) - pg_catalog.length(pg_catalog.replace(v_definition, v_before.prosrc, ''))
       is distinct from pg_catalog.length(v_before.prosrc) then
    raise exception 'facility_response_severity_unreviewed_definition';
  end if;
  execute pg_catalog.replace(v_definition, v_before.prosrc, v_body);

  select p.* into v_after from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(v_signature);
  if pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_after.prosrc, 'UTF8')), 'hex') is distinct from v_new_hash
     or (pg_catalog.to_jsonb(v_after) - 'prosrc' - 'proargdefaults') is distinct from (pg_catalog.to_jsonb(v_before) - 'prosrc' - 'proargdefaults')
     or pg_catalog.obj_description(v_after.oid, 'pg_proc') is distinct from v_comment then
    raise exception 'facility_response_severity_postcondition';
  end if;
end
$migration$;

commit;
