-- Behåll befintlig signatur, behörigheter och beräkning av förmågefingeravtrycket.
do $migration$
declare
  body text := pg_get_functiondef('public.ediel_record_capability_release_receipt_v1(text,text,text,text,text,jsonb)'::regprocedure);
  start_marker text := 'IF p_release_sha IS NULL';
  end_marker text := 'RETURN jsonb_build_object(''id'', receipt_id';
begin
  if position(start_marker in body)=0 or position(end_marker in body)=0 or position('receipt_id uuid;' in body)=0 then
    raise exception 'release_writer_changed';
  end if;
  body := replace(body,'receipt_id uuid;', 'receipt_id uuid; export_data jsonb;');
  body := replace(body,start_marker,$guard$
  if p_components ? 'releaseEvidence' then
    export_data := p_components->'releaseEvidence';
    p_components := p_components - 'releaseEvidence';
    if jsonb_typeof(export_data) is distinct from 'object'
      or coalesce(export_data->>'schema','') !~ '^[a-f0-9]{64}$'
      or coalesce(export_data->>'types','') !~ '^[a-f0-9]{64}$'
      or coalesce(export_data->>'openapi','') !~ '^[a-f0-9]{64}$'
      or coalesce(export_data->>'version','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[.][0-9]{1,6}$' then
      raise exception 'ediel_release_receipt_invalid' using errcode='22023';
    end if;
  end if;
  $guard$ || start_marker);
  body := replace(body,end_marker,$save$
  if export_data is not null then
    update public.platform_release_receipts set
      database_schema_fingerprint=export_data->>'schema', generated_types_hash=export_data->>'types',
      openapi_hash=export_data->>'openapi', openapi_contract_version=export_data->>'version'
    where id=receipt_id;
    if not found then raise exception 'release_evidence_not_recorded'; end if;
  end if;
  $save$ || end_marker);
  execute body;
end
$migration$;
