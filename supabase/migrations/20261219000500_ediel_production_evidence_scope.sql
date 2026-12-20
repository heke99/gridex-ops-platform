-- Preserve the installed dependency capture, wire checks, ownership and ACLs.
-- Refuse to upgrade an unexpected predecessor instead of silently skipping a gate.
DO $approval$
DECLARE
 patch record;
 definition text;
BEGIN
 FOR patch IN SELECT * FROM (VALUES
  ('public.canonical_ediel_production_evidence_readiness(uuid)'::regprocedure,
   'and e.approved_at is not null',
   'and e.approved_at between e.tested_at and now()
    and isfinite(e.tested_at) and isfinite(e.approved_at)
    and (e.valid_until is null or isfinite(e.valid_until))'),
  ('public.ediel_record_scoped_capability_evidence_v1(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,uuid[],timestamptz)'::regprocedure,
   'AND e.approved_at IS NOT NULL',
   'AND e.approved_at BETWEEN e.tested_at AND clock_timestamp()
   AND isfinite(e.tested_at) AND isfinite(e.approved_at)
   AND (e.valid_until IS NULL OR isfinite(e.valid_until))'),
  ('public.ediel_scoped_capability_readiness_v1(uuid,uuid,uuid,text,text,text,text,uuid,text,text)'::regprocedure,
   $old$live.status<>'passed' OR (live.valid_until$old$,
   $new$live.status<>'passed'
      OR (live.approved_at BETWEEN live.tested_at AND clock_timestamp()) IS NOT TRUE
      OR NOT isfinite(live.tested_at) OR NOT isfinite(live.approved_at)
      OR NOT isfinite(live.valid_until)
      OR (live.valid_until$new$),
  ('gridex_ediel_readiness.source_scope(public.ediel_messages)'::regprocedure,
   $old$AND own_projection->'senderRoles' ? CASE a.role_code$old$,
   $new$AND (relation.id IS NULL OR (
    nullif(btrim(relation.edi_agreement_reference),'') IS NOT NULL
    AND isfinite(relation.edi_agreement_signed_on) AND isfinite(relation.svk_approved_on)
    AND relation.edi_agreement_signed_on <= (now() AT TIME ZONE 'Europe/Stockholm')::date
    AND relation.svk_approved_on <= (now() AT TIME ZONE 'Europe/Stockholm')::date
    AND NOT EXISTS (
     SELECT FROM unnest(relation.mandate_roles) r(val)
     WHERE NOT EXISTS (
      SELECT FROM public.tenant_actor_roles held
      WHERE held.company_id=m.company_id AND held.environment='production'
       AND held.actor_id=legal_actor AND held.role_code=lower(btrim(r.val))
       AND held.valid_from<=now() AND (held.valid_to IS NULL OR held.valid_to>now())
     )
    )
    AND EXISTS (SELECT FROM unnest(relation.mandate_roles) r(val) WHERE lower(btrim(val))=a.role_code)
  ))
  AND own_projection->'senderRoles' ? CASE a.role_code$new$)
 ) AS changes(target, original, replacement)
 LOOP
  definition := pg_catalog.pg_get_functiondef(patch.target);
  IF length(definition)-length(replace(definition,patch.original,'')) <> length(patch.original)
     OR position(patch.replacement IN definition)>0 THEN
   RAISE EXCEPTION 'Unexpected Ediel approval predecessor %', patch.target;
  END IF;
  EXECUTE replace(definition,patch.original,patch.replacement);
 END LOOP;
END $approval$;
