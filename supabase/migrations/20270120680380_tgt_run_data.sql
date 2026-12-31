-- PROD-166. Ett beständigt val per ny körning, även när valet är inbyggda data.
-- Råtexten hör inte hemma på ediel_test_runs som även bolagsanvändare kan läsa.
create table public.ediel_test_run_data (
  company_id uuid not null references public.companies(id) on delete cascade,
  run_id uuid not null,
  test_suite text not null,
  role_code text not null,
  test_case_code text not null,
  source jsonb,
  primary key (company_id, run_id),
  foreign key (company_id, run_id) references public.ediel_test_runs(company_id, id) on delete cascade
);
alter table public.ediel_test_run_data enable row level security;
revoke all on public.ediel_test_run_data from public, anon, authenticated, service_role;
grant select on public.ediel_test_run_data to service_role;
create policy ediel_test_run_data_service_read on public.ediel_test_run_data for select to service_role using (true);
insert into public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
values ('ediel_test_run_data', 'tenant', 'Testdatans version när bolaget startade körningen. Bara tjänsterollen läser.', null, 'migration:20270120680380');

create function gridex_private.capture_ediel_test_run_data()
returns trigger language plpgsql security definer set search_path to 'pg_catalog' as $$
declare
  item public.ediel_tgt_test_data%rowtype;
  snapshot jsonb;
begin
  -- Importens unika nyckel är (test_suite, role_code, test_case_code).
  select d.* into item from public.ediel_tgt_test_data d
    where d.test_suite = new.test_suite and d.role_code = new.role_code and d.test_case_code = new.test_case_code
      and (d.company_id is null or d.company_id = new.company_id)
    for share;
  if found then
    if item.is_active is not true then
      raise exception 'ediel_tgt_data_inactive';
    end if;
    snapshot := jsonb_build_object(
      'id', item.id, 'updated_at', item.updated_at, 'test_suite', item.test_suite,
      'role_code', item.role_code, 'test_case_code', item.test_case_code,
      'title', item.title, 'source_note', item.source_note, 'raw_text', item.raw_text,
      'parsed_payload', item.parsed_payload
    );
  end if;
  insert into public.ediel_test_run_data (company_id, run_id, test_suite, role_code, test_case_code, source)
    values (new.company_id, new.id, new.test_suite, new.role_code, new.test_case_code, snapshot);
  return null;
end
$$;
revoke all on function gridex_private.capture_ediel_test_run_data() from public, anon, authenticated, service_role;
create trigger capture_ediel_test_run_data after insert on public.ediel_test_runs
  for each row when (new.environment_type in ('tgt_test', 'agt_test'))
  execute function gridex_private.capture_ediel_test_run_data();
