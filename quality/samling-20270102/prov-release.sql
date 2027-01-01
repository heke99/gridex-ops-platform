-- Endast i en lokal, tillfällig provdatabas efter 680565. Kör med psql -X -v ON_ERROR_STOP=1.
begin;
do $test$
declare
  head text;
  sha text := replace(gen_random_uuid()::text, '-', '') || '12345678';
  parts jsonb;
  fp text;
  info jsonb := jsonb_build_object('schema', repeat('a',64), 'types', repeat('b',64),
    'openapi', repeat('c',64), 'version', '2027-01-01.1');
  payload jsonb;
  answer jsonb;
  first_id uuid;
  receipt public.platform_release_receipts%rowtype;
begin
  select coalesce(max(left(name,14)) filter (where name ~ '^[0-9]{14}_'), max(version))
    into head from supabase_migrations.schema_migrations;
  if head is null then
    head := '20270120680565';
    insert into supabase_migrations.schema_migrations(version,name) values (head,'synthetic_680565');
  end if;
  parts := jsonb_build_object('migrationHead', head, 'editionHash', repeat('d',64), 'bundleHash', repeat('e',64));
  fp := gridex_ediel_readiness.capability_fingerprint_v1(parts);
  -- Äldre klient, ny klient och därefter omtag från den äldre klienten.
  for i in 1..3 loop
    payload := case when i=2 then parts || jsonb_build_object('releaseEvidence',info) else parts end;
    set local role service_role;
    answer := public.ediel_record_capability_release_receipt_v1(sha,'local-run','local-deployment','preview',fp,payload);
    reset role;
    select * into strict receipt from public.platform_release_receipts where id=(answer->>'id')::uuid;
    if i=1 then first_id := receipt.id; end if;
    if receipt.id is distinct from first_id or receipt.status <> 'verified' or receipt.verified_at is null
       or receipt.capability_components is distinct from parts or receipt.capability_fingerprint is distinct from fp
       or answer->>'capabilityFingerprint' is distinct from fp then raise exception 'Kvittot ändrades i steg %', i; end if;
    if i=1 and num_nonnulls(receipt.database_schema_fingerprint, receipt.generated_types_hash,
       receipt.openapi_hash, receipt.openapi_contract_version) <> 0 then raise exception 'Äldre klient fick exportvärden'; end if;
    if i>1 and jsonb_build_object('schema',receipt.database_schema_fingerprint,'types',receipt.generated_types_hash,
       'openapi',receipt.openapi_hash,'version',receipt.openapi_contract_version) is distinct from info
       then raise exception 'Fel sparade exportvärden i steg %', i; end if;
  end loop;
  for payload in select unnest(array['null'::jsonb, info-'types', info||'{"schema":"kort"}',
    info||'{"openapi":"fel"}', info||'{"version":"fel"}']) loop
    begin
      set local role service_role;
      perform public.ediel_record_capability_release_receipt_v1(sha,'bad','bad','preview',fp,
        parts||jsonb_build_object('releaseEvidence',payload));
      raise exception 'Felaktigt exportunderlag godtogs';
    exception when sqlstate '22023' then
      if sqlerrm <> 'ediel_release_receipt_invalid' then raise; end if;
    end;
  end loop;
  if (select to_jsonb(r) from public.platform_release_receipts r where id=first_id) is distinct from to_jsonb(receipt)
    then raise exception 'Nekat anrop ändrade kvittot'; end if;
end
$test$;
rollback;
